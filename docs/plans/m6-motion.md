# M6 Motion: Scenes, Blocks, Timeline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** animate any property of a layer in a scene and scrub it: the same frame every time at the same `t`, in the editor, in a still and in a filmstrip an agent can look at.

**Architecture:** Two new kinds, `scene` (a child of the document, holding design layers and blocks) and `block` (a child of a scene). The sampler in core turns `(doc, scene, t)` into the same document with the animated properties replaced by their values at `t`; `evaluate` runs it for a scene, or for a node inside one, and then lays out and flattens as it always did, so nothing downstream knows about time. The editor's canvas keeps one clock: it rebuilds only the top-level layers that hold an animated node, on a frame grid (`t = frame / fps`), so playback, scrubbing and export sample the same instants. The timeline is DOM under the lane; block positions are percentages of the scene's duration. Pose-to-pose recording is a pure rewrite of the person's `set` ops into block ops before they are sent.

**Tech Stack:** as M5. No new dependency.

**Spec:** [../roadmap.md](../roadmap.md) M6; [../architecture.md](../architecture.md) §4.1, §4.5, §6, §11; [../mcp.md](../mcp.md) §5.4; [../design-system.md](../design-system.md) (Gold, canvas table, Timeline, Toast); [m5-review-comfort.md](m5-review-comfort.md) Deviations.

## Global Constraints

- Everything in the M0 to M5 plans' Global Constraints still holds.
- `evaluate(doc, target, t, env)` stays pure and deterministic; for a target with no blocks it does not depend on `t`.
- Block semantics are architecture §4.5, rule for rule. Spring: `z = 1 - b`, `0 <= b <= 0.8`; `z = 1`: `w = 9.23`; `z < 1`: `zw = 6.908`; `ease(u) = s(u) / s(1)`.
- Time is seconds. Playback and scrubbing land on `t = frame / fps`.
- A block is valid only if: `target` is a design node inside the block's own scene; `prop` is a property of the target's kind; `to` (and `from`, when given) pass that property's schema; `t1 > t0 >= 0`. Anything else is `bad-value`. `evaluate` ignores a block a file smuggled in that fails these.
- Deleting a node deletes the blocks that target it, in the same transaction.
- Filmstrip limits: at most 24 frames; `max_px` at most 2048 on the long edge (as stills); `MAX_STILL_SIDE` still caps the sheet. Read-only; nothing new is served over HTTP or the WebSocket.
- Gold is time: playhead, blocks, timecode, record. Ultramarine is the person (the selected block's ring). Tokens from `@klein/tokens` only.
- `prefers-reduced-motion` stills the editor's own chrome; it never stops or changes a scene's playback.
- New surfaces pass axe with zero violations and have baselines in light and dark.
- Tests start and stop their own daemons and browsers.

## File Structure

```
packages/core/src/schema.ts        scene and block in PROPS, DEFAULTS, CHILD_KINDS; EASE
packages/core/src/motion.ts        ease, mix, valueAt, blockIssues, sampleScene (new)
packages/core/src/apply.ts         block checks, $ref in target, delete takes blocks with it, copy remaps targets
packages/core/src/evaluate.ts      scenes; sampling for a scene and for a node inside one
packages/core/src/layout.ts        a scene is a top, like a page's child
packages/render/src/paint.ts       scene background in toPng; toSheet (contact sheet)
packages/host/src/still.ts         renderStill takes t; renderFilmstrip
packages/host/src/tools.ts         klein_render_filmstrip; t on klein_render_image; motion notes; scene delete asks
apps/editor/src/motion.ts          pure: tracksOf, recordOps, staggerOps, splitLinesOps, retime (new)
apps/editor/src/labels.ts          PROP_LABELS: one human name per property (new)
apps/editor/src/canvas.ts          a scene as the page shown; clock: seek, play, pause, loop
apps/editor/src/ui/timeline.tsx    the sheet: transport, ruler, tracks, blocks (new)
apps/editor/src/ui/inspector.tsx   a block's and a scene's properties; values at the playhead
apps/editor/src/ui/lane.tsx        kept list uses PROP_LABELS
e2e/motion.spec.ts                 timeline, determinism, agent stagger + filmstrip, playback fps (new)
scripts/demo-m6.ts                 docs/demo/m6-*.png and m6-motion.webm (new)
```

## Review Focus

1. **A block a file smuggled in** (bad target, a `to` of the wrong type, `t1 <= t0`): `evaluate` must ignore it, not throw or paint garbage (Task 1).
2. **Spring overshoot out of range**: opacity past 1, a width below 0, a colour channel past 255 are clamped to the property's range (Task 1).
3. **A slide on a child of an auto-layout frame**, whose x and y layout ignores: a block on them moves the child by the difference from its rest value (Task 2).
4. **Deleting or copying what blocks point at**: no orphan block is left by a delete; a copied scene's blocks point at the copies (Task 1).
5. **Scrubbing past the ends and playing a scene whose duration changes under it**: the playhead clamps to `[0, duration]` (Task 5).

---

### Task 1: Core — kinds, sampler, validation

**Files:** Create `packages/core/src/motion.ts`, `test/motion.test.ts`, `test/motion.property.test.ts`. Modify `schema.ts`, `types.ts`, `apply.ts`, `index.ts`. Test also `test/apply.test.ts`.

**Interfaces — produces:**

```ts
// schema: scene { w, h, duration, fps, background } defaults 1920, 1080, 5, 60, "#FFFFFF"
//         block { target, prop, from, to, t0, t1, ease } defaults t0 0, t1 0.5, ease "linear"
export type Ease = "linear" | { cubic: [number, number, number, number] } | { spring: { bounce: number } };
export function ease(e: Ease, u: number): number;                  // u in 0..1; ease(e, 1) === 1
export function mix(a: unknown, b: unknown, e: number): unknown;    // §4.5 interpolation; what cannot mix is b
export type Span = { from?: unknown; to: unknown; t0: number; t1: number; ease: Ease };
export function valueAt(spans: readonly Span[], rest: unknown, t: number): unknown; // spans sorted by (t0, order)
export function blockIssues(nodes: ReadonlyMap<Id, Node>, block: Node): { path: string; message: string }[];
export type Track = { target: Id; prop: string; blocks: readonly Node[] };           // valid blocks only, sorted
export function tracksOf(doc: Doc, scene: Id): readonly Track[];                      // memoised per doc
/** The scene's subtree with animated properties at their values at t. `shift`: how far an auto-layout child moved. */
export function sampleScene(doc: Doc, scene: Id, t: number): { doc: Doc; shift: ReadonlyMap<Id, { x: number; y: number }> };
```

- [x] Unit tests (red first), one per rule of §4.5: before the first block with and without `from`; inside a block; after `t1` holds `to`; a later block takes over at its `t0` with no blending; a block without `from` starts from the value the earlier ones give at its `t0`; equal `t0` is decided by order. Interpolation: numbers, vectors, colours in linear light (`#000000` to `#FFFFFF` at 0.5 is `#BCBCBCFF`), paint lists stop by stop, unequal lists and strings switch. Easing: linear; cubic `[0.42,0,0.58,1]` at 0.5 is 0.5; spring `b = 0` at `u = 0.25` is `0.672 ± 0.001` and at 1 is exactly 1; `b = 0.5` overshoots past 1 and ends on exactly 1; out-of-range results are clamped to the schema.
- [x] Property tests (fast-check): **continuity** (for random spans, the value at a block's `t0` equals its start, and with no later-starting block before `t1`, the value at `t1` is `to`; a block without `from` is continuous at `t0` from the left); **determinism** (`sampleScene` twice gives deeply equal documents; sampling at other times in between changes nothing).
- [x] Apply tests: a valid block is created; each invalid field is `bad-value`; `"$title"` in `target` resolves; deleting a target deletes its blocks and undo restores both; copying a scene points the copies' blocks at the copies; a block cannot be put on a page (`bad-parent`).
- [x] Implement; `npm run check`; commit `feat(core): scenes, blocks and the block sampler`.

### Task 2: Core — evaluate a scene

**Files:** Modify `evaluate.ts`, `layout.ts`, `lint.ts` (nothing if it passes). Test `test/evaluate.test.ts`, `test/evaluate.property.test.ts`.

- `evaluate` of a scene: size `w × h`, `duration`, `fps`, `background` from its properties; layers are its design children, sampled at `t`. `evaluate` of a node inside a scene samples that scene at `t` too. Blocks and scenes draw no layer of their own.
- A child of an auto-layout frame with a block on `x` or `y` is moved by `value - rest`.
- [x] Tests (red first): a title with opacity 0→1 and y 40→0 over 0..0.5 has opacity 0 at `t = 0`, 1 and y 0 at `t = 1`, and between them at 0.25; two overlapping blocks on one property give the values §4.5 says at five times; an auto-layout child slides; a smuggled invalid block is ignored; property: `evaluate` at the same `t` is deeply equal, and a scene with no blocks does not depend on `t`.
- [x] Implement; commit `feat(core): evaluate samples a scene at t`.

### Task 3: Filmstrip and stills at a time

**Files:** Modify `packages/render/src/paint.ts`, `packages/host/src/still.ts`, `tools.ts`, `packages/mcp` docs strings if any. Test `packages/host/test/still.test.ts`, `tools.test.ts`, `packages/mcp/test/mcp.test.ts`.

```ts
// render
toSheet(frames: readonly ResolvedScene[], labels: readonly string[], columns: number, scale: number): Uint8Array;
// host
export const MAX_FILMSTRIP_FRAMES = 24;
renderStill(doc, target, { ..., t?: number })
renderFilmstrip(doc, scene, { assetsDir, times: number[], columns?: number, maxSide?: number }): Promise<Uint8Array>
// tool
klein_render_filmstrip in: { doc, scene, frames? (2..24, default 8), times? (1..24 numbers), columns? (1..12), max_px? }
                       out: { times, duration, fps, rev, width, height } + image/png
klein_render_image gains t (seconds; only for a scene or a node inside one)
```

Default times are `i * duration / (frames - 1)`, so the first frame is the start and the last the end; given `times` are clamped to `[0, duration]`. The sheet is a grid of frames with the time (`0.50 s`) under each.

- [x] Tests (red first): the sheet's size for 8 frames in 4 columns; two frames at different `t` differ in pixels and the same `t` twice is byte-identical; 25 times is refused, a page as `scene` is refused, `max_px` above 2048 is refused; `klein_render_image` with `t` on a scene matches the filmstrip's frame for that time; deleting a scene with a tab attached asks first; tool definitions stay under 5,000 tokens.
- [x] Implement; commit `feat(host): klein_render_filmstrip; stills of a scene at t`.

### Task 4: Fold-ins from M5 review

**Files:** Create `apps/editor/src/labels.ts`. Modify `ui/lane.tsx`, `styles.css`, `e2e/review.spec.ts`, `e2e/visual.spec.ts`.

- `PROP_LABELS: Record<string, string>` with the properties panel's names in lower case (`x` and `y` are "position", `fills` "fill", `w` "width", …); `propLabel(prop)` falls back to the key. The lane's kept list and the timeline's track labels use it.
- While a chip's menu is open the toast moves to the top of the canvas, under the toolbar: `.ed:has(.k-chip[data-state="open"]) .ed-notice`.
- [x] e2e (red first): after a revert that kept something, the kept row reads "Packing · position", and with the menu open the toast's box and the menu's box do not intersect and both are in the viewport; a baseline of the two together.
- [x] Commit `fix(editor): kept list names properties as the panel does; the toast clears the chip menu`.

### Task 5: Editor — a scene on the canvas, one clock

**Files:** Modify `apps/editor/src/canvas.ts`, `store.ts`, `model.ts` (rows leave blocks out), `ui/app.tsx`, `ui/layers.tsx`, `actions.ts`, `doc-client.ts` and `packages/host/src/editor.ts` (editor state gains `scene`, `t`, `playing`).

```ts
// store
t: number; playing: boolean; loop: boolean; recording: boolean; block: Id | null;
// canvas
onTime: (t: number) => void;     // every frame of playback and every seek
probe.t: number; probe.playing: boolean; probe.frames: number[];  // ms between painted playback frames
```

- When the page shown is a scene: its backdrop (`background`, `w × h`) is drawn under its layers; each top is evaluated at the clock's `t`; a change of `t` rebuilds only tops holding a block's target; while playing the drawing is clipped to the scene.
- The clock: `store.t` is the playhead when paused; setting `playing` starts from it; each animation frame `t = floor(elapsed * fps) / fps`; at the end it loops or stops on `duration`. `t` is clamped to `[0, duration]`.
- "New scene" action (Edit group), listed with the pages; Space plays and pauses when a scene is shown.
- [x] e2e (red first, in `motion.spec.ts`): an agent-made scene is listed and shown; seeking to 0.25 s, away, and back gives byte-identical canvas pixels; Space plays and the probe's `t` advances and stops at `duration`; with reduced motion emulated it still plays.
- [x] Commit `feat(editor): scenes on the canvas; play, pause, loop, seek`.

### Task 6: Editor — the timeline sheet

**Files:** Create `apps/editor/src/motion.ts`, `test/motion.test.ts`, `ui/timeline.tsx`. Modify `ui/app.tsx`, `ui/inspector.tsx`, `styles.css`.

```ts
export type Row = { target: Id; name: string; prop: string; label: string; blocks: readonly Node[] };
export function timelineRows(doc: Doc, scene: Id): Row[];                 // by target in layer order, then property
export const snapTime = (t: number, fps: number) => number;               // to the frame grid
/** Moves or trims a block by dt, staying inside [0, duration] and at least one frame long. */
export function retime(block: Node, how: "move" | "start" | "end", dt: number, scene: { duration: number; fps: number }): Op[];
```

- Sheet under the lane, only while a scene is shown: header 36 (scene name, to start, play/pause, loop, timecode in `time.text` mono, fps, record, Stagger); a 248 label column; ruler 24 (a `role="slider"`: Left/Right one frame, Shift one second, Home/End; press or drag scrubs 1:1); tracks 28 on `surface.sunken`; blocks 20 high in `blockFill`, selected with a 2px inset ultramarine 700 ring and trim handles.
- A block: drag moves, its ends trim, one gesture each; keys: arrows move between blocks, Alt+Left/Right nudge a frame, `[` and `]` trim to the playhead, Delete removes, Enter selects it into the properties panel (start, end, ease: Linear / Ease out / Ease in-out / Spring with bounce; from and to when numbers).
- [x] Unit tests (red first) for `timelineRows`, `snapTime`, `retime` (clamps at 0 and at duration; never shorter than a frame).
- [x] e2e (red first): tracks list one row per target and property; dragging a block's body changes `t0` and `t1` by the same amount in one undo step; dragging its end changes only `t1`; the ruler scrubs by pointer and by keys; axe is clean; baselines light and dark.
- [x] Commit `feat(editor): timeline sheet`.

### Task 7: Pose-to-pose recording and the stagger preset

**Files:** Modify `apps/editor/src/motion.ts`, `test/motion.test.ts`, `main.tsx` (the client is wrapped), `ui/timeline.tsx`, `actions.ts`.

```ts
/** The person's ops as they should be written at the playhead: a set on an animated property, or any set while recording, becomes a pose at t. */
export function recordOps(doc: Doc, scene: Id, t: number, recording: boolean, ops: readonly Op[]): Op[];
/** Opacity 0→1 and y +24→0 with a spring, each target 0.06 s after the one before. */
export function staggerOps(doc: Doc, scene: Id, targets: readonly Id[], t0: number): Op[];
/** A text of several lines as a column of one-line texts in its place; refs $line0… */
export function splitLinesOps(node: Node, box: Rect, lines: readonly { text: string }[]): { ops: Op[]; refs: TempRef[] };
export function recording(client: DocClient, at: () => { scene: Id | null; t: number; recording: boolean }): DocClient;
```

A pose at `t` for `(node, prop)`: a block ending within half a frame of `t` gets its `to` set; before the first block, its `from` or the rest value is set; inside a block, the block is split at `t`; otherwise a new block runs from the end of the latest earlier block (or 0) to `t` with `{spring:{bounce:0}}`. At `t = 0` with no blocks the rest value is set.

- [x] Unit tests (red first) for each case above; stagger of five targets gives ten blocks with starts 0, 0.06 … 0.24; a three-line text splits into three texts.
- [x] e2e: with Record on at 1 s, moving a layer on the canvas makes one block; scrubbing to 0 shows it where it was and to 1 s where it was put. Stagger on a frame's five children makes ten blocks in one undo step.
- [x] Commit `feat(editor): pose-to-pose recording; stagger preset`.

### Task 8: Acceptance, performance, demo, docs

- [x] `e2e/motion.spec.ts`: a real MCP client adds a staggered entrance to five list items in one `klein_apply` and reads `klein_render_filmstrip`: frames at the start differ from the end, and item 5 is still hidden when item 1 is visible. Playback of `fixtures/motion-launch.klein` (a title, five list items, about 300 layers) at 1080p: median and p95 frame interval printed; 60 fps held locally, numbers only on CI.
- [x] `scripts/demo-m6.ts` → `docs/demo/m6-*.png`, `m6-motion.webm`; look at each.
- [x] README, GLOSSARY, architecture §4.5/§6, mcp.md as built; Deviations below.

## Performance (measured)

`npx playwright test e2e/perf.spec.ts --workers=1`, run twice on 2026-12-17 at `12687e1` (and twice before it at
`b446660`, with the same numbers), on the RTX 4070 laptop GPU with nothing else running (`pgrep -f "$KLEIN_CI_WAIT_FOR"`
found nothing), real Chrome through ANGLE on Vulkan, 1440 × 900. Times are frame intervals in ms; the budget is
16.7 at 60 fps, and a frame "over" is one past 20 ms (18.2 for a drag).

| Test | Run | Median | p95 | Max | Over budget |
|---|---|---|---|---|---|
| Playback, 300 moving layers, 6 s scene at 60 fps | 1 | 16.7 | 16.7 | 33.4 | 2 of 357 |
| | 2 | 16.7 | 16.8 | 383.4 | 2 of 336 |
| Drag one layer in a frame, 5,050 layers | 1 | 16.7 | 16.8 | 16.8 | 0 of 249 |
| | 2 | 16.7 | 16.7 | 16.8 | 0 of 249 |
| Drag a whole top-level frame, 5,050 layers | 1 | 16.7 | 16.8 | 16.8 | 0 of 249 |
| | 2 | 16.7 | 16.8 | 16.8 | 0 of 249 |
| Pan the whole page | 1 | 16.7 | 16.7 | 16.8 | 0 of 240 |
| | 2 | 16.7 | 16.8 | 16.8 | 0 of 240 |
| Zoom the whole page | 1 | 16.7 | 16.8 | 49.9 | 1 of 240 |
| | 2 | 16.7 | 16.8 | 33.4 | 1 of 240 |
| Pan zoomed in | 1 | 16.7 | 16.8 | 16.8 | 0 of 240 |
| | 2 | 16.7 | 16.8 | 16.8 | 0 of 240 |

So playback holds 60 fps at the median and at p95. A drag preview takes 2.1 to 2.3 ms at the median (p95 2.7 to
3.1); playback paints in 2.6 to 2.7 ms at the median. The 5,050-layer page opens in 926 to 945 ms.

The late frames, explained:
- Playback drops one or two frames in every run, always at the same places: frame 2, as playback starts, and frame
  150 or 151, which is t = 2.5 s, where all twelve "Turn" blocks start at once. Four more playback-only runs gave
  1 or 2 late frames each, at the same indices, of 33 to 50 ms.
- Run 2's 383 ms frame was one paint of 368 ms. It did not come back in the four runs after it, so it is
  counted here and not explained: something on the machine, not a pattern in the editor.
- The one late zoom frame is frame 33 in every run: the hitch the M3 plan describes, where the zoom pauses and the
  kept pixels are drawn again at the new scale.

The playback report now lists its late frames (`late`, frame index and ms), as the pan report does.

## Left out on purpose

Stage, device and camera (M7); video export (M8); instances and variables in scenes; keyframe diamonds in the layer tree; timeline zoom and the draggable sheet edge; blending between overlapping blocks (the spec says there is none); an `orphan-block` lint; per-glyph text animation.

## Deviations (as built)

**Core**
- A block on `x` or `y` of an auto-layout child is an offset from where the layout puts it (`value - rest value`).
- A spring that overshoots outside what the property's schema allows falls back to plain clamped progress for that block.
- Only values under a `color` key are mixed as colours.
- A scene's children are laid out like a page's: each by itself; `fill` has nothing to fill.
- No format version bump: `scene` and `block` are new kinds, nothing old changed meaning.
- Blocks are checked when written, not when a file is parsed; reading ignores a block that is not valid. No `orphan-block` lint.

**Host and MCP**
- `klein_render_filmstrip` defaults to `max_px` 1600 and returns `width` and `height`.
- `klein_render_image` refuses `t` for anything not in a scene.
- `klein_get_editor_state` does not report the playhead or the scene's time.

**Editor**
- Space is play and pause on a tap, and still pans on a hold and drag.
- The timeline's rows are a list of buttons with arrow-key movement between them, not an ARIA grid. The ruler is a native range input counting frames; its thumb is the playhead's head.
- The timecode is `mm:ss.cc`. There is no snap toggle (everything is on the frame grid), no zoom, and the sheet is a fixed 208 px: no dragging its edge, no collapse, no flick.
- A block's trim handles are 8 px wide (16 px for a coarse pointer), not 24: wider handles would leave a short block nothing to move it by.
- A block's `from` and `to` are edited in the panel only when they are numbers; anything else says where it comes from and is changed by posing.
- The properties panel shows a layer as it is at the playhead; with Record off, a change to an animated property changes where it rests and may not show at that time.
- Record leaves alone anything that is not a number or a list of paints (words, modes, names), and the scene's own settings.
- A pose exactly on a block's start or end changes that block (the plan said "within half a frame"; the playhead is always on a frame, so exact is the same thing).
- `splitLinesOps(doc, id)` splits at typed line breaks only, and needs no measured lines; a wrapped line stays one layer.
- `recording(client, at)` takes `() => { scene, t } | null`.
- Stagger is a command in the palette ("Stagger in"), not a button; it starts at the playhead and may run past the scene's end.
- No block can be made by hand on an empty track except by Record or Stagger.

**Tests and demo**
- The playback fixture is built by the test through MCP (12 cards, 300 layers, all moving), not kept as `fixtures/motion-launch.klein`.
- No headless Claude Code run: it would spend the owner's usage, which had just run out once. The agent acceptance test uses a real MCP client over stdio.
- Test-first lapses: the Task 5 e2e and the scene determinism property were first seen failing after the code existed (by stashing it); the Task 6 and 7 e2e were written before the UI but not run red.
