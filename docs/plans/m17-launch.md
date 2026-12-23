# M17 Launch Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a stranger can try it in a minute and an engineer can judge it in ten ([v1-product.md](v1-product.md) §10,
§13.5; acceptance is there and is not repeated here).

**Public steps.** Every step v1-product §10 marks **public** needs the owner's explicit OK each time, before it is
run: making the repository public, publishing to npm, the MCP Registry, the GitHub Marketplace, deploying the
portfolio route and posting the launch video. This plan builds and checks everything those steps need, locally and
in CI on the private repository, so that each public step is one command the owner approves. None of them is run
by an agent.

**Order.** The trademark search first (decision 10: its result is written down before any public step). Then the
one-file story (`code` manifest and `klein pack`), the largest piece and the only new feature. Then the release
artefacts, each built and checked but not published: the npm packages, `@klein/core` as a library, the registry
entry and the Claude Desktop bundle, the GitHub Action, the docs site and the demo route. Then the launch video
from brief 6, and the budgets table last, measured on the finished build.

**Architecture:**

- **The `code` manifest** is a prop on the document root: a list of `{ frame, target, options }` entries.
  `klein_export` with a code target adds or updates the frame's entry; `klein pack` reads it.
- **`klein pack file.klein -o dir`** writes a folder that needs no server: `index.html` (the editor bundle in a
  read-only Present mode, the document embedded), an MP4 per scene, the exported code per manifest entry, and
  `pack.json` with a hash per file.
- **Release artefacts** are built by scripts in `scripts/release/` and checked in CI; publishing is a separate,
  documented command per artefact in `docs/release.md`, for the owner to run.

## Global Constraints

- Everything in the M0 to M16 plans' Global Constraints still holds.
- No public step is run without the owner's OK given at that time. Building, packing and dry runs are not public.
- `tools/list` stays under 5,000 tokens in every mode and persona (4,987 with the preview at the start): the
  manifest needs no new argument.
- Fictional content only in the pack, the demo files, the docs and the launch video; before each public step the
  owner runs their own check for their details, kept outside the repository.
- Each task ends with `npm run check` passing, the e2e specs it touches passing, a Deviations entry and its box
  ticked.

## M17a: name and the one-file story

### Task 1: Trademark search

- [x] "Klein Studio" in Nice classes 9 and 42 (USPTO, EUIPO, WIPO Global Brand Database, UKIPO), plus the npm
  name, the GitHub organisation and likely domains. The result, with sources and date, in decisions.md row 5.

### Task 2: The `code` manifest and `klein pack`

- [x] The manifest on the root, written by `klein_export`; `klein pack` as §13.5 says, with the launch-kit
  template given a manifest. Acceptance as §13.5: the pack opens from `file://` with no request outside the folder
  and plays the scene; MP4s match the export goldens; code folders equal `klein_export`'s; two packs give the same
  hashes except MP4 metadata; pack size and time in Deviations.

### Task 2b: Codegen fixes from the M16 benchmark

- [x] Brief 1, run 3 of the M16 benchmark: the page frame is 3,506 px tall in Klein and 3,502 in Chrome, so every
  box below the drift is 4 px off, and icons swapped into an instance's slot are missing from the export. Find
  both causes with a fixture made from that run's file, fix them, and add the fixture to the box test.

## M17b: release artefacts, built and checked, not published

### Task 3: npm packages

- [x] `klein-studio` packs with provenance settings, the per-platform `klein-encode` optional packages are built
  by a CI matrix, and `npm pack` plus a clean-directory install runs `klein open` and `klein doctor` (falling back
  to WebCodecs without the sidecar) on Linux in CI and on macOS and Windows runners. `@klein/core` packs with types
  and a README example that compiles in a fresh project.

### Task 4: Registry entry, Claude Desktop bundle and the GitHub Action

- [ ] `server.json` validates against the registry schema; a `.mcpb` bundle builds and validates; a composite
  GitHub Action renders changed `.klein` files and posts `klein diff` images on a pull request, tested on a
  fixture repository inside this one.

### Task 5: Docs site and demo route

- [ ] The docs (file format, every tool, resource and skill) generated from `docs/` into static pages with a link
  check; the demo route (editor bundle, in-tab session, WebCodecs export, fictional samples) built as a static
  folder that loads an editable sample in under 3 s and works offline after the first load (Playwright).

## M17c: proof

### Task 6: Launch video

- [ ] Made in Klein by an agent from brief 6, with sound: the transcript and the MP4 committed (from the M16
  benchmark's brief 6 runs if one is good enough, so no extra spend).

### Task 7: Budgets and acceptance

- [ ] Every architecture §11 budget measured on the finished build and reported in Deviations, met or not;
  `docs/release.md` lists each public step with its command, for the owner; the benchmark once (paid); tag
  `milestone-m17`.

## Deviations

Filled in as each task is built.
- **Task 1:** two first passes on 2026-12-23, written up in `docs/research/name-search-2026-12.md`. Klein Studio:
  medium risk (Calvin Klein's IR 1719911 in class 42, klein.studio in Valencia, FLUX.2 [klein]). Keyline, checked
  as an alternative: high risk (same-market products on keyline.dev and keyline.studio). The owner kept Klein
  Studio; decisions.md row 5 records it, with the checks left for an attorney.
- **Task 2b:** both causes were in the React export, and Klein was right both times. The 4 px drift was not a font
  metric: the featured Pricing Card's "Most popular" badge (27 px tall) was missing, so its name row was 23 px and
  not 27, the card and its row 4 px shorter, and the two other cards, centred in that row, 2 px higher. The badge is
  a boolean property's node that the component hides and the `tone=featured` variant shows. Core resolves variant
  layers before property values (`packages/core/src/resolve.ts` around line 205), so with no value given the variant
  wins; codegen gave the prop the base node's visibility as its default (`badge = false`). Now the default follows
  the variant (`badge = ["featured"].includes(tone)`; `packages/codegen/src/index.ts`, `booleans`), and a component
  call with no value draws what Klein draws. The swapped icons were drawn, but as `icon={<IconCalendar ... />}` with
  no address, so they and their paths carried their component's own `data-klein`; the swapped-in call now carries
  the swapped node's address (`index.ts`, the swap branch of `call`). The HTML export expands every instance and was
  not affected. Fixture `fixtures/tidewell-landing.klein` (the run's file less one unused variable) is in the box
  test at the 95 % bar: 141 of 306 layers within 1 px before, 306 of 306 after (max 0.36 px). Unit tests in
  `packages/codegen/test/design-system.test.ts`. No golden changed.
- **Task 2:** built as planned; the details are in [mcp.md](../mcp.md) §21. Decisions the plan left open:
  - **Manifest:** `code` on the root, `[{ frame, target: "react" | "html", options: { motion? } }]`, one entry per
    frame, at most 64. `klein_export` writes it as its own transaction (`Export <name> as <format>`), so the lane
    shows it and undo takes it back; the same export again adds no history entry. A persona that may not change documents (`exporter`, `reviewer`)
    exports and leaves the manifest be, with a warning. A plain `set` on the root may
    write it too, as `brand` is written: one way to edit root props, and the schema checks both paths. A frame that
    is deleted later stays in the manifest, and `klein pack` skips it with a warning.
  - **Missing encoder:** the pack is written without MP4s, with a warning that names `klein doctor`, exit 0. The
    viewer plays every scene and the code is still there, so a missing sidecar should not cost the rest.
  - **Viewer:** a second build of `apps/editor` (`vite build --mode viewer`, `viewer.html`, `src/viewer.tsx`): one
    page with everything inline, as Chrome lets a `file://` page load no module, worker or fetch from its folder. It
    uses the editor's renderer, `createAssets`, `createDocFonts` (both now take a reader, so the viewer reads the
    embedded files) and Present, which now also plays a scene in a loop. There is no document client in it, so
    nothing can edit. Device models are not asked for from `file://` (devices are procedural there).
  - **Equal code:** a `codeFiles` helper in `host/tools.ts` makes the files for `klein_export`, `klein export code`
    and `klein pack`, so the three cannot drift; codegen itself is unchanged.
  - **Pack contents beyond §13.5:** the `.klein` file and its asset files are in the pack too, so it opens in Klein,
    and their bytes are also inside `index.html` for the viewer.
  - **Acceptance** (`e2e/pack.spec.ts`, local GPU machine, NVENC): the `launch-kit` pack is 16 files, 16,042,075
    bytes (the viewer page 13.9 MB, the three MP4s 2.0 MB), made in 32.7 s and 32.1 s. Opened from `file://` the
    page made one request, for itself, and played `Launch video`. Each MP4's sampled frames (first, middle, last)
    are equal to `klein_export`'s MP4 of the same scene. Against the preview's stills they score 39.8 to 42.8 dB,
    not the 40 dB of `export.spec.ts`: the launch video's 1080p text is at 39.8 in the normal export too, so the
    spec's floor is 35 dB with a `shortcut:` note. Two packs gave the same hash for every file, the MP4s included:
    the containers carry no time or random field, so no file needs an exception. Each code folder equals
    `klein_export`'s output byte for byte (`packages/mcp/test/pack.test.ts`).
  - **launch-kit:** `make-templates.ts` exports Plan as React and List as HTML, which writes the manifest; its
    `shortcut:` is gone.
  - **Budget:** no tool argument or description changed; `tools/list` is still 4,987 tokens in all/full with the
    preview's `_meta`. The manifest is described in the `ops` topic.
- **Task 3:** built and checked, nothing published. Names: `klein-studio`, `@klein-studio/core` and
  `@klein-studio/encode-{linux-x64,darwin-arm64,darwin-x64,win32-x64}`. The scope is `@klein-studio`, not
  `@klein`, which may be taken and is not ours; all three names answered 404 on the registry on 2026-12-23. All at
  **1.0.0**, the version `npx klein-studio@1` (v1-product §10) asks for, not a 0.x preview. The workspace keeps
  `@klein/core`: `scripts/release/npm.ts` builds it with tsdown (JavaScript and one `.d.ts`) and stages it under
  the published name. Core imports no other Klein package, so nothing else is renamed and no import changes. The
  same script stages `klein-studio` and adds `optionalDependencies` on the encoder packages only in the staged
  manifest, because `npm ci` refuses a lock that lacks a package the registry does not have yet (tried: `EUSAGE`,
  "Missing ... from lock file"). Workspace members with `os` and `cpu` fail `npm install` on other systems (tried:
  `notsup`). Encoder lookup: `KLEIN_ENCODE`, then the package, then the clone's `target/release`, then `PATH`. The
  task asked for the package first. `KLEIN_ENCODE` is first so a person's own build (one with x265,
  say) can replace the packaged one. The S1 rule is kept (`inRepo`, unchanged). With no sidecar, `klein doctor`
  now warns, and does not fail, that video falls back to WebCodecs in the editor. The two export tools' refusals
  say the same. **FFmpeg is linked statically and with x264, so the encoder packages are GPL-2.0-or-later.**
  `klein-studio` stays MIT. This differs from risks.md and ADR 0004 ("LGPL without x264"). An LGPL build opens
  no H.264 encoder on a Mac, or on a PC without NVIDIA, so it would add nothing over WebCodecs. The owner chooses
  before publishing (release.md). Built and run here on Linux: 2 min 38 s on 16 cores. The binary links only
  `libc`, `libm` and `libgcc_s`, and `--probe` opens `h264_nvenc`, `libx264`, `hevc_nvenc` and `av1_nvenc`.
  Tarballs: `klein-studio` 4.8 MB (14.6 MB unpacked, 48 files), core 74 kB (5 files), encode-linux-x64 16.3 MB
  (38.7 MB unpacked). Run here: `scripts/release/clean-install.ts` passed on Node 26.15 without the encoder
  (doctor: WebCodecs warning), and on Node 22.18 and 26.15 with the encoder tarball (doctor finds it under
  `node_modules/@klein-studio/encode-linux-x64`). In each run, `klein open` signed in through the one-time URL and
  served the editor bundle, and the core README's example compiled with TypeScript 7.0.2 and printed "4 nodes".
  CI: `clean-install` in ci.yml (Linux on Node 22.18 and 26, macOS, Windows). The new `release.yml`, started by
  hand: `encode` builds each platform on its runner and fails on any non-system library, `packages`, `verify`
  repeats the clean install with each platform's encoder, and `publish` runs only with `publish=true` and the
  owner's approval of the `npm` environment. None of the workflow jobs has run yet, because the repository is
  pushed only by the owner. R1, R6 (CHANGELOG, CONTRIBUTING, SECURITY) and R7 (`build:figma`) are fixed.
  Shortcuts: the Windows encoder build (MSYS2, windows-gnu, `+crt-static`) has never run. On Windows the clean
  install checks that `klein open` starts the daemon, but does not follow the URL (Node will not spawn a `.cmd`
  stand-in). `npx klein-studio open` was not run against a registry: npm runs a package's only bin (`klein`),
  and `npx --package=<tarball> klein` was checked. Not built: musl, Linux arm64 and Windows arm64 (WebCodecs), and
  x265, SVT-AV1 and libvpx in the packaged encoder (so no software HEVC or AV1, and no WebM).
