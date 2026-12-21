# M13 Vector and Interchange Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the route in from Figma, icons and code, and the route out to HTML ([v1-product.md](v1-product.md) §6):
SVG import and export sets, a Figma plugin, the Lucide icon set, custom fonts, markup import, HTML/CSS export and
`klein export code`, the pen tool and booleans, blend modes and masks. Carried from M12: SVG export draws each
text run in its own style; codegen passes a nested instance's variant through; the editor sets italic and run
colour and pushes an instance's overrides to a variant; agents stop drawing spacer frames and restyling layer by
layer (brief 2 and brief 5 of the M12 benchmark).

**Architecture:** every import is a translation into ordinary nodes inside one `klein_apply` transaction, so it is
reviewable, revertible and drawn, linted and exported like anything else:

- **Lowered ops.** `klein_apply` gains `icon`, `markup` (`jsx`, `html` or `svg`), `boolean`, `outline` and
  `flatten`. Core's `applyBatch` takes an optional `lower(op, nodes)` that turns an op it does not know into
  plain `create`/`set`/`delete` ops, run in place under the same `op_index`, so problems point at the op the agent
  wrote and the transaction stays atomic. The host supplies `lower`; it needs CanvasKit (PathOps, SVG path
  parsing) and the icon data, which core does not carry.
- **SVG in** is a hand-written, bounded tokenizer (no DOCTYPE, no entities but the five predefined and numeric
  ones, no external anything) feeding a translator: groups become groups, shapes become rects, ellipses and paths
  (transforms baked into path data with CanvasKit), gradients become Klein gradients in the unit box, `clipPath`
  becomes a mask, text becomes text. What it drops (filters, scripts, `foreignObject`, external `href`) is listed
  in `warnings`. `klein_import_asset` registers an `.svg` (the bytes, refused if hostile) and returns its hash;
  `{op:"markup", svg: <hash or text>}` places it.
- **Masks and blend modes** are props: `mask: true` on a shape clips the siblings after it (a vector clip: the
  shape's outline), `blend` names a CSS/Skia blend mode. Evaluate turns a mask into a `Clip` with a path; render,
  SVG export and codegen read clips and blends.
- **Booleans** are flattened through Skia PathOps (`Path.MakeFromOp`): `{op:"boolean", ids, operation}` replaces
  its operands with one path; `outline` turns a stroke into a filled path; `flatten` turns a shape or group into a
  path. Path geometry gains `fillRule` and `strokeJoin`.
- **Markup in** inverts codegen: a table of the Tailwind classes codegen writes (and common ones agents write) maps
  to Klein props; an HTML `style` attribute goes through the same CSS-to-props step. Unknown classes and
  properties are warnings, never errors. **HTML out** runs codegen on the resolved tree and writes the classes as
  real CSS rules from the same table, with `[data-mode]` variables per mode: no build step.
- **Fonts** are a `font` kind under the document (`family`, `weight`, `italic`, `asset`, `licence`). Import reads
  the font's name and OS/2 tables (WOFF2 through Node's Brotli) for family, style and licence; stills, video,
  the editor and the exported page load it; codegen copies the file only when the licence allows redistribution.
- **Icons** are Lucide's (ISC) as data in the package with its notice; `{op:"icon", name, at}` inserts a stroked
  path; `klein://icons?q=` and the `icons` schema topic search names and tags.
- **The Figma plugin** (`plugins/figma/`, never published) exports a selection with Figma's own SVG export and
  writes the auto-layout of each frame into the SVG as a `<metadata>` JSON hint keyed by layer id; SVG import turns
  hinted groups into auto-layout frames. No `.fig` is ever read (landscape §7.1).

**Tech Stack:** as M12. New dependency: Lucide's icon data (`lucide-static`, ISC), checked in as generated JSON.
CanvasKit's PathOps and SVG path parser are already installed; no XML or font library is added.

**Spec:** [v1-product.md](v1-product.md) §6 (and §12, §13); [m12-design-system.md](m12-design-system.md)
Deviations (the carried items, the benchmark table); [../research/landscape-2026-12.md](../research/landscape-2026-12.md)
§7.1 (no `.fig`, licences per asset); [../mcp.md](../mcp.md) §4 (budget).

## Global Constraints

- Everything in the M0 to M12 plans' Global Constraints still holds; one dark theme only; `maxDiffPixels: 5` for
  visual baselines.
- `tools/list` stays under 5,000 tokens (bytes / 3) in every mode; no new tool. New capability is ops, arguments on
  tools with matching annotations, topics and resources, and the skills.
- `.klein` format version 3. Version 2 files read unchanged (migration test); every new prop is optional.
- **SVG, fonts and markup are untrusted.** Each parser has a byte cap, a node cap and a depth cap; refuses DOCTYPE
  and entity declarations; never fetches or opens anything it names; and has a fuzz/property test. Export paths
  stay confined to `klein-out/`.
- A font file is copied into an export only when its recorded licence allows it.
- Performance: a one-`set` apply at 49,898 nodes stays within M12's numbers (p50 88 ms, p95 116 ms), measured on
  an idle machine.

## File Structure

```
packages/core/src/schema.ts            font kind; blend, mask, fillRule, strokeJoin, italic (text, runs)
packages/core/src/codec.ts             format version 3 and its migration
packages/core/src/apply.ts             lower(op, nodes) for ops core does not know
packages/core/src/evaluate.ts          masks as clips with paths; blend on layers
packages/core/src/lint.ts              spacer frames in auto layout (advisory)
packages/render/src/paint.ts           path clips, blend modes, fill rule, joins, italic
packages/render/src/svg.ts             runs per style, masks, blends; sets at several scales
packages/render/src/pathops.ts         boolean, outline, flatten (new)
packages/render/src/svg-import.ts      SVG tokenizer and translator (new)
packages/render/src/font-info.ts       name/OS2 tables of TTF, OTF, WOFF2 (new)
packages/codegen/src/index.ts          blend, masks, nested variants, fonts, an HTML emitter
packages/codegen/src/css.ts            the class table: classes to CSS, CSS to props (new)
packages/codegen/src/markup.ts         restricted JSX + Tailwind and HTML + inline CSS to ops (new)
packages/host/src/lower.ts             the host's lower(): icon, markup, boolean, outline, flatten (new)
packages/host/src/icons.ts, icons/     Lucide data, its LICENSE, search (new)
packages/host/src/tools.ts             ops in klein_apply, svg and fonts in klein_import_asset, html and sets in klein_export
packages/mcp/src/cli.ts                klein export code
packages/mcp/skills/*/SKILL.md         icons, markup, svg, booleans; gap and padding, not spacers; modes, not restyles
plugins/figma/                         manifest, code, its tests (new; not published)
apps/editor/src/                       pen tool, booleans, blend and mask, italic and run colour, push to variant
fixtures/svg/                          20 import fixtures and the hostile set (new)
e2e/                                   svg import vs Chrome, html export boxes, pen tool, fonts
```

## Review Focus

1. **Hostile input is inert:** a script, an event handler, an external or `javascript:` href, a DOCTYPE with
   entities (billion laughs), 10 MB of path data, 10,000-deep nesting and a font with lying table offsets each
   import inert or are refused quickly; nothing is fetched (test with a network spy).
2. **Lowering is atomic:** a lowered op that fails leaves nothing applied, and its problems carry its own
   `op_index`.
3. **PathOps on degenerate paths:** zero-length, self-intersecting and coincident-edge operands give a path or a
   clear problem, never a crash or a hang (property test).
4. **Round trips:** brief 2's home screen exported to React and imported back keeps ≥ 95 % of boxes within 1 px;
   a Figma-style SVG with a layout hint comes back with auto layout.
5. **Budget:** tools/list tokens before and after, in every mode.

### Task 0: Plan and foundation

- [ ] This plan. Format version 3 with its migration test; the new props and the `font` kind.
- [ ] `lower` in `applyBatch` and the host's `lower` skeleton; problems keep the agent's `op_index`.

### Task 1: Blend modes and masks

- [ ] Evaluate, render, SVG export and codegen (`mix-blend-mode`, clip paths); golden stills.

### Task 2: Booleans, outline, flatten

- [ ] PathOps ops with property tests on degenerate paths.

### Task 3: SVG import and the Figma plugin

- [ ] Tokenizer and translator; 20 fixtures within a perceptual threshold of Chrome; the hostile set; the plugin and
  its round trip.

### Task 4: Icons and agent habits

- [ ] Lucide data and notice, the `icon` op, `klein://icons?q=`; the spacer lint hint, skills and topics for gap,
  padding and modes.

### Task 5: Fonts

- [ ] Import with licence; stills, video, editor and exported page; codegen copies only what the licence allows.

### Task 6: Markup import, HTML export, `klein export code`

- [ ] The class table; JSX and HTML import with warnings; the round trip; HTML export with the Chrome box test; the
  CLI compared with the tool.

### Task 7: SVG export sets and runs; codegen nested variants

- [ ] One call writes a 1×/2×/3× set; each run in its own style; a nested instance's variant passes through.

### Task 8: Editor

- [ ] Pen tool (draw, edit a handle), booleans, blend and mask, italic and run colour, push overrides to a variant;
  e2e per flow.

### Task 9: Phase acceptance

- [ ] `npm run check`, full e2e, `scripts/bench-m10.ts`, the benchmark (3 × 5, Opus) once.

## Deviations

Recorded 2026-12-21, on the reference machine. The task checkboxes above were not kept up during the phase; the
commits from `39f8439` to `040cd6b` are the record.

- **Tagged with a known miss:** brief 4 (0 of 3; M12 2 of 3) fails only on `resolved` reads. The Figma plugin is
  unit-tested and has not been run inside Figma.
- **Performance:** closing the phase found a one-`set` apply 16 ms (19 %) slower than M12 at 49,898 nodes, from two
  causes. (1) `lowerFor` opened the document once more per `klein_apply`, and each open reads and compares the
  whole file (8 MB here): about 10 ms, found by timing M13's commits (`29dcb50`). The open that serves only the
  approval check now happens only when the batch deletes something. (2) Layout merged a node's whole props over the
  defaults to read one of them, and M13 made that object larger: about 6 ms. `propOf` reads one prop.
  Five alternating runs of 60 `set`s per version on a saved board, median p50 (range): M12 81.0 ms (80.6 to 84.8),
  M13 before 96.6 (93.9 to 97.8), after 80.8 (77.8 to 84.1). `node scripts/bench-m10.ts 10000,49900` after:

  | Nodes | One `set` p50 / p95 | 500-op batch | `klein_check` | M12 as recorded (set) |
  |---|---|---|---|---|
  | 9,998 | 14.8 / 22.2 ms | 112 ms | 22.4 ms | 15.0 / 36.0 ms |
  | 49,898 | 92.4 / 120.5 ms | 327 ms | 111 ms | 88.2 / 116.3 ms |

  M12's code measured the same day with the same script gave 92.6 to 95.7 ms p50, so the rest is the machine's day.
- **Approval hole, fixed test first:** the check that asks the person before a page is deleted reads a dry run, and
  the dry run did not know M13's lowered ops. A batch with an `icon` (or any lowered op) beside the delete failed
  the dry run, so the page went without asking. The dry run now lowers too.
- **Tests:** `playwright.config.ts` no longer passes `--enable-features=Vulkan`: with it, 12 of 12 fresh Chromes
  lost their first WebGL context on the reference laptop; without it 0 of 12, on the same GPU. The stage test
  counted every Klein browser on the machine and failed beside other tests; it now counts its own.
- **Checks:** `npm run check` (857 tests) and the full e2e (121 tests; those with a speed budget run alone, the
  other 115 with `--workers=3`) pass. Windows and macOS were not run.

### The benchmark, once, at the end of M13

At `ee0bc42` (which holds M14's `stagger` op too), Opus 5.5, sealed as in M12, `--boxes`. 18 runs, $35.18. Briefs 1,
2, 4 and 7 ran up to three at a time, briefs 3 and 5 alone.

| Brief | Runs passed | Cost per run | Calls per run | What failed | M12 |
|---|---|---|---|---|---|
| 1 Landing + export | 0 / 3 (3 / 3 after the fixes) | $2.21, $2.86, $2.11 | 33, 49, 36 | boxes 81.0, 69.0, 74.3 % | 2 / 3 |
| 2 Five-screen flow | 2 / 3 | $2.59, $2.58, $2.00 | 34, 46, 30 | run 1: hand-built cards | 1 / 3 |
| 3 18 s launch video | 0 / 3 | $2.28, $1.94, $2.06 | 57, 53, 55 | calls (≤ 40); run 3: 4 `klein_job` calls | 3 / 3 |
| 4 Design-system sheet | 0 / 3 | $2.48, $2.29, $2.47 | 31, 34, 34 | no `resolved` reads | 2 / 3 |
| 5 Edit someone's file | 0 / 3 | $1.77, $1.87, $1.86 | 53, 57, 53 | dark theme in 53 to 60 ops (≤ 20); the device shows a copy (M14) | 0 / 3 |
| 7 Import and HTML | 3 / 3 | $0.64, $0.56, $0.61 | 23, 25, 28 | | new |

- **Brief 1, two exporter bugs, both older than M13, fixed test first.** (1) Fill siblings with different padding came
  out unequal in Chrome: CSS starts an item at its own padding, Klein at nothing. They now all start from the largest
  padding among them. (2) A text property set on an instance inside another component was dropped, so the exported
  code said the component's own words. It is now passed down as a prop; a boolean or swap property set there still is
  not, and warns. The same three files, exported again: 337 of 337, 384 of 384 and 338 of 338 boxes within 1 px.
- **Brief 3:** every run took 10 or 11 `klein_get_schema` calls: one topic a call, `fonts` alone refused, and one wrong
  kind refusing the rest (M13 had cut the kinds from the tool's description). One call now takes a list of topics,
  answers `fonts` alone, and gives the known kinds with a note on the unknown ones. The runs also took 13 to 17
  renders and 7 exports each. Run again at `b5b9e37`, three runs, $4.86: 36, 33 and 40 calls, 2 or 3 of them lookups,
  and 2 of 3 pass. Run 2 fails on a fourth `klein_job` call: its 1080p60 export took over 75 s (M14 Task 2).
- **Brief 4:** the agents checked with stills and by reading bindings. The tool's text on `resolved` did not change.
- **For M14, from all three runs of brief 3:** lint compares layers that are never on screen together; a stage draws
  behind every 2D layer and nothing says so; blocks cannot reach a device's page (Task 3); `suggest_camera` only
  centres the device; a faint dashed line where the floor shadow ends.
