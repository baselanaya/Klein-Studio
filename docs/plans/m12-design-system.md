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

- [ ] Reproduce brief 1 (smoke run; M11's run folders were not kept); list every box off by more than 1 px and
  group by cause.
- [ ] Fix each cause in codegen or layout with a failing codegen test first; run 1's landing page stays ≥ 278 of
  285.

### Task 1: Schema and format version 2

- [ ] Tests first: every new prop's accepted and refused values; `collection` and `style` kinds and their places;
  a version 1 file reads and saves as version 2 with the same nodes.

### Task 2: Resolve

- [ ] Variants, properties, slots, styles, modes, aliases, strings, gradient stop and per-property binds, each
  with unit tests; the layering property test; orphans for each dangling reference.

### Task 3: Layout primitives and painting

- [ ] One layout unit test per primitive against hand-computed CSS numbers; render tests for runs, letter
  spacing, per-side strokes, caps and dashes, page background.

### Task 4: Apply

- [ ] Variant addresses, `$ref` and `name:` in aliases, styles and swaps; swap cycles refused; brief 4's set in
  one call of ≤ 12 ops.

### Task 5: Codegen

- [ ] Typed props, variants, states, slots, modes as `[data-mode=…]` CSS variables, `tokens.json` (DTCG),
  responsive `max-[…]:` classes, every layout primitive, runs; a box test per primitive; hostile-name test.

### Task 6: Accessibility lint

- [ ] A fixture with known failures reports exactly them; the eval's four samples' contrast issues listed by hand
  and committed.

### Task 7: MCP surface

- [ ] Topics and skills; the skills' name test; tools/list size printed; `bench/score.ts` checks the real props.

### Task 8: Editor

- [ ] Select and override inside instances; variant pickers and property controls on instances; axes, properties
  and slots on components; push overrides to a variant; collections and modes; styles; breakpoints; text runs
  (bold, italic, colour) while editing. e2e per flow; visual baselines updated only where the UI changed.

### Task 9: Phase acceptance

- [ ] `npm run check`, full e2e, CI on three OSes, `scripts/bench-m10.ts`, the benchmark (3 × 5, Opus) once.

## Deviations

Filled in as the phase is built.
