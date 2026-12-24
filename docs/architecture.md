# Klein: architecture

Status: proposal, 2026-12-16. Sources are cited as `[R-xx]` from [research.md](research.md). Terms in **bold** on
first use are defined in [../GLOSSARY.md](../GLOSSARY.md). Decisions that are hard to reverse have an ADR in [adr/](adr/).

## 1. Platform decision

### 1.1 Recommendation

**A web-technology editor that runs locally: a small Node process (`klein`) owns files and the MCP server and serves
the editor to the user's Chromium-class browser on `http://localhost` (bound to loopback only). The same editor bundle is deployed as a hosted
demo. A desktop shell is deferred, and when built it is Chromium-class (Electron, or Tauri once its CEF runtime is
stable). No Rust in the launch path.** (ADR 0001)

This is option (c) "hybrid" in its cheapest form: one isomorphic TypeScript core, two hosts now (local process, hosted
tab), a third later (desktop shell).

```
klein mcp      stdio MCP server for agents          (Node, starts the daemon if needed)
klein open f   opens the editor on a file            (Node daemon + the user's browser)
klein render / check / export / validate             (Node, headless)
demo site      the same editor, in-tab only          (static hosting)
```

### 1.2 Scored against the owner's criteria

| Criterion (in priority order) | (a) Browser-only site | (b) Rust desktop: Tauri 2 | (b') Rust native: wgpu + Vello/Skia | **(c) Local web host + hosted demo** |
|---|---|---|---|---|
| Local agents over MCP | Needs a local bridge anyway; a public origin talking to loopback triggers Chrome's permission prompt [R-T8]; no headless use without a tab | Good: app hosts the server | Best in theory: one binary does everything | **Good: stdio command, works headless on a file, the same document is live in the editor, which is served from a localhost origin (exempt from the prompt [R-T8]); no account, no cloud** |
| Local files and the live document | File pickers are Chromium-only [R-T26]; no path access | Full | Full | **Full: the Node process reads and writes the workspace** |
| Render performance | Good in Chrome; WebGL2 everywhere | **Poor on the owner's own setup:** WebKitGTK has NVIDIA blank-window and crash bugs, no WebGPU, and Tauri's docs recommend a non-WebGL fallback on Linux [R-T10, R-T11] | Fastest, but Vello is pre-1.0 and its CPU/hybrid paths are 0.0.x [R-T13] | Same as (a): Chrome's GPU stack, same on all three OSes |
| Video export | WebCodecs; software H.264 on Linux [R-T18] | WebCodecs unreliable in WebKitGTK (inference); FFmpeg sidecar possible | FFmpeg/NVENC | **WebCodecs now; the Node process can pipe frames to FFmpeg/NVENC later with no architecture change [R-S2]** |
| OS reach | Any OS with Chrome | Three builds to package and sign | Three builds, three GPU backends | Any OS with Node and Chrome/Edge/Chromium |
| Portfolio shareability | A URL | A download | A download (or WASM + WebGPU, uneven on Linux [R-T16]) | **A URL and one `npx` command** |
| Collaboration | Natural | Same libraries, more plumbing | Custom | Natural: the daemon is already a relay |
| Solo-dev feasibility | Lowest effort | Medium, plus Linux webview debugging | Highest: own text editing, IME, accessibility, UI toolkit, 3D renderer [R-T14] | **Low: one language, no shell to build before launch** |

**What decided it, stated plainly.** On the first criterion alone, a single native binary (b') would be the best
possible answer: nothing to install but the binary, headless GPU rendering and NVENC in the same process as the MCP
server. Option (c) is rated lower there because it needs Node and a Chromium-class browser on the machine, and its
headless 3D and video path drives that browser. Feasibility for one developer is what puts (c) above (b'). Against
(a) and against Tauri, (c) wins or ties on the first criterion without that help. If the owner would rather pay the
months, (b') is the alternative to choose, not Tauri.

**Verification still owed (spike S0, half a day, before M0):** WebGL2 on the GPU in Chrome on the dev machine
(`chrome://gpu`); a WebCodecs H.264 encode of 60 frames at 1080p; a page served from `http://localhost:<port>`
opening a WebSocket to the daemon with no permission prompt [R-T8 names `localhost`]; a stdio hello-world MCP server
seen by Claude Code and Codex. If any fails, this decision is reopened before code is written.

### 1.3 Rejected alternatives

- **(a) Browser-only site.** It fails the first criterion. Agents cannot reach a tab without a local process [R-T7],
  and once that process exists it should own the files and serve the app, which is option (c).
- **(b) Tauri 2 now.** The renderer would still be web code, so Rust buys only the shell, and on Linux that shell is
  WebKitGTK: the documented NVIDIA problems are on the owner's own machine class [R-T10]. The CEF runtime that would
  fix this is alpha [R-T12]. Revisit when it is stable.
- **(b') Fully native Rust (wgpu + Vello or Skia).** It is what Graphite and Penpot's new renderer point toward
  [R-T15, R-P3], and it would be the fastest. For one developer it means writing text editing, IME, accessibility, a
  UI toolkit and a PBR 3D renderer before the first screen appears, on a pre-1.0 vector renderer [R-T13]. The live
  demo would need WASM + WebGPU, which is still rolling out on Linux [R-T16]. Rejected on feasibility.
- **Rust core compiled to WASM, TypeScript UI** (Penpot's direction [R-P3]). Technically sound; it doubles the build
  and debugging surface and slows the first six milestones. Not needed to hit the performance budgets in section 11.
  Kept open: the core is pure and specified by property tests, so a hot module can be ported later.
- **Electron at launch.** It would remove two real weaknesses of (c): dependence on an installed Chromium-class
  browser (for the editor, and for 3D stills and video with no editor open) and browser-tab behaviour such as
  throttling when hidden. It costs packaging, signing and auto-update work on three OSes. Deferred to v1 as a wrapper
  around the same daemon and bundle; it moves into the launch if S0 or M7 shows the installed-browser path is fragile.
- **Remotion as the render engine** (the draft plan's export v2). Its licence is free only up to 3 people [R-T20] and
  it renders React DOM through headless Chrome, not Klein's scene. Klein steps its own `evaluate`.

### 1.4 If the owner wants Rust in the project

The honest places for it, in order of value: (1) a native encode sidecar that takes raw frames over a pipe and drives
NVENC through FFmpeg's libraries; (2) a Tauri-CEF shell when that runtime ships; (3) porting `evaluate` or path
operations to WASM if profiling shows a need. None is on the launch path. This is open question 1 in product.md.

## 2. System diagram

```
                Claude Code / Codex / Cursor                     person
                          | stdio (MCP)                            |
                 +--------v---------+                              |
                 |   klein mcp      |  thin front end, one per     |
                 +--------+---------+  agent client                |
                          | loopback RPC (mutual HMAC, roots)      |
   +----------------------v---------------------------+            |
   |  klein daemon (Node, one per user)               |            |
   |  owns every open document:                       |            |
   |    Session per file (keyed by real path)         |            |
   |    file read/write, content-hash check, journal  |            |
   |  path sandbox per connection                     |            |
   |  2D stills: core + CanvasKit (CPU)               |            |
   |  3D stills and video: a visible editor tab, or   |            |
   |    headless Chrome when none is visible          |            |
   +-----------+--------------------------+-----------+            |
               | fs                       | WebSocket              |
        app.klein + assets      +---------v------------------------v----+
                                |  editor (browser tab, React)          |
                                |  replica of the document (read-only)  |
                                |  sends transactions, shows previews   |
                                |  evaluate -> CanvasKit 2D, three.js   |
                                |  WebCodecs + Mediabunny export        |
                                +---------------------------------------+
   hosted demo = the editor box alone, with a Session inside the tab and browser storage
```

**The daemon always owns the Session for an open file.** An editor tab is a client: it holds a replica that it
updates only by applying the resolved ops the daemon broadcasts, in the daemon's order. There is no handover, so
history, undo stacks and revision numbers survive tabs opening, closing, crashing or being discarded, and two tabs on
one file just work.

How the tab stays fast with the owner in another process:

- A drag is a `Gesture` in the tab: previews are drawn from the replica plus an overlay and are never sent. The
  overlay is the gesture's ops applied to the replica's document by the same reducer, as a dry run (as built in M4:
  a whole dry run per frame, 0.7 ms on 5,000 nodes, rather than a patch of the changed nodes). On release the tab
  sends one transaction; the daemon applies it and broadcasts the resolved ops; the tab drops the overlay when they
  arrive. It knows its own by the transaction's tag: the tab's id on this connection, which the daemon says first
  (`hello`), and the request's number. Changes sent and not yet answered stay in the overlay, in order, so a held
  arrow key counts from what is on screen. Each person is the actor their session signs in, whichever tab they use;
  the owner, signed in by the daemon's code, is `editor`, named in their settings and "Owner" until then.
- Previews do not create revisions. If an agent's transaction arrives mid-drag, the replica updates under the
  overlay; at commit the gesture's transaction is applied to the current document, so only the cells the drag wrote
  are overwritten.
- The editor talks to a `DocClient` interface with two adapters: `RemoteDoc` (daemon over WebSocket) and `LocalDoc`
  (a Session inside the tab, used by the hosted demo and by tests).

Daemon lifecycle:

- Discovery file in the user runtime directory (`0600`): port, pid, version, and a secret. It is created with an
  exclusive-create call, so two `klein mcp` processes starting together cannot both become the daemon.
  Windows has no file modes: there the directory is in the user's own `%TEMP%`, private by its ACL, and the file
  is refused if it is a symbolic link. A daemon killed on Windows (no SIGTERM to catch) leaves its file behind;
  the next client finds nobody answering and moves it away.
- The daemon runs in the home directory, so it never holds the project folder (Windows cannot remove or rename a
  process's working directory).
- The secret is never sent. Each side proves it knows the secret with an HMAC over the other's nonce, so a stale
  file pointing at a port now held by another program leaks nothing.
- The daemon is spawned detached, so it does not die with the agent client. It exits after ten idle minutes.
- A front end and daemon of different versions do not talk: the front end asks an idle daemon to exit and starts its
  own; if the old daemon has documents open it reports the mismatch and how to resolve it.
- Each front-end connection carries its own workspace roots and its own actor identity
  (`agent:<client name>:<connection id>`). Undo stacks are per actor, so a restarted client is a new actor.

## 3. Packages and who may import whom

```
packages/core      pure TypeScript. Document, ops, apply, Session, evaluate, layout, lint, codec.
packages/render    painters: ResolvedScene -> pixels. /2d (CanvasKit: browser GL + Node CPU), /stage (three.js).
packages/codegen   Doc -> React + Tailwind; later markup -> ops.
packages/host      Node only. Daemon, workspace sandbox, document store, headless render, encoders.
packages/mcp       MCP server and the `klein` CLI. Depends on host.
apps/editor        Vite + React. Depends on core, render, codegen.
apps/desktop       v1. Shell around host + editor.
```

Allowed imports: `core` imports nothing of Klein's. `render` and `codegen` import `core`. `host` imports `core`,
`render/2d`, `codegen`. `mcp` imports `host` and `core` types. `editor` never imports `host`. Each package exposes only
its `index.ts` through `package.json#exports`, so deep imports fail the build. A lint rule enforces the table.

What each interface hides:

| Module | Callers see | Hidden |
|---|---|---|
| core: Session | `apply`, `gesture`, `undo/redo`, `revert`, `restore`, `subscribe`, `doc` | validation, ref resolution, fractional ordering, inverses, per-actor history, atomicity |
| core: evaluate | one pure function | instance expansion, variable binding, block sampling, layout, flattening, memoisation |
| core: codec | `parse`, `serialize` | migrations, canonical ordering, schema validation |
| render | `paint(scene, surface)` | Skia, fonts, GL state, three.js scene graph, post effects |
| host: Workspace | `open(path)` giving a Session plus `render` and `export` | path sandbox, single ownership per real path, saving, conflict handling, journal, where pixels are produced |
| editor: DocClient | replica `doc`, `apply`, `gesture`, `undo`, `subscribe` | whether the Session is in the daemon or in the tab |

## 4. The document model

One schema serves design and motion (ADR 0002). Three independent design candidates converged on this shape, so it is
recorded as the consensus (section 16).

### 4.1 Shape

- A **Document** is a flat table `id -> Node`. Tree structure is two fields on each node: `parent` and `order`
  (a fractional index). Children are derived, never stored.
- Everything is a **Node** of some kind: `document`, `page`, `frame`, `rect`, `ellipse`, `line`, `path`, `text`, `image`, `group`,
  `instance`, `variable`, `scene`, `block`, `stage`, `device`, `camera`. Static design is the document
  with no blocks. Instances and bindings count toward the node and depth limits as what they expand to; a
  document past them is refused by parse, apply and evaluate before any expansion.
- One table (`PROPS`, a zod schema per kind) is the only place property names, types, defaults and "animatable"
  live. Stored properties are sparse: a property that is absent has its default, and validation never writes
  defaults in. Override keys are validated by the same table: the path is resolved to the target's kind and the
  property is checked against that kind. TypeScript types, file validation, MCP input schemas, the published JSON Schema and the agent-facing property
  reference are all derived from it.
- A **Component** is a frame with `component: true`; an **Instance** is a node whose `component` property names
  one. Turning a frame into a component is an ordinary `set`.
- A value may be bound to a **Variable** (kind `variable`, a child of the document, `value` a colour or a number). As
  built (M9) a binding is not an inline `{ "$var": id }`: a node's `bind` property maps a property path to a variable
  id, `{ "fills[0].color": "<id>", "radius": "<id>" }`, and the plain value stays beside it as the fallback, as
  Figma's `boundVariables` does. A binding whose variable is gone or of the wrong type leaves the plain value.
- An **Override** is a property on an instance named `o:<path>:<prop>`, where `<path>` is the slash-joined chain of
  ids from the instance down to the target inside its component. Nested instances work the same way: the path
  holds only instance hops and the target (`o:<nested instance>/<target>:<prop>`), never the frames between.
  `component` is never overridable, so an override cannot swap a nested instance (M9; M12's swap property can). An override that no longer
  resolves or no longer fits is ignored and reported by lint as `orphan`; a gone component draws an empty box.
  An instance's own frame properties (size, fill, layout) win over its component's; `x` and `y` are its own.
- A **NodeAddr** is an id, or `instanceId/…/sourceId` for a node that exists only inside an instance. Overrides
  target NodeAddrs: a `set` whose id is a NodeAddr writes the override on the outermost instance. `evaluate`
  produces these addresses on every layer (`addr`), so agents can read them and use them. As built, blocks still
  target ids only.
- **Design system (M12)**, all in `resolveDoc`, so render, lint and codegen see one result. A component's `axes`
  name the values it varies along; `variants` maps `axis=value[,axis=value]` to override layers in the instance
  format, applied over the base in order of how many pairs they name, so a combination wins over one axis. A set
  on `<component>@<key>[/<path>]` writes a layer. An instance picks `variant` and sets `properties` (text, boolean
  and swap, lowered to overrides; a swap is the only way to change a nested instance's component, and the limits
  count every component it may swap in). A frame with `slot: true` in a component takes the instance's own
  children (`inSlot` picks another slot); they are moved under the slot's address. A **collection** names modes;
  its variables carry `values` per mode, aliases and strings; a frame's `mode` holds for its subtree. A **style**
  (text props or effects) wins over a node's own values. Expansion is bounded as in M9: a swapped component and
  slot content count at the depth they are drawn at.
- Allowed parent/child kinds are one table (`CHILD_KINDS`), checked when ops are applied. A component may not
  contain an instance of itself, directly or through other components (`cycle`).
- Temp refs are resolved only in `ref`, `id`, `at.*` and in properties whose schema type is a node reference
  (`target`, `screen`, `component`, `$var`). A text content of `"$12 per month"` is just text.

Hierarchy:

```
document
  variable*                          a colour or a number (no collections or modes as built)
  page*
    frame | instance | rect | ellipse | line | path | text | image | group ...
  scene*                             duration, fps, size, background
    stage?                           3D: environment, floor, post effects
      camera                         position, lookAt, fov, focus distance, aperture
      device*                        model (phone | tablet | laptop | asset), screen -> frame id, transform
    <2D nodes>*                      titles and overlays drawn above the stage
    block*                           target, prop, from?, to, t0, t1, ease
```

### 4.2 Ops and transactions

There are four **Ops**: `create`, `set`, `move`, `delete`. Components, overrides, variables, timeline edits and camera
moves are all expressed with them, so validation, undo and convergence are solved once. Authoring adds one
convenience, `copy` (duplicate a subtree), which lowers to `create`s.

A **Transaction** is an ordered batch of ops with an actor, a label and an optional idempotency key. It is atomic. Ops inside a
batch may name nodes created earlier in the same batch with a temp ref (`"$card"`); the result maps refs to real ids.

Applying a transaction lowers it to **resolved ops** (refs replaced by ids, placements replaced by fractional
orders). Resolved ops are the single unit that is logged, inverted for undo, and later relayed. They are defined to be
convergent under server order:

| Case | Rule |
|---|---|
| `set` | last writer wins per `(id, prop)`; values are atomic (lists such as `fills` are one cell, as in Figma [R-F1]) |
| `move` | writes `parent` and `order` together as one cell; a move that would create a cycle is dropped |
| `create` | an existing id with the same content is a no-op; different content is an error locally and a no-op remotely |
| `delete` | removes the subtree; idempotent; `set`/`move`/`delete` on a node that no longer exists is a no-op (a relay keeps a set of deleted ids so a late `create` of one is ignored) |
| sibling order ties | broken by id |
| `delete` of a node that blocks target | local apply adds deletes for those blocks to the same transaction, so undo restores them together |
| `delete` of a node that overrides target | override properties stay on their instances as orphans: `evaluate` ignores them and lint reports them. (Deleting an instance removes its overrides with it, and undo restores them, because they are its properties.) |
| fractional keys growing after many inserts at one spot | when a key passes 32 characters the same transaction rewrites that parent's child orders |

**Undo and revert are compare-and-restore, not blind replay.** A history entry records, for every cell it wrote,
the value it wrote. Undoing it (by its actor, or by a person reverting a chip in the agent lane, in any order):

| The transaction did | Undo does | Skipped when |
|---|---|---|
| `set` a cell | restores the previous value | the cell's current value is no longer what this transaction wrote |
| `move` a node | moves it back | it has been moved since, or moving back would make a cycle |
| `create` a node | deletes it | another transaction has since added children to it or changed it |
| `delete` a subtree | recreates it with the same ids | its former parent no longer exists |

Skipped items are returned (`skipped: [{ id, prop?, reason }]`) and shown in the lane, so an undo never silently
erases someone else's later work and never silently does less than it says.

As built (M5): "no longer what this transaction wrote" is decided by a write stamp on each cell (`{actor, seq}`
of the transaction that last wrote it), not by comparing values, so a later edit that happens to write the same
value is still kept. A history entry that is a revert carries `reverts` (the revision it took back) and
`skipped`; a redo of one carries `unreverts`. `at(rev)` gives the document as it was after a revision, for the
lane's before view, without changing anything.

### 4.3 Type sketch

Signatures only. This is the contract milestones build against; bodies are written in the roadmap.

```ts
// packages/core/src/index.ts (public surface, abridged)
export type Id = string & { readonly __brand: "Id" };            // short, minted by the Session
export type TempRef = `$${string}`;                               // batch-local name
export type NodeAddr = string & { readonly __brand: "NodeAddr" }; // id or "inst/.../source"
export type Actor = { kind: "user" | "agent"; id: string; name?: string };
export type Bind = { $var: Id };
export type Value<T> = T | Bind;

export type Kind = keyof typeof PROPS;                            // PROPS: zod schema per kind, the one table
export type PropsOf<K extends Kind> = z.infer<(typeof PROPS)[K]>;

export interface Node<K extends Kind = Kind> {
  readonly id: Id; readonly kind: K; readonly name: string;
  readonly parent: Id | null; readonly order: string;             // fractional index
  readonly props: Readonly<Partial<PropsOf<K>>>;                  // absent = schema default; plus "o:<path>:<prop>"
}
export interface Doc {                                            // immutable; structural sharing between revisions
  readonly version: number;                                       // file format version
  readonly root: Id;
  readonly nodes: ReadonlyMap<Id, Node>;
}

export type Place = { parent: Id | TempRef; after?: Id | TempRef | null; before?: Id | TempRef | null };
export type Op =
  | { op: "create"; ref?: TempRef; kind: Kind; name?: string; at: Place; props?: Record<string, unknown> }
  | { op: "set"; id: Id | TempRef | NodeAddr; props: Record<string, unknown> } // null resets to default; a NodeAddr inside an instance writes an override
  | { op: "copy"; id: Id; ref?: TempRef; at: Place }                 // lowers to creates
  | { op: "move"; id: Id | TempRef; at: Place }
  | { op: "delete"; id: Id | TempRef };
export interface Transaction { actor: Actor; label: string; ops: readonly Op[]; key?: string; baseRev?: number } // key: idempotency, per actor

export type Problem = { opIndex: number; code: ProblemCode; path: string; message: string; hint?: string };
export type ProblemCode = "unknown-node" | "unknown-prop" | "bad-value" | "bad-parent" | "cycle"
  | "duplicate-ref" | "stale-rev" | "protected" | "bad-file";
export type Change = { id: Id; change: "created" | "deleted" | "moved" } | { id: Id; change: "set"; prop: string; before: unknown; after: unknown };
export type TxResult =
  | { ok: true; rev: number; applied: boolean; refs: Record<TempRef, Id>; changes: readonly Change[] }
  | { ok: false; problems: readonly Problem[] };                  // every problem, nothing applied

export interface Session {
  readonly doc: Doc;
  readonly rev: number;
  apply(tx: Transaction, opts?: { dryRun?: boolean }): TxResult;  // a committed (actor, key) seen before returns its first result; dry runs are never remembered
  gesture(actor: Actor, label: string): Gesture;                  // drag: many previews, one undo step
  undo(actor: Actor): UndoResult | null;                          // per-actor stacks; compare-and-restore
  redo(actor: Actor): UndoResult | null;
  revert(actor: Actor, rev: number): UndoResult | null;           // undo one past transaction, out of order; null if that revision is not in the kept history
  at(rev: number): Doc | null;                                    // the document as it was after that revision; null outside the kept history
  restore(rev: number, actor: Actor): TxResult;                   // whole document back to a revision; a new, undoable transaction
  history(): readonly { rev: number; actor: Actor; label: string; at: number }[];
  subscribe(fn: (e: { rev: number; actor: Actor; label: string; changes: readonly Change[] }) => void): () => void;
}
export type UndoResult = TxResult & { skipped: readonly { id: Id; prop?: string; reason: string }[] };
export interface Gesture { preview(ops: readonly Op[]): TxResult; commit(): TxResult; cancel(): void } // previews create no revision
export function openSession(doc: Doc): Session;

export interface Env { text: TextMeasurer; assets: AssetInfo }    // injected; layout is internal (Yoga)
export interface TextMeasurer { measure(run: TextRun, maxWidth: number | null): { w: number; h: number; lines: LineBox[] } }
export interface AssetInfo { size(hash: string): { w: number; h: number } | null }

export function evaluate(doc: Doc, target: Id, t: number, env: Env): ResolvedScene; // target: scene, page or frame
export interface ResolvedScene {
  size: { w: number; h: number }; t: number; duration: number; fps: number;
  background: Rgba;
  stage: ResolvedStage | null;                                     // 3D, drawn first
  layers: readonly ResolvedLayer[];                                // 2D, paint order, no Bind left in the type
}
export interface ResolvedLayer { addr: NodeAddr; source: Id; kind: PaintKind; transform: Mat2D; rect: Rect; clip: Rect | null; opacity: number; style: ResolvedStyle; text?: ResolvedText; path?: string }
export interface ResolvedStage { camera: ResolvedCamera; environment: string; effects: StageEffects; devices: readonly { addr: NodeAddr; model: string; transform: Mat4; screen: readonly ResolvedLayer[]; screenSize: { w: number; h: number } }[] }

export function lint(doc: Doc, target: Id, env: Env): readonly LintIssue[];       // overflow, clipped text, overlap, orphan, missing font
export function outline(doc: Doc, root: Id, opts: { depth: number; limit: number; cursor?: string }): OutlinePage; // compact tree for agents
export function find(doc: Doc, query: NodeQuery): readonly Id[];

export function parse(json: unknown): { ok: true; doc: Doc } | { ok: false; problems: readonly Problem[] };  // migrates, then validates
export function serialize(doc: Doc): string;                       // canonical: tree order, one node per line, sorted keys
```

History keeps the last 500 revisions; `rev` only ever increases for the life of the Session, including across
reloads from disk.

Not public: `applyBatch`, `invert`, the derived index (`children`, `instancesOf`, `referencesTo`, memoised per `Doc`
identity), the block sampler, the Yoga adapter. Tests reach them through package-internal imports.

### 4.4 Invariants

1. The document is a tree: one root, no cycles, every child kind allowed by `CHILD_KINDS`.
2. A failed transaction leaves the document identical.
3. Undoing a transaction that nothing later touched restores a document that serializes to the same bytes; undoing
   one that something later touched never changes a cell another actor wrote afterwards.
4. `parse(serialize(doc))` equals `doc`; `serialize` is deterministic.
5. `evaluate` is a pure function of `(doc, target, t, env)`.
6. For a target with no blocks, `evaluate` does not depend on `t`.

Each is a property test (section 12).

### 4.5 Motion semantics

A **Block** says: property `prop` of `target` goes to `to` over `[t0, t1]` with easing `ease`, starting from `from`
or, if `from` is absent, from whatever the value is at `t0`.

For one `(target, prop)` at time `t`, with its blocks sorted by `(t0, order)`:

1. If no block has `t0 <= t`: the value is the first block's `from` if it has one, otherwise the rest value.
2. Otherwise take the block with the greatest `t0 <= t`. Its start value is `from`, or the value this rule gives at
   `t0` using only earlier blocks. The value is `interpolate(start, to, ease(u))` with `u = clamp((t - t0) / (t1 - t0), 0, 1)`.
3. A later-starting block takes over at its `t0`; there is no blending between overlapping blocks. After `t1` the
   value holds at `to`.

Interpolation: numbers and vectors linearly; colours in linear-light RGB; paint lists of equal length and kinds stop
by stop; anything else (strings, enums, booleans, unequal lists) switches at `t0`.

As built (M6): a value is mixed as a colour only where it sits under a `color` key, so a string that happens to
look like a hex colour is left alone. A spring that overshoots past what the property allows (opacity above 1) is
held to plain progress for that block. For a child of an auto-layout frame the layout decides `x` and `y`; a block
on either moves the child by `value - rest value` from where the layout put it. A block whose target or property
is not valid is refused when written and ignored when read. `sampleScene(doc, scene, t)` gives the scene's
subtree with every animated property at its value; `evaluate` calls it for a scene or anything inside one, and
the editor's canvas, a still at `t` and the filmstrip all go through that one function.

`t1 > t0` is validated; a zero-length block is a `bad-value`.

Easing, as stored: `"linear"`, `{"cubic":[x1,y1,x2,y2]}`, `{"spring":{"bounce":b}}` with `0 <= b <= 0.8`.
The spring is closed-form, so scrubbing and export agree. With damping ratio `z = 1 - b`:

```
z = 1:  w = 9.23            s(u) = 1 - (1 + w*u) * exp(-w*u)
z < 1:  zw = 6.908          wd = (zw / z) * sqrt(1 - z*z)
                            s(u) = 1 - exp(-zw*u) * (cos(wd*u) + (zw / wd) * sin(wd*u))
ease(u) = s(u) / s(1)
```

The constants make the envelope fall to 0.1% at `u = 1`, and the division makes `ease(1)` exactly 1, so a block
ends exactly on `to`.

Time is in seconds. The exporter samples `t = frame / fps` for `frame` in `0 … ceil(duration * fps) - 1`.

A camera "shot" is not a node. The editor's pose-to-pose control writes ordinary blocks on the camera's properties.

### 4.6 File format

`app.klein` is UTF-8 JSON, canonical, one node per line in tree order. Each node line after the first starts with
its comma, so adding a node never touches a neighbouring line and a diff reads as a list of changed nodes:

```json
{"format":"klein","version":1,"root":"doc",
"nodes":[
{"id":"doc","kind":"document","name":"App","parent":null,"order":"a0","props":{}}
,{"id":"p1","kind":"page","name":"Screens","parent":"doc","order":"a0","props":{}}
,{"id":"n_4kq2","kind":"frame","name":"Settings","parent":"p1","order":"a0","props":{"w":390,"h":844,"layout":"column","gap":12,"fills":[{"kind":"solid","color":{"$var":"v_bg"}}]}}
]}
```

- Colours are `#RRGGBBAA` strings. Assets are referenced by SHA-256 and stored beside the file in
  `app.klein.assets/<hash>.<ext>`. A packed `.kleinz` (ZIP) is v1.
- The root's props are document-wide: `brand` (the rules brand lint holds the document to, M16) and `code` (M17), the
  manifest of which frames export as code: `[{ frame, target: "react" | "html", options: { motion? } }]`, one
  entry per frame, at most 64. `klein_export` writes an entry; `klein pack` exports each one into a folder that
  needs no server ([mcp.md](mcp.md) §21).
- `version` is an integer. `parse` runs a chain of `migrations[n]` then validates. A fixture file of every released
  version is kept and parsed in CI forever.
- The JSON Schema is generated from `PROPS` and published with the package.
- Fonts: a bundled set of open-licence families; custom fonts are assets. System fonts are not used, so the same file
  renders the same everywhere. A missing font falls back to the default and raises a lint issue.

## 5. Renderer

`paint(scene: ResolvedScene, surface)` draws document pixels only. Editor chrome (selection, guides, cursors) is a
separate overlay, so an agent's still and an exported frame are the same picture the user sees.

- **2D: Skia through CanvasKit.** It gives the same paths, text shaping and paragraph layout in the browser (WebGL
  surface) and in Node (CPU surface) from one WASM file [R-S1]. That is what makes headless stills possible without a
  browser, and what makes text metrics identical between preview and export. Penpot moved to Skia-in-WASM for the same
  class of problem [R-P3]. Cost: a 7.3 MB WASM download [R-S1].
- **3D stage: three.js on WebGL2.** WebGPU is not required: it is still uneven on Linux [R-T16] and three.js's WebGPU
  renderer is still labelled experimental [R-T17]. Device bodies are procedural geometry. A device screen is the 2D
  painter's output for that frame, uploaded as a texture when the frame's resolved layers change. Depth of field and
  bloom come from the `postprocessing` package. Loaded lazily on first use.

As built (M7): three.js 0.187.0, pinned, in `packages/render/src/stage/` and fetched by the editor only when a
stage is first shown (its own 686 kB chunk, 173 kB gzipped). Depth of field and glow are three's own
`BokehPass` and `UnrealBloomPass`, not `postprocessing`: they ship with three, so no second dependency. Tone
mapping is Neutral on the plain path; with effects on, nothing up to white is changed (a screen and the
background come out as designed) and a soft shoulder above white feeds the glow. A device's screen is memoised
per document and frame, so time moving without the frame changing uploads nothing. Bought models load from a
manifest ([devices.md](devices.md)); without one every device is procedural.
- **Rejected:** Canvas 2D (text and rasterisation differ per OS, no Node parity); PixiJS (sprite-oriented, weaker
  text and vector quality, WebGPU "still maturing"); DOM/SVG rendering (Penpot is leaving it [R-P3]); one WebGPU
  renderer for everything (not available everywhere yet).
- **Large files:** viewport culling from the derived index, one cached `SkPicture` per top-level frame invalidated by
  subtree identity, and level-of-detail (skip text shaping below a pixel threshold). Tiling is deferred until a budget
  in section 11 fails.

## 6. `evaluate(doc, target, t, env)`

Stages, each a pure function of the previous:

1. **Expand** instances into their component's subtree, addressing each copy by NodeAddr and applying overrides.
2. **Bind** variables in the mode of the nearest frame that picks one, and apply styles. Stages 1 and 2 are
   `resolveDoc`, memoised per document.
3. **Sample** blocks at `t` (section 4.5). Skipped when the target is a page or frame.
4. **Layout** with Yoga: auto-layout frames, hug/fill sizing, text measured through `env.text`.
5. **Flatten** to paint-ordered layers with world transforms and clips; build the stage if the scene has one.

Stages 1 and 2 are memoised per document. Outside scenes, stages 4 and 5 reuse the previous evaluate's work per
subtree (M11): a new document is compared with the last one evaluated (node identity first, then deep equality, after
resolving, so a component or variable edit dirties what it changes), and every node that was added, removed, moved or
changed is dirty, with its ancestors in either document. Layout keeps each clean node's sizes and the boxes inside it
(one set per text measurer, shared by every target); flatten keeps each clean node's layers per target, reused when
the node is drawn from the same box, transform, clips and opacity. Images are always dirty (their asset may appear
later), and a scene is evaluated whole at each `t`. A new revision is a new `Map` that shares every unchanged node
object (an O(n) pointer copy, inside the apply budget); the derived index is rebuilt per document. Gesture previews do not make a revision at all: they overlay the changed nodes
and re-evaluate only the frames those nodes are in. Layout is internal to core because Yoga is
isomorphic and has one implementation; text measurement is injected because it has two (CanvasKit, and a fixed-advance
fake for unit tests).

## 7. Persistence and local-first

- The file on disk is the durable truth; the daemon is its only writer while it is open. `klein apply` and other CLI
  commands go through the daemon when one holds the file.
- The daemon saves after every committed transaction (atomic: temp file, then rename) and remembers the content hash
  it wrote. A crash journal of resolved ops covers the gap between commit and save.
- Before each save, and when the file watcher fires, the daemon compares the file's hash with the one it last wrote
  (its own writes are recognised this way). If the file was changed by something else (a git checkout, an editor):
  with nothing unsaved, it reloads from disk; with unsaved commits, it writes its own version beside the file as
  `<name>.conflict.klein`, reloads from disk and tells every client. It never overwrites an external change. A reload
  clears undo history and advances `rev`, so a stale `base_rev` fails.
- Durable history is git. In-session history is the last 500 revisions.
- The hosted demo has no daemon: it runs a Session in the tab, stores documents in OPFS, and offers open/save through
  the File System Access API where available, download/upload elsewhere [R-T26, R-T27].

## 8. Collaboration

**Launch:** people and agents on one machine. All of them send transactions to the daemon's Session, which orders
them; editor tabs are read replicas fed by the daemon's ordered ops. Nothing merges, so nothing can diverge.

**What an agent is doing.** Beside the ordered ops, the daemon tells a document's tabs when an agent's tool call
begins and when its last call in flight ends (`{type:"activity", agent, name, state, tool, ids}`, host
`activity.ts`). It is told and forgotten: nothing is stored, no tool reads it, and a tab that misses it loses only
the cursor's words. The editor shows it as the agent's cursor ([plans/agent-presence.md](plans/agent-presence.md)).

**What a person sees of others** ([plans/m20-live-collaboration.md](plans/m20-live-collaboration.md), host
`peers.ts`). Each tab says where its person is (`state`: page, selection, viewport, pointer, playhead), and the
daemon tells the tabs of the document's other people: `peers` on connect, in the order people joined, then `peer`
and `peer-left`. It is told and forgotten, like `activity`: nothing is stored and no tool reads another person's
view. A person with several tabs is one peer. Agents and render tabs are never peers. A tab tells its state at most
30 times a second, and the daemon relays each tab at most once every 30 ms, so a tab at its limit never waits;
only its newest state is kept. The ceiling for `n` people with one tab each is `30 × n × (n − 1)` messages a
second, 60 for two people and 1,680 for eight, or `33 × n × (n − 1)` from tabs that ignore the editor's limit.

**v1, people on different machines:** the same single-writer protocol does not survive network latency, so each
client gets its own Session: a relay orders resolved ops and broadcasts them, and each client resolves conflicts last-writer-wins per `(id, prop)`, ignoring incoming values for cells it has
unacknowledged changes to. This is Figma's published design [R-F1], and the op rules in section 4.2 were chosen so it
needs no change to the document or the ops. The relay is the daemon's WebSocket server deployed on a small host.

**CRDT decision (ADR 0003): no CRDT library.**

| Option | Verdict |
|---|---|
| Server-ordered LWW per property + fractional indexing (Figma's model) | **Chosen.** Small, proven for exactly this document shape, keeps the file plain JSON. Limit: needs a relay; offline edits replay as LWW on reconnect; no character-level text merge. |
| Loro | Best library fit (movable tree, time travel, stable encoding) [R-T23]. Rejected for now: makes every property a CRDT container, puts a binary history beside or inside the file, and solves peer-to-peer merging that the launch does not need. It is the fallback if offline branch merging becomes a goal. |
| Yjs | No native move; trees need a third-party layer [R-T24]. |
| Automerge | Lower memory since 3.0 [R-T25]; tree moves not confirmed; same costs as Loro without the tree type. |

## 9. Export pipeline

```
for frame in 0..N:  scene = evaluate(doc, sceneId, frame / fps, env)
                    painter.paint(scene, surface)          // same painter as the preview
                    encoder.add(surface, frame)            // Encoder: two adapters
```

- **Encoder A (launch): WebCodecs + Mediabunny** in the tab [R-T19]. The exporter asks
  `VideoEncoder.isConfigSupported` and takes the first of H.264, AV1, VP9, because Chromium builds without
  proprietary codecs have no H.264 encoder (inference; verify in S0). On Linux encoding is in software [R-T18];
  whether that meets the 1080p60 budget is unmeasured.
- **Encoder B (v1): FFmpeg child process** in the daemon, fed raw frames; uses `h264_nvenc`/`av1_nvenc` when present
  [R-S2, R-T22], and enables 4K, HEVC, AV1 and image sequences. Use the system FFmpeg on Linux; ship an LGPL build
  elsewhere [R-T21].
- **With no visible tab** (none attached, or attached but hidden, where browsers throttle rendering), video and 3D
  stills render in headless Chrome driven by the daemon (`puppeteer-core` against
  the installed browser), loading the same bundle in render mode. If no Chromium-class browser is installed these
  two capabilities fail with an instruction; everything else works. 2D stills never need a browser.

  As built (M7), for 3D stills: no puppeteer. The daemon asks a visible tab of the document first (10 s); else it
  starts Chrome itself (`KLEIN_CHROME`, else Chrome or Chromium on PATH) with `--headless=new
  --remote-debugging-pipe`: no port is opened, and when the daemon dies the pipe closes and Chrome exits. Each
  browser has a private temporary profile, removed when it stops; it stops after two idle minutes and with the
  daemon. It signs in like any tab, with a one-time code, and loads `/?doc=…&render=1`. The daemon sends
  `{type: "render", id, target, t, maxSide}` over the tab's socket; the tab paints with the same painter as the
  canvas and POSTs the PNG to `/rendered/<id>` (session cookie, Host and Origin checked; PNG only; at most the
  image limit; the id is random and good once). Render tabs are never `attached` and never asked to approve.
  On the GPU it uses ANGLE on desktop GL (on Vulkan the headless context was lost after one frame);
  `KLEIN_CHROME_GPU=0` uses software GL, as CI does. Sizes follow `MAX_STILL_SIDE`.
- **Stills:** PNG through the 2D painter. **Code:** `codegen` walks the document (not the resolved scene) so that
  auto-layout becomes flex classes and variables become CSS variables.
- Exports are jobs with progress and cancellation.

  As built (M8), for video. Both encoders exist; the daemon's is the default, the tab's is for the hosted demo.
  **On this computer:** the daemon's headless render tab (never the person's tab, which may be throttled or
  hidden) is sent `{type: "frames", id, target, fps, frames, w, h}`. It evaluates frame `i` at `t = i / fps`,
  paints it with `renderer.toFrame` over the stage's pixels, and POSTs the RGBA to `/frames/<id>/<i>` (Host,
  Origin and cookie checked; render sessions only; the job's random id; the next index only; exactly `w × h × 4`
  bytes). It paints frame `i + 1` while frame `i` uploads. The daemon writes each frame to the stdin of
  `klein-encode` (`crates/klein-encode`, Rust, linking FFmpeg's libraries: [ADR 0004](adr/0004-encode-sidecar-links-ffmpeg.md))
  and answers the POST once the encoder has taken it, which is the backpressure. The sidecar is spawned with an
  argument array and no shell; it tries `h264_nvenc` and then `libx264` (likewise HEVC and AV1), converts to
  BT.709 limited-range 4:2:0, tags the stream and writes `+faststart` MP4 to `klein-out/.<name>.<random>.part`,
  renamed to `<name>.mp4` only when it exits 0. Cancel, failure and daemon exit kill it and remove the temp file;
  if the daemon dies anyway its stdin closes early and it removes its own output. One job runs at a time
  (`jobs.ts`); jobs are `queued`, `running`, `done`, `failed` or `cancelled`. Caps: sides even and at most 4096,
  area at most 3840 × 2160, fps 1 to 120, at most 120 s; the sidecar checks them again.
  **In this browser:** `export-browser.ts` paints the same frames and encodes them with WebCodecs through
  Mediabunny (first of AVC, AV1, VP9 that `canEncodeVideo` accepts) into an in-memory MP4 that is downloaded.
  The dialog (timeline, Export) offers both; a tab with no daemon gets only the second.

  As built (M13), for vectors and code. `klein_export` takes lists of `target` and `scale` (an export set,
  `<name>[@Nx].<ext>` in one folder, renamed into place). The SVG writer styles each text run as a `tspan` and
  writes clip shapes, `fill-rule`, `stroke-linejoin` and `mix-blend-mode`. Codegen has one class table
  (`packages/codegen/src/css.ts`) used both ways: React export writes it, markup import reads it. Its `expand`
  option draws instances as their layers, for the HTML export (`index.html` + `styles.css`, no build step) and
  the round-trip test. Fonts in the document are written as `@font-face` and copied only when their recorded
  licence allows. `klein export code` on the command line writes the same files as the tool.

  **Lowered ops** (`packages/host/src/lower*.ts`). `icon`, `markup`, `boolean`, `outline` and `flatten` are not
  core ops: core's `applyBatch` takes a `lower` hook that turns an unknown op into core ops in place, under the
  same `op_index`, so the transaction stays atomic and undoable and the file format gains no op. Lowered refs are
  `$_…` and are not returned. Booleans, outline and flatten run Skia PathOps (CanvasKit) in the daemon and leave
  a plain `path`: there are no live booleans.

## 10. Extension surface and security

### Extension surface

1. The open file format and its JSON Schema.
2. The MCP server ([mcp.md](mcp.md)).
3. The CLI.
4. v1+: scripts in a Web Worker that receive only `read` and `apply`. No plugin has DOM, network or file access.
   Because everything is four ops over a document, the plugin surface is the op surface.

### Security model

| Threat | Control |
|---|---|
| Another local web page or process drives the daemon | Binds `127.0.0.1` only, random port; a 256-bit secret in a `0600` file, proved by mutual HMAC and never transmitted; the browser gets a session cookie by exchanging a one-time code that the daemon passes when it opens the browser, so no secret appears in a tool result or transcript; `Origin` and `Host` are checked against an allowlist (DNS-rebinding protection) |
| Someone on the network reaches the daemon while `klein share` runs (M20) | Only then, the daemon opens a second listener at the one address `--listen` names, over TLS only, for one guest with a one-use invite on one document. The guest may edit that document and nothing else; [docs/security/README.md](security/README.md) is its threat model |
| Agent reads or writes outside the project | Every path is resolved with `realpath` and must sit inside a workspace root of that connection. There is no override: no flag, approval or tool writes outside a root. A root that is the home directory or `/` is refused at start-up |
| Agent plants an executable or config file inside the project | Tools write only three things: `.klein` documents, their `.assets` folders, and files under one export directory (default `klein-out/` in the root). Paths with a dot-directory component (`.git`, `.claude`, `.vscode`, ...) are refused. Asset import accepts only images, SVG and fonts, checked by file signature |
| Agent destroys work | Atomic transactions, compare-and-restore undo, restore to any of the last 500 revisions, dry-run, git; a person attached can require approval for destructive transactions (mcp.md §6). No safety check depends on a field the agent sets |
| Prompt injection through document content | Node names, text content and anything visible in a still are document data. Tool descriptions say so, tools never act on such text, and no tool fetches a URL |
| Hostile SVG, markup or font (M13) | Read by Klein's own parsers, never by a browser or the OS: no fetch, no script, no `<use>` outside the file, no external `href`, no entity expansion. Every parser caps its input before work (SVG 4 MiB, markup 256 kB, fonts 16 MiB and 32 MiB decompressed), counts work against a budget, walks with explicit stacks or a depth cap, and keeps no state between documents; regexes have no overlapping quantifiers, with timing tests. Fuzz and property tests per parser |
| Malicious `.klein` file | Parsed and validated against the schema before use; size and depth limits; SVG path data is parsed, not executed; images are decoded by the browser or Skia only |
| Supply chain | Lockfile, `npm audit` and licence check in CI; few runtime dependencies |
| Hosted demo | Static site, strict Content-Security-Policy, no backend, no accounts, no telemetry by default |

MCP over stdio inherits the OS user's trust and needs no auth. The v1 HTTP transport uses a bearer token issued by
the daemon and does not advertise OAuth [R-T3, R-T4]. A hosted, multi-user MCP endpoint (later) would be an OAuth 2.1 resource server
[R-C15].

## 11. Performance budgets

Measured on a laptop with a discrete GPU, in Chrome, with generated fixtures; CI tracks the CPU-only numbers.

| Budget | Target |
|---|---|
| Pan/zoom, 5,000-node page | 60 fps, paint p95 under 12 ms |
| Pan/zoom, 10,000-node page | at least 30 fps |
| Open a 5,000-node file | under 1 s to first paint |
| Apply a 200-op batch | under 20 ms |
| One-`set` `klein_apply` with lint, 49,898-node board | p50 under 100 ms, p95 under 250 ms |
| Drag preview per pointer move | under 4 ms |
| `evaluate` for a 300-node scene | under 4 ms per frame |
| Timeline scrub | 60 fps at 1080p |
| Export 1080p60 | at least 30 frames/s end to end (a 10 s clip in 20 s) |
| 2D still through MCP | under 300 ms |
| MCP read tools | default response under 2,000 tokens, hard cap 20,000 |
| First MCP call, 500 ms after the client connects (M18) | under 100 ms |
| Waiting for a job (M18) | one daemon call per wait, whatever the job's length |
| `tools/list` | under 5,000 tokens in every mode and persona |
| Editor JavaScript before first paint | under 600 kB gzip, excluding the CanvasKit WASM |

Reference reads, `klein_get_schema` and the `klein://docs` resources, are held to the 20,000 cap but not to the
2,000 default: an agent reads them once, in one call, before it works (one large kind, the `ops` topic and two
kinds pass 2,000 by design). Every other read stays under 2,000 by default; `klein_check` lists every error and
counts the advisories it has no room for (mcp.md §5.4).

A budget that fails is a bug with a profile attached, not a reason to rewrite.

## 12. Testing strategy

| Layer | What | Tool |
|---|---|---|
| Unit | ops, codec, block sampler, easing, layout mapping, lint rules | Vitest |
| Property | the six invariants in 4.4; convergence (resolved ops applied twice equal once; two replicas given the same server order end equal); block continuity (value at `t0` is the start, at `t1` is `to`); hug frames contain their children | fast-check |
| Golden stills | fixtures rendered in Node with the CPU painter must match stored PNGs byte for byte | Vitest + CanvasKit |
| Golden frames | for each scene fixture: export MP4, decode frames with FFmpeg, compare with the preview painter's frames; PSNR at least 40 dB; frame count and duration exact | Playwright + FFmpeg |
| Visual regression | editor chrome and stage screenshots, tolerance-based (GPU output varies) | Playwright |
| MCP contract | every tool's input and output validated against its schema; token-budget assertions on large fixtures; path-sandbox tests | Vitest + MCP SDK client |
| MCP evals | 10 read-only question/answer pairs over fixture documents, plus scripted design tasks scored by lint and still comparison | evaluation harness |
| End to end | open, draw, edit, undo, save, reload; agent attach; export | Playwright |
| Format | every released file version parses and migrates | Vitest |

Tests of one package use that package's module interfaces (for example `applyBatch` inside core); tests across
packages use only the public surface. Undo is tested with two actors: undo by one never changes a cell the other
wrote later.

## 13. CI

GitHub Actions on every push: Biome (lint and format), `tsc --noEmit`, unit and property tests, golden stills,
import-boundary lint, licence and audit check, bundle-size check. On pull requests and `main`: Playwright end-to-end
and golden frames on Linux with software GL. Nightly: performance fixtures with results stored as an artifact, and
the MCP evaluation set. Releases: `npm publish` of `klein` with provenance, and deploy of the demo site.

## 14. Observability

- No telemetry by default. The hosted demo may have opt-in error reporting.
- The daemon writes structured JSON logs to stderr and a rotating file; every MCP call is recorded (tool, duration,
  response size, result) in a per-session JSONL file. The editor's agent lane reads the same record, so the audit
  trail and the UI cannot disagree.
- `klein doctor` prints versions, GPU and WebGL status, available encoders, browser found, and workspace roots.
- The editor has a performance overlay (frame time, evaluate time, layer count) behind a shortcut.
- User-facing errors carry a code that maps to a docs page.

## 15. Editor state

The document lives only in the Session. React reads it through `useSyncExternalStore` selectors over
`session.subscribe`. View state (selection, tool, viewport, panel sizes, playhead) is a small Zustand store and is
never written to the file. The canvas is not React: it is an imperative view that repaints from `evaluate`.

## 16. Synthesis record (architect)

Three candidates were sketched independently on three models and judged by a fourth run. All three arrived at the same
shape: a flat node table, `parent` + fractional order, four ops, a pure apply, a Session as the only owner, and a
staged pure `evaluate`. That agreement is a reason to stop exploring shapes, not proof the shape is right; the proof
is the property tests.

- **Base:** candidate 1 (per-kind property table as the single source, temp refs, gestures, per-actor undo, all
  problems reported at once).
- **Grafted from candidate 2:** explicit convergence rules on resolved ops as the one log/wire/undo unit; the
  `CHILD_KINDS` table; tree-order one-node-per-line serialisation.
- **Grafted from candidate 3:** the memoised derived index (`children`, `instancesOf`, `referencesTo`); the
  transaction idempotency key; `baseRev`; a resolved scene type with no variable bindings left in it.
- **Rejected:** caller-minted ids with full entities on create (too much work for agents, no defaults); overrides as
  separate entities (a second way to set a property); a `shot` node (blocks on the camera already express it); a
  layout port (one implementation, so a hypothetical seam).
- **Holes the judge found, and where they are closed:** addressing nodes inside instances (NodeAddr, 4.1); orphaned
  overrides and blocks (4.2); block semantics (4.5); whole-cell LWW for lists (accepted, 4.2); text metrics parity
  (one Skia build and bundled fonts, 4.6 and 5); evaluate cost (memoisation in 6, budgets in 11).

**Changed after adversarial review** (three reviewers on three models; all changes are in the text above):
the daemon owns the Session at all times (the first draft handed ownership to the tab, which lost history and left
crash and two-tab cases undefined); undo became compare-and-restore; idempotency became an explicit per-actor key;
the path sandbox lost its override and gained an allowlist of what may be written; daemon start-up got a lock, a
version check and a secret that is never sent; saves check the file's hash; the spring got a formula; tools were
consolidated from 25 to 19; estimates rose from 67 to about 90 days.

Tradeoffs accepted:

- Ops are loosely typed at the boundary (`props: Record<string, unknown>`) and recover safety from the schema table at
  runtime, in exchange for one validation path shared by files, the UI and agents.
- Lists such as `fills` are one cell, so two concurrent edits to different fills lose one, in exchange for simple
  convergence.
- Every committed edit from the editor crosses a loopback socket to the daemon, in exchange for one owner per
  document, no handover, and history that survives the tab.
- The 7.3 MB Skia download, in exchange for identical rendering in every host.

## 17. What this architecture deliberately does not do

No server-side storage, no accounts, no multi-writer replication before v1, no plugin runtime before v1, no WebGPU requirement, no
native code in the launch path.
