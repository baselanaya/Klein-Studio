# M4 Direct Manipulation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** a person can design in the editor: draw, move, resize, rotate, restyle, rename and reorder layers, and undo any of it, while an agent edits the same document.

**Architecture:** The daemon still owns the Session. A tab stops being read-only: over its WebSocket it may send `apply`, `undo` and `redo`, and the daemon runs them as one actor, the person (`{ kind: "user", id: "editor" }`), so per-actor undo keeps the person's steps apart from every agent's. A drag never reaches the daemon until release: the `DocClient` keeps the ops of the gesture in progress and shows `replica + ops` (a dry run of the same reducer), recomputed whenever an agent's transaction lands underneath; release sends one transaction, and the overlay is dropped when its answer arrives. All geometry (what a drag of a handle means in ops) is pure code in `apps/editor/src/manip.ts`; the canvas turns pointer and key events into calls to it and draws handles in the overlay pass. The panels edit through the same `DocClient.gesture`, so a scrub or a colour drag is one undo step too.

**Tech Stack:** as M3. New dev dependency: `@axe-core/playwright` (pinned). No new runtime dependency: the colour picker and the popover are the platform's (`popover`, CSS anchor positioning, `input type=range`).

**Spec:** [../roadmap.md](../roadmap.md) M4; [../architecture.md](../architecture.md) §2, §4.2, §4.3, §6, §10, §11, §15; [../product.md](../product.md) §8; [../design-system.md](../design-system.md) §3.4, §7 to §11 and `design-system/preview.html`; the Deviations of the M0 to M3 plans.

## Global Constraints

- Everything in the M0 to M3 plans' Global Constraints still holds, except "a tab never writes".
- A tab may send, besides `state` and `resync`: `{ type: "apply", n, label, ops }`, `{ type: "undo", n }`, `{ type: "redo", n }`. The daemon answers each with `{ type: "result", n, result }`. Ops are validated by the Session like anyone's; the actor is fixed by the daemon and a tab cannot name another. A message over 64 kB still closes the tab.
- New HTTP routes carry the same checks as every other (Host, then Origin, then the session cookie) and the same headers. `GET /asset/<doc key>/<64 hex>` serves only what `assetStore(<file>.assets).read(hash)` returns (regular file, no link, size and signature checked, bytes hash to the name). `POST /asset/<doc key>` takes at most 32 MiB of image bytes, requires an `Origin` header, and stores them with `assetStore.add`; anything else is refused. Neither takes a path.
- One gesture is one transaction and one undo step: a drag, a scrub, a colour drag, a typed value, a key press.
- The person is ultramarine, agents are rose. Canvas colours and sizes come from `themes[theme].canvas` and `canvasMetrics`; no raw hex in components.
- Respond on pointer-down. A drag starts after 3 px, is 1:1 under pointer capture and keeps the grab offset. Escape cancels a drag in progress and restores the document. Nothing asks for confirmation: undo is the answer.
- Every action has a key path (the table in Task 9). The layers tree stays a real ARIA tree and passes axe.
- Agent labels and frame labels are drawn outside the bounds of the top-level layer they belong to, never over artwork.
- The theme setting has three values, System, Light and Dark, kept in `localStorage` under `klein-theme` and applied as `data-theme` on `<html>` (absent for System) and as the content of `<meta name="color-scheme">`.
- `prefers-reduced-motion: reduce`: popovers and the layer drop do not spring; they appear.
- Tests start and stop their own daemons and browsers in temp directories and leave nothing running.

## File Structure

```
packages/core/src/session.ts          Session.gesture(actor, label): Gesture
packages/host/src/editor.ts           tab writes (apply, undo, redo); GET and POST /asset
apps/editor/src/doc-client.ts         apply, gesture, undo, redo on both adapters; the preview overlay
apps/editor/src/manip.ts              pure: move, resize, rotate, create, nudge → ops; handle positions; hit tests
apps/editor/src/color.ts              pure: hex ↔ hsv, parse a typed colour
apps/editor/src/expr.ts               pure: "120+8", "50%", "2x" → number
apps/editor/src/theme.ts              the three-value theme setting
apps/editor/src/assets.ts             fetches image bytes by hash for the renderer; uploads
apps/editor/src/canvas.ts             tools, drags, handles, keys, labels outside bounds
apps/editor/src/ui/scrub.tsx          the numeric scrub field
apps/editor/src/ui/picker.tsx         the colour swatch, its popover and the picker
apps/editor/src/ui/inspector.tsx      editable sections: geometry, fill, stroke, effects, text
apps/editor/src/ui/layers.tsx         rename, drag to reorder and reparent, keys
apps/editor/src/ui/tools.tsx          Move, Frame, Rectangle, Ellipse, Line, Text, Image, Hand
apps/editor/src/ui/app.tsx            undo and redo buttons, theme in the view menu, global keys, live region
e2e/edit.spec.ts                      acceptance: draw, move, resize, undo, redo, reload; agent mid-drag; keys
e2e/a11y.spec.ts                      axe on the layers tree and the whole shell
e2e/visual.spec.ts                    screenshots of the chrome, light and dark
e2e/perf.spec.ts                      + a drag on the 5,000-node fixture
scripts/demo-m4.ts                    docs/demo/m4-*.png and m4-editing.webm
```

## Review Focus

1. **An agent changes the layer being dragged.** The drag writes `x` and `y`; the agent's fill on the same layer, and its edits elsewhere, must survive the commit (Task 3 unit, Task 10 with a real MCP client). If the agent deletes the layer mid-drag the drag ends quietly and nothing is written.
2. **A tab that lies.** A tab sends an `actor`, a path, ops for another document's nodes, or 10 MB: the actor is ignored, unknown nodes are problems, the oversize message closes the socket (Task 2).
3. **An asset that is not an image, or not there.** A hash with no file, a symlink named like a hash, a text file with a `.png` name, a `POST` from another origin or without one (Task 2).
4. **Rotated and nested layers.** Resizing a rotated layer keeps the opposite corner where it is; moving a child of a rotated frame follows the pointer; a hit test on the empty corner of a rotated layer's bounds misses (Task 4).
5. **Undo across an agent's later edit.** The person undoes a move after an agent recoloured the same layer: the position goes back, the colour stays, and the top bar says what was kept if anything was skipped (Task 3, Task 10).

---

### Task 1: Fold-ins — agent labels outside the artwork, theme pinning

**Files:** Modify `apps/editor/src/canvas.ts`, `main.tsx`, `ui/app.tsx`, `index.html`, `styles.css`. Create `apps/editor/src/theme.ts`, `apps/editor/test/theme.test.ts`, `e2e/visual.spec.ts` (first test only).

**Interfaces — produces:**

```ts
// theme.ts
export type ThemeSetting = "system" | "light" | "dark";
export function readTheme(storage?: Pick<Storage, "getItem">): ThemeSetting;       // anything unknown is "system"
export function applyTheme(setting: ThemeSetting, root?: HTMLElement): void;        // data-theme, the meta, localStorage
export function themeNow(root?: HTMLElement): ThemeName;                            // what is on screen now
// canvas Probe gains
labels: { text: string; x: number; y: number; w: number; h: number; top: string }[]; // agent labels drawn last frame, CSS px; `top`: the top-level layer they sit above
```

- [x] Test (`theme.test.ts`, with a fake storage and a detached `<html>`): unknown or missing value reads as `system`; `applyTheme("dark")` sets `data-theme="dark"` and stores `dark`; `applyTheme("system")` removes the attribute and the stored value.
- [x] Test (`e2e/visual.spec.ts` "an agent's label sits above the frame it changed, not on it"): an agent adds a rectangle inside `Home`; every entry of `__klein.labels` has `y + h <= screenRect(top).y` and does not overlap the frame's own label. Fails on M3's canvas (the label is drawn on the touched layer).
- [x] Implement: the label is placed on the label row above the top-level layer that holds what was touched, after the frame's own name (`name width + 8`); when the touched layers span several top-level layers, above the first. `themeNow` replaces the canvas's media query; the view menu (the zoom menu, renamed "View") gets a Theme group of three radio items, "System (currently light|dark)", "Light", "Dark"; `storage` events keep tabs in step.
- [x] `npm run check`, `npm run e2e`; commit `fix(editor): agent labels sit above the frame; theme setting`.

### Task 2: Host — a tab may write; assets by hash

**Files:** Modify `packages/host/src/editor.ts`. Test `packages/host/test/editor.test.ts`.

**Interfaces — produces:** the messages and routes in Global Constraints. `PERSON: Actor = { kind: "user", id: "editor", name: "You" }` exported from `editor.ts`. `result` is the Session's `TxResult`, or `UndoResult | null` for undo and redo, with `preview` and `changes` left out.

- [x] Tests, each named for its rule: `apply` from a tab commits as the person, every tab gets the `tx`, the sender gets `result` after it; a message naming another `actor` still commits as the person; bad ops answer `{ ok: false, problems }` and change nothing; `undo` takes back the person's last transaction and not the agent's later one; a 70 kB message closes the socket; `GET /asset/<key>/<hash>` gives the bytes with the image's own `Content-Type` and the security headers; unknown hash, malformed hash, unknown key, a symlink, a text file named `<hash>.png` → 404; no cookie → 401; cross `Origin` → 403; `POST /asset/<key>` with a PNG returns `{ hash }` and the file exists; `POST` with no `Origin` → 403; with text → 400; over 32 MiB → 413.
- [x] Implement; `npm run check`; commit `feat(host): a tab writes as the person; assets served and stored by hash`.

### Task 3: Core and DocClient — gestures and the preview overlay

**Files:** Modify `packages/core/src/session.ts`, `index.ts`, `apps/editor/src/doc-client.ts`. Test `packages/core/test/session.test.ts`, `apps/editor/test/doc-client.test.ts`.

**Interfaces — produces:**

```ts
// core
export interface Gesture {
  /** Replaces what the gesture would do. A dry run: no revision, no history, no event. */
  preview(ops: readonly Op[]): TxResult;
  /** Applies the last previewed ops to the document as it is now, as one transaction. Null if there were none. */
  commit(): TxResult | null;
  cancel(): void;
}
// Session gains  gesture(actor: Actor, label: string): Gesture
// doc-client.ts
export type Edit = { ok: boolean; refs?: Record<string, Id>; skipped?: number; message?: string };
export interface ClientGesture { preview(ops: readonly Op[]): boolean; commit(): Promise<Edit>; cancel(): void }
// DocClient gains
apply(label: string, ops: readonly Op[]): Promise<Edit>;
gesture(label: string): ClientGesture;         // starting one cancels any other still previewing
undo(): Promise<Edit | null>;
redo(): Promise<Edit | null>;
/** True while a gesture is previewing or waiting for its answer. */
readonly busy: boolean;
// subscribe's change gains `ids?: readonly Id[]` (what a preview touched) beside `tx`
```

`doc` is the replica with the gesture's ops applied (`openSession(base, { mint }).apply(tx, { dryRun: true }).preview`, with a counting `mint` so a previewed create keeps one id, `draft1`, `draft2`, …). When a `tx` arrives during a gesture the overlay is recomputed on the new base; if the ops no longer apply, the gesture is cancelled.

- [x] Tests (core): previews leave `rev` and `history()` alone; `commit` makes exactly one history entry and one undo step; a transaction by another actor between `preview` and `commit` is kept (its cell and the gesture's cell both hold); `cancel` then `commit` returns null.
- [x] Tests (doc-client, fake socket and `localDoc`): `preview` changes `doc` and tells subscribers the ids; `commit` sends one `apply` and `doc` keeps showing the preview until `result`; an agent `tx` mid-gesture is visible under the overlay and the committed ops are the gesture's own; a `tx` that deletes the dragged node cancels the gesture; `undo` resolves with `skipped`; `localDoc` passes the same cases.
- [x] Implement; `npm run check`; commit `feat(core,editor): Session.gesture and the DocClient preview overlay`.

### Task 4: Pure geometry

**Files:** Create `apps/editor/src/manip.ts`, `apps/editor/test/manip.test.ts`. Modify `view.ts` (`hit` tests the layer's own box through its transform).

**Interfaces — produces:**

```ts
export type Item = { id: Id; kind: Kind; x: number; y: number; w: number; h: number; rotation: number;
  /** The layer's transform (own box → page). */ transform: Mat2D; rect: Rect };
export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
export const moveOps: (items: readonly Item[], dx: number, dy: number) => Op[];       // page distance → each parent's axes
export const resizeOps: (items: readonly Item[], handle: Handle, dx: number, dy: number, keepRatio: boolean) => Op[];
export const rotateOps: (items: readonly Item[], degrees: number) => Op[];             // about the selection's centre
export const createOp: (kind: CreateKind, parent: { id: Id; transform: Mat2D } , a: Point, b: Point, name: string) => Op;
export const handles: (box: Quad) => { handle: Handle; x: number; y: number }[];       // page points
export const pickHandle: (box: Quad, p: Point, zoom: number) => { handle: Handle; rotate: boolean } | undefined; // 24 px target; rotate zone 12 px outside a corner
export const snapAngle: (degrees: number) => number;                                    // to 15°
```

- [x] Tests: move by (10, 5) on an unrotated item is `x + 10, y + 5`; inside a parent turned 90° the same page distance is `(5, -10)` in the parent; resizing `se` by (20, 10) grows `w, h`; resizing `nw` of a layer turned 30° leaves its `se` corner's page position unchanged to 1e-6 (a property test over angles and distances); a resize never gives a size under 1 (0 for a line's height); `keepRatio` holds `w / h`; resizing two items by the union's `e` handle scales both positions and widths; rotating one item changes only `rotation`; rotating two orbits their centres about the common centre; `snapAngle(52)` is 45; `createOp` with `b` up and left of `a` gives a positive size at the top-left corner, in the parent's coordinates; `pickHandle` finds a corner within 12 screen px at any zoom and the rotate zone just outside it; `hit` misses the empty corner of a rotated layer's bounds.
- [x] Implement; `npm run check`; commit `feat(editor): geometry for move, resize, rotate and create`.

### Task 5: Canvas — select, move, resize, rotate, draw

**Files:** Modify `apps/editor/src/canvas.ts`, `store.ts`, `ui/tools.tsx`, `ui/app.tsx`, `main.tsx`. Create `apps/editor/src/assets.ts`. Test `e2e/edit.spec.ts`.

**Interfaces — produces:** `UiState.tool: "move" | "frame" | "rect" | "ellipse" | "line" | "text" | "image" | "hand"`. `Probe` gains `handles: { handle: string; x: number; y: number }[]` (CSS px), `drag: string | null` and `previews: number[]` (ms per preview: dry run, evaluate, record). `createCanvas` deps gain `client: DocClient`.

Behaviour: pointer-down on a layer selects it at once; a drag past 3 px moves the selection (pointer-down on a top-level frame that has children and is not selected starts a marquee instead; its label moves it). Handles on the selection resize; just outside a corner rotates (Shift snaps to 15°); Shift keeps the ratio. A drawing tool drags out a new layer inside the frame under the first point, or on the page, selects it and returns to Move; a click without a drag makes one 100 × 100 (text: hug). The image tool opens the file chooser, uploads, and places the image at its own size (at most 400 wide). Dropping an image file on the canvas does the same. Escape cancels a drag. One preview per animation frame. Selection outlines follow rotation; a size label sits 8 px under the selection while it is resized.

- [x] Tests (`edit.spec.ts`): draw a frame with the Frame tool and three rectangles in it; drag one and it moved by the same distance; drag its `se` handle and it grew; each drag added exactly one history entry by "You"; Escape mid-drag leaves the file unchanged; an image placed with the tool is drawn (a pixel inside it is not the fill colour) and `GET /asset/...` was 200.
- [x] Implement; `npm run check`, `npm run e2e`; commit `feat(editor): select, move, resize, rotate and draw on the canvas`.

### Task 6: Undo and redo

**Files:** Modify `ui/app.tsx`, `styles.css`. Test `e2e/edit.spec.ts`.

- [x] Test: the acceptance run. After drawing a frame and three children, moving and resizing them: Ctrl+Z until the page is empty, Ctrl+Shift+Z until the file's text equals what it was before the undos; reload; the tree and the file are the same. The undo and redo buttons are disabled when there is nothing to undo or redo.
- [x] Implement: buttons in the top bar ("Undo" `Ctrl Z`, "Redo" `Ctrl Shift Z`), the keys on the document (not while a text field has focus), and a polite live region that says what was undone ("Undid: Move Card") and, if anything was skipped, how many changes were kept because something changed them since.
- [x] Commit `feat(editor): undo and redo for the person`.

### Task 7: Properties panel

**Files:** Create `apps/editor/src/expr.ts`, `color.ts`, `ui/scrub.tsx`, `ui/picker.tsx`, tests `apps/editor/test/expr.test.ts`, `color.test.ts`. Modify `ui/inspector.tsx`, `styles.css`. Test `e2e/edit.spec.ts`.

**Interfaces — produces:**

```ts
export function evaluateExpr(text: string, current: number): number | null;  // "120+8" → 128, "50%" → current / 2, "2x" → current * 2
export type Hsva = { h: number; s: number; v: number; a: number };           // h 0..360, others 0..1
export function toHsva(hex: string): Hsva;  export function toHex(c: Hsva): string;   // #RRGGBB, or #RRGGBBAA when a < 1
export function parseColor(text: string): string | null;                      // "fff", "#10362f", "10362F80"
<Scrub label value onPreview onCommit onCancel unit? min? max? step? mixed? />
<Swatch color label onPreview onCommit onCancel />
```

Sections, in this order, each only for kinds that have the property: geometry (X, Y, W, H, rotation, radius, opacity); Fill (rows of swatch + hex, opacity, remove; a plus adds `#D9D9D9`); Stroke (the same, and width); Effects (shadows: X, Y, blur, colour; layer blur); Text (content, font, size, weight, alignment, line height). Several layers selected: the fields show the shared value or "Mixed" and write to all. The swatch opens a `popover="auto"` anchored under it (`position-area` inside `@supports`, centred where anchors are missing), growing from the swatch with the `popover` spring; inside: a saturation and brightness area (`role="slider"`, arrow keys), hue and opacity as native range inputs, and a hex field.

- [x] Tests (unit): the expression and colour examples above, a round trip `toHex(toHsva(x)) === x` for 200 random colours, and that junk gives null.
- [x] Tests (e2e): typing `200` in W and pressing Enter resizes the layer and is one undo step; ArrowUp steps by 1 and Shift+ArrowUp by 10; dragging the grip 30 px adds 30 and is one undo step; the swatch opens the picker, the hex field sets the fill, Escape closes it and focus returns to the swatch; every field has an accessible name.
- [x] Implement; commit `feat(editor): properties panel with scrub fields and a colour picker`.

### Task 8: Layers — rename, reorder, reparent

**Files:** Modify `apps/editor/src/model.ts`, `ui/layers.tsx`, `styles.css`. Test `apps/editor/test/model.test.ts`, `e2e/edit.spec.ts`.

**Interfaces — produces:**

```ts
export type Drop = { parent: Id; before: Id | null; line: number; inside: boolean };   // line: the row boundary the marker sits on
/** Where a dragged row would land. `frac`: how far down row `over` the pointer is, 0..1. Undefined: not allowed. */
export function dropTarget(doc: Doc, rows: readonly Row[], dragged: readonly Id[], over: number, frac: number): Drop | undefined;
export function keyMove(doc: Doc, id: Id, key: "up" | "down" | "in" | "out"): Op | undefined;
```

The list shows the topmost layer first (reverse of paint order). A drop in the middle half of a row that can hold children goes inside it; the upper and lower quarters go before and after. A layer cannot go into itself, its own descendants, or a kind that cannot hold it.

- [x] Tests (unit): the three zones; refusing a descendant and a rectangle as parent; `keyMove` up and down among siblings, `in` to the previous sibling when it is a frame or group, `out` to after the parent.
- [x] Tests (e2e): Enter (and F2, and a double click) turns the name into a field, Enter renames, Escape restores; dragging a row above another reorders, onto a frame reparents, Escape mid-drag leaves it; Alt+ArrowUp and Alt+ArrowDown reorder, Alt+ArrowRight and Alt+ArrowLeft move in and out; Delete removes and Ctrl+Z brings back; each is announced in the live region.
- [x] Implement: pointer capture on the row, a 2 px `user.mark` line between rows or `user.tint` on the row when dropping inside, one transaction on release, a `drop` spring on the moved row (none under reduced motion). Space selects (Enter now renames). Commit `feat(editor): rename, reorder and reparent in the layers tree`.

### Task 9: Keyboard map

**Files:** Modify `apps/editor/src/canvas.ts`, `ui/app.tsx`, `ui/tools.tsx`. Test `e2e/edit.spec.ts`.

| Action | Keys |
|---|---|
| Tools | `V` move, `F` frame, `R` rectangle, `O` ellipse, `L` line, `T` text, `I` image, `H` hand |
| Create with the current drawing tool at the centre of the view | `Enter` on the canvas |
| Select | `Tab` and `Shift+Tab` cycle siblings, `Enter` goes into a frame, `Escape` goes out, then clears; `Ctrl+A` all on the page |
| Move | arrows 1, `Shift` 10 (with nothing selected they pan) |
| Resize | `Ctrl+arrows` 1, `Ctrl+Shift` 10 |
| Rotate | `Alt+ArrowLeft` and `Alt+ArrowRight` 1°, `Shift` 15° |
| Delete | `Delete` or `Backspace` |
| Undo, redo | `Ctrl+Z`, `Ctrl+Shift+Z` or `Ctrl+Y` |
| Layers | `Enter`/`F2` rename, `Space` select, `Alt+arrows` reorder and reparent, `Delete` |
| Fields | arrows step 1, `Shift` 10, `Alt` 0.1; `Enter` commits, `Escape` restores |

(`Cmd` where the platform has it.)

- [x] Test "a card is designed with the keyboard alone": no pointer event is sent; a frame and a rectangle are made, moved, resized, rotated, recoloured through the hex field, renamed, reordered and deleted, and the file shows each.
- [x] Implement; commit `feat(editor): a key path for every action`.

### Task 10: Acceptance — agent mid-drag, accessibility, visual regression, performance

**Files:** Create `e2e/a11y.spec.ts`. Modify `e2e/edit.spec.ts`, `e2e/visual.spec.ts`, `e2e/perf.spec.ts`, `package.json`, `.github/workflows/ci.yml`.

- [x] `edit.spec.ts` "an agent's change that arrives during a drag survives it": the pointer is down and has moved `Card`; an MCP client sets `Card`'s fill and adds a rectangle; the pointer is released; the file has the agent's fill, the agent's rectangle and the person's position; the person's Ctrl+Z puts the position back and leaves both of the agent's changes; the history shows the two actors.
- [x] `a11y.spec.ts`: `AxeBuilder` on the layers tree (with a row selected, a row open, a row being renamed) and on the whole shell with a layer selected and with the picker open: no violations.
- [x] `visual.spec.ts`: `toHaveScreenshot` of the whole editor with a layer selected, of the properties panel, of the layers panel, of the open picker, each in light and dark, on a fixed document, `maxDiffPixelRatio: 0.02`, animations disabled. Baselines are made on the dev machine; on CI the comparison runs only if the baseline for that platform exists.
- [x] `perf.spec.ts`: on `grid-5000.klein`, drag one layer inside a frame, and one whole top-level frame, for 240 frames with one pointer move per frame; report frame intervals (median, p95, max, frames over 18.2 ms) and `__klein.previews`; where a GPU draws, assert the median frame is under 18.2 ms (above 55 fps) and at most 5% of frames are over it. Written to `test-results/perf.json`.
- [x] Commit `test(e2e): acceptance for direct manipulation`.

### Task 11: Demo and docs

- [x] `scripts/demo-m4.ts`: a person (scripted pointer and keys) designs a small card while a scripted MCP agent builds a frame beside it. Screenshots `docs/demo/m4-1-draw-frame.png`, `m4-2-multi-select.png`, `m4-3-rotate.png`, `m4-4-picker.png`, `m4-5-layers-drag.png`, `m4-6-done.png` (was `m4-6-dark.png` before the one dark theme), and the video `m4-editing.webm`. Look at each and fix the editor until it matches the preview.
- [x] README, `GLOSSARY.md` (Gesture), architecture §2 where it now differs, this plan's Deviations with the measured numbers. Commit `docs: M4 demo and deviations`.

## Left out on purpose (M5 and later)

Snapping and smart guides, in-canvas text editing, auto-layout controls and fixed/hug/fill, copy and paste and duplicate, alignment, the command palette, accept and revert in the lane, gradients in the picker, locking, panel resizing.

## Deviations (as built)

Measured on the dev machine (Chrome 1440x900, ANGLE Vulkan on an RTX 4070 laptop GPU), `fixtures/grid-5000.klein`
(5,050 layers, 50 top-level frames, the whole page in view).

- **Drag performance.** `e2e/perf.spec.ts` "dragging on 5,000 nodes" counts only frames that previewed the drag
  (the pointer is moved more often than the screen refreshes; idle frames are left out). Two runs: one layer in a
  frame, 249 frames, median 16.7 ms (60 fps), p95 16.7 to 16.8, max 16.8, 0 frames over 18.2 ms; a whole frame of
  100 layers by its name, median 16.7 ms, p95 16.7 to 16.8, max 16.8 to 33.3, 0 to 1 frame over. Preview (dry run,
  evaluate, record) median 2.4 to 2.6 ms; paint 6.2 to 6.4 ms. The test asserts median under 18.2 ms and at most
  5% of frames over it where a GPU draws; CI (SwiftShader) only prints.
- **It did not pass at first.** The first measurement was 20 ms per preview and 8 to 10% of frames over: 13 ms
  laying out the frame's text again to evaluate it, 6 ms building the same paragraphs to record it. Fixed by a
  measure cache in the editor (`measure.ts`) and a cache of plain-colour paragraphs in `@klein/render`. The same
  change took M3's edit-to-screen median from about 47 ms to 24 ms.
- **M3's pan test is on the edge and was before M4.** "pan and zoom on 5,000 nodes" fails when 12 of 240 frames of
  the whole-page pan miss; M3 recorded 10 and it still gives 7 to 12, so it failed in roughly one full run in
  three during this milestone and passed on rerun. Not changed here; it needs either a fix for the first frames
  of a pan or an honest threshold.
- **Tab is not captured by the canvas.** The plan had Tab cycle siblings. That would trap keyboard users on the
  canvas with no way to the properties of the selected layer, so Page Down and Page Up do it and Tab always leaves.
- **The layers list keeps document order** (first child first), as in M3, not topmost first: it reads in the order
  an auto-layout frame lays out. `keyMove` returns a `Place` and `moveTo` builds the ops (and keeps a reparented
  layer where it was on the page; position only, not rotation).
- **The overlay is a queue.** Every change by the person, not only drags, is shown at once and kept over the
  replica until answered; found when ten quick key presses resized by two.
- **Picker commits per action** (each drag in the area, each slider release, each hex entry is one undo step),
  not one step per picker session: one overlay gesture cannot stay open while the canvas starts another.
- **Theme** is set with `data-theme` only; `<meta name="color-scheme">` is not touched because tokens.css sets
  `color-scheme` on `[data-theme]`.
- **Visual baselines** (`e2e/visual.spec.ts-snapshots`, 8 files, light and dark) are from the dev machine's GPU
  and the comparison is skipped on CI, where the canvas is drawn in software.
- **Small selections** show corner handles only (a side under 32 px has no middle handle) and inside the
  selection only the handle's own 8 px counts, so a small layer can still be moved.
- **Text** is edited in the properties panel (double-click a text layer to go there); typing on the canvas is M5.
  New layers are named by the highest existing number of that name plus one.
- **Test-first lapses.** `theme.ts`, `Session.gesture`, `manip.ts` and the agent-mid-drag e2e were written with
  their tests and never seen red; the rest were.
- **Not done:** gradients in the picker, pointer lock on scrub fields, auto-scroll while dragging a row, rotation
  kept on reparent, groups moved inside turned frames (each marked `shortcut:` in the code).

