# Klein: risks

Status: proposal, 2026-12-16. Ordered by expected damage. Each has an early warning and a mitigation that is already
in the roadmap. Sources `[R-xx]` are in [research.md](research.md).

| # | Risk | Likelihood | Impact |
|---|---|---|---|
| R1 | Scope: "Figma replacement" plus "better than Raylight" is too much for one person | High | High |
| R2 | Renderer complexity and large-file performance | Medium | High |
| R3 | Text layout, fonts and text editing | High | Medium |
| R4 | Export fidelity: the video does not match the preview | Medium | High |
| R5 | Agent loop quality: tools exist but agents design badly with them | Medium | High |
| R6 | Collaboration and CRDT choice | Low (deferred) | Medium |
| R7 | Licensing of fonts, device models and codecs | Medium | Medium |
| R8 | Local daemon security | Medium | High |
| R9 | Trademark and look-alike: names, branding, UI | Medium | High |
| R10 | Browser and platform variance (GPU, WebCodecs, Windows/macOS) | Medium | Medium |
| R11 | Document model churn after files exist | Medium | Medium |
| R12 | Research accuracy | Medium | Low |

## R1. Scope

A solo developer cannot rebuild Figma; teams of hundreds have worked on it for a decade. The danger is a wide, shallow
product with no finished thesis.

- Mitigation: the scope rule in product.md §4 (a feature ships only if the launch demo needs it); three demos that
  each stand alone (M2, M4, M8); a written cut line (roadmap §4); an explicit "not built" list (product.md §9).
- Early warning: a milestone exceeding its estimate by more than half. Response: cut from M4, M5 and M9 (roadmap §4),
  never from M2, M3 or M6 to M8.
- The estimate itself is a risk: the first draft said 65 days and review raised it to about 90. Treat 90 as the
  middle of a range, not a promise.
- Residual: the launch will be called a design tool by its author and a toy by some viewers. The honest positioning
  ("for developers working with agents") is the defence.

## R2. Renderer complexity and performance

Two renderers (Skia for 2D, three.js for the stage), two GL contexts, texture hand-off between them, and a 7.3 MB WASM
download [R-S1].

- Mitigation: one painter interface; device screens update only when their resolved layers change; the stage is
  loaded lazily; budgets with generated fixtures from M3 (architecture §11); culling and per-frame picture caching
  before anything cleverer.
- Early warning: the 5,000-node fixture below 55 fps in M3.
- Fallbacks, in order: tile cache; move `evaluate` to a worker; port hot paths to WASM. Not a rewrite.
- Not yet tested: whether Chrome on the dev machine uses the GPU for WebGL at all. Spike S0 checks it before M0; WebGPU on Linux/NVIDIA is still rolling out [R-T16], which is why the plan needs only WebGL2.

## R3. Text and fonts

Text is where design tools die: shaping, bidirectional text, line breaking, fallback fonts, IME, selection, caret
movement, and identical metrics in preview and export.

- Mitigation: Skia's paragraph engine does shaping and line breaking in every host from the same build [R-S1];
  fonts are bundled or stored as assets and never taken from the system, so metrics cannot differ; editing uses a
  hidden DOM input so the browser owns IME and clipboard; rich text within one node is deferred (one style per text
  node at launch).
- Early warning: a golden still that differs between the dev machine and CI.
- Residual: no mixed styles in a text node at launch; no right-to-left editing polish; emoji depend on bundling a
  colour font (large). State these limits in the docs.

## R4. Export fidelity

"Preview equals export" is a headline claim. It fails if the exporter takes a different path, if springs are
simulated per frame, if colour is converted differently by the encoder, or if frame timing drifts.

- Mitigation: one `evaluate` and one painter for both; closed-form easing; `t = frame / fps` exactly; golden-frame
  tests that decode the MP4 and compare with the preview frames (40 dB PSNR, exact frame count) in CI from M8.
- Known gap: H.264 is lossy and uses limited-range YUV, so the comparison is a threshold and not equality; colour
  tagging (BT.709) must be set explicitly.
- Early warning: PSNR near the threshold on gradients. Response: raise bitrate presets before touching the pipeline.
- As built (M8): the CI golden test decodes the exported MP4 with FFmpeg and compares frames 0, 1, 30 and 59
  of a one-second 60 fps scene (a lit phone on a stage, a title moving linearly, so a frame painted at the wrong
  `t` shows) with `klein_render_image` at the same `t`: 41.1 to 42.9 dB through x264 and NVENC, 40.8 to 43.1 dB through
  WebCodecs (Chrome's encoder; doubling its bitrate left frame 1 at 40.8 dB). On
  CI the stage is drawn by software GL at about 1 s a frame, which is why the scene is short. The ceiling is the conversion, not the bitrate: quality 1 (near lossless) gives the same
  PSNR, because 4:2:0 halves the colour resolution at every hard edge. The margin over 40 dB is under 1 dB in the
  browser. If it shrinks, compare in YUV 4:4:4 or test on luma; do not raise the bitrate.
- Platform note: Chrome's WebCodecs encodes in software on Linux [R-T18], and Chromium builds without proprietary
  codecs may have no H.264 encoder at all (inference). The exporter falls back to AV1 or VP9, S0 measures the speed,
  and if 1080p60 misses the budget the FFmpeg encoder moves from v1 into M8; the machine already has NVENC [R-S2].

## R5. Agent loop quality

A tool list does not make agents good at design. Known failure modes: context overflow [R-F10], no visual feedback
[R-C14], coordinate arithmetic, cryptic batch errors [R-C3].

- Mitigation: bounded responses with pagination; lint returned with every edit; stills and filmstrips; auto-layout
  as the default path so agents rarely place by coordinates; `klein_suggest_camera`; errors with hints; an evaluation
  set that gates every change to tool descriptions (mcp.md §9). M2 exists to find these problems before the UI is built.
- Early warning: in M2, the agent needs more than about ten tool calls for a simple card, or keeps producing overlaps.
- Fallback: bring markup import (`klein_insert_markup`) forward from v1; it lets agents write the flexbox they know.

## R6. Collaboration and CRDT

Choosing wrong here can force a document-model rewrite.

- Mitigation: the launch has one writer per file (the daemon's Session); editor tabs are read replicas of its
  ordered ops, which cannot diverge. The ops were designed to converge under
  server-ordered last-writer-wins, Figma's published model [R-F1], and that is property-tested from M0 although unused.
- Risk accepted: no offline merge of two edited copies of a file; git handles that as a text conflict, and a `.klein`
  conflict is resolvable by hand because it is one node per line.
- If peer-to-peer or offline merge becomes a requirement: adopt Loro [R-T23] behind the Session interface. Cost: a
  binary history beside the file. Recorded in ADR 0003.

## R7. Licensing

| Item | Risk | Mitigation |
|---|---|---|
| Fonts | Shipping a font without redistribution rights. The dev machine has Apple's SF fonts installed; they must never be bundled or used in fixtures | Bundle only SIL OFL families; keep licence files in the repo; a CI check lists every font file and its licence; golden fixtures use bundled fonts only |
| Device models | Realistic phone and laptop models copy trade dress; marketplace models often forbid redistribution | Procedural generic devices (no logos, no cut-out shapes copied from a product); glTF import in v1 lets users bring their own. Cost: launch videos look less polished than Raylight's; spend M7 time on materials and lighting, where quality is free of licensing |
| H.264/HEVC | Patent pools; FFmpeg's own warning [R-T21] | Launch uses the browser's encoder (the browser vendor's licence). The npm encoder packages are an LGPL FFmpeg build without x264 on every platform (M17): H.264 and HEVC come only from NVENC, VideoToolbox and Media Foundation, whose vendors carry the licence, and otherwise from the browser. AV1 is the royalty-free preset |
| Dependencies | Copyleft or licence-key dependencies (tldraw's SDK needs a key [R-C7]; Remotion is limited to small teams [R-T20]) | Neither is used; CI runs a licence allowlist (MIT, Apache-2.0, BSD, ISC, MPL-2.0, OFL) |
| Skia/CanvasKit, three.js, Yoga, Mediabunny | BSD/MIT/MPL-2.0 | Ship notices in `THIRD_PARTY_NOTICES` |
| Sample content | Screens in demos that imitate real apps | All sample documents are original designs |

## R8. Local daemon security

A loopback server that reads and writes files is a target for any web page the user visits and for prompt-injected agents.

- Mitigation (architecture §10): loopback bind, random port, a secret proved by HMAC and never sent, `Origin` and
  `Host` allowlists, a path sandbox with no override, a write allowlist (documents, assets, one export directory, no
  dot-directories), refusal of `~` or `/` as a root, assets checked by signature, no URL fetching, validation of every
  file and message. No safety check reads a field the agent sets. Tests for each control are acceptance criteria in
  M2 and M3.
- Early warning: any tool that needs an exception to the sandbox. Response: do not add the exception.
- Daemon lifecycle (start races, version skew, stale discovery file) is a source of confusing failures: exclusive
  create, version check and `klein doctor` cover it.
- Residual: an agent the user authorised can still damage files inside the workspace; undo, restore-to-revision and git are
  the recovery path.

## R9. Trademark and look-alike

- Do not use "Figma", "Raylight", their logos, product names (FigJam, Dev Mode, Auto Layout as a brand, Code Connect,
  Make) or their marketing copy in Klein's name, UI or site, except in factual comparisons ("imports SVG exported
  from Figma").
- Do not copy their interface layouts pixel for pixel, their icons, their file-format names, or their sample files.
  Common conventions (layers on the left, properties on the right) are fine; Klein's own identity is the three-colour
  role system and the agent lane (product.md §8).
- Feature names are generic: "auto-layout", "components", "variables", "blocks", "stage".
- "Klein" itself: a surname and several existing marks (clothing, tools) in other classes; "International Klein Blue"
  refers to a real artist's work. Before launch: search software-class trademarks in the owner's market, check the
  domain. The unscoped npm name `klein` is already taken by an unrelated package (checked 2026-12-16), so the
  package needs a scope or another name while the binary stays `klein`, and avoid implying
  endorsement by the artist's estate. This is the owner's decision (product.md, open question 5).
- Comparison tables on the site must be dated and sourced, or they become false advertising when competitors change.

## R10. Platform variance

- Linux is verified by the developer; Windows and macOS are only smoke-tested at launch. Say so.
- The editor needs a Chromium-class browser at launch (WebCodecs, File System Access for the hosted demo [R-T26]).
  Firefox and Safari get a clear "use Chrome or Edge" page, not a broken editor.
- 3D stills and video with no visible editor depend on an installed Chromium-class browser; `klein doctor` reports
  it and the tool error says how to fix it. `klein open` looks for Chrome, Edge or Chromium explicitly and does not
  use a Firefox default. If this proves fragile, the desktop shell moves into the launch (architecture §1.3).
- MCP clients differ: some drop headers or lag the spec [R-T2, R-T6]. stdio is the default for that reason.

## R11. Document model churn

Once people (or the owner's own demos) have `.klein` files, changing the schema costs migrations.

- Mitigation: integer format version with a migration chain from day one; a fixture of every released version parsed
  in CI; the property table as the single source so a change is made in one place; no public release of the format
  as "stable" before M9, when components and variables have exercised it.

## R12. Research accuracy

Most competitor and platform facts came through summarising fetchers or search snippets (research.md, "How far to
trust this"). Figma's limits and tool list change often.

- Mitigation: nothing in the architecture depends on a competitor fact; they only shape positioning. Re-verify every
  number before it appears on the public site.

## Paid device models in an MIT project

Most store licences forbid redistributing the model file, and a web demo hands the file to every visitor. Mitigation: buy only under a licence that names real-time use in apps or games; serve the files from a separate host, never from the repo; keep the procedural devices as the default so the open-source build is complete without them.
