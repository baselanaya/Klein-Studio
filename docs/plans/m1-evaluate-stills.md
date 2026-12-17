# M1 Evaluate and Headless Stills Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `klein render file.klein --node <id> -o out.png` draws a designed frame with no browser, and `klein check` reports layout problems.

**Architecture:** `@klein/core` stays pure and gains the remaining static kinds, the `copy` op, layout (Yoga), `evaluate` (document → flat `ResolvedScene`) and `lint`. A new `@klein/render` turns a `ResolvedScene` into pixels with CanvasKit, or into SVG text, and measures text with the bundled fonts; it has no Node imports. A new `@klein/host` (Node only) loads CanvasKit and the fonts, owns the asset store, and offers `renderStill` and `check`, which the CLI calls.

**Tech Stack:** as M0, plus `yoga-layout` 3.2.1 (in core) and `canvaskit-wasm` 0.42.0 (types in render, runtime in host), both pinned exactly.

**Spec:** [../architecture.md](../architecture.md) §3, §4.3, §4.6, §5, §6, §10 (security), §11, §12; [../roadmap.md](../roadmap.md) M1.

## Global Constraints

- Everything in the M0 plan's Global Constraints still holds (sources run directly, `.ts` import extensions, sparse props, immutable values, one public `index.ts` per package).
- `packages/core/src` and `packages/render/src` import no Node built-ins (Biome `noNodejsModules`). `core` imports only `zod`, `fractional-indexing`, `yoga-layout`. `render` imports `@klein/core` and the types of `canvaskit-wasm`. `host` imports `@klein/core`, `@klein/render`, `canvaskit-wasm` and Node. The CLI imports `@klein/host` and `@klein/core`.
- Fonts: only the bundled families are ever used, never system fonts. Bundled: Hanken Grotesk (variable, 100–900) and Commit Mono (400, 700), in `packages/render/fonts/` with each family's OFL licence text beside it. The default family is `Hanken Grotesk`; an unknown family falls back to it and raises lint `missing-font`.
- Golden PNGs match byte for byte. No tolerance, ever. A mismatch writes `<name>.actual.png` beside the golden and fails.
- Assets are files named `<sha256>.<png|jpg|webp>` in `<file>.klein.assets/`. A document names an asset only by its 64-character lower-case hex hash.
- Limits: image side at most 8192 px, image file at most 32 MiB, still at most 16384 px on a side after scaling.
- Kinds after M1: `document`, `page`, `frame`, `rect`, `ellipse`, `line`, `path`, `image`, `text`, `group`. Design kinds are all but the first two. `CHILD_KINDS`: document → page; page, frame, group → every design kind; the rest have no children.
- Colours in a `ResolvedScene` are `#RRGGBBAA`, upper case.
- Padding is `[top, right, bottom, left]`.
- A known-limit shortcut is marked `// shortcut: <limit>, <when to upgrade>`.

### Decisions folded in from the M0 review

- **Text defaults to hug.** `DEFAULTS.text` has `w: "hug"`, `h: "hug"` (other kinds keep 100×100), and `fills: [{kind:"solid",color:"#000000"}]` so a new text node is visible. A text node with a fixed `w` wraps at it.
- **`rename` is not added.** Nothing in M1 needs it. It belongs with the MCP tools in M2 (a `name` field on `set`).

### Layout rules (the contract `layout.test.ts` pins)

- A frame with `layout: "row" | "column"` is a flex container: `gap`, `padding`, `mainAlign` (`start | center | end | space-between` → justify-content), `crossAlign` (`start | center | end` → align-items; there is no `stretch`, a child stretches by being `fill`).
- A child's size on an axis: a number is fixed and never shrinks; `fill` on the main axis is `flex: 1 1 0`, on the cross axis `align-self: stretch`; `hug` is its content size.
- `hug` is the full content size whatever space there is (as in Figma): hug text is one line per paragraph, and to wrap it needs a fixed or `fill` width.
- Content size: text is measured through `env.text` (rounded up to whole pixels); an image is its asset's natural size; an auto-layout frame is what its children need; a frame with `layout: "none"` and a group reach from their origin to their children's far edges (`max(x + w)`, `max(y + h)`, rotation ignored); other shapes are 0.
- In a frame with `layout: "none"`, in a group and on a page, children sit at their `x`, `y`; `fill` is the parent's size. Where the parent's own size on that axis is `hug`, `fill` acts as `hug`.
- A group has no size of its own: always hug. Invisible nodes take no space and are not drawn.
- `x` and `y` are ignored for children of an auto-layout frame. `rotation` (degrees, clockwise, about the box centre) never affects layout.
- Yoga's default pixel rounding stays on.

## Review Focus

1. A `.klein` file whose asset reference is not a hash (`"../../etc/passwd"`), or whose `.assets` folder holds a symlink pointing outside: nothing outside the folder is ever read. (Tasks 1 and 8)
2. A tiny image file whose header claims 60000×60000, or a frame with `w: 1e9`: refused with a message, no huge allocation. (Task 8)
3. A file in `.assets` that is not an image (wrong signature), or whose bytes do not hash to its name: treated as missing, lint `missing-asset`, nothing decoded. (Tasks 5 and 8)
4. Text that is empty, one unbreakable word wider than its box, or has a font family that is not bundled: renders (fallback font), no crash, lint says so. (Tasks 5 and 6)
5. `klein render` on a node id that does not exist, on the document node, or on an empty page: exit 1 with a one-line message, no stack trace, no file written. (Task 9)

---

### Task 1: Remaining kinds and paint properties

**Files:**
- Modify: `packages/core/src/types.ts` (`Kind`), `packages/core/src/schema.ts`, `packages/core/src/index.ts`
- Test: `packages/core/test/schema.test.ts`

**Interfaces:**
- Produces: `Paint`, `Shadow` (types inferred from the schemas), exported from core:

```ts
type Stop = { at: number; color: string };                       // at in 0..1
type Paint =
  | { kind: "solid"; color: string }
  | { kind: "linear"; from: [number, number]; to: [number, number]; stops: Stop[] }   // unit box: 0..1 across the node
  | { kind: "radial"; center: [number, number]; radius: number; stops: Stop[] }       // unit box
  | { kind: "image"; asset: string; fit: "cover" | "contain" | "stretch" };           // asset: /^[0-9a-f]{64}$/
type Shadow = { x: number; y: number; blur: number; color: string };
```

Property table (all optional, defaults in `DEFAULTS`):

| Group | Props (default) | Kinds |
|---|---|---|
| box | `x` 0, `y` 0, `w` 100, `h` 100, `rotation` 0, `opacity` 1, `visible` true | all design kinds; group has no `w`, `h` |
| look | `fills` [], `strokes` [] (same `Paint` list), `strokeWidth` 1, `shadows` [], `blur` 0 | frame, rect, ellipse, line, path, image |
| frame | `radius` 0, `clip` false, `layout` none, `gap` 0, `padding` [0,0,0,0], `mainAlign` start (`start | center | end | space-between`), `crossAlign` start (`start | center | end`) | frame |
| rect, image | `radius` 0; image adds `asset` (hash; no default, absent means none) and `fit` cover | |
| line | drawn along the top edge of its box; `h` defaults to 0, `strokes` to solid `#000000` | |
| path | `d` `""`: SVG path data in the node's own coordinates, at most 100 000 characters, only the characters `MmLlHhVvCcSsQqTtAaZz0-9eE+-.,` and whitespace | |
| text | box + `fills`; `content` `""`, `size` 16, `weight` 400, `font` `"Hanken Grotesk"`, `align` left (`left | center | right`), `lineHeight` 1.3 (a multiple of `size`, > 0); `w`, `h` default `hug` | |

- [ ] **Step 1: Write the failing tests** in `schema.test.ts`: each new kind accepts its props and rejects another kind's (`ellipse` has no `radius`; `group` has no `w`); gradient with one stop is `bad-value`; `asset: "../../etc/passwd"` is `bad-value` on an image node and inside an image fill; `d: "M0 0<script>"` is `bad-value`; `DEFAULTS.text.w === "hug"`; `CHILD_KINDS.group` contains `"text"` and `CHILD_KINDS.rect` is empty.
- [ ] **Step 2: Run** `npx vitest run packages/core/test/schema.test.ts` — FAIL.
- [ ] **Step 3: Implement** the table above. Fix any M0 test that relied on text being 100×100.
- [ ] **Step 4: Run** `npm run check` — PASS.
- [ ] **Step 5: Commit** `feat(core): remaining static kinds, paints, strokes, shadows`.

### Task 2: `copy` op

**Files:**
- Modify: `packages/core/src/apply.ts`
- Test: `packages/core/test/apply.test.ts`

**Interfaces:**
- Produces: `Op` gains `{ op: "copy"; id: Id | TempRef; ref?: TempRef; at: Place }`. It lowers to resolved `create`s (new ids from `mint`, same kinds, names, props and child order keys), so undo, history and relay need nothing new. `ref` names the copy's root.

- [ ] **Step 1: Write the failing tests:** copying `n_home` to the same page gives a second frame with two children whose props equal the originals and whose ids are new; `changes` are three `created`; the inverse removes exactly them (document serializes to the original bytes); `ref` resolves and a later `set` on it works; copying into the copy source's own subtree works (a snapshot is copied, no endless loop); copying the document, or a page into a frame, is `bad-parent`; unknown id is `unknown-node`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** in `applyBatch` beside `create`, snapshotting the subtree before the first create. **Step 4:** `npm run check` — PASS.
- [ ] **Step 5: Commit** `feat(core): copy op`.

### Task 3: Layout

**Files:**
- Create: `packages/core/src/scene.ts` (types only), `packages/core/src/layout.ts`, `packages/core/test/env.ts` (fake `Env`)
- Test: `packages/core/test/layout.test.ts`

**Interfaces:**
- Produces, in `scene.ts` (exported from core):

```ts
export type Rect = { x: number; y: number; w: number; h: number };
export interface TextRun { content: string; font: string; size: number; weight: number; align: "left" | "center" | "right"; lineHeight: number }
export interface LineBox { text: string; x: number; baseline: number; w: number }   // relative to the text box
export interface TextMeasurer {
  readonly families: readonly string[];
  measure(run: TextRun, maxWidth: number | null): { w: number; h: number; lines: LineBox[] };  // null: one line per paragraph
}
export interface AssetInfo { size(hash: string): { w: number; h: number } | null }
export interface Env { text: TextMeasurer; assets: AssetInfo }
```

- Produces, internal: `layout(doc: Doc, target: Id, env: Env): ReadonlyMap<Id, Rect>` — every visible node at or under `target`, each box relative to its parent's box (the target's own box is at 0,0). `propsOf(node): AnyProps` (in `schema.ts`) — the node's props over its kind's defaults, typed from the property table.
- `test/env.ts`: `fakeEnv` — every character advances `size / 2`, a line is `size * lineHeight` high, greedy wrap at spaces, families `["Hanken Grotesk"]`, `assets.size` answers from a small table.

- [ ] **Step 1: Write the failing tests.** The acceptance case, with the numbers worked by hand in comments: frame 390×844, `layout: column`, `padding: [16,16,16,16]`, `gap: 12`; children A rect `w: fill, h: 100`; T text `"Hello"` (hug; 5 × 8 = 40 wide, ⌈16 × 1.3⌉ = 21 high); C rect `w: 50, h: fill` → A `{16,16,358,100}`, T `{16,128,40,21}`, C `{16,161,50,667}`. Also: a row with `mainAlign: space-between` and `crossAlign: center`; a hug column frame equals padding + children + gaps; nested auto-layout; text with fixed `w` wraps and its hug height grows; `fill` text in a column wraps at the inner width; `layout: none` children at `x`,`y` with `fill` = parent size; hug `none` frame and group reach their children's far edges; invisible child takes no space; image hug uses the asset size.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** following the layout rules above. One Yoga tree per auto-layout frame, holding just that frame and its children; each child is a leaf with a measure function that reports its own size (a nested auto-layout frame runs its own tree, memoised per decided size), so `hug` is never squeezed by the space available. `layout: none` frames, groups and pages place their children by arithmetic. Free every Yoga node.
- [ ] **Step 4:** `npm run check` — PASS. **Step 5: Commit** `feat(core): auto-layout through Yoga`.

### Task 4: `evaluate`

**Files:**
- Create: `packages/core/src/evaluate.ts`
- Modify: `packages/core/src/scene.ts`, `packages/core/src/index.ts`
- Test: `packages/core/test/evaluate.test.ts`, `packages/core/test/evaluate.property.test.ts`

**Interfaces:**
- Produces:

```ts
export type Mat2D = readonly [number, number, number, number, number, number]; // x' = a·x + c·y + e, y' = b·x + d·y + f
export interface Clip { transform: Mat2D; w: number; h: number; radius: number }
export interface ResolvedStyle { fills: readonly Paint[]; strokes: readonly Paint[]; strokeWidth: number; radius: number; shadows: readonly Shadow[]; blur: number }
export interface ResolvedText extends TextRun { lines: readonly LineBox[] }
export interface ResolvedLayer {
  addr: Id; source: Id;                       // equal until instances exist (M9)
  kind: "rect" | "ellipse" | "line" | "path" | "text";
  transform: Mat2D; size: { w: number; h: number };   // local box is 0,0,w,h
  rect: Rect;                                 // bounds in scene space
  clips: readonly Clip[];                     // outermost first; empty = unclipped
  opacity: number; style: ResolvedStyle; text?: ResolvedText; path?: string;
}
export interface ResolvedScene { size: { w: number; h: number }; t: number; duration: number; fps: number; background: string; stage: null; layers: readonly ResolvedLayer[] }
export function evaluate(doc: Doc, target: Id, t: number, env: Env): ResolvedScene;   // throws on an unknown or document target
```

Rules: layers are in paint order (parent before children, siblings by order). Frames and images are `rect` layers (an image's fill is its asset); groups make no layer. A design-node target is drawn at the origin without its own `x`, `y`, `rotation`; the scene is its box. A page target's scene is the bounds of its layers, shifted so the top-left is 0,0. `background` is `#00000000`; `duration` and `fps` are 0. Opacity multiplies down the tree. A frame with `clip` adds a `Clip` (its box and radius) to every descendant. Text layers carry the lines measured at the final box width.

- [ ] **Step 1: Write the failing tests:** paint order; a child of a rotated frame has the composed transform (90° case checked by hand); clip list on a grandchild; opacity product; page bounds with a child at negative `x`; image node → `rect` layer with an image fill; text lines present; unknown target throws. Properties (fast-check, random trees from `test/intents.ts` extended with the new kinds and sizing): `evaluate` twice gives deep-equal scenes and does not depend on `t`; every hug auto-layout frame's box contains its visible children's boxes; every hug `none` frame and group contains its children's boxes when their `x`, `y` are ≥ 0.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4:** `npm run check` — PASS.
- [ ] **Step 5: Commit** `feat(core): evaluate pages and frames to a resolved scene`.

### Task 5: `lint`

**Files:**
- Create: `packages/core/src/lint.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/test/lint.test.ts`

**Interfaces:**
- Produces:

```ts
export type LintCode = "overflow" | "clipped-text" | "overlap" | "missing-font" | "missing-asset";
export type LintIssue = { code: LintCode; id: Id; message: string; rect: Rect };
export function lint(doc: Doc, target: Id, env: Env): readonly LintIssue[];
```

Rules (0.5 px slack): `overflow` — a layer's bounds reach outside the bounds of its nearest frame ancestor (within the target); `clipped-text` — a text box is lower than its lines need, or a line is wider than the box; `overlap` — two text layers' bounds intersect; `missing-font` — a text's `font` is not in `env.text.families`; `missing-asset` — an image node or image fill whose asset `env.assets.size` does not know. One issue per node per code; order follows paint order.

- [ ] **Step 1: Write the failing tests:** one per code, each with a clean counterpart; the acceptance case (a text node wider than its 390-wide parent frame → `overflow` naming the text's id).
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4:** `npm run check` — PASS.
- [ ] **Step 5: Commit** `feat(core): lint for overflow, clipped text, overlap, missing font and asset`.

### Task 6: Fonts, text measurer and the 2D painter

**Files:**
- Create: `packages/render/package.json`, `packages/render/src/index.ts`, `packages/render/src/paint.ts`, `packages/render/src/fonts.ts`
- Create: `packages/render/fonts/HankenGrotesk.ttf`, `HankenGrotesk-OFL.txt`, `CommitMono-400.otf`, `CommitMono-700.otf`, `CommitMono-OFL.txt`, `SOURCES.txt` (where each file came from, its version and copyright holder)
- Modify: `biome.json` (`noNodejsModules` for `packages/render/src`)
- Test: `packages/render/test/paint.test.ts` (the test loads CanvasKit and the fonts itself with Node)

**Interfaces:**
- Produces:

```ts
export const FONT_FILES: readonly { family: string; file: string }[];   // file names under @klein/render/fonts/
export type FontData = { family: string; data: ArrayBuffer };
export type ImageSource = (hash: string) => Uint8Array | null;           // already checked by the caller
export interface Renderer {
  readonly text: TextMeasurer;
  toPng(scene: ResolvedScene, scale: number): Uint8Array;                // throws if the scene is empty
}
export function createRenderer(ck: CanvasKit, fonts: readonly FontData[], images: ImageSource): Renderer;
```

Drawing a layer: clip by each `Clip`; if `opacity < 1` or `blur > 0`, draw into a layer with that alpha and blur (sigma = `blur / 2`); shadows (the shape, offset, blurred with sigma = `blur / 2`), then fills, then strokes (centred on the edge), each paint list bottom to top. Gradients use unit-box coordinates scaled to the layer's box. An image fill is scaled by `fit` and centred. Text is a CanvasKit paragraph laid out at the layer's width, painted with each fill; weight is set both as font style and as the `wght` variation.

- [ ] **Step 1: Write the failing tests:** `measure("Hello", null)` gives one line, positive width, and is wider at weight 900 than at 100 and wider in Commit Mono than… (assert only: weights differ); a long sentence at `maxWidth: 120` gives several lines, none wider than 120, and their `text` joined with spaces equals the content; an unknown family measures the same as Hanken Grotesk; a scene with one red 10×10 rect renders a PNG (signature bytes, IHDR 10×10 at scale 1 and 20×20 at scale 2) and rendering twice gives identical bytes; an empty scene throws.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4:** `npm run check` — PASS.
- [ ] **Step 5: Commit** `feat(render): bundled fonts, text measurer and CanvasKit painter`.

### Task 7: SVG output

**Files:**
- Create: `packages/render/src/svg.ts`
- Modify: `packages/render/src/index.ts`
- Test: `packages/render/test/svg.test.ts`

**Interfaces:**
- Produces: `toSvg(scene: ResolvedScene, images: (hash: string) => { mime: string; bytes: Uint8Array } | null): string` — a standalone SVG document. Shapes become `rect`/`ellipse`/`line`/`path`, gradients `linearGradient`/`radialGradient` with `objectBoundingBox` units, clips `clipPath`, shadows and blur `filter`, images embedded as `data:` URIs, text one `<text>` per line with `font-family`, `font-size`, `font-weight`.

- [ ] **Step 1: Write the failing tests:** root element has the scene's `width`, `height`, `viewBox`; a rect layer with radius and a solid fill yields `<rect … rx="8" … fill="#FF0000"`; a text containing `<&"` is escaped; a gradient yields a `linearGradient` with its stops; a clip yields a `clipPath` that the layer references; output is the same string twice.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4:** `npm run check` — PASS.
- [ ] **Step 5: Commit** `feat(render): SVG output`.

### Task 8: Host: asset store and headless render

**Files:**
- Create: `packages/host/package.json`, `packages/host/src/index.ts`, `packages/host/src/assets.ts`, `packages/host/src/still.ts`
- Test: `packages/host/test/assets.test.ts`, `packages/host/test/still.test.ts`

**Interfaces:**
- Produces:

```ts
export const MAX_IMAGE_SIDE = 8192, MAX_IMAGE_BYTES = 32 * 2 ** 20, MAX_STILL_SIDE = 16384;
export type ImageInfo = { ext: "png" | "jpg" | "webp"; mime: string; w: number; h: number };
export function sniff(bytes: Uint8Array): ImageInfo | null;          // by signature; reads dimensions from the header only
export interface AssetStore {
  add(bytes: Uint8Array): string;                                     // returns the hash; throws Error on anything read() would refuse
  read(hash: string): (ImageInfo & { bytes: Uint8Array }) | null;
}
export function assetStore(dir: string): AssetStore;                  // dir: "<file>.klein.assets"
export function renderStill(doc: Doc, target: Id, opts: { assetsDir: string; format: "png" | "svg"; scale?: number }): Promise<Uint8Array | string>;
export function check(doc: Doc, target: Id, assetsDir: string): Promise<readonly LintIssue[]>;
```

`read` returns null unless all hold: the hash is 64 lower-case hex characters; `<dir>/<hash>.<ext>` exists for one of the three extensions; it is a regular file, not a symlink; it is at most `MAX_IMAGE_BYTES`; `sniff` recognises it and agrees with the extension; both sides are at most `MAX_IMAGE_SIDE`; its SHA-256 is the hash. `renderStill` throws `Error` with a plain message when the scene is empty or a side times `scale` exceeds `MAX_STILL_SIDE`. CanvasKit and the fonts are loaded once per process.

- [ ] **Step 1: Write the failing tests.** Assets: `add` then `read` round-trips a PNG, a JPEG and a WebP with their dimensions, and `add` twice writes one file; `read("../../etc/passwd")` is null; a symlink `<hash>.png` → a real PNG outside the folder is null; a text file named `<hash>.png` is null; a 45-byte PNG header claiming 60000×60000 is null and `add` of it throws; a valid PNG stored under the wrong hash is null; `add` of a text file throws. Still: a 20×10 red frame renders to a PNG whose IHDR says 20×10; with an image fill from the store the centre pixel region differs from the same render with the asset missing; `format: "svg"` returns a string starting `<svg`; a frame with `w: 1e9` rejects; an empty page rejects; `check` returns `missing-asset` when the store has no such file.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4:** `npm run check` — PASS.
- [ ] **Step 5: Commit** `feat(host): asset store by hash and headless stills`.

### Task 9: CLI, fixtures and goldens

**Files:**
- Modify: `packages/mcp/src/cli.ts`, `packages/mcp/package.json`, `.github/workflows/ci.yml`, `.gitignore` (`*.actual.png`), `docs/roadmap.md` (link this plan)
- Create: `fixtures/stills/{card,shapes,gradients,photo,type}.klein`, the same names `.png`, `fixtures/stills/photo.klein.assets/<hash>.png`, `fixtures/overflow.klein`
- Test: `packages/mcp/test/cli.test.ts`, `packages/host/test/golden.test.ts`

**Interfaces:**
- Produces:

```
klein render <file> --node <id> -o <out.png|out.svg> [--scale <n>]     format from the extension; scale 1 by default, 0 < n <= 4
klein check <file> [--node <id>]                                       every page when --node is absent
```

`check` prints one line per issue, `<id>: <code>: <message>`, and exits 1 if there is any, 0 if none. `render` exits 1 with a one-line message for an unknown node, the document node, an empty target or a too-large still, 2 for usage (missing `--node` or `-o`, other extension). Each still fixture has a frame with id `main`; the golden is that frame at scale 1. `UPDATE_GOLDENS=1 npx vitest run packages/host/test/golden.test.ts` rewrites the goldens.

- [ ] **Step 1: Write the failing tests.** Golden: for each of the five names, `renderStill` of `main` equals the stored PNG byte for byte (on mismatch write `<name>.actual.png`), and a second render equals the first. CLI: `render hello.klein --node n_home -o out.png` exits 0 and writes a PNG; `-o out.svg` writes SVG; unknown node exits 1 with `unknown-node`, no stack, no file; missing `-o` exits 2; `check overflow.klein` exits 1 and prints a line matching `^n_title: overflow: `; `check stills/card.klein` exits 0 with no output.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** the commands; write the five fixtures (card: auto-layout, text, radius, shadow; shapes: ellipse, line, path, group, rotation, strokes; gradients: linear, radial, blur, shadows, opacity; photo: image node and image fill under a rounded clip; type: weights, Commit Mono, alignment, wrapping); generate the goldens; **look at each PNG** and fix what is wrong before committing it.
- [ ] **Step 4:** CI: upload `fixtures/stills/*.actual.png` as an artifact when the job fails. **Step 5:** `npm run check` — PASS, twice.
- [ ] **Step 6: Commit** `feat(cli): render and check; five golden stills`.

## Golden stills across platforms

CanvasKit's CPU rasteriser, its font shaping and its PNG encoder all run inside one WebAssembly module, and the fonts are files in the repository, so the bytes do not depend on the OS, the GPU or installed fonts. The goldens are generated on the dev machine (Linux x64). Linux CI is the reference: if CI ever disagrees, the failed job uploads the `.actual.png` files, the cause is found (a dependency bump is the expected one, since `canvaskit-wasm` is pinned exactly), and the goldens are regenerated in the same commit as the bump. The comparison is never loosened to a tolerance.

## Deviations

Recorded while implementing (2026-12-17). Each is the smallest change that kept the plan's intent.

1. **`crossAlign` has no `stretch`.** In flexbox `stretch` only moves children whose cross size is `auto`, which here would be the ones that say `hug`. A child stretches by being `fill` on the cross axis; one way to say it.
2. **Layout runs one Yoga tree per auto-layout frame, not one per outermost frame.** The hug property test found that Yoga clamps a nested hug container to the space available (CSS `fit-content`), so a hug frame inside a too-small fixed frame ended up smaller than its children. Each child is now a leaf that reports its own size, and `hug` always means the full content size, as in Figma. Hug text is therefore one line per paragraph; it wraps with a fixed or `fill` width. Sizes are memoised per node and decided size inside one `layout` call.
3. **A node is laid out in its place.** `layout` (and so `evaluate`, `render`, `check`) lays out the whole top-level tree that holds the target, so `--node` on a `fill` child gives the size it has in the design.
4. **`AnyProps` and `propsOf`** (in `schema.ts`) give evaluate typed props derived from the property table, in place of the per-kind generics the M0 plan left out. `PROPS` itself stays loosely typed for `validateProps`.
5. **An image's `asset` has no default.** `""` is not a hash, and a default must be a valid value; absent means no image. `schema.test.ts` names it as the one property without a default.
6. **`ResolvedLayer` differs from the architecture sketch:** `clips` is a list of rounded boxes with their own transforms (a single scene-space `Rect` cannot say "inside a rotated, rounded card"), `size` is the local box, `rect` is the bounds in scene space, and `addr` is a plain `Id` until instances exist. `ResolvedScene.stage` is always `null`.
7. **Lint has `missing-asset` as well.** Not in the roadmap's list; it is what makes a refused or absent asset visible, since the painter just draws nothing.
8. **`Renderer` has no `dispose`.** The host keeps one renderer per assets folder for the life of the process (decoded images are named by content). Per-call Skia objects are deleted after each still.
9. **Skia gives each text line a whole number of pixels** (`round(size × lineHeight)`), so a measured height is `lines × 21` at 16 px and 1.3, not `lines × 20.8`. Tests pin that.
10. **CLI.** `klein render` takes `-o` or `--out`; `--scale` must be more than 0 and at most 4 (exit 2 otherwise). `klein check` exits 1 when there is any issue. `main` is now async.
11. **Fixtures.** Each still fixture's frame has id `main`. The photo asset is a small drawn picture (8.8 kB PNG), made once with CanvasKit; `packages/host/test/images/` holds 32×20 JPEG and WebP files (ImageMagick) for the signature tests.
12. **Not done, and not in this plan:** `rename` (M2, with the MCP tools); a `klein` command that imports an image into the asset store (`assetStore().add` exists and is tested; the MCP tool in M2 is its first caller); stroke alignment other than centre; text as outlines or embedded fonts in SVG; mipmapped image sampling; memoising `evaluate` per top-level frame (architecture §6) — a 301-node frame evaluates in 3.4 ms with the fake measurer, inside the 4 ms budget but not by much.

Measured on the dev machine: first still in a process 92 ms (CanvasKit, fonts and the render), later stills 28 ms (`card.klein`); `klein render` end to end 0.26 s.
