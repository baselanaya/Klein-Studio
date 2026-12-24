# Klein Studio v1: from working prototype to product

Status: approved, 2026-12-18 (decisions in §12 and [../decisions.md](../decisions.md) rows 10 to 20). Written after
M9, from the limits evaluation ([../evaluation/limits-2026-12.md](../evaluation/limits-2026-12.md), "the eval" below)
and the landscape study ([../research/landscape-2026-12.md](../research/landscape-2026-12.md), "the landscape" below).
The owner delegated every product decision to the lead; §12 records the answers. This plan **replaces roadmap M10 (Launch)**: launch becomes the last phase
(M17), after the work the eval and the landscape showed is missing.

Phases are numbered M10 to M17, continuing the house numbering, because tests, demos and docs already refer to
milestones by number. Each phase gets its own task-level plan file (`docs/plans/m1x-*.md`, house format) when it
starts, as roadmap §6 says. This document fixes the scope, order and acceptance of each phase, not its tasks.

## 1. What v1 is

**Who it is for.** Agents first: Claude Code, Codex, Cursor or any MCP client that designs screens, builds a design
system and cuts a launch video in a `.klein` file, with no account and no open window. People second, as
reviewers: they watch the agent work live, scrub its transactions, accept or revert them, and fix things by hand.
The person the product serves is still the solo developer or small team of product.md §2.

**What "v1 product" means.** A stranger can install it with one line, point an agent at it, and get work they
would ship:

- It survives real file sizes: 50,000 nodes, with every agent call under the architecture's 100 ms target.
- It loses nothing on a crash, including history.
- It tells the agent the truth: no silent blank renders, no silently dropped bindings.
- It covers the jobs agents actually tried in the eval: variants, themes, responsive pages, sound in videos, SVG
  in and HTML out.

It is measured by a repeatable agent benchmark (§4.10), not by a feature count.

**What Klein will deliberately not be:**

- A hosted service or an AI vendor. There are no accounts, credits or built-in models; the user's agent is the AI.
- A Figma clone. There are no vector networks, no `.fig` parsing and no plugin marketplace.
- A multiplayer tool for people at the v1 launch. Collaboration is a person and agents on one document, plus git;
  live person-to-person editing follows after launch, as M20 (§12.1).
- An HTML canvas. Markup is an import and export format, not the storage model (landscape §7.3).
- A light-themed app. The editor stays dark (decision 9).

## 2. Coverage of the original concept (docs/research/first-study.md)

Status comes from the eval's Part 3 unless marked. **Works**: an agent used it or Part 2 measured it.
**Partial**: it exists with a limit an agent hit. **Missing**: not built.

| First-study item | Today | Delivered in |
|---|---|---|
| Canvas: screens, text, shapes as layers; snapping, guides, grouping | works | M10: blank-canvas detection |
| Shapes, background colour or gradient | works (no page background) | M12 (page background) |
| 3D device mockups holding live screens | works, procedural only | M14 (animate the device's page, scrolling) |
| More devices, realistic models | partial (procedural only; laptop crops a tall frame without saying so) | M14 (glTF loader, documented crop); bought models per decision 8 and §12.4 |
| Timeline blocks, easing, springs | works | — |
| "Diamond next to any field" | works in the editor (Record) | — |
| Staggered text | partial: an editor command only; agents compute `t0` by hand | M14 (`stagger` op, per-line and per-character) |
| Camera: start and end shots, dolly, zoom | works | — |
| Camera paths, orbit, tilt | partial: straight lines between poses | M14 |
| DoF and bloom polish | partial: exists, never tuned by an agent | M14 (presets, documented in the motion skill) |
| Tilted screenshots | works (a device or frame on the stage) | — |
| HTML/CSS screens with states | missing | M12 (states as a variant axis), M13 (HTML/CSS export) |
| Breakpoints | missing | M12 (responsive sets) |
| Prototypes | missing | M14 (links and transitions, playable in Present and in HTML export) |
| React + Tailwind to layers | missing | M13 (`markup` op) |
| Figma frames as SVG to editable layers | missing (SVG refused) | M13 (SVG import, plus a Figma plugin that exports through the Plugin API) |
| After Effects import | missing | **cut**: product.md; a large proprietary format for a user Klein does not target |
| Sound: music and effects | missing | M14 (audio tracks: import, trim, fade, mix) |
| AI voiceover and AI music | missing | **cut**: needs a paid third-party API, or an offline model of 0.3 to 1.1 GB and ONNX Runtime; agents make audio files and import them (product.md) |
| Screen recording; video clips as layers | missing | M14 (`video` layer kind). A Klein recorder app is **cut** from v1: the OS recorder plus import covers it |
| Webcam as its own layer | missing | M14 (a webcam recording is a video clip) |
| Built-in agent | missing by design | **cut**: Klein brings no model |
| MCP `plan_film` | missing | M11 (`make_launch_video` prompt and the motion skill; no new tool) |
| MCP `apply_edits` | works (`klein_apply`) | M11 (bind by name, resolved reads), M15 (`script` op) |
| MCP `render_stills` | works for 2D; 3D dropped by `apply`'s render (bug 2) | M10 |
| MCP `render_filmstrip` | partial: 3D dropped (bug 1) | M10 |
| MCP `export_video` | works | M11 (wait, progress, Tasks), M14 (formats including Lottie, speed, session replay film) |
| CLI | partial: no `export code`, no `diff` | M11 (`diff`), M13 (`export code`) |
| REST API | missing | **cut**: MCP over stdio and HTTP, the CLI and the published `@klein/core` are the API |
| TS SDK | missing | M17 (publish `@klein/core`: schema, ops, evaluate) |
| GitHub Action | missing | M17 (render and diff on a pull request) |
| Live multiplayer, playheads | missing | **M20, after launch** (§12.1), on the replica protocol. Until then comments in the file (M15), per-transaction review and Explorations (M15) |
| Review links, free viewers and commenters | missing | **cut** as hosted pages. Substitutes: rendered diffs (M11), the MCP App preview (M15), comments (M15) |
| MP4 1080p60, preview equals export | works, 36 fps render | M14 (render speed) |
| 4K60 | works, 11 to 12 fps render | M14 (render speed) |
| Hosted share pages and embeds | missing | **cut**: local-only. GIF, WebM and HTML export (M13, M14) cover embeds |
| Freemium, credits, templates marketplace | missing | **cut**: MIT and free (decision 2); templates ship in the box (M16) |
| Templates | missing | M16 |
| Save and load: local file, "then a small DB" | file works | DB **cut**: the file in git is the store; M10 persists history |
| Cloud render | missing | **cut**: local NVENC is faster than a queue; hosted demo uses WebCodecs |
| Linux screen recorder (PipeWire) | missing | **later**: video clip import covers v1 |
| MCP server over the doc | works (19 tools) | M11 redesign |
| Linux and Windows support | Linux verified; others not evaluated | M11 (three-OS CI), M17 (clean-machine smoke test) |
| Open document format | works | M17 (format docs, published schema) |
| Local-first | works | M15 (loopback HTTP keeps it local) |
| Agent API in the free core | works | — |
| Frame-exact preview equals export | works (golden frames) | M14 keeps it for audio and clips |
| Production standard: tests, CI, typed schema, docs, live demo | partial: no docs site, no demo, one-OS CI | M11, M17 |

## 3. M10: Fix first

**Goal:** every bug the eval reproduced is fixed, and the cost of an agent call stops growing with the document.
Size **L** (about 15 days, most of it in incremental evaluation). Nothing new is added until this ships.

| # | Problem (eval reference) | Fix | Acceptance (all automated unless said) |
|---|---|---|---|
| 1 | `klein_render_filmstrip` drops the 3D stage (bug 1) | Route through the stage painter when the scene has a stage, as `klein_render_image` does | e2e: a filmstrip of a phone scene; each frame matches `klein_render_image` at the same `t` at ≥ 40 dB PSNR, and no frame equals the bare background |
| 2 | `klein_apply`'s `render` drops the stage (bug 2); `render_image` of a stage node says "no area" | Same route; a stage node renders its scene at `t` | Same check for `apply` with `render`; `klein_render_image` on a stage node returns an image |
| 3 | A bind override replaces the whole bind map (bug 3) | Overrides merge per bind path; `null` drops one inherited binding; a bind to a missing variable is refused at apply (`unknown-variable`), not left as an `orphan` lint | Property test: after any sequence of per-path overrides, every path not overridden resolves to the component's variable. The eval's repro gives `radius: 40` on the instance |
| 4 | A second export job on the same document is accepted (bug 4) | One running job per document, as mcp.md §6 says; the second call is refused with `busy` and the running job's id | Contract test: two calls back to back; the second is refused and names the first job |
| 5 | Revisions restart at 0 after a crash (bug 7) | Persist the revision counter and the last 500 transactions in an append-only journal in the daemon's state directory, keyed by real path and content hash. If the file on disk still matches the journal, restore `rev` and history. If not, start a new epoch: revisions keep counting up, and older `base_rev`s are refused | The eval's kill -9 script: after restart `rev` continues from 393, history is intact, `klein_revert to_rev` reaches a pre-crash revision, and a pre-crash `base_rev` after an external edit gets `stale-rev`. Also check the eval's `editor-run5.jpg`: a fresh tab after the run showed an empty lane. That is likely the same cause (an idle-exit restart); verify it |
| 6 | The editor canvas stays white with no message (bug 5) | Probe the first frame (read back a known pixel); listen for `webglcontextlost` and shader-compile failure; on failure show a message and fall back to CanvasKit's software surface. Keep the root-cause hunt (5 of 7 tabs, separate MCP client) as its own task with a time box | Playwright: force context loss with `WEBGL_lose_context`; the message appears within 1 s and a pixel probe shows the canvas painted. Rerun the eval's `watch.ts` for 20 tabs: 0 white canvases without a message |
| 7 | Code export collapses repeated spaces (bug 6); multi-line text drifts down long pages | `whitespace-pre-wrap` on text; line heights exported to match Skia's per-line rounding; hidden layers skipped; `warnings` returned (inlined components, absolute leftovers) | `scripts/boxes.ts` on run 1's landing page: ≥ 280 of 285 boxes within 1 px and max delta ≤ 2 px (today 126 and 15.1 px). The answer lists `PricingCard` as inlined |
| 8 | O(document) per call, dominated by text (eval Part 2: 0.46 ms a text, no cache) | (a) A shaped-paragraph cache keyed by text, font, size, weight, letter-spacing and width. (b) Incremental evaluate: memoise per subtree, invalidated by the transaction's touched ids and their ancestors. (c) `apply` lints only the subtrees it touched; `klein_check` lints everything from the same caches | On the eval's 49,898-node board (5 nodes a card, 2 of them text): one-`set` apply p50 ≤ 100 ms and p95 ≤ 250 ms (today 19.5 s); 500-op batch ≤ 1 s (today 21.4 s); `klein_check` ≤ 2 s (today 18.2 s); agent edit to tab paint ≤ 300 ms at 10,000 nodes (today 3.3 s). A benchmark test records all four in CI on every push; the GPU machine holds the targets |
| 9 | The scene schema allows 3,600 s, export allows 120 s; the scene lint is not time-aware (minor 8, friction 12) | One shared constant. A scene longer than the export limit gets an `export-limit` issue in every apply. Overlap and overflow are linted only between layers visible at the same time | Unit tests: a 121 s scene reports `export-limit`; run 3's title and closing cards no longer report overlap |

**Papercuts, same phase** (each one test):

- `save_as` accepts sub-folders and `@`.
- `max_px` gets a `fit: width | long-edge` option, so a 390 px mobile page renders 390 px wide.
- Infinite and huge numbers (`x: 1e308`) and control characters in text are refused.
- The 50,000-node `limit` hint stops saying "split the work".
- The SDK's own validation errors come back in Klein's `problems` shape.
- `klein_job` reports `bytes` and `duration`.
- `klein_get_nodes` with `props` keeps `o:` override keys.
- Canvas frame labels no longer overlap when frames sit close together (`editor-run5.jpg`).

**Phase acceptance:** `npm run check` and e2e are green; the eval's `repro.ts` fails on none of bugs 1 to 7; the
performance table of fix 8 is committed in this plan's Deviations with measured numbers.

## 4. M11: Agent surface redesign

**Goal:** agents get more capability without definitions growing past the 5,000-token budget. Every new fact is
reachable from a tool, as mcp.md §7 requires; the extras are shortcuts for clients that support them. Size **L**
(about 15 days).

### 4.1 Budget rules

The budget stays at **5,000 tokens for `tools/list`, measured as bytes / 3** (the existing test). New capability
arrives in five ways, in this order of preference:

1. **An op inside `klein_apply`:** stays atomic, reviewable and revertible. Used for `stagger`, `markup`, `icon`,
   `script` and `audio`.
2. **An argument on an existing tool,** only where the annotations match. Read-only folds into read-only, and
   destructive never folds into anything else.
3. **A resource and a `klein_get_schema` topic** carrying the same text, for docs, recipes and icon search.
4. **A prompt or the Klein skill,** for workflows.
5. **A new tool,** only when 1 to 4 cannot work. It must free its own room first.

Consolidation in this phase (all three keep the annotations they have today):

- `klein_render_filmstrip` folds into `klein_render_image` (`frames: n`). Both are read-only.
- `klein_export_code` folds into `klein_export_video`, renamed **`klein_export`**
  (`format: mp4 | webm | gif | png-seq | react | html`). Both write only under `klein-out/`.
- `klein_suggest_camera` becomes an argument of `klein_render_image` (`suggest_camera: true` returns poses with
  the still).

That takes 19 tools to 16 and frees about 600 tokens. They pay for:

- `outputSchema` on `klein_apply`, `klein_export` and `klein_job`, the three answers agents chain on. The rest
  publish theirs in the resource `klein://schema/tools.json`.
- The `wait_seconds`, `resolved` and `compare_to` arguments below.

### 4.2 Contents

| Item | What | Acceptance |
|---|---|---|
| SDK and spec | Move to the official SDK release that speaks **2026-07-28** (stateless, `server/discover`, deterministic `tools/list` order), keeping 2025-11-25 clients working. **Delete the private `_requestHandlers` override** in `packages/mcp/src/server.ts`: register tools on the SDK's low-level `Server` with Klein's own `tools/list` handler (public API), which also drops the `$schema` and `execution` bytes. Roots stop being used; the workspace root becomes a start-up argument | Contract tests run against both protocol versions; `grep _requestHandlers` finds nothing; a test asserts the `tools/list` order is stable |
| Jobs | `klein_job` gets `wait_seconds` (long-poll, at most 25 s). Progress notifications are sent when the client passes a progress token. The **Tasks** extension is offered on `klein_export` where the client negotiates it; `klein_job` stays as the fallback | Benchmark brief 3 makes ≤ 3 `klein_job` calls (today 52); contract test for progress and for Tasks with the SDK client |
| Bind by `$ref` and name | `bind` takes a variable id, a `$ref` created in the same call, or `name:<variable name>` | One apply creates 36 variables and binds them (run 4 needed two calls and hand-tracked ids) |
| Resolved reads | `klein_get_nodes resolved: true` returns values after variables, overrides, modes and layout | Unit test on an instance with an overridden binding |
| Rendered diff per transaction | `klein_render_image compare_to: <rev> \| <path>` returns before, after and a heat map, plus the changed regions as boxes. `klein diff a.klein b.klein -o diff.png` on the CLI. The editor's lane chip shows the same thumbnail | Golden test: a colour change gives exactly one changed box; the CLI exits 1 when images differ (usable in CI) |
| Resources | `klein://docs/{ops,motion,components,variables,export,camera,devices}`, `klein://schema/document.json`, `klein://schema/tools.json`, `klein://doc/{path}/outline`. Resource subscriptions use the 2026-07-28 `subscriptions/listen` | A contract test reads every resource; each text is also returned by `klein_get_schema topic:` |
| Prompts | `design_screen`, `make_launch_video` (Raylight's `plan_film` as a recipe), `review_design` (lint, stills and contrast to findings), `theme_document` | Listed and rendered by the SDK client in a test |
| Klein skill | `skills/klein-design`, `skills/klein-motion` and `skills/klein-review` in the npm package. Each holds the recipes the eval's agents rediscovered: bind paths, `path` for icons, laptop crop, camera moves, export settings. `klein skill install` copies them for Claude Code. Skills over MCP (beta) when a client negotiates it | A benchmark pass with the skill installed uses fewer calls than one without (recorded, not gated) |
| Modes | `klein mcp --tools design \| motion \| review \| all` lists a subset; `all` is the default and fits the budget. `review` is read, render, history and revert only. Personas build on it in M15 | Test: each mode's list is a subset and its size is printed |
| Platform basics | `klein doctor` (Node, Chrome and its GPU flags, WebGL2 hardware, `klein-encode`, NVENC or x264, fonts, port). CI matrix on Linux, macOS and Windows: unit tests, the build, and the CLI still golden; e2e stays on Linux | Green on all three runners; `klein doctor` exits non-zero with a fix for each missing piece |

### 4.3 The agent benchmark (`npm run bench`)

The eval's five briefs become a repeatable benchmark: `bench/briefs/`, `runone.sh` and `analyze.py`, moved from
`docs/evaluation/`. Two new briefs are added as their phases land:

- Brief 6: a launch video with music, animating the real product page on a device (M14).
- Brief 7: import an SVG logo and a JSX hero, then export HTML (M13).

Rules:

- Runs are sealed with `--tools` (the eval's run 5 escaped to `Bash`).
- Each brief runs 3 times on one model; a brief passes when 2 of 3 runs pass.
- A run costs about $14, and the owner triggers it (§12.9). It runs at the end of every phase from M11 on, not
  nightly.
- The deterministic part runs nightly with no model: the read-only questions (`fixtures/evals/`) and the scripted
  write tasks of mcp.md §9.

| Brief | Baseline (eval) | v1 pass criteria |
|---|---|---|
| 1 Landing page + export | 29 calls, 146 override `set`s, `PricingCard` missing | Every component used has a file in the export; ≤ 30 override `set`s; boxes ≥ 95 % within 1 px |
| 2 Five-screen flow | 25 calls; cards hand-built; 1 px spacer frames | Cards with different content are instances using slots; no spacer frames (script check) |
| 3 18 s launch video | 95 calls, 52 polls, filmstrip blank | ≤ 40 calls; ≤ 3 `klein_job` calls; at least one filmstrip showing the stage |
| 4 Design-system sheet | bind-map bug; change-render-revert checks | A variant set with ≥ 2 axes; checks done with `resolved` |
| 5 Edit someone's file | 302 re-bind `set`s; page copied into the scene | Dark theme through a mode in ≤ 20 ops; the promo animates the real page, not a copy; 0 non-Klein tool calls |
| 6 Launch video with music | new (M14) | The video animates the real page on a device; the music imported and faded out; the MP4 has sound; ≤ 3 `klein_job` calls |
| All | 254 calls, $13.87, 12 refusals | All pass; total calls ≤ 170; cost ≤ $10 per pass; no phase worse than the previous by more than 15 % |

## 5. M12: Design system and layout

**Goal:** the features agents reached for most, so screens and themes stop being override piles. Size **L**
(about 20 days). Codegen follows every model change in the same phase; a feature that cannot be exported says so
in `warnings`.

| Feature | Shape | Acceptance |
|---|---|---|
| Variants and component properties | A component set with named axes (`style`, `size`, `state`); boolean, text and instance-swap properties on a component. Codegen emits a React component with typed props | The brief 4 set (5 styles × 2 sizes) is one call of ≤ 12 ops; changing a set's base updates every variant |
| States | A `state` axis with `default`, `hover`, `pressed`, `focus` and `disabled`. Codegen maps them to `hover:`, `active:`, `focus-visible:` and `disabled:` | Exported button changes on hover in Chrome (e2e) |
| Slots | Named slots in a component; an instance takes children there | Brief 2's chart card is a Card instance; codegen passes the slot as a prop |
| Variable collections, modes, aliases, strings | A collection with modes; a frame chooses a mode for its subtree; a variable may point at another; string variables bind to text content | Brief 5's dark theme is one `set mode` per frame; codegen writes CSS variables per mode (`[data-mode=dark]`); a DTCG JSON export of tokens (should) |
| More bindable properties | Opacity, shadow colour, gradient stops, stroke width | One bind test per property |
| Text and effect styles | Named styles referenced by nodes | Changing a style restyles every user |
| Mixed text styles | Runs within one text node (weight, colour, size, link) | Renders and exports as spans; a text-editing e2e test |
| Layout primitives (eval friction 9) | Absolute children in auto layout, wrap, min and max size, negative gap, baseline alignment, constraints for non-auto frames, per-side strokes, letter-spacing, stroke caps and dashes, page background. Per-child margin is **cut** (gap plus absolute covers it) | Each one has a layout unit test against hand-computed CSS numbers, and a codegen box test |
| Responsive sets | A frame gets a `width` axis (for example 1440, 768 and 390). Each breakpoint is the same tree with overrides, kept in sync like variants. Codegen emits breakpoint classes (`md:`) | Brief 5's mobile page is made in ≤ 2 calls; editing a source text changes every width; the exported page in Chrome at 390 px matches the 390 variant's boxes within 2 px |
| Accessibility lint | Contrast (WCAG 2.2 AA, on resolved colours); target size (24 px AA, 44 px advisory); minimum text size; flashing more than 3 times a second in a scene (2.3.1); scenes with no reduced-motion variant (advisory) | A fixture with known failures reports exactly them; on the eval's four sample files every contrast issue is a real one (list checked by hand and committed) |

## 6. M13: Vector and interchange

**Goal:** the route in from Figma, icons and code, and the route out to HTML. Size **L** (about 20 days).

| Feature | Shape | Acceptance |
|---|---|---|
| SVG import | Through `klein_import_asset` (an `.svg` becomes editable layers). A documented subset: shapes, paths, groups, transforms, solid and gradient fills, strokes, `clipPath` as a mask, text as text where possible. Filters and scripts are dropped and listed in `warnings`; scripts and external references are never fetched | 20 fixture SVGs (icons, a Figma export, an illustration) render within a perceptual threshold of Chrome's rendering of the same file; a hostile SVG (script, external `href`, billion laughs) imports inert or is refused |
| SVG export | Exists per node; adds sets (several nodes × scales) through `klein_render_image targets[]` | One call writes a 1×/2×/3× set |
| Figma plugin | A separate small plugin that exports a selection as SVG plus a JSON hint of auto layout through the Plugin API. No `.fig` parsing (landscape §7.1) | A Figma frame round-trips into Klein with auto layout kept. Publishing it to Figma Community is public and needs the owner's OK |
| Icon set | Lucide (ISC) bundled with its notice; `{op:"icon", name, at}` inserts a path component; search through the resource `klein://icons?q=` | Brief 1 rerun draws icons with the set, not ellipses |
| Custom fonts | TTF, OTF and WOFF2 through `klein_import_asset`, with the licence recorded; code export references fonts and copies one only if its licence allows it | A brand font renders in stills, video and the exported page |
| Markup import | `{op:"markup", at, jsx \| html}` in `klein_apply`: a restricted JSX + Tailwind subset and an HTML + inline CSS subset become frames with auto layout. Unknown classes are listed in `warnings` | Round trip: export brief 2's home screen, import the export, and ≥ 95 % of layer boxes are within 1 px of the original |
| HTML/CSS export | `klein_export format: html`: plain HTML, a CSS file and CSS variables per mode, with no build step | The same box test as React, in Chrome, on the M9 fixture and brief 1 |
| `klein export code` CLI | `klein export code file.klein --node <id> --format react\|html -o dir` | CLI test compares output with the tool's output |
| Pen tool and booleans | Bézier point editing in the editor; union, subtract, intersect and exclude through Skia PathOps, live or flattened; outline stroke and flatten. Rust/WASM only if profiling asks (decision 1) | Property tests on degenerate paths (zero length, self-intersecting, coincident edges); editor e2e draws a path and edits a handle |
| Blend modes and masks | Layer blend modes; a mask layer clips its siblings | Golden stills; codegen maps blend modes to `mix-blend-mode` |

## 7. M14: Motion, media and render speed

**Goal:** a launch video with real product UI, sound and footage, rendered fast enough to iterate; motion leaves
Klein as video, Lottie and code. Size **L** (about 36 days with Lottie and the two signature features; the task plan
may split it into M14a media and M14b motion out. Video clips are the first emergency cut, §12.7).

| Feature | Shape | Acceptance |
|---|---|---|
| Animate inside instances and device pages | Blocks may target a NodeAddr, or a node on the page a device shows. Device screens get a `scroll` property | Brief 5's promo animates the real pricing page on the laptop; editing the page changes the video (golden frame) |
| Stagger helper | `{op:"stagger", targets \| children_of, prop, from, to, step, ease}` writes N blocks in one op. It also works per text line and per character | One op gives the same blocks as the editor's Stagger command (unit test) |
| Camera paths | Through-points (Catmull-Rom through ≥ 3 poses), orbit and arc around a target, look-at, and roll for tilt. DoF and bloom presets in the motion skill | Mid-move framing contains the target at every sampled `t` (test over 60 samples); the eval's run 3 sweep no longer goes too close |
| Prototypes | A `link` on a node: on click or hover, go to a frame with a transition (dissolve, slide, push; spring timing). Playable in the editor's Present mode and in HTML export. Smart animate is **cut** | e2e: clicking through a 3-screen flow in Present and in the exported HTML |
| Audio | An `audio` kind with an asset, start, trim in and out, gain, and fades; several tracks mixed by the `klein-encode` sidecar into AAC (MP4) or Opus (WebM). Waveform in the timeline, and in the filmstrip on request | A click at t = 2.000 s lands within one frame in the exported file (cross-correlation test); ffprobe shows the audio stream with the right duration |
| Video clips | A `video` kind with trim, rate and mute. The preview seeks an HTML video; export decodes frame-exact with WebCodecs in the daemon's Chrome | Golden test: frame N of the clip appears at its scene frame at ≥ 40 dB PSNR |
| More formats | `klein_export format:` `gif` (palette per scene), `webm` (VP9 or AV1, alpha optional), `png-seq` (a folder) | ffprobe checks per format; transparency survives in WebM alpha |
| Render speed | Profile first: where do the 28 ms per 1080p frame go? Then pipeline the readback (no stall per frame), batch frames per Chrome round trip, cache device-screen textures that did not change, and use 2 to 4 headless pages on stride for 2D-heavy scenes | 1080p60 renders at ≥ 90 fps and 4K60 at ≥ 30 fps on the dev machine (today 36 and 12). If profiling shows the ceiling is lower, record the number and the reason in Deviations; do not rewrite the renderer |
| glTF devices | A device can load a glTF model with a named screen mesh; the procedural ones stay as the fallback | A licensed or CC0 test model shows a live screen |
| Lottie export (§12.3) | `klein_export format: lottie` for a 2D scene: transforms, opacity, rectangles, ellipses, paths, solid and gradient fills, strokes, text converted to shapes, cubic easing; springs are baked to keyframes at the scene's frame rate. Stages, blur, shadows, video and audio are not exported and each one is listed in `warnings` | 10 fixture scenes: frames rendered by `lottie-web` (test-only dependency) match Klein's frames at ≥ 35 dB PSNR at 12 sampled times; a scene with a stage returns a `warnings` entry per dropped feature and no silent drop (test enumerates the scene's features and the warnings) |
| Session replay film (§13.2) | Signature | See §13.2 |
| Motion to code (§13.3) | Signature | See §13.3 |

## 8. M15: Trust, reach and review

**Goal:** agents can be given different powers, reach Klein over HTTP, work variants in parallel, and get loops
without giving up review. Size **L** (about 20 days with Explorations, §13.1).

**Agent personas and permissions.**

- A workspace file `klein.agents.json` names personas: `reviewer` (read, render, comment), `designer` (no
  deleting pages or components), `exporter`, and `full`.
- Each persona has an approval policy per destructive class: `auto`, `ask` or `deny`.
- The client chooses a persona at launch (`klein mcp --as reviewer`, in its MCP config). The daemon enforces it per
  connection, and no argument an agent sends can change it (landscape §5.1).
- Klein tools cannot write the file: it is not a `.klein` document or an export.
- Out of scope, and documented: an agent with a shell can edit any file the user can.

Acceptance: a contract test for each persona's refusals; a `reviewer` connection lists only the review-mode tools.

**Approval without an editor.** A destructive transaction with no editor attached asks through MRTR
(`input_required`, the 2026-07-28 replacement for elicitation) where the client supports it. Elsewhere it follows
the persona's policy: today's behaviour is `auto`. Acceptance: a contract test with the SDK client answering yes and
no.

**MCP App preview.** A `ui://klein/preview` resource on `klein_render_image` and `klein_apply` shows:

- a scrubbable filmstrip,
- the before and after of the transaction,
- approve and revert buttons, which call `klein_revert` through the host.

Text and image fallbacks are always returned (the spec requires them). Acceptance: tested in the ext-apps test
host; a manual check in Claude Desktop is recorded with a screenshot.

**Streamable HTTP and remote mode.**

- `klein serve --http` listens on loopback with a bearer token issued by the daemon. No OAuth is advertised
  (mcp.md §2).
- `--listen <addr>` lets a remote agent reach the owner's machine through the owner's own tunnel. It requires
  TLS, a token, and the persona from the token.
- There is no hosted service (§12.2).

Acceptance: the contract suite passes over HTTP. Requests with no token, with a wrong `Origin`, or for a
non-loopback address without `--listen` are refused, each with a test.

**Comments.** A `comment` kind anchored to a node and stored in the file. It is written through `klein_apply`,
found through `klein_find_nodes`, and resolved by agents or people. This is the asynchronous channel that replaces
multiplayer in v1. Acceptance: an agent finds an open comment, fixes the node and resolves the comment (scripted).

**Leases.** An agent may claim a frame (`{op:"claim"}`); other agents' writes inside it get `locked` until it is
released or the connection drops. Acceptance: a two-client contract test.

**Sandboxed script op.** `{op:"script", src}` in `klein_apply` runs JavaScript that returns ops, which then go
through the same validation, lint and transaction as hand-written ops. Agents get loops and generation; the review
model is unchanged (landscape finding 3). Security model:

| Threat | Control |
|---|---|
| Escape to Node, the file system or the network | QuickJS compiled to WASM in a `worker_thread`; no host functions except a read-only snapshot of the target subtree and a `seed`-ed random; no `import`, `fetch`, timers or `Date.now` |
| Denial of service on the shared daemon | 64 MB memory, 2 s CPU (the worker is terminated, not asked), 2,000 ops out, 256 kB source; one script at a time per document |
| Smuggling effects past review | The output is ops only, applied atomically; the transaction stores the script source and the generated ops, so the lane, diff and revert see everything |
| Non-determinism | Same source, snapshot and seed give the same ops (property test) |
| Personas | `script` is a permission; `reviewer` never has it |

Acceptance: a fuzz and escape suite (prototype pollution, infinite loops, deep recursion, huge arrays, attempts to
reach `process`) all end in a clean refusal. A grid of 200 cards built by one script is one revertible transaction.
Default-on needs a written security review of that suite (§12.6).

**Explorations.** The signature feature of this phase; see §13.1.

## 9. M16: Customization and templates

**Goal:** a person can make the editor theirs, and an agent starts from something good. Size **M** (about 8 days).

**Theme accents within decision 9.** Decision 9 removed the light theme, the theme switch and a second set of
visual baselines. Accents keep all three removed:

- There is still one dark token set. A setting swaps the value of **one** token, the "you" accent
  (ultramarine by default), for one of four hues checked in advance for AA contrast on the dark surfaces.
- The canvas backdrop gets three neutral shades.
- Rose (agents) and gold (time) are not configurable, because each colour means exactly one thing (product.md §8).
- Visual baselines stay on the default; one test renders each accent and checks contrast, not pixels.

Decided yes (§12.5): accents live inside decision 9, not against it.

| Feature | Shape | Acceptance |
|---|---|---|
| Accents | Above | Contrast test for each accent |
| Shortcuts | A rebindable keymap in the user config directory, an editor panel to change it, and conflict detection; the defaults do not change | e2e: rebind, reload, use; a conflict is refused |
| Workspace layouts | Panels resize and collapse, persisted per user; three presets: Design, Motion, Review. Floating and docking windows are **cut** | e2e: the layout survives a reload |
| Brand kits | A `.klein` file of variables with modes, text styles, components, fonts and logos. `klein_create_document from: brand.klein` copies them in. Live-linked libraries across files are **later** | A new document from a kit renders with the kit's fonts and colours |
| Brand guard (§13.4) | Signature: a kit's rules become lint, next to M12's accessibility lint | See §13.4 |
| Templates | `klein_create_document template:` `mobile-app`, `landing`, `launch-video` (with music slot), `social-square`, `social-story`, `design-system` and `launch-kit` (the one-file story of §13.5), all built on M12 features with fictional content | Each template passes `klein_check` with no issues and has a golden still |

## 10. M17: Launch

**Goal:** a stranger can try it in a minute and an engineer can judge it in ten (roadmap M10's goal, unchanged).
Size **M** (about 12 days with `klein pack`, §13.5). Steps marked **public** need the owner's explicit OK before they are run, each time.

| Step | Public? | Acceptance |
|---|---|---|
| Trademark search for "Klein Studio" (classes 9 and 42) | no | Result written in decisions.md before any public step |
| Repository made public | **public** | Secrets scan clean; no owner name or email in the history beyond git metadata the owner accepts |
| npm `klein-studio` with provenance, plus prebuilt `klein-encode` per platform as optional packages | **public** | `npx klein-studio@1 open` works on clean Linux, macOS and Windows machines with Node and Chrome; without the sidecar it falls back to WebCodecs and `klein doctor` says so |
| `@klein/core` published as a library (the TS SDK) | **public** | Types and a README example compile in a fresh project |
| MCP Registry `server.json`; `.mcpb` bundle for Claude Desktop | **public** | Registry validation passes; the bundle installs in Claude Desktop |
| GitHub Action (render and `klein diff` on a pull request) | **public** (Marketplace) | A sample repository's PR shows a rendered diff |
| Docs site: the file format, every tool, every resource and the skills, generated from `docs/` | **public** | Served from the portfolio route below (no separate site app, decision 7); link check passes |
| Portfolio demo route: editor bundle with an in-tab session, WebCodecs export and fictional sample files | **public** (deploys to portfolio-main) | Loads to an editable sample in under 3 s on a laptop; works offline after first load |
| Launch video, made in Klein by an agent from brief 6, with sound | **public** when posted | The benchmark brief 6 transcript and the MP4 are committed |
| Every architecture §11 budget measured and reported | no | Table in this plan's Deviations, met or not |
| One-file story and `klein pack` (§13.5) | no (a pack is shared by the person, not by Klein) | See §13.5 |

## 11. Sequence and sizes

```
M10 fix first ─► M11 agent surface ─► M12 design system ─► M13 vector + interchange ─► M14 motion + media
                    │ (0.x preview, §12.8)                                                   │
                    └──────────────────────────────► M15 trust + reach ◄────────────────────┘
                                                        ─► M16 customization ─► M17 launch ─► M18 fluency
                                                        ─► M19 the benchmark ─► M20 live collaboration
```

| Phase | One line | Size | Days (± a third) |
|---|---|---|---|
| M10 | Fix the 7 bugs, the hard limits and the papercuts; 100 ms per call at 50k nodes | L | 15 |
| M11 | SDK 2026-07-28, budget consolidation, jobs that wait, resources, prompts, skill, rendered diffs, benchmark, three-OS CI, `doctor` | L | 15 |
| M12 | Variants, states, slots, modes, aliases, strings, layout primitives, responsive sets, accessibility lint | L | 20 |
| M13 | SVG in and out, icons, fonts, markup import, HTML export, `export code`, pen and booleans, masks | L | 20 |
| M14 | Animate real UI on devices, stagger op, camera paths, prototypes, audio, video clips, GIF/WebM/PNG, Lottie, 2.5× render speed, session replay film, motion to code | L | 36 |
| M15 | Personas and approvals, MRTR, MCP App, HTTP and remote, comments, leases, script op, Explorations | L | 20 |
| M16 | Accent, shortcuts, layouts, brand kits, brand guard, templates | M | 11 |
| M17 | Public launch: npm, registry, docs, demo, Action, launch video, `klein pack` | M | 12 |
| **Total to launch** | | | **about 149 days (30 weeks full-time)** |
| M18 | After launch: a faster first call, smaller answers, exports in fewer calls, sessions that outlive a daemon restart, the editor's keyboard, `mode` and `bind` | M | built |
| M19 | Pass the benchmark: what agents trip on in the M18 run, and what the scorer gets wrong | M | built |
| M20 | Two people live on one document (presence, cursors, playheads) on the replica protocol | M | built |

Why this order:

- **M10 first:** every later phase is measured by the benchmark, and the benchmark is noisy while 3D renders lie
  and calls take seconds.
- **M11 before features:** it sets the rules every later feature follows to stay inside the budget.
- **M12 before M13 and M14:** markup import, HTML export, templates and the animated device page all need
  variants and modes.
- **M15 after M14:** the script op and the MCP App are better once there is more to script and preview.
- **M16 just before launch:** templates are the showcase of everything before them.
- **M18 and M19 before live collaboration:** the launch benchmark failed on three briefs, and an agent is every
  user's first collaborator. Live collaboration (M20) reuses the replica protocol the editor and agents already
  share; it waits until the single-person product is public and measured (§12.1).

Each phase ends with the benchmark and a tagged release, so the product is usable at every step.

## 12. Decisions (2026-12-18)

The owner delegated every product decision to the lead. These answers are final and are recorded as
[../decisions.md](../decisions.md) rows 10 to 20.

1. **Real-time collaboration between people:** out of the v1 launch, planned after it as **M20** (M18 and M19
   went to the agent surface and the benchmark first), on the existing replica protocol: presence, cursors and two people live on one document. Comments (M15),
   per-transaction review and git cover v1. decisions.md row 6 is updated to match.
2. **Remote mode:** yes. Loopback Streamable HTTP, plus an opt-in remote `--listen` with TLS and a token (M15). No
   hosted service, no accounts.
3. **Lottie export: in v1 (M14),** for the subset Klein's motion model maps to cleanly: transforms, opacity,
   shapes, text as shapes, and easing and springs baked to keyframes. Unsupported features are reported as
   `warnings`, never dropped silently.
4. **Device models:** only models licensed for distributed web use, served from a separate host for the demo, an
   opt-in `klein devices install`. Klein stays free and MIT.
5. **Accent colour:** yes, as M16 describes, inside the dark-only theme (decision 9 stands).
6. **Script op:** yes in v1 (M15), default-on only after a security review of its test suite.
7. **Scope:** no planned cuts; the goal is a full product. The order below is kept **only as an emergency
   fallback**, used if a phase overruns by more than half its estimate:
   - M16 brand kits and layouts,
   - M15 leases and remote `--listen`,
   - M14 video clips (audio stays),
   - M13 pen tool (booleans stay).

   Never cut M10, M11's jobs and resolved reads, M12 variants and modes, audio, or the five signature features
   of §13.
8. **0.x npm preview after M11:** yes, in the plan. Each public step still gets an explicit go from the lead at
   the time.
9. **Benchmark spend:** one full benchmark at the end of each phase from M11 (about $45 each), not nightly.
10. **Name and visibility:** the trademark search runs before the 0.x preview; the repository goes public with the
    preview. Until then it is private (decisions.md row 2 is corrected).
11. **Originality:** the product must be hard to copy. The five signature features of §13 join the phases named
    there; they extend each phase's scope and replace nothing.

## 13. Originality

Competitors can copy a feature list. What they cannot copy quickly is what Klein's architecture makes cheap: every
change is a reviewable transaction, renders are deterministic, the file is the whole story, and the agent is the
user. Each signature feature below is built from those parts, so a copy needs the parts first. Each one has
acceptance a test, a script or a measured number can check.

### 13.1 Explorations: branches inside a `.klein` file (M15)

**What.** An agent, or several, forks a document into named branches and works variants in parallel. The person
compares them side by side with rendered diffs, merges one, or cherry-picks single transactions.

**Shape.**

- A branch is stored in the file as its fork revision plus its own transactions, one transaction per line, so git
  diffs stay line-local and a file with branches is still one file.
- Reads, applies and renders take `branch: <name>` (budget rule 2: an argument, not a tool); `{op:"branch"}`
  creates one, `{op:"merge", branch, pick?: [tx ids]}` merges all or some of it into the current branch.
- Merge works on cells (node, property). A cell changed on both sides since the fork is a **conflict**, reported
  in the answer and never overwritten silently; `prefer: "ours" | "theirs"` settles it explicitly.
- A merge is one transaction on the target, so it is reviewed and reverted like any other.
- `klein_render_image compare_to: branch:<name>` returns both renders and the heat map (M11's rendered diff); the
  editor shows up to four branches side by side, synced in pan, zoom and playhead.

**Why M15 and not its own slot.** It needs M10's persisted transaction journal (cherry-pick replays stored
transactions), M11's rendered diff (comparison) and M15's personas (one agent per branch is the parallel case that
leases handle within one branch). Merge works on cells, not on kinds, so M12 to M14's model changes need nothing
from it, and building it later costs nothing in rework. A separate phase would add a release and a benchmark pass
for no gain.

**Acceptance.**

- Property test: for random op sequences on a branch with no change on main, merging gives exactly the branch's
  document; with random changes on both sides, every cell changed on both is in `conflicts` and every other cell
  equals the side that changed it.
- Contract test: three SDK clients, one branch each, apply in parallel; each one's reads see only its branch; the
  file round-trips with all three, and `git diff` of one more transaction on a branch touches one line plus the
  revision line.
- Cherry-picking 2 of 5 transactions applies exactly those cells; reverting the merge restores the target
  (unit test).
- e2e: compare three branches side by side, merge one, revert the merge in one step.

### 13.2 Session replay film (M14)

**What.** Any agent session exports as a deterministic timelapse video of the canvas being built, captioned with
each transaction's actor and summary. It turns review history into the launch story ("watch an agent build this").

**Shape.** `klein_export format: replay` with `from_rev`, `to_rev`, a frame or node to watch and a seconds-per-step
setting. It rebuilds the document at each revision from M10's journal, renders through the existing export
pipeline (stills, `klein-encode`), and writes captions both burned in and as a WebVTT file next to the MP4. Long
sessions group transactions so the film stays under the export limit.

**Acceptance.**

- Determinism: two exports of the same journal give identical frame hashes (test over the decoded frames).
- The VTT has one cue per transaction or group, in order, with the transaction's summary text; cue times match
  frame times within one frame (test).
- ffprobe duration equals steps × seconds-per-step within one frame.
- The eval's run 1 journal (rebuilt by script) exports in under 60 s on the dev machine (measured when free).

### 13.3 Motion to code (M14)

**What.** Code export carries the animation, not just the layout: CSS `@keyframes` and the Web Animations API, and
a Framer Motion target for React.

**Shape.** `klein_export format: react | html` gains `motion: none | css | waapi | framer-motion`. Blocks become
keyframes per property; cubic easings map to `cubic-bezier()`; springs are emitted as CSS `linear()` easing sampled
from Klein's own spring (and as Framer Motion `spring` with the same stiffness and damping). What cannot map (3D
stage, camera) is listed in `warnings`.

**Acceptance.** A frame-accuracy check in Chrome: the exported page's animations are paused and seeked with
`document.getAnimations()` (or Framer Motion's controls) to 30 sampled times; every animated element's box is
within 1 px and its opacity within 0.01 of Klein's `evaluate` at the same time, for 5 fixture scenes (fade, move,
spring, stagger, colour) and for each target. The Framer Motion output type-checks and builds in a fresh Vite
project.

### 13.4 Brand guard (M16, with M12's accessibility lint)

**What.** A brand kit becomes enforceable: allowed colours, the type scale, the spacing grid and minimum contrast
are lint rules, checked on every agent transaction and shown in review.

**Shape.** A kit holds `rules` (palette with a ΔE tolerance, allowed sizes and weights, grid step, contrast
level). Lint codes `brand-colour`, `brand-type`, `brand-grid` and `brand-contrast` run on the subtrees each apply
touched (M10's scoped lint) and on everything in `klein_check`. The agent lane marks a transaction that adds brand
issues; a persona's policy (M15) may set brand issues to `deny`, so the apply is refused with the issues listed.

**Acceptance.**

- A fixture with known violations reports exactly them (unit test).
- An apply that adds an off-palette colour gets `brand-colour` in its answer, and with `deny` the document is
  unchanged (contract test).
- On the eval's run 1 file, with a kit made from its own variables, the reported issues match a hand-checked list
  committed with the test.
- Cost: brand lint adds at most 10 ms to a one-`set` apply on the 50,000-node board (measured on a free machine).

### 13.5 One-file story and `klein pack` (M17, template in M16)

**What.** One `.klein` holds the design system, the screens, the 3D stage, the launch video and a manifest of
exported code. `klein pack` turns it into a shareable folder that needs no server.

**Shape.**

- A `code` manifest in the document lists which frames export, with which target and options; `klein_export`
  writes it, and `klein pack` reads it.
- `klein pack file.klein -o dir` writes a static `index.html` viewer (the editor bundle in read-only Present mode
  with the document embedded), an MP4 per scene, the exported code per manifest entry, and `pack.json` with hashes.
- The `launch-kit` template (M16) is an example of the whole story.

**Acceptance.**

- The `launch-kit` template packs; the pack opens from `file://` in Chrome with no network request outside the
  folder (Playwright counts requests) and plays the scene.
- Each MP4 in the pack matches the normal export's golden frames; each code folder equals `klein_export`'s output.
- Two packs of the same file give the same `pack.json` hashes for every file except the MP4 containers' metadata.
- Pack size and time for the template are recorded in Deviations.

## 14. Risks

| Risk | Why it matters | Mitigation |
|---|---|---|
| Scope, again (risks R1) | About 149 days to launch is more than the whole M0 to M10 estimate (about 90); the landscape's "must" list is another M4 to M9 | No planned cuts (§12.7), with an emergency order; each phase shippable; the benchmark decides what matters |
| Incremental evaluate is harder than it looks | Layout is not local: a text change can move every sibling and ancestor | Invalidate the touched subtree and its ancestors' layout only; property test: incremental equals full evaluate after any random sequence of transactions |
| MCP spec churn | Clients straddle 2025-11-25 and 2026-07-28 for a year; Tasks and Skills are beta | Contract tests on both versions; every extension has a plain fallback |
| Benchmark noise | Model runs vary; a 2-of-3 pass can flip | 3 runs per brief, compare to the previous phase, and keep deterministic scripted tasks as the real gate |
| Text: Skia versus the browser | Markup import, HTML export and responsive sets widen the surface where line breaks differ | The box test on text-heavy fixtures in every codegen change; lint when a box would wrap differently |
| Script op sandbox | A bug here is code execution in the user's daemon | QuickJS in WASM in a worker, no host functions, hard limits, a fuzz suite, a security review before default-on |
| Video clips and audio sync | Frame-exact decode and mixing are where preview and export drift | Golden-frame and cross-correlation tests; clips are the first cut |
| Cross-platform sidecar | FFmpeg libraries on Windows and macOS are painful to link; no NVENC on macOS | Prebuilt optional packages; WebCodecs fallback; `klein doctor` |
| Competition moves | Figma Motion, Raylight 3.0's free canvas and OpenPencil's pace | Lean on what they cannot copy quickly: headless and local, per-transaction review, deterministic renders (landscape §6) |
| Signature features spread thin | Five extra features add about 29 days and touch three phases | Each reuses an existing part (journal, rendered diff, export pipeline, lint, editor bundle); each has its own acceptance and lands in one phase |
| Legal | `.fig`, device trade dress, icon and font licences, codec patents | Landscape §7.1 as written: no `.fig`, generic devices, ISC/MIT icons with notices, licences recorded per asset |
| Privacy | Demo files, docs and the launch video could leak real names | Fictional content only; before each public step the owner runs a local check for their own details, kept outside the repository |

## Deviations

Filled in as each phase is built, house style: what changed from this plan, and why, with measured numbers.
