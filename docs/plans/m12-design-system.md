# M12 Design System and Layout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the features agents reached for most, so screens and themes stop being override piles
([v1-product.md](v1-product.md) §5): variants and component properties, states, slots, variable collections with
modes, aliases and strings, more bindable properties, text and effect styles, mixed text runs, the missing layout
primitives, responsive sets and an accessibility lint. Codegen follows every model change; what it cannot export
it says in `warnings`. Carried from M11: codegen box accuracy on fresh agent pages (brief 1 had 69.7 to 93.4 %
of boxes within 1 px; target ≥ 95 %).

**Architecture:** everything new is data the existing `resolve` stage turns into plain frames before layout, so
layout, flatten, render, stills, video, the 3D screen and lint see ordinary nodes:

- **Variants are override layers on one base.** A component has `axes` (`{ style: ["primary", "ghost"], size:
  ["md", "sm"] }`, the first value of each is the base) and `variants`, a map from `axis=value` (or a
  comma-joined combination, `style=ghost,size=sm`) to props in the instance's own form: frame props plus
  `o:<path>:<prop>` overrides. An instance picks `variant: { size: "sm" }`. Resolve lays base, then each matching
  layer (single axes in axis order, then combinations), then the instance's own props. Changing the base changes
  every variant because a variant stores only what differs. Agents address a variant like a node inside an
  instance: `set { id: "btn@size=sm/label", props }` writes `variants["size=sm"]["o:label:<prop>"]`.
- **Component properties** (`properties: { label: { type: "text", node: "t1" }, icon: { type: "boolean", node: "i1" },
  glyph: { type: "swap", node: "g1" } }`) name the override an instance makes: a text property is the node's
  `content`, a boolean its `visible`, a swap the nested instance's `component`. Instances set
  `properties: { label: "Buy" }`. Codegen turns them into typed React props.
- **States** are the axis named `state` with values among `default`, `hover`, `pressed`, `focus`, `disabled`;
  codegen writes the classes that differ from `default` under `hover:`, `active:`, `focus-visible:` and
  `disabled:`.
- **Slots**: a frame inside a component with `slot: true`. An instance takes children; each goes into the slot its
  `slot` prop names (default: the component's first slot), replacing the slot's placeholder children. The
  children keep their own ids, so they are edited as ordinary nodes. Codegen passes the first slot as `children`
  and the others as named `ReactNode` props.
- **Collections and modes**: kind `collection` (child of the document, `modes: ["light", "dark"]`) holds variables;
  a variable's `value` is the first mode's and `values: { dark: … }` the others'. A variable may be a colour, a
  number, a string or an alias `{ alias: <variable id> }`. A frame's `mode: "dark"` picks that mode for its subtree;
  resolve binds each node with the nearest mode above it. Variables directly under the document still work
  (one mode, as in M9). Strings bind to `content`.
- **Styles**: kind `style` (child of the document) with text props (`font`, `size`, `weight`, `lineHeight`,
  `letterSpacing`) and/or effect props (`shadows`, `blur`). A node's `textStyle` / `effectStyle` names one; the
  style's values win over the node's own, which stay as the fallback (as a binding does).
- **Responsive sets** are the axis named `width` (values are widths in px as strings). Each breakpoint is an
  instance with `variant: { width: "390" }`, so it is the same tree kept in sync; codegen writes the variant's
  differences under `max-[…px]:`.
- **Layout primitives** live in `layout.ts` and `paint.ts`: `absolute` children in auto layout, `wrap`, `minW`
  `maxW` `minH` `maxH`, negative `gap` (Yoga has none: negative margins, as CSS needs too), `crossAlign:
  "baseline"` (Yoga's JS binding has no baseline function: child top margins from measured first baselines),
  `constraints` in non-auto frames (against the component's design size in an instance), per-side
  `strokeWidths` (inside the box, as a CSS border draws), `strokeCap` and `strokeDash`, `letterSpacing`, and a
  page `background`.
- **Mixed text**: a text's `runs: [{ start, end, weight?, size?, color?, font?, italic?, underline?, link? }]`
  are Skia text styles pushed over ranges, and `<span>`/`<a>` in code.
- **Accessibility lint** adds `contrast`, `target-size`, `text-size`, `flashing` and `reduced-motion` to `lint`,
  on resolved layers (so modes and variants are judged as drawn).

**Tech Stack:** as M11. No new dependency.

**Spec:** [v1-product.md](v1-product.md) §5 (and §12, §13: M12 must not block Explorations, the brand guard or
motion to code); [m11-agent-surface.md](m11-agent-surface.md) Deviations (benchmark table, box gap);
[m9-components-codegen.md](m9-components-codegen.md) (instances, overrides, bindings, codegen);
[../mcp.md](../mcp.md) §4 (budget).

## Global Constraints

- Everything in the M0 to M11 plans' Global Constraints still holds; one dark theme only; `maxDiffPixels: 5` for
  visual baselines.
- `tools/list` stays under 5,000 tokens (bytes / 3) in every mode. New capability arrives as props and ops in
  `klein_apply`, `klein_get_schema` topics and resources, and the skills; no new tool.
- `.klein` format version 2. Version 1 files read unchanged (migration test); every new prop is optional.
- Every new reference (variant, property node, slot, alias, style, swap) that no longer resolves is ignored by
  resolve and reported by lint as `orphan`, as an override is.
- Aliases and swaps are cycle-safe: an alias chain stops at 16 hops or a repeat; a swap counts toward the
  component cycle and expansion limits.
- Codegen treats every new string as untrusted, as M9 does: axis and property names become identifiers only
  through the namer; link hrefs are kept only for `https:`, `http:` and `mailto:`.
- Performance: a one-`set` apply at 49,898 nodes stays within M11's numbers (p50 83 ms, p95 106 ms), measured on
  an idle machine.

## File Structure

```
packages/core/src/schema.ts            collection, style kinds; axes, variants, variant, properties, slot, mode,
                                        values, alias, textStyle, effectStyle, runs, layout and stroke props
packages/core/src/codec.ts             format version 2 and its migration
packages/core/src/resolve.ts           variants, properties, slots, styles, modes, aliases, strings, stops
packages/core/src/layout.ts            absolute, wrap, min/max, negative gap, baseline, constraints
packages/core/src/apply.ts             variant addresses, refs in alias/style/swap, slot checks
packages/core/src/a11y.ts              contrast, target size, text size, flashing, reduced motion (new)
packages/core/src/lint.ts              runs a11y; orphans for the new references
packages/render/src/paint.ts           runs, letter spacing, per-side strokes, caps and dashes
packages/codegen/src/index.ts          typed props, variants, states, slots, modes, tokens.json, responsive,
                                        layout primitives, runs; box fixes
packages/host/src/docs.ts              topics: components, variables, layout, a11y
packages/mcp/skills/*/SKILL.md         recipes for variants, modes, responsive, a11y
apps/editor/src/ui/*                   variants, properties, slots, modes, styles, breakpoints, overrides, runs
bench/score.ts                         exact checks for variants, slots and modes
e2e/design-system.spec.ts              hover state in Chrome, responsive at 390, editor flows (new)
```

## Review Focus

1. **Variant layering is exact:** for random bases, axes, layers and instance overrides, an instance's resolved
   props equal base ⊕ matching layers ⊕ own, and a change to the base shows in every variant that does not
   override that prop (property test).
2. **Old files unchanged:** every fixture and eval sample parses at version 1 and evaluates to the same layers
   after migration (test).
3. **No unbounded resolve:** alias cycles, swap cycles and slots that name a node outside the component all
   resolve, draw and lint without hanging.
4. **Hostile names in codegen:** axis values, property names, mode names and link hrefs from the document come
   out as inert literals and the code compiles.
5. **Budget:** tools/list tokens before and after, in every mode.

### Task 0: Box accuracy on fresh agent pages

- [x] Reproduce brief 1 (smoke run; M11's run folders were not kept); list every box off by more than 1 px and
  group by cause.
- [x] Fix each cause in codegen or layout with a failing codegen test first; run 1's landing page stays ≥ 278 of
  285.

### Task 1: Schema and format version 2

- [x] Tests first: every new prop's accepted and refused values; `collection` and `style` kinds and their places;
  a version 1 file reads and saves as version 2 with the same nodes.

### Task 2: Resolve

- [x] Variants, properties, slots, styles, modes, aliases, strings, gradient stop and per-property binds, each
  with unit tests; the layering property test; orphans for each dangling reference.

### Task 3: Layout primitives and painting

- [x] One layout unit test per primitive against hand-computed CSS numbers; render tests for runs, letter
  spacing, per-side strokes, caps and dashes, page background.

### Task 4: Apply

- [x] Variant addresses, `$ref` and `name:` in aliases, styles and swaps; swap cycles refused; brief 4's set in
  one call of ≤ 12 ops.

### Task 5: Codegen

- [x] Typed props, variants, states, slots, modes as `[data-mode=…]` CSS variables, `tokens.json` (DTCG),
  responsive `max-[…]:` classes, every layout primitive, runs; a box test per primitive; hostile-name test.

### Task 6: Accessibility lint

- [x] A fixture with known failures reports exactly them; the eval's four samples' contrast issues listed by hand
  and committed.

### Task 7: MCP surface

- [x] Topics and skills; the skills' name test; tools/list size printed; `bench/score.ts` checks the real props.

### Task 8: Editor

- [x] Select and override inside instances; variant pickers and property controls on instances; axes, properties
  and slots on components; push overrides to a variant; collections and modes; styles; breakpoints; text runs
  (bold, italic, colour) while editing. e2e per flow; visual baselines updated only where the UI changed.

### Task 9: Phase acceptance

- [x] `npm run check`, full e2e, CI on three OSes, `scripts/bench-m10.ts`, the benchmark (3 × 5, Opus) once.

## Deviations

- **§5 rows, as verified:** brief 4's button set is one call of 12 ops (`apply` test); an exported button changes
  on hover and press and a disabled one is disabled in Chrome (codegen-design.spec); a Card instance with its slot
  as a prop (codegen test, and brief 2 run 3 of the benchmark); brief 5's dark theme is one `set mode` per frame
  (test); one bind test per bindable prop; a style edit restyles every user; runs render and export as spans,
  with Ctrl+B/U while typing (design-system-editor.spec); one layout unit test and one Chrome box test per
  primitive; brief 5's mobile page in 2 calls, a source text edit reaching every width; the exported page at
  390 px within 2 px of the 390 variant; the a11y fixture reports exactly its failures; the eval's four samples'
  contrast issues are listed by hand in [../evaluation/contrast-m12.md](../evaluation/contrast-m12.md) (30, all
  real).
- **Not built, or narrower than planned:** in the editor, Ctrl+B is weight 700 and Ctrl+U underline; italic and
  run colour are set through the agent only. The canvas draws the base while a variant is being edited (the panel
  says which variant takes the change). There is no "push this instance's overrides to a variant" button: a
  variant is edited directly. SVG export draws runs as one style (`shortcut:` in the code). In codegen a variant
  picked for a nested instance by an override is not passed through: the nested call keeps its base (found by the
  benchmark, `shortcut:`).
- **Security review (three medium findings), fixed test first:** the limits miscounted swap and slot depth;
  `__proto__` keys were accepted in record props; resolve cast axes unchecked. A fast-check property (600 runs)
  covers the limits, and the `.klein` load path is tested. Codegen now counts a component's variant combinations
  before listing them; the schema caps them at 256.
- **a11y cost:** contrast composites the layers painted before each text, so `klein_check` at 49,898 nodes went
  from 24 ms to 110 ms. Lint after `klein_apply` skips the a11y rules on screens over 5,000 layers
  (`A11Y_ON_APPLY`); `klein_check` always runs them.
- **Box accuracy on fresh agent pages:** M11's brief 1 was 69.7, 87.5 and 93.4 % within 1 px. The eval's run 1
  landing is 285 of 285 (M10: 278). In this phase's benchmark, brief 1 measured 100, 71.7 and 100 %; run 2 was one
  codegen bug (a nested instance's variant override became a class prop that wiped the nested button's padding),
  fixed in 8ff93e9, after which all three are 100 %.
- **tools/list (bytes / 3):** 4,869 in `all` mode (M11: 4,836); `design` 4,581, `motion` 4,697, `review` 2,423.
  No new tool.
- **Performance:** `node scripts/bench-m10.ts 10000,49900` on the idle reference machine (nothing else heavy running, load
  1.7):

  | Nodes | One `set` p50 / p95 | 500-op batch | `klein_check` | M11 |
  |---|---|---|---|---|
  | 9,998 | 15.0 / 36.0 ms | 110 ms | 21.5 ms | 14.5 / 29.5 ms, 107 ms, 4.1 ms |
  | 49,898 | 88.2 / 116.3 ms | 323 ms | 110 ms | 83.0 / 105.6 ms, 324 ms, 24.1 ms |

  The one-`set` numbers are 6 and 10 % over M11's recorded ones. M11's code measured the same day on this machine
  gave 90.6 / 146.5 ms, so the difference is within the machine's spread; it was not chased further.
- **Flakes found and fixed at the root:** design-system-editor's "light and dark" test failed on CI and about 1 run
  in 10 locally. A new variable's row is first drawn under the overlay's draft id and was keyed by id, so it
  remounted when the real id arrived and dropped what was typed. Rows in Variables and Styles are now keyed by
  place, and the retry added in 18ca7c8 is removed (30 of 30 runs pass).
- **CI:** turned off by the owner part-way through the phase. Verification is local only, on Linux: `npm run check`
  (711 tests) and the full e2e (90 passed in 4.8 min) at 8ff93e9. Windows and macOS were not run for the final
  commits.

### The benchmark, once, at the end of M12

`npm run bench` at `84116b2` (the later commits before it changed only tests and formatting) on the reference machine, Opus, sealed as in M11. Brief 1 was scored with
`--boxes` afterwards. Benchmark spend: $30.35; smoke runs while building: $10.68, $0.68 over the $10 allowed.

| Brief | Runs passed | Cost per run | Calls per run | What failed | M11 |
|---|---|---|---|---|---|
| 1 Landing + export | 2 / 3 (3 / 3 after 8ff93e9) | $2.00, $1.82, $2.16 | 33, 24, 37 | run 2: boxes 71.7 % | 0 / 3 |
| 2 Five-screen flow | 1 / 3 | $1.79, $1.83, $2.29 | 30, 32, 36 | runs 1, 2: 1 × n spacer frames | 0 / 3 |
| 3 18 s launch video | 3 / 3 | $1.46, $1.38, $1.53 | 39, 34, 35 | | 2 / 3 |
| 4 Design-system sheet | 2 / 3 | $2.41, $2.32, $2.24 | 35, 38, 39 | run 1: no `resolved` reads | 0 / 3 |
| 5 Edit someone's file | 0 / 3 | $2.45, $2.08, $2.61 | 61, 48, 67 | dark theme by mode but 49 to 56 ops (≤ 20); the device shows a copy (M14) | 0 / 3 |

Per pass: 198, 176 and 214 calls at $10.10, $9.42 and $10.83 (M11: 196 to 198 calls, $9.84 to $10.50). Nothing
regressed. Of the targets, briefs 1 and 4 pass 2 of 3. Brief 2 does not: the cards are components with slots now,
and the remaining failure is the agent's own spacer frames. Brief 5 uses a mode in every run but still restyles
layer by layer, and needs M14's live device.
