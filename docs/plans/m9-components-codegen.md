# M9 Components, Variables and Code Export Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** enough design-system support to call Klein a design tool, and code out: components and instances with
overrides, colour and number variables bound to properties, and React + Tailwind export of a frame.

**Architecture:** `evaluate` gains its first two stages (architecture §6): **expand** replaces every `instance` with a
copy of its component's subtree whose nodes are addressed `instance/…/source` (NodeAddr) and carry the instance's
overrides; **bind** writes each bound property's variable value over the plain value. Both run once per `Doc`
(memoised), before blocks are sampled, so every consumer (canvas, stills, the 3D device screen, video frames, lint)
sees them with no change of its own. A `set` whose id is a NodeAddr becomes an override property `o:<path>:<prop>` on
the outermost instance, so overrides are ordinary cells: undo, revert and convergence need nothing new.
`@klein/codegen` walks the document (not the resolved scene) and writes React components with Tailwind v4 classes:
auto-layout to flex, variables to theme CSS variables, components to React components.

**Tech Stack:** as M8. No new runtime dependency. `@klein/codegen` depends on `@klein/core` only. The rendered-box
e2e builds the generated files with the editor's own Vite 8, `@vitejs/plugin-react` and `@tailwindcss/vite` 4.3.5.

**Spec:** [../roadmap.md](../roadmap.md) M9; [../architecture.md](../architecture.md) §4.1, §4.2, §6, §9;
[../mcp.md](../mcp.md) §4 (definition budget); [../design-system.md](../design-system.md); [m8-video-export.md](m8-video-export.md) Deviations.

## Global Constraints

- Everything in the M0 to M8 plans' Global Constraints still holds; one dark theme only. Ultramarine is the person,
  rose is agents, gold is time. Components get no hue of their own: they are told apart by a glyph (shape, not colour).
- A component is a frame with `component: true`. An instance is kind `instance` with `component: <frame id>`; it
  takes every frame property, each absent one read from the component.
- Override key: `o:<path>:<prop>`, `<path>` the slash-joined ids below the instance (`c2`, `j/d1`); NodeAddr is
  `<instance>/<path>`. An override whose path no longer resolves, or whose value does not fit the target's kind,
  is ignored by `evaluate` and reported by lint as `orphan`.
- Variable: kind `variable`, child of the document, `value` a colour (`#RRGGBB[AA]`) or a number.
- Binding: a node's `bind` property maps a property path to a variable id, e.g.
  `{"fills[0].color": "v_accent", "radius": "v_round"}`. Paths: `<prop>`, `<prop>[i]`, `<prop>[i].color`. The plain
  value stays and is the fallback when the variable is gone or does not fit.
- Expansion is cycle-safe: a component may not contain an instance of itself (`cycle` on apply), and `evaluate`
  draws an instance that would recurse as empty.
- Codegen treats the document as untrusted: text goes into JSX as JSON string literals, identifiers are
  `^[A-Za-z_][A-Za-z0-9_]*$` and not reserved words, CSS names `^[a-z][a-z0-9-]*$`, numbers are finite and
  rounded to 2 places, font names outside `[A-Za-z0-9 -]` are dropped.
- `klein_export_code` writes only `<root>/klein-out/<plain name>/` (sandbox `exportPath` per file); tool definitions
  stay under 5,000 tokens (bytes / 3).
- New routes stay behind the existing Host, Origin and cookie checks (none planned).

## File Structure

```
packages/core/src/schema.ts            instance, variable kinds; component, bind props; override keys
packages/core/src/resolve.ts           expand instances + bind variables; memoised per Doc (new)
packages/core/src/evaluate.ts          evaluates the resolved doc; layers carry NodeAddr
packages/core/src/apply.ts             set by NodeAddr writes an override; component and cycle checks
packages/core/src/components.ts        detachOps, instanceOps (editor and agents) (new)
packages/core/src/lint.ts              orphan
packages/core/src/motion.ts            blockName: a default block name from prop and motion
packages/codegen/src/index.ts          generate(doc, target, env) -> files (new package)
packages/host/src/tools.ts             klein_export_code
apps/editor/src/ui/inspector.tsx       component, instance and variable sections; bind affordance
apps/editor/src/ui/variables.tsx       variable list and the bind popover (new)
apps/editor/src/view.ts, canvas.ts     hits inside an instance select the instance
e2e/codegen.spec.ts                    rendered-box comparison (new)
e2e/components.spec.ts                 editor: make component, insert instance, detach, bind (new)
scripts/demo-m9.ts                     docs/demo/m9-*.png, docs/demo/m9-export/ (new)
```

## Review Focus

1. **Component deleted while instances exist:** instances keep their own box, draw nothing inside, lint says
   `orphan`; undo brings everything back (Task 3 test).
2. **A child of a component that an instance overrides is deleted:** the override stays, is ignored, lint says
   `orphan`; the rest of the instance draws (Task 3 test).
3. **A component placed inside its own instance** (directly or through another component): refused with `cycle`
   (Task 4 test); a file that has one anyway draws without hanging (Task 3 test).
4. **Hostile names and text in export:** a node named `</script>{alert(1)}` and text `{"}`, `${x}`, a font
   `'];@import` come out as inert literals and the code still compiles (Task 5 test).
5. **Variable of the wrong type** (a number bound to a colour, 50 bound to opacity): the plain value is drawn
   (Task 3 test).

---

### Task 1: Fold-ins: block names and a robust continuity property

**Files:** `packages/core/src/motion.ts`, `apply.ts`, `apps/editor/src/ui/timeline.tsx`, `scripts/demo-m{6,7,8}.ts`,
`packages/core/test/motion{,.property}.test.ts`.

- [ ] Test (red first): a block created without a name is named from its prop and motion: opacity 0→1
  `Fade in`, to 0 `Fade out`; x or y `Move`; w or h `Resize`; rotation `Turn`; fills `Colour`; a camera's
  position `Camera move`, fov `Zoom`; otherwise `Animate <prop>`.
- [ ] `blockName(props): string` in motion.ts; `applyBatch` uses it for a `create` of a block with no name; the
  timeline shows the derived name for a block still called `block`.
- [ ] Continuity "no jump" property: the tolerance is 1e-3 plus the track's own movement over the preceding 1e-9 s
  (a near-vertical cubic moves more than 1e-3 in 1e-9 s, which is not a jump). Run 2,000 seeds.
- [ ] Commit `fix(core): name blocks from what they animate; continuity property allows the curve's own slope`.

### Task 2: Schema: instance, variable, component, bind, override keys

**Files:** `packages/core/src/schema.ts`, `types.ts`, `packages/core/test/schema.test.ts`.

- [ ] Tests (red first): `instance` accepts every frame prop plus `component`; `variable` accepts `value` colour or
  number only; frames accept `component: boolean`; design kinds accept `bind` with valid paths and refuse
  `bind: {"fills[0].colour": …}` and `{"__proto__": …}`; instances accept `o:c2:fills` with a valid paint and
  refuse `o:c2:fills` with `3`, `o:C2:x`, `o::x`; `CHILD_KINDS.document` holds `variable`; design parents hold
  `instance`; `instance` and `variable` hold nothing.
- [ ] Implement in the one table. `validateProps("instance", …)` accepts an `o:` key whose prop exists in some
  design kind and whose value passes that prop's schema there.
- [ ] Commit `feat(core): instance and variable kinds; component flag, bindings and override keys`.

### Task 3: Expand and bind in evaluate; orphans in lint

**Files:** create `packages/core/src/resolve.ts`, `packages/core/test/resolve.test.ts`,
`packages/core/test/components.property.test.ts`; modify `evaluate.ts`, `scene.ts` (`addr: string`), `lint.ts`.

```ts
export function resolveDoc(doc: Doc): Doc; // instances expanded (ids are NodeAddrs, kind frame), bindings applied; same Doc if there is nothing to do
export const sourceOf = (addr: string): Id; // the last segment
```

- [ ] Tests (red first): an instance draws its component's layers at its place with addrs `inst/child`, source
  `child`; an override `o:child:fills` changes only that instance; changing the component's child changes every
  instance and the override survives; nested instances and an outer override of a nested node (`o:j/d1:content`);
  an instance's own `w` wins over the component's; orphans and wrong-type variables as in Review Focus 1, 2, 5; a
  cyclic file draws; a colour variable changes every bound node, including a device screen in a scene's stage.
- [ ] Property tests (fast-check): for random components (1–6 children), random instances and random overrides,
  (a) every instance layer equals the component layer at the same path except overridden props, (b) after a random
  change to the component the overridden props still hold the override, and everything else follows the component.
- [ ] Commit `feat(core): evaluate expands instances and binds variables; lint reports orphans`.

### Task 4: Apply: overrides by NodeAddr, cycles, detach and instance helpers

**Files:** `packages/core/src/apply.ts`, create `components.ts`; tests in `apply.test.ts`, `components.test.ts`.

```ts
// set { id: "inst/child", props } → set { id: "inst", props: { "o:child:<prop>": v } }; null resets the override
export function instanceOps(doc: Doc, component: Id, at: Place, props?: Record<string, unknown>): Op[];
export function detachOps(doc: Doc, instance: Id): Op[]; // a frame subtree as it is drawn, in the instance's place
```

- [ ] Tests (red first): a set by NodeAddr writes the override, is checked against the target's kind, is undone as
  one step; a NodeAddr naming nothing is `unknown-node`; `component` naming a non-component is `bad-value`; an
  instance of C placed inside C, or a ring through two components, is `cycle`; `$ref` works in `component` and in
  `bind` values; detach gives a frame tree that draws the same layers.
- [ ] Commit `feat(core): overrides by NodeAddr; component cycles refused; detach`.

### Task 5: `@klein/codegen`

**Files:** create `packages/codegen/{package.json,src/index.ts,test/codegen.test.ts,test/__snapshots__}`.

```ts
export interface CodeFile { path: string; text: string }
export function generate(doc: Doc, target: Id, env: Env, opts?: { trace?: boolean }): CodeFile[];
// theme.css (@import "tailwindcss"; @theme colour variables; :root number variables)
// components/<Name>.tsx per component used; <Screen>.tsx for the target; index.ts
// trace: data-klein="<addr>" on each element, for the box comparison only
```

- Auto-layout frame: `flex` (+`flex-col`), `gap-*`, `p*-*`, `justify-*`, `items-*`; fixed size `w-[Npx]`; fill on the
  main axis `flex-1 basis-0`, on the cross axis `self-stretch`; hug nothing. A `layout: none` frame is `relative`
  with its laid-out size, children `absolute left-[x] top-[y]`. Text is `whitespace-nowrap` when it hugs.
  Strokes are inside outlines (`outline -outline-offset-[w]`), so they do not move content.
- Variables: a colour `name` is `--color-<slug>` in `@theme` and classes `bg-<slug>`, `text-<slug>`; a number is
  `--<slug>: Npx` and classes `gap-(--slug)`, `rounded-(--slug)`.
- Component props: text overridden in any exported instance is a string prop named from the node; any other
  overridden property is a class-string prop `<node>Class`; every component takes `className` for its place and
  size. An instance whose overrides go deeper than one level is written out inline.
- Elements: `button`, `header`, `nav`, `footer`, `section`, `h1` (`title`, `heading`), `p` for text, `svg` for
  paths, `img` for images; else `div`.
- [ ] Tests (red first): snapshots of settings.klein and of a component-and-variable rebuild of it; hostile names
  and text (Review Focus 4); `tsc --noEmit` on the files in a temp project with `strict`, `jsx: react-jsx` and the
  repo's React types passes.
- [ ] Commit `feat(codegen): React and Tailwind from a frame: flex, theme variables, components`.

### Task 6: `klein_export_code`

**Files:** `packages/host/src/tools.ts`, `packages/host/package.json`, `packages/mcp/test/mcp.test.ts`, `docs/mcp.md`.

```
klein_export_code in { doc, node, save_as } out { files: string[], path }   // save_as: a plain folder name
```

- [ ] Tests (red first): writes the files under `klein-out/<save_as>/`; a `save_as` with `/`, `..` or a dot name is
  refused; a node that is not a frame or instance is `bad-value`; definitions stay under 5,000.
- [ ] Commit `feat(host): klein_export_code`.

### Task 7: Editor: components, instances, variables and binding

**Files:** `apps/editor/src/view.ts`, `canvas.ts`, `ui/inspector.tsx`, `ui/layers.tsx`, `ui/app.tsx`, create
`ui/variables.tsx`, `actions.ts`, `styles.css`; e2e `e2e/components.spec.ts`.

- Selecting inside an instance selects the instance. The layers list marks components and instances with a glyph
  (lucide `Component`, `Diamond`) and hides variables.
- Frame: "Create component" (Ctrl+Alt+K). Component: "Insert instance" places one to its right and selects it.
  Instance: "Instance of <name>", "Go to component", "Detach" (Ctrl+Alt+B), "Reset overrides" when it has any.
- Variables: with nothing selected the panel lists the document's variables (swatch or number, name, value), with
  add colour and add number. Binding follows Figma's affordance in Klein's language: a bindable field (fill and
  stroke colours, radius, gap) shows a bind button on hover and focus; it opens a popover of variables of that
  type; a bound field is a pill with the variable's name and swatch and a detach button. Typing a value in a bound
  field unbinds it.
- [ ] e2e (red first): make a component, insert an instance, change the component's fill and see the instance
  change, detach; create a colour variable, bind a fill to it, change the variable and see both nodes change.
- [ ] Commit `feat(editor): components, instances and variable binding`.

### Task 8: Rendered boxes, ripple through the stage and video, demo, docs

- [ ] `e2e/codegen.spec.ts`: export the rebuilt settings screen, build it with Vite + Tailwind, open it in Chrome
  with the same font, compare every `data-klein` box with Klein's layer rect: max and mean delta, all ≤ 1 px.
- [ ] e2e: a colour variable bound on a phone's screen frame: change it, and a 3D still and a frame of an exported
  video show the new colour.
- [ ] `scripts/demo-m9.ts` → `docs/demo/m9-*.png`, `docs/demo/m9-export/`.
- [ ] architecture §4.1 and §6 as built, mcp.md, GLOSSARY (NodeAddr, Binding), README, Deviations below.

## Deviations

- **Bindings** are a `bind` map from property path to variable id with the plain value kept as the fallback
  (Figma's `boundVariables`), not an inline `{ "$var": id }`: every property schema stays as it was, and a gone
  variable leaves a valid document. Paths: `fills[0].color`, `strokes[0].color`, `radius`, `gap`, any number prop.
- **Variables** are a colour or a number, one mode. No collections, modes or strings.
- **Override paths** hold only instance hops and the target, not the frames between. `component` is never
  overridable (security review: a nested instance could otherwise be swapped for anything).
- **Limits**: instances count as what they expand to; component cycles are refused by parse and apply (`cycle`),
  and evaluate refuses a document past the limits before expanding it (security review, two rounds).
- **Detach** flattens nested instances too: the result is plain layers only.
- **No `instanceOps` helper**: the editor's Create instance is one create op; only `detachOps` exists.
- **Editor** selection stops at the instance: a node inside an instance cannot be selected or overridden from the
  canvas yet (agents can, by NodeAddr). Blocks cannot target a NodeAddr yet.
- **Codegen**: Tailwind v4 arbitrary values (`w-[390px]`) except where a variable exists (`bg-surface`,
  `rounded-(--radius-card)`); Yoga's semantics mapped explicitly (`shrink-0`, `flex-1 basis-0 min-w-0` for fill,
  `self-stretch`, `items-start`), centred strokes as `outline` with a negative offset. An instance is a call of its
  component when its overrides reach one level; its props are text, path data, or a class string per overridden
  node (a slot carries all the class groups any instance overrides there). Images are referenced by asset hash, not
  copied. Box comparison: 88 elements per fixture, max delta 0.984 px, mean 0.365 px.
- **`klein_get_schema` notes** for components, overrides, variables and export are added for frame, instance and
  variable kinds; `klein_apply` no longer names the lint codes, to stay under the definition budget (4,981 tokens).
