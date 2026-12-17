# Design pass: dark-only Klein Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Klein Studio a dark-only product and land items 1 to 9 of the December 2026 design review.

**Architecture:** The tokens package stays the single source: one `colors` scheme replaces `themes`, the build
emits one `:root` block and keeps the contrast contract. Component changes are CSS in
`apps/editor/src/styles.css` plus small React edits; logic that decides something (which layers still carry an
agent dot, which chips collapse, how tracks group, how two padding fields read four sides) lives in
`model.ts`, `motion.ts` and a new `padding.ts`, each with unit tests.

**Tech Stack:** TypeScript strict, React 19, Vite, CanvasKit, Radix dropdown menu, Playwright with real Chrome,
axe-core, vitest, biome.

**Spec:** `docs/design-review-2026-12.md` (sections 4, 5, 6), `docs/decisions.md` row 9, `docs/design-system.md`.

## Global Constraints

- One dark theme. No `data-theme`, no `prefers-color-scheme`, no light baselines. `color-scheme: dark`.
- Colour roles do not move: ultramarine is the person, rose is agents, gold is time.
- `node packages/tokens/scripts/build.ts --check` passes; every semantic colour is built from a primitive.
- `npm run check` is green before every commit. axe-core reports zero violations.
- Playwright runs with `--workers=1`. Nothing is changed because a perf test failed.
- Baselines are regenerated once, at the end, after each image has been looked at.
- Demo recordings and the M6 fps re-measure run only when `pgrep -f "$KLEIN_CI_WAIT_FOR"` finds nothing.
- Commits are local. No push, no rewriting of commits on origin.
- Item 10 (panel resize, eyedropper, document colours) is out of scope.

## Values (from the review, section 5)

| Token | Value |
|---|---|
| `surface.canvas / sunken / panel / raised / overlay / thumb / inverse` | `#121316 / #18191D / #1E2024 / #282A30 / #2E3037 / #383B43 / #ECEEF1` |
| `surface.scrim` | black 60% |
| `border.subtle / default / field / fieldHover / control` | white 8% / white 14% / white 10% / white 20% / `#787D88` |
| `text.primary / secondary / tertiary / disabled / inverse` | `#ECEEF1 / #B3B7BF / #9DA2AC / #5C616B / #121316` |
| `user.solid / solidHover / solidPressed / onSolid` | `#3358F0 / #2848D8 / #1A3FD0 / #FFFFFF` |
| `user.mark / text` | `#5B7CFF / #8AA2FF` (unchanged) |
| `brand.tile / onTile` | `#002FA7 / #FFFFFF` |
| `canvas.blockFill / blockBorder / blockText` | gold 500 at 24% / `#C9A227` / `#DFC458` |
| `canvas.frameEdge` (new) | white 14% |

## Review Focus

1. A select in Firefox (no `appearance: base-select`): it must still read as a Klein field with one chevron,
   and its popup must be dark. Covered by `color-scheme: dark` and the `appearance: none` base rule; checked by
   eye in Task 6, not by a test (the suite runs Chrome only).
2. A browser without `interestfor`: icon buttons must keep their accessible names. `aria-label` stays on every
   trigger, so a missing tooltip loses only the hint. Asserted by the existing role and name queries in e2e.
3. Padding whose sides differ when the panel shows two fields: the field must say "Mixed" and not overwrite
   the other side until typed in. Unit test in Task 8 (`padding.test.ts`).
4. A lane with many accepted chips and one pending chip in the middle: the pending chip must never be hidden.
   Unit test in Task 7 (`collapsed`).
5. A track whose layer was deleted: the group still renders with an empty name and does not throw. Unit test
   in Task 5 (`timelineGroups`).

---

### Task 1: Dark-only (review item 1)

**Files:**
- Modify: `packages/tokens/src/index.ts`, `packages/tokens/scripts/build.ts`
- Delete: `apps/editor/src/theme.ts`, `apps/editor/test/theme.test.ts`, every `*-light-linux.png` baseline,
  `docs/design-system/screenshots/editor-light-*.png`
- Modify: `apps/editor/src/main.tsx`, `ui/app.tsx`, `actions.ts`, `canvas.ts`, `ui/lane.tsx`, `styles.css`,
  `apps/editor/index.html`, `scripts/demo-m2.ts`, `e2e/visual.spec.ts`, `e2e/a11y.spec.ts`, `e2e/motion.spec.ts`,
  `docs/design-system/preview.html`
- Rename: `*-dark-linux.png` baselines lose the `-dark` suffix

**Interfaces:**
- Produces: `export const colors: ColorScheme`, `agentTint(index: number): AgentTint`,
  `shadows: Record<"sm" | "md" | "lg", ShadowLayer[]>`. `ThemeName` and `themes` are gone.
  `globalThis.KLEIN_TOKENS.colors` replaces `.themes` for the preview page.

- [ ] Remove the `light` scheme, `ThemeName`, `themes`, `shadows.light`; export `colors`; drop the theme
  argument of `agentTint`.
- [ ] `build.ts`: one `:root { color-scheme: dark; ... }`; no `[data-theme]`, no `prefers-color-scheme`, no
  same-shape assertion. The contrast report has one table.
- [ ] Editor: delete `theme.ts` and its test, the theme menu group, the three theme actions and `setTheme`
  from `ActionContext`; `canvas.ts` reads `colors`. `index.html`: `color-scheme` `dark`, `theme-color` `#1E2024`.
- [ ] e2e: remove the `for (const scheme ...)` loops and `emulateMedia`; snapshot names without the scheme.
- [ ] `grep -rn "themes\.\|ThemeName\|data-theme\|prefers-color-scheme" apps packages scripts e2e` finds nothing.
- [ ] `npm run check` green; commit `feat(tokens, editor): one dark theme`.

### Task 2: Neutral ladder and text levels (item 2, P8)

**Files:** `packages/tokens/src/index.ts`, `apps/editor/src/styles.css`

- [ ] Replace the neutral ramp with the values above; add `surface.thumb`; prune primitives nothing reads
  (grep `primitives.` in `scripts/`, `apps/`, `docs/design-system/preview.html` first).
- [ ] Contract: tertiary text is no longer measured on hovered overlay rows or on `user.tintStrong`; secondary
  is. Add primary and secondary on `surface.thumb`.
- [ ] CSS rule that encodes it: inside a hovered, highlighted, active or selected row, `.c-3`, `.short`,
  `.mono`, `.tail` and `.chev` take `--k-text-secondary`.
- [ ] Fields inside `.k-picker` and `dialog` use `--k-surface-sunken`.
- [ ] `node packages/tokens/scripts/build.ts` passes; `npm run check`; commit.

### Task 3: Quiet fields (item 3)

**Files:** `packages/tokens/src/index.ts`, `packages/tokens/scripts/build.ts`, `apps/editor/src/styles.css`,
`docs/design-system.md`

- [ ] Add `border.field`, `border.fieldHover`. `.k-field`, `.k-textarea` use them; focus keeps the 2px ring.
- [ ] `build.ts`: under `prefers-contrast: more`, `--k-border-field: var(--k-border-control)` and
  `--k-border-field-hover: var(--k-text-secondary)`.
- [ ] `export const contrastExemptions: ContrastPair[]` in tokens; the report prints them in a "Deliberate
  departures" table with their measured ratios, and the build does not fail on them.
- [ ] `docs/design-system.md`: a short section stating the departure from 1.4.11 for the resting field edge,
  what still identifies the control, and the high-contrast path.
- [ ] Commit.

### Task 4: Klein Blue (item 4, P11 brand tile only)

**Files:** `packages/tokens/src/index.ts`, `apps/editor/src/styles.css`, `apps/editor/index.html`

- [ ] `user.solid` values above; `brand` group; contract pair `brand.onTile` on `brand.tile`.
- [ ] `.brand`: 20px tile, radius 4, `--k-brand-tile`, a white 6 by 9 portrait mark. Favicon matches.
- [ ] Lines that used `--k-user-solid` (`.k-tree-drop`, `.k-tree-row.is-target`) move to `--k-user-mark`:
  `#3358F0` is a fill, not a line.
- [ ] Commit.

### Task 5: Timeline blocks and grouped tracks (item 5)

**Files:** `apps/editor/src/motion.ts`, `apps/editor/test/motion.test.ts`, `apps/editor/src/ui/timeline.tsx`,
`apps/editor/src/styles.css`, `packages/tokens/src/index.ts`, `e2e/motion.spec.ts`

**Interfaces:**
- Produces: `timelineGroups(rows: readonly Row[]): { target: Id; name: string; rows: Row[] }[]` and
  `minorTicks(step: number): number` (how many minor divisions one labelled step has).

- [ ] Test: rows for targets `a, a, b` group as `[a: 2 rows, b: 1 row]`, order kept; a row with `name: ""`
  still groups; no rows gives `[]`.
- [ ] Implement; render each group as `div[role=group][aria-label=name]` holding a layer row and a `ul` of
  property rows, so `listitem` still means one animated property.
- [ ] CSS: block at rest is the tint with a gold border and gold 300 label; hover strengthens the tint;
  `.is-selected` is solid gold with ink text. Minor ticks on the ruler.
- [ ] Update the e2e assertions that read the layer name out of a property row.
- [ ] Commit.

### Task 6: Select and tooltip (item 6)

**Files:** `apps/editor/src/ui/tip.tsx` (new), `apps/editor/src/styles.css`, `ui/app.tsx`, `ui/tools.tsx`,
`ui/timeline.tsx`, `ui/inspector.tsx`, `ui/layers.tsx`, `ui/lane.tsx`, `ui/palette.tsx`

**Interfaces:**
- Produces: `tip(id: string): object` (spreads `interestfor`) and
  `<Tip id keys?>label</Tip>` (a `popover="hint"` element; `keys` renders as keycaps, hidden from assistive
  technology because `aria-keyshortcuts` already says it).

- [ ] `modern-web-guidance` guides `branded-select-styling` and `tooltip` are the reference.
- [ ] Select: keep the native element (tests use `selectOption`); `appearance: base-select` on it and on
  `::picker(select)`, the picker on `--k-surface-overlay`, options as menu rows, a 12px chevron in tertiary.
  Base rule first is `appearance: none`, so a browser without base-select still gets the field look.
- [ ] Tooltip: `interestfor` plus `popover="hint"`, anchored with `position-area` inside `@supports`, delays
  from `motion.tooltipDelay`. No `title=` remains in `apps/editor/src`.
- [ ] Palette placeholder becomes "Search commands…".
- [ ] e2e: hovering Undo shows a tooltip with its shortcut; axe stays clean with it open.
- [ ] Commit.

### Task 7: Lane (item 7)

**Files:** `apps/editor/src/model.ts`, `apps/editor/test/model.test.ts`, `ui/lane.tsx`, `ui/app.tsx`,
`styles.css`

**Interfaces:**
- Produces: `touchedBy(history, accepted?: ReadonlySet<number>)` (a layer whose latest agent change is accepted
  or reverted carries no dot) and `collapsed(list: readonly Chip[], keep = 6): number` (how many leading
  chips fold into "+N accepted": the longest run of accepted chips that ends before the last `keep` chips).

- [ ] Tests: 8 accepted chips fold 2; a pending chip at index 1 of 8 folds only 1; 6 or fewer fold none;
  `touchedBy` drops a layer once its change is accepted.
- [ ] Lane: the fold is a chip-shaped button "+N accepted" with `aria-expanded`; pressing it shows them all.
- [ ] CSS: `mask-image` fades both ends of the scroller, with matching inline padding so a resting chip is
  never under the fade.
- [ ] The count in a chip gets a tooltip ("11 layers").
- [ ] Commit.

### Task 8: Segmented control and padding (item 8)

**Files:** `apps/editor/src/padding.ts` (new), `apps/editor/test/padding.test.ts`, `ui/inspector.tsx`,
`styles.css`, `e2e/comfort.spec.ts`, `e2e/rebuild.spec.ts`

**Interfaces:**
- Produces: `axisOf(padding: readonly number[], axis: "x" | "y"): number | null` (null when the two sides
  differ) and `withAxis(padding, axis, v): number[]`. Padding order is top, right, bottom, left.

- [ ] Tests: `axisOf([4, 8, 4, 8], "x") === 8`; `axisOf([4, 8, 4, 12], "x") === null`;
  `withAxis([1, 2, 3, 4], "y", 9)` is `[9, 2, 9, 4]`.
- [ ] Inspector: "Padding horizontal" and "Padding vertical", and a toggle button "Padding per side"
  (`aria-pressed`) that shows the four existing fields. It starts pressed when the sides differ.
- [ ] `.k-seg`: no ring; selected is `--k-surface-thumb` with primary text, unselected is tertiary.
- [ ] e2e: tests that set single sides press the toggle first.
- [ ] Commit.

### Task 9: Canvas edge, baselines, fonts, docs

- [ ] `canvas.ts`: a 1px `canvas.frameEdge` line around a scene and around each top-level frame, drawn in the
  overlay so it keeps its width at any zoom.
- [ ] Font check: `CSS.getPlatformFontsForNode` on the chrome under the e2e harness. Add an assertion to
  `visual.spec.ts` that Hanken Grotesk and Commit Mono are loaded before the first screenshot.
- [ ] Filmstrip sheet (`packages/render/src/paint.ts`): ground `#121316`, labels `#B3B7BF`.
- [ ] `docs/design-system.md` and `preview.html` describe one theme.
- [ ] Full e2e run with `--workers=1`; regenerate baselines; look at each; commit.

### Task 10: Demos (item 9) and M6's pending work

Only when the machine is idle.

- [ ] Demo scripts: no light scheme, artwork that is not a pricing card or a sample hero.
- [ ] `node scripts/demo-m3.ts` to `demo-m6.ts`; look at every image.
- [ ] `npx playwright test e2e/perf.spec.ts --workers=1`; record the fps in the M6 docs.
- [ ] Replace the untracked `docs/demo/m6-motion.webm`; commit.
