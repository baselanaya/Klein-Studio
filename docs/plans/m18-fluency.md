# M18 Fluency Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** an agent gets its work done in fewer calls, fewer tokens and less waiting; a client that restarts,
cancels or drops loses nothing; and the person watching can tell what the agent is doing and steer with a
keyboard. The owner's words: "much better handling of the client MCP, faster MCP responses, better UI, more
features."

**The name.** [v1-product.md](v1-product.md) §11 and decision 10 gave "M18" to live person-to-person
collaboration. The owner asked for this upgrade first, so this plan takes the number and live collaboration
moves to M19 unchanged (Deviations, "The name"), and on to M20 when the owner put the benchmark first.

**What the measurements say** (the M17 benchmark's 21 transcripts, `scripts/bench-m17.ts`, the new
`scripts/bench-m18.ts`, and an audit of the editor driven with Playwright and axe; the method and the raw numbers
are in Deviations, "Baseline"):

- A warm tool call is already fast: every read answers in under 3 ms p95, a one-`set` apply in 4.6 ms p95 and a
  still in 38 ms p95, through a real stdio client. Of 6,623 s of wall time in the benchmark, 557 s (8 %) is tool
  time, and 394 s of that is `klein_job` waiting. Shaving milliseconds off warm calls would change nothing an
  agent or a person can notice. What costs is **the first call** (547 ms to the first image, 262 ms of it the
  daemon starting inside the first tool call), **tokens** (the answers an agent re-reads on every later turn)
  and **round trips** (refused batches sent again, stills exported one per call, export waits).
- `klein_get_schema` is 32 calls and 180,100 tokens of answers: 17.2 % of all input tokens once re-reading is
  counted. `klein_apply`'s `changes` and `issues` are 7.0 %; 45 % of the issue text repeats an issue the agent
  was already given.
- 32 calls were refused, 31 of them `klein_apply`. A refused batch is sent again whole: about 38,000 output
  tokens (5.4 % of all output) and 614 s of model time (9 % of wall). About half were Klein's doing: a text that
  starts with `$` read as a ref (3), and messages that do not say what to do next.
- Brief 3 fails on arithmetic, not on the agent: the export takes 91 to 108 s, a wait is at most 25 s, and the
  scorer allows 3 `klein_job` calls. Every run made the fewest calls possible (4). While an agent waits, the
  front end asks the daemon for the job every 500 ms (166 daemon calls for 4 agent calls in one run).
- 76 PNG exports went one per call; 47 of them were more times or targets of the same export.
- Brief 5 spends 28 to 51 ops on a dark theme (13 to 18 `set values`, 9 to 28 `set bind`) and 37 reads (57,000
  tokens) to learn which node uses which variable. Brief 4's agents never read `resolved` (1 of 39
  `klein_get_nodes` calls in 21 runs): nothing in any answer points at it.
- No read was repeated with the same arguments without a write between, in any run. A render or lint cache
  would never be hit, so none is built (Deviations, "Not built").
- In the editor: a refused agent call reads "applied changes"; the agent's cursor shows on a page it did not
  touch; an agent change far away re-fits the person's view to 2 %; an agent's export shows no progress; after
  the daemon restarts the tab says "Reconnecting" for ever; Tab in the command palette drops focus to the page;
  the palette cannot switch pages, export or open settings. axe finds 5 violations in two states and none in
  eight others.

**Order.** Measurement and fixes first, because they are cheap and every later number is read against them.
Then speed (the first call, then answer sizes, then round trips), then client handling (cancel, drop, restart),
then the editor, then features. Each task ends in a check that can fail. The emergency cut order: Task 8 first,
then Task 12, then Task 10's palette entries. A task that is started is finished and tested; a task not started
is left whole for the next milestone.

**Architecture:**

- **No new tool.** `tools/list` is at 4,953 of 5,000 tokens. Every new argument is paid for by a shorter
  description elsewhere, in the same commit, and the tests that hold the budget do not change.
- **The first call.** `klein mcp` starts the daemon when it starts itself, not inside the first tool call, and
  the daemon loads CanvasKit and the fonts once it listens. Node's compile cache is kept in the state directory
  (private, mode 0700), never in a shared temp directory: cached code is run as it is.
- **Answers.** `klein_get_schema` says its general notes once per connection and leaves out what it already
  gave. `klein_apply` counts an issue it already gave this connection, unchanged, and does not list it again.
- **Push, not poll.** The daemon's RPC gains one message from daemon to front end, `{ event }`, used for job
  progress. `klein_job` and the Tasks extension follow a job without asking again.
- **Cancel.** The RPC gains `{ cancel: <id> }` from the front end. A cancelled or dropped `tools/call` ends a
  wait at once (a job wait, an approval); a change that already committed stays committed and is in history.
- **Resume.** A front end names its session with a random id it keeps for its life. After the daemon restarts,
  the same session is the same actor: its undo stack and history are its own again. The id is honoured only
  with the same client name and persona, so one persona cannot take another's undo stack.
- **Theme ops** are lowered ops (M13): the daemon turns them into core ops under their own `op_index`, so the
  file format does not change and the call stays one atomic, undoable transaction.
- **Presence tells the truth.** The daemon's `activity` message (agent-presence plan) gains how a call ended
  (`ok`, `refused`) and, for a job, its frame count. The editor draws from that and from nothing else, so the
  screen still never says more than the document and the daemon know.

## Global Constraints

- Everything in the M0 to M17 plans' Global Constraints still holds.
- `tools/list` stays under 5,000 tokens in every mode and persona, the preview's `_meta` included (4,953 plain
  and 4,987 with the preview at the start). No new tool.
- Architecture §11 budgets hold or get better. A one-`set` apply at 49,898 nodes stays within M17's numbers
  (p50 89.4 ms, p95 126.1); compare with the commit before, alternating runs.
- No paid model run. The owner runs the benchmark once, at the end. Each task names the briefs it should move.
- No new dependency. No new network access. The token handling in `packages/host/src/editor.ts` and
  `packages/mcp/src/http.ts` is not loosened.
- Every new input is validated where it enters, with a cap on its size, count and depth.
- The machine is shared: Chrome-heavy tests with at most 3 workers, timed tests with 1, a measurement script in
  about a minute.
- No look-alike UI (risks R9): ultramarine is the person, rose is agents, gold is time; sentence case, mono
  numerics; no gradients, glows, emoji or uppercase tracked labels. Visual baselines change only where a task
  says so.
- Each task ends with `npm run check` passing, the e2e specs it touches passing, a Deviations entry and its box
  ticked.

## M18a: measure, then fix what agents trip on

### Task 1: The baseline

- [x] `scripts/bench-m18.ts`: through a real stdio client on the built CLI, the cold start in five fresh runtime
  directories (connect, `tools/list`, the first call, the first apply, the first still, their sum), each common
  tool 30 times warm (p50, p95, slowest, answer tokens), and `tools/list` in tokens. Under a minute. The numbers
  before any change go into Deviations, with the transcript and audit findings, and every later task reports
  against them.

### Task 2: Refusals an agent fixes in one try

- [x] The refusals of the M17 benchmark, by shape (Deviations, "Baseline"), each either no longer refused or
  refused with a hint that names the next action. Briefs 1, 2, 4, 5, 6.
  - A string that starts with `$` is a ref only where a node is named. In a text, a component property's value
    or any other string prop, `"$0"` and `"$9 a month"` are text (3 refusals, every run of brief 1).
  - A script mixed with other ops: the hint says to send the script in its own `klein_apply` (4).
  - `a variant cannot set variant`: the message says what selects a variant and the hint what to set (3).
  - A stagger with `prop` and `from` and no `to`: one problem, not three, that says `to` is needed (3).
  - An unknown icon: the hint names `klein://icons?q=`, not `$ref` (6).
  - A cursor from a call with other arguments: the hint says to call again without `cursor` (1).
  - The same problem many times in one answer (a script's 100 copies of one line, 10,000 characters): one entry
    with a count.
  - An argument the schema refuses: the hint names what the argument takes (its description), not "the tool's
    input schema".
  - **Acceptance:** `packages/host/test/refusals.test.ts` replays each shape and asserts the code, the path and
    that the hint names a tool, an argument or a value to use.

## M18b: faster

### Task 3: The first call

- [x] `klein mcp` and `klein serve --http` start the daemon as they start. The daemon loads CanvasKit and the
  fonts after it listens, off the path of any call. The CLI turns on Node's compile cache in
  `<state dir>/compile-cache` (0700, the user's own). Briefs: all, by under a second each.
  - **Targets** (`scripts/bench-m18.ts`, median of 5, before in brackets): connect ≤ 140 ms (164); the first
    call ≤ 40 ms when it comes 500 ms after connect (262), which is every real agent; the first still ≤ 55 ms
    (89); to the first image, back to back, ≤ 440 ms (547, -20 %).
  - A front end that starts and exits without a call leaves a daemon that exits when idle, as today.

### Task 4: Smaller answers

- [x] The answers agents re-read on every turn. Briefs: all (cost per run); 5 most.
  - `klein_get_schema`: the general notes once per connection; a kind or topic asked for again in the same
    connection answers with its name and "as before"; `stage`, `block` and `camera` come with the `motion`
    topic and `variable` and `collection` with `variables`, so the second schema call 12 of 21 runs made is not
    needed; `component`, `icon`, `vector` and `document` answer with where each really lives.
  - `klein_apply`: an issue this connection was already given for the same node, code and message is counted in
    `issues_repeated`, not listed; `klein_check` still lists everything.
  - `klein_get_history` defaults to the 20 newest (1,873 tokens at 50, the largest default read after the
    schema).
  - **Targets:** the same schema call a second time ≤ 10 % of its tokens; `klein_get_history` default ≤ 800
    tokens (1,873); an apply that leaves 10 old issues and adds 1 lists 1. `scripts/bench-m18.ts` reports each.

### Task 5: Fewer round trips for exports

- [x] Briefs 3 and 6 (the job limit), 1 and 3 (calls).
  - `klein_export` `wait_seconds` (mp4, webm, gif, png-seq): the answer waits for the job that long and carries
    its state, so a short export is one call and a long one saves a call.
  - `wait_seconds` is at most 45 on both tools (25 today): inside the 60 s tool timeout of the common clients.
  - `klein_export` `t` takes a list (png, svg, at most 24): one still per time into the folder `save_as`.
  - Job progress is pushed from the daemon (Architecture): no 500 ms poll, and one progress notification per
    change of the frame count, at most 4 a second.
  - **Targets:** brief 3's export (1,080 frames, 91 to 108 s) needs at most 2 `klein_job` calls (4); a client
    that waits makes 1 daemon call per wait (2 a second); six stills of one scene are 1 call (6).
    `packages/mcp/test/jobs.test.ts` counts the daemon's calls.
  - **Budget:** the arguments cost about 30 tokens; `klein_export`'s and `klein_job`'s descriptions pay.

## M18c: clients that cancel, drop and come back

### Task 6: Cancel and drop

- [x] A client that cancels a call (`notifications/cancelled`), closes its pipe or drops its HTTP request while
  the call waits: the wait ends at once on the daemon and nothing is left waiting for a reader that has gone.
  The job itself runs on unless the call was `cancel: true`. A change that committed stays committed.
  - **Acceptance:** `packages/mcp/test/mcp.test.ts`: a cancelled 45 s `klein_job` wait is gone from the daemon
    within 100 ms and the job still finishes. `packages/host/test/daemon.test.ts`: `cancel` for an unknown or
    finished id is ignored, and a connection cancels only its own calls.

### Task 7: The daemon restarts and the session goes on

- [x] A front end keeps one session id (128 random bits) for its life and gives it in the handshake. The daemon
  keys the actor by it, with the client's name and persona. After a restart (a crash, an upgrade, idle exit)
  the next call reconnects as the same actor: `klein_get_history` shows its transactions and `klein_revert`
  `steps` undoes them. A call in flight when the daemon went answers `daemon-restarted`, with what to read
  before trying again (`klein_get_history`: the change is there or it is not). A job from before the restart
  answers with the hint to export again.
  - **Acceptance:** `packages/mcp/test/mcp.test.ts`: apply, stop the daemon, `klein_revert steps: 1` undoes
    the apply (refused today: a new actor has no steps). `packages/host/test/daemon.test.ts`: a session id that
    is not 32 hex digits is refused at the handshake; the same id under another name or persona is another
    actor.
  - Several clients at once already work (one actor each, M3); a test holds 8 clients applying to one document
    with no lost transaction and revs without a gap.

### Task 8: Streamable HTTP under strain

- [x] `packages/mcp/test/http.test.ts`: 32 calls in parallel all answer, each with its own rev; a request
  dropped mid-body, a slow body and a body longer than it said are refused without a daemon call; a dropped
  response ends its wait (Task 6); every refusal keeps its exact status and says nothing about the token. Fix
  what fails. The token checks are not changed.

## M18d: the editor

### Task 9: Presence that tells the truth

- [x] From the audit (Deviations, "Baseline", findings 1 to 4, 10, 11, 15). Briefs: none; this is for the person.
  - A refused call says so: the cursor's tag and the top bar read "was refused" in the past tense, not
    "applied changes"; the live region announces it once. The reason stays with the agent.
  - The cursor is drawn only on the page the call touched. On another page the Pages list marks that page with
    the agent's rose dot.
  - An agent's change never moves the person's view. When the agent works outside it, a marker at the nearest
    edge of the canvas carries the agent's monogram; Enter or a click on it goes there (the same as the lane
    chip's "Show what it changed", which now moves the view too).
  - A job shows its progress: "exporting, 52 of 270 frames" in the top bar and on the cursor's tag, in mono
    numerics, from the pushed job events (Task 5).
  - The top bar and the cursor say the same thing at the same time.
  - After the daemon stops, the tab says "Klein stopped. Run klein open again." once it has failed for 5 s; it
    does not promise a reconnect it cannot make (a new daemon has a new port and a new secret; the tab is not
    given either, by design).
  - **Acceptance:** `e2e/presence.spec.ts`: each bullet as a test; reduced motion keeps every state without
    movement; axe finds nothing new.

### Task 10: Keyboard, palette and small repairs

- [x] Findings 5 to 9, 13, 16, 17.
  - The palette keeps focus on Tab; it lists pages ("Go to page …"), "Export…", "Settings…", "Zoom to
    selection" and "Keyboard shortcuts"; `?` opens the shortcuts list.
  - The Pages list is one tab stop with arrow keys, as the layers tree is; Escape in either returns to the
    canvas; a row's name and its count or kind are separate in the accessible name.
  - The View menu and the blank document pass axe (5 violations today).
  - An entry the inspector cannot read says why beside the field ("a number, or a sum like 100+50") and
    Escape restores; the min and max fields have tooltips.
  - Menus set no inline style the page's own policy blocks; a scene does not ask for a device manifest that is
    not there.
  - **Acceptance:** `e2e/a11y.spec.ts` and `e2e/shortcuts.spec.ts`: each bullet; no console error on opening a
    menu or a scene; zero axe violations in the ten audited states.

## M18e: features

### Task 11: A dark theme in ten ops

- [x] Brief 5 (28 to 51 theme ops against 20; 37 reads).
  - `{"op":"mode","collection":"<id>","name":"dark","values":{"<variable>":<value>,…}}`: makes the mode if the
    collection has none of that name and gives many variables their value in it. At most 200 variables.
  - `{"op":"rebind","within":"<id>","from":"<variable>","to":"<variable>","prop"?:"fills"}`: every binding to
    `from` in the subtree, optionally only on one property, now binds `to`. Its `changes` say how many.
  - `klein_find_nodes` `where.bound: "<variable>"`: the nodes bound to a variable, so "which node uses which
    variable" is one read.
  - Both ops are in the `variables` topic, not in `tools/list`.
  - **Acceptance:** `packages/host/test/theme-ops.test.ts`: the benchmark's landing fixture gets a dark copy
    through a mode in at most 10 theme ops and 3 reads, bindings and components shared; each call is undone by
    one revert; a variable of another collection, a missing one and a value of the wrong type are refused with
    a hint.

### Task 12: Checking what instances show

- [x] Brief 4 (no `resolved` reads). When an apply changes a variable's value, a component or an override, the
  server instructions and the `klein-design` skill's checking recipe say to read what the instances now show
  with `klein_get_nodes` `resolved: true`, and the apply's answer counts the nodes that now show something else
  (`affected`).
  - **Acceptance:** a test changes a colour variable bound by several nodes: `affected` is their count, and a
    `resolved` read of one shows the new colour. No argument is added.

### Task 13: Acceptance

- [x] `npm run check`, `npm run build`, the untimed e2e at 3 workers and the timed e2e at 1; `scripts/bench-m18.ts`
  and `scripts/bench-m10.ts 49900` after, beside before; the budgets table in Deviations; `docs/mcp.md` §23 "As
  built in M18", `docs/architecture.md` §11 and `CHANGELOG.md`; the benchmark once (paid, the owner's).

## Deviations

Filled in as each task is built.

- **The name.** v1-product §11, §12.1 and decisions 6 and 10 planned M18 as live person-to-person
  collaboration. This milestone takes the number at the owner's request; live collaboration keeps its plan and
  its size and becomes M19. Nothing here changes the replica protocol it will build on.
- **Baseline** (measured before any change, on the built CLI, the machine otherwise idle):
  - **`scripts/bench-m18.ts`**, cold start, 5 fresh daemons, median (range): connect 163.7 ms (162.1 to 164.8);
    `tools/list` 2.2 (1.8 to 5.6); the first call 261.7 (258.9 to 273.8); the first apply 27.6 (25.7 to 29.3);
    the first still 88.7 (88.2 to 94.7); to the first image 546.9 (538.9 to 560.0). The CLI alone takes 150 ms
    to print its version; bare Node 24 ms. With the first call 500 ms after connect, as an agent's is: 259.2 ms
    (258.4 to 259.9), and the first still 102.2 (101.5 to 105.8). The pause changes nothing, because nothing
    starts until the first call.
  - **Answers agents re-read:** the benchmark's commonest first schema call (`frame`, `text`, the `ops` topic)
    6,109 tokens, and 6,109 again when asked twice; the `motion` topic 788; `klein_get_history` after 50
    edits 1,894.
  - **Warm, 30 calls each on the landing template**, p50 / p95 ms and the answer in tokens:

    | Tool | p50 | p95 | Tokens |
    |---|---|---|---|
    | `klein_list_documents` | 1.7 | 2.9 | 52 |
    | `klein_get_outline` | 0.5 | 0.8 | 929 |
    | `klein_get_nodes`, 1 id | 0.5 | 0.7 | 359 |
    | `klein_get_nodes`, resolved | 0.5 | 0.9 | 362 |
    | `klein_find_nodes` | 0.5 | 0.9 | 1,150 |
    | `klein_get_schema`, frame | 1.2 | 1.5 | 2,794 |
    | `klein_apply`, one set | 3.5 | 4.6 | 70 |
    | `klein_apply`, dry run | 2.9 | 3.4 | 150 |
    | `klein_apply`, set and render | 36.2 | 37.3 | 70 |
    | `klein_check` | 0.9 | 1.6 | 32 |
    | `klein_render_image`, page | 36.8 | 38.1 | 12 |
    | `klein_render_image`, frame | 33.2 | 34.3 | 12 |
    | `klein_get_history` | 0.4 | 0.6 | 1,873 |
    | `klein_get_editor_state` | 0.3 | 0.3 | 6 |

    `tools/list`: 4,953 tokens.
  - **`scripts/bench-m17.ts`**, unchanged from M17 within its spread: a 200-op batch in core 8.0 ms p50, as one
    `klein_apply` 26.5; the landing page's still 38.4 ms p50, 40.3 p95.
  - **The M17 benchmark's transcripts** (21 runs, 674 Klein calls, 33.2 million input tokens, 705,000 output
    tokens, 6,623 s; read for analysis only, nothing of them is in the repository). Tokens are characters / 4;
    a result is weighted by the calls left in its run, since an agent reads it again on each.

    | Tool | Calls | Answer tokens | Refused | Tool time, s | Share of input |
    |---|---|---|---|---|---|
    | `klein_get_schema` | 32 | 180,100 | 0 | 0.3 | 17.2 % |
    | `klein_apply` | 275 | 105,200 text, about 47,100 images | 31 | 14.7 | 7.0 % text, 2.5 % images |
    | `klein_render_image` | 127 | 3,200 text, about 119,200 images | 0 | 72.1 | 6.8 % |
    | `klein_get_nodes` | 39 | 47,300 | 0 | 0.4 | 5.5 % |
    | `klein_get_outline` | 17 | 22,000 | 1 | 1.4 | 2.8 % |
    | `klein_export` | 95 | 2,700 | 0 | 69.8 | |
    | `klein_job` | 21 | 800 | 0 | 394.3 | |
    | `klein_check`, `klein_find_nodes` | 42 | 11,500 | 0 | 0.7 | |

    The refusals, by shape: an unknown icon name 6; a script beside other ops 4; a text starting with `$` read
    as a ref 3; a variant setting `variant` 3; an address inside a variant or instance 3; a stagger without `to`
    3; an unknown property 3; an id that does not exist 3; errors inside a script 2 (one answer of 10,000
    characters, one line over 100 times); a `create` without `at` 1; an outline cursor from other arguments 1.
    26 were fixed on the next call, 3 took two tries, 3 were dry-run probes.
  - **The editor audit** (Playwright on Chrome at 1440 × 900, axe, the launch-kit and landing documents and a
    blank one; the findings this plan acts on, numbered as its tasks cite them): 1 the tab never reconnects
    after the daemon restarts and says it is reconnecting; 2 the agent's cursor shows on a page it did not
    touch; 3 a refused call reads "applied changes"; 4 an agent change far away re-fits the view (18 % to 2 %);
    5 every dropdown logs a blocked inline style; 6 a scene asks for a device manifest that is not there (404);
    7 Tab in the palette drops focus to the page; 8 an entry the inspector cannot read stays with no message;
    9 axe: 4 violations with the View menu open, 1 on a blank document, 0 in eight other states; 10 no sign of
    where the agent is when it works out of view; 11 an agent's export shows no progress; 13 the palette finds
    nothing for "export", "page", "settings" or "help", and `?` opens nothing; 15 the top bar says "working"
    while the cursor says "applied changes"; 16 each page is its own tab stop; 17 the min and max fields have
    no tooltip. Held up: focus rings on every stop reached, the layers tree's roving focus and levels, focus
    traps and returns in dialogs, no unnamed control, reduced motion.
- **Not built, and why.**
  - A render or lint cache: no run repeated a read with the same arguments without a write between.
  - Faster warm calls: they are 8 % of wall time with the export waits in, 2.5 % without.
  - The Events extension (`@modelcontextprotocol/server/ext/events`): experimental in SDK 2.6.0 and its
    webhooks are new network access. Job progress uses plain progress notifications and the Tasks extension.
  - Smaller images: 70 of 200 stills were over 1,568 px on the long edge, but agents asked for that size
    (`max_px: 2048`); the client scales them, so the cost is bytes on a local pipe, not tokens.
  - A first-run template picker and folding panels for narrow windows (audit 12, 14): each is a day or more
    and neither moves an agent or the accessibility numbers; they go to the next plan.
- **Task 2, refusals.** `packages/host/test/refusals.test.ts`, 11 tests, one per shape.
  - **No longer refused:** a string that starts with `$` in an instance's `properties` is text unless an op of
    the same call made a ref of that name (a text's `content` never was a ref). A script's `ref: null` means no
    ref.
  - **Hints by what the message says** (`SAID` in `packages/host/src/tools.ts`), ahead of the hint of the code:
    a script, or a branch or merge, beside other ops; a variant setting `variant`; an unknown icon; a cursor
    past the end of the list; an address inside a component that holds nothing; a `$ref` nobody made.
  - **A stagger without `to`** is refused only when a layer has no value of its own to end at (a layer made in
    the same call, a property with no default), as one problem on `to` with an example. The plan said "needs
    `to`"; `to` is optional by design (each layer ends where it is), and that stays.
  - **One entry for a problem many ops share**, with "(and in N more ops)": 40 ops with the same mistake answer
    in under 4,800 characters.
  - **An argument the schema refuses** answers with that argument's own description (`render: Id or $ref to
    return a still of.`), or the tool's argument names for one it does not take; the front end and the daemon
    say the same (`argumentHint`).
  - **Left as it was:** an unknown icon still refuses the whole batch (atomic by design; the message already
    lists close names); an invented id and an unknown property already said what to do.
- **Task 3, the first call.** `scripts/bench-m18.ts`, median of 5 (range), two runs after, on the built CLI:

  | | Before | After | Target | Met |
  |---|---|---|---|---|
  | The first call, 500 ms after connect | 259.2 ms (258.4 to 259.9) | 62.1 (59.5 to 64.7) and 62.2 (60.4 to 64.3) | ≤ 40 | no; -76 % |
  | The first still, after that call | 102.2 (101.5 to 105.8) | 94.8 (92.2 to 97.7) and 97.3 (95.5 to 98.6) | ≤ 55 | no; -6 % |
  | Connect | 164.8 (163.4 to 174.2) | 169.3 (167.7 to 182.5) and 169.7 (165.3 to 171.5) | ≤ 140 | no; +5 ms |
  | To the first image, back to back | 545.0 (542.1 to 570.0) | 531.8 (528.6 to 543.1) and 534.8 (529.2 to 537.5) | ≤ 440 | no; -2 % |

  - **Built:** the front end starts the daemon as it starts (`frontEnd` in `packages/mcp/src/cli.ts`), and the
    daemon renders one line of text once it listens (`warm` in `packages/host/src/still.ts`): CanvasKit, the
    fonts and the shaper are loaded before any call needs them. The first call an agent makes now costs what
    opening its document costs and no more. `packages/mcp/test/mcp.test.ts` holds that the daemon is up with no
    tool call made.
  - **The targets were set too low, and why.** A profile of the first call shows where the rest goes: 57 ms of
    the 62 is the document's own text shaped for the first time (the outline answers with boxes, so it lays the
    page out), and the first still's extra 55 ms over a warm one (37 ms) is that document's paragraphs built for
    paint. Loading CanvasKit is 20 ms and the shaper's first use 18 ms; both are now off the path. What is left
    is work on the agent's own document that is kept after the first time, and nothing can do it before the
    daemon knows which document.
  - **Node's compile cache: measured, not kept.** With `NODE_COMPILE_CACHE` the CLI prints its version in
    121 ms against 150, but only a launcher in front of the bundle gets that for `klein mcp` itself, and as the
    daemon's alone it took 13 ms off a start that no call waits for any more. A directory of code that Node
    runs as it finds it is not worth 13 ms. Connect is 5 ms slower than before: the front end now reads the
    discovery file and starts a process.
  - **Back to back** barely moves because a client that calls at once still waits for the daemon it has just
    started. No real agent does: across the benchmark the first tool call comes seconds after `initialize`.
- **Task 4, smaller answers.** `scripts/bench-m18.ts`, tokens as bytes / 3:

  | Answer | Before | After | |
  |---|---|---|---|
  | The commonest first schema call (`frame`, `text`, the `ops` topic) | 6,109 | 4,656 | -24 % |
  | The same call again in the connection | 6,109 | 3,984 | -35 % |
  | `klein_get_schema` `frame` | 2,794 | 1,765 | -37 % |
  | `klein_get_history`, default | 1,873 | 763 | -59 %, target ≤ 800 met |
  | `tools/list` | 4,953 | 4,953 | `issues_repeated` (12) paid by one phrase of `klein_apply`'s description |

  - **Decided differently: shorthand, not "as before".** The plan said a kind asked for twice answers "as
    before", with a target of 10 %. The transcripts do not ask for the same kind twice; their second schema call
    asks for other kinds. And an agent whose context was compacted would be told "as before" about text it no
    longer has. What every schema answer does carry is JSON Schema, which says `{"$ref":"#/$defs/__schema0"}`
    for a number. So each property's type is now one line of TypeScript-like shorthand (`"number 0..1"`,
    `'number >=0 | "hug" | "fill"'`, `"colour"`, `"id"`), a definition used in several places is named once in
    `defs` and a short one is written where it is used. The kinds and definitions of `frame` and `text` go from
    8,755 characters to 4,721. `klein://schema/document.json` keeps the JSON Schema. A test holds every kind's
    shorthand under 70 % of its JSON Schema and every property listed.
  - **Notes once per connection:** the general notes (700 tokens) are in a connection's first schema answer;
    later ones say in one line that they still hold. The 512 most recent connections are remembered.
  - **Not kinds:** `component`, `icon`, `vector` and `document` answer with where each lives, beside whatever
    else was asked, and alone they are no longer a refusal.
  - **`klein_apply` `issues_repeated`:** an issue this connection was given before for the same node, code and
    message, in the same document and branch, is counted, not listed. `klein_check` lists everything. Two
    brand-guard tests said "reported again"; they now say "counted".
  - **Not built:** `stage`, `block` and `camera` with the `motion` topic, `variable` and `collection` with
    `variables`. It would add about 1,200 tokens to every answer that names the topic, to save a call in 12 of
    21 runs; with the shorthand that second call is now half its size. Left for the benchmark to judge.
- **Task 5, exports in fewer calls.** Counted in `packages/mcp/test/jobs.test.ts` and
  `packages/host/test/tools.test.ts`:

  | | Before | After |
  |---|---|---|
  | Daemon calls while a client waits for a job | 2 a second (a 500 ms poll beside the wait) | 1 per wait |
  | Daemon calls while a task follows a job | 1 a second | 1 per 45 s |
  | Calls for a short export, start to `done` | 2 | 1 (`klein_export` `wait_seconds`) |
  | `klein_job` calls for a 91 to 108 s export | 4 (25 s each) | 2 after the export's own 45 s wait |
  | Calls for six stills of one scene | 6 | 1 (`t` as a list, at most 24) |
  | `tools/list` | 4,953 | 4,952 |

  - The daemon tells its front ends of a job's progress (an `{ event }` line on the loopback link, to the
    connections whose workspace root the job belongs to): each change of state, and the frame count at most 4
    times a second. The front end checks the event's shape before it believes it.
  - The export's wait answers `state` and, once done, `bytes` and `duration`, so a finished export is reported
    without `klein_job`. A failed one says `failed`; `klein_job` has the error. The whole job in the answer
    cost 60 tokens of published output schema, these two cost 14.
  - **Not built:** progress notifications during `klein_export`'s own wait. The job has no id until the call
    answers, so there is nothing to follow by; `klein_job`'s wait has them.
  - **Paid for by:** `klein_apply`'s `key`, `dry_run`, `expect_rev` and `conflict`, `klein_get_nodes`'
    `truncated`, `fit`, and three "Default …" notes that only repeated a number in the instructions.
  - The motion skill, the `export` docs topic and the launch-film prompt now say `wait_seconds: 45` on the
    export, then `klein_job` only while it still runs.
- **Task 6, cancel and drop.** The loopback link has `{ cancel: <id> }`: the front end sends it when the
  client's request is cancelled or its response is dropped, and a connection that closes cancels all of its
  calls. A handler gets an `AbortSignal`; a job's wait and an approval's wait end on it. An approval that was
  being asked stays with the person, as it does when its 25 s run out. Measured in tests: a 45 s `klein_job`
  wait whose client cancels is gone well inside 1 s (the test allows 1 s on a shared machine, not the plan's
  100 ms), the job finishes, and a connection reaches only its own calls. The acceptance tests are in
  `packages/mcp/test/jobs.test.ts` and `packages/host/test/{daemon,jobs}.test.ts`, not `mcp.test.ts`: a fake
  job there needs no Chrome.
  - shortcut kept: a connection can cancel at most 256 waiting calls; later ones still run and answer.
- **Task 8, HTTP under strain.** Three tests, nothing to fix: 32 parallel calls each get their own answer; a
  body cut short reaches no tool and the server lives on; a dropped response ends the daemon's wait (the HTTP
  layer already handed the SDK an abort signal, and Task 6 gave it somewhere to go).
  **Not tested:** a slow body. The server's 30 s request timeout is Node's own and a test of it would take
  30 s.
- **Task 7, the session goes on.** As planned, with one thing added: the daemon keeps a digest of the session
  id with the client's name and persona (16 hex digits of SHA-256), never the id. The digest is in the actor's
  id, which the history file, the editor and other agents' `klein_get_history` all show, and whoever holds
  the id itself is that actor. Tests: after the daemon is killed, the client's next call starts one, its
  earlier transaction is `mine` and `klein_revert steps: 1` undoes it (refused before); a second client under
  the same name is another actor; an id that is not 32 lower-case hex digits is refused at the handshake;
  eight clients make 40 edits to one file with revs 1 to 40 and nothing lost.
  - A call in flight answers `daemon-restarted` with the hint to read `klein_get_history` first. A job id from
    before the restart answers "there is no job" with the hint to export again.
  - **Not carried across a restart:** leases (a claim ends with its daemon, as it ends with its connection)
    and which schema notes and issues a connection was already given (they are said again, which is the safe
    side).
- **Task 9, presence that tells the truth.** Built as planned; each line of the task has an e2e test in
  `e2e/presence.spec.ts`. What differs or stays weak:
  - Two older presence tests changed: one asserted that the view follows the agent, which this task forbids;
    the other now fits the view through the View menu before its pixel compare.
  - The view still moves in two cases: the first fit of an empty page when an agent fills it, and a refit
    after the person's own edit outside the canvas while the view is fitted.
  - After a call that names no layer, the cursor's page is the page of the agent's last change (a
    `// shortcut:` comment says so).
  - A call that throws sends no outcome, so it reads neither "applied" nor "was refused".
  - A tab opened in the middle of an export hears its progress from the next pushed message, at most 250 ms
    later while frames move.
  - Export progress has no reduced-motion test of its own.
- **Task 10, keyboard, palette and small repairs.** Built as planned, with ten states under axe and no
  violation. What differs:
  - Every menu is now non-modal: the modal kind injects a `<style>` the content security policy blocks. A
    pointer-catching layer behind an open menu keeps "a click away only closes it"; no test asserts that
    directly.
  - A missing device manifest answers an empty list behind the same sign-in, not 404, so a scene's tab logs no
    error. No token, cookie or origin check changed.
  - Renamed: the lane's "Select what it changed" is "Show what it changed" (it moves the view too), and the
    settings action is "Settings…". Three visual baselines changed for these and for "Zoom to selection" in
    the palette: `toast-and-menu`, `lane-kept`, `palette`.
  - Three key table entries were added (`?` for the shortcuts list, Export, `Shift+2` for zoom to selection).
- **Task 11, a theme in three ops.** `packages/host/test/theme-ops.test.ts`: the landing fixture (13 colour
  variables, 152 bound nodes) gets a dark copy in one call of 3 ops (`mode`, `copy`, `set mode`), checked with
  one `resolved` read and undone by one revert. By the old recipe that is 15 ops.
  - **`mode` as planned, and `collection` is optional.** The fixture's variables, like most documents', are
    children of the document and in no collection. Without a collection the op gives values and adds no mode
    name anywhere; with one, the mode is added to it and only its variables are meant. A variable is named by
    id, `$ref` or its name.
  - **`bind`, not `rebind`.** The plan's `rebind` moved bindings from one variable to another. The transcripts
    did not do that: their 9 to 28 `set bind` ops bound plain colours to variables, one node at a time.
    `{"op":"bind","within":"<id>"}` binds every fill, stroke and shadow colour in a subtree to the one
    variable that holds that colour. A colour two variables hold is left and named in `warnings`; a property
    bound already is left; nothing to bind is a refusal, not a silent success. At most 2,000 nodes.
    shortcut: gradient stops and non-colour values (radii, spacing) are not bound by it.
  - **Not built:** `klein_find_nodes` `where.bound`. With `bind` an agent no longer needs to ask which node
    uses which colour, and the argument would have cost about 15 tokens of `tools/list` that are not there.
  - The benchmark counts theme ops as the agent sends them, so `mode` and `bind` each count as none of its
    "create variable" or "set bind/values/mode" ops. That is what the brief measures (ops written), but the
    owner should read brief 5's count knowing it.
  - Told in: the `variables` docs topic, the `klein-design` skill's theming recipe, the `theme_document`
    prompt, and nine words in `klein_apply`'s description. `tools/list` is 4,956 tokens plain (4,953 at the
    start of M18) and 4,991 with the preview's metadata (4,987), under 5,000 in every mode and persona; six phrases were
    trimmed to pay.
- **Task 12, what follows a change.** Not a new `affected` field: `klein_apply`'s output schema is published
  in `tools/list`, where the field would cost 12 tokens that are not there. The count is a line in the
  existing `warnings`: "13 untouched nodes now follow what changed (a variable, a component): klein_get_nodes
  with resolved: true reads what they show". It counts nodes bound to a variable whose value the call set and
  instances of a component the call changed inside; a change nothing follows says nothing. The design skill
  already had the `resolved` recipe; the server instructions were not lengthened.
  It is said once per connection and document: said on every edit inside a component it added 47 tokens to
  each answer. shortcuts: a variable that aliases a changed one is not followed, and nothing is counted past
  20,000 nodes, where the scan cost 6 ms of an edit's 100.
- **Task 13, acceptance.** `npm run check` exit 0 (126 files, 1,309 tests); `npm run build` exit 0; untimed
  e2e at 3 workers 204 passed, none flaky; timed e2e at 1 worker 5 passed. The e2e ran before the last
  host-only change (the followers line said once, and its 20,000-node bound); the unit suites ran after it.

  | Measure (`scripts/bench-m18.ts`, p50 of 5 cold starts, two runs) | Before | After |
  |---|---|---|
  | First call 500 ms after connect | 259.2 ms | 62.3 to 65.1 ms |
  | First still 500 ms after connect | 102.2 ms | 97.4 to 98.4 ms |
  | Connect | 163.7 to 164.8 ms | 168.8 to 174.6 ms |
  | First call, back to back with connect | 261.7 to 263.6 ms | 240.9 to 247.5 ms |
  | Connect to first image, back to back | 545.0 to 546.9 ms | 531.8 to 536.7 ms |
  | Warm tools, p50 | 0.3 to 37.1 ms | 0.3 to 37.3 ms (unchanged) |
  | First schema call (`frame`, `text`, `ops`) | 6,109 tokens | 4,656 |
  | The same call again | 6,109 | 3,984 |
  | `klein_get_schema` `frame` | 2,794 | 1,765 |
  | `klein_get_history`, default | 1,873 to 1,894 | 763 to 776 |
  | `tools/list`, plain / with the preview | 4,953 / 4,987 | 4,956 / 4,991 |

  | Timed e2e, 1 worker | Result | Budget |
  |---|---|---|
  | Agent edit to painted frame, 21 edits | median 42 ms, p95 61, max 63 | 100 ms |
  | 10 s 1080p60 export | 12.1 s (hardware H.264), 13.5 s (x264) | 20 s |
  | Pan and zoom, 5,000 nodes | 60 fps median, frame p95 16.7 to 16.8 ms | 60 fps |
  | Dragging, 5,000 nodes | 60 fps, preview p95 3 ms | 4 ms |
  | Playing 300 layers | 60 fps, paint p95 3.6 ms | 60 fps |

  - **One-`set` apply at 49,898 nodes (`scripts/bench-m10.ts 49900`):** p50 101.5 to 109.9 ms here against
    104.5 to 127.1 ms for the commit before M18's code, six runs alternating on a machine that was busy. No
    regression, and both sides sit above the 100 ms budget only for the load: M15 measured 89 ms on the same
    code path. The owner should run it once on an idle machine.
  - Connect is 5 to 10 ms slower: the front end now starts the daemon while it connects. The first call is
    what it buys.
  - **Benchmark briefs that should move** (the owner's paid run): brief 1 and 3 (calls and turns: refusals
    that fix in one try, smaller schema answers, the first call), brief 3 and 6 (`klein_job` calls: 2 where
    there were 4, or none for a short export), brief 4 (`resolved` reads: the apply's answer now asks for
    one), brief 5 (theme ops: 3 where there were 28 to 51; note the count is of ops as sent).

- **Task 13, the benchmark.** At `6b7bdf5`, Opus 5.6 (`claude-opus-5-6`), sealed as in M12, `--boxes`. 21 runs,
  $32.57 (M17: $34.29). The runner asked for the alias `opus`, which had moved: M16 and M17 ran `claude-opus-5-5`
  (read from each transcript's init event). This entry first said Opus 5.5; M19 found the change and pinned the
  model.

  | Brief | Runs passed | Cost per run | Calls per run | What failed | M17 |
  |---|---|---|---|---|---|
  | 1 Landing + export | 1 / 3 | $2.10, $2.38, $1.79 | 31, 35, 28 | run 2: 60.2 % of 405 boxes within 1 px; run 3: 7 small ellipses, no icon op | 2 / 3 |
  | 2 Five-screen flow | 1 / 3 | $2.06, $2.18, $2.07 | 33, 38, 31 | runs 2 and 3: some cards hand-built, not instances | 3 / 3 |
  | 3 18 s launch video | 3 / 3 | $1.63, $1.38, $1.45 | 35, 31, 34 | | 0 / 3 |
  | 4 Design-system sheet | 2 / 3 | $1.53, $1.26, $1.76 | 32, 32, 47 | run 1: no `resolved` reads | 0 / 3 |
  | 5 Edit someone's file | 0 / 3 | $2.05, $1.97, $1.90 | 53, 56, 49 | dark theme through a mode, in 44 to 63 ops (≤ 20) | 0 / 3 |
  | 6 Launch video with music | 3 / 3 | $1.17, $1.23, $1.23 | 29, 34, 34 | | 3 / 3 |
  | 7 Import and HTML | 3 / 3 | $0.43, $0.48, $0.52 | 14, 15, 17 | | 3 / 3 |

  Per pass (briefs 1 to 5): 184, 192 and 189 calls, $9.37, $9.16 and $8.98. Every pass meets the $10 limit and
  none meets 170 calls (M17: passes 2 and 3 met both). 13 of 21 runs pass (M17: 11). 0 non-Klein tool calls.

  Read against M17 with care, because the model changed (M19's analysis, measured). Opus 5.6 makes 2.8 tool
  calls per response where 5.5 made 1.35: per pass, 67, 69 and 66 rounds against 138, 117 and 122, for about
  the same calls, lower cost and about 300 s less wall time. So the call limit now counts calls a response
  makes at once. Brief 3's gain is Klein's: the export now waits, so `klein_job` is called less. Brief 4's is
  not shown to be: the apply's hint to read `resolved` came 12 times and was followed once, and briefs 1 to 5
  hold 2 resolved reads in all. M19's scorer review found three of the brief 1 and 2 failures were the
  scorer's: brief 1 run 3's icons came through `icon` ops inside scripts, and brief 2's "hand-built cards"
  were a variant board and library sections. Rescored, brief 1 passes 2 of 3 and brief 2 passes 3 of 3.

  Brief 5 did not move: every run used the `mode` op (3 each) and none used `bind`; the file's
  colours are plain hex, so each run made 13 or so variables and bound them one `set` at a time. The fix is
  to point at `bind` where agents look first (the refusal or advisory after a plain colour, the `variables`
  topic), not a new op. Brief 1 run 2's boxes (60.2 %) are a real miss, taken up in M19.
