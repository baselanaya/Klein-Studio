# Security review: the script op

M15 Task 6. The plan ([v1-product.md](../plans/v1-product.md) M15) lets the script op be on by default only after
a written review of its test suite. This is that review. The code is `packages/host/src/script.ts` (the sandbox)
and `scripted`, `outside` and the `allow` check in `packages/host/src/tools.ts` (how its ops are applied). The
suite is `packages/host/test/script.test.ts`.

**Verdict: on by default.** Every test below passes and no issue found in the review is open. What is left is
listed at the end; none of it lets a script do more than the agent could do with `klein_apply` by hand.

## What the op is

`{"op":"script","id":"<node id>","src":"<JavaScript>","seed":0}`, one per `klein_apply` call. `src` runs as a
function body with two arguments, `snapshot` (the node `id` and everything inside it, as plain data, frozen) and
`emit(op)`. The script emits ops or returns a list of them. Those ops then go through the same path as ops an
agent writes: persona op rules, leases, approval for a deleted page or scene, core validation, lint, one
transaction. The transaction's history entry keeps `src` and `seed`.

## Threat model

The script is written by the agent, so it is as trusted as the agent's tool calls and no more. A prompt-injected
agent can send any source. The daemon is shared by every agent and tab of the user, runs as the user, and can
read and write their files. So:

| Threat | What would happen | Control |
|---|---|---|
| Escape to Node | Code execution as the user: files, network, other documents | QuickJS compiled to WASM, in a `worker_thread`. The QuickJS context has no host function: the inputs go in as two strings and a number, and one string comes out. No `std` or `os` module, no module loader |
| Reach into the host through values | A getter, proxy or `toJSON` running in the daemon; prototype pollution of the daemon's objects | The result is made into a JSON string inside QuickJS. The worker copies that string out, the daemon `JSON.parse`s it and checks it with zod. No live handle crosses |
| Denial of service | The daemon stops answering every agent and tab | The script runs in another thread. QuickJS's interrupt handler stops it at 2 s; the daemon terminates the worker 300 ms later whatever happened. The WASM memory has a hard maximum. One script at a time per document |
| Effects past review | Changes the person does not see | Output is ops only, applied atomically as one transaction; the lane, diff, undo and revert see it like any other. The history entry and the lane show the source and seed |
| Writing outside its target | A script asked to fill one frame rewrites the rest of the document | Every node the ops create, set, move or delete must be the target or inside it, before and after (a dry run); the target may not move |
| Widening a persona | A reviewer runs a script that does what it may not | `script` is a persona permission: `reviewer` and `exporter` never have it, and `klein.agents.json` can only take it away. A persona's op rules check the script's ops on the same dry run as any ops |
| Non-determinism | The same call gives different ops, so a person cannot reproduce what ran | `Math.random` is a seeded generator (mulberry32) that the script cannot replace; `Date`, `WeakRef`, `FinalizationRegistry` and `SharedArrayBuffer` are removed; promise jobs are never run |

## The escape suite

Each test is in `packages/host/test/script.test.ts`, `describe("escape suite")` unless named otherwise. All pass.

| Test | What it does | What it shows |
|---|---|---|
| nothing of the host is reachable | `typeof` each of `process`, `require`, `module`, `globalThis.process`, `setTimeout`, `setInterval`, `queueMicrotask`, `fetch`, `Date`, `WeakRef`, `FinalizationRegistry`, `WebAssembly`, `SharedArrayBuffer`, `Atomics`, `std`, `os`, `Buffer`, `console`, `performance` | Every one is `undefined`: no Node global, no timer, no network, no clock, no nested WASM |
| the constructor chain reaches only the sandbox's global | `(function(){}).constructor("return this")()` and `[].constructor.constructor(...)`, then lists the global's lowercase names | Both give QuickJS's own `globalThis`, with no `process`; the only names left are the language's (`eval`, `parseInt`, ...), none from the host, and the `__klein_*` inputs have been deleted |
| import loads nothing | `import("node:fs")` with handlers, a `Promise.then`, a returned `import()` promise, and a static `import` | Handlers never run (no job queue is pumped), a returned promise is not a list of ops (refused), a static import is a syntax error: there is no module loader |
| prototype pollution never reaches the host | Sets `Object.prototype.polluted` and `Array.prototype.op` in QuickJS, and returns ops with `__proto__` and `constructor.prototype` keys | The daemon's `({}).polluted` stays `undefined`; the op's prototype is `Object.prototype`; the nested keys arrive as inert data |
| getters, proxies and toJSON | Returns a `Proxy`, an object with a getter, an object with `toJSON`, and one whose `toJSON` never ends | The daemon gets plain objects; the looping `toJSON` runs in QuickJS and is stopped at 2 s |
| an endless loop is stopped at 2 s | `for (;;) {}`, and one that catches inside the loop | Both are refused `script-failed` "ran longer than 2 s"; QuickJS's interrupt cannot be caught |
| a worker that never yields is terminated | A worker that says it is ready and then spins without QuickJS | The daemon's own timer terminates it at 2.3 s: the limit does not depend on the interrupt handler |
| memory is capped at 64 MB | 1 MB strings pushed forever; a 256 MB string; a 4-billion-element array filled | Each is refused "more than 64 MB of memory" |
| deep recursion | Unbounded recursion, and recursion that catches the overflow and recurses again | Refused, "stack overflowed"; the daemon is unaffected |
| at most 2,000 ops | 2,000 emitted (accepted), 2,001 emitted, 2,001 returned | The 2,001st is refused either way |
| the source is at most 256 kB | A source just over 256,000 bytes | Refused `too-large` before a worker starts |
| the result must be ops | Returns `1`, `[1]`, `[{}]`, a promise, ops named `script`, `claim` or `release`; throws; a syntax error | Each is refused `script-failed` with the reason. A script cannot run a script or take a lease |
| one script at a time; the daemon answers | Starts an endless script, then a second on the same document, then `klein_get_outline` | The second is refused `busy`; the outline answers in under 500 ms while the first runs; after the first is refused, a script runs again |
| a script changes only its target | Ops that rename the page, move a node out, move the target, create on the page, delete the target's parent | Each is refused `bad-value`; a move into the target from inside it is applied |
| a script op is checked first | Two scripts in one call, a node that does not exist, a `$ref` no earlier op made, a negative seed, a non-string source, an unknown field | Each is refused before any worker starts |
| a script among other ops (M19) | Ops before the script make its node and a child; ops after it set a node it made and a node outside it | The script sees what the ops before it made; the call is one revision that one `klein_revert steps: 1` takes back |
| the call stays atomic | An op before the script, a script whose second op names a missing node, a later op that fails; and a failing op before an endless script | Nothing applies; each problem names its op in the call and, for the script's, `script_op`; the endless script never runs |
| only the script's ops are held to its node | The agent's own ops outside the node before and after a script that also sets a node outside it; then the same with a script that stays inside | The first is refused at the script's op, naming the node outside; the second applies, the agent's ops included |
| a dry run | `dry_run: true` | The script runs and nothing changes |
| fuzz (top level) | 60 sources of up to four statements from a grammar of hostile expressions (`globalThis`, `this`, `arguments`, `emit`, proxies, symbols, BigInts, `constructor`, prototype writes, throwing getters, nested script ops) | Each run ends in ops that are plain objects with a string `op` (never `script`, `claim` or `release`) or in a `Refused`; nothing else is thrown and the test process is unharmed |
| personas | A reviewer's script that only writes comments; a persona with `only_kinds: ["text"]` whose script makes a frame; a designer's script; `klein.agents.json` with `script: false` and `script: true` | The reviewer is refused `not-allowed`; op rules refuse the frame; the designer's runs; the file turns scripts off and cannot turn them on |
| 200 cards (top level) | One script creates 200 frames | One revision, one history entry with the source and seed, one `klein_revert steps: 1` takes all 200 back |
| determinism (top level) | The same source, snapshot and seed, for random seeds | The same ops every time; another seed gives other ops |

## Found while reviewing

- **QuickJS's memory limit did not limit.** quickjs-emscripten 0.32.0 is built without `malloc_usable_size`, so
  the runtime counts 8 bytes per allocation and `setMemoryLimit(64 MB)` let a script use 600 MB (0.31.0 is the
  same). Fixed: the worker gives QuickJS its own `WebAssembly.Memory` with a maximum of 16 MB (what the runtime
  starts with) plus 64 MB, so `malloc` fails there and QuickJS throws `out of memory`. The test above failed
  before the fix. `setMemoryLimit` is still set, for a later build that can count.
- **A function sent to the worker as text was rewritten** by the test runner (`import()` became a helper from a
  scope the worker does not have), and a bundler would do the same to `require`. The worker is now plain source
  text and uses `process.getBuiltinModule`.
- **A dry run made other ids than the apply after it** (M19). Ids were random per run, so a script that read the
  dry run of the ops before it would have emitted ops on ids the real apply never made. Fixed: each call draws one
  seed, and every run of the call (each dry run, the apply) makes its ids from it. The seed comes from
  `node:crypto` per call, so the ids are no easier to guess than before.

## What is left

- **The WASM boundary is the wall.** A memory-safety bug in QuickJS gives a script control of the WASM instance,
  not of the worker: WASM can call only the functions Emscripten imports (memory growth, an abort, a clock), and
  none of them reads a file or opens a socket. A bug in V8's WASM engine itself would reach the worker, which has
  Node's APIs and the user's rights (with an empty `env`). That is the same trust every WASM sandbox in Node rests
  on. To upgrade: run the worker as a separate process with an OS sandbox (seccomp, a macOS sandbox profile) if a
  script ever handles input from outside the agent.
- **The worker can read the inputs it was given**: the source, the seed and the snapshot, which the agent could
  read anyway.
- **The 64 MB includes the snapshot.** A script on a very large subtree has less room; it is refused with the
  memory message, and a smaller target fixes it.
- **Reading outside the target.** The ops may refer to nodes outside the target (copy from, an instance of a
  component, a variable binding), as an agent's own ops may; they cannot change them. The snapshot holds only the
  target's subtree, so the script must be given such ids in its source.
- **Ops around a script cost dry runs** (M19). The ops before a script run as a dry run, so the script sees what
  they made, and the check that holds the script to its node splits the call's dry run at the script's ops. A part
  that fails on its own counts more of the call as the script's: the check may refuse an op the agent wrote, and
  never lets one of the script's through. A script first in its call needs no dry run before it; one last needs
  none after.
- **Time near the limit.** A script that ends at about 2 s may finish on one run and not the next. The ops it
  makes, when it finishes, are still the same.
- **The history shows a long source cut** at 4,000 characters in `klein_get_history`; the lane and the history log
  keep all of it.
- **Concurrency is per document, not per daemon.** Scripts on different documents run in parallel, each in its
  own worker with its own 80 MB. A daemon-wide cap was not needed for one person's agents.
- **Turning it off.** `klein.agents.json` with `"script": false` for a persona (or for `full`) takes it away.
