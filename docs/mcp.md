# Klein: MCP server

Status: proposal, 2026-12-16. Sources `[R-xx]` are in [research.md](research.md). The server is `klein-mcp-server`,
written in TypeScript on the official MCP SDK, shipped inside the `klein` npm package. Property values in tool inputs are validated at runtime by the same table that validates files
([architecture.md](architecture.md) §4), and `klein_get_schema` is generated from it, so what the tools accept and
what they document cannot drift apart.

## 1. Design goals

1. A local agent connects with one command, no account, no network.
2. The agent can work on a file with no editor open, and on the live document when one is open, through the same tools.
3. Reads are cheap and bounded. Writes are declarative, atomic, undoable and previewable.
4. The agent can see and measure what it made.
5. A person watching can understand, accept or revert anything the agent did.

## 2. Transport and connection

| Transport | When | Auth |
|---|---|---|
| **stdio** (launch) | Claude Code, Codex CLI, Cursor and any local client | none needed; the process runs as the user [R-T3] |
| **Streamable HTTP on loopback** (`klein serve --http`, M15; opt-in remote `--listen` behind TLS and a token) | clients that prefer a URL | bearer token per persona, in a private file; no OAuth advertised (a Claude Code bug ignores static headers when OAuth is advertised [R-T4]); stateless; accepts the legacy initialize handshake, because some clients fail against servers that accept only the 2026-07-28 revision [R-T2] |
| Remote hosted endpoint | not planned (decisions 11: no hosted service, no accounts) | would be an OAuth 2.1 resource server [R-C15] |

Setup, with `klein-studio` standing for the published package name. The unscoped npm name `klein` belongs to an
unrelated package (checked 2026-12-16), so the name is the owner's choice; the binary is `klein`. Pin a version in
the config rather than running the latest on every start.

```bash
claude mcp add klein -- npx -y klein-studio@0.1 mcp      # Claude Code [R-T4]
codex mcp add klein -- npx -y klein-studio@0.1 mcp       # Codex CLI [R-T5]
```
```json
{ "mcpServers": { "klein": { "command": "npx", "args": ["-y", "klein-studio@0.1", "mcp"] } } }
```
(the JSON form is Cursor's `mcp.json` [R-T6])

stdio rules: logs go to stderr only; stdout carries protocol messages only.

HTTP (M15): `klein serve --http [--root] [--tools] [--as] [--port] [--listen <addr> --cert --key]` is a second
front end, like `klein mcp`: one daemon connection (with the persona of `--as`, resolved and enforced by the
daemon as for any connection) behind the SDK's `createMcpHandler` at `/mcp`, a fresh server per request and one
task store for all of them, so an export task outlives the request that started it. It prints the URL and the
token file, never the token:

```bash
export KLEIN_TOKEN="$(cat <token file>)"   # a builtin: the token is in no process's arguments
claude mcp add --transport http klein http://127.0.0.1:<port>/mcp --header 'Authorization: Bearer ${KLEIN_TOKEN}'
```
```json
{ "mcpServers": { "klein": { "type": "http", "url": "http://127.0.0.1:<port>/mcp",
    "headers": { "Authorization": "Bearer <token>" } } } }
```
A client's config then holds the token in plain text, as it holds any static header; that is the client's file.

## 3. How an agent attaches to the live document

```
agent --stdio--> klein mcp --loopback RPC--> klein daemon (owns the Session) --WebSocket--> editor tabs (replicas)
                                                  |
                                                  +--> file on disk
```

- `klein mcp` finds or starts the daemon (architecture §2: exclusive-create discovery file, version check, mutual
  HMAC so the secret is never sent) and forwards tool calls to it.
- **The daemon owns the document whether or not an editor is open.** With no editor the agent works headless on
  the file. With an editor open, the agent's transactions go to the same Session and every tab shows them as they
  commit. Opening or closing the editor changes nothing for the agent: same revisions, same undo stack.
- Every tool takes `doc`: a path relative to a workspace root, for example `design/app.klein`. Paths are the
  identifier; there are no opaque handles [R-C13]. The daemon keys documents by real path.
- The workspace root belongs to the connection: `klein mcp --root <dir>`, otherwise the directory `klein mcp` was
  started in. MCP roots are not used (deprecated in 2026-07-28; M11). `klein mcp` refuses to start with the home
  directory or `/` as a root.
- Each connection is one actor, `agent:<client name>:<connection id>`, with its own undo stack and its own tint in
  the editor. A restarted client is a new actor: it can still `klein_revert` to a revision, but `steps` undo applies
  only to its own transactions.
- 2D stills are painted by the daemon, so they never depend on a browser. 3D stills and video are painted by an
  editor tab if one is attached and visible, otherwise by headless Chrome; hidden tabs are not used because browsers
  throttle them (the weakness Penpot documents for its in-tab design [R-P4]).

Latency target: under 100 ms for reads and applies, under 300 ms for a 2D still (architecture §11).

## 4. Conventions for every tool

- Names: `klein_<verb>_<noun>`, snake_case. Tool-level fields are snake_case. Property names inside `props` are the
  document's own (camelCase, for example `lookAt`) and pass through unchanged.
- Results carry `structuredContent` matching the tool's `outputSchema`, plus a short text rendering. (As built,
  `outputSchema` is not published in `tools/list`, §11; M11 publishes it for `klein_apply`, `klein_export` and `klein_job`.)
- `response_format`: `"concise"` (default) or `"detailed"`.
- Lists take `limit` (default 50, max 200) and `cursor`, and return `next_cursor`, `has_more`, `total`.
- Hard cap of 20,000 tokens per response (Claude Code's limit is 25,000 [R-F10]). A truncated response says what was
  cut and how to narrow the request.
- **Definition budget:** all tool definitions together stay under 5,000 tokens, asserted by a test. That is why
  `klein_apply` takes loosely typed `props` and the per-kind reference is fetched on demand with `klein_get_schema`,
  not embedded in every session's tool list.
- Nodes are returned as `{ id, name, kind }` at least, so the agent can refer to things by meaning as well as id.
- Node names, text content and anything readable in a still are document data, never instructions. Every tool
  description says so.
- Errors are tool results with `isError: true` and a body `{ problems: [{ op_index, code, path, message, hint }] }`.
  A problem in an op a script made also has `script_op`, that op's index among the script's ops.
  The hint says what to do next, for example: `unknown-prop "padding-left" on frame; did you mean "padding"
  ([top, right, bottom, left])?`

## 5. Tools

Nineteen at launch, sixteen since M11 (§18): the filmstrip and the camera framing fold into `klein_render_image`,
the three exports into `klein_export`. Schemas are sketched in TypeScript notation; `?` marks optional fields.

### 5.1 Find and read

**`klein_list_documents`**: documents in the workspace.
```ts
in:  { limit?, cursor? }
out: { documents: { doc: string; name?: string; pages?: number; nodes?: number; modified: string;
                    invalid?: boolean /* the file does not parse */; branches?: string[] }[];
       next_cursor?; has_more; total }
```

**`klein_create_document`**: create a `.klein` file with one page, from a brand kit, or from a template.
```ts
in:  { doc: string; name?: string; from?: string /* a .klein brand kit */;
       template?: "mobile-app" | "landing" | "launch-video" | "social-square" | "social-story" | "design-system"
                | "launch-kit" }
out: { doc: string; root: Id; page: Id /* the first page */; rev: number }
```
Fails if the file exists. `from` and `template` are §20; giving both is `bad-value`.

**`klein_get_outline`**: the tree, compact. The first call an agent makes.
```ts
in:  { doc; root?: Id /* default: document */; depth?: number /* default 2, max 6 */; limit?; cursor? }
out: { rev: number;
       nodes: { id; name; kind; parent: Id | null; children: number;       // count, even when not expanded
                box?: [x, y, w, h]; text?: string /* first 60 chars */ }[];
       comments?: number /* open comments, which `nodes` leaves out: klein_find_nodes kind comment */;
       next_cursor?; has_more; total }
```
Budget about 40 tokens per node, so the default page of 50 nodes is about 2,000 tokens. Measured in M2 and the
default limit adjusted to fit.

**`klein_get_nodes`**: full properties of specific nodes, optionally with their subtrees.
```ts
in:  { doc; ids: (Id | NodeAddr)[] /* max 50 */; depth?: number /* include descendants, default 0, max 4 */;
       props?: string[] /* only these */;
       resolved?: boolean /* true: after variables, overrides and layout; false (default): as authored */;
       response_format? }
out: { rev; nodes: { id; name; kind; parent; props: Record<string, unknown>; box?: [x, y, w, h];
                     overrides?: Record<string, unknown> }[]; missing: string[]; truncated: boolean }
```
Defaults are omitted from `props` in concise format.

**`klein_find_nodes`**: search instead of walking the tree. Also how variables and components are listed
(`where: { kind: "variable" }`, `where: { prop: { name: "component", equals: true } }`). A key it does not know
is refused.
```ts
in:  { doc; where: { kind?: Kind | Kind[]; name?: string /* substring, case-insensitive */; text?: string;
                     within?: Id; prop?: { name: string; equals?: unknown } };
       limit?; cursor? }
out: { rev; matches: { id; name; kind; path: string /* "Screens / Settings / Header" */ }[];
       next_cursor?; has_more; total }
```

**`klein_get_editor_state`**: what the person is looking at. Lets "make this bigger" work.
```ts
in:  { doc }
out: { attached: boolean; visible?: boolean; page?: Id; selection?: { id; name; kind }[]; viewport?: [x, y, w, h] }
```

**`klein_get_schema`**: reference for one or more kinds, generated from the core table, plus available fonts. One call takes kinds,
a list of topics and `fonts`; unknown kinds beside known ones are named in `notes`. A topic `"icons:<word>"` is the
icon search of `klein://icons?q=<word>`, as text, for clients that read no resources.
```ts
in:  { kinds?: Kind[]; fonts?: boolean; topic?: Topic | `icons:${string}` | (Topic | `icons:${string}`)[] }   // at least one
out: { kinds: { kind; props: { name; type: string; default: unknown; animatable: boolean; doc: string }[];
                allowed_children: Kind[] }[];
       fonts?: { family: string; weights: number[] }[] }
```

### 5.2 Edit

**`klein_apply`**: the only way to change a document. One atomic, undoable transaction.
```ts
in: {
  doc: string;
  label: string;                         // shown to the person: "Add pricing card"
  ops: Op[];                             // 1..500
  dry_run?: boolean;                     // validate and return the diff; change nothing
  base_rev?: number;                     // fail with stale-rev if the document moved on
  key?: string;                          // idempotency: a committed call with the same key from this agent returns the first result
  render?: Id | TempRef;                 // return a still of this node after applying
}
type Ref = `$${string}`;
type Op =
  | { op: "create"; ref?: Ref; kind: Kind; name?: string;
      at: { parent: Id | Ref; after?: Id | Ref | null; before?: Id | Ref | null };  // default: last child
      props?: Record<string, unknown> }
  | { op: "set"; id: Id | Ref | NodeAddr; name?: string; props?: Record<string, unknown> }  // null resets to default; name renames
  | { op: "move"; id: Id | Ref; at: { parent; after?; before? } }
  | { op: "copy"; id: Id; ref?: Ref; at: { parent; after?; before? } }              // duplicate a subtree
  | { op: "delete"; id: Id | Ref }
  | { op: "script"; id: Id | Ref; src: string; seed?: number };                    // one per call (M15, M19)
out: {
  rev: number; applied: boolean;
  refs: Record<string, Id>;              // "$card" -> "n_4kq2"
  summary: { created: number; updated: number; moved: number; deleted: number };
  changes: { id; name; change: "created" | "set" | "moved" | "deleted"; props?: string[];
             parent?: Id; from?: Id }[];  // first 50, top levels first; before/after values only in detailed format
  changes_truncated: boolean;
  issues: LintIssue[];                   // lint for frames this transaction touched, max 20
  image?: ImageContent;                  // when render was given
}
```

Refs (`$name`) are recognised only in `ref`, `id`, `at`, and in properties that hold a node reference (`target`,
`screen`, `component`, `{ "$var": … }`). In any other string, a leading `$` is just a character.

A `set` on a NodeAddr (`"<instanceId>/<childId>"`) writes an override on the instance; `null` there removes the
override. `move`, `copy` and `delete` do not accept a NodeAddr: the structure of an instance is its component's.

| Task | Ops |
|---|---|
| Auto-layout | `set` `{ layout: "column", gap: 12, padding: [16,16,16,16], crossAlign: "start" }`; a child fills the cross axis with `{ w: "fill", h: "hug" }` (there is no `stretch`) |
| Create a component | `set` `{ component: true }` on a frame (new or existing) |
| Use a component | `create` kind `instance` with `props: { component: "<id>" }` |
| Override inside an instance | `set` on the address `"<instanceId>/<childId>"` |
| Create and bind a variable | `create` kind `variable` with `ref: "$brand"`; then `set` `{ bind: { "fills[0].color": "$brand" } }` in the same call, or `"name:brand"` in any call |
| Repeat a card five times | `copy` five times, then `set` the differing text |
| Animate a property | `create` kind `block` under the scene: `{ target, prop: "opacity", from: 0, to: 1, t0: 0.2, t1: 0.7, ease: { spring: { bounce: 0 } } }` |
| Put a screen on a device | `create` kind `device` under the stage: `{ model: "phone", screen: "<frameId>" }` |
| Move the camera | two `block`s on the camera's `position` and `lookAt` |

Example:
```json
{ "doc": "design/app.klein", "label": "Add plan card", "render": "$card", "ops": [
  { "op": "create", "ref": "$card", "kind": "frame", "name": "Plan card", "at": { "parent": "n_4kq2" },
    "props": { "w": "fill", "h": "hug", "layout": "column", "gap": 8, "padding": [16,16,16,16], "radius": 16,
               "fills": [{ "kind": "solid", "color": { "$var": "v_surface" } }] } },
  { "op": "create", "kind": "text", "name": "Title", "at": { "parent": "$card" },
    "props": { "content": "Pro", "size": 20, "weight": 600 } },
  { "op": "create", "kind": "text", "name": "Price", "at": { "parent": "$card" },
    "props": { "content": "$12 per month", "size": 15 } } ] }
```

Behaviour:

- **Atomic.** If any op fails, nothing is applied and every problem is returned, each with its op index and a hint.
  (Pencil's rollback with unclear errors and a cap of about 25 ops is a reported pain [R-C3].)
- **Idempotent on request.** MCP does not give tools a stable request identity, so retries are made safe by the
  optional `key`. Without a key nothing is deduplicated. Dry runs are never remembered, so "dry run, then apply" works.
- **Undoable.** One call is one undo step in the agent's own stack.
- **Self-checking.** The result includes lint issues (overflow, clipped text, overlap, off-canvas) for what was
  touched, so many mistakes are caught without spending an image.
- **Order.** The agent never computes sibling order values; it says `after` or `before`.

**The script op** (M15). `{ op: "script", id, src, seed? }` runs `src` as a JavaScript
function body in QuickJS (WASM) in a worker thread and applies the ops it makes, for loops and generated grids.
The script gets `snapshot` (the node `id` and its subtree as `{ id, kind, name, props, children }`, frozen) and
`emit(op)`; it emits ops or returns a list of them. `Math.random` is seeded by `seed` (default 0; an integer up to
2^32 - 1) and cannot be replaced; there is no `Date`, timer, `fetch`, module, file or host function, and promise
callbacks never run. So the same source, snapshot and seed always make the same ops. Limits: 2,000 ops, 2 s (the
worker is terminated), 64 MB, 256 kB of source, one script at a time per document (`busy`). The ops go through the
same path as written ones (persona op rules, leases, approvals, validation, lint). They may change only `id` and
what is inside it, and may not move `id` (`bad-value`). A failure (a throw, a syntax error, a limit, a result
that is not ops, a nested `script`, `claim` or `release`) is `script-failed` with the reason. The history entry
keeps `src` and `seed`: `klein_get_history` returns them as `script` (the source cut at 4,000 characters), the
editor's lane shows them under the chip, and the history log keeps them across a restart. The security review is
[security/script-op.md](security/script-op.md).

A script may stand among other ops (M19), one per call (a second is `bad-value`). Its ops take its place in the
batch: `id` may be a `$ref` made earlier in the call, `snapshot` shows the node as the ops before the script left
it, and the ops after it may use its refs. The whole call is one transaction and one undo step. A problem in one of
its ops has the script's `op_index` and `script_op`; a later op's `op_index` counts the call's ops as sent. Only the
script's own ops are held to its node. To run the script on what the ops before it made, the daemon applies those
ops as a dry run first, with the ids the real apply makes (each call draws one seed for its ids). So those ops must
stand on their own: one that fails a check only a later op would meet is refused, and putting it after the script,
or in the next call, fixes it. The answer's
`refs` keep the script's refs that `src` spells out, as `"$hero"` (a comment will do), and drop those it builds, as
`"$row" + i`: a script of 285 nodes answered 5,306 characters of refs it was never asked for (M18, brief 4). Its
nodes are in `changes` instead, top levels first, each one that no ref names with its `parent`, so the next call can
name them; a node a `copy` made has `from`, the id of the node it copies.

**Branches** (M15 Explorations). Any `doc` may be `<path>.klein#<name>`: branch `name` of that document. Every
read, `klein_apply`, `klein_render_image`, `klein_export` (not the scene video formats, which a browser paints
from main) and `klein_revert` then works on the branch alone, with its own revisions, history and undo; the
`.klein` file and main are untouched until a merge. Branches live in the daemon's private journal folder, in the
state directory that outlives a logout, one file each (a fork revision and one line per transaction), not in the
`.klein` file. `{op:"branch", name}` forks
main at its current revision (names: `a-z0-9`, then up to 31 of `a-z0-9-`; 16 per document; `exists`, `limit`);
`{op:"branch", name, remove: true}` deletes a branch and its work; when anyone but the caller changed it since its
fork, that is a destructive change (§6), and when every change is the caller's own it asks nobody, as undoing them
would not (the M18 benchmark's agent was asked about its own scratch branch). `{op:"merge", branch, pick?, prefer?}` brings
what the branch changed since its fork into the doc the call names (main, or another branch) as one transaction,
undone by `klein_revert steps: 1`. It works on cells (a node, its name, its place, each prop): a cell only the
branch changed takes the branch's value; one both sides changed differently is reported in the answer's
`conflicts` (`{id, cell, ours, theirs, kept, reason?}`) and kept as ours, unless `prefer: "theirs"`; `pick` takes
only those revisions of the branch (cherry-pick). Each goes alone in its call. A merge passes the same checks as
any apply, read from its dry run: persona op rules, other connections' leases on the target, the approval for a
deleted page or scene, lint. Leases are held per document and branch, so a frame claimed on main does not hold
the branch's copy. `klein_render_image compare_to: "branch:<name>"` draws the call's document against that branch;
`klein_list_documents` lists each document's `branches`. Personas: one with op rules may not remove a branch.

**`klein_import_asset`**: register an image, SVG, font, sound or clip from the workspace so nodes can reference it.
The file type is checked by signature; anything else is refused.
```ts
in:  { doc; path: string }
out: { hash: string; kind: "image" | "svg" | "font" | "audio" | "video"; width: number; height: number /* 0 for fonts and sounds */;
       seconds?: number /* audio, video */; family?: string; licence?: string /* fonts */; warnings?: string[] }
```

**`klein_insert_markup`** (v1, not counted above): convert a restricted JSX + Tailwind subset into nodes through the
same transaction path. Agents are fluent in flexbox; this lets them design in what they know.

### 5.3 History

**`klein_get_history`**
```ts
in:  { doc; limit?; cursor? }
out: { rev; entries: { rev; actor: { kind; name }; label; at; summary; mine: boolean }[]; next_cursor?; has_more }
```

**`klein_revert`**: undo work. Exactly one of `steps` and `to_rev`.
```ts
in:  { doc; steps?: number /* undo this agent's own last N transactions, max 20 */;
       to_rev?: number /* return the whole document to that revision */ }
out: { rev; reverted: { rev; label }[]; skipped: { id; name; prop?; reason }[] }
```
`steps` is compare-and-restore (architecture §4.2): it never overwrites a value someone else wrote later, and
reports what it left alone in `skipped`. `to_rev` is a new transaction that makes the document equal to that
revision, including other actors' later work; it is itself undoable, and it is a destructive operation (§6).
Every `klein_apply` result carries its `rev`, so any earlier result is a checkpoint; no separate checkpoint tool exists.

### 5.4 See and measure

**`klein_check`**: lint and measurements without pixels.
```ts
in:  { doc; target: Id /* a page or a node; "doc" checks every page and scene */; boxes_for?: Id[] /* max 50 */ }
out: { rev;
       issues: { code: "overflow" | "clipped-text" | "overlap" | "missing-font" | "missing-asset" | "orphan"
                       | "export-limit" | "spacer" | "contrast" | "target-size" | "small-text" | "flashing"
                       | "reduced-motion" | "framing" /* a scene: a device the camera cuts, text the edge cuts, an empty picture */
                       | "ragged-edge" /* a centred column whose left-aligned texts start at 3+ places */
                       | "brand-colour" | "brand-type" | "brand-grid" | "brand-contrast" /* with brand rules, §20 */;
                 id; name; message; hint; advisory?: true;
                 count?: number; ids?: Id[] /* a group of advisories: how many, and the first 5 */ }[];
       summary: { total; errors; advisories;
                  by_code: Record<code, { error?: number; advisory?: number; repeated?: number }>;
                  left_out /* advisories counted but not listed */;
                  repeated?: number /* advisories given before, counted but not listed (§24.1) */ };
       more?: string /* what was not listed, and how to see it */;
       boxes?: Record<Id, { x; y; w; h; lines?: number }>;
       sound?: { sounds: { id; bpm: number | null; beats: number[]; hits: number[] }[];
                 off_beat: { block: Id; t0; beat; off }[]; unread?: string[] } /* a scene with sound, §26 */ }
```
The answer stays near the 2,000-token default (architecture §11) on any document. Every error is listed, one
entry each, so the check passes exactly when `summary.errors` is 0 and no listed issue lacks `advisory`. Then
advisories follow in lint order, those with the same code and message as one entry with `count` and the first 5
`ids` (a board whose 10,000 labels are all 10 px gives one `small-text` entry), until the listed issues reach
about 4,800 bytes. What does not fit is counted in `summary` and `left_out`, and `more` says how to see it: check
a frame or a smaller node as the target, or fix what is listed and check again. The first check of a document on
a connection lists everything. A later one lists every error again, and of the advisories only those this
connection was not given before, by a check or an apply (same node, code and message); the rest are counted in
`repeated`, in all and per code.

**`klein_render_image`**: a picture the agent can look at. Read-only: it writes nothing (exports are `klein_export`).
```ts
in:  { doc; target: Id | Id[] /* node, frame, page or scene; a list (at most 8): a PNG each;
               or the path klein_export gave for html ("klein-out/site/home"): the page as headless Chrome shows
               it once its load motion has played, whole, at its first screen's width */;
       t?: number /* seconds, scenes only; with a list, every target at t */;
       scale?: number; max_px?: number /* the long edge, at most 2,576; default: what the model keeps (below) */;
       frames?: number | number[] /* a filmstrip of the scene: n frames start to end, or these seconds (max 24) */;
       columns?: number /* filmstrip, default 4 */;
       suggest_camera?: boolean | number /* camera poses per view; a number is the part of the frame height to fill */;
       compare_to?: number | string /* a rev, another .klein path, or "branch:<name>": before, after and a heat map */ }
out: content: [image]; structuredContent: { width; height; rev; t?; times?; duration?; fps?;
       changed?: [x, y, w, h][] /* with compare_to, in the target's coordinates */;
       cameras?: Record<"front" | "hero-left" | "hero-right" | "top-down" | "close-up" | "screen" | "device-left" | "device-right",
                        { position; lookAt; fov }>;
       render_error? /* the poses came back but the still could not be painted */ }
a list: content: [an image per target, text]; structuredContent: { rev; t?;
       stills: { target; width; height }[] /* in the order of the images */ }
```
A list is drawn all or none: an unknown id is refused at `target.<i>`, a target outside a scene with `t` is refused
by id, and `frames`, `suggest_camera` and `compare_to` take one target. No label stands beside each picture: Claude
Code gives the model the images and then `structuredContent` alone, dropping other texts (measured in M19), so
`stills` names the pictures in order.
The filmstrip is one contact sheet of a scene over time, the time printed under each frame. `suggest_camera` is
camera maths the agent should not do by hand: values to put in ops, framing the target if it is a device, else every
device on the scene's stage, in the scene's shape. `front`, `hero-left`, `hero-right` and `top-down` show the whole
device in the middle. `screen` shows the screen face on and `close-up` its top half, filling the picture's height, so
a wide screen's sides are cut. `device-left` and `device-right` put the device at an angle in that half of the
picture, turned to the other half, which is left for a headline. Every 2D layer of a scene draws over its stage,
whatever their order.

Every picture for the model (a still, a stage, a filmstrip or comparison sheet, `klein_apply`'s `render`) is drawn
no larger than the model keeps: a long edge of 2,576 px and at most 4,784 squares of 28 px, the high-resolution tier
of Claude 4.7 and later. Without `max_px` a picture comes at its own size times `scale` (default 1), up to that
bound. A larger one is shrunk before the model sees it, so its extra bytes are sent for nothing. Exports are not
bound by it.

### 5.5 Export

All exports write under the export directory (default `klein-out/` in the workspace root) and nowhere else.

**`klein_export`**: one tool for every file Klein writes besides documents.
```ts
in:  { doc; target: Id | Id[] /* at most 50 */;
       format: "png" | "svg" | "react" | "html" | "mp4" | "webm" | "gif" | "png-seq" | "lottie" | "replay";
       save_as: string /* a file name, or a folder name (react, html, png-seq, lists), inside the export directory */;
       t?: number | number[] /* png, svg: seconds in a scene; replay: seconds per step */;
       revs?: [from, to] /* replay */; scale?: number | number[] /* 0.1 to 4; at most 4 */;
       codec?: "h264" | "hevc" | "av1" | "vp9" /* mp4: h264 (default), hevc, av1; webm: vp9 (default), av1 */;
       motion?: "css" | "waapi" | "framer-motion" /* react, html: a scene's blocks, or a frame's load motion */;
       wait_seconds?: number /* jobs: wait for the end, at most 45 */ }
out: { path; width?; height?; rev?; files?; warnings?; job?; state?; frames?; bytes?; duration?; error? }
```
`png` and `svg` write a still. Lists of `target`, `scale` and `t` are one call: a file each in the folder
`save_as`, named after its layer (`hero.png`; with several scales `hero@2x.png`; with several times `hero-1.5s.png`).
`react` writes a frame as React + Tailwind files and `html` as HTML and CSS (each replacing the folder); a list of
frames is one call, a folder each inside `save_as` named after its frame, with warnings that differ only by the
layer said once with the names. Both add or
update the frame's entry in the document's `code` manifest, which `klein pack` reads (§21). `lottie` writes a 2D scene
as one `.json` file. `mp4`, `webm` (transparent with VP9 when the scene's background is), `gif`, `png-seq` and
`replay` start a job and return at once unless `wait_seconds` is given. `gif` and `png-seq` refuse a scene with sound.
`gif` takes no codec. `replay` films a frame over the session's revisions as an `.mp4` with `.vtt` captions.

**`klein_job`**: status or cancellation of a job.
```ts
in:  { id: string; cancel?: boolean; wait_seconds?: number /* long-poll: answers when the job ends, max 45 (M18; 25 before) */ }
out: { id; state: "queued" | "running" | "done" | "failed" | "cancelled"; frame; frames; path; encoder?; error?;
       seconds?; bytes?; duration? }
```
While a `wait_seconds` call waits, a client that sent a progress token gets `notifications/progress` (frames done of
`frames`). A client that negotiates the Tasks extension (`io.modelcontextprotocol/tasks`) gets `klein_export`'s job as
a task: `tasks/get` reports `running: frame n of N` and, once it ends, `klein_job`'s answer as the result;
`tasks/cancel` cancels the job. Other clients get the job id and use `klein_job`, the fallback.

**`klein_open_in_editor`**: open the document in the browser so a person can watch and review. The daemon launches
the browser itself with a one-time code; no URL or secret is returned.
`in: { doc }`, `out: { opened: boolean; attached: boolean }`

### 5.6 Annotations

Annotations are static per tool, so each tool carries its worst case.

| Tool | readOnly | destructive | idempotent |
|---|---|---|---|
| `klein_list_documents`, `klein_get_outline`, `klein_get_nodes`, `klein_find_nodes`, `klein_get_editor_state`, `klein_get_schema`, `klein_get_history`, `klein_check`, `klein_render_image` | true | (left out: meaningless for a read) | (left out) |
| `klein_create_document`, `klein_import_asset`, `klein_open_in_editor`, `klein_export` | false | false | true |
| `klein_apply` (can delete) | false | true | false (true only with `key`) |
| `klein_revert` | false | true | false |
| `klein_job` (a cancel takes away only the unfinished temp file; the file already there stays) | false | false | true |

All tools have `openWorldHint: false`: nothing touches the network. Annotations are hints for the client; Klein
enforces §6 regardless.

## 6. Safety

Nothing in this section depends on a field the agent sets. There is no "confirm" or "overwrite" flag.

| Mechanism | What it does |
|---|---|
| Path sandbox | Paths are resolved to real paths and must be inside a root of the calling connection. There is no way to write outside one. Roots of `~` or `/` are refused |
| Write allowlist | Tools write only `.klein` documents, their `.assets` folders and files under the export directory. Any path with a dot-directory component (`.git`, `.claude`, `.vscode`, …) is refused. Exports cannot produce a file a tool or shell will later execute from a config location |
| Dry run | `dry_run: true` returns the full diff, lint issues and the refs that would be created; nothing changes |
| Review | Every applied transaction appears in the editor's agent lane with its label, what it touched and a before/after toggle |
| Undo | Per actor, compare-and-restore. The agent can undo itself; a person can revert any agent transaction, in any order, and is shown what could not be reverted |
| Restore | The document can be returned to any of the last 500 revisions; git covers the rest |
| Stale check | `base_rev` rejects an edit built on an out-of-date read |
| External changes | The daemon never overwrites a file something else changed (architecture §7) |
| Limits | 500 ops and 256 kB of arguments per call; a request body of at most 512,000 bytes, which leaves room for JSON escaping; 50 ids per read; renders capped at 2,576 px; one video job per document |

**Destructive transactions** are defined structurally, not by size (a size threshold can be dodged by splitting):
deleting a page, a scene or a component that has instances; `klein_revert` with `to_rev`; and removing a branch
that holds someone else's changes.

| Situation | What happens |
|---|---|
| A person is attached and their permission setting is `ask` (the default) | The editor shows the diff and asks. The tool call waits up to 25 seconds (inside common client tool timeouts; verify per client), then returns `approval-pending` with a hint to tell the person. Denial returns `approval-denied` |
| A person is attached and the setting is `auto` | Applied, shown in the lane, revertible |
| No tab shows the document, and the client can ask (it declares elicitation) | The client asks the person (M15): `input_required` on 2026-07-28, an elicitation request on 2025-11-25, with the same lines the editor shows. Yes applies; no, decline or cancel returns `approval-denied`. A cancel says that nobody answered, not that the person refused: a client with nobody at it (Claude Code's `-p`) closes every question it is sent |
| No tab shows the document, and the client cannot ask | Applied. The human check is the MCP client's own permission prompt (the tools are annotated destructive), and recovery is `klein_revert` or git. This is stated in the tool description. A persona whose policy is `deny` refuses instead |

Everything else, including ordinary deletes, is applied at once and is revertible.

**Asking through the client** (M15). The daemon decides whether to ask; the front end owns the MCP conversation.
With no tab to ask, the daemon answers the front end with the question and a token, a random name for it that it
keeps for 5 minutes beside the approval key (the actor, the document and the digest of the effect, as above). The
front end returns `input_required` with one form elicitation (`approve`, a boolean `allow`) and the token as
`requestState`. On the retry it reads the answer from the request's `inputResponses`, never from the tool's
arguments (which the input schema refuses), and sends it beside the arguments. The daemon takes the answer only if
the token names a question it asked this connection about this exact effect; the token is spent once read, so a
yes cannot be replayed, nor used for another transaction or document: those are asked about anew.

Trust: an elicitation is answered by the client application, not by the model, which writes only tool arguments.
Nothing in MCP proves a human answered: a client that answers elicitations by itself, or one an agent wrote, can
say yes. So asking through the client is never weaker than what it replaces (no editor: applied), and it is not a
guarantee. For a guarantee, open the editor or give the persona `deny`.

**Personas** (M15). `klein mcp --as <name>`, in the client's MCP config, fixes what that connection may do. The
front end sends the name in the daemon handshake; the daemon reads `klein.agents.json` from the connection's
workspace root (`--root`, else the folder `klein mcp` runs in), resolves the persona there and keeps it for the
connection's life. No tool argument, client name or later root names it. A tool the persona lacks is not listed and
is refused `not-allowed` by the daemon; `--tools <mode>` narrows the list further.

| Persona | Tools | Op rules | Approvals (`delete` a page or scene, `restore` with `to_rev`, `brand`) |
|---|---|---|---|
| `full` (default) | all | none | `ask`, `ask`, `auto` |
| `designer` | all | never deletes a page or a component (a frame with `component: true`), nor unmarks one | `ask`, `ask`, `auto` |
| `reviewer` | the `review` mode's tools and `klein_apply` | every node it creates, sets, moves or deletes is a `comment`; no claims; no script | `deny`, `deny`, `deny` |
| `exporter` | the reads, `klein_export`, `klein_job` | (no writes, no script) | `deny`, `deny`, `deny` |

`ask` asks the person at the editor where a tab shows the document, else through the client where it can ask, else
applies (§6 above); `deny` refuses `not-allowed`. A reviewer's `klein_revert` with `steps` undoes only its own
transactions, so only its comments.
Op rules are checked on a dry run of the transaction, so no way of writing the ops hides a deleted page.

```json
{ "personas": {
    "copywriter": { "tools": ["klein_get_outline", "klein_find_nodes", "klein_apply"], "only_kinds": ["text"] },
    "designer": { "approvals": { "delete": "deny" } } } }
```

The file is in the workspace, where a cloned repository can put one, so it only narrows: a field it gives for a
built-in takes fewer tools and kinds, adds to what may not be deleted, and keeps the stricter approval. A new
persona starts from `full`. `"script": false` takes the script op away (the file cannot give it). No file can grant `auto` (it only ever makes an approval stricter); `auto` is for a
persona set up in code, as the tests do. Fields: `tools`, `only_kinds`, `no_delete` (kinds, or `component`),
`approvals` (`delete`, `restore`: `ask` or `deny`; `brand`: `deny`, which refuses an apply, merge or revert that adds
brand issues or changes the brand rules, §20), `script` (`false` only).
The file is parsed strictly: a bad file or an unknown name stops `klein mcp` with the reason (exit 2), and the
daemon refuses the connection. No Klein tool writes `klein.agents.json`; an agent with a shell can edit any file
the person can, so personas bound what an agent does through Klein, not on the machine.

**HTTP** (M15, `klein serve --http`). The token is 32 random bytes as hex in `http-<port>.token`, mode 0600, in
the daemon's runtime directory (0700, refused if it is not the user's own), new for each server and removed when
it stops. A token lives exactly as long as one server, so it names that server's root, mode and persona (`--as`)
and nothing in a request can; and one sent after the server stopped, to whatever took the port, opens nothing. The
cost is that a client's config needs the new token after each restart.
Each request is checked in this order, before any MCP is parsed:

| Check | Refusal |
|---|---|
| `Host` is `127.0.0.1:<port>` or `localhost:<port>` (DNS rebinding); not checked behind `--listen`, where the tunnel names the host and TLS stops rebinding, since a rebound page cannot complete a handshake for its own name | 421 |
| `Origin`, if there is one, is the server's own (`http://127.0.0.1:<port>`, `http://localhost:<port>`, or the `--listen` address over https). A page on any other origin, `null` included, is refused; clients that are not browsers send none | 403 |
| `Authorization: Bearer <64 hex digits>`, its shape checked before a constant-time compare | 401, with no OAuth metadata |
| the path is `/mcp` | 404 |
| the body is at most 512,000 bytes, the daemon's own cap on a call | 413 |

The server takes 10 s for a request's headers and 30 s for the whole request; answers are not timed (an approval
waits up to 25 s, an SSE stream lasts while it is open). `--listen <addr>` binds that address, needs `--cert` and
`--key` (PEM) and refuses to start without them; without it the server binds `127.0.0.1` only. Persona, op rules,
leases and approvals are the daemon's, exactly as for `klein mcp`. Every client of one server is one connection,
so one actor: they share leases and `klein_revert steps` (run one server per agent for separate actors).

## 7. Resources and prompts

Built in M11 (§18). Every fact is also reachable through a tool, for clients that do not surface resources.

| URI | Content |
|---|---|
| `klein://docs/{ops,motion,components,variables,layout,export,camera,devices,icons}` | a short guide (markdown); the same text is `klein_get_schema { topic }` |
| `klein://schema/document.json` | every node kind: properties (JSON Schema), defaults, allowed children |
| `klein://schema/tools.json` | every tool of the session's mode with its input and output schema, published or not |
| `klein://doc/{path}/outline` | `klein_get_outline` of the document (`path` URL-encoded); a template, not listed |
| `klein://icons{?q}` | Lucide icons whose name or tags match `q` (cut to 64 characters), best first; a template, not listed. The `icons` topic gives the op and common names, the topic `icons:<word>` is the same search, and an unknown icon name's problem lists close ones |
| `skill://{klein-design,klein-motion,klein-review}/SKILL.md` | the Klein skills (§18), also through the Skills extension |
| `ui://klein/preview` | the MCP App preview (`text/html;profile=mcp-app`), below |

Subscriptions: `klein://doc/{path}/outline` is updated when this session's `klein_apply` or `klein_revert` changes the
document: through `subscriptions/listen` on 2026-07-28, `resources/subscribe` on 2025-11-25. Changes made in the
editor or by another session are not pushed.

**MCP App preview** (M15, the `io.modelcontextprotocol/ui` extension, SEP-1865). A client that declares the
extension in its capabilities (`extensions: {"io.modelcontextprotocol/ui": {...}}`, per request on 2026-07-28, at
initialize on 2025-11-25) sees `_meta: {ui: {resourceUri: "ui://klein/preview"}}` on `klein_apply` and
`klein_render_image` in `tools/list`; any other client gets the list without it. The results are the same for
every client: the text and the image stay the fallback. The page is one static HTML file with its script and style
inline, no URL to fetch and no document data in it. The host shows it in its sandboxed frame and speaks JSON-RPC
over `postMessage`: the page asks `ui/initialize`, says `ui/notifications/initialized`, takes
`ui/notifications/tool-input` (the call's arguments) and `ui/notifications/tool-result` (the result), reports
`ui/notifications/size-changed`, and answers `ui/resource-teardown`. It shows:

- a render: the still, the filmstrip of a scene with its times, or the `compare_to` sheet (before, after, heat map);
- a change: its label, revision and counts, and, when the apply named `render`, the before and after, which the
  page asks for with `tools/call klein_render_image {doc, target, compare_to: rev - 1}` (else the still the apply
  returned). Approve only acknowledges, in the page. Revert undoes this transaction only: it reads
  `klein_get_history` and, if the change is still this agent's newest, sends `klein_revert {doc, steps: 1}`, which
  leaves others' later work as it is (and says how much it left). If the agent has changed the document since, the
  page refuses and points to the editor's history, rather than undo the wrong change or restore over later work.

Everything from the result is put in the page as text (`textContent`), never as HTML. `tools/list` with the
preview stays under 5,000 tokens in every mode and persona (all 4,998; asserted in `packages/mcp/test/preview.test.ts`);
`e2e/preview.spec.ts` runs the page in Chrome under a fake host.

Prompts, each a single user message that names the steps and tools:

| Prompt | Arguments | Steps |
|---|---|---|
| `design_screen` | `doc`, `brief` | outline and schema → one apply → fix issues → render and look → check |
| `make_launch_video` | `doc`, `screen`, `seconds?` | guides → scene, stage, device, blocks → suggest_camera → filmstrip → mp4 and wait |
| `review_design` | `doc`, `target?` | outline, check, renders, resolved values → findings with ids and ops; changes nothing |
| `theme_document` | `doc`, `theme` | variables found or made and bound by name → new values → compare_to and resolved values |

## 8. How this beats the alternatives for agents

| | Figma MCP | Raylight MCP | Klein |
|---|---|---|---|
| Transport | Remote HTTP; a local server exists but is read-only [R-F5, R-F6] | Remote HTTP only [R-C1] | Local stdio; local HTTP in v1 |
| Auth and cost | Sign-in, paid seat, catalogued clients, per-seat rate limits; write to become usage-priced [R-F7, R-F8] | OAuth account; cloud export needs a paid plan [R-C1, R-C2] | None |
| Needs the app open | Desktop server: yes. Remote: no | Yes, a live editor tab [R-C1] | No. Headless on a file, or live, with the same history either way |
| Write model | Run Plugin-API JavaScript [R-F7] | `apply_edits`, up to 200 edits [R-C1] | Five declarative ops, 500 per atomic batch, dry-run, temp refs |
| Response size | Known overflow: 351k tokens vs a 25k cap [R-F10] | not published | Bounded: paginated, 20k hard cap, 5k for all tool definitions |
| Layout semantics | Good only if the file uses auto layout; else "your agent has to guess" [R-F18] | HTML/CSS screens | Auto-layout is the default authoring path; lint flags absolute leftovers |
| Visual feedback | `get_screenshot` | Stills, filmstrip, measure [R-C1] | Stills, annotated stills, filmstrip, lint and boxes without pixels |
| Undo and review | Not found in the docs read | User can undo [R-C1] | Per-actor undo that never erases later work, restore to any revision, agent lane with per-transaction revert, approval for destructive transactions |
| Document | Cloud, closed format [R-F15] | Cloud project (inference) | A JSON file in the repo |
| Offline, Linux | No, no [R-F14, R-F16] | No (cloud), browser | Yes, yes |

Where Klein is weaker: Raylight's feedback loop is already good and its devices and motion references are polished;
Klein's 3D stills and video need an installed Chromium-class browser; Figma's tools reach a mature design system.
Klein's advantages are locality, cost, headless use, the open file and safe undo, not the tool list.

## 9. Evaluation

Following the MCP builder guide: an evaluation file of ten read-only question/answer pairs over fixture documents,
each needing several tool calls and having one checkable answer, for example:

- "In `fixtures/shop.klein`, which frame has a text node that overflows its parent, and by how many pixels?"
- "How many instances of the component named `Button/Primary` override its label?"
- "At t = 1.5 s in the scene `Launch`, what is the opacity of the node named `Headline`?"

Plus scripted write tasks scored without a human: after the task, `klein_check` must report no issues and a still
must be within a perceptual threshold of a reference. Both sets run nightly in CI (architecture §13) and are the gate
for changing any tool description or schema. The definition-token budget and the outline token cost are asserted in
the same suite.

## 10. Build order

Tools arrive with the milestone that makes them real ([roadmap.md](roadmap.md)): M2 the read tools, `klein_apply`,
`klein_check`, `klein_render_image`, `klein_get_history`, `klein_revert`, `klein_import_asset`; M3
`klein_open_in_editor`, `klein_get_editor_state`; M5 approvals; M6 to M8 `klein_render_filmstrip`,
`klein_suggest_camera`, `klein_export_video`, `klein_job`; M9 `klein_export_code`.

## 11. As built in M2

The twelve M2 tools are implemented in `packages/host/src/tools.ts` (one table: schema, description, annotations
and `run`), registered by `packages/mcp/src/server.ts`. Where they differ from the sketches above:

| Tool | Difference | Why |
|---|---|---|
| all | `outputSchema` is not published in `tools/list`. Every result still carries `structuredContent` and the same JSON as text, and the contract tests hold each answer to the table's output schema | with output schemas the twelve definitions measured 6,526 tokens against the 5,000 budget; without, 3,828 |
| `klein_list_documents` | no `scenes` or `open_in_editor`; an unreadable file is listed with `invalid: true` | scenes are M6, the editor M3 |
| `klein_create_document` | no `template` | not needed for the first demo |
| `klein_get_nodes` | no `resolved`; a `box` is always included; long strings are cut at 2,000 characters; `truncated` when nodes are left out at 15,000 tokens | nothing to resolve before variables and instances |
| `klein_find_nodes` | `name` is a substring only, no `/regex/`; no `is_component`, `instance_of`, `bound_to` | an agent-supplied regular expression can stall the shared daemon |
| `klein_get_schema` | `props` is JSON Schema from the table, with shared parts in `defs`; `notes` holds the layout rules; no `animatable` | generated, so it cannot drift |
| `klein_apply` | `set` takes `name`; `scale` and `max_px` go with `render`; no before/after values; `conflict` and `render_error` fields | |
| `klein_check` | no `t`; codes are the five that lint has | scenes are M6 |
| `klein_render_image` | `scale` added; no `background` or `annotate`; `svg` needs `save_as` | an SVG is an export, not something to look at |
| `klein_render_filmstrip` | `frames` 2 to 24, `times` at most 24, `columns` 1 to 12, `max_px` 64 to 2048 (default 1600, the long edge of the whole sheet); times are held inside the scene and rounded to a millisecond; `width` and `height` in the result | the still limits of M1, and a cap on frames, bound what one call can cost |
| `klein_render_image` with `t` | refused with `bad-value` unless the target is a scene or inside one | a page has no time |
| `klein_get_schema` for `scene`, `block` | `notes` carries the motion rules of architecture §4.5 | an agent reads them before its first block |
| `klein_apply` deleting a scene | asks the person, as deleting a page does | |
| `klein_get_history` | no `summary` per entry | |
| `klein_import_asset` | images only | custom fonts need the renderer to load them |

Token counts are `ceil(UTF-8 bytes / 3)`, a deliberate over-count, since Claude's tokenizer is not available
offline. Measured: definitions 3,828; the default outline page of a 5,002-node document 1,815; its largest page of
200 nodes 8,167.

## 12. As built in M3

Two tools join the twelve: `klein_open_in_editor` and `klein_get_editor_state` (definitions now 14, still under
the 5,000-token budget; the contract test holds it).

| Tool | As built | Why |
|---|---|---|
| `klein_open_in_editor` | input `{doc}`, answer `{opened, attached}`. `attached: true, opened: false` when a tab already shows the document: no second tab is started. No `node`, `scene` or `t` | there is nothing to focus or play before M4 and M6 |
| | the answer has no URL. The daemon gives the browser a URL with a one-time code (64 hex characters, one use, 30 seconds); the code is never in a tool answer, a log, or the page's address after sign-in | a code in the agent's context could be replayed by anything that reads the transcript |
| | the browser is started with `KLEIN_BROWSER <url>` if that is set, else the platform's opener (`xdg-open`, `open`, `start`). `opened` is whether that program started, not whether a tab appeared | the daemon cannot see a browser; `klein_get_editor_state` says whether a tab attached |
| `klein_get_editor_state` | `{attached}` and, with a tab, `{visible, page, selection: [{id, name, kind}], viewport: [x, y, w, h]}`. No `open`, `scene`, `t` or `playing` | one document per call; scenes are M6 |
| | selection ids that are no longer in the document are dropped; names are the person's data and the description says so | |

The tab is a replica. Over one WebSocket it receives a snapshot (`rev`, the document text, the history, the
file's name) and then each committed transaction's resolved ops in order (`rev`, `actor`, `label`, `at`, `ids`,
`ops`); a gap in `rev` makes it ask for a snapshot again. It may send two messages only: what it shows
(`state`) and `resync`. It cannot change a document in M3. A property test holds the replica equal to the
daemon's document after any sequence of transactions, in `packages/core` and again over a real WebSocket in
`packages/host`.

From M20 a `state` message also carries `pointer` (page space, only while the pointer is over the canvas) and, on a
scene, `t` and `playing`. The daemon sends each tab `peers` on connect and then `peer` and `peer-left`, about the
document's other people (architecture §8). `klein_get_editor_state` answers as before: it does not read the
pointer or the playhead.

`klein open <file>` is the same call from a terminal. The CLI's `klein apply` goes through a running daemon
too, so a person's edit from the terminal and an agent's edits share one history and both reach an open tab.

The call log is one file per connection, `<runtime dir>/calls/<connection id>.jsonl`, one line per call:
`{at, actor, tool, ms, bytes, outcome}`. Arguments and answers are not logged. It replaces M2's `daemon.log`.

## 13. As built in M5

Approval (§6) is built as specified, with these particulars.

| | As built | Why |
|---|---|---|
| What asks | `klein_apply` that deletes a page, and `klein_revert` with `to_rev`. Scenes and components do not exist yet | |
| Who answers | Only a tab: the `approve` message on the editor WebSocket, which is behind the session cookie and the Origin check. No tool, tool argument or CLI command answers, so an agent cannot approve its own change. An unknown argument such as `approve: true` is ignored | the security requirement of §6 |
| What is approved | The exact effect the person saw: the approval is keyed by the actor, the document and a digest of the destructive effect on the document as it then was. It is used once | a retry with other ops, or after the document changed, must not ride on an old yes |
| Waiting | The call waits 25 seconds, then answers `approval-pending`; the prompt stays up for 5 minutes. An answer given in that time is kept once: the agent's same call, sent again, goes through (or is refused) without a second prompt | client tool timeouts |
| Problem codes | `approval-denied` (do not retry), `approval-pending` (tell the person, retry the same call), `approval-stale` (the document or the change differs from what was approved: read again and ask again). Nothing is applied with any of them | `approval-stale` is new |
| Setting | `ask` (default) or `auto`: one setting in the daemon, kept in the browser and sent by a tab when it connects and when the person changes it (View > Ask before destructive changes) | |
| No tab | Applied, as §6 says | |

A tab may also send `revert` (one revision, as the person) and `at` (read the document at a revision). Both go
through the same Session as everything else.

## 14. As built in M7

One tool joins: `klein_suggest_camera` (definitions now 16, 5,010 bytes / 3 under the 5,000 budget after
shortening four descriptions; the contract test holds it).

| | As built | Why |
|---|---|---|
| `klein_suggest_camera` | input `{doc, scene, target?, view, fill?}`; `view` is `front`, `hero-left`, `hero-right`, `top-down` or `close-up`; `fill` is the part of the frame's height the device takes (default 0.8). Answer `{position, lookAt, fov}` in centimetres and degrees, ready for a `set` on the camera or the ends of two blocks. Read-only | the agent composes a move from two answers; Klein does the trigonometry |
| | `target` is a device on the scene's stage; without it, every device is framed together. A scene without a stage, or a target that is not one of its devices, is `bad-value` | |
| `klein_render_image` of a scene with a stage | painted in a browser: a visible tab of the document, else the daemon's headless Chrome (architecture §9). PNG only: `format: "svg"` is `bad-value`. No browser installed: `bad-value` whose message says to install Chrome or set `KLEIN_CHROME` | three.js needs WebGL; Node has none |
| | the same `t` gives the same bytes from the same painter (asserted) | |
| Stage kinds | `stage` (`environment`, `floor`, `shadow`, `bloom`) in a scene, its floor never above the lowest device (one higher is drawn just under it); `camera` (`position`, `lookAt`, `fov`, `focus`, `aperture`) and `device` (`model`, `asset?`, `screen`, `position`, `rotation`, `finish`) in a stage. A device's `screen` names a frame on a page; anything else is `bad-value` at `props.screen`. One stage and its first camera are used | |
| Blocks on a camera | `position` and `lookAt` are lists of three numbers; a block mixes them component by component, so pose to pose works as for any number | |

New text drawn by the person takes a fill that reads on what it is drawn on: `#F5F5F7` on the dark pasteboard
or a dark frame, `#111114` on a light one. The document default for `fills` stays empty (an agent's text
without fills is still black, as before); only the editor's Text tool chooses.

## 15. As built in M8

Two tools join: `klein_export_video` and `klein_job` (18 tools, 14,441 bytes / 3 = 4,814 tokens). To fit, the
server's `tools/list` drops the `$schema` and `execution` fields the SDK adds to every definition; nothing reads
them.

| | As built | Why |
|---|---|---|
| `klein_export_video` | in `{doc, scene, save_as, scale?, codec?}`; `save_as` a plain `.mp4` name inside the export directory; `scale` 0.1 to 4 of the scene's size (sides rounded up to even); `codec` `h264` (default), `hevc` or `av1`. Out `{job, state, frames, width, height, path}` at once | no presets: the scene already says its size and fps |
| | `frames = ceil(duration × fps)`, frame `i` at `t = i / fps`. Over the caps (side 4096, area 3840 × 2160, 120 fps, 120 s) is `too-large` before any work; no sidecar or no browser is `bad-value` with the fix in the message | |
| `klein_job` | in `{id, cancel?}`; out `{id, state, frame, frames, path, encoder?, error?, seconds?}`. An unknown id, or a job of another workspace, is `unknown-node` | no long-poll: an agent polls; the CLI every 200 ms |
| | cancel answers `cancelled` at once; the sidecar is killed and the temp file removed before the next job starts | |
| Person's exports | the dialog asks the daemon over the tab's socket (`{type: "tool"}`, only these two tools), as the person the tab's session signs in, for the tab's own document | the same tool, so the same caps and paths |

## 16. As built in M9

One tool joins: `klein_export_code` (19 tools, 14,943 bytes / 3 = 4,981 tokens of the 5,000). To fit,
`klein_apply` no longer lists the lint codes by name; the kinds list in `klein_get_schema` gains `instance` and
`variable`, and its notes, for frames, instances and variables, say how components, NodeAddr overrides, bindings
and code export work.

| | As built | Why |
|---|---|---|
| `klein_export_code` | in `{doc, node, save_as}`; `node` a frame or an instance; `save_as` a plain folder name. Out `{path, files}` | one call, one folder an app can copy |
| | writes `klein-out/<save_as>/`: `<Screen>.tsx`, `components/<Name>.tsx`, `index.ts`, `theme.css` (a `[data-mode]` block per mode), `tokens.json` (DTCG). Built whole in a hidden folder beside it and renamed into place, replacing an earlier export. A name with a path, a leading dot, or a link at `klein-out` or the name is refused, as for `exportPath` | never half an export; nothing outside the root |
| Overrides | `klein_apply` `set` with `id` `"<instance>/<node>"` (deeper: `"<instance>/<nested instance>/<node>"`; a `$ref` of the same call works after the slash) writes `o:` overrides on the outermost instance; `null` takes one away, also of a layer since deleted; `component` is refused there. A variant's address goes on the same way: `"<component>@<axis>=<value>/<nested instance>"` takes `variant`, and `".../<nested instance>/<node>"` reaches inside it | agents read NodeAddrs from `addr` and write them back |
| Lint | `orphan`: an override or binding that no longer resolves, or an instance whose component is gone | the file stays valid; the agent is told |


## 17. As built in M10 (fix first)

No tool or input was added: the tool list is at 4,981 of its 5,000 tokens until M11 restructures it. The plan is
[plans/m10-fix-first.md](plans/m10-fix-first.md).

| | As built | Why |
|---|---|---|
| `busy` | `klein_export_video` of a document that already has a job running is refused with `busy`, naming the job; the hint says to wait for it with `klein_job` or cancel it there | two exports of one document raced for the same encoder and file (eval bug 4) |
| Bindings | an instance's `bind` merges per path with its component's; `null` for one path drops that binding; an empty map `{}` still drops them all. A bind to an id that is not a variable is `unknown-variable` at apply time | a second binding no longer wipes the first (eval bug 3) |
| Scenes | a scene longer than 120 s (the export limit) gets the lint issue `export-limit` at apply; overflow and overlap in a scene are judged among layers shown at the same moment | one limit for lint and export; eval friction 12 |
| Stage stills | `klein_render_filmstrip` of a scene with a stage paints every frame through the stage painter, and is `bad-value` without a browser; `klein_apply`'s `render` of one does too (a dry run says it cannot, in `render_error`); `klein_render_image` of a stage, camera or device renders its scene | the 2D path drew the bare background (eval bugs 1 and 2) |
| Code export | `klein_export_code` returns `warnings` (at most 50) for frames without auto layout, components with more than 64 variants, text that differs by breakpoint and a variant that changes a layer inside a nested instance (a nested instance's place, size, visibility and variant, set by a variant, are drawn by variant); every instance is a call of its component (M12: overrides in nested instances pass through as props); text keeps runs of spaces; line heights are Skia's, in px | the code matches the render (eval bug 6) |
| Restarts | revisions, per-actor undo and the 500-entry history survive a daemon restart, from `<journalDir>/history/`; a file changed outside Klein starts a new epoch at the next revision | revisions restarted at 0 after a crash (eval bug 7) |
| `save_as` | up to four `/`-separated segments of `[A-Za-z0-9@][A-Za-z0-9@._-]*`, at most 200 characters; folders are made inside `klein-out/`; a symlink on the way is refused | `shots/home@2x.png` |
| Values | a number beyond ±10,000,000 or not finite, and a control character other than newline and tab in a string or a name, is `bad-value` | |
| Input errors | the SDK's own schema errors come back as `problems` (`bad-value`, the path, a hint), like Klein's | one shape of error for agents |
| `klein_job` | adds `bytes` (the file's size) and `duration` (seconds of video) once done | |
| `klein_get_nodes` | with `props`, an instance's `o:` overrides of the named props are kept | |
| Deferred | `fit` on `max_px` (M11, the token budget) | |

## 18. As built in M11

The server moves to the v2 SDK and the tool list is restructured to make room
([plans/m11-agent-surface.md](plans/m11-agent-surface.md)): 19 tools at 14,943 bytes / 3 = 4,981 tokens become
16 at 14,508 bytes = 4,836 tokens, with three output schemas published and `resolved`, `compare_to`, `wait_seconds` and `topic` added.

| | As built | Why |
|---|---|---|
| SDK | `@modelcontextprotocol/server` 2.6.0 (`/client` for tests and e2e). `klein mcp` serves through `serveStdio`, so a 2026-07-28 client (`server/discover`, the per-request `_meta` envelope) and a 2025-era `initialize` are answered by one server factory. Contract tests run against both | 2026-07-28 is current; older clients still connect |
| `tools/list`, `tools/call` | Klein's own handlers, registered with the SDK's public `setRequestHandler`: the table's definitions in the table's order (asserted stable), no `$schema`, `execution` or a record's `propertyNames`; schema refusals answer as `problems` (`bad-value`, the path, a hint); an unknown tool name too | no private SDK internals; deterministic order for prompt caching |
| Roots | not asked for: the workspace is `klein mcp --root <dir>`, else the folder `klein mcp` runs in. The actor's name comes from the request envelope on 2026-07-28 and from `initialize` before | Roots are deprecated in 2026-07-28 |
| Folds | `klein_render_filmstrip` → `klein_render_image` `frames: n | number[]` (and `columns`); `klein_suggest_camera` → `klein_render_image` `suggest_camera: true | fill`, which returns `cameras` for all five views with the still (a device as target frames only it); `klein_export_video` + `klein_export_code` → `klein_export` `format: "mp4" | "png-seq" | "react"` (`target` in place of `scene` and `node`) | 19 → 16 tools |
| Stills are exports | `klein_render_image` no longer takes `save_as` or `format: "svg"`: a still written to `klein-out/` is `klein_export` `format: "png" | "svg"`, not held to 1,024 px. `klein_render_image` is now read-only, as the filmstrip and the camera were | read-only folds only into read-only: looking needs no write permission from the client |
| `png-seq` | a job like `mp4` that writes `frame-00000.png` … into the folder `save_as`, built hidden and renamed into place; needs no sidecar | frames for a compositor |
| `fit` | `max_px` takes `fit: "long-edge"` (default) or `"width"`, on `klein_render_image` and `klein_apply`'s `render` | a 390 px page at 390 px wide (M10 deferred) |
| `outputSchema` | published for `klein_apply`, `klein_export` and `klein_job`; the others' stay unpublished (the contract tests still hold every answer to its schema) | the answers a client acts on by field |
| Budget | annotations of read-only tools leave out `destructiveHint` and `idempotentHint` (meaningless when `readOnlyHint` is true, per the spec); what `doc`, `limit` and `cursor` mean is said once in the server instructions instead of in fourteen schemas; output schemas drop `additionalProperties: false` | room for M11's later arguments |
| Bind values | a variable id, a `$ref` made earlier in the call, or `name:<variable name>`; a name no variable has, or one two variables share, is `unknown-variable` | run 4 needed two calls and 36 hand-tracked ids |
| `klein_render_image compare_to` | a rev this session remembers (the last 500) or a `.klein` path in the workspace. One PNG: before, after and a heat map side by side, fitting `max_px` together; `changed` lists one box per group of changed pixels (changes within about 8 px join), outward to whole units. A page is compared in its own coordinates. 2D only: a stage, a filmstrip or cameras with it is `bad-value`. `klein diff a.klein b.klein [-o diff.png] [--node id]` is the same on the command line, exiting 1 when anything changed. In the editor, a lane chip's menu shows its transaction's comparison, small, drawn in the tab once the menu opens | agents verified a change by rendering twice and comparing by eye |
| `klein_get_nodes resolved` | the resolved document: instances expanded (ids inside them are `<instance>/<node>` addresses, and an instance reads as a `frame`), overrides and bindings applied, and `x`, `y`, `w`, `h` the laid-out box. Scenes are read at rest, not at a time | agents verified tokens by change, render, revert |
| Tool modes | `klein mcp --tools all | design | motion | review` (default `all`). `review` offers the reads, `klein_render_image`, `klein_get_history` and `klein_revert` only (10 tools, 2,400 tokens); `design` leaves out `klein_job` (15, 4,549); `motion` leaves out `klein_import_asset` (15, 4,665). A tool outside the mode is refused as `bad-value` if called; an unknown mode is a usage error (exit 2) | a reviewer agent cannot edit; a smaller list where a session needs less |
| Jobs | `klein_job wait_seconds` (≤ 25, inside common client tool timeouts) answers when the job ends or the wait runs out; while it waits, a call with a progress token gets one progress notification per new frame count (polled each 500 ms). `klein_export` returns a task to a client whose request declares the Tasks extension: the front end follows the daemon's job with `klein_job` long-polls and completes, fails or cancels the task; without the extension the answer is the job id as before. A `png-seq` job's `bytes` is left out (a folder) | jobs without busy polling; the 2026-07-28 way where the client has it |
| Resources and prompts | §7: seven guides, the document and tool schemas, an outline template; four prompts. The guides moved the notes `klein_get_schema` returned into one place, and `klein_get_schema` takes `topic` (and `kinds` became optional). The outline template has no list callback, so listing resources does not start the daemon. Subscriptions are pushed for this session's own changes only: the front end does not hear the daemon's other edits | reference read once, not in every description |
| Skills | `klein-design`, `klein-motion` and `klein-review` (Agent Skills, `packages/mcp/skills/`, shipped in the npm package): the loop and the recipes the eval's agents rediscovered (bind paths, `path` icons, the laptop crop, camera moves from `suggest_camera`, export and `wait_seconds`, checking with `resolved` and `compare_to`), pointing at `klein://docs/*` for the reference. `klein skill install [--dir] [--force]` copies them into `~/.claude/skills/`. `klein mcp` serves them through the SDK's Skills extension (SEP-2640: `skills/list`, `skills/get`, verified reads); the three `skill://<name>/SKILL.md` are also in `resources/list` for clients without it. Nothing is added to `tools/list`. A unit test checks every `klein_*` tool, every argument of a `klein_x { … }` call and every `klein://docs/` topic a skill names against the tool table | the recipes agents spent calls finding, without spending tool-list tokens |
| Not built in M11 | `klein_export` formats `webm`, `gif` and `html`. All three were added later (§5.5) | sidecar and codegen work |

## 19. As built in M13

Vectors and interchange ([plans/m13-vector-interchange.md](plans/m13-vector-interchange.md)). No tool is added:
new ops go through `klein_apply` and new formats through `klein_export` and `klein_import_asset`.
`tools/list` is 14,913 bytes / 3 = 4,971 tokens in `all` mode (design 4,684, motion 4,797, review 2,388).

| | As built | Why |
|---|---|---|
| Lowered ops | `icon`, `markup`, `boolean`, `outline`, `flatten` are turned into core ops by the daemon before the batch is applied, under the op's own `op_index`; the call stays one atomic, undoable transaction and the file never holds them. Their `$_` refs are internal and not returned. `klein_apply` answers `warnings` (at most 50) for what an import dropped | one tool surface; no format change per op |
| `icon` | `{op:"icon", ref?, name, at, props?}`: one stroked path from the Lucide set (ISC, notice in `packages/host/src/icons/LICENSE`); `klein_get_schema` topic `icons:<word>` (or `klein://icons?q=<word>`) searches names and tags (query ≤ 64 characters, ≤ 8 words). An old name Lucide renamed resolves through Lucide's own aliases (325 in 1.94: `circle-alert` draws `circle-exclamation-point`) and the layer takes the new name | brief 1 drew icons from ellipses; in the M18 benchmark `waves`, `person-standing` and `circle-alert` were refused, and the search the answer named was a resource its client cannot read |
| `markup` | `{op:"markup", ref?, at, jsx | html | svg}`. `jsx`: restricted JSX + Tailwind (`className`, literal `style={{…}}`, text, `{"literals"}`, entities); `html`: HTML + inline CSS. Code is never run. Auto-layout frames, texts with runs, fills, gradients, radius, strokes, shadows, opacity, rotation, blend, clip; a class naming a document variable binds it. Unknown classes and properties, images, SVG, scripts and handlers go to `warnings`. Limits: 256 kB, 5,000 elements, 48 levels. `svg: "<hash>"` imports an SVG asset as paths | paste a component in; round trip of React export (82/82, 88/88, 88/88 boxes within 1 px) |
| SVG import | `klein_import_asset` takes `.svg`, checked by Klein's tokenizer (no DOCTYPE, no entities but XML's five, no fetch, no external `href`); `<use>`, gradients, clip paths, transforms, styles of the documented subset. Caps: 4 MiB, 10,000 elements, depth 64, `<use>` depth 16, one shared budget per import (visits, layers, characters, stops); what is past the budget is dropped with a warning; hostile files are refused or inert. 20 fixtures within 1 % / 2 % of Chrome | logos and icons from elsewhere |
| Fonts | `klein_import_asset` takes `.ttf`, `.otf`, `.woff2`; a `font` node (family, weight, italic, asset, licence from the `name` table or `licence`) makes the family usable in text. Caps: 16 MiB, 32 MiB after Brotli, 1,024 tables. Renderers load only the document's own fonts. Code exports copy the file only when the licence allows it, else they name the family | brand type |
| `boolean`, `outline`, `flatten` | `{op:"boolean", ids (2–50, one parent), operation: union | subtract | intersect | exclude}`, `{op:"outline", id}` (stroke to a filled path), `{op:"flatten", id}` (a shape or a group of shapes), through Skia PathOps. The result is a plain path named after the first shape; there are no live booleans | path editing without a second geometry model |
| Vector props | `mask: true` on rect, ellipse, path clips the later siblings and is not drawn; `blend` (16 modes) on any layer; `strokeJoin`; `fillRule` on paths; `italic` on text and runs. Format version 3 (migration from 2 adds nothing: every new prop has a default) | |
| `klein_export` | `target` and `scale` may be lists: an export set in one folder `save_as`, files `<name>[@Nx].<ext>`. `format: "html"`: `index.html` + `styles.css`, no build step, variables per `[data-mode]`, states as `:hover`/`:active`/`:focus-visible`, breakpoints as media queries. SVG styles each text run | M11 deferred `html` |
| CLI | `klein export code <file> --node <id> --format react|html -o <dir>`: the same files as the tool, into a new or empty folder | code without an agent |
| Figma plugin | `plugins/figma`: exports the selection as SVG that carries a JSON hint of its auto layout (inside the SVG, at most 256 KiB, checked against a strict schema; a bad hint is warned about and skipped). SVG import turns hinted groups into auto-layout frames. Built and unit-tested, not run inside Figma, not published | moving in from Figma |
| Not built | live booleans; `<style>` blocks, grid, margins in markup import | see the plan's Deviations |

## 20. As built in M16

Customization and templates ([plans/m16-customization.md](plans/m16-customization.md)). No tool is added:
`from` and `template` are arguments of `klein_create_document`.

| | As built | Why |
|---|---|---|
| `klein_create_document from` | A brand kit is an ordinary `.klein` file in the workspace, named as `doc` is. The new document has its own empty `Page 1`, then copies of the kit's collections and variables (modes and values), styles (text and effect), fonts, every component (whole, with the pages, scenes and frames around it but none of their other layers) and every frame named `logos` (any case) placed directly on a page, whole. The kit's root props come too: its `brand` rules. Every copied node has a new id, and every reference names the copy: bindings, aliases, `textStyle`, `effectStyle`, `component`, override paths at every step, swap values, a component's property nodes and variants, slots. A prototype link to a screen left in the kit is dropped. Fonts and images keep their hashes and their files are copied into the new document's assets. Nothing links back: editing the kit later changes nothing in the copy | an agent starts from the brand's colours, type and parts |
| Refusals | before the new file is made, so a refusal leaves no file: a missing kit `not-found`, not `.klein` `bad-path`, not JSON or not a valid document `bad-file` (as `compare_to`), an asset the kit names but has no file for `missing-asset`, outside the roots `outside-root`. A branch (`kit.klein#idea`) is `bad-path`: a kit is what its file says, so merge the branch first | |
| Brand rules | `brand` on the document root, written with `set` on it and copied by `from`: `{ palette?: colour[] (1 to 64), tolerance?: number (CIEDE2000, 0 to 20, default 2), sizes?: number[] (1 to 32), weights?: number[] (100 to 900, 1 to 9), grid?: number (to 256 px), contrast?: "AA" \| "AAA" }`, every field optional and checked as any prop is. The rules are in the `ops` topic, not in `tools/list` | a kit's brand becomes lint |
| Brand lint | Only with rules, in each apply's scoped lint (the screens it touched) and in `klein_check`, one issue per node per code, a layer inside an instance by its NodeAddr. `brand-colour`: a solid fill or stroke, a gradient stop or a text run's colour, as drawn (so a binding to a palette variable passes), further than `tolerance` from every palette colour; alpha is not compared, and shadows are not checked. `brand-type`: a text's size or weight, or a run's, not listed. `brand-grid`: `x`, `y`, `w` or `h` set to a number off the grid; `x` and `y` are not checked where an auto layout places the node (it is not `absolute`) or for a screen's place on the canvas, and `hug` and `fill` are not numbers. `brand-contrast`: text below the level on the colours under it (AA 4.5:1, large 3:1; AAA 7:1, large 4.5:1), beside the WCAG `contrast` code; on apply, like `contrast`, only on screens of up to 5,000 layers (any size under `brand: "deny"`). A scene is also read at its blocks: each block's `from` and `to` for colour and type, and contrast at the moments its own ends are drawn (a `visible` or `opacity` block's too, so a text hidden at the start is read when it is shown) | CIEDE2000 rather than ΔE76: ΔE76 counts a just-visible step in a saturated colour several times larger than one in a grey, and brand palettes are saturated, so one tolerance cannot fit both |
| Added issues | An apply compares the brand issues of the screens it touched before and after it (by node and code) before it commits. What it adds is counted on its history entry (`brand`), and the lane marks its chip "N off brand". A persona with `approvals.brand: "deny"` is refused: one `not-allowed` problem per added issue (up to 20, each with the issue's hint), nothing applied, a dry run too. Under deny the rules are the person's: an apply, merge or `klein_revert` that changes the root's `brand` (removing it too) is `not-allowed`; a change outside every screen and scene (a variable, a style, a font, a page, the root) or in a component has every screen and scene checked, not only its own; contrast is checked on screens of any size; and `klein_revert`'s undo and restore are vetted as an apply is (a refused undo stays to be undone; with `steps`, the steps before it stand). In a scene, colour and type are read from each block's own `from` and `to` (in every lint, not only under deny), and contrast where a block's own end is drawn. For every persona, rules or fonts that changed while the person was asked make the apply `approval-stale`. An issue already there does not count, so fixing one of two issues on a node goes ahead. No built-in persona denies by default (`reviewer` and `exporter` deny, but draw nothing): rules may be stricter than what a document holds, and an agent fixing it a step at a time would be stopped. A merge is refused the same way but not marked | the person sees which agent work broke the brand |
| `klein_create_document template` | One of seven names: `mobile-app`, `landing`, `launch-video`, `social-square`, `social-story`, `design-system`, `launch-kit`. The template is a `.klein` file shipped with Klein (`packages/host/templates/`, copied beside `dist/` as the fonts are, in the package's `files`); the new document is a copy of all of it, every page, scene and component, under new ids with every reference remapped, as `from` copies a kit (the same `fromKit`, whole). `name` names the copy; `page` in the answer is its first page. Templates hold no asset files: logos are paths and the text is in the bundled fonts. `from` with `template` is `bad-value`, before any file is made | an agent starts from a finished, checked file rather than an empty page |
| What they are | One fictional product, Tessel (a household meal planner), built on M12 to M15: a `Colour` collection with light and dark modes, eleven text styles and an effect style, radius variables, components with variants and properties (Button with style and size, Tag, Avatar, Meal row, Tab), auto layout throughout, a responsive set (`landing`: width 1440 and 390), a dark copy of a screen by `mode`, scenes with a stage, a phone, camera and device blocks, two staggers (the title by lines, and the days on the phone's screen) and a calmer scene for `reducedMotion`. `design-system` and `launch-kit` carry `brand` rules (the palette of both modes, the styles' sizes and weights, a 2 px grid, AA). Each passes `klein_check` with no issue, advisories included, on every page and scene. `scripts/make-templates.ts` builds them through the tools and numbers the ids in tree order, so a run gives the same bytes; a test holds the committed files to a fresh build | the showcase, and a fixture for every feature it uses |
| Music slot | An `audio` without `asset` is an empty slot: it plays nothing, and video export skips it (so png-seq and gif, which refuse a scene with sound, take it). `launch-video` and `launch-kit` name theirs `Music slot` (start 0, fade in 0.5 s, out 2 s, -6 dB): `klein_import_asset` a track, then `set` its `asset` on the slot. The calmer scene has none | the slot is a real node in the timeline, where the person sees it, rather than a convention in a name |
| Budget | `from` costs 8 tokens and its sentence in the description 17; shortening the "document data" sentence in nine descriptions paid for it. Brand rules add "brand rules" to `klein_check`'s description, paid by two shorter field descriptions. `template` (an enum of seven) costs 45, paid by a shorter `suggest_camera` field, `klein_apply`'s lint sentence and markup example, and one sentence for `klein_create_document`. `tools/list` is 4,953 tokens plain in `all` mode (full and designer personas), 4,987 with the preview's `_meta` | |

## 21. As built in M17

The one-file story ([plans/m17-launch.md](plans/m17-launch.md) Task 2, [plans/v1-product.md](plans/v1-product.md)
§13.5). No tool and no argument is added: `tools/list` stays at 4,987 tokens with the preview's `_meta`.

| | As built | Why |
|---|---|---|
| The `code` manifest | `code` on the document root: `[{ frame: Id, target: "react" \| "html", options: { motion?: "css" \| "waapi" \| "framer-motion" } }]`, one entry per frame, at most 64, checked by the schema as any prop is. `frame` names a frame, an instance or a scene; `fromKit` (`from`, `template`) remaps it as it remaps every reference. The manifest is in the `ops` topic, not in `tools/list` | which frames ship as code is part of the document, so a pack, a teammate or CI exports the same set |
| Written by `klein_export` | `react` or `html` adds the target's entry, or updates it in place, after the files are written: one transaction of the caller's, labelled `Export <name> as <format>`, in history and undone by `klein_revert` as any change is. The same export again changes nothing and adds no history entry. A full manifest (64 entries) leaves the export done and says so in `warnings`. A persona that may not change documents (no `klein_apply`, as `exporter`, or only some kinds, as `reviewer`) exports and leaves the manifest as it is, with a warning | an export is a decision about the document, so the person sees it in the lane and can take it back |
| A plain `set` | may write `code` on the root, as `brand` is written: the schema holds it to the same shape and caps. A frame id that names nothing is not refused (deleting a frame does not edit the manifest); `klein pack` skips that entry with a warning | one way to edit root props; a manifest with a deleted frame still opens |
| `klein pack <file> -o <dir> [--force]` | Writes a folder that needs no server: `index.html` (the viewer below, the document and its assets inside it), the document and its `<name>.klein.assets/` files (so the pack opens in Klein too), `video/<scene>.mp4` per scene, `code/<frame>/` per manifest entry (the same files `klein_export` writes for that entry; codegen's warnings are printed), and `pack.json`: `{ format: "klein-pack", version: 1, document, sha256: { <path>: <hex> } }`, every file but itself, sorted. Names come from layer names (lower case, `-`), made unique with the id. Every path is checked to stay inside `-o`. The folder is written beside `-o` and renamed into place whole. A folder that is not empty is refused unless `--force`, and never one that holds the document | a pack is what the person shares; nothing in it needs Klein running |
| The MP4s | filmed by the daemon (started if needed) as `klein_export mp4` would, into a folder of `klein-out/` of their own that is removed after, then moved into the pack. With no encoder on the machine (`klein doctor` says what is missing), the pack is written without MP4s and a warning says so, exit 0: the viewer and the code are worth having alone, and the viewer plays every scene | a missing sidecar should not cost the person the rest of the pack |
| The viewer | `apps/editor` built a second time (`vite build --mode viewer`) from `viewer.html`: one page with the script, the styles, CanvasKit's WASM and the fonts inline (Chrome lets a `file://` page load no module, worker or fetch from its folder). It parses the embedded document and shows each page's screens and each scene by name; a choice opens the editor's own Present mode, where links work and a scene plays in a loop. No daemon, no WebSocket and nothing that edits: there is no document client at all. Images and fonts are read from the page through the same `createAssets` and `createDocFonts` the editor uses, given a reader of the embedded files; device models are not asked for from `file://`, so devices are procedural | reuse the editor's renderer and Present rather than a second player |
| Measured | The `launch-kit` template: 16 files, 16.0 MB (13.9 MB of it the viewer page), packed in 32.7 s with NVENC; two packs give the same hash for every file, the MP4s too (`e2e/pack.spec.ts`) | |

## 22. As built: Figma interchange

([plans/figma-interchange.md](plans/figma-interchange.md)). No tool and no argument is added: `tools/list` stays
at 14,857 bytes / 3 = 4,953 tokens.

| | As built | Why |
|---|---|---|
| The agent's route | `klein import figma <link\|key\|export.json> [-o out.klein] [--node <id>]...` writes a new `.klein` file (never over one), its images in `<name>.klein.assets/`; warnings on stderr, one line per kind with a count; a summary on stdout. The agent then opens the file as any other. `klein export figma <file> [--node <id>] -o out.json` writes the JSON the plugin builds | an import makes a document, not an edit to one; a tool argument would put the token in the daemon's environment and grow `tools/list` |
| The token | from `FIGMA_TOKEN` only; sent only in `X-Figma-Token` to `https://api.figma.com`; replaced with `[token]` in any error text from Figma; never in a URL, a log, a file or a transcript. Missing: exit 2 with where to make one (scope `file_content:read`) | |
| What is fetched | the file (`geometry=paths`), its local variables (a 403 is a warning: Enterprise plans only), and the images endpoint for the image refs the layers use, then those URLs, https only, without the token. No URL from the file itself is fetched | |
| Caps | 60 s per request; 429 and 5xx retried 3 times, waiting `Retry-After` up to 60 s; redirects refused; file JSON 192 MiB, other JSON 16 MiB, an image 32 MiB, 512 MiB and 500 images in all; depth 62, 200,000 layers read, 50,000 nodes written | |

## 23. As built in M18 (fluency)

([plans/m18-fluency.md](plans/m18-fluency.md)). No tool is added. `tools/list` is 14,867 bytes / 3 = 4,956
tokens plain and 4,991 with the preview's metadata, under 5,000 in every mode and persona.

| | As built | Why |
|---|---|---|
| The first call | `klein mcp` and `klein serve` start the daemon when they start, not inside the first tool call, and the daemon loads CanvasKit and the fonts as soon as it is up. The first call a client makes 500 ms after connecting answers in 62 ms (259 before) | a model takes longer to write its first call than the daemon takes to start |
| `klein_get_schema` | each property's type is one line of TypeScript-like shorthand (`"number 0..1"`, `'number >=0 \| "hug" \| "fill"'`, `"colour"`, `"id"`); a long definition used in several places is named once in `defs`. The general notes come once per connection; later answers say they still hold. `component`, `icon`, `vector` and `document` answer with where each lives. `klein://schema/document.json` keeps JSON Schema | the commonest first schema call goes from 6,109 to 4,656 tokens, the next from 6,109 to 3,984 |
| `klein_apply` answers | `issues_repeated`: issues this connection was given before for the same node, code and message are counted, not listed (`klein_check` lists all). `warnings` say how many untouched nodes now follow a changed variable or component, as drawn (through the variables that alias it, and into instances, named by the instance), and that `klein_get_nodes` `resolved: true` reads them | agents re-read every answer on every later turn |
| `klein_get_history` | 20 entries by default (50 before): 763 tokens, from 1,873 | no transcript read past the newest few |
| Refusals | a hint names the next step: a `$` text is text unless the batch made that `$ref`; an unknown argument lists the tool's arguments; a problem repeated across ops is one entry with "(and in N more ops)"; `script`, `branch` and `merge` say they go alone; a stagger with nothing to end at says to give `to` | each of these cost the M17 benchmark's agents one to four turns |
| `klein_export` | `wait_seconds` (≤ 45): the answer waits for the job and carries its `state` and, once done, `bytes` and `duration`. `t` may be a list for png and svg (≤ 24): one still per time, `<name>-<t>s.png`, in the folder `save_as` | a short export is one call; six stills are one call |
| `klein_job` | `wait_seconds` ≤ 45 (25 before). The daemon pushes a job's progress to its front ends (an `{ event }` line, at most 4 a second, only to connections of the job's workspace root), so a wait is one daemon call and progress notifications need no poll | a 100 s export is 2 `klein_job` calls after the export's own wait, 4 before |
| Cancel and drop | `notifications/cancelled`, a closed pipe or a dropped HTTP response ends that call's wait on the daemon at once (`{ cancel: <id> }` on the loopback link; a connection cancels only its own calls). The job runs on unless the call was `cancel: true`; a committed change stays | nothing waits 45 s for a reader that has gone |
| A daemon restart | a front end keeps one session id (128 random bits) and gives it in the handshake. The daemon keeps a digest of it with the client's name and persona, and that is the actor: after a crash, an upgrade or an idle exit the next call reconnects as the same actor, so its history is `mine` and `klein_revert` `steps` undoes it. A read in flight is asked again of the new daemon; a write in flight answers `daemon-restarted` with what to read first. Leases and job ids do not survive | before, a restart made the client a new actor that could not undo its own work |
| Theme ops | `{"op":"mode","name":"dark","values":{"<variable id or name>":<value>},"collection"?}` gives up to 200 variables their value in a mode; `{"op":"bind","within":"<id>","collection"?}` binds each plain fill, stroke and shadow colour in a subtree to the one variable that holds it; `{"op":"bind","within":"<id>","from":"<variable>","to":"<variable>","kind"?}` moves every binding to `from` in the subtree (a layer's own, an instance's overrides, a component's variants) to `to`, on layers of `kind` only when given. Both are lowered ops, described in the `variables` topic | a dark copy of a bound page is 3 ops (N + 2 before, N the colour variables). On the M18 benchmark's page six variables play two roles (white is the cards' fill and the buttons' text); the agents split them with a set per binding, 40 to 58 theme ops, and now with one create and one bind each |
| Not built | a render or lint cache; the MCP Events extension (webhooks would be new network access); `where.bound`; an `affected` field (it is a line in `warnings`); progress notifications during `klein_export`'s own wait | measured as not worth it, or over the `tools/list` budget; the plan's Deviations give the numbers |


## 24. As built in M19

### 24.1 Lint that judges what is seen

The M18 benchmark's agents spent turns on issues that were not mistakes. Each rule below now decides on what a
person would see. Measured on every state of the 21 runs' documents (206, rebuilt from each run's history log,
each hashing as logged), old lint against new: of the distinct issues the agents were told, these are no longer
given. No new issue appears anywhere. `tools/list` is unchanged.

| | As built | Why |
|---|---|---|
| What is seen | a layer is judged by the part of its bounds its clips leave, and not at all where they cut it all away. On a page, what an auto layout places is judged whole, as if no clip cut it: a clip that hides it there is a mistake or a scroll. This holds for overflow, overlap and the accessibility checks | 4 of 8 contrast issues told: a highlight's text read against the background before the highlight opened |
| Overflow | a layer placed by hand (`absolute`, or in a frame without auto layout) counts by what is drawn of it, so a decoration a clipping frame cuts is not an issue. What an auto layout places counts by its whole bounds, clipped or not: content that does not fit is cut off | 61 of 127 told: orbits and backdrop waves under a clipping header, a page inside a laptop's clipping viewport |
| Scenes | a layer is judged where it rests. At a moment a block on it or on a node above it is between its `t0` and `t1`, it is on its way and not judged | letters and features caught mid-entrance, a nib on its drop, a closing card about to open |
| Overlap | two texts do not overlap where a layer painted after the earlier one hides the part where they meet: an unturned rect or ellipse (a frame counts) in an opaque solid fill, at full opacity, with no blur or blend, whose shape and clips hold that part | 28 of 30 told: closing texts over features a wipe covered, a highlight's text over the word it swipes |
| Targets | a target is a node with a prototype `link`; a component (and its instances) whose `state` axis has `hover`, `pressed`, `focus`, `disabled`, `checked`, `unchecked`, `on`, `off` or `selected`; or what the code export makes a `<button>` (its name or its component's has the word button) that holds a label or an icon. A name alone is not a target. A checkbox whose states are words of its own (`todo`, `done`) is not one either | 2 of 3 errors told (empty sections named "Content Button" and "Content Text input", 0 px high) and 36 of 109 advisories (chart and day bars with states of their own; also checks with states todo and done) |
| Reduced motion | advised only for a scene in the code manifest: only code can follow a reader's setting, a video plays as it was made. No export reads `reducedMotion` yet | 8 of 8 told, all on scenes made for video |
| Spacer | an empty frame with an auto layout of its own is a cell or a container to fill, not a spacer | 23 of 35 told: a rota's empty days, a grid about to be filled. Of the 12 left, 10 are frames named Spacer and 2 were deleted later |
| `intended` | a list of lint codes on any drawn node (frame, instance, rect, ellipse, line, path, image, video, text): `overflow`, `overlap`, `clipped-text`, `spacer`, `contrast`, `target-size` and `small-text`, each once. A listed code is not reported on that node. On a component's layer it holds for every instance; `o:<path>:intended` sets it on one. Flashing, missing fonts and assets, orphans and brand codes cannot be listed: they are never a design. The overflow and overlap hints name it. An optional prop, without a format version change, as `link` (M14) and `code` (M17) were added; a Klein older than M19 refuses a file that uses it | a bleed or an overlap that is the design is said once, on its node, and the rule stays for every other node |
| `klein_check` repeats | the first check of a document on a connection lists everything. A later one lists every error and the advisories this connection was not given before by a check or an apply (same node, code and message); the rest are counted in `summary.repeated` and per code, and `more` says so | in M18, 36 of 57 checks came after a first. Replayed on the transcripts, 60 of their 93 advisory entries had been given before: about 15,900 of the 74,646 bytes all checks answered. Errors given again (70) are still listed |
| Budget | `klein_check`'s output schema is in `klein://schema/tools.json`, not `tools/list`. `klein_get_schema` for frame and text grows from 2,178 to 2,229 tokens | |

### 24.2 Looking

No tool is added. With all of M19 merged, `tools/list` is 14,851 bytes / 3 = 4,951 tokens plain and 4,985 with the
preview's metadata.

| | As built | Why |
|---|---|---|
| How large a look is | every picture for the model (a still, a filmstrip, a comparison) is drawn as large as Claude 4.7 and later keep and no larger: a long edge of 2,576 px and 4,784 squares of 28 px. `max_px` (at most 2,576) bounds it further; `fit` is gone. A tall 1,440 px page comes as 1,158 x 2,576 (3,864 squares), not 460 x 1,024 (629). A comparison no longer passes its `max_px` by 1 to 3 px | in M18, pictures up to 2,521 px reached the model unresized; at 1,024 px body text blurred, so agents asked again at 2,048 |
| A list of targets | `klein_render_image` `target` may be a list of up to 8: a PNG each, in order, then one text: `{ rev, t?, stills: [{ target, width, height }] }`. Every target is drawn as a call for it alone draws it; an unknown id refuses the whole call and names it (`target.1`). `frames`, `suggest_camera` and `compare_to` take one target | in M18 a review looked at a page and its sections in 4 calls; now it is 1 |
| No labels | the pictures carry no label text: Claude Code 2.1 keeps only `structuredContent`'s text, after the images (measured with 8 pictures of 1,440 x 2,400; all 8 arrived unresized and in order). `stills` names them in order | a label nobody receives costs bytes |
| Export names | the description and the `export` topic say what one png or svg call writes: lists of `target`, `scale` and `t` give a file each in the folder `save_as`, named after the layer (`hero.png`, `hero@2x.png`, `hero-1.5s.png`) | in M18, 29 png and svg exports shared a turn with an earlier one: one file a call, though a call takes lists |
| Edges | a still, a filmstrip frame and a comparison panel scale x and y apart to fill their whole pixels, so no strip of background under a pixel wide shows along one edge | three M18 runs saw "a thin line along the bottom edge" and moved or grew a layer to chase it |
| Transparency | a comparison draws 8 px squares of two mid greys behind its before and after pictures; dark and light layers both stand out from them | on the sheet's near-black, dark text on a transparent frame could not be seen |
| Not built | a sheet of frames decoded from a finished video and measured facts of the file (frames, codec, sound, peak). It needs a decode-at-times mode in `klein-encode` and about 18 tokens of `klein_job` and `klein_export` output schema | over the budget for this milestone; agents in 9 M18 runs wanted to check an exported video's frames or sound |

### 24.3 Calls, components, the theme and the stage

| | As built | Why |
|---|---|---|
| A script among other ops | a `script` op may stand anywhere in a call, one per call. Each call draws one seed, so a dry run and the apply make the same ids; the script sees what the ops before it made, and the ops after it may use its refs. Its answer keeps the refs its source spells out, and `changes` lists what the call made top levels first, with `parent` where no ref names a node and `from` on a copy | a dry run made other random ids than the apply, the one reason a script had to be alone. Replayed, brief 4 run 3's two big scripts answer in 4,453 and 5,222 characters, not 8,644 and 7,742 |
| A variant reaches inside | a variant's address goes on through a nested instance: on `<component>@size=sm/<instance>`, `variant` picks the variant that instance shows, and `.../<instance>/<node>` sets a node inside it. The code export draws the pick | M18 refused "a variant cannot set variant" though resolve already drew one, and the agents' detours made worse designs: a nested variant set on every placed copy, 8 tab instances for 4 tabs |
| Code export boxes | an absolutely placed element is not also `relative`; a column's fill items keep their basis; a nested instance's place, size and visibility, a variant's text and a boolean's visibility follow the variant | four faults explained every misplaced layer of the M17 and M18 brief 1 runs (133 layers in one); all 9 stored runs now measure 100 % |
| Icons | the 325 names Lucide renamed draw the icon they became; `klein_get_schema` topic `icons:<word>` searches names and tags | agents reached for Lucide's own older names, and the hint pointed at a resource the benchmark's client may not read |
| A question nobody answered | a cancelled question says nobody answered (`closed`) and still refuses. Removing a branch whose every change is the caller's own asks nobody | `claude -p` closes every question it is sent, 94 ms later, which Klein read as a no |
| Theme `bind` | `{"op":"bind","within","from","to","kind"?}` moves every binding to one variable in a subtree to another, on layers of `kind` only when given | on brief 5's page six variables play two roles; agents moved each binding with a `set`. On that page it is now 15 ops sent and 7 counted (a test, not a paid run) |
| The stage | `suggest_camera` fits the device as built, turned, in perspective and in the scene's shape, with three more views: `screen`, `device-left` and `device-right`. A page on a device takes the model's usual screen: a 1440 px page on a laptop shows 1440 x 900 | the old fit cut a laptop's lid (its box sat 5 to 7 cm low and was 6 to 7 cm shallow), and a page on a laptop showed 1440 x 1200 |
| Not built | a 2D layer behind the 3D stage; shared helpers between scripts | the first is a design change of about 2 to 3 days (depth of field, bloom and the floor's shadows assume an opaque stage); later scripts repeat 10 % of earlier ones' source |

## 25. As built in M20

M20 lets two people work on one document (docs/plans/m20-live-collaboration.md). For agents, a change made by
the person's guest is history as the person's own is, under the guest's name. The benchmark of M20 found two
answers that sent an agent the wrong way:

| | As built | Why |
|---|---|---|
| A browser with no WebGL | A 3D still, filmstrip or png export whose render browser cannot start WebGL, or loses its context while it paints, is refused `no-webgl`. A lost context used to give a black stage and no error. The hint says the document is fine, not to change the scene for it, that 2D stills still paint, and to try again in a minute, smaller if the picture was large (`max_px` in `klein_render_image`, `scale` under 1 in `klein_export`), or tell the person. A video job that fails so ends `failed`, and its `error` says that the browser could not paint 3D and that the document is fine. `suggest_camera` without `frames` still returns its poses, with `render_error` | in one run, every 3D picture and video failed with `bad-value`, "THREE.WebGLRenderer: Error creating WebGL context.", and a hint to read the schema: 9 of its 64 calls were refused so. Between them the agent changed the scene's size, time, lights, bloom and shadows to get a picture |
| A failed export | `klein_export` with `wait_seconds` carries the job's `error` when the job failed within the wait, as `klein_job` does | the agent needed one more call to learn why the export failed |

## 26. After M20: sound and moments

From a look at what other tools give agents (Raylight's `check_sync` and its comments pinned to a moment):

| | As built | Why |
|---|---|---|
| `klein_check` on a scene with sound | adds `sound: { sounds, off_beat, unread? }`. Each sound: `id`, `bpm` (60 to 200, or null when nothing repeats), and at most 64 `beats` and 64 `hits` in scene seconds, only where it plays. `off_beat`: each block whose `t0` is within a quarter beat of a beat and more than a frame off it, with `off = t0 - beat`. The file is read by `klein-encode --audio-envelope` (the RMS of its first difference every 10 ms) and kept by its hash; a sound not read is named in `unread`, with the reason when there is no encoder | an agent could import music and place it but not hear it: it timed blocks by guess |
| Comment `t` | a number of seconds, 0 to 3,600: the moment of the scene `on` is in that the comment is about. The editor's timeline shows each open comment with `t` on the scene or a layer in it as a pin at that time; pressing it moves the playhead there | a note about motion is about a moment, and the reader had to find it |
