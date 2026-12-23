# M15 Trust, Reach and Review Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** agents can be given different powers, reach Klein over HTTP, work variants in parallel, and get loops
without giving up review ([v1-product.md](v1-product.md) §8, §13.1; acceptance is there and is not repeated here).

**Order.** Review channels first (comments, leases), because they are small, need nothing else and every later task
can use them. Then trust (personas, then approval without an editor, which reads the persona's policy), then reach
(HTTP, which takes the persona from its token), then the script op (a permission personas grant), the MCP App
preview, and Explorations last: it is the largest, and it needs personas (one agent per branch) and leases.
The first emergency cut is the MCP App preview, then remote `--listen` (loopback HTTP stays).

**Architecture:**

- **Comments** are a kind (`comment`) in the document, anchored to a node by id, written with `klein_apply`
  like any node, so history, undo, revert and the lane see them. They draw nowhere.
- **Personas** are read by the daemon from `klein.agents.json` at the workspace root (beside the documents), never
  from a call. A connection's persona is fixed at its handshake (`klein mcp --as <name>`); tools a persona lacks are
  neither listed nor callable, and its op rules are checked in the daemon before a transaction is applied.
- **Leases** are daemon state per document (not saved): a claim names a frame and its connection; writes by other
  connections inside it are refused with `locked`; a lease ends on release or when its connection closes.
- **HTTP** is the same tool table behind `createMcpHandler`, served by the daemon on loopback with a bearer token;
  the token names its persona.
- **The script op** is lowered (as `stagger` is): QuickJS in a worker returns ops, which then go through the same
  validation, lint and transaction. The transaction stores the source.
- **Explorations** keep branches in the file as a fork revision and the branch's own transactions; reads and
  applies take `branch`. Merge works on cells (node, property).

## Global Constraints

- Everything in the M0 to M14 plans' Global Constraints still holds.
- `tools/list` stays under 5,000 tokens in every mode (4,999 in `all` at the start): every new argument is paid for
  by trimming a description; no new tool.
- A one-`set` apply at 49,898 nodes stays within 92 ms set_p50 (85.6 at the start). Compare with the previous commit
  on the same machine, alternating runs, at least six each: one run varies by about 8 ms.
- Nothing an agent sends can widen its own powers: persona, lease owner and branch permissions come from the
  connection, never from arguments.
- Each task ends with `npm run check` passing, the e2e specs it touches passing, a Deviations entry and its box
  ticked.

## M15a: review channels and trust

### Task 1: Comments

- [x] A `comment` kind (`text`, `on` a node id, `resolved`, `author` set by the daemon from the actor); it draws
  nothing and is ignored by lint, export and codegen. `klein_find_nodes` finds open comments; `klein_get_outline`
  counts them. Scripted acceptance: an agent finds an open comment, fixes its node and resolves it.

### Task 2: Leases

- [x] `{op:"claim", id}` and `{op:"release", id}` on a frame; another connection's write inside a claimed frame is
  refused `locked` (naming the holder), the holder's goes through; the lease ends on release or disconnect.
  Two-client contract test.

### Task 3: Personas

- [x] `klein.agents.json` with `reviewer`, `designer`, `exporter` and `full` built in (the file may redefine or
  add); each persona has tools, op rules (designer: no deleting pages or components) and an approval policy per
  destructive class (`auto`, `ask`, `deny`). `klein mcp --as <name>` fixes it per connection; the daemon enforces
  it. A `reviewer` connection lists only review tools. Contract test per persona's refusals. Klein tools cannot
  write the file.

### Task 4: Approval without an editor

- [x] A destructive transaction with no editor attached asks through `input_required` where the client supports
  it; otherwise the persona's policy decides (`auto` is today's behaviour). Contract test with the SDK client
  answering yes and no.

## M15b: reach and loops

### Task 5: Streamable HTTP and remote mode

- [x] `klein serve --http` on loopback with a bearer token from the daemon; no OAuth advertised. `--listen <addr>`
  needs TLS and a token, and takes the persona from the token. The contract suite passes over HTTP; no token, a
  wrong `Origin`, and a non-loopback address without `--listen` are refused, each tested.

### Task 6: The script op

- [x] `{op:"script", src, seed?}` runs in QuickJS (WASM) in a worker: a read-only snapshot of the target subtree
  and a seeded random, nothing else; 64 MB, 2 s CPU (terminated), 2,000 ops, 256 kB source, one at a time per
  document. The ops go through the normal path; the transaction stores the source. Escape and fuzz suite; 200
  cards from one script is one revertible transaction; same source, snapshot and seed give the same ops. A written
  security review of the suite before it is on by default; `reviewer` never has it.

### Task 7: MCP App preview

- [x] A `ui://klein/preview` resource on `klein_render_image` and `klein_apply`: a filmstrip, before and after,
  approve and revert (through `klein_revert`). Text and image fallbacks always. Tested in a test host.

## M15c: Explorations

### Task 8: Branches in core

- [x] A branch is a fork revision plus its own transactions, stored one per line; `{op:"branch"}` makes one;
  merge on cells with `conflicts` and `prefer`; cherry-pick by transaction. Property tests as §13.1 says.

### Task 9: Branches through the tools and the editor

- [x] `branch` on reads, applies and renders; `compare_to: "branch:<name>"`; three clients in parallel each see
  their branch; the editor shows up to four branches side by side; e2e compare, merge, revert.

### Task 10: Phase acceptance

- [x] Every check above, the benchmark once (paid), the plan's Deviations, tag `milestone-m15`.

### The benchmark, once, at the end of M15

At `65021de`, Opus 5.5, sealed as in M12, `--boxes`. 21 runs, $36.32 (M14: $42.41).

| Brief | Runs passed | Cost per run | Calls per run | What failed | M14 |
|---|---|---|---|---|---|
| 1 Landing + export | 3 / 3 | $2.61, $2.48, $2.37 | 41, 28, 28 | | 3 / 3 |
| 2 Five-screen flow | 3 / 3 | $2.14, $2.04, $2.36 | 17, 20, 34 | | 1 / 3 |
| 3 18 s launch video | 2 / 3 | $2.06, $1.52, $1.41 | 39, 39, 34 | run 1: 7 `klein_job` calls (≤ 3) | 2 / 3 |
| 4 Design-system sheet | 1 / 3 | $1.56, $1.76, $1.60 | 26, 35, 25 | runs 2, 3: no `resolved` reads | 1 / 3 |
| 5 Edit someone's file | 0 / 3 | $2.65, $2.64, $2.13 | 57, 64, 51 | dark theme through a mode, in 49 to 55 ops (≤ 20) | 0 / 3 |
| 6 Launch video with music | 3 / 3 | $1.08, $1.21, $1.23 | 31, 36, 37 | | 3 / 3 |
| 7 Import and HTML | 3 / 3 | $0.47, $0.54, $0.46 | 13, 14, 13 | | 3 / 3 |

Per pass (briefs 1 to 5): 180, 186 and 172 calls, $11.03, $10.44 and $9.86: still over 170 calls and, in two
passes, $10, so the benchmark fails, as M14's did, by less. 0 non-Klein tool calls in 21 runs. M15 added trust and
reach, not new help for these briefs; brief 5's op count (the agents make the mode, then re-bind layers one by one)
and brief 4's missing `resolved` reads are carried to M16, whose brand kits and brand guard touch both.

## Deviations

- **Task 1:** a comment is a child of the document, as a variable is, not of the node it is on: `on` names the
  node, so nothing that walks pages, scenes or frames (drawing, layout, lint, every export, codegen) meets one, and
  none of them needed a skip. `author` is written by the session from the transaction's actor (its name, else its
  id), so it holds for the editor's writes as well as the daemon's; an op that sets it is refused `protected`, and
  a copied comment is the copier's. `on` takes an id or a `$ref` from the same call and must name a node that is
  there; deleting the node deletes its comments in the same transaction, as it does the blocks that animate it, so
  undo brings both back. `klein_get_outline` leaves comments out of its list and returns `comments`, the number of
  open ones (absent at 0); `klein_find_nodes` lists them with `kind` and `prop: resolved = false`, and its `text`
  also matches a comment's text. Both are in the schema note for `comment` and the ops topic; `tools/list` is
  unchanged at 4,999 tokens, since only klein_apply, klein_export and klein_job carry an output schema there.
- **Found by Task 1:** the editor took every child of the document but variables for a page, so a style, a font, a
  collection and now a comment showed in the page list. It now takes
  pages and scenes only. Comments are not shown in the editor (optional in the plan): their writes are chips in the
  lane like any other. One-`set` apply at 49,898 nodes, six runs each, alternating with the previous commit:
  set_p50 median 86.9 ms against 85.5, inside one run's spread.
- **Task 2:** a lease is held by the connection's actor id, which the daemon makes from the connection (its name
  and the id the daemon gave it), so nothing in a call names or borrows a holder; the daemon drops a connection's
  leases when its socket closes (`startDaemon` `onDisconnect`). The map lives in the workspace, per real path, and
  survives the file being reloaded. Claims and releases go in a `klein_apply` call of their own (mixed with other
  ops: `bad-value`); they add no revision, are not in the history and undo does not touch them, and a dry run only
  checks. A claim must name a frame that is there (`bad-value`, `unknown-node`); a claim on, inside or around
  another connection's claim is `locked`, while one's own may nest; releasing another's lease is `locked`, and
  releasing what nobody holds changes nothing. A write is checked by dry-running it when another connection holds
  a lease on the document: every node it creates, sets, moves or deletes is looked up in the document before and
  after, so a move in and a move out are both caught however the ops are written. With no such lease the check is
  one map lookup: set_p50 85.4 ms at 49,898 nodes. `klein_revert` with `to_rev` is refused `locked` while another
  connection holds any lease on the document; `steps` is refused the same way (a shortcut: undo has no dry run to tell which frames it would reach), and both are checked again right before the revert, after any approval wait.
  **The person is not bound by leases:** the editor writes through its own session, not `klein_apply`, so they can
  always override an agent. The CLI's daemon connection is bound like any other connection, since its name is
  chosen by the client. `locked` is a host problem code, not a core one; the ops topic documents both ops, and
  `tools/list` is unchanged at 4,999 tokens.
- **Task 3:** the persona travels in the rpc handshake (`{ mac, name, roots, as }`), as the name and roots do,
  and the daemon resolves it there from `klein.agents.json` in the connection's first root (`klein mcp`'s
  `--root`, else its folder): the workspace, not each document's folder, so one file governs every document the
  connection can reach. It is kept on the connection, so a later `set_roots`, a tool argument or the client's name
  cannot change it (each tested). The front end reads the file too, only to list the persona's tools and to stop
  at launch (exit 2, with the file's path and the first problem) on a bad file or an unknown name; the daemon
  refuses such a connection the same way. A file entry for a built-in replaces only the fields it gives; a new
  persona starts from `full`. Fields: `tools`, `only_kinds`, `no_delete` (kinds, or `component`: a frame with
  `component: true`) and `approvals` (`delete`: deleting a page or a scene; `restore`: `klein_revert to_rev`).
  **Reviewer:** the `review` mode's tools plus `klein_apply`, which may only touch `comment` nodes (create, set,
  resolve, delete) and may not claim frames; `klein_revert` stays, because `steps` undoes only the reviewer's own
  transactions (its comments), while `to_rev` reaches everyone's work and is `deny`. So a reviewer's tools/list is
  the review tools and `klein_apply` (11 tools), not the `review` mode exactly. **Designer:** all tools; may not
  delete a page or a component, and unmarking a component (`component: false`) or deleting what holds one counts
  as deleting it. Undoing its own steps may still remove a page it made. **Exporter:** the reads, `klein_export`,
  `klein_job`; both approval classes `deny`. **Full:** today's behaviour. Policies: `ask` is today's (the editor
  asks where one is attached, and with none the change goes ahead until Task 4), `auto` never asks, `deny` refuses.
  **Modes:** a persona offers its tools and `--tools` narrows them (both may narrow; the list is the
  intersection). Every refusal is the new host code `not-allowed` (documented in the ops topic); tools the front
  end does not list stay `bad-value` "not offered" there, and the daemon checks the persona's tools in `callTool`
  for any front end. Op rules are read from a dry run of the transaction before any approval is asked and again
  right before the apply (as leases are), so `full`, which has none, pays one property test: set_p50 85.0, 85.1,
  88.3 ms at 49,898 nodes. Only exports name a file, and `exportPath` refuses `klein.agents.json` as a name;
  documents end in `.klein` and assets are named by hash. Out of scope and documented (README, mcp.md §6): an
  agent with a shell can edit any file the person can. `tools/list` is unchanged (no description or schema bytes
  added): full and designer 16 tools, 4,999 tokens; reviewer 11, 3,668; exporter 11, 2,998 (each tested under
  5,000).
  **After review:** the security review found that the workspace file could widen a built-in persona or set
  `auto`, and a cloned repository can carry one. A file now only narrows: tools and kinds intersect, `no_delete`
  adds, and the stricter approval wins, so no file grants `auto` (a shortcut: a user-level config could, if wanted).
  A persona with op rules (`designer`, `reviewer`, or any with `only_kinds` or `no_delete`) may not restore a whole
  revision, since one from before a page or a component was made deletes it (a shortcut until a restore is checked
  node by node).
- **Task 4:** the daemon decides and the front end asks. With policy `ask` and no tab showing the document (the
  editor's `approve` now answers `nobody` for that, apart from `none` for the person's `auto` setting, which still
  asks nobody), a call whose front end said its client can ask is answered with the question and a token: 16
  random bytes the daemon keeps 5 minutes beside the approval key (actor, document, digest of the effect, as
  before). The question is the editor dialog's words: who, the label in quotes, a line per page, scene or revision.
  The front end returns `input_required` with one form elicitation (`approve`, boolean `allow`) and the token as
  `requestState`; on 2025-11-25 the SDK's shim sends the same as an elicitation request, so both eras work (both
  tested). The front end tells the daemon "can ask" and the answer in an `ask` field of the rpc message beside
  `params`, never inside the arguments, which are parsed strictly. On the retry the daemon takes the answer only if
  the token names a question it asked about this key, and spends the token whatever it was for: a yes sent with
  another transaction, a second time, with a made-up token or with none is no answer, and the call is asked
  about anew (tested over the wire with a manual-mode client). Accept with `allow: true` applies; accept with
  `false`, decline or cancel is `approval-denied`. The SDK's `requestState` codec (HMAC) is not used: the token
  is looked up in the daemon, so a forged or altered one names nothing. A client that does not declare
  elicitation (form, or empty) gets today's behaviour, `ask` with nobody to ask goes ahead, as the plan says;
  `deny` is the policy that never applies unasked. **Trust:** `inputResponses` is filled by the client
  application, not by the model, which writes only arguments; but MCP gives no proof that a human answered, and a
  client that answers elicitations itself (or one an agent with a shell writes, with the daemon's secret) can say
  yes. Since the fallback without the capability is to apply, asking through the client can only add refusals,
  never remove one, so it is on wherever the client can ask; mcp.md §6 says it is not a guarantee and that the
  editor or `deny` is. The editor path is unchanged: with a tab, only the tab answers, and the client is not
  asked. `tools/list` is unchanged (no description or schema bytes): all 4,999 tokens. Nothing is on the apply's
  hot path (the question is reached only from a delete of a page or scene or a `to_rev` restore).
- **Task 5:** `klein serve --http` is a second front end in the CLI, not a listener inside the daemon: it makes one
  daemon connection with the persona of `--as` (the same rpc handshake as `klein mcp`, which shares the code), so
  persona, op rules, leases and approvals are the daemon's unchanged, and the tool logic is not forked. Over it,
  the SDK's `createMcpHandler` (stateless, legacy handshake accepted) at `/mcp`, through `node:http` or, with TLS,
  `node:https`; no new dependency. **The token** is made by the front end, not the daemon: 32 random bytes as hex
  in `http-<persona>.token` in the daemon's runtime directory, written whole and linked as the discovery file is,
  mode 0600 in the private 0700 directory, and read back under the same checks (a link, a file of another user or
  a readable one is refused). (After review: it was first kept per persona across restarts, but a token
  outliving its server could open another root or mode of the same persona, and a client sending it to a port
  whose server had stopped could hand it to whoever took the port. It is now new per server, in
  `http-<port>.token`, and removed when the server stops; the cost is re-adding the client after a restart.) A
  token lives as long as its server, so the persona comes from the token, never from a request. The server prints the URL and the token file, never the
  token, and the `claude mcp add --transport http ... --header 'Authorization: Bearer ${KLEIN_TOKEN}'` line after `export KLEIN_TOKEN="$(cat <file>)"` (after review: `$(cat)` inside the command put the token in `claude`'s arguments, which other users can read).
  **Checks**, in order: `Host` (421, loopback mode only: behind `--listen` the tunnel picks the name and TLS stops
  rebinding), `Origin` if present must be the server's own (403), the bearer token through rpc.ts `sameHex` (shape
  first, then constant time; 401 with no OAuth metadata), the path (404), the body at most `MAX_REQUEST` (512,000
  bytes, the daemon's own call cap; 413 by content-length or while reading). Timeouts: 10 s for headers, 30 s for
  the request; answers are not timed (approvals, SSE). `--listen` refuses to start without `--cert` and `--key`;
  without it the bind is 127.0.0.1 (tested by connecting on a non-loopback address of the machine, skipped where
  there is none). TLS is tested with an openssl self-signed certificate (skipped without openssl: node:crypto
  cannot make one). **Found:** `createMcpHandler` makes a server per request, so the Tasks store had to be shared
  (`createServer` takes it): without that, `tasks/get` answers "Task not found" (tested). A server costs 1.2 ms
  to build. **Shortcuts:** every client of one server is one actor (shared leases and undo; run one server per
  agent); a token is per persona name, not per workspace; resource-updated notifications are not pushed over HTTP
  (no listen stream is wired to them); a 2025-era HTTP client is never asked through elicitation (each request is
  a fresh server that never saw its capabilities), so `ask` goes ahead as for any client that cannot ask. The
  contract subset over HTTP: tools/list (16, under 5,000 tokens), apply, render, a png export, the reviewer's
  `not-allowed`, and an export task and `klein_job` against a fake daemon. `tools/list` is unchanged; set_p50
  88.9 ms (one run; the apply path is untouched).
- **Task 7:** the SDK (2.6.0) has no MCP Apps support and `@modelcontextprotocol/ext-apps` is not installed, so
  the page speaks the protocol itself in a short inline script (`packages/mcp/src/preview.ts`): no new
  dependency, nothing fetched, since hosts block the network. The `_meta.ui.resourceUri` is added to `klein_apply`
  and `klein_render_image` in `tools/list` only for a client that declares `io.modelcontextprotocol/ui` (per
  request on 2026-07-28, at initialize on 2025-11-25), so no other client's list or answers change (tested equal).
  The resource is listed in `resources/list` and is the same for every client. Its 34 tokens were paid by trimming
  six descriptions (`klein_get_outline`, `klein_get_nodes`, `klein_check`, `klein_open_in_editor`,
  `klein_get_editor_state`, `klein_get_history`), none of `klein_apply`'s: with the preview, all and designer 4,998,
  motion 4,822, design 4,711, reviewer 3,687, exporter 3,000, review 2,351 (each mode and persona tested); without
  it, all is 4,963 (design 4,676, motion 4,787, review 2,334). **Before and after:** an apply returns only the after, so the page asks the server for
  `klein_render_image compare_to: rev - 1` of the node the apply rendered (a shortcut: it compares with the document
  as it is now, so later changes show too). **Revert** is `klein_revert to_rev: rev - 1`, as the plan says (with the
  revision): it also undoes later work, goes through the restore approval like any `to_rev`, and personas with op
  rules are refused it (the page shows the refusal). `steps: 1` was not used: it undoes the agent's last
  transaction, which is this one only if nothing came after. **Approve** only acknowledges in the page; nothing is
  sent. **Scrubbing:** the filmstrip is the server's one sheet with its times under it, not a scrubber (a shortcut:
  a slider calling `klein_render_image t` per position, if wanted). **Tested** in a test host of our own, not the
  ext-apps one (not installed): an SDK client declaring the extension lists the tools, sees the URI, reads the
  page and checks its MIME type and that it has no URL to fetch and no `innerHTML`; Playwright runs the page in a
  sandboxed frame under a fake parent (`e2e/preview.spec.ts`): images load, the agent's label with markup in it
  stays text, `tools/call` carries the right arguments for the compare and the revert, a refused revert says why.
  Not done: the manual check in Claude Desktop with a screenshot (v1-product §8), host theme from `hostContext`
  (the page follows `prefers-color-scheme`), and `visibility` (both tools stay visible to model and app).
  **After review:** Revert first sent `klein_revert {to_rev: rev - 1}`, a restore that also takes everyone's later
  work. It now undoes this transaction alone (`steps: 1`), and only while `klein_get_history` shows it is still
  the agent's newest; otherwise the page refuses and points to the editor. A race with the agent's own next apply
  remains (a shortcut: a `klein_revert` argument naming the rev to undo would close it, at about 10 tokens).
- **Task 6:** the op is `{op:"script", id, src, seed?}`: `id` names the target, since the snapshot and the "inside
  the target" rule need one. It goes alone in its call (as claims do), so its ops have no `$ref`s from around it and
  the transaction is the script's. **Dependency:** `quickjs-emscripten` 0.32.0 (published 2026-02-16), pinned in
  `@klein/host` and `klein-studio` (the bin bundles workspace code and keeps npm packages external); it brings its
  own `quickjs-emscripten-core`, `@jitl/quickjs-ffi-types` and four `@jitl/quickjs-wasmfile-*` variants, of
  which only `RELEASE_SYNC` is loaded. **Sandbox** (`host/src/script.ts`): one `worker_threads` worker per run,
  given its source as text (`eval: true`, `process.getBuiltinModule`) because a function's text was rewritten by
  the test runner and would be by a bundler, an empty `env` and V8 resource limits. In it, a QuickJS context with
  no host function: the snapshot and source go in as strings and the seed as a number, a prelude in QuickJS
  deletes them from the global, removes `Date`, `WeakRef`, `FinalizationRegistry` and `SharedArrayBuffer`,
  defines `Math.random` as a seeded mulberry32 (non-writable), deep-freezes the snapshot, and runs `src` with
  `new Function("snapshot", "emit", src)`; the ops leave as one JSON string made in QuickJS (getters, proxies and
  `toJSON` run there), which the daemon parses and checks with zod (records with a string `op`, at most 2,000, no
  `script`, `claim` or `release`). Promise jobs are never run, and there is no module loader. Limits: QuickJS's
  interrupt handler at 2 s from the start of the script (after QuickJS loads, up to 10 s), the daemon's
  `terminate()` at 2.3 s, stack 512 kB, source 256,000 bytes (`too-large`), one per document (`busy`, a Set in the
  daemon). **Found:** quickjs-emscripten's builds have no `malloc_usable_size`, so QuickJS counts 8 bytes per
  allocation and `setMemoryLimit` let a script take 600 MB (0.31.0 the same). The worker now hands QuickJS a
  `WebAssembly.Memory` whose maximum is the 16 MB it starts with plus 64 MB, so `malloc` fails there; the snapshot
  counts against it. **Path** (`tools.ts`): `scripted` checks the op, the persona and the node, then lazily imports
  `script.ts`, so an apply without a script never loads QuickJS; the ops replace the call's, and from there it is
  the normal path (persona op rules, leases, the approval for a deleted page, `applyBatch`, lint). The `allow` dry
  run that op rules use also refuses (`bad-value`) any node created, set, moved or deleted that is not the target
  or inside it, before and after, and a move of the target; an override is placed by its instance. Reading outside
  (a copy source, a component) is allowed, as by hand. **Stored:** `Transaction.script` (`{src, seed}`) goes to
  the history entry, the session event, the replica message, the daemon's history log (so a restart keeps it) and
  `klein_get_history` (as `script`, the source cut at 4,000 characters; that output schema is not in tools/list).
  The editor's lane shows "Made by this script, seed N" and the source in the chip's menu. **Personas:** a new
  `script` field: `full` and `designer` true, `reviewer` and `exporter` false; `klein.agents.json` takes only
  `"script": false`, so it narrows, and that is also the off switch. Problem codes: `script-failed` (new, with a
  hint) and `busy` (its hint made general). **Review:** [docs/security/script-op.md](../security/script-op.md)
  covers the threat model, each escape test and what it shows, and what is left (the WASM boundary is the wall; the
  worker could be an OS-sandboxed process if scripts ever take outside input). The suite passes and nothing is
  open, so the op is on by default. A worker costs about 20 ms to start. **tools/list:** the apply description
  gains the script line; paid for by shorter klein_revert, klein_open_in_editor and approval wording: all 4,997
  tokens (was 4,999), design 4,709, motion 4,820, review 2,343, full and designer 4,997, reviewer 3,678, exporter
  2,998. **Bench:** set_p50 at 49,898 nodes, six runs each alternating with the previous commit: median 86.9 ms
  (82.7 to 91.6) against 88.1 (81.6 to 89.0); the apply path gained only a test for a script op.
- **Task 8:** **Storage.** A branch is kept beside the document's history log, in the daemon's private journal
  folder, not in the `.klein` file nor in the workspace: `<journal>/branches/<sha256 of the real path>/<name>.jsonl`.
  Its first line is `{fork, hash}` (main's revision at the fork and the SHA-256 of main's file text there), then one
  line per transaction as the history log has it, without its hash (`Logged`: rev, actor, label, at, ops, inverse, reverts,
  unreverts, script). The fork names a revision of that log, which is this daemon's and not the file's, so a branch
  file carried by git to another machine would name revisions it never had; and a file in the workspace would be
  input from anyone who can write there, replayed without validation. So the `.klein` file never changes for branch
  work (Task 9's round trip holds trivially), and one more transaction on a branch is one more line in its file
  (Task 9's "touches one line" holds there, not in git). **Forking copies nothing:** `create` writes the header line;
  the branch's document is built on first use from `main.at(fork)` plus its lines (`openBranch`), checked against
  the hash, and kept in the daemon. Its session is a normal `Session` (`openSession` with the lines as history), so
  undo, redo, revert, restore and `at` work on a branch as on main, and survive a restart (tested).
  **Bounds:** names match `^[a-z0-9][a-z0-9-]{0,31}$` (`bad-value`), at most 16 per document (`limit`), at most 500
  transactions per branch (the session's history length, so `at(fork)` and every pick stay reachable): a new
  `openSession` option `last` makes apply, commit, restore, undo, redo and revert answer `limit` past it (dry runs
  still run). Bounded storage is then 16 files of 501 lines, with the same per-line shortcut as the history log.
  **Shortcut:** a branch is rebuilt from main's history, which keeps 500 transactions and nothing from before the
  file was changed outside Klein; past that, opening the branch is `stale-rev` and its file is kept (tested). In a
  running daemon an opened branch keeps working, since it holds its own base. The upgrade, if branches must live
  that long: write the cells main changes after a fork into the branch file.
  **Merge** (`mergeOps`, core) is three-way on cells, the same cells the session stamps: `node` (that it exists),
  `name`, `place` (parent and order key, kept as they are, so a second merge sees the same keys) and `p/<prop>` (a
  value of null is absent). A cell only theirs changed takes theirs; one both changed to the same value is nothing;
  one both changed to different values is a conflict, kept as ours unless `prefer: "theirs"`. Nodes are whole:
  theirs' new nodes are created with their ids, parents first; a node ours deleted that theirs changed is a
  conflict on `node`, and with `prefer: "theirs"` it comes back with what it held on theirs; a node theirs deleted
  goes, outermost first, with the comments and blocks that name it, unless ours changed or added anything in it or
  on it (a conflict, kept unless `prefer: "theirs"`). Theirs' moves are retried while any goes through, so a swap of
  nesting lands. What cannot be written whatever is preferred (no parent, a move into itself, the last page, a
  deletion that would take a node both sides keep) stays as ours and is a conflict with a `reason`. A conflict is
  `{id, cell, ours, theirs, kept, reason?}`; on a `node` cell, `ours` and `theirs` say "created", "changed",
  "deleted" or "unchanged". Conflicts are reported and the rest is applied: nothing is overwritten silently, and
  the merge is one transaction to undo. **Commit:** `Session.commit(actor, label, ops)` (new) applies resolved ops
  as one transaction on the undo stack, in the history and the history log like any other, after `checkNodes`
  (new, in apply.ts, sharing `applyBatch`'s reference checks): each node written must sit under a parent that takes
  it and hold valid props and references, the document keeps a page, no component cycle and its limits; only
  faults the merge introduced count, so a file's old ones block nothing. Ops that change nothing make no revision
  (`applied: false`), as `restore` does. Labels: `Merge <name>`, `Cherry-pick 2, 4 from <name>`. **Into a branch:**
  the common base is main at the older of the two forks. **Cherry-pick** takes each picked transaction in revision
  order as its own three-way merge, base `branch.at(rev - 1)`, theirs `branch.at(rev)`, so it carries exactly that
  transaction's cells; a target cell that is neither that transaction's before nor its after is a conflict, as in
  git. **Shortcut:** a branch merged twice merges from its fork both times, so a cell merged before and changed again
  on the branch is a conflict the second time (main has the merged value); record the merged revision as the
  branch's new base if that comes up. **The ops:** `readBranchOp` (core, strict zod) reads `{op:"branch", name}` and
  `{op:"merge", branch, pick?, prefer?}`; `Branches.run` (host) runs one from a call on a line (a merge goes into the
  line the call is on; `branch` from a branch is `bad-value`, since a branch forks main). They are not in
  `klein_apply`'s schema yet: `tools/list` is unchanged. **Tests:** core unit tests (replay and reopen, merge equals
  the branch, conflicts with each `prefer`, deletions both ways, a node added in a deleted one, crossing moves, the
  last page, cherry-picking 2 of 5 and undoing it, a pick of a missing revision, identity, the 500 bound, the op
  reader); property tests per v1-product §13.1 with the repo's fast-check intents (200 runs each, 3,000 once by
  hand): with no change on main a merge equals the branch and undo returns to the document before exactly; picking
  every transaction in order equals the merge; with random changes on both sides and each `prefer`, every cell
  changed on both is in `conflicts` (on the cell, or as a `node` conflict on its node or one holding it), every
  other cell equals the side that changed it, `prefer: "theirs"` gives theirs on every cell theirs changed and
  `"ours"` keeps ours on every cell ours changed (except conflicts with a reason), the result always parses, and
  undo returns exactly; the merge is deterministic (same ops and conflicts twice and from a rebuilt pair), and
  merging a branch into itself or an unchanged branch into main is no op. Host tests: one line per transaction, main
  and its file untouched, a restart keeps the document, revisions and undo, a merge saves main's file and undoes,
  the ops (a cherry-pick and a merge into another branch), names, the 16 limit, removal, and `stale-rev`.
  **Bench:** set_p50 at 49,898 nodes, six runs each alternating with the previous commit: median 88.9 ms (84.9 to 91.7) against 90.2 (85.7 to 90.9); main's apply gained one comparison (the `last` bound). **For Task 9:** `workspace.branches(real)` gives `Branches`: `list()` (`{name, fork, rev}`),
  `create(name)`, `session(name)` (a `Session`: read `doc`, `apply` with the same `lower`, `undo`, `at` and
  `history` as on main), `merge(name, actor, {into?, pick?, prefer?, dryRun?})` (a `MergeResult`: a `TxResult`
  with `conflicts`), `remove(name)`, and `run(op, actor, on?)` for an op `readBranchOp` accepted; each throws
  `Refused` as above. `compare_to: "branch:<name>"` renders `session(name).doc`. Left for Task 9: the tool wiring
  and its tokens, telling the editor about branch commits (a branch session's events go to its file only, not to
  `workspace.watch`), personas, leases and approvals on a branch's applies (each must be run against the branch's
  session, not main's), a remove op, and the editor.
- **Task 9:** **Shape.** `branch` is not an argument: any `doc` may be `<path>.klein#<name>`, parsed once in
  `openDoc` (the last `#` after a `.klein`), which then hands every tool the branch's session instead of main's.
  So reads, `klein_apply`, `klein_render_image`, `klein_export`, `klein_check`, `klein_get_history` and
  `klein_revert` take a branch with no schema bytes; an argument on eight tools would not have fitted. It is
  documented in the server's instructions (free) and the ops topic. A branch's stage, clip or scene video is
  refused (`bad-value`): the browser paints main's live document (a shortcut: send the render tab a branch's
  document if wanted); replay draws in CanvasKit and works. `klein_list_documents` lists `branches` (its output
  schema is not in tools/list). **Ops:** `{op:"branch", name}`, `{op:"branch", name, remove: true}` (new in core's
  `readBranchOp`) and `{op:"merge", branch, pick?, prefer?}` go alone in `klein_apply`. Making a branch adds no
  revision; the answer is a `changes` line `branched` or `removed`. A merge is not a separate path: one `trial`
  dry run (the transaction, or `Branches.merge` with `dryRun`) feeds the persona op rules, the delete approval and
  the lease check, then the merge runs; its `conflicts` come back in the result (`conflicts: unknown[]` in the
  output schema), `base_rev` is checked, `key` is not (a shortcut: a retried merge brings nothing new). Merging
  into another branch is a merge op on `file.klein#other`. **Leases** are keyed by document and branch
  (`<path>#<name>`), as v1-product §13.1 puts it (leases handle the parallel case within one branch): a frame
  claimed on main does not hold the branch's copy, and a merge into main is refused while another connection holds
  a frame it reaches. Approval keys carry the branch, so an answer for main is never one for a branch. A branch
  apply does not take main's save conflict or unsaved notice. **After review:** removing a branch with
  transactions deletes them past any undo, so it now asks under the persona's `delete` policy ("Delete branch
  <name> and its N changes"), is refused `locked` under another connection's lease on that branch, is
  `approval-stale` if the branch moved while the person decided, and drops the branch's leases; a persona with op
  rules may not remove one. Each branch now has a random `id` in its header line (in `BranchInfo` too), part of
  the approval key and compared again after the wait, since name, fork and rev repeat for a branch removed and
  made again with as many transactions (tested: that second removal is asked anew). **Notifying:** `openBranches` takes a `changed` callback, and the workspace tells its
  watchers `{path, branch}` on each commit, making and removal (a new `WatchEvent`). **Editor server:** each tab
  gets `{type:"branches", list}` on connecting and on every such event; it asks `{type:"branch", name}` for a
  branch's document (as `at`) and `{type:"merge", name, prefer?}`, merged into main as the person (not bound by
  leases, never asked), so the header's Undo takes the merge back in one step. **Editor:** a branch menu in the
  header (shown once the document has one) picks up to four; they are shown side by side over the canvas, each a
  read-only still of the current page drawn by the tab's `stillPng` (stage included), refetched when its rev
  moves, with a Merge button that lists conflicts ("Card width: main 300, green 200") and a "Take <name>'s"
  button (`prefer: "theirs"`). Shortcut: stills, not canvases, so pan, zoom and playhead are not synced; give each
  column a CanvasView if wanted. **tools/list:** the apply line `{"op":"branch"|"merge"}`, `branch:<name>` in
  `compare_to` and the `conflicts` field, paid for by shorter apply and klein_revert wording and a shorter
  `conflict` field: all and full and designer 4,953 (was 4,959), design 4,666, motion 4,777, review 2,307,
  reviewer 3,642, exporter 2,987; with the preview all 4,988, reviewer 3,677, exporter 3,005. **Tests:** host
  (`branch-tools.test.ts`): reads, apply, render, compare both ways, history and revert on a branch with main and
  its file untouched; names and placement; merge conflicts, `prefer`, dry run, a bad `pick`, the merge undone in
  one revert; a reviewer refused on a branch and on a merge, leases per branch, a script on a branch; watch events;
  removal's approvals, leases and staleness; a merge deleting a page refused under `deny`. Editor server: the
  branch list, a branch's document, a merge with its conflict, `prefer`, undo. Contract (`mcp.test.ts`): three SDK
  clients make a branch each and apply 10 transactions each in parallel; each one's reads and history show only its
  own; main and the file are byte for byte unchanged until one is merged (10 created, no conflicts), and the other
  branches stay. e2e (`branches.spec.ts`): three branches side by side, each picture holding its branch's colour,
  axe clean; merging one shows its conflict and the notice above the pictures; one Undo takes the merge back.
  **Bench:** set_p50 at 49,898 nodes, six runs each alternating with the previous commit (Task 8): median 88.4 ms (85.0 to 91.7) against 88.2 (83.0 to 93.8); main's apply gained one `lastIndexOf` in `openDoc` and one pass over the ops for a branch or merge op.
- **Task 10:** every check ran at `65021de`: `npm run check` (1,028 tests; one full run had a single failure that
  three reruns did not repeat, so one test is timing-sensitive and was not identified), untimed e2e 156, timed e2e 6,
  the encoder's 15 unit and 5 end-to-end tests, set_p50 89.3 ms at 49,898 nodes (limit 92). The paid benchmark is
  above.
