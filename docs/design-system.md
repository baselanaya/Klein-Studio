# Klein Studio design system

The specification for the editor interface. It implements the accepted brief in [product.md §8](product.md) and
is the reference for milestone M3 onward.

| What | Where |
|---|---|
| Source of truth (typed, zero dependencies) | `packages/tokens/src/index.ts` |
| Generated CSS custom properties | `packages/tokens/dist/tokens.css` (`--k-*`) |
| Contrast report (generated) | [design-system/contrast.md](design-system/contrast.md) |
| Every token and component state, and the editor mock | [design-system/preview.html](design-system/preview.html) |
| Screenshots | `design-system/screenshots/` |

Rebuild with `node packages/tokens/scripts/build.ts`. The build fails if a token does not resolve or if any pair in the contrast contract is below its ratio. `--check` also fails when the
generated files are stale; run it in CI.

If this document and `packages/tokens` disagree, the tokens are right and this document has a bug.

## 1. Direction

- **Product.** A local-first design and motion canvas where a person and their AI agents shape one document.
- **Character.** Calm, exact, legible about who did what.
- **World.** Yves Klein's monochromes: one pigment, one meaning. The studio wall is neutral; the work carries the colour.
- **Moments.** The canvas (the user's design is the only saturated thing on screen) and the timeline's gold blocks.
- **Signature.** The agent lane: a strip of rose transaction chips between the canvas and the timeline.

### Principles

1. **Three colours, three meanings.** Ultramarine is you, rose is an agent, gold is time. Nothing else in the chrome
   has a hue, and none of the three is ever used for decoration. If a pixel is rose, an agent did it.
2. **The chrome is quiet.** Surfaces, borders and text come from one neutral ramp. No gradients, glows, tinted
   shadows or decorative icons.
3. **Dense, not cramped.** 12px text on a 4px grid, 24px controls, 28px rows. Density comes from tight, regular
   rhythm, never from shrinking hit targets below 24px or text below 11px.
4. **Hierarchy from weight and tone.** Three text tones and two weights (400, 600; 500 for control labels) do the
   work. No uppercase labels, no italics.
5. **Respond on pointer-down.** Feedback is immediate, drags are 1:1, and every animation is a spring that can be
   caught and reversed.
6. **Undo over confirmation.** A dialog appears only for what cannot be undone.
7. **Colour is never the only cue.** Every state that uses colour also changes shape, icon, weight or text.

## 2. What changed from the brief

The identity is unchanged: the three role colours, the three neutrals and the three typefaces are the brief's.
These refinements were needed to make it work at editor density and pass WCAG 2.2 AA.

Klein has **one dark theme** (docs/decisions.md, 9; plan in design-review-2026-12.md). The light scheme, the
theme switch and `data-theme` are gone, and the rows below describe the dark values only.

| Change | Why |
|---|---|
| **Gold has three jobs, three treatments.** `#C9A227` is the playhead, keyframes and a block's edge; gold 300 `#DFC458` is gold as text; a block at rest is gold at 24% over its track and only the selected block is solid gold with Ink on it. | Five solid gold blocks were the brightest area of the screen and beat the artwork. As a tint, gold still says "time" and the selected block is unmistakable. |
| **Rose `#E0447C` is a mark, not a text colour.** Chip labels and agent names use rose 300 `#F58FB2`. | Rose is 4.1:1 on a panel: fine for a dot, an outline or a chip edge, not for 12px text. |
| **Text on rose and gold is Ink, not white.** | White on rose is 4.0:1. Ink on rose is 4.7:1 and on gold 7.7:1. |
| **Ultramarine is split by job.** Lines, handles and the focus ring are `#5B7CFF`; ultramarine text is `#8AA2FF`; the primary button is `#3358F0` with a white label; International Klein Blue `#002FA7` itself appears only as a fill behind white, on the brand tile. | `#002FA7` is 1.4:1 on a panel, so it cannot be a line or a mark, and a `#5B7CFF` button with dark text read as a pastel, close to disabled. White on `#3358F0` is 5.5:1; white on IKB is 10.7:1. |
| **The primary button gets darker on hover and press** (`#2848D8`, `#1A3FD0`). | The label is white, so contrast rises with each state (7.0:1, then more). |
| **Selection strokes on the canvas have a 1px halo** (Ink at 70%). | The stroke would disappear on artwork of its own colour, and the artwork is not themed. The halo makes it survive any content. |
| **Guides, snapping and distance readouts are ultramarine too**, told apart from selection by form, not hue. | The usual red or magenta guide would collide with rose. Aligning is something you do, so it takes your colour. |
| **A selected timeline block is solid gold**; blocks at rest are a tint. | Selecting makes the one block in hand the brightest thing in the timeline. The focus ring stays ultramarine, outside the block, where it is measured against the track. |
| **Accepted chips turn neutral.** | Once you accept a change it is part of your document. Rose marks only what is still the agent's. |
| **Agent tints stay inside the rose–magenta arc** (rose, fuchsia, mulberry, orchid) and repeat after four. | "Pink means agent" must hold for every agent. Identity comes from the two-letter monogram, not the tint. |
| **Another person is drawn in an accent the viewer did not pick** (M20), never in rose. | Pink means an agent. The viewer's own accent means them, so the other three are what is left for other people. |
| **Status colours are vermilion, orange and green.** | Red is pushed toward orange so it cannot be read as rose; warning is orange, not yellow, so it cannot be read as gold. Each always comes with an icon and text. |
| **Body tracking is +0.005em and captions +0.01em**, not zero. | Hanken Grotesk sets tight at 11–12px. Display sizes stay tight (−0.015 to −0.03em) as the brief asks. |
| **The neutrals are nearly achromatic**, with a trace of the ultramarine hue, in a ladder of canvas, sunken, panel, raised, overlay and thumb. | Chrome that is visibly blue biases how people judge their own colours. Each step is 1.14:1 to 1.24:1 from the next, so depth comes from the ladder and hairlines, not shadows. |

## 3. Colour

Tokens are three layers: **primitives** (ramps; never used by a component), **semantic tokens** (what a component
asks for) and **canvas tokens** (semantic tokens for what CanvasKit draws).

### 3.1 Primitives

| Ramp | Steps | Anchors |
|---|---|---|
| `neutral` | 100, 350, 400, 500, 600, 700, 750, 800, 850, 900, 950 | 950 = pasteboard `#121316`, 850 = panel `#1E2024`, 100 = primary text `#ECEEF1`. Nearly achromatic, hue 225. |
| `ultramarine` | 300, 400, 500, 550, 600, 700 | 700 = International Klein Blue `#002FA7`, 500 = primary button `#3358F0`, 400 = `#5B7CFF` |
| `rose` | 300 to 600 | 500 = `#E0447C` |
| `gold` | 300 to 600 | 500 = `#C9A227` |
| `red`, `orange`, `green` | 300, 400 | status only |
| `agent.fuchsia`, `agent.mulberry`, `agent.orchid` | 300, 400 | extra agent tints |

Steps only the light theme used were removed with it.

Hex values are in `primitives` in the source and drawn in the preview. The build checks that every semantic colour
is a primitive, optionally with opacity.

### 3.2 Semantic tokens

CSS name = `--k-` + the path in kebab case: `surface.panel` is `--k-surface-panel`, `user.solidHover` is
`--k-user-solid-hover`.

**Surfaces**

| Token | Value |
|---|---|
| `surface.canvas` | neutral 950 `#121316` |
| `surface.panel` | neutral 850 `#1E2024` |
| `surface.sunken` | neutral 900 `#18191D` |
| `surface.raised` | neutral 800 `#282A30` |
| `surface.overlay` | neutral 750 `#2E3037` |
| `surface.thumb` | neutral 700 `#383B43` |
| `surface.inverse` | neutral 100 `#ECEEF1` |
| `surface.scrim` | black @ 60% `#000000` |

**Borders**

| Token | Value |
|---|---|
| `border.subtle` | white @ 8% `#FFFFFF` |
| `border.default` | white @ 14% `#FFFFFF` |
| `border.field` | white @ 10% `#FFFFFF` |
| `border.fieldHover` | white @ 20% `#FFFFFF` |
| `border.control` | neutral 500 `#787D88` |

**Text**

| Token | Value |
|---|---|
| `text.primary` | neutral 100 `#ECEEF1` |
| `text.secondary` | neutral 350 `#B3B7BF` |
| `text.tertiary` | neutral 400 `#9DA2AC` |
| `text.disabled` | neutral 600 `#5C616B` |
| `text.inverse` | neutral 950 `#121316` |

**States**

| Token | Value |
|---|---|
| `state.hover` | white @ 7% `#FFFFFF` |
| `state.pressed` | white @ 12% `#FFFFFF` |
| `state.selectedInactive` | white @ 10% `#FFFFFF` |

**Brand**

| Token | Value |
|---|---|
| `brand.tile` | ultramarine 700 `#002FA7` |
| `brand.onTile` | white `#FFFFFF` |

International Klein Blue itself, only ever as a fill behind white: the 20px tile in the top bar and the favicon.

**You (ultramarine)**

| Token | Value |
|---|---|
| `user.solid` | ultramarine 500 `#3358F0` |
| `user.solidHover` | ultramarine 550 `#2848D8` |
| `user.solidPressed` | ultramarine 600 `#1A3FD0` |
| `user.onSolid` | white `#FFFFFF` |
| `user.text` | ultramarine 300 `#8AA2FF` |
| `user.mark` | ultramarine 400 `#5B7CFF` |
| `user.tint` | ultramarine 400 @ 20% `#5B7CFF` |
| `user.tintStrong` | ultramarine 400 @ 32% `#5B7CFF` |

**Agents (rose)**

| Token | Value |
|---|---|
| `agent.solid` | rose 500 `#E0447C` |
| `agent.solidHover` | rose 400 `#EC6694` |
| `agent.solidPressed` | rose 600 `#C42D65` |
| `agent.onSolid` | neutral 950 `#121316` |
| `agent.text` | rose 300 `#F58FB2` |
| `agent.mark` | rose 500 `#E0447C` |
| `agent.tint` | rose 500 @ 18% `#E0447C` |
| `agent.tintStrong` | rose 500 @ 30% `#E0447C` |

**Time (gold)**

| Token | Value |
|---|---|
| `time.solid` | gold 500 `#C9A227` |
| `time.solidHover` | gold 400 `#D4B23A` |
| `time.solidPressed` | gold 600 `#A07E12` |
| `time.onSolid` | neutral 950 `#121316` |
| `time.text` | gold 300 `#DFC458` |
| `time.mark` | gold 500 `#C9A227` |
| `time.tint` | gold 500 @ 16% `#C9A227` |
| `time.tintStrong` | gold 500 @ 28% `#C9A227` |

**Danger**

| Token | Value |
|---|---|
| `danger.solid` | red 400 `#F0604C` |
| `danger.onSolid` | neutral 950 `#121316` |
| `danger.text` | red 300 `#FF8A75` |
| `danger.tint` | red 400 @ 16% `#F0604C` |

**Warning**

| Token | Value |
|---|---|
| `warning.solid` | orange 400 `#E58A3A` |
| `warning.onSolid` | neutral 950 `#121316` |
| `warning.text` | orange 300 `#F5A35C` |
| `warning.tint` | orange 400 @ 16% `#E58A3A` |

**Success**

| Token | Value |
|---|---|
| `success.solid` | green 400 `#3FB67C` |
| `success.onSolid` | neutral 950 `#121316` |
| `success.text` | green 300 `#5ACB95` |
| `success.tint` | green 400 @ 16% `#3FB67C` |

`focus.ring` is `user.mark` (`#5B7CFF`).

**Elevation.** There are four levels and they are expressed by surface first, shadow second:

| Level | Surface | Shadow | Used for |
|---|---|---|---|
| −1 | `surface.sunken` | none | Timeline tracks, segmented trough, code |
| 0 | `surface.panel` | none | Panels, top bar, lane, timeline sheet; separated by `border.subtle` |
| 1 | `surface.raised` | none | Fields and resting secondary buttons |
| 2 | `surface.overlay` | `shadow.md` | Popovers, menus, toasts, the floating toolbar; a field inside one is `surface.sunken` |
| 3 | `surface.overlay` | `shadow.lg` over `surface.scrim` | Dialogs, command palette |

Overlays are one step lighter than fields and carry a 1px light hairline inside the shadow; the shadow
only grounds them.

**Role colours.** Each role has the same eight slots:

| Slot | Meaning | Needs |
|---|---|---|
| `solid`, `solidHover`, `solidPressed` | The role's strongest fill | carries `onSolid` at 4.5:1 |
| `onSolid` | Text and icons on the fill | |
| `text` | The role as text or an icon on a surface | 4.5:1 on panel, raised, overlay and its own tint |
| `mark` | The role as a line, dot, outline or filled control part | 3:1 on panel, sunken, raised, canvas |
| `tint`, `tintStrong` | Translucent wash over any surface | text on it still passes |

**States.**

| State | Treatment |
|---|---|
| Hover | `state.hover` over whatever is underneath (rows, ghost and icon buttons, menu items). Solid buttons step to `solidHover`. |
| Pressed | `state.pressed`, plus `scale(0.97)` on buttons, applied on pointer-down with no transition. |
| Selected | `user.tint` behind the row or the tool; text stays `text.primary`. `user.tintStrong` on hover. |
| Selected, panel not focused | `state.selectedInactive`. The selection stays visible, the colour says focus is elsewhere. |
| Disabled | 40% opacity on a button; a disabled icon button is `text.disabled`, so it reads as off, not broken. `text.disabled` for disabled menu items and hidden layers. Not focusable, no hover. |
| Focus | See §10. |
| Invalid | `danger.solid` border, plus an icon and a message in `danger.text` that says how to fix it. |

**Status.** `danger`, `warning` and `success` each have `solid`, `onSolid`, `text` and `tint`. They are used for
messages about the system (a render failed, a font is missing, a file saved), never for document content, and
always with an icon and words. There is no "info" colour; information is neutral.

### 3.3 Agent tints

| Agent | Tint | Mark | Text |
|---|---|---|---|
| 1 | rose | `#E0447C` | `#F58FB2` |
| 2 | fuchsia | `#D45CBB` | `#E58AD3` |
| 3 | mulberry | `#E77FA3` | `#F2A0BC` |
| 4 | orchid | `#BE7BE6` | `#CFA0F0` |

`agentTint(index)` returns `{ name, mark, onMark, text, tint }`. Agent 1 is Rose itself. The fifth agent
gets rose again: with five agents connected, colour has stopped helping, so every chip, canvas label and lane
header also shows the agent's two-letter monogram (CC, CX, GM), and the lane groups chips by agent. Tints are
predefined rather than computed so that each one is checked by the contrast contract.

### People's colours

Colour by role on a document with several people: rose and its tints are agents, the viewer's accent is the
viewer, and each other person takes one of the three accents left. They are taken in the order people join, a
colour is kept while its person is there, and a fourth person shares the first colour, so every mark of a person
also has their name or monogram (the Pages dot and the playhead take it from the top bar). Lines, pointers,
dots and playheads use the accent's 400, which reads on every surface; a name tag, edge marker or monogram is
white on its 500, a pair the contrast contract already checks for every accent.

### 3.4 Canvas tokens

Everything here is drawn by CanvasKit in the overlay pass, above the document. Import from `@klein/tokens`:

```ts
import { colors, canvasMetrics } from '@klein/tokens';
const c = colors.canvas;             // '#RRGGBB' or '#RRGGBBAA'
paint.setColor(CanvasKit.parseColorString(c.selectionStroke));
paint.setStrokeWidth(canvasMetrics.selectionStrokeWidth * devicePixelRatio);
```

| Token | Value |
|---|---|
| `canvas.selectionStroke` | ultramarine 400 `#5B7CFF` |
| `canvas.selectionHalo` | neutral 950 @ 70% `#121316` |
| `canvas.handleFill` | white `#FFFFFF` |
| `canvas.handleStroke` | ultramarine 400 `#5B7CFF` |
| `canvas.marqueeFill` | ultramarine 400 @ 14% `#5B7CFF` |
| `canvas.marqueeStroke` | ultramarine 400 `#5B7CFF` |
| `canvas.guideSnap` | ultramarine 400 `#5B7CFF` |
| `canvas.guideRuler` | ultramarine 400 @ 55% `#5B7CFF` |
| `canvas.measureFill` | ultramarine 400 `#5B7CFF` |
| `canvas.measureText` | neutral 950 `#121316` |
| `canvas.agentEditStroke` | rose 500 `#E0447C` |
| `canvas.agentEditFill` | rose 500 @ 10% `#E0447C` |
| `canvas.agentEditLabelFill` | rose 500 `#E0447C` |
| `canvas.agentEditLabelText` | neutral 950 `#121316` |
| `canvas.frameLabel` | neutral 350 `#B3B7BF` |
| `canvas.frameEdge` | white @ 14% `#FFFFFF` |
| `canvas.playhead` | gold 500 `#C9A227` |
| `canvas.keyframeFill` | gold 500 `#C9A227` |
| `canvas.keyframeSelected` | ultramarine 400 `#5B7CFF` |
| `canvas.blockFill` | gold 500 @ 24% `#C9A227` |
| `canvas.blockFillHover` | gold 500 @ 40% `#C9A227` |
| `canvas.blockBorder` | gold 500 `#C9A227` |
| `canvas.blockText` | gold 300 `#DFC458` |
| `canvas.animatedMark` | gold 500 `#C9A227` |
| `canvas.checkerA` | neutral 800 `#282A30` |
| `canvas.checkerB` | neutral 850 `#1E2024` |
| `canvas.pixelGrid` | white @ 10% `#FFFFFF` |
| `canvas.rulerText` | neutral 400 `#9DA2AC` |
| `canvas.rulerTick` | white @ 20% `#FFFFFF` |

| Element | Drawing rule |
|---|---|
| Selection | 1.5px `selectionStroke` on the bounds, 1px `selectionHalo` outside it. Multi-selection: one box around all, plus a 1px box per item without handles. |
| Hover | 2px `selectionStroke`, no handles, no halo. |
| Handles | 8px squares, radius 1.5, `handleFill` with a 1.5px `handleStroke`. Hit area 24px. Rotation zone starts 12px outside a corner. |
| Marquee | `marqueeFill` with a 1px `marqueeStroke`. |
| Smart guides and snapping | 1px `guideSnap` lines through the snapped edges or centres, with 4px cross ticks at each snapped point. They appear only while dragging. Snap threshold 6px. |
| Ruler guides | 1px `guideRuler` across the page. |
| Distance and size readouts | 16px-high label, radius 3, `measureFill` with `measureText` in `numeric`. Size sits 8px below the selection; a distance sits on its measuring line. |
| Agent edit | 1.5px `agentEditStroke` on each node an agent's transaction touched, and an `agentEditFill` wash on those it changed (not on those it made), with a label (monogram and verb) beside the frame label. Holds 600ms, fades over 900ms. Hovering a lane chip brings it back for as long as the pointer stays. The agent's tint replaces rose for agents 2 to 4. |
| Agent build-in | What an agent's transaction made arrives in document order: each part over 320ms, parts at most 70ms apart, the whole within 900ms (past 24 parts, layers arrive in runs). A text is written from its first letter, a shape grows from its top left corner from 90%, a run fades. Each part's box is marked with a 1px edge and a 14% wash in the agent's tint, which give way as it arrives. What it changed is wiped over left to right in 320ms behind a 2px line in the tint. Reduced motion: none of it; the change is whole at once. |
| Agent cursor | An element over the canvas: a 20px pointer in the agent's mark with a 1.25px `surface.canvas` edge, and a 20px-high tag in the mark (name in `caption` 600, what it is doing in `caption`). Three dots run after the words while a call or a build-in is in flight. It glides to where the agent works, rests there for 45s after its last sign of life, then fades over 240ms. It steps aside when the person takes the canvas. What a call in flight names is held in 14px corner brackets, 1.5px, in the mark. Reduced motion: it jumps, and the dots stand still. |
| Person's cursor | The agent cursor's element in the person's colour, with their name and nothing else. It shows while they are on this page with a pointer, fades 10s after they were last heard of, and does not step aside. Out of sight, their monogram waits at the edge and goes there. |
| Person's selection | 1.5px in their colour, 2.5px outside each layer, under your own selection. |
| Frame label | `caption` in `frameLabel`, 6px above the frame; `user.text` when selected. |
| Frame and scene edge | 1px `frameEdge` round a scene and each top-level frame, so dark artwork has an edge on the dark pasteboard. Not drawn while a scene plays. |
| Playhead | 1px `playhead` line with an 11×14 head in the ruler. |
| Keyframe | 10px diamond in `keyframeFill`; `keyframeSelected` when selected (yours, so ultramarine). |
| Block | 20px high, radius 4. At rest: `blockFill` (gold at 24%) with a 1px `blockBorder` and `blockText` in `caption` 500. Hover: `blockFillHover`. Selected: `time.solid` with `time.onSolid`, 600. |
| Animated-property mark | The same 10px diamond in `animatedMark`, at the right edge of the field or layer row; the field's value turns `time.text`. |
| Transparency checkerboard | 8px squares, `checkerA` and `checkerB`. |
| Pixel grid | 1px `pixelGrid` lines at 800% zoom and above. |

## 4. Typography

| Role | Family | Licence |
|---|---|---|
| Interface | Hanken Grotesk (variable, 100–900) | SIL OFL 1.1 |
| Numbers and code | Commit Mono (400) | SIL OFL 1.1 |
| Display | Bricolage Grotesque (variable, 200–800) | SIL OFL 1.1 |

All three are bundled with the app as WOFF2 (local-first: no font CDN at runtime). Fallbacks: `system-ui` for the
interface, `ui-monospace` for numbers.

| Style | Family | Size / line | Weight | Tracking | Use |
|---|---|---|---:|---:|---|
| `caption` | ui | 11 / 16 | 500 | +0.01em | Hints, units, shortcuts, block labels, tooltips |
| `body` | ui | 12 / 16 | 400 | +0.005em | Default for every control, row and value |
| `bodyStrong` | ui | 12 / 16 | 600 | +0.005em | Section and panel titles, selected names |
| `label` | ui | 13 / 20 | 400 | 0 | Menus in dialogs, command palette, dialog body |
| `labelStrong` | ui | 13 / 20 | 600 | 0 | Group titles in settings |
| `title` | ui | 15 / 20 | 600 | -0.005em | Dialog titles |
| `heading` | ui | 18 / 24 | 600 | -0.01em | Settings pages, onboarding |
| `numeric` | mono | 11 / 16 | 400 | 0 | Numeric fields, timecode, rulers, counts, hex values |
| `code` | mono | 12 / 20 | 400 | 0 | Code export, MCP payloads |
| `displaySm` | display | 22 / 28 | 600 | -0.015em | Empty states |
| `displayMd` | display | 32 / 36 | 600 | -0.022em | Onboarding, the site |
| `displayLg` | display | 48 / 52 | 600 | -0.03em | The site only |

Rules:

- 12px `body` is the default. 11px is the floor; nothing in the interface is smaller.
- Tracking is per size and is part of the style. Small text is never tracked negative.
- Weights: 400 for values and prose, 500 for control labels (buttons, tabs, chips), 600 for titles. Nothing heavier.
- Sentence case everywhere. No uppercase labels, no italics for emphasis.
- Every number that can change or be compared is in Commit Mono or has `font-variant-numeric: tabular-nums`:
  field values, timecode, rulers, counts, percentages, hex.
- Display type appears in empty states, onboarding and the site. Never in panels.
- Line heights are multiples of 4, so text sits on the grid.
- Layout uses `rem`-relative sizing in the app so a user's larger default font size scales the chrome.
- Long names truncate with an ellipsis and show in full in a tooltip; headings use `text-wrap: balance`.

## 5. Space, size and shape

**Spacing.** A 4px grid with one 2px half step for nudges inside small controls:
`0, 2, 4, 6, 8, 12, 16, 20, 24, 32, 40, 48, 64` (`--k-space-0_5` … `--k-space-16`; the key is px ÷ 4).

| Where | Value |
|---|---|
| Icon to label | 6 |
| Between fields in a row; between rows in a section | 8 |
| Panel side padding | 12 |
| Section: header 32 high, 12 below the last row | |
| Between unrelated controls in a bar | 8, or a 1px separator with 4 either side |
| Popover padding | 12 |
| Menu padding | 4 |
| Dialog padding | 20 |

Space inside a group is always smaller than space between groups.

**Sizes.**

| Token | px | Used for |
|---|---:|---|
| `controlSm` | 24 | Inspector fields, lane chips and buttons, small icon buttons |
| `controlMd` | 28 | Default buttons, icon buttons, standalone inputs |
| `controlLg` | 32 | Dialog buttons, command palette rows |
| `rowTree`, `rowMenu`, `timelineTrack` | 28 | Layer rows, menu items, timeline tracks |
| `panelHeader` | 36 | Panel headers and tab rows |
| `topBar`, `toolbar`, `agentLane` | 40 | The three horizontal bars |
| `timelineRuler` | 24 | |
| `panelWidth` | 248 | Default; resizable from 200 to 400 |
| `treeIndent` | 16 | Per level |
| `icon` | 16 | 12 inside small controls, 20 for empty states |

**Radii.** `xs 2` (handles, swatch corners), `sm 4` (inspector fields, menu items, segments, blocks, keycaps),
`md 6` (buttons, icon buttons, chips, standalone inputs, the segmented trough), `lg 8` (popovers, menus, toasts),
`xl 12` (dialogs, command palette, the floating toolbar), `full` (toggle, slider thumb, dots). Nested radii add
up: outer = inner + the padding between them (menu 8 = item 4 + padding 4; toolbar 12 = button 6 + padding 6).

**Borders.** Always 1px, always inside the box.

| Token | Use | Contrast |
|---|---|---|
| `border.subtle` | Hairlines between regions and sections | decorative, no requirement |
| `border.default` | Around overlays' inner parts, resting secondary buttons, keycaps, separators | decorative: the label identifies the control |
| `border.field`, `border.fieldHover` | The resting and hovered edge of a field, select and textarea | below 3:1 on purpose: see "Quiet fields" |
| `border.control` | The boundary of a checkbox, slider track and toggle track; fields under `prefers-contrast: more` | 3:1 on every surface |

**Shadows.** Neutral, never tinted. `sm`: thumbs and small raised parts. `md`: popovers, menus, toasts, toolbar.
`lg`: dialogs and the command palette. `md` and `lg` include a 1px ring (white at 9%) so the edge holds on any background. In forced-colours mode shadows vanish, so overlays also carry a real
1px border there.

**Layers.** Overlays use the browser's top layer (`popover`, `<dialog>`) or Radix portals; these values order what
stays in the page and give portals one agreed order.

| Token | z | | Token | z |
|---|---:|---|---|---:|
| `canvas` | 0 | | `menu` | 1100 |
| `canvasOverlay` | 10 | | `dialog` | 1200 |
| `panel` | 100 | | `commandPalette` | 1300 |
| `sheet` | 200 | | `toast` | 1400 |
| `floatingToolbar` | 300 | | `tooltip` | 1500 |
| `popover` | 1000 | | `drag` | 1600 |

## 6. Icons

**Lucide** (ISC licence; portions from Feather, MIT). Use `lucide-react` in the editor, tree-shaken per icon.

- Drawn on a 24 grid, rendered at **16px with a constant 1.5px stroke** (`absoluteStrokeWidth`), round caps and joins.
  12px inside 24px controls (stroke 1.5), 20px in empty states.
- An icon takes the colour of its text role: `text.secondary` at rest, `text.primary` on hover, `user.text` when
  its tool is selected. Icons never have their own colour.
- The icon box is 16 wide in every row so labels line up.
- Custom glyphs (keyframe diamond, block, playhead, stage) follow the same grid and stroke. Filled glyphs are
  reserved for time marks (the diamond) and transport (play), which are states rather than tools.
- No emoji, no decorative icons. An icon-only control always has an `aria-label` and a tooltip with its shortcut.

## 7. Motion

Everything that moves is a spring, so it can be interrupted and re-targeted from where it is. Springs are
specified the way Apple specifies them (response and damping ratio) and converted to stiffness and damping
(mass 1) by `spring()` in the tokens.

| Preset | Response | Damping ratio | Motion `bounce` | Stiffness | Damping | Use |
|---|---:|---:|---:|---:|---:|---|
| `snap` | 0.18 s | 1 | 0 | 1218.5 | 69.8 | Hover fills, toggle thumb, segmented thumb, tooltips |
| `popover` | 0.24 s | 1 | 0 | 685.4 | 52.4 | Popovers, menus, dialogs, command palette growing from their trigger |
| `panel` | 0.35 s | 1 | 0 | 322.3 | 35.9 | Panels and the timeline sheet opened by a click or a key |
| `sheetFlick` | 0.35 s | 0.8 | 0.2 | 322.3 | 28.7 | Timeline sheet after a flick |
| `canvas` | 0.45 s | 0.9 | 0.1 | 195 | 25.1 | Canvas settling after a fling or zoom-to-fit |
| `drop` | 0.3 s | 0.85 | 0.15 | 438.6 | 35.6 | A layer or block settling after a drop |

```ts
import { animate } from 'motion';
import { springs } from '@klein/tokens';
const { stiffness, damping, mass } = springs.panel;
animate(el, { y: 0 }, { type: 'spring', stiffness, damping, mass, velocity: releaseVelocity });
```

Rules:

- **Press feedback has no animation.** `scale(0.97)` and the pressed fill apply on pointer-down.
- **Bounce is earned.** Damping ratio is 1 unless the user's own gesture carried momentum (a flick, a throw, a drop).
- **Start from the on-screen value**, hand the release velocity to the spring, and pick the target by projecting
  that velocity (`position + (v / 1000) · r / (1 − r)`, `r = 0.998`).
- **Drag is 1:1** with pointer capture and keeps the grab offset. A drag starts after 3px of movement.
- **Boundaries rubber-band** (constant 0.55): the timeline's ends, the sheet past open or closed.
- **Leave the way you came.** Panels slide out to the edge they came from; popovers, menus and dialogs grow from
  their trigger (`transform-origin` at the trigger) from `scale(0.96)` and opacity 0, and shrink back to it.
- **Animate `transform` and `opacity` only.** Colour changes use `--k-duration-fast` (100ms) or `--k-duration-base`
  (160ms) with `--k-ease-out`. Never `transition: all`.
- **Nothing loops** except a spinner on something that is really in progress.
- Tooltips appear after 500ms; moving to a neighbouring control within 300ms shows its tooltip at once.

For simple CSS-only transitions each spring is also baked into a `linear()` easing and a settle time:
`transition: translate var(--k-spring-snap-duration) var(--k-spring-snap)`. Use these for things nobody grabs
(a toggle thumb); use Motion for anything a pointer can catch.

**Reduced motion.** Under `prefers-reduced-motion: reduce` the CSS springs become 120ms linear cross-fades,
`--k-press-scale` becomes 1 and `--k-motion-scale` becomes 0 (multiply any translate or scale distance by it).
In Motion, read the same media query and animate opacity only. Sheets and panels jump to their target and fade;
the agent-edit wash appears and disappears without the fade; the playhead still moves, because that is content.

## 8. Density and hit targets

- **Pointer.** Nothing interactive is smaller than 24×24 CSS px (WCAG 2.5.8). Controls that look smaller extend
  their target invisibly: the 16px toggle, the 14px checkbox, the 8px canvas handle and the 16px swatch all have a
  24px target. Adjacent targets do not overlap.
- **Coarse pointers.** Under `(pointer: coarse)` controls and rows grow to a 40px minimum.
- **Rows.** All rows in one list share a height. Hover affordances (eye, lock) appear on hover and on keyboard
  focus, and are always there for assistive technology.
- **Keyboard.** Every action has a key path and appears in the command palette. Tab moves between regions and
  controls; arrow keys move inside a composite (tree, toolbar, tabs, segmented control, menu, lane, timeline).
  Each composite is one tab stop with a roving `tabindex`. Shortcuts are shown in tooltips and menus as keycaps.
- **Numbers.** Arrow keys step a numeric field by 1, Shift by 10, Alt by 0.1.

## 9. Themes and preferences

- One dark theme. The root sets `color-scheme: dark`, so scrollbars, select lists and other native surfaces are
  dark too and never flash white. There is no theme setting.
- `prefers-contrast: more`: hairlines and field edges become `border.control` (3:1), tertiary text becomes
  secondary. With no light theme this is the escape hatch for bright rooms and projectors; keep it working.
- `prefers-reduced-transparency`: the scrim becomes opaque `surface.canvas`. The system uses no blur, so there is
  nothing else to change.
- `forced-colors: active`: selection, pressed tools and the selected segment get a 2px `Highlight` outline;
  toggles and chips get a `ButtonText` border; swatches keep their colour (`forced-color-adjust: none`), because
  the colour is the information.

## 10. Focus

A 2px ring in `focus.ring`, offset 1px so the surface shows between the control and the ring. It appears on
`:focus-visible` only. Fields draw the ring inside their border (offset −1) because they sit 4px apart; tree rows
draw it inset by 2px so it is not clipped by the panel. The ring is 3:1 or better on every surface and on the
pasteboard, and it is never removed without a replacement. On the canvas, keyboard focus is the selection itself:
Tab cycles siblings, Enter goes into a frame, Escape goes out.

## 11. Components

Sizes are in px. "States" lists what must be designed and tested; the preview shows each one.
Radix primitives supply behaviour and ARIA where named.

### Button
- **Anatomy.** Optional 16px icon, label (`body` 500), optional keycap. Gap 6. Padding 8 / 10 / 12 for sm / md / lg.
- **Sizes.** sm 24, md 28, lg 32 (lg uses `label` 500). Radius `md`.
- **Variants.** *Primary*: `user.solid` and `user.onSolid`; one per region at most. *Secondary*: `surface.raised`
  with `border.default`. *Ghost*: no fill until hover. *Danger*: `danger.solid`; only inside a confirmation.
  *Link*: `user.text`, for the action inside a toast or a sentence.
- **States.** Rest, hover, pressed (`scale 0.97`), focus, disabled, busy (label stays, a 12px spinner replaces the
  icon, width does not change).
- **Copy.** A verb and its object: "Render video", "Accept all", "Revert 14 changes". Never "OK" or "Submit".

### Icon button
- **Anatomy.** A 16px icon centred in 28 (md) or 24 (sm). Radius `md` / `sm`.
- **States.** Rest (`text.secondary`), hover (`state.hover`, `text.primary`), pressed, selected
  (`aria-pressed="true"`: `user.tint` and `user.text`), focus, disabled.
- Always has `aria-label` and a tooltip.

### Text input
- **Anatomy.** Optional leading icon, input, optional trailing unit or action. `surface.raised`, 1px
  `border.field`. 24 high with radius `sm` in the inspector, 28 with radius `md` elsewhere. Padding 6 / 8.
- **States.** Empty (placeholder in `text.tertiary`, ending with an ellipsis), filled, hover (border
  `border.fieldHover`), focus, invalid (danger border, icon and a message below that says the fix), disabled.
- Validation is inline and immediate. Paste is never blocked.
- **Quiet fields.** A resting field is identified by its fill, its leading label or icon and its value, not by
  its edge: `border.field` is about 1.4:1 and the fill is 1.14:1 against the panel. This is a deliberate
  departure from the 3:1 of WCAG 1.4.11 for the resting boundary, the same one Figma and Linear make, because
  twenty 3:1 rectangles made the inspector the loudest thing on screen. What keeps it honest: focus is a 2px
  3:1 ring; an invalid field has a `danger.solid` edge; under `prefers-contrast: more` the edge is
  `border.control` again; and the measured ratios are printed under "Deliberate departures" in
  [contrast.md](design-system/contrast.md) rather than left out of it.

### Numeric scrub field
- **Anatomy.** Grip (a one-letter label or 12px icon in `text.tertiary`), value in `numeric`, optional unit,
  optional animated diamond. 24 high.
- **Behaviour.** Dragging the grip changes the value 1 per px with pointer capture, from pointer-down; Shift ×10,
  Alt ×0.1. The cursor is `ew-resize` and the pointer is locked so the drag is not stopped by the screen edge.
  Click the value to type; it accepts arithmetic (`120+8`, `50%`, `2x`). Enter commits, Escape restores, Tab
  commits and moves on. Arrow keys step. One scrub is one undo step.
- **States.** Rest, hover, scrubbing (focus-coloured border), editing (focus ring, value selected), mixed
  ("Mixed" in `text.tertiary`), animated (value in `time.text`, gold diamond), disabled.
- **ARIA.** `role="spinbutton"` with `aria-valuenow`, `aria-valuetext` including the unit, and a visible or
  `aria-label` name. The grip is `aria-hidden`; keyboard users have the arrow keys.

### Colour swatch and picker trigger
- **Anatomy.** A 16px swatch, radius 3, with an inset 1px edge so white and near-surface colours stay visible;
  translucent colours show the checkerboard behind. In a fill row: swatch and hex (`numeric`) in one field,
  opacity scrub field (56 wide), visibility icon button.
- **States.** Rest, hover, focus, open (the popover grows from the swatch), mixed (diagonal split), none (a
  diagonal slash on `surface.raised`).
- The swatch is a button named with the colour's value ("Fill, #10362F, 100%").

### Select
- **Anatomy.** A field with the value left and a 12px chevron in `text.tertiary` right. It is the browser's own
  `<select>`: with `appearance: base-select` its list is a Klein menu (`surface.overlay`, rows 28 high, a check
  on the current one); where that is not supported the list is the system's, dark through `color-scheme`.
- **States.** Rest, hover, focus, open, disabled, mixed.

### Segmented control
- **Anatomy.** A `surface.sunken` trough, radius `md`, padding 2; segments 20 high (24 in bars), radius `sm`. The
  selected segment is `surface.thumb` with `text.primary` and no ring (a ring is how a field looks); the others
  are `text.tertiary`. The thumb moves with `springs.snap`.
- For 2 to 4 exclusive options that fit in words or icons. `role="radiogroup"`; arrow keys move and select.

### Toggle
- **Anatomy.** A 28×16 track, 12px white thumb with `shadow.sm`. Off: track `border.control`. On: track
  `user.mark`, thumb moved 12px. Target 28×24.
- `role="switch"`. For settings that apply at once (Snap, Loop). A checkbox (14px, radius 3, 1.5px
  `border.control`; checked: `user.mark` with a check) is for lists and multi-select.

### Slider
- **Anatomy.** A 2px track in `border.control`, filled part in `user.mark`, 12px white thumb with a 1.5px
  `user.mark` edge. 24 high target. Drag is 1:1 from pointer-down anywhere on the track.
- **States.** Rest, hover (thumb edge 2px), dragging, focus (ring on the thumb), disabled. Arrow keys step,
  Shift ×10, Home and End jump. Pair it with a numeric field when the exact value matters.

### Tabs
- **Anatomy.** Labels in `body` 500, 16 apart, 36 high. Selected: `text.primary` 600 with a 2px `user.mark`
  underline on the header's bottom edge. The underline slides with `springs.snap`.
- **States.** Rest, hover, selected, focus. Radix Tabs; arrow keys move, selection follows focus.

### Tooltip
- **Anatomy.** `surface.inverse`, `text.inverse`, `caption`, padding 4×8, radius `sm`, optional keycap. No arrow.
  8px from its trigger.
- Names the control and shows its shortcut; never holds information that exists nowhere else. It is a
  `popover="hint"` shown by `interestfor` on its button (`ui/tip.tsx`): after 500ms the first time, at once
  while another is showing or within 300ms of one; Escape closes it. There is no `title` attribute anywhere.
  The keycaps are hidden from assistive technology, which gets the shortcut from `aria-keyshortcuts`.

### Popover
- **Anatomy.** `surface.overlay`, radius `lg`, `shadow.md`, padding 12. Optional `bodyStrong` title.
- Non-modal: no scrim, the canvas stays live. Light-dismiss on outside press and Escape; focus returns to the
  trigger. Grows from the trigger with `springs.popover`.

### Menu and context menu
- **Anatomy.** `surface.overlay`, radius `lg`, `shadow.md`, padding 4, min width 208. Items 28 high, radius `sm`,
  padding 0×8: 16px icon column (the check lives here for checkable items), label, shortcut right in `caption`
  `text.tertiary`, or a chevron for a submenu. Separators are 1px `border.subtle` with 4 above and below.
- **States.** Rest, highlighted (`state.hover`; pointer and keyboard share it), disabled (`text.disabled`),
  checked, destructive (`danger.text`, last, after a separator).
- Radix DropdownMenu and ContextMenu. Typeahead, arrow keys, Home and End. A context menu opens at the pointer on
  pointer-down for the right button, and from the keyboard with Shift+F10 or the menu key.

### Command palette
- **Anatomy.** 520 wide, radius `xl`, `shadow.lg`, no scrim tint beyond `surface.scrim`. Input row 44 high in
  `label` with a search icon; list padding 6; group names in `caption` `text.tertiary`; rows 32 high, radius `md`,
  with icon, label and keycaps or the item's location on the right; footer 32 high with key hints.
- **States.** Empty query (recent actions), results, active row (`state.hover`), no results ("No actions match
  'x'" and the nearest action), running.
- Opens with Ctrl/Cmd+K. `role="dialog"` with a combobox and listbox inside; the active row is
  `aria-activedescendant`. It lists every action in the app, including what agents can do.

### Toast
- **Anatomy.** `surface.overlay`, radius `lg`, `shadow.md`, min height 40, padding 6 / 12: status icon or agent
  dot, one sentence, one link-button action, optional dismiss. Bottom centre, above the lane; at most three stacked.
- **Variants.** Neutral, success, warning, danger, agent (rose dot and the agent's name).
- Polite live region (`role="status"`); errors use `role="alert"` and stay until dismissed. Others leave after 5s,
  paused while hovered or focused. The action repeats the flow's verb: "Video rendered · Show file".

### Dialog
- **Anatomy.** 400 wide, radius `xl`, `shadow.lg`, padding 20, over `surface.scrim`. Title (`title`), one short
  paragraph (`label`, `text.secondary`), actions right-aligned, 8 apart, lg buttons; the confirming action is last.
- Only for what cannot be undone: overwriting a file outside the workspace, reverting many transactions. The title
  is the question, the confirming button repeats its verb and count ("Revert 14 changes"), the other is "Cancel".
- Native `<dialog>` or Radix AlertDialog: focus is trapped, starts on the safe action, and returns to the trigger.
  Escape cancels.

### Panel and panel header
- **Anatomy.** `surface.panel`, separated from its neighbours by 1px `border.subtle`. Header 36 high, padding
  0×12 (6 on the side with icon buttons): tabs or a `bodyStrong` title, then icon buttons right.
- Panels resize by dragging their inner edge (a 1px line with an 8px target; double-click resets to 248; arrow
  keys resize when the handle has focus) and collapse to the edge they belong to with `springs.panel`.
- Each panel is a landmark with a name (`aside` with `aria-label="Layers"`).

### Layer tree row
- **Anatomy.** 28 high. Left padding 8 + 16 per level; 16px disclosure chevron (an empty 16px slot when there are
  no children); 16px type icon; name (`body`; top-level frames and scenes in `bodyStrong`); a tail with, in order,
  a gold diamond if the layer is animated, the agent's dot if an agent changed it since you last looked, then
  lock and visibility (on hover or focus, or always when set).
- **States.** Rest, hover, selected, selected with the panel not focused, keyboard focus, renaming (the name
  becomes a 24px field), hidden (`text.disabled`, eye-off shown), locked, drop target (a 2px `user.mark` line
  between rows, or `user.tint` on the row when dropping inside), agent-touched, animated.
- **ARIA.** A real tree: `role="tree"` with `aria-multiselectable`, rows are `role="treeitem"` with `aria-level`,
  `aria-expanded`, `aria-selected`, `aria-setsize` and `aria-posinset` (the list is virtualised). One tab stop.
  Up and Down move, Right expands or enters, Left collapses or goes to the parent, Home and End jump, typing a
  name jumps to it, Space toggles selection, Shift extends it, Enter renames, Delete removes (undoable). The
  dot and diamond have text alternatives ("changed by Claude Code", "animated").

### Property section
- **Anatomy.** Header 32 high with a `bodyStrong` title and small icon buttons (add, more) at the right edge.
  Rows of 24px controls, 8 apart, in a two-column grid with an 8 gutter; side padding 12; 12 below the last row;
  1px `border.subtle` between sections.
- **States.** Filled, empty (header only, title in `text.secondary`, a plus button), mixed, disabled.
- Labelled rows use a 72 label column in `text.secondary`. Sections appear in a fixed order so a property is
  always in the same place.

### Toolbar
- **Anatomy.** Floating on the canvas, top centre: `surface.overlay`, radius `xl`, padding 6, `shadow.md`; 28px
  icon buttons 2 apart; 1px separators 16 high between groups.
- **States.** Per button: rest, hover, pressed, selected (the current tool), focus, disabled.
- `role="toolbar"`, one tab stop, arrow keys move. Every tool has a single-letter shortcut shown in its tooltip.

### Timeline: track, block, playhead
- **Anatomy.** A sheet under the lane. Header 36: scene name, transport, timecode (`time.text`, mono), frame rate,
  snap, zoom. Below it a 248 label column (it lines up with the layers panel) and the time area: ruler 24 high
  with `numeric` labels and minor ticks. Tracks are grouped by layer: a 24 row on the panel names the layer
  once, and under it one 28 track on `surface.sunken` per animated property, its label indented.
- **Block.** See the canvas table. Rest (gold tint), hover (stronger tint), selected (solid gold, trim handles
  at both ends with a 24 target), dragging, muted, pending from an agent (dashed agent edge until accepted).
- **Playhead.** 1px gold line across ruler and tracks with an 11×14 head. Drag the head or click the ruler to
  scrub, 1:1. It never animates on its own except during playback.
- **Another person's playhead** (M20). A 1px line in their colour with a 7px cap under the ruler. While they
  play, it moves by the clock from where they were last heard.
- The sheet opens by dragging its top edge, by a flick (`springs.sheetFlick`), or with a key (`springs.panel`).
  Collapsed, only the header shows.
- **Keyboard.** The ruler is a slider (Left and Right move one frame, Shift one second, Home and End). Tracks form
  a grid: arrow keys move between blocks, Enter opens a block's properties, Alt+arrows nudge it, `[` and `]` trim.

### Agent lane chip
The signature component. One chip is one transaction.

- **Anatomy.** 24 high in a 40 lane, radius `md`, padding 6 / 8, gap 6: a state glyph, the transaction's verb and
  object in `body` 500 ("Add frame Pricing"), and a mono count of nodes touched when it is more than one. Chips
  run oldest to newest, left to right, grouped by agent; the agent's monogram and name sit in a 248 column at
  the left, which lines up with the layers panel. Review actions sit at the right.

| State | Treatment | Meaning |
|---|---|---|
| Pending | Transparent, 1px dashed edge in the agent's mark, text in the agent's text colour, spinner | The agent is still working on it; nothing is applied |
| Applied | The agent's tint, a 6px dot in its mark, text in its text colour | In the document, waiting for you |
| Accepted | Transparent, `border.default`, `text.secondary`, check icon | Yours now, so it loses the rose |
| Reverted | No edge, `text.tertiary`, struck through, undo icon | Taken out; kept in the lane as history |
| Hover | `tintStrong`; the canvas shows the agent-edit highlight on what it touched | |
| At the scrub position | 1px solid edge in the agent's mark | The document is shown as of this transaction |
| Focus | The standard ultramarine ring | Focus is yours |

- **At volume.** The strip scrolls without a scrollbar, so both ends fade. Past six chips, the accepted ones
  before the first chip that still waits fold into one "+N accepted" chip (`collapsed` in `model.ts`); it
  unfolds on press, and nothing folds while the pointer or focus is in the lane. A layer row keeps its rose
  dot only while the change that touched it waits: rose is for what is still the agent's.
- **Behaviour.** Click selects what the chip touched. Dragging along the strip scrubs the document through its
  history, 1:1. Each applied chip can be accepted or reverted (Enter, Backspace, or its menu); "Accept all" is the
  lane's one primary button. Reverting many at once is the one place the lane asks for confirmation.
- **ARIA.** The lane is a `toolbar` named "Agent changes"; each chip is a button whose name includes agent, action
  and state ("Claude Code, add frame Pricing, 9 layers, applied"). New chips are announced politely, batched.

### Empty states
- **Anatomy.** Centred in the empty region: a `displaySm` heading that names the situation, one sentence in
  `label` `text.secondary` that offers the next actions with their keys as keycaps, and at most one secondary
  button. No illustration.
- "Nothing on this page yet" / "Drop an image, press F for a frame, or connect an agent". Empty sections in the
  inspector are just their header with a plus button.

### Loading
- Nothing shows for the first 200ms. After that, **skeletons, not spinners**: static blocks in `state.pressed`
  with the size and position of what is coming (16px squares for icons, 8px-high bars for text), no shimmer and
  no pulse. Content cross-fades in over 120ms.
- A 12px spinner is for a single control that is busy (a pending chip, a busy button). Work with a known length
  (render, export) shows a determinate 2px bar in `user.mark` with the frame count in mono.
- The region has `aria-busy="true"` and a text alternative ending with an ellipsis ("Loading layers…").

## 12. Copy

- Sentence case. No exclamation marks. Labels, buttons and headings end without a full stop.
- Plain verbs, and the same verb through a flow: "Render video" produces "Rendering video…" and "Video rendered".
- Name things by what the user sees (layer, frame, block, change), not how the system is built (node,
  transaction, revision). "Transaction" is for the MCP docs.
- Errors say what happened and what to do: "Render stopped: the disk is full. Free 2 GB and render again". They do
  not apologise and are never just "Something went wrong".
- Empty states invite the next action and show its key.
- Agents are named ("Claude Code"), never "the AI". What an agent did is stated as fact, in the past tense:
  "Claude Code applied 3 changes".
- Numerals for counts ("3 to review"). Units are separated by a space except % and °. Ellipsis is "…".
- Confirmations repeat the verb and the count in the button.

## 13. Contrast

Computed by the build, not by hand: [design-system/contrast.md](design-system/contrast.md) lists every pair with
its ratio. The contract is `contrastPairs` in the tokens: 110 pairs covering every text level on every
surface, text on hover, pressed and selected rows, each role's text, mark and on-solid colours, each agent tint,
the three status colours, focus rings, control boundaries and the canvas overlay.

110 of 110 pass. Tightest: a block's label on its hovered tint, 4.60 against 4.5.

On hovered and selected rows tertiary text steps up to secondary: tertiary would be about 4.1:1 on a hovered
menu item and on `user.tintStrong`. The contract measures secondary there, and one rule in `styles.css` applies
it.

Failures found while building the system, and their fixes:

| Failed | Ratio | Fix |
|---|---:|---|
| Tertiary text on a hovered menu item | about 4.1 | tertiary becomes secondary on hovered and selected rows |
| Selected-block ring (`#8AA2FF`) against solid gold | 1.00 | the selected block is solid gold; unselected blocks are a tint |
| Gold, rose and `#5B7CFF` as text or lines (see §2) | 2.3 to 4.2 | separate `text` and `mark` shades per role |
| White on a `#5B7CFF` button | 3.6 | the primary button is `#3358F0` (5.5) |

Not covered by the contract, by design: disabled controls (exempt under WCAG 1.4.3), decorative hairlines
(`border.subtle`, `border.default`), the resting field edge (measured and reported, not enforced: see "Quiet
fields"), and canvas overlays against the user's own artwork, which the halo and the
solid readout labels handle.

## 14. Using the tokens

- **CSS / Tailwind.** Import `@klein/tokens/tokens.css` once. Map Tailwind's theme to the variables
  (`colors.surface.panel: 'var(--k-surface-panel)'`, `spacing`, `borderRadius`, `fontFamily`) so utilities cannot
  name a colour that is not a token. Do not use primitives or raw hex in components.
- **TypeScript.** `import { colors, canvasMetrics, springs, agentTint } from '@klein/tokens'` for CanvasKit, Motion
  and anything computed.
- **Visual regression.** M4's Playwright run should screenshot `preview.html`; it covers every
  component state without needing the app.
