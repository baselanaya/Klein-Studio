# M16 Customization and Templates Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a person can make the editor theirs, and an agent starts from something good ([v1-product.md](v1-product.md)
§9, §13.4; acceptance is there and is not repeated here).

**Order.** Two tracks that touch different packages, run side by side. The editor track goes accents, then
shortcuts, then layouts, because all three are per-user settings and the first one builds the settings file the
other two use. The document track goes brand kits, then brand guard (its rules live in a kit), then templates (two
of them are kits, and every template must pass the guard). The first emergency cut is layouts, then brand kits'
logos (fonts and colours stay).

**Architecture:**

- **Per-user settings** live in one file, `editor.json` in the user config directory (`$XDG_CONFIG_HOME/klein`,
  else `~/.config/klein`; `~/Library/Application Support/klein` on macOS; `%APPDATA%\klein` on Windows). The editor
  server reads and writes it for the tab, behind the same checks as the tab's other requests; it is parsed with a
  schema and capped in size, and a bad file falls back to the defaults with a notice, never a crash. No document
  holds any of it.
- **Accents** swap the value of one token, the "you" accent, for one of four hues checked for AA on the dark
  surfaces; the canvas backdrop has three neutral shades. Rose (agents) and gold (time) do not change.
- **Shortcuts** are a table of actions to keys. The defaults are today's keys, unchanged; the file stores only
  the differences. A binding that another action already has, or that the browser keeps, is refused.
- **Layouts** are panel sizes and collapsed flags, with three presets (Design, Motion, Review).
- **A brand kit** is an ordinary `.klein` file. `klein_create_document from: <kit>` copies its variables with
  modes, text styles, components, fonts and logos (images in a `logos` frame) into the new document, under new ids,
  with the kit's `rules` if it has them. Nothing stays linked to the kit.
- **Brand guard** rules sit on the document root as `brand` (copied from a kit or set by `set`); four lint codes
  read them. They run in the scoped lint on every apply and on everything in `klein_check`, and a persona may set
  brand issues to `deny`.
- **Templates** are `.klein` files in the package, made by a script from fictional content, so they are
  rebuilt, not hand-edited; `template: <name>` copies one as `from` does.

## Global Constraints

- Everything in the M0 to M15 plans' Global Constraints still holds.
- `tools/list` stays under 5,000 tokens in every mode and persona, the preview's `_meta` included (4,988 at the
  start): `from`, `template` and the four lint codes are paid for by trimming descriptions; no new tool.
- A one-`set` apply at 49,898 nodes stays within 92 ms set_p50 (89.3 at the start), and brand lint adds at most
  10 ms to it when the document has rules. Compare with the previous commit, alternating runs, six each.
- Visual baselines stay on the default accent and backdrop.
- Every template and sample uses fictional names, text and logos only.
- Each task ends with `npm run check` passing, the e2e specs it touches passing, a Deviations entry and its box
  ticked.

## M16a: the editor is theirs

### Task 1: Settings file and accents

- [x] `editor.json` in the user config directory, read and written by the editor server (schema, size cap, bad
  file falls back). A settings panel picks one of four accents and one of three backdrops; the choice applies at
  once and survives a reload. One test renders each accent and checks AA contrast on the dark surfaces, not pixels.

### Task 2: Shortcuts

- [x] Every editor shortcut goes through one action table; the panel lists actions and keys, records a new key,
  and refuses a conflict (naming the action that has it) and browser-reserved keys. Stored as differences from the
  defaults. e2e: rebind, reload, use; a conflict is refused.

### Task 3: Workspace layouts

- [x] The side panels and the timeline resize by dragging and collapse; sizes are kept per user. Presets Design,
  Motion and Review. Keyboard reachable, with sensible minimums. e2e: the layout survives a reload; a preset applies.

## M16b: an agent starts from something good

### Task 4: Brand kits

- [x] `klein_create_document from: brand.klein` copies variables with modes, text styles, components, fonts and
  logos under new ids, references remapped, nothing linked. A missing or bad kit is refused before the file is made.
  Test: a new document from a kit renders with the kit's fonts and colours.

### Task 5: Brand guard

- [x] `brand` rules on the root (palette with a ΔE tolerance, sizes and weights, grid step, contrast level); lint
  codes `brand-colour`, `brand-type`, `brand-grid`, `brand-contrast` in the scoped lint and in `klein_check`; the
  lane marks a transaction that adds brand issues; a persona's `brand: deny` refuses such an apply with the issues
  listed. Acceptance as §13.4, including the eval's run 1 file with a hand-checked list and the 10 ms cost.

### Task 6: Templates

- [x] `template:` `mobile-app`, `landing`, `launch-video` (with a music slot), `social-square`, `social-story`,
  `design-system` and `launch-kit`, built by a script from fictional content, on M12 to M15 features. Each passes
  `klein_check` with no issues and has a golden still.

### Task 7: Phase acceptance

- [x] Every check above, the benchmark once (paid), the plan's Deviations, tag `milestone-m16`.

### The benchmark, once, at the end of M16

At `2eb5164`, Opus 5.5, sealed as in M12, `--boxes`. 21 runs, $35.52 (M15: $36.32).

| Brief | Runs passed | Cost per run | Calls per run | What failed | M15 |
|---|---|---|---|---|---|
| 1 Landing + export | 2 / 3 | $2.38, $2.37, $1.92 | 38, 28, 31 | run 3: 46.1 % of 306 boxes within 1 px (≥ 95 %) | 3 / 3 |
| 2 Five-screen flow | 3 / 3 | $2.47, $1.79, $2.21 | 25, 19, 22 | | 3 / 3 |
| 3 18 s launch video | 1 / 3 | $2.05, $1.60, $1.76 | 45, 32, 33 | run 1: 45 calls (≤ 40); run 3: 4 `klein_job` calls (≤ 3) | 2 / 3 |
| 4 Design-system sheet | 1 / 3 | $1.61, $1.68, $1.72 | 24, 33, 28 | runs 1, 3: no `resolved` reads | 1 / 3 |
| 5 Edit someone's file | 0 / 3 | $2.86, $2.35, $2.19 | 63, 67, 49 | dark theme through a mode, in 46 to 51 ops (≤ 20) | 0 / 3 |
| 6 Launch video with music | 3 / 3 | $1.06, $1.14, $0.99 | 32, 36, 35 | | 3 / 3 |
| 7 Import and HTML | 3 / 3 | $0.45, $0.49, $0.43 | 12, 15, 14 | | 3 / 3 |

Per pass (briefs 1 to 5): 195, 179 and 163 calls, $11.38, $9.79 and $9.81. Pass 3 is the first single pass to
meet both limits (170 calls, $10) since M12; the benchmark still fails on passes 1 and 2. 0 non-Klein tool calls
in 21 runs. Brief 1's run 3 is a codegen bug, not the agent: measured again after the run, the page frame is
3,506 px tall in Klein and 3,502 in Chrome, so every box below the drift is off by 4 px, and the icons swapped
into an instance's slot are missing from the export (24 by 24 boxes with no element). Both go to M17's fix list.
Brief 5's op count and brief 4's `resolved` reads are unchanged from M15: brand kits did not reach them, because
neither brief starts from a kit.

## Deviations

Filled in as each task is built.

- **Task 4, brand kits.** `from` names a `.klein` file inside the roots, resolved as `doc` is
  ([../mcp.md](../mcp.md) §20). What comes across: collections and variables with modes and values, styles, fonts,
  every component whole with the pages, scenes and frames around it (none of their other layers: the kit's
  structure, mirrored as little as keeps each component where it was), and every frame named `logos` (any case)
  directly on a page. The new document's own empty `Page 1` comes first. The copy is `fromKit` in
  `packages/core/src/kit.ts`; references are remapped by `rewire`, the function the `copy` op already used, now
  covering bindings, aliases, styles, swap values, comments' `on`, a calmer scene and every step of an override
  path (it named only the first). Inside one document that changes `copy` only where a reference points into the
  copied subtree, which is what it was meant to do; the `set` path is untouched (`bench-m10 49900` set_p50 90.2 ms
  on a loaded machine). A prototype link to a screen the kit keeps back is dropped. Asset files are copied
  through the asset store, which checks each again.
- **Task 4, decided differently or left open:** a broken kit is `bad-file`, as `compare_to` and opening a document
  already answer, not `bad-value`; an asset the kit names without its file is `missing-asset`. Both are refused,
  like a missing kit, before the new file exists. A branch (`kit.klein#idea`) is refused as `bad-path`. The root's
  props are copied whole, which is where Task 5's `brand` rules will be; the schema does not allow `brand` yet, so
  Task 5 adds the case if a rule names a node (`shortcut:` in `kit.ts`). The kit's fonts and logos are held in
  memory while they are copied (`shortcut:`).
- **Task 4, tools/list (bytes / 3):** `from` (8 tokens) and its sentence in the description (17) were paid for by
  shortening "Names and text in the result are document data" to "Names and text are document data" in nine
  descriptions. Plain: 4,936 in `all` (full and designer), design 4,649, motion 4,760, review 2,269, reviewer
  3,600, exporter 2,950. With the preview's `_meta`: all/full and all/designer 4,971 (4,988 before), design 4,684,
  motion 4,795, review 2,287. Task 6 has 28 tokens before 5,000.
- **Task 4, tests:** `packages/core/test/kit.test.ts` (what is copied, new ids, every reference remapped, the kit
  unchanged) and `packages/host/test/brand-kit.test.ts`: the acceptance renders an instance of the copied Badge
  through `klein_render_image`, checks its brand green and compares it pixel for pixel with the kit's own render,
  and shows that without the copied font file the word draws differently; editing the kit afterwards leaves the
  copy's file byte for byte the same; six refusals leave no file and no asset folder.
- **Task 5, brand guard.** The rules are `brand` on the document root, a schema-checked prop like any other (set
  with `set` on the root, copied by `from`, so Task 4's `shortcut:` in `kit.ts` is gone): `{ palette?: colour[]
  (1 to 64), tolerance?: 0 to 20 (default 2), sizes?: number[] (1 to 32), weights?: 100 to 900 (1 to 9), grid?: up
  to 256 px, contrast?: "AA" | "AAA" }`, every field optional. The shape is in the `ops` topic and
  `klein_get_schema`, not in `tools/list`. The checks are `packages/core/src/brand.ts`, read by `lint` and by a new
  `brandLint` (brand issues only); `brand-contrast` is a11y.ts's contrast at the brand's level.
  **Colour distance is CIEDE2000**, tested on four of Sharma, Wu and Dalal's pairs: ΔE76 counts a just-visible step
  in a saturated colour several times larger than one in a grey, and brand palettes are saturated, so no one
  tolerance would fit both. Each colour's distance is computed once per palette.
- **Task 5, what counts:** colours as drawn (a binding to a palette variable passes, its fallback is not read):
  solid fills and strokes, every gradient stop, text runs' colours; alpha is not compared (`#14504D40` is sea dark)
  and shadows are not brand colour. Type: a text's size and weight and each run's. Grid: `x`, `y`, `w`, `h` when
  they are numbers; `x` and `y` are not read where an auto layout places the node (not `absolute`), since the
  layout computes them, nor for a screen's place on the canvas, which is not the design. Contrast: AA 4.5:1 (large
  3:1), AAA 7:1 (large 4.5:1), reported beside WCAG's `contrast` (at AA both name the same texts) so that a persona
  can deny it; on apply it runs where `contrast` does, on screens up to 5,000 layers. A layer inside an instance is
  reported by its NodeAddr, so a component with an off-palette fill is reported in it and in each instance that
  shows the layer. One issue per node per code, with all of a node's off-grid fields in one message.
- **Task 5, adds, the lane and deny:** `session.apply` takes a `vet` that reads the document as it would be,
  before the commit (a dry run too), and may throw. `klein_apply` uses it when the document has rules: the brand
  issues of the screens it touched, before and after, compared by node and code. Only added ones count, so an
  issue already there neither marks nor stops a fix of another on the same node. Their number is `brand` on the
  history entry (kept in the journal and sent to replicas, as `script` is), and the lane shows "N off brand" on the
  chip, in its accessible name too (e2e in `review.spec.ts`). A persona with `approvals.brand: "deny"` gets one
  `not-allowed` problem per added issue (at most 20, with the issue's hint), nothing applied, the file unchanged.
  `brand` is `auto` or `deny` (there is nobody to ask about lint); the workspace file only narrows it. No built-in
  persona denies: rules may be stricter than what a document holds, and an agent bringing a file onto the brand a
  step at a time would be stopped (`reviewer` and `exporter` deny, as they deny everything, and draw nothing). A
  rule set by a transaction is checked from the next one. A merge is refused the same way but not marked
  (`shortcut:`).
- **Task 5, cost:** the first version ran brand checks three times an apply and added 90 ms on the board. Now
  `lint.ts` keeps each document's brand issues by target (an apply's after is the next one's before, and its lint
  reads them again), and a layer that evaluate hands back unchanged at the same place keeps its last answer, so a
  pass is one identity compare a layer plus the layers that changed (`shortcut:`: a parent turning auto layout on
  or off without moving a child keeps the child's grid answer). Checking all 50,000 layers afresh is about 8 ms.
  `node scripts/bench-m10.ts 49900 [--brand]` (new flag: rules the cards keep), alternating, six each, load 1.3 to
  2.1 from another agent: set_p50 without rules 89.1, 86.6, 84.8, 86.1, 91.1, 90.7 (median 87.9, all within 92);
  with rules 87.0, 85.0, 87.9, 91.5, 89.5, 90.4 (median 88.7, +0.9). Interleaved in one process, rules on and off
  every five applies, 120 each: 85.5 and 87.1 ms (+1.6).
- **Task 5, tools/list (bytes / 3):** "brand rules" in `klein_check`'s description, paid by shorter `key` and
  `boxes_for` descriptions. Plain: 4,935 in `all` (full and designer), design 4,648, motion 4,759, review 2,272,
  reviewer 3,599, exporter 2,952. With the preview's `_meta`: all/full and all/designer 4,970, design 4,683, motion
  4,794, review 2,289, reviewer 3,634, exporter 2,970. Task 6 has 29 tokens before 5,000.
- **Task 5, tests:** `packages/core/test/brand.test.ts` (CIEDE2000 pairs; a fixture whose layers are named for
  what they break reports exactly those, including a bound colour, a shadow, auto layout, an absolute child, a
  text run and an instance; each rule alone), `packages/host/test/brand-guard.test.ts` (an off-palette apply gets
  `brand-colour` and a history count of 1; a rename counts none; deny refuses a dry run and an apply with the three
  issues listed and leaves the file byte for byte; deny lets a fix through past an older issue; bad rules are
  `bad-value`; `from` copies them; the workspace file narrows `brand`) and
  `packages/host/test/brand-samples.test.ts`: run 1 with its 13 colour variables as the palette, grid 8 (its
  spacing variables are all multiples of 8) and AA, 35 issues checked by hand against the file and listed with
  the reasons in the test. Notable: one colour, Product Visual's gradient stop `#2A7F7A` (ΔE 5.8 from sea);
  the Sidebar's `#FBFAF7` is ΔE 1.8 from white and passes; App Window's shadow is not read. The 34 grid entries are
  hairlines, 20px icons, 10px dots and small bars, by design off a strict 8px grid. Feature Card's waves and bars
  are hidden in the component and reported only in the two instances that show them. No contrast issue, as M12
  found none in run 1. The file has no type variables, so no type rule.
- **Task 5, left out:** a person's own edits are not marked (the lane shows agents); variable values in other
  modes are not checked, only what is drawn; spacing (`gap`, `padding`) is not on the grid rule; no `ask` for brand.
- **Task 5, after review.** A security review found nine ways past `approvals.brand: "deny"`; each is closed
  with a test that failed first (`brand-guard.test.ts`, `brand.test.ts`).
  1. *The rules could be changed in the same transaction* (`set` on the root's `brand`, removing them too), so the
     gate read the looser rules or none. Under deny any transaction, merge or revert that changes `brand` is now
     `not-allowed` ("the brand rules are the person's"), checked before anything else, so `after` is always read
     against `before`'s rules.
  2. *Only the screens holding the changed nodes were linted*, yet a variable, a style, a font, a page, the root or a
     component changes screens elsewhere. Under deny, a changed node outside every screen and scene, or in a
     component, has every screen and scene linted (`reachOf` in `tools.ts`); otherwise the narrow path stays.
  3. *The rules and the fonts were read before the approval wait.* The vet now compares them with the document it
     reads (`brandKey`: the rules and the font nodes) and answers `approval-stale` if they differ, for every persona.
  4. *Contrast was capped at 5,000 layers on apply.* Under deny the cap is gone, which costs time only for that
     persona.
  5. *A scene was read at t = 0 only*, so a block could take a fill or a text size off brand later. Colour and type
     are now read from each block's own `from` and `to` (`brandOfValue` in `brand.ts`), not sampled: a tween
     between two palette colours is on brand, though halfway it is a blend nobody chose. This is in `klein_check`
     and every apply's lint too.
  6. *A later block on the same track could hide an earlier one's end* when sampled at its `t1`. Reading the values
     closes that; contrast, which needs what is under the text, is sampled at each block's own ends, just before a
     later block takes the track over.
  7. *A layer on a frame a device shows was never read*, as it is not in the scene's layers. The values of every
     block are read whatever its target (when the scene itself is checked). `shortcut:` contrast is read only for a
     block's own target, not for texts over a background a block recolours, nor on a device's screen.
  8. *`klein_revert` restored or undid without the gate.* `session.undo`, `redo` and `restore` take the same `vet`
     as `apply`, run before anything is committed (a refused undo stays on the stack), and `klein_revert` uses the
     same gate (`brandGate`): no restore to looser rules, no undo or restore that adds an issue. With `steps`, a
     refused step stops the run and the steps before it stand. The other paths a connection writes by are apply,
     merge and revert; `klein_import_asset` adds a font node, which no brand check reads.
  9. *A text hidden at t = 0 was never read for contrast*, as the check started from its t = 0 layer. Whether a
     target is a text is now read from its node, and the ends of `visible` and `opacity` blocks on a text are
     sampled too, so a text is read when it is first drawn.
  Cost: `bench-m10 49900`, alternating, six each, load 2.2 falling to 1.3 from another agent: set_p50 without rules
  89.0, 87.8, 85.4, 88.7, 92.8, 87.3 (median 88.3); with rules 93.8, 93.4, 96.0, 94.0, 93.0, 94.4 (median 93.9,
  +5.6). The base commit on the same machine just before, three each: 86.0, 84.2, 92.1 and 96.7, 93.6, 95.2
  (+7.7), so the change adds nothing measurable; the machine is slower today than when the 0.9 above was taken.
  After items 6 to 9, interleaved with the commit before them at load 1.1 to 1.6, three each: before, plain 86.3,
  90.5, 88.7 and with rules 95.2, 95.0, 92.5; after, plain 86.3, 91.2, 86.2 and with rules 91.4, 99.7, 94.6. A
  six-each run at load 3.4 to 7.9 gave rules a median of 102 against 87; that run is not counted.
  A scene of 200 layers and 50 fill blocks, lint and brandLint on a fresh document: 34 ms without rules, 31 with
  palette and sizes (the value checks cost nothing measurable), 57 with `contrast` (about 0.5 ms per block end
  sampled). `tools/list` is unchanged: no description was touched.
- **Task 6, templates.** `klein_create_document template: <name>`, an enum of the seven, copies a whole `.klein`
  file from `packages/host/templates/` (beside `dist/` in the package, as the fonts are: `copy-assets.ts` copies
  them and `templates` is in `files`). The copy is Task 4's `fromKit` with `whole: true` (every node, no extra
  empty page) under new random ids; `page` in the answer is now the first page rather than the first child. `from`
  with `template` is `bad-value` before any file exists. Templates hold no asset files (logos are paths, text is in
  the bundled fonts; a test holds it), so nothing is copied into `.assets`.
- **Task 6, one script, one product.** `scripts/make-templates.ts` builds each template through `callTool` in a
  temporary workspace, as an agent would (so icons and staggers are lowered by the daemon's own code), runs
  `klein_check` on every page and scene and stops on any issue, advisories included, then copies the document with
  `fromKit(..., { whole: true, mint })` numbering ids `t_0`, `t_1`, ... in tree order: the same bytes on every run.
  `node scripts/make-templates.ts [names] [--look=<dir>]` writes the files (and a PNG per screen to look at). All
  seven are one fictional product, Tessel, a meal planner for a household (its people are first names only),
  sharing one design system: a `Colour` collection of twelve colours in light and dark, eleven text styles in Hanken
  Grotesk and Commit Mono, a `Raised` effect style, four radius variables, and five components on a `Components`
  page: Button (style primary, secondary, quiet; size md, sm; label and icon properties), Tag, Avatar, Meal row and
  Tab (each with variants and text properties). The logo is four path tiles; on a background of a tile's colour that
  tile turns white.
- **Task 6, what each holds:** `mobile-app`: Plan (the week, tonight's dish, coming up, a tab bar) and List screens,
  and Plan again with `mode: "dark"`. `landing`: a 1440 page as a component with `axes: { width: ["1440", "390"] }`
  and an instance at 390, seventeen variant overrides (nav links hidden, rows to columns, smaller styles).
  `launch-video`: the screens, and a 1920 by 1080, 9 s scene: a phone on the stage showing Plan, a camera and a
  phone turn as blocks, the title split into lines by a stagger, a line and an end card, the days on the phone's
  screen staggered in, `reducedMotion` naming a still 4 s scene, and the music slot. `social-square`: two 1080 posts.
  `social-story`: two 1080 by 1920 stories. `design-system`: a Foundations sheet (logo, both palettes, the type
  ramp, every component's variants, a `logos` frame, so `from: design-system.klein` brings the logo) and `brand`
  rules. `launch-kit`: the one-file story, the design system, the screens, the launch video and a still Hero shot
  scene with both screens on two phones, and `brand` rules. Sizes: mobile-app 59,768 bytes (258 nodes), landing
  33,178 (146), launch-video 69,182 (308), social-square 17,921 (82), social-story 27,314 (125), design-system
  59,538 (288), launch-kit 117,964 (552).
- **Task 6, the music slot:** an `audio` with no `asset` is an empty slot: silent, shown in the timeline, and
  skipped by video export (one line in `klein_export`), so png-seq and gif, which refuse a scene with sound, take a
  scene with only a slot. The templates' slot is `Music slot` (start 0, fades 0.5 s and 2 s, -6 dB); an agent
  imports a track and sets `asset` on it.
- **Task 6, decided differently:** the brand grid is 2 px, not 4: a phone screen is 390 wide, and `brand-grid`
  reads `w` (everything else in the templates is on 4). The launch-kit's video is built before its hero shot: a
  stagger on a screen goes to the first scene whose device shows it (M14's `shortcut:`), and the hero shot would
  have taken the days' blocks and needed a calmer scene. A split title's lines rise 24 px into place, and `overflow`
  in a scene reads every moment where a line shows, so the frame that hugs the lines at rest is set 24 px taller;
  any rising entrance of a split text in a hugging frame meets this (lint, not the template, is the place to fix
  it). The `code` manifest of v1-product §13.5 does not exist in the document model yet: `launch-kit` has none
  (`shortcut:` in the script) and M17 adds it with `klein pack`.
- **Task 6, tools/list (bytes / 3):** `template` costs 45 tokens, paid by a shorter `suggest_camera` field ("Camera
  poses per view; a number: height to fill (0.8)": the camera topic has the rest), `klein_apply`'s "Fix the lint
  issues it returns", its markup example without a ref, and `klein_create_document`'s description in one sentence
  that names templates. Plain: 4,953 in `all` (full and designer), design 4,665, motion 4,776, review 2,258,
  reviewer 3,570, exporter 2,939. With the preview's `_meta`: all/full and all/designer 4,987, design 4,700, motion
  4,811, review 2,275, reviewer 3,605, exporter 2,956. 12 tokens are left.
- **Task 6, tests:** `packages/host/test/templates.test.ts`: each committed file equals a fresh build; each copy,
  made through the tool, has new ids and as many nodes, no asset, and no `klein_check` issue on any page or scene;
  the kits' brand rules, launch-video's calmer scene and empty slot; `from` with `template` and an unknown name are
  refused with no file; the main 2D frame of each matches its golden byte for byte (`fixtures/templates/*.png`:
  Plan, Landing, Announcement, Question, Foundations; launch-video's Plan and launch-kit's Foundations are drawn by
  the same code and held to the same stills). `e2e/templates.spec.ts`: the first frame of launch-video's scene and
  launch-kit's hero shot, painted in the daemon's browser, at the stage's tolerance (5 pixels), skipped in CI as
  `stage.spec.ts` is. `tools.test.ts`: an empty slot exports as png-seq.
- **Task 6, left out:** templates are English only and have no prototype links; the stories have no scene; the
  slot holds no track (Klein ships no music); `klein pack` and the `code` manifest are M17.

### Task 1: Settings file and accents

- **Four accents, ultramarine among them.** The panel offers ultramarine (the default, unchanged), teal, azure
  and violet: the four "you" colours, so a person can go back. All sit in the blue-green to blue-violet arc that
  no other role uses (rose and its tints are agents at OKLCH hue 311 to 3, gold is time, red, orange and green are
  status). Each new ramp keeps ultramarine's OKLCH lightness and chroma at every step (300 text, 400 lines and
  marks, 500 to 600 fills behind white) at another hue: teal 192, azure 240, violet 295.

  | Accent | 300 / 400 / 500 | Label on fill | Text on panel / overlay | Handle on white | Readout on mark | Tightest pair |
  |---|---|---:|---:|---:|---:|---|
  | Ultramarine | #8AA2FF / #5B7CFF / #3358F0 | 5.53 | 6.75 / 5.45 | 3.64 | 5.11 | readout, 5.11 of 4.5 |
  | Teal | #18C1BC / #059E9A / #057D7B | 4.97 | 7.30 / 5.89 | 3.30 | 5.63 | handle, 3.30 of 3 |
  | Azure | #47B3F6 / #0A92D6 / #0675AC | 5.06 | 7.03 / 5.68 | 3.45 | 5.39 | label on fill, 5.06 of 4.5 |
  | Violet | #AF96F6 / #9569F2 / #7C3DE1 | 5.81 | 6.62 / 5.34 | 3.76 | 4.94 | readout, 4.94 of 4.5 |

- **The accent is one ramp, not one CSS variable.** tokens.css spells the "you" colour as 16 variables (`user-*`,
  `focus-ring` and the canvas selection, handle, marquee, guide, measure and selected-keyframe colours), all from
  ultramarine's ramp. `schemeFor(accent, backdrop)` in `@klein/tokens` swaps that ramp and the pasteboard and
  nothing else (a test checks that only those variables change). The tab sets the variables that differ from
  tokens.css on `<html>`, and the canvas, which paints from the token values and not from CSS, reads the same
  scheme. The default overrides nothing, so the built page and every baseline are untouched.
- **Backdrops:** dark `#121316` (default, neutral 950), black `#000000` and grey `#2E3037` (neutral 750).
  The tightest pair on the pasteboard is the agent outline: 4.68, 5.29 and 3.32 of 3.
- **The whole contract, not a subset.** The test (`packages/tokens/test/accents.test.ts`) measures all 110 pairs
  of `contrastPairs` for each of the 12 accent and backdrop pairs, so text on surfaces, the selected-row tints and
  labels on fills are covered wherever the token is used. The measuring code moved from `scripts/build.ts` into
  the tokens source so the build, the test and the tab share it. The generated tokens.css is byte for byte the same.
- **How it opens:** "Settings" in the command palette and in the View menu, not a top-bar button: a button
  changed the top bar in two visual baselines, and they stay on the default. The panel is a `k-dialog` with two
  segmented controls; each option shows a swatch next to its name.
- **The file.** `packages/host/src/settings.ts`: one zod schema per field, so a bad field costs only that field.
  Tasks 2 and 3 add `keys` and `layout` as two more fields. Unknown keys are kept on write, a write is a temp file
  and a rename, and a file that could not be used is kept as `editor.json.bad` on the next save rather than lost.
  `GET` and `POST /settings` pass the same Host, Origin, Sec-Fetch-Site and cookie checks as every other request;
  a `POST` must carry an Origin, and its body is capped at 64 kB. `KLEIN_CONFIG_DIR` overrides the directory;
  the e2e harness sets it to the test's own temp dir.
- **Left out:** the render tab does not load the settings (stills paint the document, not the chrome). Opening the
  View menu already logged a CSP report before this task (Radix's scroll lock adds a `<style>`), so the e2e spec
  opens the panel from the palette.

### Task 2: Shortcuts

- **One table, in `@klein/tokens`** (`packages/tokens/src/keys.ts`), so the daemon checks editor.json against the
  same table the tab runs from, as the accents are shared. Each command has an id, a label, a group, a context
  and its default keys, today's keys unchanged: the 47 commands of the palette (all but "Edit text"), the
  palette itself (`Ctrl K`), "Back to now" (`B`, while looking at an earlier revision) and, in a second context,
  Bold, Italic and Underline while typing in a text (`Ctrl B`, `I`, `U`). Commands with no key today are in the
  table with none, so a person can give one a key. A conflict is two commands with one key in the same context;
  bold while typing and a canvas command may share a key.
- **Every handler asks the keymap** (`apps/editor/src/keymap.ts`): the canvas's own keys (Delete and Backspace,
  select all, back to now), the canvas commands, the window's undo, redo and palette, and the text editor's
  styles. The palette, the toolbar's tooltips and `aria-keyshortcuts`, and the top bar's Undo, Redo and Commands
  tooltips show the person's key. `keysOf` moved into the table's module; it now leaves Shift out of a key whose
  character already has it, so `+` is `+` and not `Shift++`, which let zoom in and out leave their special case.
- **Typing never runs a command.** Canvas commands are heard only on the canvas. Undo and redo are not run from an
  input, a textarea, a select or a contenteditable, as before; the palette key is, but only if it has Ctrl,
  so a palette bound to a plain letter does not open while typing.
- **The file holds only the differences:** `"keys": { "tool-rect": "J", "tool-hand": null }`. A key replaces all
  of a command's defaults (redo given `Ctrl Y` has only that); setting a command back to its one default key
  removes its entry. Ids this Klein does not know are kept, never looked at, and survive Reset all. The host
  schema refuses a conflict, a reserved key or a string that is not a key, with the reason in the 400; a
  hand-edited file with one loses only `keys`, and the notice names the conflict.
- **Reserved** (Ctrl also means Cmd), refused with "belongs to the browser": `Ctrl` with `W`, `T`, `N`, `Q`, `R`
  (each also with Shift), `L`, `H`, `J`, `P`, `F`, `M`, `C`, `V`, `=`, `+`, `-`, `0` and `1` to `9`;
  `Ctrl Shift I`, `J`, `C`, `B` and `Delete`; `Alt F4`, `Alt Home`; `F5`, `F11` and `F12` with any modifiers.
  Refused with "moves around the editor": Tab, Escape, Enter, Space, Page Up, Page Down and the arrows, with any
  modifiers. `Ctrl D`, `Ctrl K` and `Alt D` stay allowed: they are defaults today and the page can keep them.
- **What stays fixed:** the keys for moving around above (Escape leaves, Enter goes in or types, the arrows
  move, nudge, resize and rotate, Page Up and Down step through layers, Tab leaves the canvas), Space held to pan
  and tapped to play or pause, Shift to constrain, Alt to duplicate while dragging, Escape to cancel a drag or a
  scrub, Escape and `Ctrl Enter` to end typing, and the keys of a focused control (the layers list's
  `Alt` arrows, a timeline block's arrows, `[` and `]`, the toolbar's arrows, segmented controls, menus).
  "Edit text" shows Enter and is the canvas's own Enter.
- **Changed with the defaults, on purpose:** with Ctrl (or Cmd) a Latin letter is the one typed, for every
  command, as the browser reads its own Ctrl keys; other keys go by where they are. Before, canvas commands with
  Ctrl went by position and undo by the letter. Going by position for undo would have made the key labelled Z on
  AZERTY do nothing, and the one at QWERTY's Z is Chrome's Ctrl W (found in review). Matching is exact, so
  today's accidental extras are kept as listed defaults (`Ctrl Shift Y` redoes, `Shift Delete` and `Shift
  Backspace` delete, `Ctrl Shift A` selects all) and other stray modifiers, such as `Ctrl Delete`, no longer match. The settings command reads "Settings: accent, backdrop and
  shortcuts".
- **The panel:** a Shortcuts section in the settings dialog, a scrolled table grouped as the palette is. Each
  key is a button named "Duplicate: Ctrl+D"; Enter or a click starts recording, the next key is taken
  (modifiers alone wait for the key), Escape cancels without closing the dialog, Tab leaves and stops. A refusal
  keeps recording and says why in a status line ("V is already Move tool's. Press another key, or Escape."),
  which also announces each recording, cancel and reset. A changed row has Reset; Reset all is above the table.
- **Tests:** `packages/tokens/test/keys.test.ts` (the table, keysOf, the key form, reserved keys, the differences,
  conflicts per context), two more in `packages/host/test/settings.test.ts` (kept, refused, a hand-edited
  conflict), `apps/editor/test/keymap.test.ts` (every palette command is in the table; a rebinding reaches the
  palette and the handlers), and `e2e/shortcuts.spec.ts`: rebind from the keyboard, Escape cancels, axe on the
  dialog, the file holds the difference, after a reload the new key works and the old one does nothing, the
  palette and toolbar show it, Reset; a conflict and a reserved key are refused with the reason, and the daemon
  refuses the same conflict sent directly.
- **Left out:** removing a command's key from the panel (`null` by hand in editor.json works); a command with
  several keys gets one in the panel. The present view's Escape and the agent lane's keys stay fixed.

### Task 3: Workspace layouts

- **The shape**, in `@klein/tokens` (`packages/tokens/src/layout.ts`) so the daemon and the tab share the limits:
  `"layout": { "left": { "size": 248, "collapsed": false }, "right": { ... }, "timeline": { ... } }`. Limits:
  layers 180 to 480, properties 240 to 480, timeline 120 to 640; the canvas keeps 320 by 160. The host schema
  brings a size out of range within it, and a layout with a size that is not a number, or a panel missing, costs
  the layout only (back to Design, with the notice that names it).
- **The presets.** Design is today's layout (248, 264, 208, nothing folded) and the default, so no baseline moves.
  Motion: layers 200 (the timeline's own labels name the layers), properties 264, timeline 360. Review: layers
  and timeline folded, properties at their least, 240, to read a changed layer's values; what is left is the
  canvas and the agent lane, which is the history. A preset is picked in Settings (a Layout control that shows
  the one in use, none once the person drags) or the palette ("Layout: Design", "Motion", "Review"); the three
  are in the command table with no keys.
- **The UI.** Each edge is a `role="separator"` with `aria-valuenow` (its size, 0 when folded, as the window
  splitter pattern has it), `aria-valuetext` (the panel and its size) and an orientation. It is named by where it is, "Left panel edge",
  "Right panel edge", "Bottom panel edge": a panel's name in it made `getByLabel("Properties")` find two things. At rest it draws nothing, so the panels look as
  they did; under the pointer or focus it shows a 1 px accent line. The three edges are absolutely placed grid
  items (`grid-row: 2 / 3` and the like: an absolute item's end line is the edge unless named), inside one
  `display: contents` region, "Panel edges", since axe wants every focusable thing in a landmark; so Tab reaches
  them after the panels and the lane. Arrows move an edge 16 px (Shift 64), Home and End go to the least and the
  most, Enter or Space folds and unfolds, a double click too; dragging a folded edge opens it from its least size.
  A folded side panel leaves an 8 px strip at the window's edge to find it by; a folded timeline keeps its 36 px
  head (play, time, record). The lane is not resized (its insides are another task's).
- **Saving.** A drag is drawn by setting the grid's CSS variables on `.ed` directly, without React, which would
  redraw every panel for every pixel, and kept once when the pointer lets go; keyboard steps and presets are
  saved 300 ms after the last (`shortcut:` a change in the 300 ms before the tab closes is lost).
- **The window.** `fit` draws a layout in the window: when the panels and the canvas's 320 px do not fit, the
  properties give way first, then the layers, neither below its least; the timeline stops short of the canvas's
  160 px. What is kept does not change, so a window made wide again gets the panels back.
- **Tests:** `packages/tokens/test/layout.test.ts` (clamping, the presets within the limits and found again,
  folded sizes, a narrow and a short window), one more in `packages/host/test/settings.test.ts` (out of range
  brought in, bad layout refused on write and dropped with a notice on read), and `e2e/layout.spec.ts`: the
  default is Design and writes nothing; a drag drawn as it goes and kept only on release, the properties folded
  from the keyboard, axe on the whole editor, a reload keeps both, a double click unfolds; arrows, Shift, Home,
  End and Enter on the timeline's edge and the side ones, and the canvas's least height in a short window; Motion
  from the palette, Review from Settings, which shows the preset in use, kept across a reload; a narrow window
  keeps the canvas and the panels come back when it widens.
- **Left out:** the timeline's label column (`--tl-label`, 248 px) and the lane's agent column stay at the Design
  width when the layers are resized, so they line up only in Design; resizing the lane; a "fold this panel"
  palette command (the edge does it). Floating and docking windows are cut in the product plan.
- **Task 7:** every check ran on the merged branch (M16, the audit of `docs/audit-2026-12.md` and its fixes, at
  `dbb08fc`): `npm run check` 1,152 tests; untimed e2e 177 of 177; timed e2e 6 of 6; the encoder's 15 unit and 5
  end-to-end tests (at `2eb5164`). One-`set` apply at 49,898 nodes, seven runs each, alternating, load 1.4 to 2.8:
  set_p50 without rules 82.4 to 87.6 (median 86.8, limit 92); with brand rules 94.0 to 101.9 (median 95.8), so
  brand lint costs +9.0 ms against its 10 ms budget. The commit before the audit's fixes measured the same with
  rules (94.2 to 98.6), so the deny hardening of Task 5, not the fixes, set the cost; it is within budget by little.
  One layout e2e read a panel's width once before the preset had drawn under load; it now waits (`2eb5164`).
