# M3 Viewer and Live Agent Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `klein open file.klein` (or the agent's `klein_open_in_editor`) shows the document in the browser, and an agent's edits appear as they happen, tinted for that agent, one chip per transaction in the agent lane.

**Architecture:** The daemon gains a second loopback listener (`@klein/host` `editor.ts`): plain HTTP for the editor bundle and a WebSocket per tab. A tab is signed in by exchanging a one-time code for a session cookie; every request and upgrade is checked for `Host`, `Origin` and the cookie. The daemon stays the only owner of the `Session`: on connect a tab gets a snapshot, then each committed transaction's resolved ops in order, and keeps a replica with the one reducer in `@klein/core` (`openReplica`). The editor (`apps/editor`, React) talks to a `DocClient` with two adapters (`RemoteDoc` over the WebSocket, `LocalDoc` with a Session in the tab). Its canvas is not React: an imperative CanvasKit WebGL view that evaluates each top-level node once per change, records one `SkPicture` per top-level node, culls pictures outside the viewport, and draws selection and agent highlights in an overlay pass with the canvas tokens.

**Tech Stack:** as M2, plus in `apps/editor`: Vite, React 19, Tailwind CSS 4 (`@tailwindcss/vite`), Radix (`@radix-ui/react-dropdown-menu`), Motion, lucide-react; in `packages/host`: `ws`; dev: `@playwright/test` driving the installed Chrome (`channel: "chrome"`). All pinned exactly at the versions npm resolves on the day.

**Spec:** [../roadmap.md](../roadmap.md) M3; [../architecture.md](../architecture.md) §2, §3, §5, §6, §7, §10, §11, §12, §14, §15; [../mcp.md](../mcp.md) (`klein_open_in_editor`, `klein_get_editor_state`); [../product.md](../product.md) §8; [../design-system.md](../design-system.md) and its `design-system/preview.html` (the visual reference for the shell).

## Global Constraints

- Everything in the M0, M1 and M2 plans' Global Constraints still holds.
- The editor listener binds `127.0.0.1` only, on a random port. It answers a request only if `Host` is exactly `127.0.0.1:<port>` or `localhost:<port>` (anything else: 421), an `Origin` header, when present, is exactly `http://127.0.0.1:<port>` or `http://localhost:<port>` (else 403), and `Sec-Fetch-Site`, when present, is not `cross-site` unless the request is a top-level `GET` navigation to `/open`. A WebSocket upgrade must carry an allowed `Origin` (missing is refused).
- Sign-in: `/open?code=<64 hex>` with a code minted by the daemon, usable once, for 60 seconds. It answers `303` to `/?doc=<key>` with `Set-Cookie: klein_session=<64 hex>; HttpOnly; SameSite=Strict; Path=/`. Everything except `/open` needs that cookie (else 401). No tool result, log line or URL after the redirect contains the code, the cookie or a file path; `<key>` is the first 16 hex characters of the SHA-256 of the document's real path.
- Every response carries `Content-Security-Policy: default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy: same-origin`, `Cross-Origin-Opener-Policy: same-origin`, `Cache-Control: no-store`.
- Static files are served only from the editor bundle directory, `GET` only, never through `..` or a link out of it.
- A tab never writes: M3's editor sends no transaction. The only messages a tab sends are `state` (what the person is looking at) and `resync`.
- The editor imports `@klein/core`, `@klein/render` and `@klein/tokens`, never `@klein/host`. Colours, sizes and springs come from the tokens; no raw hex in components. Ultramarine is the person, rose (and its three tints) an agent; nothing else in the chrome has a hue.
- `prefers-reduced-motion: reduce`: no spring, no fling, no fade of the agent wash (it appears and disappears); chips cross-fade.
- Every control is reachable from the keyboard; the layers panel is `role="tree"` with `treeitem` rows carrying `aria-level`, `aria-expanded`, `aria-selected`, `aria-setsize`, `aria-posinset`, one tab stop; toolbars use `focusgroup` with a roving-tabindex fallback where it is missing; focus is always visible.
- Copy: sentence case, layers and changes (not nodes and transactions), agents by name.
- Tests start their own daemons and browsers in temp directories (`KLEIN_RUNTIME_DIR`), stop them in `afterEach`/`afterAll`, and kill only pids they started. Browser tests run headless Chrome; they never open the user's browser (`KLEIN_BROWSER` points at a script that records the URL).
- `npm run check` stays the gate for Biome, both `tsc` projects and Vitest; `npm run e2e` builds the editor and runs Playwright. CI runs both.

## File Structure

```
packages/core/src/replica.ts         HistoryEntry, ReplicaMessage, snapshotOf, txOf, openReplica
packages/core/src/session.ts         events carry `at`; history() entries carry `ids`
packages/core/src/evaluate.ts        opts.inPlace: a page child keeps its place and rotation on the page
packages/host/src/save.ts            saveFile: temp, fsync, rename, fsync the directory
packages/host/src/workspace.ts       saveFile; watch(fn) for commits and reloads
packages/host/src/editor.ts          startEditorServer: HTTP checks, sign-in, static files, WebSocket hub, tab state
packages/host/src/tools.ts           + klein_open_in_editor, klein_get_editor_state (Ctx.editor)
packages/host/src/daemon.ts          opts.busy: an attached tab keeps the daemon alive
packages/render/src/paint.ts         draw(canvas, layers) and record(layers) beside toPng
packages/mcp/src/cli.ts              klein open; klein apply through a running daemon; editor server in the daemon;
                                     per-connection call log
apps/editor/index.html, vite.config.ts, tsconfig.json, package.json
apps/editor/src/main.tsx             boot: fonts, CanvasKit, DocClient, React root
apps/editor/src/styles.css           Tailwind, tokens, the components of the design system
apps/editor/src/doc-client.ts        DocClient, remoteDoc(url), localDoc(doc)
apps/editor/src/store.ts             view state (page, selection, tool, hovered change, expanded rows)
apps/editor/src/model.ts             pure: tree rows, agents and tints, lane chips, monograms
apps/editor/src/view.ts              pure: viewport maths (pan, zoom about a point, fit, culling, hit test, marquee)
apps/editor/src/canvas.ts            the CanvasKit view: pictures per top-level node, overlay, input
apps/editor/src/ui/*.tsx             Shell, TopBar, Layers, Inspector, Lane, Tools, Icon
apps/editor/test/*.test.ts           Vitest: model, view, doc-client
e2e/*.spec.ts, e2e/harness.ts        Playwright with a scripted MCP client
playwright.config.ts
scripts/make-fixture.ts              fixtures/grid-5000.klein (50 frames of 100 layers)
scripts/demo-m3.ts                   the recorded demo: docs/demo/m3-*.png, m3-live.webm
```

## Review Focus

1. **A page on another origin.** `http://127.0.0.1:<other port>` is same-site with the editor, so `SameSite` does not stop it and the browser sends the cookie: only the `Origin` check does. Its `fetch` and its `WebSocket` must both fail (Task 3 unit tests with forged headers; Task 7 with a real page in Chrome).
2. **DNS rebinding.** A request whose `Host` is `evil.test:<port>` reaches the listener with a matching `Origin`: it must be refused before anything else is looked at (Task 3).
3. **A tab that missed a message.** A replica that sees revision `n + 2` after `n` must not apply it: it asks for a snapshot (Task 2), and after a reload from disk (external change) every tab gets a fresh snapshot (Task 3).
4. **The code used twice, late, or by guessing.** A second use, a use after 60 seconds, and a wrong code all get 401 and no cookie (Task 3).
5. **A document that goes away.** The file is deleted or broken while a tab is open: the tab says so and keeps the last picture; it does not spin or crash (Task 3 for the message, Task 5 for the banner).

---

### Task 1: Leftovers — durable saves, `klein apply` through the daemon

**Files:** Create `packages/host/src/save.ts`. Modify `workspace.ts`, `index.ts`, `packages/mcp/src/cli.ts`. Test `packages/host/test/save.test.ts`, `packages/mcp/test/cli.test.ts`.

**Interfaces — produces:** `saveFile(path: string, text: string): void` (exported from `@klein/host`): writes `<path>.tmp` exclusively, `fsync`s it, renames it over `path`, `fsync`s the directory. A daemon connection named `klein-cli` is a person (`actor.kind: "user"`).

- [ ] Test (`save.test.ts`, with `vi.mock("node:fs")` wrapping the real module): `saveFile` leaves the text, no `.tmp`, and called `fsyncSync` twice, the first before `renameSync` and the second after; a stale `.tmp` that is a symlink is replaced, not followed.
- [ ] Test (`cli.test.ts`): with a daemon running in a temp runtime dir that has the file open (an MCP client applied one transaction), `klein apply` adds a rect; then `klein_get_history` through the MCP client lists the CLI's transaction with the next revision (so it went through the Session, not around it), and `klein apply --dry-run` leaves the revision alone. With no daemon, the existing tests are unchanged.
- [ ] Implement. `klein apply`: if `readDiscovery(runtimeDir())` finds a daemon, connect (`name: "klein-cli"`, `roots: [dirname(realpath(file))]`, `spawn` throws) and call `klein_apply`; print `{ ok, rev, applied, refs }` from its answer, or the problems with exit 1. If there is no daemon, or it refuses the root (a file in the home directory, a dot directory), write directly with `saveFile`, as before: the daemon sees that as an external change and reloads. `validate`, `render` and `check` keep reading the file: the daemon saves synchronously on every commit, so the file is the live document. `new` keeps its exclusive create.
- [ ] `npm run check`; commit `feat(host): fsync saves; klein apply goes through a running daemon`.

### Task 2: Core — history ids, the replica, evaluate in place

**Files:** Create `packages/core/src/replica.ts`. Modify `session.ts`, `evaluate.ts`, `index.ts`. Test `test/replica.property.test.ts`, `test/session.test.ts`, `test/evaluate.test.ts`.

**Interfaces — produces:**

```ts
export type HistoryEntry = { rev: number; actor: Actor; label: string; at: number; ids: readonly Id[] };
// SessionEvent gains `at: number`; Session.history(): readonly HistoryEntry[]
export type ReplicaMessage =
  | { type: "snapshot"; rev: number; doc: string /* serialize(doc) */; history: readonly HistoryEntry[] }
  | ({ type: "tx"; ops: readonly ResolvedOp[] } & HistoryEntry);
export const snapshotOf: (session: Session) => ReplicaMessage;
export const txOf: (event: SessionEvent) => ReplicaMessage;
export interface Replica { readonly doc: Doc | null; readonly rev: number; readonly history: readonly HistoryEntry[];
  /** "gap": the message is not the next revision and was not applied; ask for a snapshot. */
  apply(message: ReplicaMessage): "ok" | "gap" | "bad" }
export function openReplica(): Replica;                           // keeps the last 500 history entries
export function evaluate(doc, target, t, env, opts?: { inPlace?: boolean }): ResolvedScene;
```

- [ ] Property test (200 runs): two actors apply, undo, redo and restore in any order on a Session; every event goes through `JSON.parse(JSON.stringify(txOf(e)))` into a replica opened from `snapshotOf` at a random earlier point; after every step `serialize(replica.doc) === serialize(session.doc)`, `replica.rev === session.rev`, and `replica.history` equals `session.history()`.
- [ ] Tests: a `tx` with `rev` two ahead returns `"gap"` and changes nothing; a `tx` at or below `rev` is ignored (`"ok"`); a snapshot whose `doc` does not parse returns `"bad"`; `history()` ids are the distinct ids of the changes; `evaluate(doc, child, 0, env, { inPlace: true })` puts a page child at its `x`, `y` with its rotation, and equals the plain result when the child is at 0, 0 unrotated.
- [ ] Implement; `npm run check`; commit `feat(core): replica from ordered resolved ops; history ids; evaluate in place`.

### Task 3: Host — the editor server and the two tools

**Files:** Create `packages/host/src/editor.ts`. Modify `workspace.ts`, `tools.ts`, `daemon.ts`, `index.ts`, `packages/mcp/src/cli.ts`, `packages/mcp/scripts/copy-assets.ts`. Test `packages/host/test/editor.test.ts`, `tools.test.ts`, `packages/mcp/test/mcp.test.ts`.

**Interfaces — produces:**

```ts
// workspace.ts
watch(fn: (e: { path: string; event?: SessionEvent }) => void): () => void;   // no event: the path was reloaded or dropped
// editor.ts
export type EditorState = { visible: boolean; page?: string; selection: string[]; viewport?: [number, number, number, number] };
export interface EditorServer {
  readonly port: number; readonly tabs: number;
  /** A one-time sign-in URL for the document at a real path. */
  link(real: string): string;
  attached(real: string): boolean;
  state(real: string): EditorState | undefined;
  close(): Promise<void>;
}
export function startEditorServer(opts: { workspace: Workspace; staticDir: string; codeTtlMs?: number }): Promise<EditorServer>;
// tools.ts: Ctx gains  editor?: { show(real: string): Promise<{ opened: boolean; attached: boolean }>; state(real: string): EditorState | undefined }
// daemon.ts: startDaemon opts gain  busy?: () => boolean   (true: do not exit when idle)
```

WebSocket: `GET /ws?doc=<key>`; server sends `snapshot`, then `tx` per commit, a new `snapshot` after a reload, `{ type: "gone", message }` when the file cannot be opened; the tab sends `{ type: "state", ...EditorState }` and `{ type: "resync" }`. Messages over 64 kB from a tab close it. The server looks at each attached document once a second so an external change reaches the tabs.

`klein_open_in_editor` `in: { doc }`, `out: { opened, attached }`: if a tab is attached, `{ opened: false, attached: true }`; otherwise it launches `KLEIN_BROWSER <url>` (default `xdg-open`, `open` or `cmd /c start`), detached. `klein_get_editor_state` `in: { doc }`, `out: { attached, visible?, page?, selection?: { id, name, kind }[], viewport? }`. `klein open <file>` calls the first through the daemon, starting one if needed.

- [ ] Tests (`editor.test.ts`, raw `http.request` and `ws` so headers can be forged), each named for its rule: listens on `127.0.0.1`; forged `Host` → 421, on HTTP and on upgrade; cross `Origin` → 403, on HTTP and on upgrade; upgrade with no `Origin` → 403; `Sec-Fetch-Site: cross-site` → 403; no cookie → 401, on HTTP and on upgrade; a code works once, sets the cookie with `HttpOnly; SameSite=Strict; Path=/`, redirects to `/?doc=<key>`; second use, expired code, wrong code → 401; the CSP and companion headers are on every answer including errors; `/../package.json` and an encoded traversal → 404; `POST /` → 405.
- [ ] Tests (hub): a tab gets a snapshot then each transaction; two tabs get the same messages; a property test (25 runs) over the real WebSocket: after any sequence of transactions the replica equals the Session; an external change produces a new snapshot; deleting the file produces `gone`; `state` is what the last tab sent and `attached` goes false when it closes.
- [ ] Tests (`mcp.test.ts`): the tool list has fourteen tools within the token budget; `klein_open_in_editor` runs the `KLEIN_BROWSER` script with a URL that signs in once, and neither the answer nor the daemon's logs contain the code; `klein_get_editor_state` is `{ attached: false }` with no tab; the per-connection call log has one line per call (tool, ms, bytes, outcome).
- [ ] Implement; `npm run check`; commit `feat(host): editor server with one-time sign-in, origin and host checks, live ops over WebSocket`.

### Task 4: Render — draw on any canvas, record pictures

**Files:** Modify `packages/render/src/paint.ts`, `index.ts`. Test `packages/render/test/paint.test.ts`.

**Interfaces — produces:** `Renderer.draw(canvas: Canvas, layers: readonly ResolvedLayer[]): void` and `Renderer.record(layers: readonly ResolvedLayer[], bounds: Rect): SkPicture` (the caller deletes the picture). `toPng` is unchanged and the golden stills stay byte-identical.

- [ ] Test: a picture recorded from `card.klein`'s layers and drawn on a CPU surface gives the same PNG bytes as `toPng`; the five golden stills still match.
- [ ] Implement; `npm run check`; commit `feat(render): draw and record pictures for the editor`.

### Task 5: Editor — DocClient, models and the shell

**Files:** Create `apps/editor/**` (see File Structure) except `canvas.ts`. Modify root `package.json` (scripts `check`, `build`, `e2e`), `tsconfig.json`, `biome.json` (the editor may not import `@klein/host`), `.gitignore`. Test `apps/editor/test/model.test.ts`, `view.test.ts`, `doc-client.test.ts`.

**Interfaces — produces:**

```ts
// doc-client.ts
export interface DocClient { readonly doc: Doc | null; readonly rev: number; readonly history: readonly HistoryEntry[];
  readonly status: "connecting" | "live" | "offline" | "gone"; readonly message?: string;
  subscribe(fn: (change: { tx?: HistoryEntry }) => void): () => void;
  send(state: EditorState): void; close(): void }
export function remoteDoc(url: string, socket?: typeof WebSocket): DocClient;
export function localDoc(doc: Doc): DocClient & { session: Session };
// model.ts
export type Row = { id: Id; name: string; kind: Kind; level: number; expanded: boolean | undefined; setsize: number; posinset: number; agent?: number };
export function rows(doc: Doc, page: Id, expanded: ReadonlySet<Id>, touched: ReadonlyMap<Id, number>): Row[];
export function agents(history: readonly HistoryEntry[]): { id: string; name: string; mono: string; index: number; changes: number; last: number }[];
export function monogram(name: string): string;                  // "claude-code" → "CC", "klein-demo" → "KD", "codex" → "CO"
export function chips(history: readonly HistoryEntry[]): { rev: number; label: string; count: number; agent: number; mono: string; name: string; first: boolean }[];
export function treeKey(rows: readonly Row[], at: number, key: string): { focus?: number; expand?: Id; collapse?: Id };
// view.ts
export type View = { x: number; y: number; zoom: number };       // page point at the canvas's top left, and CSS px per page px
export function zoomAt(view: View, factor: number, sx: number, sy: number): View;   // zoom clamps to 0.02 … 64
export function fit(bounds: Rect, w: number, h: number, pad?: number): View;
export function visible(view: View, w: number, h: number): Rect;
export function hit(layers: readonly ResolvedLayer[], x: number, y: number): Id | undefined;  // topmost
```

- [ ] Tests for each function above (the monogram examples; `rows` gives levels, set sizes and the agent index of touched rows; `treeKey` for Up, Down, Left, Right, Home, End; `chips` is one per agent transaction, people's transactions are not chips; `zoomAt` keeps the point under the pointer fixed and clamps; `fit` centres; `visible` inverts it); `remoteDoc` against a fake socket: snapshot then tx gives `"live"` and the document, a gap sends `resync`, a close gives `"offline"` and reconnects, `gone` keeps the last document.
- [ ] Implement the shell to match `docs/design-system/preview.html`: grid `40px / 1fr / 40px` by `248px / 1fr / 264px`; top bar (mark, document name, page menu, save state, zoom menu, agent status); layers tree; canvas well with the floating toolbar (Move `V`, Hand `H`, Zoom to fit `Shift+1`); read-only inspector (position, size, rotation, fill, text) with an empty state; the agent lane (who column lined up with the layers panel, chips oldest to newest, a monogram where the agent changes). No control that does nothing: no undo, present, accept or revert yet, and no timeline.
- [ ] `npm run check`; commit `feat(editor): shell, DocClient and models`.

### Task 6: Editor — the canvas

**Files:** Create `apps/editor/src/canvas.ts`, `scripts/make-fixture.ts`, `fixtures/grid-5000.klein`. Modify `main.tsx`, `ui/Shell.tsx`.

**Interfaces — produces:** `createCanvas(el: HTMLCanvasElement, deps: { ck: CanvasKit; renderer: Renderer; env: Env; store; theme(): ThemeName }): { setDoc(doc: Doc, page: Id, changed?: readonly Id[]): void; flash(ids: readonly Id[], agent: number, label: string): void; view: View; fit(): void; destroy(): void }` and `window.__klein = { gl: string, paints: number[] /* ms, last 600 */, latencies: number[] /* commit to painted, ms */, pictures: { total: number; drawn: number } }`.

- [ ] Behaviour: wheel pans, Ctrl/Cmd+wheel and pinch zoom about the pointer; Hand tool or Space or middle button drags 1:1 with pointer capture and carries release velocity (not under reduced motion); click selects the topmost layer, Shift adds, a drag on empty canvas is a marquee over top-level layers; Escape clears. Each top-level node is evaluated once per change that touches it and recorded as one picture; a frame draws only pictures whose bounds meet the viewport. Overlay: frame labels, selection (stroke and halo), marquee, and for each touched layer the agent's stroke, wash and a monogram label that hold 600 ms and fade over 900 ms, or stay while its chip is hovered. WebGL first; if the context cannot be made, a software surface, and `__klein.gl` says which.
- [ ] Verified in Task 7 (a canvas has no unit seam worth faking); `npm run check`; commit `feat(editor): CanvasKit canvas with culling, selection and agent highlights`.

### Task 7: End to end, performance, CI

**Files:** Create `playwright.config.ts`, `e2e/harness.ts`, `e2e/live.spec.ts`, `e2e/security.spec.ts`, `e2e/perf.spec.ts`. Modify `.github/workflows/ci.yml`, `package.json`.

- [ ] `harness.ts`: a temp root and runtime dir, an SDK MCP client on `packages/mcp/dist/cli.mjs`, `KLEIN_BROWSER` set to a script that writes the URL to a file, `open(page, doc)` that calls `klein_open_in_editor` and navigates; teardown closes clients and kills the daemon by the pid in its discovery file.
- [ ] `live.spec.ts`: an apply shows a new layer row and a rose chip, one chip per transaction, with `__klein.latencies` at most 100 ms; a second agent's chip carries the fuchsia tint and its monogram; hovering a chip sets the highlight (pixels in the layer's box turn toward the agent mark); closing the tab, applying again and reopening shows every chip; two tabs show the same rows and chips after interleaved applies; the tree answers the arrow keys and has the ARIA attributes; click and marquee select; reduced motion is honoured (no transition on the chip).
- [ ] `security.spec.ts`: a page served from another loopback port cannot `fetch` the editor or open its WebSocket even though the browser holds the cookie; the editor page logs no CSP violation.
- [ ] `perf.spec.ts`: on `grid-5000.klein`, 240 frames of scripted pan and zoom; report rAF interval and paint time (median, p95, max) and the renderer string; assert the budget only when `KLEIN_PERF=gpu` (hardware GL), report otherwise.
- [ ] CI: build, then `npm run e2e` with the runner's Chrome and SwiftShader flags; upload the Playwright report on failure. Commit `test(e2e): live agent, security and performance in Chrome`.

### Task 8: Demo and docs

- [ ] `scripts/demo-m3.ts`: the M2 settings design driven through MCP with the editor open in Chrome; screenshots before, mid-edit and after into `docs/demo/m3-*.png` and a video; look at them and fix the shell until it matches the preview.
- [ ] README, mcp.md §12 "As built in M3", this plan's Deviations with the measured numbers. Commit `docs: M3 demo and deviations`.

## Deviations

What was built differs from the plan above in these ways.

1. **No Zustand.** The roadmap names it; the editor's own state is one small object (`apps/editor/src/store.ts`,
   35 lines, `useSyncExternalStore`). The document is not in it: it comes from the DocClient.
2. **The lane is built from the session's history**, which the snapshot and each transaction carry, not from the
   call log. One chip per committed transaction by an agent; reads and failed calls leave no chip.
3. **Left out of the shell on purpose:** the timeline (M5), undo and redo, Present, the drawing tools, and the
   lane's accept and revert (M4). The toolbar has Move and Hand only, because those are the two things M3 can do.
   The inspector shows properties and does not edit them.
4. **WebSocket only.** Architecture §7 also allows server-sent events; one transport was enough.
5. **`connect-src 'self' data:`** rather than `'self'`. The layout engine (Yoga) carries its WebAssembly as a
   `data:` URL and fetches it. A `data:` URL reaches no network. Everything else in the policy is as planned,
   and Playwright fails any test whose page logs a violation.
6. **The canvas keeps pixels for zooming.** Pictures alone held 60 fps for panning but not for zooming the whole
   5,000-layer page (every glyph is rasterised again at each scale: measured 119 of 240 frames over 20 ms). While
   the zoom is changing, each visible top-level picture is drawn from pixels cached at the last settled scale,
   and drawn sharp again 120 ms after it stops. Pictures larger than 2,048 px on screen are not cached.
7. **The view follows the agent until the person moves it.** Until the first pan or zoom the canvas refits when
   the page's bounds change, so a frame an agent adds beside the first one is seen. "Zoom to fit" turns it back on.
8. **Highlights show the outermost layers of a transaction**, not every layer inside them, and only the newest
   transaction carries a label.
9. **`Renderer.label`** was added to `@klein/render` beside `draw` and `record`, for the editor's own labels.
   A recorded picture replayed on a CPU surface matched `toPng` to within 2 of 255 per channel, not byte for
   byte, so the test holds it to that.
10. **Images are not drawn in the editor yet.** The editor server has no asset route; an image layer shows its
    fill. Marked as a shortcut in `main.tsx`; needed when the editor places images (M4).
11. **Only `klein apply` goes through a running daemon.** `validate`, `render` and `check` read the file, which
    the daemon saves after every transaction; `new` keeps its exclusive create.
12. **The daemon polls attached documents once a second** for changes made by other programs, rather than
    watching the file system.
13. **Sessions last until the daemon exits** (idle exit is held off while a tab is attached). The cookie is
    `klein_session`, without the `__Host-` prefix, because that prefix needs `Secure` and loopback is plain HTTP.
    Cookies are not scoped to a port, and another loopback port is the same site, so the Origin check is the
    control that keeps other local pages out; the Playwright test stages exactly that.
14. **The demo is a scripted MCP client**, not `claude -p`: it is repeatable and spends nobody's tokens. It
    designs a landing page rather than replaying the M2 settings screen, so the editor is seen with two frames.
15. **The performance budget is asserted whenever `CI` is unset** (not behind `KLEIN_PERF=gpu`), and the latency
    budget is 100 ms locally and 2,000 ms on CI.

### Measured

Machine: Linux, Chrome 159 headless (`channel: "chrome"`), 1440 × 900 at device pixel ratio 1, WebGL through
ANGLE on Vulkan, NVIDIA GeForce RTX 4070 Laptop GPU. Run with `npm run e2e`; the numbers are printed and
written to `test-results/perf.json`.

- **Edit to screen** (the daemon's commit time to the frame that shows it painted, 21 consecutive
  transactions on `hello.klein`): median 34 to 45 ms, p95 51 to 61 ms, max 55 to 63 ms over three runs. Most of
  it is the save: the daemon tells tabs after the file is written and synced.
- **Pan and zoom on `fixtures/grid-5000.klein`** (5,050 layers in 50 frames; one wheel event per frame for 240
  frames; frame time is the interval between `requestAnimationFrame` callbacks):

  | | frame median | frame p95 | frame max | frames over 20 ms | paint median | pictures drawn |
  |---|---|---|---|---|---|---|
  | whole page, pan | 16.7 ms | 16.8 ms | 50 ms | 10 of 240 | 1.5 ms | 0 to 50 of 50 |
  | whole page, zoom | 16.7 ms | 16.8 ms | 100 ms | 4 of 240 | 0.8 ms | 2 to 50 of 50 |
  | zoomed in, pan | 16.7 ms | 16.8 ms | 16.8 ms | 0 of 240 | 0.3 ms | 1 to 2 of 50 |

  So 60 fps in the median and at p95, with a few long frames: the first frames of a pan across the whole page,
  and one hitch of up to 100 ms when a zoom pauses and the pixel cache is redrawn at the new scale. Paint time is
  the time to issue the frame's drawing, not the GPU's time to finish it; the frame interval is the honest number.
- **Opening the 5,050-layer document**: 3.2 s from navigation to the first drawn frame (evaluate and record 50
  pictures on the main thread). Not budgeted in M3; it wants a worker or incremental recording.
- **CI** (GitHub's ubuntu-latest, two shared cores, no GPU): Chrome draws WebGL with SwiftShader
  (`ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))`). There the same run measured edit to screen
  at median 262 ms, p95 506 ms; frames at a median of 50 to 67 ms (15 to 20 fps) on the 5,050-layer page; and
  7.3 s to open it. The tests check behaviour and security on CI and print these numbers; the 60 fps and 100 ms
  budgets are held only on a machine with a GPU. Nothing here says how a laptop without a discrete GPU does.
