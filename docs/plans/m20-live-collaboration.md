# M20 Live Collaboration

**Goal:** two people work on one document at once. Each sees where the other is: their cursor, their selection,
their page and their playhead. Each person's undo takes back only their own steps. The second person reaches the
first person's daemon over TLS with an invite the first person makes, and nothing is hosted (decision 11). The
v1 plan's words: "two people live on one document (presence, cursors, playheads) on the replica protocol"
([v1-product.md](v1-product.md) §11, decision 10).

**What the code says.** Three read-only explorations, of the sync protocol, of how tabs and agents connect, and of
what the editor shows about others. Every point is from reading the code; none was run.

- **The daemon is already the relay.** It orders every write and sends the resolved ops to every tab. A tab keeps
  a read-only replica and draws its unanswered edits on top of it, again on each new state. Its own values stay on
  screen until they land, which is the client half of the design architecture §8 cites. Tabs never rebase.
- **Every tab is one actor.** It is `PERSON`, id `editor`, name "You", written into both the daemon and the editor.
  With two people there would be one undo stack, so either one's undo takes back the other's last edit.
- **A tab takes any edit by `editor` as its own.** With two tabs, one tab's edit drops the other's pending edit
  from its screen early. The pending edit flickers until its own transaction arrives. This already happens with one
  person's two tabs; no test covers it.
- **Only agents have presence.** `activity`, cursors, tints, chips and the build-in all check `kind === "agent"`. A
  tab sends its selection, page and viewport to the daemon, which keeps them per tab and relays them to no one.
  The pointer and the playhead never leave the tab.
- **The editor is reachable from this machine only.** It listens on 127.0.0.1, and its sign-in is a one-use
  code that lives 30 s, which the daemon opens in the local browser. A cookie session carries no identity. The one
  remote path is `klein serve --http --listen`, which serves MCP with TLS and a token.
- **Whoever has a tab acts as the owner.** Any tab writes the owner's `editor.json`, switches approvals for every
  document, answers an agent's approval, and exports into the owner's folder.
- **The CLI's name is chosen by the client.** An MCP client that calls itself `klein-cli` becomes a person. It
  cannot skip an approval or widen its persona, but its edits draw no agent cursor, tint or chip.

## Decisions

The owner gave product decisions to the lead (decisions.md rows 10 to 20).

1. **The owner's daemon is the relay.** No client gets a Session of its own. Architecture §8 planned one per
   client and a relay "deployed on a small host", because a single writer would not survive network latency.
   Decision 11 has since ruled out the host. The tab's overlay already keeps its unanswered edits on screen, which
   is the reason §8 gave for a Session per client. M20 measures this at 150 ms of added latency (Task 5).
2. **A guest reaches it over TLS, with an invite.** The owner names the address and the certificate. The daemon
   prints a one-use link in the owner's terminal. No tool makes an invite, so an agent cannot let anyone in.
3. **Identity.** The owner stays `editor`, so the history and undo stacks of every existing document still match. A
   guest is `guest:<invite id>`, with the name the owner gives. "You" is said by the viewer's own tab, not stored.
4. **A guest edits and looks.** A guest can apply, undo and redo their own steps, revert, and view a revision.
   Approvals, the approvals setting, settings, exports, uploads, device models, branches and merges stay the owner's.
   Bought device models are licensed to the owner (decisions 8 and 13), so a guest's tab draws the built-in devices.
5. **Presence is told and forgotten.** It works like `activity`, plus a list of who is here when a tab connects.
6. **Colours.** Pink means an agent. A person is shown in one of the accents the viewer did not pick, in the order
   people joined.

## Data shapes

```ts
type Role = "owner" | "guest";
/** What a cookie session carries from M20: the person it signs in. */
type Signed = { keys: Set<string>; render: boolean; created: number; seen: number; actor: Actor; role: Role };

// daemon to tab, first on every connection
type Hello = { type: "hello"; you: Actor; role: Role; tab: string };
// a transaction from a tab names the tab and the request it answers
type Tx = { type: "tx"; ops: readonly ResolvedOp[]; tag?: string } & HistoryEntry; // tag: `${tab}:${n}`
// tab to daemon: on change, the pointer at most 30 times a second
type Presence = {
  type: "presence";
  page?: string;
  pointer?: [number, number]; // page space
  selection: string[];
  viewport?: [number, number, number, number];
  t?: number;
  playing?: boolean;
};
// daemon to every other tab of the document; a person's own other tabs are not told of them
type Peer = Omit<Presence, "type"> & { actor: Actor; at: number };
type PeerMessage = { type: "peer"; peer: Peer } | { type: "peers"; list: Peer[] } | { type: "peer-left"; id: string };

type Invite = { id: string; key: string; name: string; expires: number }; // key: the document's
```

## Global Constraints

- Everything in the M0 to M19 plans' Global Constraints still holds.
- `tools/list` does not change. No tool is added: the budget has 15 tokens left with the preview.
- No hosted service and no accounts. Any listener off loopback needs TLS, as `klein serve --http --listen` does.
- An agent can neither make an invite nor read a guest's view. `klein_get_editor_state` reads the owner's tabs.
- Presence costs no frame while nothing moves, and the 60 fps budgets of architecture §11 hold with a peer moving.
- The benchmark runs once at the end, on `claude-opus-5-6`.

## Tasks

### Task 1: Each person is their own actor

- [x] A tab is told who it is (`hello`). A transaction from a tab names the tab and the request (`tag`), and the
  overlay matches its own edit by the tag. A test with two tabs of one person first shows the flicker.
- [x] The person's actor comes from the session. Undo, revert, merge, comments and the lane use it, and the
  owner is `editor` as before. "You" is said by the tab. The owner's name is set in Settings and is "Owner" until
  then, so a guest's tab names the owner's edits.
- [x] An MCP client cannot call itself `klein-cli`: only the CLI is a person at a terminal.

### Task 2: A guest reaches the document

- [x] `klein share <doc> --listen <host:port> --cert <file> --key <file> [--name <guest>]`. The daemon serves the
  editor over TLS at that address and prints one invite link.
- [x] `/join?invite=` signs in a guest to that document only, with a `Secure` cookie. Host and Origin are the
  listen address's. An invite works once, within its time limit, and a guest session ends as an owner's does
  (8 h idle, 24 h).
- [x] Every route and message is checked for a guest, by the daemon, and the owner's things are refused.
- [x] The threat model in docs/security, a security review of the branch, and limits on failed joins and on
  guest sessions.

### Task 3: Presence between people

- [x] `presence` from each tab, relayed as `peer` to the document's other tabs, `peers` on connect and
  `peer-left` on close, bounded as `cleanState` bounds the state today.
- [x] Approvals go to the owner's tabs, and `klein_get_editor_state` reads them (built in Task 2).

### Task 4: Seeing each other

- [x] A peer's cursor, named and smoothed, shown while they are on the same page; their selection outlined;
  their page in the Pages list; their playhead in the timeline; who is here in the top bar, with a way to go to
  them.
- [x] A peer's edit never moves the view.
- [x] A screen reader hears when someone joins or leaves.

### Task 5: Acceptance

- [x] Two people in e2e: the owner on loopback, a guest through an invite over TLS. Each sees the other's cursor
  within 150 ms on this machine, each one's undo takes back only their own edit, and at 150 ms of added latency an
  edit in flight stays on screen while the other person's lands.
- [x] `npm run check`, build, untimed and timed e2e, and the benchmark once.

## Deviations

Filled in as each task is built.

- **Built before launch.** The v1 plan puts M20 after launch (§12.1): it waits until the single-person product is
  public and measured. It was built now, under the owner's instruction to carry on through the remaining
  milestones. The launch steps of docs/release.md, the npm publish and the MCP Registry among them, still wait for
  the owner.
- **Skipped.** No `architect` bakeoff: the data shapes above follow from the code as it is, and no choice in them
  is open between designs. The listen mode gets a security review of the branch instead (Task 2).
- **Task 1: a tab opens on `hello`.** A tab asks the daemon for nothing until `hello` has come, rather than from
  the socket's open. So the tag of each request is known as it goes. A change made before then is refused at once,
  as one made offline is.
- **Task 1: only an apply is tagged.** An undo, redo, revert or merge from a tab carries no tag. The overlay holds
  only applies, so nothing waits to match the others, and the core's undo and merge take no tag.
- **Task 1: no person is named on screen yet.** Only the undo counts read the tab's own actor. The lane, the
  activity chips and approvals name agents only, so the tab draws no "You" today. Task 4 names peers by `you`.
- **Task 1: the owner's name is read at sign-in.** The daemon reads it from the settings when a code is redeemed,
  and a saved name changes every owner session at once, so the next change carries it. A tab keeps the `you` its
  `hello` gave until it connects again; it reads only the id.
- **Task 1: `session()` on the editor server.** The one function that makes a session is inside the editor
  server. `EditorServer.session(real, actor, role)` lets the daemon make one with no code, so the test of two
  people signs in a second actor before invites exist. Nothing a tab or an agent sends reaches it.
- **Approvals and editor state moved to Task 2.** They are role checks beside a guest's other refusals, in the
  same handler, so one agent built them all and the presence relay of Task 3 touched none of them.
- **Task 2: `--listen <addr>` and `--port <n>`.** Not `--listen <host:port>`: the flags follow `klein serve`'s.
  `--port` is 0 unless given, any free port, and the link names the one taken.
- **Task 2: `share` is a daemon method, not a tool.** `tools/list` is unchanged. The CLI's call stays open while
  sharing, and the daemon sends the link to that connection alone, as an event. The open connection keeps the
  daemon from exiting when idle.
- **Task 2: a session belongs to the listener that made it.** A cookie is taken only at that listener, whatever
  its role, so a guest's does nothing on loopback and the owner's nothing at the guest listener. The binding is by
  listener, not by role, so `session(real, actor, "guest")` still signs in a guest on loopback for tests.
- **Task 2: `/join` answers with a page, not a redirect.** Measured in Chrome with Playwright, from a link on
  another site: a 303 to the editor is still a cross-site navigation. With `SameSite=Strict` it carries no cookie;
  with `Lax` it carries one, and the Fetch Metadata check refuses it. A page of the listener's own origin that goes
  on with `<meta http-equiv="refresh">` makes the next request same-origin, which carries the Strict cookie. So
  the cookie stays Strict. e2e/share.spec.ts checks it.
- **Task 2: the cookie is `__Host-klein_guest`.** With that prefix the browser takes the cookie only if it is
  `Secure`, has no `Domain` and has `Path=/`.
- **Task 2: `guest=1` in the editor's URL.** The join page sends the guest on with it. The tab then asks for none
  of the owner's things (settings, devices, uploads) and offers no export, approvals setting, image tool or name.
  It is only a hint: the daemon decides what a guest may do.
- **Task 2: an agent's activity reaches a guest only from a call on their document.** A call that names no
  document is told at every document in the agent's folders, and a branch call at the last document the agent
  worked on, so a guest heard of work elsewhere. `trackActivity` now marks the events of a call that named the
  document itself, and a guest's tab gets only those, with only that document's node ids.
- **Task 2: a good invite gets through the limit.** After 20 wrong invites in a minute, only wrong ones are
  answered 429. A limit that shut joining for everyone would let whoever sends wrong ones lock the guest out.
- **Task 2: the render tab is not the owner either.** The owner's things (approvals, settings, branches, the
  replay of requests) now go to the owner's tabs only, which leaves out the daemon's render tab. It never used
  them.
- **Task 2: the review's four findings are fixed.** A target `new URL()` could not read ended the daemon; a
  type that was not a string threw in the guest's check; wrong invites locked out a good one; a guest heard of
  agents' work across the folder and on branches. docs/security lists them, and a test of each failed first.
- **A peer's `at` is stamped by the tab that receives it** (Task 4), not by the daemon. A guest's machine has
  its own clock, and the fade and the playing playhead compare `at` with the viewer's.
- **Colours are kept while a person is there** (Task 4). A newcomer takes the lowest free one, so no one changes
  colour when someone else leaves. Each tab counts what it was told, so `peers` should be sent in the order
  people joined.
- **Holding the view covers more than the refit** (Task 4). The first layers another person puts on an empty
  page already shown are not fitted either, and their edit counts as already seen, so a later redraw does not
  pull the view to it. Any actor but the tab's own is someone else, which includes the CLI.
- **Names keep their letters** (Task 4). `monogram` and `displayName` split on ASCII only, which cut a name such
  as Zoë short.
- **Task 3: `state` is extended; there is no `presence` message.** A tab already sends what it shows, so it gains
  `pointer`, `t` and `playing`. The daemon keeps those three apart from the editor state, so
  `klein_get_editor_state` answers as before.
- **Task 3: `t` is the playhead as the message is sent.** A receiver moves a playing head on from when it heard it,
  so a `t` kept from when play began would send the head back with every move of the pointer. A tab still sends
  nothing per frame. The daemon moves a playing `t` on by its own clock for someone who joins later.
- **Task 3: a newcomer is told of at once.** The others get a `peer` with an empty selection before the tab has
  said anything, so who is here does not wait for it.
- **Task 3: two people in a browser without an invite.** `e2e/peers.spec.ts` runs the editor server in the test and
  signs each in with `session()`. Task 5 covers the invite and TLS.
- **Task 5: two people in e2e, measured on this machine.** `e2e/together.spec.ts` has the owner on loopback and a
  guest from a real `klein share` over TLS. A pointer move is heard in the other tab at p50 12 to 20 ms and p95 25
  to 30 ms, 20 moves each way, in 5 runs alone and 1 beside four other specs at three workers. The wire takes
  about 1 ms. The rest was the two limits of 30 a second: a move soon after the last waits in its tab, and the
  daemon's limit was 34 ms, a little longer than the tab's 33.3 ms, so a steady pointer waited there too, from 0
  to 34 ms, a little longer with each message. The daemon's limit is now 30 ms, shorter than the tab's, and in 3
  runs after it p95 was 19 to 25 ms, p50 11 to 18 ms: what is left is the tab's own limit. The spec's budget is
  150 ms here and 1 s on CI, whose two shared cores draw in software, as `e2e/live.spec.ts` does.
- **Task 5: an edit in flight, frame by frame.** With the guest's socket held 150 ms each way, in one run timed
  frame by frame the owner's change landed on the guest's tab 150 ms after the guest's nudge was drawn, and the
  guest's own 283 ms after. In 3 more runs the nudge stayed drawn through the 7 or 8 frames between. With the
  overlay from before Task 1, which took any edit by `editor` as the tab's own, the test fails in 3 runs of 3: the
  guest's handles go back to where they were before the nudge for those frames.
- **Task 5: the share's setup is one module.** `e2e/guest.ts` makes the certificate, runs `klein share`, opens the
  guest's browser and follows the invite. `e2e/share.spec.ts` and `e2e/together.spec.ts` both import it.
- **Review: a tab far behind in reading is cut off, and a guest has 4 tabs.** Every message to a tab goes through
  one function. Past 64 MiB unread, it closes the tab's socket instead of sending more, for any tab. The tab
  connects again and is sent the whole document. The 64 MiB are what `ws` counts as not yet sent: the security
  review's verifier measured the daemon's heap grow about 64 MiB for each tab that stopped reading, and about
  240 MiB for a guest's 4. The presence relay keeps its own 1 MiB skip, as presence is lossy. A guest's fifth tab
  is refused with 429. An owner's tab cut off this way counts as a sign-out for approvals, so an agent's
  destructive change waits for the person instead of finding nobody to ask.
- **Review: the guest listener closes a connection that says nothing.** Its TLS handshake has 10 s, a quiet
  connection 10 s, the headers 10 s and the request 30 s, each checked every second. `ws` sets an upgraded socket's
  timeout to 0, so an open tab stays. The listener keeps at most 64 connections, so it never takes the file
  descriptors the daemon needs for its saves and the owner's tabs, and 16 from one address, so one client cannot
  take them all. The HTTP server no longer times out a socket it hands to an upgrade, so a refused upgrade is
  closed once answered. A share's end signs its guest out at once, not at the daemon's next look at its sessions,
  and a second later closes every connection to the listener still open, upgraded or not.
- **Review: a guest's session may make 30 changes a second, and 60 at once.** One token bucket per guest session
  counts apply, undo, redo, revert, `at` and `resync`, and each tab the guest opens, since a new tab is sent the
  whole document; `state` is presence, and costs only its time (the entry on time, below). The rest are answered
  `not-allowed`, "Too many changes at once. Wait a moment.", a `resync` is dropped, and a tab's upgrade is refused
  with 429, after which the editor tries again with its usual backoff. The editor sends one message for each repeat
  of a held key: an arrow, Ctrl+Z, a number field's arrows, or Left and Right through the lane. Windows, KDE and X11
  repeat at 25 to 30 a second, under the limit. GNOME's default and macOS's fastest setting repeat at 33, so a key
  held for 20 seconds meets it. The client's `at` now gives the daemon's reason when it refuses, so the lane shows
  it instead of saying the revision is too old.
- **Review: a key outside the session is refused with 401, open or not.** The asset route and the upgrade check the
  session's keys first, so a 404 is only for a key the session holds and a path that names nothing. A guest could
  tell which documents the daemon had open by 401 against 404. The owner's editor reads no status but 413 from
  these, and a browser cannot see an upgrade's status, so its messages are the same.
- **Review: the address bound decides.** The guest listener checks `server.address()` once it listens, and closes
  and refuses one bound to every address: `0.0.0.0`, `::` or `::ffff:0.0.0.0`. The text check missed
  `::ffff:0.0.0.0` and `::ffff:0:0`, which bind as the whole of IPv4, and any name that leads to `0.0.0.0`.
- **Review: a share keeps a copy of the document as it starts.** A guest's changes are history, and the session
  keeps 500 revisions, so a guest could push the owner's out of reach in a tenth of a second (at 30 a second, in
  some 15). The daemon copies the file to `journal/shared/<name>.<time>.klein` in the state folder, beside the
  history logs, before it tells the link, and `klein share` prints the copy's path in one line. A copy that cannot
  be made ends the share before it starts. The asset store only adds files, and a guest may not add one, so the
  copy's assets stay reachable.
- **Review: the limits count by the monotonic clock.** The guest's limit on changes read the system's clock. Put
  back an hour, as NTP or a person may, it refused every change and every new tab of the guest for that hour. The
  presence relay waited by the same clock, so a person's pointer stayed where it was for as long. Both read
  `performance.now()` now.
- **Review: a guest's message costs the daemon's time it takes.** The bucket counted messages, and one heavy
  message costs the daemon what hundreds of light ones do. Ten changes of 9,000 new layers each, which fail at their
  last op, held the daemon 7.5 s on a 5,000-layer document, and a request of the owner's waited 3.7 s. A guest who
  sent changes of 4,000 new layers for 20 s had all of the daemon's time, and the owner's requests waited 1.3 s at
  the median. A message now costs a token for each 10 ms from before its parse to after its answer, by
  `performance.now()`, and a change a token at least. A tab's connecting is charged the same way, its snapshot
  included. `state` costs its time only, 0.06 ms, and while the session holds less than a token it is dropped, as
  the rest are refused. The brief said a token and one more for each 10 ms. A move on a 5,000-layer document takes
  10 ms on a disk that syncs, as each save is synced, and 4.7 ms on tmpfs, so that rule charged 2 tokens for each
  repeat of a held arrow. In 3 runs of 20 s at 30 a second, 269 to 274 of 600 were refused, the first after 2 s
  (148 and 149 on tmpfs, after 4 s). With the token covering the first 10 ms: 0, 0 and 13 refused, the 13 after
  18.9 s in a run where one move took 217 ms; none on tmpfs; none for a held undo; and 1 and 2, after 19 s, for a
  held arrow on the page's 50 frames at once. At 33 a second the burst lasts 10 to 12 s on a disk that syncs. Now
  one of the ten heavy changes is let in, the ten take 0.86 s, and the owner's request waits 30 ms. The 20 s attack
  has 33% of the daemon, and the owner's requests wait 1 ms at the median and 457 ms at most. With 9,000 new
  layers a change, the most a guest's message holds, it has 34% and the owner waits 761 ms at most.
- **Review: a guest's tab that keeps sending once refused is cut off.** A refused message still costs the daemon
  its reading: a MiB of `[{},{},…]` takes 12 ms to parse. A tab that takes its session below -60 tokens is
  terminated, and the session's next tab is refused with 429 until it holds a token again. Flooding such `state`
  messages, a tab was cut off once 143 were sent, after 2 s, and could open again 2.3 s later.
- **Review: a guest's message is 1 MiB at most.** The daemon's time on one message grows faster than its size: on
  `hello.klein`, 0.95 MiB of new layers took 0.49 s, 2 MiB 2.0 s and 3.75 MiB 6.4 s. The guest's door has its own
  `WebSocketServer` with `maxPayload` of 1 MiB, so `ws` closes a larger message with 1009 before the daemon parses
  it. The owner's keeps 4 MiB. The editor's largest ordinary message is a paste: the 4,949 layers of
  `grid-5000.klein` are 0.94 MiB, and the 5,000 its clipboard holds at most 0.95 MiB. Layers like those of
  `tidewell-landing.klein` take 246 bytes each, so a paste of more than about 4,300 of them is over 1 MiB. In a real
  Chrome, a guest's change padded past 1 MiB closed the tab with 1009, the tab connected again with the document as
  the daemon has it, showed "Klein is not answering. The change was not made", and its next change landed. So the
  daemon's `hello` now says `most`, the most the tab may send, and the editor refuses a larger change itself: "This
  change is too large to send at once. Change fewer layers at a time." It drops a larger `state` too, which it would
  otherwise send again on each reconnect.
- **Review: the history log is cut back by its size too.** A line holds a whole transaction, and the log was cut
  only at 1,000 lines, so a guest, an agent or the owner could grow it to gigabytes: 40 changes of a MiB of text
  made it 79 MiB, and a restart reads all of it. Past 64 MiB it now keeps the newest lines that fit in 32, at most
  500, and the newest always, however large. The same 40 changes cut it from 65 MiB to 30 at the 33rd, which took
  117 ms on tmpfs against 10 for the others, and it ended at 44 MiB. A restart went on from rev 40 with the 22
  lines kept as its history, and undo took back the last of them. So a restart after large transactions restores
  fewer than 500. Where the log's oldest line is a revert of a revision cut away, the lane is dropped and rev and
  the document stand, as with a log cut at 1,000.
- **Review: a guest's tab that answers no ping is cut off.** A guest's network can go away without a word, and the
  daemon kept such a tab, one of the guest's 4, for good: an open tab is never closed for being quiet. Every 15 s
  the daemon pings each guest's tab and terminates one that has not answered the ping before, so it leaves within
  30 s, with `peer-left` when it was the person's last tab, as a closed one does. The owner's tabs are not pinged.
  The interval stops with the server. `pingMs` sets it for the test, whose client answers no ping
  (`autoPong: false`).
- **The benchmark (Task 5).** At `791e6af`, `claude-opus-5-6` on every run, sealed, `--boxes`. 21 runs, $28.66
  (M19: $30.18).

  | Brief | Runs passed | Cost per run | Calls per run | What failed | M19 |
  |---|---|---|---|---|---|
  | 1 Landing + export | 3 / 3 | $1.34, $1.36, $1.39 | 17, 19, 16 | | 3 / 3 |
  | 2 Five-screen flow | 3 / 3 | $1.70, $1.99, $1.53 | 20, 28, 24 | | 3 / 3 |
  | 3 18 s launch video | 2 / 3 | $1.39, $1.85, $1.30 | 36, 64, 29 | run 2: 64 calls (≤ 40), 4 `klein_job` calls (≤ 3), no filmstrip of the stage | 2 / 3 |
  | 4 Design-system sheet | 1 / 3 | $1.55, $1.37, $1.41 | 26, 27, 20 | runs 2 and 3: no `resolved` read | 1 / 3 |
  | 5 Edit someone's file | 0 / 3 | $1.76, $1.80, $1.82 | 40, 41, 42 | dark theme in 30, 33 and 24 ops (≤ 20) | 0 / 3 |
  | 6 Launch video with music | 3 / 3 | $1.06, $1.32, $1.16 | 26, 30, 28 | | 3 / 3 |
  | 7 Import and HTML | 3 / 3 | $0.56, $0.45, $0.55 | 16, 14, 17 | | 3 / 3 |

  Per pass (briefs 1 to 5): 139, 179 and 131 calls in 56, 64 and 53 rounds, $7.74, $8.37 and $7.45. Pass 2 is
  over its limit of 170 calls, by brief 3 run 2's 64. 15 of 21 runs pass, as in M19, and 0 tool calls left Klein.
  Brief 1's boxes are 100 % within 1 px in every run, of 413, 391 and 439 layers. The benchmark fails on briefs 4
  and 5, as in M19, and on pass 2:
  - Brief 3 run 2: the render browser could not start WebGL for the whole run. Every 3D still, filmstrip and png
    export, and both video jobs, failed with `bad-value`, "THREE.WebGLRenderer: Error creating WebGL context.",
    and a hint to read the schema. Runs 1 and 3 painted the stage, and each run has a daemon and a render browser
    of its own, so the cause is the machine at the time, not the document or the code (inferred). The agent
    changed the scene's size, time, lights, bloom and shadows to get a picture, then made a flat stand-in from PNGs
    of the phone. The two answers that sent it that way are fixed below.
  - Briefs 4 and 5 fail on the two criteria the owner has yet to decide (M19's plan). Brief 4's runs 2 and 3
    checked their bindings without a `resolved` read. Brief 5's runs made the dark theme in 30, 33 and 24 counted
    ops, M19's in 24, 32 and 25.
- **After the benchmark.** Two answers the run found, and one more its review found, fixed and measured by tests,
  not by a paid run:
  - A 3D paint whose browser cannot start WebGL is refused `no-webgl`. Its hint says the document is fine, not to
    change the scene for it, that a smaller scale or `max_px` needs less of the GPU, and that 2D stills still
    paint. The stage painter's message says so too, so a video job's `error` and `suggest_camera`'s
    `render_error` carry it.
  - A context lost while painting gave a black stage and no error, as three draws nothing then and `readPixels`
    reads zeros. The painter's context has no alpha, so every pixel of a good read is opaque: a read whose first
    pixel is not is a paint that found nothing, and is `no-webgl` too. Chrome may say the context is lost only
    after that read.
  - `klein_export` with `wait_seconds` carries a failed job's `error`, as `klein_job` does, so the reason needs
    no second call.
- **Acceptance.** `npm run check` (1,476 tests) and the build pass. The browser tests ran while the machine's GPU
  was out of memory, so tests that paint with WebGL failed by turns, on m20 and on main alike:
  - Untimed, 3 workers: 203 of 211 pass. The 8 that fail paint 3D or film video. Their logs say WebGL could not
    start or a shader did not compile, and one answer is the new `no-webgl`. 7 of the 8 pass at 1 worker. main,
    run the same way, fails tests of the same kind.
  - `pack.spec.ts:44` fails at 1 worker on m20 and on main. With the daemon's browser on software GL
    (`KLEIN_CHROME_GPU=0`), its frame checks pass: the pack's MP4s are the normal export's frames. It then runs
    out of its 600 s in the second pack, as software painting is slower.
  - Timed, 1 worker: 5 of 6 pass. The two-shot camera move at 60 fps fails on m20 and on main alike: the
    browser's log says `GL_OUT_OF_MEMORY`, and Chrome then blocks new WebGL contexts, so the scrub draws nothing.
    It is not verified in M20. M20 changes only the stage painter's error messages, and how it reads a lost
    context.
  - CI, first run (1065068): four browser tests failed on Linux, and `klein share`'s tests failed on Windows.
    macOS got no runner, as GitHub had none free. Each failure was a race that a loaded machine meets and this
    one did not:
    - A dialog's close event is a task of its own, and Chrome runs input first. The palette ran its command on
      that event and cleared its search there, so Ctrl+K and a search typed before it lost the search. Settings
      stayed open in the app's state until it, so a `?` before it opened nothing. The palette now runs the
      command as it closes, and both ignore a close event that comes after they were asked for again. Two tests
      make each race certain and fail without the fix. The review found the same race in Present and Export:
      each ask now mounts a fresh dialog of theirs, so the late close event meets the one it closed.
    - A guest's tab sent its pointer on a socket that was closing, which Chrome logs as an error. Every send now
      checks the socket is open.
    - The daemon-stops test filtered the tab's refused retries before the last one; the tab now closes first.
    - On Windows, a test cannot send Ctrl-C: `kill("SIGINT")` ends the process outright. The share tests expect
      that there, and their cleanup waits for each process to go, as Windows keeps a folder a live process works
      in.
    - CI's second run (ad35b13) passed on Windows. On Ubuntu, the test of a share whose daemon goes looked
      once for its listener to be shut, as the command heard the daemon go first; it now waits for it.
    - After these: `npm run check` (1,477 tests) passes, and so do the 24 browser tests of the four files that
      failed. A full untimed run, with the GPU out of memory again, failed 16: those that paint 3D or video, or
      log Skia's shader error, and the peers test, whose canvas locator found the editor's CPU canvas too. It
      now takes the first, as other tests do.
