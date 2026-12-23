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

- [ ] `editor.json` in the user config directory, read and written by the editor server (schema, size cap, bad
  file falls back). A settings panel picks one of four accents and one of three backdrops; the choice applies at
  once and survives a reload. One test renders each accent and checks AA contrast on the dark surfaces, not pixels.

### Task 2: Shortcuts

- [ ] Every editor shortcut goes through one action table; the panel lists actions and keys, records a new key,
  and refuses a conflict (naming the action that has it) and browser-reserved keys. Stored as differences from the
  defaults. e2e: rebind, reload, use; a conflict is refused.

### Task 3: Workspace layouts

- [ ] The side panels and the timeline resize by dragging and collapse; sizes are kept per user. Presets Design,
  Motion and Review. Keyboard reachable, with sensible minimums. e2e: the layout survives a reload; a preset applies.

## M16b: an agent starts from something good

### Task 4: Brand kits

- [ ] `klein_create_document from: brand.klein` copies variables with modes, text styles, components, fonts and
  logos under new ids, references remapped, nothing linked. A missing or bad kit is refused before the file is made.
  Test: a new document from a kit renders with the kit's fonts and colours.

### Task 5: Brand guard

- [ ] `brand` rules on the root (palette with a ΔE tolerance, sizes and weights, grid step, contrast level); lint
  codes `brand-colour`, `brand-type`, `brand-grid`, `brand-contrast` in the scoped lint and in `klein_check`; the
  lane marks a transaction that adds brand issues; a persona's `brand: deny` refuses such an apply with the issues
  listed. Acceptance as §13.4, including the eval's run 1 file with a hand-checked list and the 10 ms cost.

### Task 6: Templates

- [ ] `template:` `mobile-app`, `landing`, `launch-video` (with a music slot), `social-square`, `social-story`,
  `design-system` and `launch-kit`, built by a script from fictional content, on M12 to M15 features. Each passes
  `klein_check` with no issues and has a golden still.

### Task 7: Phase acceptance

- [ ] Every check above, the benchmark once (paid), the plan's Deviations, tag `milestone-m16`.

## Deviations

Filled in as each task is built.
