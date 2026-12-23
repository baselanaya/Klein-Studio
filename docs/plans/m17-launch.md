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

- [x] `server.json` validates against the registry schema; a `.mcpb` bundle builds and validates; a composite
  GitHub Action renders changed `.klein` files and posts `klein diff` images on a pull request, tested on a
  fixture repository inside this one.

### Task 5: Docs site and demo route

- [x] The docs (file format, every tool, resource and skill) generated from `docs/` into static pages with a link
  check; the demo route (editor bundle, in-tab session, WebCodecs export, fictional samples) built as a static
  folder that loads an editable sample in under 3 s and works offline after the first load (Playwright).

## M17c: proof

### Task 6: Launch video

- [x] Made in Klein by an agent from brief 6, with sound: the transcript and the MP4 committed (from the M16
  benchmark's brief 6 runs if one is good enough, so no extra spend).

### Task 7: Budgets and acceptance

- [x] Every architecture §11 budget measured on the finished build and reported in Deviations, met or not;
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
- **Task 4:** built and checked, nothing published; the owner's steps are in docs/release.md. Sources were read
  on 2026-12-23.
  - **Registry:** `server.json` at the root, schema 2025-12-11 (`https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json`,
    the newest dated one in the registry's `docs/reference/server-json/CHANGELOG.md`; the draft is unreleased),
    vendored in `scripts/release/schemas/`. One npm package, `klein-studio` 1.0.0, `runtimeHint: npx`, stdio,
    arguments `mcp` and an optional `--root`. `mcpName` added to `packages/mcp/package.json`: the registry's
    ownership check for npm (`docs/modelcontextprotocol-io/package-types.mdx`). Zod's `fromJSONSchema` cannot read
    the schema (it has `not`), so the test uses `@cfworker/json-schema` 4.1.1 (January 2025, no dependencies, MIT),
    an exact devDependency. `scripts/release/registry.test.ts` validates the file, checks the check rejects a
    101-character description and a name with no slash, and fails if `server.json`, the package's `version` and
    `mcpName`, and the Action's default version disagree (tried: each drift fails). `mcp-publisher validate`
    (v1.8.1, checksum checked) passed too. It sends the file to the registry's validation endpoint, with no login,
    and publishes nothing.
  - **Bundle:** `scripts/release/mcpb.ts`, manifest_version 0.3 (`MANIFEST.md` at mcpb v2.1.2), validated and
    packed by `@anthropic-ai/mcpb@2.1.2` (2025-12-04, the newest) run with npx from an empty folder; also a
    `release.yml` artifact. A `node` server: the package's files and its runtime dependencies, copied from the
    workspace's `node_modules`. The 16 tools, each with the first sentence of its description, are read from
    `TOOLS`, and the version from the package, so neither can drift. `user_config`: *Design folder* (required, as
    `--root`) and *Video encoder* (optional, as `KLEIN_ENCODE`). The icon is the editor's favicon, drawn at
    512 px by CanvasKit. **24.9 MB packed, 69.9 MB unpacked, 1,219 files** (mcpb's default ignores dropped 675
    `.d.ts` and source maps). No encoder is in it, and the script fails if one gets in. Unzipped and started as
    Claude Desktop would (`node server/dist/cli.mjs mcp --root <folder>`, `KLEIN_ENCODE` empty), it answered
    `initialize`, listed 16 tools and created a document. Not tried: Claude Desktop itself (none here), so the
    install, the folder picker, and how it fills an empty optional `${user_config.klein_encode}`, are the owner's
    check (release.md).
  - **Action:** `action.yml` at the root, not in a folder. The Marketplace lists only a root `action.yml` (its
    docs, read 2026-12-23; the old "no workflow files" rule is gone), so one tag releases the package and the
    Action. A composite of three steps: `actions/setup-node` (pinned by SHA, Node 22.18); `npm install` of
    `klein-studio@<version>` into the runner's temp folder, with no optional dependencies and no scripts; and
    `action/klein-diff.ts`, then `actions/upload-artifact` (pinned) for the images. The script reads the event
    file and git itself, so no `${{ github.event... }}` reaches a shell. File names reach programs only as
    arguments, are HTML-encoded in the comment (markdown is parsed inside HTML too, so every punctuation mark is
    encoded) and escaped in workflow commands. The diff is the base commit against the checked-out merge commit;
    a shallow checkout has the base fetched. A changed file gets `klein diff`'s image, which already shows before,
    after and the changed areas side by side, so before and after are not rendered again. An added file gets
    `klein render` of its after, a deleted one of its before, with the base's `.assets` folder taken from git.
    - **Image hosting:** an orphan commit of the PNGs, force-pushed to `klein-diff/pr-<n>` with the checkout's
      credentials and linked as `blob/<commit>/<file>?raw=true`, which shows in private repositories too. No third
      party is involved, and the comment shows the images inline. The costs: `contents: write`, and a branch per
      pull request left to delete. An artifact alone needs only `contents: read`, but the comment can only link a
      zip. A job summary cannot hold images without a URL. So the images go both ways (the artifact always), and
      a refused push falls back to the link.
    - **Permissions:** `contents: write` and `pull-requests: write`, documented in the README.
    - **Forks:** a fork's pull request gets a read-only token, so the Action pushes nothing and calls no write
      API. The summary lists the changes and the artifact holds the pictures. `pull_request_target` is advised
      against.
    - **One comment:** found by a marker on a bot's comment, then patched; no comment is posted when no
      `.klein` file changed. At most 20 files get pictures. A file that will not render is reported and fails
      the step after the others are shown.
    - **Test:** `action/klein-diff.test.ts` with `fixtures/action-repo/` (`before/` and `after/design/plans.klein`:
      the price and the button colour). It covers a modified, a deleted and an added file, an added file named
      `new one; $(touch pwned) *b* [x](y) <i>.klein`, and a broken file. The step runs as a subprocess in a
      shallow clone, with a bare origin and a local fake API. Checked: exit 1 with the broken file's `::error::`,
      the three PNGs, the branch's tree, one POST then one PATCH, the body equal to the summary, the inline
      `<img>` URLs, the odd name inert (no file `pwned`), and for a fork no write and no push. Skipped on Windows
      (the Action is documented for Linux runners). 3.6 s.
  - Not done: anything public. No `mcpb` package entry in `server.json`: it needs the release asset's URL and
    hash, so it is left for after the release. Not tried against real GitHub: the push with the checkout's
    credentials, the image URLs, `upload-artifact` inside a composite, and the Marketplace metadata check.
- **Task 3, the encoder licence:** the owner chose LGPL on 2026-12-23 (decisions.md row 21), so the encoder
  packages are now `LGPL-2.1-or-later` with no x264, as risks.md and ADR 0004 planned. `ffmpeg-sys-next` 9.1.1 has
  a VideoToolbox switch but none for Media Foundation, and it passes `--disable-autodetect`, so it cannot build the
  Windows encoder. `build-encode.sh` now builds FFmpeg itself from the pinned commit, fetched by commit and checked
  as before, with a configure line it names in full, and the `static` feature links it through pkg-config. The
  redirected clone of `release/9.1` (the mirror) is gone with the cargo-run build it served; the pin and its
  check stay. The script fails if FFmpeg's headers show a GPL, version 3 or nonfree build, x264 or x265, or lack
  the platform's H.264 and HEVC encoders. `encoders()` tries NVENC, then VideoToolbox or Media Foundation, then
  `libx264` (local builds only). The system encoders get a bit rate for the quality setting (0.1 bit a pixel at
  18, doubling every 6 lower), because VideoToolbox's constant quality works only on Apple silicon, and
  VideoToolbox may use Apple's software encoder. A codec with no encoder that opens exits 5; the CLI, the tools and
  `klein doctor` (a warning now, not a failure) say to export in the editor with WebCodecs. Built and run here on
  Linux: `--probe` gives `h264_nvenc`, `hevc_nvenc`, `av1_nvenc`; 60 frames through NVENC made an H.264 High MP4
  that ffprobe reads as 60 frames at BT.709; with `CUDA_VISIBLE_DEVICES=` nothing opens and the encode exits 5. The
  binary still links only `libc`, `libm` and `libgcc_s`. Tarball: 14.0 MB (33.7 MB unpacked, 6 files), and the
  clean install passed with it. `release.yml` now also runs on pull requests that touch the encoder or its
  scripts, never publishing; it prints `--probe` and the configure line on each platform and fails on GPL or x264,
  and encodes a test clip with VideoToolbox on macOS (must pass) and Media Foundation on Windows (a warning if the
  runner has no H.264 Media Foundation encoder). Not run here: the macOS and Windows builds, which only CI can do.
  Shortcut: no VAAPI on Linux; FFmpeg's VAAPI encoders take frames uploaded to GPU surfaces, which the frame loop
  does not do, so Linux without NVIDIA exports MP4 through WebCodecs.
- **Task 5:** built and checked, nothing deployed. `npm run build:site` writes `target/site/`: `index.html`, `docs/`
  and `demo/`.
  - **Docs site:** `scripts/docs-site.ts` (`npm run docs:site`), with no new dependency: a small Markdown converter
    covers what the docs use (headings with GitHub's anchors, tables, nested lists, fenced code, links, images). It
    makes 14 pages. 9 guides: README (as Overview), mcp, architecture, settings, devices, security, the script op,
    the glossary and the changelog. 4 reference pages: file format, tools, resources and prompts, skills. Then an
    index, `schema/tools.json` and `schema/document.json`, the editor's `tokens.css` and fonts, and the 3 images
    the guides show. The reference is not written by hand. The script makes a `klein mcp` server in the process
    (`createServer` with the skills, over an in-memory transport) and asks it as a client would: `tools/list` (16),
    `resources/list` (14), the 3 templates, `prompts/list` (4), and each resource read. The tools' answers come
    from `klein://schema/tools.json` and the kinds from `klein://schema/document.json`. The file format page is
    the README's section plus every kind with its properties and defaults.
  - **Project notes are left out**, not put in a section of their own: plans, audits, research, decisions, ADRs,
    risks, product, roadmap, the design reviews, the evaluation and the milestone recordings. They are a record, not
    a guide, and they would double the site. The docs index says so and links `docs/README.md` on GitHub. Links in
    the guides to those files and to source code go to GitHub, and images are copied in. `design-system.md` is also
    left out: it is about the editor's own chrome.
  - **Link check:** `checkLinks` in the same script, run by every `docs:site`, which exits 1 on a broken link. A
    relative link must reach a file under `target/site` and its `#anchor` an id there. An external one must be a
    well-formed http, https or mailto URL, and no network is used. `scripts/docs-site.test.ts` (in `npm run check`,
    so on all three systems) checks the Markdown, that each kind of broken link is reported, and that a whole build
    lists every tool, topic and skill with no broken link. The e2e spec also follows every link in Chrome.
  - **Demo seam:** `DocClient`. `localDoc` in `doc-client.ts` was already written for this: core's `Session` in
    the tab, with the same preview overlay as `remoteDoc`. So edits, undo and redo are core's, and nothing replaces
    the WebSocket but that. `src/demo.tsx` (`vite build --mode demo`, `demo.html`, `base: "./"`) opens a template
    with it, wrapped in `recording` as `main.tsx` does. It uses the editor's App unchanged except for one optional
    prop, `inTab`. With it the status reads "Kept in this tab only, not saved", the note takes the empty agent
    lane's place, the approvals item is disabled and settings are not saved. The note names `npx klein-studio open`
    and links the samples. Branches hide themselves (none), and export offers only "This browser", because
    `localDoc` has no `tool`. `createAssets` takes a `put`, the daemon's POST by default; the demo refuses images
    with a sentence (`shortcut:`). `stage.ts` asks for no device manifest in this mode. Samples: the seven
    templates (fictional, no asset files), each a lazy chunk, opened with `?sample=<name>`.
  - **Offline:** a service worker. The viewer's single-page approach does not meet the goal: Chrome does not
    serve a reload from its HTTP cache with no network, and the page would carry about 10 MB as base64. The demo
    build writes `sw.js`, which lists every file of the build and keeps them in a cache named by their hash. It
    answers from that cache first, ignoring `?sample=`. It deletes only older `klein-demo-` caches, as a Pages
    origin is shared. Its `shortcut:` is that a tab open across a deploy loses the old files it had not loaded yet.
  - **Measured** (`e2e/site.spec.ts`, the local GPU machine, a plain static server on 127.0.0.1, a fresh profile):
    the landing sample was editable 732, 1,049 and 874 ms after `goto` in three runs. A rename, its undo and its
    redo worked, and every request was to the page's origin or a data: URL. Export: launch-kit's Hero shot (30
    frames) at 800 x 600 through WebCodecs. Chrome here has an H.264 encoder, so the file is `avc`, 22,600 bytes,
    and starts with `ftyp`. After one visit, with `context.setOffline(true)`, a reload is served by the worker, a
    rename works, and a sample never opened online opens too. The load, export and offline tests are skipped on
    CI (software WebGL), as the other GPU specs are. The link test runs there.
  - **Sizes:** demo 11.0 MB in 29 files: `canvaskit.wasm` 7.3 MB (2.9 MB gzipped), 3.0 MB of JavaScript with
    the samples (18 to 118 kB each), the fonts and the CSS. Docs 1.3 MB in 23 files. `build:site` takes 1.3 s. It is not in `npm run build`,
    which builds the published package on three systems. It is in `npm run e2e`, and it is a CI step before
    Playwright on Linux.
  - **Deploy:** `.github/workflows/pages.yml`, `workflow_dispatch` only, with actions pinned by commit:
    configure-pages v6.0.0, upload-pages-artifact v5.0.0 and deploy-pages v5.0.1 (the newest, 5.0.1 of
    upload-pages-artifact, is a week old). It has never run. The owner's steps are in `release.md`.
  - **Not done:** images in the demo, search on the docs site, and anything that needs the daemon (the agent
    lane, approvals, branches, export on this computer, settings saved to a file). A docs page per tool, and
    descriptions for tool arguments: the server's schemas have none, so the About column is empty.
  - **e2e** (`--workers=3`, untimed set): 181 passed. 2 failed under load and passed alone: the stage still
    comparison in `stage.spec.ts` and the review screenshot in `visual.spec.ts`. An earlier run broke partway
    when the shared `node_modules` was reinstalled underneath it.
- **Task 6:** from the M16 benchmark, so no extra spend: brief 6, run 2 ($1.14, 36 tool calls), the agent's
  `landing.klein` unchanged. Its export had a faint line across the laptop's screen, which the agent reported and
  M14's brief 6 notes had named ("the default floor (-10) cuts through the laptop"). Cause: the floor, a
  shadow-catching plane at `stage.floor`, was placed there whatever the devices were
  (`packages/render/src/stage/painter.ts`, `floor.position.y = stage.floor`). A laptop's origin is the middle of
  its screen and its base lies about 14 cm below, so the plane passed through the lid 2.5 cm above the screen's
  bottom edge, and the lid's contact shadow on it drew the line. It was not the screen's texture, which has no
  tiles: widening the gaps between the screen, the glass and the lid moved the line with the screen, a flat page
  with the shadow off had no line, and one with it on did. Now the floor is at the lower of `stage.floor` and the
  lowest placed device's bounds (three.js `Box3.setFromObject`), so it lies under the laptop. Test first,
  `e2e/stage.spec.ts`: a 1440 × 4000 flat page on a laptop, front on, the default floor and shadow; no row of the
  screen may differ from its neighbours by 1.5 or more (25.0 before the fix). The phone golden is unchanged: a
  phone reaches 7.5 cm below its middle, above -10. Re-exported through `klein_export` with the fix: the MP4
  (1920 × 1080, 30 fps, 450 frames, H.264 by NVENC and AAC 48 kHz stereo, 15.0 s, 10.8 MB, 29.7 s to export) and
  the four stills at the agent's times. Along the old line the dip in brightness went from -21.5 to 0.2 in the
  hero still and from -21.7 to 0.2 in the MP4's frame at 2.6 s. The floor's shadow moved under the laptop, so
  about 39,000 pixels differ from the agent's export there. Files: `docs/demo/launch/` (`tidewell-launch.mp4`,
  `still-01-hero.png` to `still-04-title.png`, `transcript.md` as the run wrote it, `README.md`).
- **Task 7, the budgets** (measured on 2026-12-23 at `2f57cb8` plus this entry's measuring changes, on the
  development laptop (a discrete GPU), Chrome, a 60 Hz display; nothing else measuring; load under 3 before each step).
  Each row is the median of 5 runs and their range, unless it says otherwise. Chrome draws a frame in step with
  the display, so a frame time cannot go below 16.7 ms and no spec can show more than 60 fps. Where a budget is
  60 fps, the paint time shows the headroom.

  | Budget | Target | Measured | Met | How |
  |---|---|---|---|---|
  | Pan/zoom, 5,000-node page | 60 fps, paint p95 under 12 ms | frame median 16.7 ms (60 fps) in every run, p95 16.8 (16.7 to 16.8); paint p95 2.1 ms panning (2.0 to 2.2), 1.8 zooming (1.8 to 1.9), 0.5 zoomed in | yes | `perf.spec.ts` "pan and zoom" on `grid-5000.klein` (5,052 nodes) |
  | Pan/zoom, 10,000-node page | at least 30 fps | 60 fps panning, zooming and zoomed in, in every run; frame p95 16.8 (16.7 to 16.8); paint p95 2.7 ms (2.5 to 2.9) | yes | the same test on a 10,102-node grid (`node scripts/make-fixture.ts 100 <file>`, `KLEIN_PERF_FIXTURE=<file>`) |
  | Open a 5,000-node file | under 1 s to first paint | 847 ms (827 to 859); 10,102 nodes: 1,052 (1,039 to 1,063) | yes | `perf.spec.ts` `load_ms`: from the `klein_open_in_editor` call to the first painted frame, so it includes the call and up to 50 ms of polling for the URL |
  | Apply a 200-op batch | under 20 ms | 7.6 ms (7.5 to 7.8); the slowest of each 20, 9.7 (9.5 to 10.3). As one `klein_apply` through MCP: 27.8 ms (25.9 to 29.1) | yes | `scripts/bench-m17.ts`: core's `session.apply` of 200 creates on the 5,052-node grid, 20 timed after 5 warm-ups |
  | One-`set` `klein_apply` with lint, 49,898 nodes | p50 under 100 ms, p95 under 250 | no rules: p50 89.4 ms (81.9 to 109.6), p95 126.1 (123.9 to 150.2); brand rules: p50 94.6 (92.3 to 98.6), p95 117.8 (110.8 to 122.0). 8 runs each | yes; no rules within M16's 92, brand +5.2 ms of its 10 | `node scripts/bench-m10.ts 49900` and `--brand`, alternating, load 0.8 to 2.9 |
  | Drag preview per pointer move | under 4 ms | one layer: p50 2.4 ms (2.4 to 2.5), p95 3.1 (3.0 to 3.1); a whole frame of 100 layers: p50 2.4, p95 2.9 (2.9 to 3.0); frames 16.7 ms median | yes | `perf.spec.ts` "dragging on 5,000 nodes" |
  | `evaluate`, 300-node scene | under 4 ms a frame | p50 0.63 ms (0.62 to 0.64), p95 1.5 (1.3 to 2.0), the slowest of 361 3.1 (2.8 to 4.1) | yes | `scripts/bench-m17.ts`: core's `evaluate` with CanvasKit text, in Node, at each of the 361 instants of `perf.spec.ts`'s 300-layer scene, after one pass that shapes the text. In Chrome the same scene showed 361 of 361 frames, median 16.7 ms, p95 16.8 |
  | Timeline scrub | 60 fps at 1080p | 920 redrawn frames in every run, median 16.7 ms, p95 16.8 (16.7 to 16.8), none over 20 ms; playback of the same scene: median 16.7, p95 16.7 (16.7 to 16.8) | yes | new in `stage.spec.ts`'s 1080p test: the playhead dragged there and back with 1,200 pointer moves, counting the frames in which the stage drew again, held to the playback's limits |
  | Export 1080p60 | at least 30 frames/s end to end | 10 s clip in 10.5 s (10.4 to 10.9) with `h264_nvenc`, 57 frames/s; with `libx264` 11.2 s (10.9 to 11.2); 4K60 32.2 s (31.8 to 32.4) | yes | `export.spec.ts`, with the encoder built in the clone (the packaged LGPL encoder has no x264) |
  | 2D still through MCP | under 300 ms | the landing template's page: 38.3 ms (38.0 to 38.5), p95 39.4; a 100-layer grid frame: 44.7 (44.3 to 46.9), p95 57.3 | yes | `scripts/bench-m17.ts`: `klein_render_image` from a real MCP client over stdio to `klein mcp` and its daemon, 15 calls after one that loads CanvasKit and the fonts |
  | MCP read tools | default under 2,000 tokens, cap 20,000 | largest on the templates and the 49,898-node board: outline 1,338 (launch-kit), find_nodes 1,802 (landing), get_nodes with one id 359 and with 50 ids 2,368, list_documents 350, check 7, history 17, editor state 6, render_image's text 12. **get_schema:** `frame` 2,794, the `ops` topic 2,490, `["frame", "text"]` (its description's example) 3,630. **check on the board: refused**, "about 605,400 tokens"; after the read budget fix below, 130 | **yes** after the read budget fix: `klein_check` 130 on the board; `klein_get_schema` is a reference read, held to the cap and not the default (architecture §11) | `scripts/bench-m17.ts`, each read tool with only its required arguments, bytes / 3; the same in all 10 runs |
  | Editor JavaScript before first paint | under 600 kB gzip, without the WASM | 358.8 kB: the 7 scripts Chrome fetched before the first paint (the entry and its 6 preloads), none in the 2 s after | yes | the built editor opened on `grid-5000.klein`, its requests recorded, each file gzipped at level 9 |
  | `tools/list` | under 5,000 tokens, every mode and persona, with the preview | largest 4,987 (all/full, all/designer), smallest 2,093 (review/exporter); 4,953 without the preview | yes | `packages/mcp/test/preview.test.ts` and `mcp.test.ts` |

  For information: the demo build's first paint needs the same chunks, 356 kB gzip. The viewer (`klein pack`) is one
  page with everything inline: 2.0 MB of code, 540 kB gzipped without its data URLs, 862 kB with the fonts. It
  opens from `file://`, so gzip does not apply to it. Back to back, 200-op batches grow by about 1 ms for every
  450 nodes (16.9 ms by 8,852 nodes), so a 200-op batch would reach 20 ms at about 10,500 nodes (apply is
  O(document), v1-product §3 row 8). In every zoom run the same frame (the 34th) took 33 ms, one missed refresh at
  the same point each time, not load; p95 held. The first no-rules apply run (109.6) started at load 2.7, just
  after other work.

  **Findings, not fixed here:**
  1. `klein_check` returns every issue in one answer, with no limit or cursor (`packages/host/src/tools.ts:2098`;
     its input, lines 2069 to 2073, is `doc`, `target` and `boxes_for`). On the board, each card's 10 px label gives one
     advisory `small-text` issue: 9,979 issues of about 182 bytes. The MCP layer refuses the answer as too large
     (`packages/mcp/src/server.ts:50`), and its hint, "a smaller limit or depth, fewer ids, or only some props"
     (line 54), names arguments `klein_check` does not take. An agent can narrow it only by target. Any page with
     about 33 issues passes 2,000 tokens. bench-m10 calls the tool in-process, below the MCP cap, so its timing
     never showed this.
  2. `klein_get_schema` goes over 2,000 tokens for one large kind (`frame`), for the `ops` topic and for two kinds:
     `schemaOf` lists every property with its default (`packages/host/src/tools.ts:1307`), and the topic is one text
     (`packages/host/src/docs.ts:61`). Its description asks for it "all in one call" before the first apply, so
     it is a reference read by design, under the cap. Whether §11's 2,000 applies to it is the owner's call.
  Both are settled by the read budget fix below.
  - `klein_get_nodes` with 50 ids (2,368) is not counted as a failure: the default is one id at depth 0 (359),
    and 50 ids is the most a caller may ask for, held to 15,000 tokens (`NODES_BUDGET`).

  **Timed e2e** (`--workers=1 --grep` with the six timed tests): 6 of 6 passed in each of 6 runs, once together
  (1.8 min) and 5 times spec by spec. Edit to screen (`live.spec.ts`): p50 42 ms (36 to 48), p95 55 (51 to 61),
  budget 100.

  **Changes for measuring:** `scripts/bench-m17.ts` (new), `scripts/make-fixture.ts` takes a frame count and a
  path, `perf.spec.ts`'s pan test takes `KLEIN_PERF_FIXTURE` (and holds only the 5,000-node grid to 60 fps), and
  `stage.spec.ts`'s 1080p test also scrubs. `docs/release.md` now has the repository made public (done), the
  Codeberg mirror's force-push, and the launch video, each with a checklist line. Still to come in Task 7: the
  paid benchmark and the tag.
- **Task 7, the read budget fix.** `klein_check` lists every error, then advisories grouped by code and message
  (a count and the first 5 ids) in lint order until about 4,800 bytes, with a `summary` of counts per code and
  severity, the total and `left_out`, and a `more` line that says to narrow the target or fix and check again.
  No new argument, so `tools/list` is unchanged (4,987 at most). Pass or fail is unchanged: the errors listed are
  lint's failures, one entry each. On the 49,898-node board, before: refused, about 605,400 tokens; after: 130
  (`scripts/bench-m17.ts`, the largest `klein_check` answer on the templates and the board; nothing refused).
  10,000 small-text labels and 3 errors: 337 tokens; 110 advisories that all differ: 1,704, 87 left out. The MCP
  `too-large` hint now names what tools take (a narrower target, fewer ids or props, a smaller limit or depth).
  `klein_get_schema` keeps its content: architecture §11 now holds reference reads (it and `klein://docs`) to the
  20,000 cap, not the 2,000 default. The MCP read tools budget is met.
- **Task 7, the benchmark.** At `cf58103`, Opus 5.5, sealed as in M12, `--boxes`. 21 runs, $34.29 (M16: $35.52).

  | Brief | Runs passed | Cost per run | Calls per run | What failed | M16 |
  |---|---|---|---|---|---|
  | 1 Landing + export | 2 / 3 | $2.23, $2.33, $2.29 | 42, 31, 31 | run 3: 77.3 % of 348 boxes within 1 px (≥ 95 %) | 2 / 3 |
  | 2 Five-screen flow | 3 / 3 | $2.22, $1.99, $2.07 | 26, 25, 25 | | 3 / 3 |
  | 3 18 s launch video | 0 / 3 | $1.99, $1.37, $1.49 | 45, 28, 32 | 4 `klein_job` calls in each run (≤ 3); run 1 also 45 calls (≤ 40) | 1 / 3 |
  | 4 Design-system sheet | 0 / 3 | $1.37, $1.72, $1.41 | 22, 30, 26 | no `resolved` reads | 1 / 3 |
  | 5 Edit someone's file | 0 / 3 | $2.29, $2.08, $2.13 | 50, 45, 52 | dark theme through a mode, in 28 to 51 ops (≤ 20) | 0 / 3 |
  | 6 Launch video with music | 3 / 3 | $1.27, $1.24, $1.47 | 37, 46, 47 | | 3 / 3 |
  | 7 Import and HTML | 3 / 3 | $0.46, $0.43, $0.44 | 12, 11, 11 | | 3 / 3 |

  Per pass (briefs 1 to 5): 185, 159 and 166 calls, $10.10, $9.49 and $9.38. Passes 2 and 3 meet both limits
  (170 calls, $10); M16 met them on pass 3 only. The benchmark still fails, on the same three briefs as M16.
  0 non-Klein tool calls in 21 runs. Brief 3's extra `klein_job` call is the export's time, not the agent: each
  run waits on one 18 s 1080p60 export with 25 s waits, and it took 91 s in run 1 (M16: 54 to 100 s), so a
  fourth wait comes whenever the export starts after the stills rather than before them. Brief 4's `resolved`
  reads and brief 5's op count are unchanged since M15, as M16 found. Brief 1 run 3's boxes (77.3 %, from M16's
  46.1 % after Task 2b) are not yet explained; they go to the next fix list with briefs 3 to 5.
