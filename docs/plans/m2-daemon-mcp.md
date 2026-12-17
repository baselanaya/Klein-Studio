# M2 Daemon and MCP Server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** an agent designs a screen in a `.klein` file through MCP and checks its own work, with no editor, and two agent clients on one file cannot corrupt it.

**Architecture:** `klein mcp` is a thin stdio MCP server (official SDK). It finds or starts one detached `klein daemon` per user and forwards every tool call to it over a loopback socket that both sides authenticate with an HMAC, so the secret never travels. The daemon (in `@klein/host`) owns one `Session` per real path, checks every path against the connection's workspace roots, saves after each commit and never overwrites a file something else changed. The twelve tools are one table in `@klein/host` (schema, description, annotations, `run`); the front end registers the table and the daemon runs it, so the two cannot drift.

**Tech Stack:** as M1, plus `@modelcontextprotocol/sdk` 1.32.2 (in `packages/mcp`), `zod` 4.6.7 (now also in host) and `tsdown` 0.23.10 (dev, package build), all pinned exactly.

**Spec:** [../roadmap.md](../roadmap.md) M2; [../mcp.md](../mcp.md) (tools, conventions, safety); [../architecture.md](../architecture.md) §2 (daemon lifecycle), §3, §4.2, §7, §10, §11, §12, §14.

## Global Constraints

- Everything in the M0 and M1 plans' Global Constraints still holds.
- stdio transport only. In `klein mcp`, stdout carries protocol messages only; logs go to stderr.
- The daemon binds `127.0.0.1` on a random port. The discovery file is `<runtime dir>/daemon.json`, mode `0600`, created exclusively, holding `{ port, pid, version, secret }` (secret: 32 random bytes, hex). The runtime directory is `$KLEIN_RUNTIME_DIR`, else `$XDG_RUNTIME_DIR/klein-studio`, else `<tmpdir>/klein-studio-<uid>`; it is created `0700` and refused if it is not ours or is open to others.
- The daemon exits after `KLEIN_IDLE_MS` (default 600,000) with no connection.
- Every path a tool takes is resolved to a real path and must be inside a workspace root of the calling connection. No component below the root may start with a dot. A root that is `/`, the home directory or an ancestor of it is refused. Tools write only: `*.klein` documents (and their `.tmp` and `.conflict.klein` siblings), `<doc>.assets/`, and files in `<root>/klein-out/`.
- Limits: 500 ops and 256 kB per call; 50 ids per read; `limit` default 50, max 200; stills at most 2048 px on the long edge; a response over 20,000 tokens is replaced by an error that says how to narrow it. A document has at most 50,000 nodes and is at most 64 levels deep.
- Token counting, wherever this plan says "tokens": `ceil(UTF-8 bytes / 3)` of the JSON the client receives (the `tools` array of `tools/list`; the text content of a result). Claude's tokenizer is not available offline; JSON of this kind runs at 3 to 4 bytes per token, so this over-counts.
- Tests start their own daemons with `KLEIN_RUNTIME_DIR` in a temp directory and stop them in `afterEach`/`afterAll` by the pid in that directory's discovery file. No test touches the user's real runtime directory.
- Node names, text content and anything in a still are document data. No tool acts on them, and each tool description that returns them says so.
- Tool errors are results with `isError: true` and a text body `{"problems":[{"op_index","code","path","message","hint"}]}`.

## File Structure

```
packages/core/src/limits.ts          MAX_NODES, MAX_DEPTH, limitProblem(nodes)
packages/core/src/apply.ts           set.name → resolved `rename`; limits at the end of a batch
packages/core/src/session.ts         events carry resolved ops; log keeps inverses; restore(actor, rev); opts.rev
packages/render/src/fonts.ts         FONTS (families and weights), fontUrl(file)
packages/host/src/sandbox.ts         checkRoot, resolveInside, exportPath
packages/host/src/workspace.ts       one Session per real path; sync, save, conflict file, journal
packages/host/src/rpc.ts             line-delimited JSON over TCP with the mutual HMAC handshake (both ends)
packages/host/src/daemon.ts          runtime dir, discovery file, startDaemon, connectDaemon (find or spawn)
packages/host/src/tools.ts           TOOLS: the twelve tools, and callTool(ctx, name, args)
packages/mcp/src/server.ts           createServer(call): registers TOOLS on an McpServer
packages/mcp/src/cli.ts              + `klein mcp`, `klein daemon`
packages/mcp/test/*.test.ts          contract, concurrency, external change, budgets, evals, e2e
packages/mcp/tsdown.config.ts        bundle → dist/cli.mjs; fonts copied beside it
scripts/demo-m2.ts                   the scripted agent session that draws docs/demo/m2-settings.png
fixtures/evals/m2.xml                five read-only evaluation questions over fixtures/settings.klein
```

## Review Focus

1. **A second daemon.** Two `klein mcp` processes start in the same instant: exactly one daemon must end up owning the discovery file and both front ends must reach it (Task 6).
2. **The window between check and save.** The file changes after the pre-apply check and before the save: the save must not overwrite it; ours goes to `<name>.conflict.klein` (Task 5).
3. **A stale discovery file.** The pid is dead, or the port now belongs to another program: the front end must replace it without sending the secret (Task 6).
4. **Paths that look inside but are not.** `a/../../x`, an absolute path outside, a symlinked directory, a symlinked `.assets` or `klein-out` folder (Task 4, Task 8).
5. **Big answers.** A node with a megabyte of text read through `klein_get_nodes`: the answer is truncated and says so (Task 7).

---

### Task 1: Leftovers in core — limits, rename

**Files:** Create `packages/core/src/limits.ts`. Modify `apply.ts`, `codec.ts`, `session.ts`, `types.ts`, `index.ts`. Test `test/limits.test.ts`, `test/apply.test.ts`, `test/session.test.ts`.

**Interfaces — produces:**
- `MAX_NODES = 50_000`, `MAX_DEPTH = 64`, `limitProblem(nodes: ReadonlyMap<Id, Node>): string | undefined` (iterative; depth of the root is 1).
- `ProblemCode` gains `"limit"`.
- `Op` set becomes `{ op: "set"; id; name?: string; props?: Record<string, unknown> }` (at least one of the two; `name` at most 200 characters, also on `create`). `ResolvedOp` gains `{ op: "rename"; id; name }`; `Change` gains `{ id; change: "renamed"; before: string; after: string }`.

- [ ] Tests first: `parse` of a 65-deep chain of frames fails with one `limit` problem and of a 64-deep one passes; a file with 50,001 nodes fails before any node is validated; a batch whose creates, copy or move would pass either limit fails with `limit`, `opIndex: -1`, and leaves the document identical; `set` with `name` renames, with both renames and sets, with neither is `bad-value`; undo of a rename restores the name and is skipped (`"it has been renamed since"`) when another actor renamed it later; a document with a renamed node round-trips.
- [ ] See them fail, implement, `npm run check`, commit `feat(core): node and depth limits; rename through set`.

### Task 2: Import boundaries

**Files:** Modify `biome.json`. Test: none (the lint is the test); prove it by adding a forbidden import, seeing `biome check` fail, and removing it.

- [ ] `noRestrictedImports` with `patterns` per package source folder: core may not import `@klein/*`; render may not import `@klein/host`, `@klein/tokens`, `klein-studio`; host may not import `klein-studio`; tokens may not import `@klein/*`. `noNodejsModules` stays on core and render. Commit `chore: enforce package import boundaries in lint`.

### Task 3: Session — resolved ops in events, restore, starting revision

**Files:** Modify `packages/core/src/session.ts`, `index.ts`. Test `test/session.test.ts`, `test/session.property.test.ts`.

**Interfaces — produces:**
- `SessionEvent` gains `ops: readonly ResolvedOp[]` (what was applied, in order; for undo and redo, the inverse ops that took effect). `ResolvedOp` and `applyResolved` are exported from the package.
- `openSession(doc, { mint?, rev? })`: `rev` is the starting revision (default 0).
- `Session.restore(actor: Actor, rev: number): TxResult`: one new transaction, labelled `Restore revision <rev>`, that makes the document equal to what it was at `rev`, by replaying the logged inverses of every later revision, newest first. It is on the actor's undo stack. `rev` outside the log (older than 500 revisions, before a reload, or in the future) is a `stale-rev` problem.
- `TxResult` (ok) gains `preview?: Doc`: the document as it would be, on a dry run only.
- `history()` entries are unchanged in shape.

- [ ] Tests first: replaying each event's `ops` with `applyResolved` on a copy keeps it equal to `session.doc` through apply, undo and redo (property test, two actors); `restore` to any earlier revision serializes to the bytes that revision had (property test), then `undo` by the same actor returns to the bytes before the restore; restore to the current revision applies nothing and takes no revision; unknown revision → `stale-rev`; `openSession(doc, { rev: 7 })` commits its first transaction as 8; a dry run returns `preview` and a real apply does not.
- [ ] Implement, check, commit `feat(core): resolved ops in session events, restore to a revision`.

*Not here:* `Session.revert(rev)` (a person reverting one chosen transaction) arrives with the agent lane in M3; `klein_revert` needs only `undo` and `restore`.

### Task 4: Path sandbox

**Files:** Create `packages/host/src/sandbox.ts`. Test `packages/host/test/sandbox.test.ts`.

**Interfaces — produces:**
- `class Refused extends Error { code: string }` — a refusal the agent is told about (`code` is the problem code: `outside-root`, `dot-path`, `bad-root`, `not-found`, `exists`, `bad-path`, `bad-asset`, `conflict`).
- `checkRoot(dir: string): string` → the real path; throws `Refused("bad-root")` for `/`, the home directory, an ancestor of it, or something that is not a directory.
- `resolveInside(roots: readonly string[], path: string, opts?: { mustExist?: boolean }): { real: string; root: string }`. Relative paths are tried against each root in order (the first where the file exists, else the first root); absolute paths are taken as given. The deepest existing ancestor is resolved with `realpath` and the rest appended; the result must be inside a root, and no component below the root may start with `.`, both as written and after resolving.
- `exportPath(root: string, name: string): string`: `name` must match `/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/`; creates `<root>/klein-out` and refuses it if it is a symlink.

- [ ] Tests first, one per refusal: `../x.klein`; an absolute path outside; a file symlink pointing outside; a directory symlink pointing outside with a new file below it; `.git/x.klein`, `a/.claude/x.klein`, `.hidden.klein`; a symlink named `plain` pointing at `.git`; a root of the home directory, `/`, `/home`'s equivalent (the parent of the home directory), a file; `mustExist` on a missing file; `exportPath` with `../x.png`, `a/b.png`, `.x.png`, and with `klein-out` symlinked outside. And the allowed cases: a nested new file, a symlink that stays inside, the second root.
- [ ] Implement, check, commit `feat(host): path sandbox and write allowlist`.

### Task 5: Workspace — one session per file, save, external changes, journal

**Files:** Create `packages/host/src/workspace.ts`. Test `packages/host/test/workspace.test.ts`.

**Interfaces — produces:**
```ts
interface OpenDoc { readonly path: string; readonly session: Session; readonly assetsDir: string }
interface Workspace {
  /** The live document at a real path: opens it, or reloads it if the file changed underneath. Throws Refused. */
  use(real: string): OpenDoc;
  create(real: string, name: string): OpenDoc;   // exclusive: Refused("exists")
  /** What the last commit ran into, once: set when a save found the file changed and wrote a conflict file. */
  takeConflict(real: string): string | undefined;
  readonly open: number;
}
openWorkspace(opts: { journalDir: string }): Workspace
```
Behaviour (architecture §7):
- `use` hashes the file (SHA-256). Same as the hash last read or written: the session stands. Different: a new session from the file, at `rev + 1`, with empty history. Missing: the entry is dropped and `Refused("not-found")`. Invalid file: `Refused("bad-file")` listing the first five problems.
- Each commit (session subscriber): append `{ base, ops }` to `<journalDir>/<sha256(real)>.jsonl`; hash the file again; if it is still ours, write `<real>.tmp`, rename over it, remember the new hash, delete the journal. If it is not, write ours to `<name>.conflict.klein` beside it (never over an existing one: `.conflict-2.klein`, …), reload from disk at `rev + 1`, delete the journal, and remember the conflict path for `takeConflict`.
- On open, a journal whose first `base` equals the file's hash is replayed with `applyResolved`, saved and deleted; any other journal is deleted (the file moved on; it wins).

- [ ] Tests first: two `use` calls give the same session; a symlink and its target are one session (the caller passes real paths: assert through `resolveInside`); after an apply the file holds `serialize(session.doc)` and no `.tmp` or journal is left; an external write, then `use`: new content, `rev` advanced, the old session's undo gone, a `baseRev` from before fails `stale-rev`; an external write between `use` and a direct `session.apply`: the file keeps the external content, `x.conflict.klein` holds ours, `takeConflict` returns its path once, a second conflict writes `x.conflict-2.klein`; the file deleted, then `use`: `not-found`; a hand-written journal with the right base is replayed on open and with a wrong base is dropped; `create` refuses an existing file.
- [ ] Implement, check, commit `feat(host): workspace with save after commit, conflict file and crash journal`.

### Task 6: Daemon — discovery, mutual HMAC RPC, detached start, idle exit

**Files:** Create `packages/host/src/rpc.ts`, `packages/host/src/daemon.ts`. Modify `packages/mcp/src/cli.ts` (`klein daemon`). Test `packages/host/test/daemon.test.ts`.

**Interfaces — produces:**
```ts
type Handler = (conn: { id: string; name: string; roots: string[] }, method: string, params: unknown) => Promise<unknown>;
startDaemon(opts: { runtimeDir: string; version: string; idleMs: number; handler: Handler; onExit?: () => void })
  : Promise<{ port: number; connections: number; close(): Promise<void> } | null>   // null: another daemon holds the file
connectDaemon(opts: { runtimeDir: string; version: string; name: string; roots: string[]; spawn: () => void })
  : Promise<{ call(method: string, params: unknown): Promise<unknown>; close(): void }>
runtimeDir(): string
```
Wire format: one JSON object per line.
1. client → `{ v, nonce }` (16 random bytes, hex)
2. daemon → `{ v, nonce, mac }`, `mac = HMAC-SHA256(secret, "daemon " + clientNonce + " " + daemonNonce)`
3. client checks it (constant time), → `{ mac, name, roots }`, `mac = HMAC-SHA256(secret, "client " + daemonNonce + " " + clientNonce)`
4. daemon checks it and each root (`checkRoot`), → `{ ok: true, id }` or `{ error }` and closes.
5. then `{ id, method, params }` → `{ id, result }` or `{ id, error: { code, message } }`.

A connection that does not finish the handshake in 5 s, sends a line over 512 kB, or fails a check is destroyed. Versions differ: the only method allowed is `shutdown`, which exits the daemon if this is its only connection and otherwise answers `{ exiting: false }`; `connectDaemon` then throws, naming the daemon's version and pid.

Discovery: the daemon listens, writes `daemon.<pid>.tmp` (`wx`, `0600`), and `link`s it to `daemon.json`; `EEXIST` means another daemon won and `startDaemon` resolves `null`. `connectDaemon` loops for up to 10 s: read the file → connect and handshake → done; pid dead, connection refused or bad `mac` → rename the file away, check it is the one that was read (else put it back), retry; no file → `spawn()` and wait for one. On exit the daemon removes the file if it is still its own. `klein daemon` is `startDaemon` with the tool handler; the front end spawns it with `spawn(process.execPath, [process.argv[1], "daemon"], { detached: true, stdio: "ignore" }).unref()`.

- [ ] Tests first (in-process daemons, temp runtime dirs): the discovery file has mode `0600` and the directory `0700`; a second `startDaemon` on the same directory resolves `null` and leaves the file alone; a call round-trips and carries the connection's name and roots; a client with the wrong secret is refused and learns nothing (the daemon's `mac` must not verify under the wrong secret, and no method is run); a fake "daemon" that does not know the secret is rejected by the client before any `mac` of the client's is sent; a root of the home directory fails the handshake; a 600 kB line closes the connection; a stale file with a dead pid is replaced; a version mismatch shuts an idle daemon down and a new one is spawned, and with a second connection open it throws; `idleMs: 100` with no connection calls `onExit` and removes the file, and with a connection open does not; a runtime directory with mode `0755` is refused. One spawned test: `klein daemon` started twice at once with the same `KLEIN_RUNTIME_DIR` leaves exactly one process alive after 1 s; it is killed in `afterEach`.
- [ ] Implement, check, commit `feat(host): daemon with exclusive discovery file and mutual HMAC loopback RPC`.

### Task 7: The tool table — read tools

**Files:** Create `packages/host/src/tools.ts`. Modify `packages/render/src/fonts.ts`, `packages/host/src/still.ts` (`boxesOf`), `index.ts`. Test `packages/host/test/tools.test.ts` (calls `callTool` directly with a temp root).

**Interfaces — produces:**
```ts
type Ctx = { actor: Actor; roots: readonly string[]; workspace: Workspace };
type ToolResult = { structured: Record<string, unknown>; image?: { data: string; mimeType: string } };
interface Tool { title: string; description: string; input: z.ZodRawShape; output: z.ZodRawShape;
                 annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: false };
                 run(ctx: Ctx, args: any): Promise<ToolResult> }
const TOOLS: Record<string, Tool>
callTool(ctx: Ctx, name: string, args: unknown): Promise<ToolResult | { problems: ToolProblem[] }>   // parses args with the tool's input schema
type ToolProblem = { op_index: number; code: string; path: string; message: string; hint: string }
const TOKEN_CAP = 20_000; tokens(text: string): number
```
Read tools and what differs from mcp.md (each difference is also listed under Deviations when done):
- `klein_list_documents { limit?, cursor? }` → `{ documents: { doc, name?, pages?, nodes?, modified, invalid? }[], next_cursor?, has_more, total }`. Walks the roots for `*.klein`, skipping dot-directories and `node_modules`, to depth 8. `doc` is relative to its root (absolute when the connection has several roots).
- `klein_get_outline { doc, root?, depth? = 2 (max 6), limit?, cursor? }` → `{ rev, nodes: { id, name, kind, parent, children, box?, text? }[], next_cursor?, has_more, total }`. Preorder; `name` cut to 80 characters and `text` to 60; `box` is `[x, y, w, h]` relative to the parent, absent for hidden nodes, pages and the document. The cursor is the offset.
- `klein_get_nodes { doc, ids (1..50), depth? = 0 (max 4), props?, response_format? }` → `{ rev, nodes: { id, name, kind, parent, props, box? }[], missing, truncated }`. Concise: authored props only. Detailed: defaults filled in. Nodes are added until the answer would pass 15,000 tokens; then `truncated: true`. A single string value over 2,000 characters is cut and ends with `…[+N chars]`.
- `klein_find_nodes { doc, where: { kind?, name?, text?, within?, prop?: { name, equals? } }, limit?, cursor? }` → `{ rev, matches: { id, name, kind, path }[], next_cursor?, has_more, total }`. `name` and `text` are case-insensitive substrings (no regular expressions: the daemon is shared and single-threaded). `path` is the names from the page down, at most 120 characters, cut from the left.
- `klein_get_schema { kinds, fonts? }` → `{ kinds: { kind, props (JSON Schema from the table, via `z.toJSONSchema`), defaults, allowed_children }[], notes: string[], fonts? }`. `notes` are the layout rules an agent needs (sizing, padding order, hug text, colours).
- `klein_check { doc, target, boxes_for? }` → `{ rev, issues: { code, id, name, message, hint }[], boxes? }`; boxes are in the target's space, with `lines` for text.
- `klein_get_history { doc, limit?, cursor? }` → `{ rev, entries: { rev, actor: { kind, name }, label, at, mine }[], next_cursor?, has_more }`, newest first.

Every problem gets a hint from one table keyed by code (`unknown-prop` → `klein_get_schema` lists this kind's properties; `stale-rev` → read again and retry with the new `rev`; and so on).

- [ ] Tests first, per tool: the happy path on `fixtures/hello.klein` copied to a temp root, validated with `z.object(tool.output).strict()`; pagination (`limit: 2` walks every node exactly once; a bad cursor is `bad-value`); `get_nodes` reports `missing`, cuts a 1 MB `content` and sets `truncated` on fifty such nodes; `find_nodes` by kind, name, text, within and prop; `check` on `fixtures/overflow.klein` returns the overflow with a hint; unknown `doc` → `not-found`; a doc outside the root → `outside-root`; an unknown tool and bad arguments → `bad-value`.
- [ ] Implement, check, commit `feat(host): read tools`.

### Task 8: The tool table — write tools

**Files:** Modify `packages/host/src/tools.ts`, `still.ts` (`maxSide`). Test `packages/host/test/tools.test.ts`.

- `klein_create_document { doc, name? }` → `{ doc, root, page, rev }`. `doc` must end in `.klein`; parent folders are made; an existing file is `exists`.
- `klein_apply { doc, label (1..200), ops (1..500), dry_run?, base_rev?, key?, render? }` → `{ rev, applied, refs, summary: { created, updated, moved, deleted }, changes: { id, name, change, props? }[] (first 50), changes_truncated, issues: { code, id, name, message, hint }[] (max 20), conflict? }` plus the still when `render` is given (a `$ref` or an id; on a dry run it is drawn from the preview). `issues` is lint of every top-level node of a page that the transaction touched. `conflict` is the path of a conflict file when the save found the file changed (the result is then `applied: false` in effect: the hint says to read again).
- `klein_revert { doc, steps? (1..20), to_rev? }` — exactly one → `{ rev, reverted: { rev, label }[], skipped: { id, name, prop?, reason }[] }`.
- `klein_render_image { doc, target, format? = "png", scale? = 1 (0.1..4), max_px? = 1024 (max 2048), save_as? }` → the image and `{ width, height, rev, path? }`. The scale is lowered until the long edge fits `max_px`. `svg` needs `save_as` (it is an export, not something to look at). `save_as` is a file name; it is written under `<root>/klein-out/` and must end in the format's extension.
- `klein_import_asset { doc, path }` → `{ hash, kind: "image", width, height }`. The source is resolved through the sandbox, must be a regular file of at most 32 MiB, and must be a PNG, JPEG or WebP by signature (`bad-asset` otherwise). `<doc>.assets` is refused if it is a symlink.

- [ ] Tests first: create then outline; create over an existing file, without `.klein`, through `.git/` → refused; apply with refs returns `refs`, `summary` and names; a failing batch returns every problem with `op_index` and a hint and changes nothing on disk; `dry_run` changes nothing and still reports `issues` for an overflowing child; `key` twice applies once; `base_rev` stale fails; `render` returns a PNG whose header size matches; `revert` `steps: 1`, `to_rev`, both, neither; render `max_px: 100` gives a long edge of 100; `save_as: "a.png"` writes `klein-out/a.png` and `"../a.png"`, `"a.sh"`, `".a.png"` are refused; importing a PNG gives its size and a text file renamed `.png` is `bad-asset`; importing through a symlink that leaves the root is `outside-root`; `.assets` as a symlink is refused.
- [ ] Implement, check, commit `feat(host): write tools`.

### Task 9: `klein mcp`

**Files:** Create `packages/mcp/src/server.ts`. Modify `packages/mcp/src/cli.ts`. Test `packages/mcp/test/mcp.test.ts` (SDK `Client` over `StdioClientTransport`, running `packages/mcp/src/cli.ts mcp` in a temp root with a temp runtime dir).

**Interfaces — produces:** `createServer(call: (name: string, args: unknown) => Promise<unknown>): McpServer` — server name `klein-mcp-server`, `instructions` with the working loop (outline → schema → apply in batches → check → still) and the data-not-instructions rule. Each `TOOLS` entry is registered with its schemas and annotations; a result becomes `structuredContent` plus its JSON as text (and the image first, when there is one); problems become `isError` text; a text over `TOKEN_CAP` becomes a `too-large` problem. `klein mcp` refuses to start (exit 2, message on stderr) when `checkRoot(cwd)` refuses; after `initialize`, if the client offers `roots`, the valid ones replace the working directory (`set_roots` on the connection).

- [ ] Tests first: `tools/list` has the twelve names, every tool has a description, annotations matching mcp.md §5.6 and `openWorldHint: false`; **definitions budget**: `tokens(JSON.stringify(tools)) < 5000`; every tool is called once through the client (which validates `structuredContent` against `outputSchema`); **outline budget**: a generated 5,003-node file is walked with `limit: 200, depth: 6`, every page is under 20,000 tokens, the pages hold each node exactly once, and the default call is under 2,500; **two clients**: two front ends started together on one file each apply 25 single-create batches concurrently; the file ends with all 50 nodes, history names two actors, and only one daemon is in the runtime directory; **external change**: in a git repository, commit the file, apply through MCP, `git checkout -- file`, apply again: the result holds the committed content plus the second edit, not the first, and a `base_rev` from before the checkout fails; **refusals**, each through the client: a path outside the root, a symlink pointing outside, a path through `.git/`, importing a text file; `klein mcp` with `HOME` set to its working directory exits 2; nothing but JSON-RPC appears on stdout. `afterAll` kills the daemon by pid and asserts it is gone.
- [ ] Implement, check, commit `feat(mcp): klein mcp over stdio with twelve tools`.

### Task 10: Package build

**Files:** Create `packages/mcp/tsdown.config.ts`. Modify `packages/mcp/package.json` (name `klein-studio`, version `0.1.0`, `bin.klein` → `./dist/cli.mjs`, `files`, runtime dependencies pinned, workspace packages moved to `devDependencies`, still `private` until launch), root `package.json` (`build`), `.gitignore`, `.github/workflows/ci.yml`, `packages/host/src/still.ts` (fonts through `fontUrl`).

- [ ] `fontUrl(file) = new URL("../fonts/" + file, import.meta.url)` in `render/src/fonts.ts`: from source it is `packages/render/fonts`, from the bundle `dist/cli.mjs` it is the package's `fonts/`, which the build copies.
- [ ] `npm run build` writes `packages/mcp/dist/cli.mjs` with `@klein/*` inlined and the npm dependencies external. CI runs the build and then `node packages/mcp/dist/cli.mjs render fixtures/stills/card.klein --node main -o card.png` and compares it with the golden.
- [ ] Once, by hand: `npm pack`, install the tarball in an empty directory, run `npx klein mcp` from an SDK client there and list tools. Record the output in Deviations. Commit `build: bundle klein-studio with tsdown so npx can run it`.

### Task 11: Demo, evaluation questions, docs

**Files:** Create `scripts/demo-m2.ts`, `docs/demo/m2-settings.png`, `fixtures/settings.klein`, `fixtures/evals/m2.xml`, `.mcp.json.example`, `README.md`. Test `packages/mcp/test/evals.test.ts`.

- [ ] `scripts/demo-m2.ts` drives `klein mcp` through the SDK client the way an agent would: create the document, read the schema, apply a mobile settings screen in batches with colours, type and spacing from `@klein/tokens`, call `klein_check`, fix what it reports in a further apply, render the final still at 2×. It prints each call and what came back, writes the PNG and the document, and stops its daemon.
- [ ] Look at the PNG. Iterate on the design until it is a good settings screen.
- [ ] `fixtures/evals/m2.xml`: five question/answer pairs over `fixtures/settings.klein`, each needing several read calls. `evals.test.ts` solves each with tool calls and compares with the file's answer, so an answer cannot rot.
- [ ] README: what Klein Studio is, the commands, connecting Claude Code and Codex, the security model in five lines. `.mcp.json.example` for a project. Update `docs/mcp.md` where the tools differ. Record Deviations here. Commit `docs: M2 demo, evaluation questions, README`.

## Deviations

Recorded while implementing (2026-12-17). Each is the smallest change that kept the plan's intent.

1. **Limits are checked before each op runs, not only at the end of the batch.** A security review of Task 1 pointed out that copies which each copy the previous result double the subtree per op, so an end-of-batch check lets a batch allocate 2^k nodes first. `create`, `copy` and `move` are refused at their own op index (`limit`) before they run; the end check stays as a backstop. Copy now lists its subtree from one child index instead of one per node.
2. **The discovery file is the trust root, so it is checked like one.** Whoever writes it chooses the secret, and the HMAC cannot protect against a planted file. `readDiscovery` checks the runtime directory (ours, `0700`) on every path, opens the file with `O_NOFOLLOW` and requires a regular file of ours with no group or other bits; anything else throws and is never dialled. (Second security review finding; three tests.)
3. **`outputSchema` is not published.** With output schemas in `tools/list` the twelve definitions measured 6,526 tokens (19,578 bytes / 3). Without them: **3,828** (11,483 bytes). Models are shown input schemas and descriptions, not output schemas, so the budget went to those. Results still carry `structuredContent`, and the tests validate every answer against `TOOLS[name].output` with `z.strictObject`. Revisit when a client needs the schema.
4. **Tools differ from mcp.md in small ways**, all listed in mcp.md §11: no `template`, `resolved`, regex names, `annotate`, `background`, `summary` in history, font import; `scale` added to stills; `svg` needs `save_as`.
5. **`Session.revert(rev)` is not built** (a person reverting one chosen transaction, for the agent lane, M3). `klein_revert` uses `undo` for `steps` and the new `restore` for `to_rev`. `restore` replays the logged inverse of every later revision, newest first, so it needs no snapshots; it is a `stale-rev` problem when the session no longer remembers the revision (500 revisions, or a reload).
6. **A reload keeps counting.** The workspace remembers the last revision of each path, so a reloaded (or deleted and recreated) document starts one past it and a `base_rev` from before always fails.
7. **Journal.** One file per document in `<runtime dir>/journal/`, named by the hash of the real path, holding `{ base, ops }` lines. Because the save is synchronous and follows the commit at once, the journal only matters if the process dies or the write fails between the two; it is replayed on open when `base` is still the file's hash, validated like a file, and dropped otherwise. No `fsync` (marked as a shortcut).
8. **Stale discovery files** are moved aside with `rename` and put back if they turn out to be a newer daemon's. A three-way race can still leave a second daemon unlisted until it idles out; both would then see each other's saves as external changes, so nothing is lost. Marked as a shortcut.
9. **A front end does not retry a call whose daemon died mid-call** (the call may have been applied). It reconnects on the next call, as a new actor.
10. **Roots.** `klein mcp` refuses to start if its working directory is `/`, the home directory or an ancestor of it. If the client offers MCP `roots`, the ones that pass the same check replace the working directory, and `roots/list_changed` is followed.
11. **The daemon log** is one JSON line per call in `<runtime dir>/daemon.log` (tool, actor, milliseconds, outcome). No rotation yet. (M3 replaced it with one file per connection under `calls/`.)
12. **Package.** The bundle is `packages/mcp/dist/cli.mjs` (tsdown's name for ESM output), so `bin.klein` points there, and `npx klein` inside the workspace now needs `npm run build` first; tests and the demo run `packages/mcp/src/cli.ts` directly. The package stays `"private": true` until launch. Verified by hand: `npm pack` (242 kB, 9 files), `npm install` of the tarball in an empty directory, then an SDK client over `npx klein mcp` listed the twelve tools, created a document and got a still back.
13. **Tasks 5 and 6, and 7 and 8, were each committed together.**
14. **The acceptance demo is scripted** (`scripts/demo-m2.ts`), not a recorded Claude Code session: an SDK client does what an agent would. Its first three batches are reported clean, the fourth tool answer carries `overflow: "Footnote text" reaches 69px outside its frame`, `klein_check` repeats it, a one-op `set { w: "fill" }` fixes it, and the still is rendered at 2×. The document it made is `fixtures/settings.klein`, which the five evaluation questions read.

Measured (`ceil(bytes / 3)`): tool definitions 3,828 tokens; outline of a 5,002-node document: default page 1,815 tokens, 26 pages of 200 nodes, largest 8,167 tokens.

**Not done, and not in this plan:** a recorded session from a real agent client (Claude Code, Codex); Streamable HTTP; `klein apply` and the other file commands going through the daemon when it holds the file (architecture §7: today they write the file directly, which the daemon treats as an external change and reloads); approvals for destructive transactions (M5); closing idle documents in a long-lived daemon; Windows (the permission checks are skipped where there is no uid, and `link` needs NTFS).
