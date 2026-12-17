# Klein Studio design review, December 2026

Scope: M0 to M6 as built, judged as a **dark-only** product and compared with Figma's UI3 (2024 onward).
Review only: no code was changed.

**Evidence.** Every dark screenshot in `docs/demo/` (m3-5, m4-6, m5-8, m6-9), a sample of the light ones
(m3-3, m4-4, m5-2, m5-4, m5-7, m6-4, m6-5, m6-7), `docs/design-system/screenshots/components-2560.png`, the dark
e2e baselines (`e2e/visual.spec.ts-snapshots/*-dark-linux.png`, `e2e/motion.spec.ts-snapshots/*-dark-linux.png`),
`packages/tokens/src/index.ts`, `apps/editor/src/styles.css`, `apps/editor/src/theme.ts`, and greps over
`apps/editor/src/ui/*.tsx`.

**Not done.** The live editor was not run (the dark baselines covered the picker, palette, approval dialog and
block properties, and the GPU was in use). So motion, hover, drag feel and tooltips are judged from CSS and
tokens, not from watching them. The component files were grepped, not read end to end. Figma claims come from
memory of UI3; anything unsure is marked *(uncertain)*.

Contrast figures are WCAG 2.x ratios computed for this review from the hex values shown.

---

## 1. Verdict

Klein reads as a **well-engineered late prototype, not yet a professional tool**. The bones are better than most
portfolio editors: one token source with a build-time contrast contract, a real three-colour semantic system
(ultramarine is you, rose is the agent, gold is time) that holds across the canvas, layers, lane and timeline, a
consistent 4px rhythm, tabular mono numerics, and visible focus. The agent lane with accept, revert and "kept"
states is a product idea Figma does not have. What keeps it from reading as professional is the dark chrome itself:
every inspector field is a bright outlined box, so the right panel looks like a wireframe form; the neutrals are
tinted blue enough to read as a slate dashboard theme and to colour the user's judgement of their own artwork;
secondary and tertiary text are the same grey; native `<select>` chevrons and browser `title` tooltips leak
through; the timeline is five slabs of saturated gold that outshout the artwork; and the brand mark is a 10 by 14
rectangle. The largest identity problem for a dark-only product is that **International Klein Blue appears nowhere
in the dark theme** except as a ring on a selected block. None of this is structural. About two weeks of token
and CSS work closes most of the gap.

---

## 2. Klein vs Figma

| Area | Figma UI3 | Klein (dark) | Verdict |
|---|---|---|---|
| Density | Inter 11px, 24px controls, layer rows about 32px *(row height uncertain)*, panels about 240px | 12 to 13px Hanken Grotesk, 24px fields, 28px rows, 248 and 264px panels | On par. Klein is slightly roomier and fits fewer properties per screen |
| Hierarchy | Three clear text levels; section titles bold; values brighter than labels | Primary is clear, but secondary `#B0B6C1` and tertiary `#A3A9B5` differ by 1.16:1, so there are really two levels | Worse |
| Typography | Inter everywhere, numbers in Inter tabular | Hanken Grotesk for UI, Commit Mono for every number and unit, size-specific tracking | Distinct, slightly better. The mono numerics give it an instrument feel Figma lacks |
| Colour use | Neutral greys (canvas about `#1E1E1E`, panels about `#2C2C2C`), one blue, purple for components | Blue-tinted neutrals, three role colours each with one meaning | Roles: better. Neutral tint and missing brand blue: worse |
| Iconography | Custom set, 16 to 24px, very consistent weight | Lucide at 16px, 1.5px effective stroke, coloured by text role | On par for consistency, worse for character (stock Lucide is recognisable) |
| Panels | Docked left and right panels, collapsible to a minimal floating state; Design and Prototype tabs *(the first UI3 release floated panels, later docked again; uncertain on current default)* | Fixed docked panels, no resize, no collapse, no tabs | Worse |
| Canvas chrome | Frame labels above frames, blue 1px selection, white square handles, blue size badge, red distance measurements on Alt-hover | Same vocabulary: frame labels, 1.5px ultramarine selection with a halo, white handles, mono size badge, snap guides. No Alt-hover distance measurement seen | On par for what exists; measurement missing |
| Selection and handles | 8 handles, rotate zones outside corners, hover outline | 8 handles with a 24px hit target, rotate zone, hover stroke, dark halo for contrast on any artwork | On par |
| Inspector | Sections for position, layout, appearance, fill, stroke, effects, export; borderless filled fields; variable-binding icon on hover; styles | Sections for geometry, auto layout, fill, stroke, effects; outlined fields; native selects; four separate padding fields; no variables, no styles, no export section | Worse |
| Layers | Type icons, hover reveals lock and eye, component colouring, pages list above | Type icons, pages list, drag reorder with drop line, inline rename, agent dot per row. No lock or eye visible in the editor (they exist in the design-system preview) | Worse, with one better idea (the agent dot) |
| Timeline | No timeline in Figma Design; prototyping uses Smart Animate. A separate motion product is *uncertain*, so not compared in detail | Per-property tracks, named blocks (Fade, Slide, Pose), record mode, spring easing with bounce, playhead as a native slider | Distinct. Better than Figma Design by existing; behind After Effects, Rive or Jitter on grouping, zoom and curves |
| Agent lane | Nothing equivalent. AI features are prompts and a chat panel | Persistent lane: who, how many changes, a chip per transaction with pending, accepted, reverted and "kept N" states, hover highlights the touched layers on canvas | Better. This is the product |
| Dialogs and menus | Dense menus with shortcuts, searchable quick actions | Radix menus, command palette with grouped results and keycaps, approval dialog that focuses Deny by default | On par. The approval dialog is better than anything comparable |
| Motion and feedback | Quick, mostly unanimated; cursors and selections are live | Spring tokens (Apple response and damping), press feedback with no transition, popover grows from its anchor, reduced-motion fallbacks | Better on paper. Unverified live |
| Comments and multiplayer | Comment pins, named cursors, avatars, observation mode | No comments. Agent presence is a monogram tag on the canvas and a status word in the top bar | Worse for people; appropriate for a local-first single-person tool |

---

## 3. Where Klein is better or distinct

These are the portfolio story. Protect them when fixing the rest.

1. **The agent lane and its states** (`m5-8-dark`, bottom strip). An agent's work arrives as named transactions,
   not as an opaque diff. Pending is a rose-tinted chip, accepted is a quiet outlined chip with a check, reverted
   is struck through, and "kept 1" tells you a later human edit survived the revert. That last state is a subtle,
   correct piece of design that most review tools get wrong.
2. **Rose on the canvas** (`m5-8-dark`, the Packing card). The layers an agent touched get a rose outline and a
   `CC Add items` tag that sits beside the frame label, and the wash holds then fades (600ms hold, 900ms fade).
   You can see what the agent did without leaving the canvas.
3. **Approval as a blocking question** (`m5-7-approval`). Plain copy ("It waits for your answer and does nothing
   until you give one"), the exact destructive line in a sunken well, and focus on Deny. The palette, by contrast,
   has no scrim because it is "a tool over the work, not a question". That distinction is deliberate and right.
4. **Three colours, three meanings.** Ultramarine is always the person, rose is always an agent, gold is always
   time. The gold timecode, gold record state and gold blocks make the timeline legible at a glance, and the
   "Accept all" button is ultramarine because accepting is the person's act.
5. **Named blocks instead of bare keyframes** (`m6-9-dark`). "Fade", "Slide", "Pose" are things a person and an
   agent can both refer to. The record hint "Changes become poses at the playhead" teaches the model in one line.
6. **The token contract.** 105 measured contrast pairs per theme that fail the build is more rigour than most
   shipped design systems have. Keep it and point it at the new dark values.
7. **Typing discipline.** Mono for every value and unit, sentence case everywhere, no uppercase tracked labels,
   real file name in the top bar ("Saved to launch-film.klein").

---

## 4. Problems, ranked by impact

Effort: S is under half a day, M is one to two days, L is three or more.

### P1. Inspector fields read as a wireframe (M)
- **Where:** `m5-8-dark` and `m4-6-dark`, the whole right panel; `properties-dark-linux.png`.
- **Problem:** every field has a 1px `border.control` `#747B88` outline at 3.56:1 on the panel, and the fill
  (`#2B2E36`) is only 1.12:1 from the panel. Twenty bright rectangles are the loudest thing on screen after the
  artwork. Figma uses filled, borderless fields and shows a border on hover and focus.
- **Fix:** make the fill carry the field and quieten the border. `surface.raised` to `#282A30` on a `#1E2024`
  panel; resting border `rgba(255,255,255,0.10)`; hover border `rgba(255,255,255,0.20)`; focus keeps the 2px
  ultramarine ring. Restore the 3:1 border (`#787D88`, 3.47:1 on raised) under `prefers-contrast: more`.
  This relaxes WCAG 1.4.11 for the resting boundary, as Figma, Linear and most pro tools do; the leading label
  glyph and the value still identify each control. Say so in the contrast report instead of hiding it.

### P2. Neutrals are tinted blue (S)
- **Where:** every dark screenshot; most visible in the panels beside the dark green artwork in `m3-5-dark`.
- **Problem:** the ramp sits near hue 225 with roughly 12% saturation. It reads as a slate dashboard theme, and
  in a design tool the chrome biases how users judge their own colours. Figma's dark greys are neutral.
- **Fix:** cut chroma by about two thirds and keep a trace of the hue. Proposed ladder in section 5.

### P3. Secondary and tertiary text are the same colour (S)
- **Where:** `m6-9-dark` timeline labels ("Title" against "opacity"), inspector labels against units.
- **Problem:** `#B0B6C1` and `#A3A9B5` differ by 1.16:1. Labels, units, hints and counts all sit at one level.
- **Fix:** secondary `#B3B7BF` (8.11:1 on panel), tertiary `#9DA2AC` (6.37:1 on panel, 5.14:1 on overlay). That
  is a 1.3:1 step, about the most the 4.5:1 floor allows. Get the rest of the separation from size and from mono.

### P4. Klein Blue is missing from the dark theme (M)
- **Where:** top-left brand mark and "Accept all" in every dark screenshot; "Allow change" in
  `approval-dark-linux.png`.
- **Problem:** dark uses ultramarine 400 `#5B7CFF` with dark text for primary buttons. It reads as a pastel
  periwinkle, close to a disabled state, and it is not Klein Blue. `#002FA7` itself is 1.42:1 on the panel, so it
  cannot be a line or a mark.
- **Fix:** split the role. Lines, handles and focus keep `#5B7CFF`. Text keeps `#8AA2FF`. Primary button fill
  becomes ultramarine 500 `#3358F0` with white text (5.53:1), hover `#2848D8` (6.98:1). Use true `#002FA7` only
  as a fill behind white: the brand tile and the selected-block state (white on IKB is 10.69:1).

### P5. The timeline is a wall of gold (M)
- **Where:** `m6-9-dark`, bottom third.
- **Problem:** solid `#C9A227` blocks 20px tall across five tracks are the brightest area of the screen and beat
  the canvas. In the demo the subtitle is the same gold, so artwork and chrome merge. Row labels repeat the layer
  name once per property.
- **Fix:** resting blocks become a tint: fill gold 500 at 24% over the track (`#423A1F` composited), 1px gold 500
  border (7.26:1 on the track), gold 300 `#DFC458` label (6.56:1). Hover and selected go solid gold with ink text.
  Group tracks under one layer row with indented property rows. Add minor ruler ticks.

### P6. Native controls and browser tooltips leak through (M)
- **Where:** `m5-8-dark` "Fixed" and "Hug" selects with the heavy UA chevron; every `title=` in `tools.tsx:77`,
  `timeline.tsx:151-186`, `app.tsx:254-276`, `inspector.tsx:438-798`.
- **Problem:** the selects show the browser's chevron and will open an OS-styled list. Tooltips are the yellow
  OS box after a system delay, though the tokens already define `surface.inverse`, `tooltipDelay` and
  `tooltipSkipDelay`. Both are instant prototype tells.
- **Fix:** style the select (`appearance: base-select` where supported, else `appearance: none` plus a Lucide
  chevron at 12px in tertiary) and set `color-scheme: dark` so the popup is dark. Add one tooltip component
  using the existing tokens, with the shortcut as a keycap, and drop `title` in favour of `aria-label`.

### P7. The lane overflows with no affordance, and rose loses meaning at volume (S to M)
- **Where:** `m3-5-dark` bottom strip (first chip clipped to "ame Hero"); layers panel where every row has a dot.
- **Problem:** `scrollbar-width: none` with no edge fade, so chips are cut mid-word. Ten rose chips and seven
  rose dots turn the signal into wallpaper. The mono number in each chip (11, 10, 3) has no unit.
- **Fix:** mask the scroll edges (`mask-image: linear-gradient(to right, transparent, #000 24px, #000 calc(100% - 24px), transparent)`).
  Only the pending chips keep the rose tint; show the layer dot only for changes not yet accepted. Give the
  number a tooltip and an accessible label ("11 operations"). Past about six chips, collapse older accepted ones
  into "+N accepted".

### P8. Overlays and fields share one surface (S)
- **Where:** `picker-dark-linux.png` hex field; `approval-dark-linux.png`.
- **Problem:** `surface.overlay` equals `surface.raised` (`#2B2E36`), so a field inside a popover has no fill
  difference, only its border. Popovers also sit only 1.12:1 above the panel.
- **Fix:** overlay `#2E3037` (1.24:1 above panel) with the existing white 9% hairline and shadow. Fields inside
  overlays use `surface.sunken` `#18191D`.

### P9. The segmented control's selected state looks like a focus ring (S)
- **Where:** `m5-8-dark`, Auto layout (None, Row, Column) and Distribute.
- **Problem:** the selected segment is drawn with a 1px `border.control` ring, the same treatment as a field.
- **Fix:** drop the ring. Selected segment: fill `#383B43` on the `#18191D` trough, primary text, weight 500.
  Unselected: tertiary text. In forced colours keep the existing Highlight outline.

### P10. The inspector is missing the structure that makes Figma's fast (L)
- **Where:** `m5-8-dark`, right panel.
- **Problem:** four padding fields where two with an expand toggle would do; "Layer blur 0" always visible; no
  hover affordances on rows (eye, variable); the alignment row is disabled at 40% opacity for a single selection
  and still takes the top slot; no section collapse.
- **Fix:** horizontal and vertical padding with a per-side toggle; move blur behind the Effects "+"; hide the
  alignment row unless it applies; reserve a 24px trailing slot on each property row for a future variable or
  visibility control.

### P11. Brand mark, panels and top bar are thin (M)
- **Where:** top bar in every screenshot.
- **Problem:** the mark is a `10px by 14px` rectangle and reads as a text cursor or a placeholder. Panels cannot
  be resized or collapsed. The top bar has no export or present action, so the product's output is invisible.
- **Fix:** a 20px IKB tile (radius 4) with the monochrome mark in white. Add panel resize within the existing
  `panelMin` and `panelMax` tokens and a collapse shortcut. Add one primary output action on the right.

### P12. The colour picker is the minimum (M)
- **Where:** `picker-dark-linux.png`, `m4-4-picker`.
- **Problem:** area, hue, alpha, hex. No eyedropper, no document colours, no format switch, and the thumb clips
  at the corner. Figma's has all of these plus libraries.
- **Fix:** add the `EyeDropper` API button where supported and a row of document colours (the tokens preview
  already draws one). Inset the area by half a thumb so the thumb never clips.

### P13. Smaller items (S each)
- `apps/editor/index.html:6` - `color-scheme` is `light dark`; make it `dark` and add a matching `theme-color`.
- `apps/editor/src/ui/palette.tsx:86` - placeholder "What do you want to do?" is a sentence; use "Search commands…".
- `apps/editor/src/styles.css:723` - hidden scrollbar on the lane with no other affordance (see P7).
- `apps/editor/src/styles.css:161` - disabled is `opacity: 0.4` on the whole control; disabled text on the new
  panel would be about 2.6:1, which is fine as exempt, but disabled icons in the alignment row look broken, not off.
- `apps/editor/src/styles.css:811` - native select has `background: none; color: inherit` and no option colours.
- Layer tree: no virtualisation found by grep. Unverified; check before a 500-layer document.
- `m6-7-filmstrip.png` - the filmstrip sheet has a light grey ground. In a dark-only product it should be dark.
- e2e baselines render in a fallback font, not Hanken Grotesk (compare `timeline-dark-linux.png` with `m6-9-dark`).
  If that is the test environment missing the font, the baselines are not testing the real typography.

### What reads as templated or AI-generated (unslop, diagnose only)

The screen is mostly designed, not slop: no gradients, glows, emoji, uppercase tracked labels or bouncy motion.
What still reads as default:

1. Blue-tinted slate neutrals with a periwinkle primary: the stock "dark SaaS" palette (P2, P4).
2. Stock Lucide icons at default proportions, including the Command glyph for the palette.
3. Outlined inputs everywhere, the default look of an unstyled form library (P1).
4. A row of identical rose pills in the lane (P7).
5. Demo content: "Sample the room", "Pick your Tide", three pricing cards with the middle one featured. The
   artwork in the screenshots is the template, even though the editor is not. Re-shoot with less generic content.
6. Bricolage Grotesque is specified for display but appears only in empty states, so the product has no
   typographic signature on screen. The mono numerics are the real signature; lean on them.
7. The brand mark (P11).

Template check: swap the name and this could be any dark canvas editor **until the lane appears**. The lane,
the rose canvas tags and the gold timeline are what make it Klein. Push them, quieten everything else.

---

## 5. Dark-only plan

### Surface ladder

Neutral, with a trace of the ultramarine hue. Each step is about 1.14:1 to 1.24:1 from its neighbour.

| Token | Now | Proposed | Use |
|---|---|---|---|
| `surface.canvas` | `#14161A` | `#121316` | Pasteboard |
| `surface.sunken` | `#1B1D23` | `#18191D` | Timeline tracks, segmented trough, fields inside overlays |
| `surface.panel` | `#23262D` | `#1E2024` | Panels, top bar, lane, timeline sheet |
| `surface.raised` | `#2B2E36` | `#282A30` | Fields and resting buttons on a panel |
| `surface.overlay` | `#2B2E36` | `#2E3037` | Menus, popovers, dialogs, palette, toasts |
| selected segment | ring | `#383B43` | Thumb of a segmented control |
| `surface.inverse` | `#EEF0F3` | `#ECEEF1` | Tooltips, ink text `#121316` (15.98:1) |
| `surface.scrim` | black 55% | black 60% | Behind a modal |

### Borders

| Token | Proposed | Ratio on panel | Use |
|---|---|---|---|
| `border.subtle` | white 8% (`#303236`) | 1.27 | Region hairlines |
| `border.default` | white 14% (`#3E3F43`) | 1.55 | Overlay edge, resting buttons |
| `border.field` (new) | white 10%, hover white 20% | about 1.4 | Resting field edge (see P1) |
| `border.control` | `#787D88` | 3.95 (3.47 on raised, 3.19 on overlay) | Checkbox, toggle, slider track; fields under `prefers-contrast: more` |

### Text

| Token | Proposed | Canvas | Sunken | Panel | Raised | Overlay |
|---|---|---:|---:|---:|---:|---:|
| `text.primary` | `#ECEEF1` | 15.98 | 15.11 | 14.03 | 12.34 | 11.33 |
| `text.secondary` | `#B3B7BF` | 9.24 | 8.73 | 8.11 | 7.13 | 6.55 |
| `text.tertiary` | `#9DA2AC` | 7.25 | 6.86 | 6.37 | 5.60 | 5.14 |
| `text.disabled` | `#5C616B` | 2.99 | 2.82 | 2.62 | 2.31 | 2.12 (exempt) |

Tight pairs: tertiary on a hovered overlay row is 4.15:1 and on `user.tintStrong` is 4.08:1, both under 4.5. Rule:
on hovered and selected rows tertiary text steps up to secondary. Encode that in the contract rather than
brightening tertiary further, which would erase the level again.

### Accents on dark

| Role | Token | Value | Measured |
|---|---|---|---|
| You | line, handle, focus ring | `#5B7CFF` | 4.48 on panel, 5.11 on canvas, 3.94 on raised, 3.62 on overlay |
| You | text | `#8AA2FF` | 6.75 on panel, 5.45 on overlay, 5.20 on its tint |
| You | primary button | `#3358F0`, hover `#2848D8`, white label | 5.53 and 6.98 |
| You | selected row | `#5B7CFF` at 20% (`#2A3250`) | primary text 10.81, secondary 6.25 |
| Brand | tile | `#002FA7` with white mark | 10.69; never used as a line (1.42 on panel) |
| Agent | mark, outline | `#E0447C` | 4.11 on panel, 4.68 on canvas, 3.32 on overlay |
| Agent | text | `#F58FB2` | 7.34 on panel, 6.21 on its 16% tint |
| Agent | label on solid | ink `#121316` on `#E0447C` | 4.68 |
| Time | playhead, keyframe, block border | `#C9A227` | 7.26 on sunken, 6.74 on panel |
| Time | text, block label | `#DFC458` | 9.46 on panel, 6.56 on the block tint |
| Time | block fill | `#C9A227` at 24% over sunken (`#423A1F`); solid on hover and selection with ink text (7.68) | |
| Time | selected block ring | `#8AA2FF` on the tint (4.68). On solid gold it is 1.00, so a solid selected block needs an ink ring (7.68) or the IKB fill | |
| Status | danger, warning, success text | `#FF8A75`, `#F5A35C`, `#5ACB95` | 7.10, 7.98, 8.09 on panel |

Depth comes from the ladder and hairlines. Keep the existing dark shadows for overlays only.

### What to delete

- `apps/editor/src/theme.ts` and `apps/editor/test/theme.test.ts` (keep nothing; the canvas reads one scheme).
- The theme radio group at `apps/editor/src/ui/app.tsx:312` and the three theme actions at
  `apps/editor/src/actions.ts:361`.
- `themeNow()` and the `theme === "dark"` branch in `apps/editor/src/canvas.ts:439` and `:548`.
- In `packages/tokens/src/index.ts`: the `light` scheme, `ThemeName`, `themes` as a record, `shadows.light`, the
  `theme` argument of `agentTint`. Then prune primitives only light used: neutral 25 to 300 (keep 100 for inverse),
  gold 600 to 900, rose 600 to 900, status 600 and 700, agent tints 600 and 700. Keep ultramarine 700.
- In `packages/tokens/scripts/build.ts`: `themeNames`, the light block, the `prefers-color-scheme` media query,
  the `[data-theme]` selectors and the "light and dark must define the same tokens" assertion. Emit one `:root`
  with `color-scheme: dark`.
- `apps/editor/index.html:6`: `color-scheme` to `dark`; add `theme-color` `#1E2024`.
- `docs/design-system/preview.html`: the System, Light, Dark switch (lines 409 to 411) and the light column.
- `docs/design-system/contrast.md`: the light half (regenerated by the build).
- `docs/design-system.md` lines 50, 57, 483 and 503, which describe two themes.
- The 12 `*-light-linux.png` baselines and the `for (const scheme of ["light", "dark"])` loops
  (`e2e/motion.spec.ts:425`, and the same pattern in `e2e/visual.spec.ts`).
- `scripts/demo-m2.ts:13` reads `themes.light`.
- `docs/design-system/screenshots/editor-light-*.png`, and re-shoot the demo set: almost every `docs/demo/m3` to
  `m6` image and all the videos are light.

### Risks

1. **Colour judgement.** A dark surround makes light artwork look brighter and more saturated. This is why the
   neutral must be nearly achromatic (P2) and why a white frame on `#121316` needs the frame label and a hairline
   to stay calm. Consider a user-set pasteboard colour later; that is a canvas preference, not a theme.
2. **Bright rooms and projectors.** Dark chrome washes out in a demo on a projector. Keep `prefers-contrast: more`
   working and test it, since it is now the only escape hatch.
3. **Forced colours.** Windows high contrast still overrides everything. Keep the existing `forced-colors` rules.
4. **Native surfaces.** Scrollbars, select popups, the `<dialog>` backdrop, autofill and date controls follow
   `color-scheme`. Setting it to `dark` only (not `light dark`) is what keeps them from flashing white.
5. **The relaxed field border** (P1) is a deliberate departure from the 3:1 contract. Document it and keep the
   high-contrast path.
6. **Stale evidence.** The README, the demo videos and the design-system screenshots all show light mode. Until
   they are re-shot, the portfolio shows a product that no longer exists.
7. **Identity.** Without the IKB fills in P4, dark-only Klein has no Klein Blue at all.
8. **Deleting primitives** breaks any document or script that imported them by name. Grep before pruning.

---

## 6. Top 10 changes, in order

Sized to land before or alongside M7. Items 1 to 5 are token and CSS work and should go first, because every
later screenshot depends on them.

| # | Change | Problem | Effort |
|---|---|---|---|
| 1 | Go dark-only: delete the theme switch, light scheme, light baselines; `color-scheme: dark` | Section 5 | M |
| 2 | New neutral ladder and three real text levels | P2, P3, P8 | S |
| 3 | Quiet fields: filled, soft border, 3:1 border under `prefers-contrast: more` | P1 | M |
| 4 | Bring Klein Blue back: white-on-`#3358F0` primary, IKB brand tile | P4, P11 | S |
| 5 | Timeline blocks as gold tint, solid on selection; group tracks by layer | P5 | M |
| 6 | Styled select and a real tooltip component; remove `title=` | P6 | M |
| 7 | Lane overflow fade, rose only for pending, "+N accepted" collapse | P7 | S to M |
| 8 | Segmented control without the ring; padding as two fields with expand | P9, P10 | S to M |
| 9 | Re-shoot every demo image and video in dark with less generic artwork; dark filmstrip sheet | P13, risk 6 | M |
| 10 | Panel resize and collapse; picker eyedropper and document colours | P11, P12 | L (can trail M7) |
