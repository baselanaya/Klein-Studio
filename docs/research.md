# Klein: research sources

Researched 2026-12-16. The other docs cite these as `[R-xx]`.

**How far to trust this.** Raylight's pages, Paper's MCP docs, Anthropic's article, the MCP changelogs and most Figma
and Penpot pages were read through a summarising fetcher (paraphrased, not verbatim). The platform items (`R-T`) come
mostly from search-result summaries; primary pages were not opened. Re-check any number before quoting it publicly.
Items marked **(inference)** are conclusions, not things a source says. Two official Figma pages disagree on the
`use_figma` output cap (48,000 bytes vs 20 KB), and older posts give different rate limits, so treat Figma limits as
approximate.

## Figma

| ID | Finding | Source |
|---|---|---|
| R-F1 | Document is a tree of objects, `Map<ObjectID, Map<Property, Value>>`. One server process per document is authoritative. "Not true CRDTs": last-writer-wins per property in server order; values atomic (no text merge). Clients ignore server values that conflict with their unacknowledged changes. Object IDs embed a client ID. Parent link and position are one property; sibling order uses fractional indexing; server rejects reparent cycles. | https://www.figma.com/blog/how-figmas-multiplayer-technology-works/ |
| R-F2 | Renderer is C++ compiled to WASM, also built natively for server rendering and tests. WebGL since 2015, WebGPU backend announced 2025-09-18 with fallback to WebGL and a device blocklist. | https://www.figma.com/blog/figma-rendering-powered-by-webgpu/ |
| R-F3 | Vector networks are graphs of segments, not chains. | https://www.figma.com/blog/introducing-vector-networks/ |
| R-F4 | Auto layout: `layoutMode` NONE/HORIZONTAL/VERTICAL/GRID; sizing FIXED/HUG/FILL (HUG only on auto-layout frames and text, FILL only on auto-layout children). | https://developers.figma.com/docs/plugins/api/properties/nodes-layoutmode , https://developers.figma.com/docs/plugins/api/properties/nodes-layoutsizinghorizontal |
| R-F5 | Remote MCP server `https://mcp.figma.com/mcp`: link-based, broadest feature set. | https://developers.figma.com/docs/figma-mcp-server/ |
| R-F6 | Desktop MCP server `http://127.0.0.1:3845/mcp`: enabled in Dev Mode, needs a Dev or Full seat on a paid plan, cannot write to canvas; selection-based prompting only here. | https://developers.figma.com/docs/figma-mcp-server/local-server-installation/ |
| R-F7 | `use_figma` writes by executing Plugin-API JavaScript; remote server only, paid plan and edit access; beta, "will eventually become a usage-based paid feature"; cannot add images itself; fonts must be uploaded. | https://developers.figma.com/docs/figma-mcp-server/write-to-canvas , https://help.figma.com/hc/en-us/articles/39252411778583-Figma-MCP-server-FAQs , https://www.figma.com/blog/the-figma-canvas-is-now-open-to-agents/ |
| R-F8 | Read-tool rate limits by seat (Dev seat 200/day, View 20/month; Full 5,000 to 10,000/day). Only catalogued clients can connect. | https://developers.figma.com/docs/figma-mcp-server/rate-limits-access/ |
| R-F9 | Users report the write tool missing in several clients despite a Full seat. | https://forum.figma.com/report-a-problem-6/use-figma-tool-is-missing-54386 , https://forum.figma.com/report-a-problem-6/use-figma-write-to-canvas-and-generate-figma-design-are-not-exposed-to-antigravity-59938 |
| R-F10 | "Token limit exceeded" is a documented known issue: a `get_design_context` response of 351,378 tokens against Claude Code's 25,000 cap. | https://developers.figma.com/docs/figma-mcp-server/mcp-clients-issues |
| R-F11 | Tool list (`get_design_context`, `get_metadata`, `get_screenshot`, `get_variable_defs`, `use_figma`, `generate_figma_design`, and about 40 more). | https://developers.figma.com/docs/figma-mcp-server/tools-and-prompts |
| R-F12 | Seat and pricing complaints (2025 seat model, Dev Mode paywall). | https://forum.figma.com/product-updates-3/updates-to-our-pricing-seats-and-billing-experience-19448 , https://forum.figma.com/share-your-feedback-26/new-dev-mode-seat-pricing-is-unacceptable-what-do-we-do-now-8322 |
| R-F13 | About 2 GB memory per browser tab; file locks at 100%. | https://forum.figma.com/archive-21/too-many-overlays-take-almost-all-the-memory-of-figma-33030 |
| R-F14 | No offline mode; staff say no plans. | https://forum.figma.com/ask-the-community-7/plans-for-an-supporting-offline-figma-29688 |
| R-F15 | `.fig` is an undocumented binary format. | https://forum.figma.com/archive-21/inquiry-about-the-fig-file-format-35603 |
| R-F16 | No official Linux desktop app; request open since 2022. | https://forum.figma.com/suggest-a-feature-11/official-linux-support-17559 |
| R-F17 | MCP output errors: instance overrides returned as default-variant values; base tokens instead of variant tokens. | https://forum.figma.com/report-a-problem-6/get-design-context-returns-component-set-default-variant-instead-of-actual-instance-override-for-direct-instances-52023 , https://forum.figma.com/report-a-problem-6/mcp-get-design-context-returns-base-component-tokens-instead-of-variant-specific-tokens-50790 |
| R-F18 | Figma's own advice: without auto layout, variables and Code Connect "your agent has to guess". | https://developers.figma.com/docs/figma-mcp-server/structure-figma-file |
| R-F19 | AI-training opt-in by default (2024) and a class action (2025-11). | https://forum.figma.com/archive-21/opt-out-from-ai-should-be-default-21140 , https://news.bloomberglaw.com/litigation/figma-trained-ai-on-user-data-without-consent-class-action-says |

## Penpot

| ID | Finding | Source |
|---|---|---|
| R-P1 | ClojureScript + React frontend, backend on PostgreSQL, separate exporter. | https://help.penpot.app/technical-guide/developer/architecture/ |
| R-P2 | `.penpot` v3 is a ZIP of JSON (manifest, per-page and per-shape JSON, media folder). | https://help.penpot.app/technical-guide/developer/data-model/penpot-file-format/ |
| R-P3 | New renderer `render-wasm`: Rust + Skia (rust-skia) compiled to WASM with tiles and culling; first beta 2026-06. | https://ark.sudovanilla.org/Penpot/penpot/src/branch/develop/render-wasm/README.md , https://penpot.app/blog/penpots-new-rendering-system/ |
| R-P4 | Official MCP: server + a plugin running in the Penpot tab + client; local via `npx @penpot/mcp@stable`; main write tool is `execute_code`; the tab must stay active. | https://help.penpot.app/mcp/ |
| R-P5 | Flex layout is built on Flexbox, grid on CSS Grid; native design tokens. | https://help.penpot.app/user-guide/flexible-layouts/ , https://help.penpot.app/user-guide/design-tokens/ |

## Agent-native design and motion tools

| ID | Finding | Source |
|---|---|---|
| R-C1 | Raylight MCP: remote Streamable HTTP at `api.raylight.app/mcp`, OAuth, no stdio; edits run through a live editor tab; user can undo; 15 tools incl. `plan_film`, `apply_edits` (up to 200 edits), `render_stills`, `render_filmstrip`, `measure_screen`, `code_to_layers`, `export_video`. | https://raylight.app/mcp , https://raylight.app/platform |
| R-C2 | Raylight pricing: Free (1080p60 with badge), $12 / $24 / $49; credits for API video and AI audio; `export_video` cloud render needs Pro. | https://raylight.app/pricing |
| R-C3 | Pencil batch tool: about 25 operations per call, whole-batch rollback with cryptic errors, operations passed as a script string. | https://www.skills.sh/full-stack-skills/pencil-skills/pencil-mcp-batch-design |
| R-C4 | Pencil: design canvas in the IDE and a desktop app incl. Linux; `.pen` is JSON in the repo; local MCP started by the app. | https://docs.pencil.dev/installation , https://docs.pencil.dev/core-concepts/pen-files |
| R-C5 | Paper: HTML/CSS canvas desktop app; MCP over stdio (`paper mcp`), local HTTP and remote; calls are metered. | https://paper.design/docs/mcp |
| R-C6 | Onlook: Apache-2.0 visual editor for Next.js + Tailwind; code is the source of truth; no MCP found. | https://github.com/onlook-dev/onlook |
| R-C7 | tldraw: Make Real, MIT agent starter kit that sanitises duplicate IDs and bad coordinates, MCP app; SDK needs a production licence key. | https://tldraw.dev/starter-kits/agent , https://tldraw.dev/blog/tldraw-mcp-app , https://tldraw.dev/sdk-features/license-key |
| R-C8 | Builder.io Fusion MCP starts cloud agent runs; it does not edit a canvas. | https://www.builder.io/c/docs/fusion-mcp-server |
| R-C9 | Subframe, Magic Patterns, v0, Stitch, Framer: all remote HTTP MCP with OAuth or API key. | https://docs.subframe.com/guides/mcp-server , https://www.magicpatterns.com/docs/documentation/features/mcp-server/overview , https://v0.app/docs/api/v2/guides/mcp-server |
| R-C10 | Jitter MCP (beta) animates but video export stays in the editor; Rive MCP is bundled in an early-access Mac app. | https://creatorstoolbox.com/updates/jitter-mcp-beta , https://x.com/rive_app/status/1925573205215035398 |
| R-C11 | Remotion: agent skills edit local code; source-available, free for teams of up to 3. | https://www.remotion.dev/docs/agents/mcp , https://www.remotion.dev/docs/license/pricing |
| R-C12 | **(inference)** No tool found combines an open repo-committed file, local-first operation, design + motion + video export, and agent-native MCP; Linux coverage is thin (only Pencil and Paper ship Linux builds; Rotato and Screen Studio are Mac). | synthesis of R-C1 to R-C11; https://www.docsie.io/vs/screen-studio-vs-rotato/ |
| R-C13 | Anthropic, "Writing tools for agents": few consolidated tools, namespaced names, semantic identifiers, concise/detailed response formats, pagination and truncation with hints, actionable errors, evaluation-driven iteration. | https://www.anthropic.com/engineering/writing-tools-for-agents |
| R-C14 | Agents need visual feedback: overflow, clipping and overlap only exist at render time. | https://dev.to/earthbound_misfit/what-only-the-pixels-knew-giving-a-canvas-agent-eyes-1fkg |
| R-C15 | MCP 2025-06-18: structured tool output, resource links, elicitation, OAuth resource server. MCP 2025-11-25: experimental tasks for long work, validation errors returned as tool errors. | https://modelcontextprotocol.io/specification/2025-06-18/changelog , https://modelcontextprotocol.io/specification/2025-11-25/changelog |

## Platform, rendering, export, sync

| ID | Finding | Source |
|---|---|---|
| R-T1 | MCP has two transports: stdio and Streamable HTTP. | https://modelcontextprotocol.io/specification/2025-11-25/basic/transports.md |
| R-T2 | Revision 2026-07-28 makes Streamable HTTP stateless; Cursor users report failures against servers that accept only that revision. | https://blog.modelcontextprotocol.io/posts/2026-07-28-release-candidate/ , https://forum.cursor.com/t/mcp-client-cannot-connect-to-modern-only-2026-07-28-streamable-http-servers-legacy-initialize-rejected/172536.md |
| R-T3 | Authorization is optional and HTTP-only; stdio servers take credentials from the environment. | https://modelcontextprotocol.io/specification/draft/basic/authorization |
| R-T4 | Claude Code: `claude mcp add` for stdio; `--transport http <name> <url> --header "Authorization: Bearer ..."` for HTTP. A reported bug ignores the static header if the server also advertises OAuth. | https://code.claude.com/docs/en/mcp , https://github.com/anthropics/claude-code/issues/59467 |
| R-T5 | Codex CLI: `[mcp_servers.x]` with command/args or `url` + `bearer_token_env_var`. | https://developers.openai.com/codex/mcp |
| R-T6 | Cursor: `mcp.json` with `command`/`args`/`env` or `url` + `headers`; one report of headers dropped on `tools/call`. | https://cursor.com/docs/mcp , https://forum.cursor.com/t/streamable-http-mcp-mcp-json-headers-besides-x-domainhost-key-are-dropped-on-tools-call/169015 |
| R-T7 | How others attach a local agent to an app: Penpot (local server + in-tab plugin over WebSocket), Blender (add-on socket + MCP process), Excalidraw community server (stdio + local canvas server + WebSocket), Chrome DevTools MCP (CDP). | https://help.penpot.app/mcp/ , https://github.com/ahujasid/blender-mcp , https://github.com/yctimlin/mcp_excalidraw , https://developer.chrome.com/blog/chrome-devtools-mcp |
| R-T8 | Chrome Local Network Access: a public origin connecting to loopback needs a permission prompt (Chrome 142+); pages served from `http://localhost` are exempt. | https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access |
| R-T9 | WebMCP (`navigator.modelContext`) is in origin trial, Chrome only. | https://groups.google.com/a/chromium.org/g/blink-dev/c/gmYffo5WOE8 |
| R-T10 | Tauri on Linux uses WebKitGTK; NVIDIA users hit blank windows and crashes from the DMABUF renderer; Tauri's docs recommend a non-WebGL fallback on Linux. | https://v2.tauri.app/develop/debug/linux-graphics/ |
| R-T11 | WebKitGTK 2.52 release notes do not mention WebGPU; tracking bug open. | https://webkitgtk.org/2026/03/18/webkitgtk-2.52-highlights.html , https://bugs.webkit.org/show_bug.cgi?id=257694 |
| R-T12 | Tauri 3.0 alpha adds a CEF runtime; alpha, no official announcement. | https://newreleases.io/project/github/tauri-apps/tauri/release/tauri-v3.0.0-alpha.0 |
| R-T13 | Vello is pre-1.0; `vello_cpu` and `vello_hybrid` are 0.0.x and described as not production-ready. | https://lib.rs/crates/vello_hybrid |
| R-T14 | Parley and cosmic-text do shaping and layout on HarfRust; IME maturity unverified. | https://github.com/linebender/parley , https://docs.rs/crate/cosmic-text/latest |
| R-T15 | Graphite's desktop build (release candidate) uses CEF for the shell and wgpu for rendering. | https://graphite.art/ , https://itsfoss.com/graphite-graphics-editor/ |
| R-T16 | Chrome WebGPU on Linux is a staged rollout (Intel in 144, NVIDIA on Wayland in 147 to 148); Firefox on Linux is Nightly-only. | https://developer.chrome.com/blog/new-in-webgpu-147-148 , https://github.com/gpuweb/gpuweb/wiki/Implementation-Status |
| R-T17 | three.js WebGPURenderer is still labelled experimental and falls back to WebGL2. | https://threejs.org/manual/en/webgpurenderer |
| R-T18 | WebCodecs hardware encode in Chrome is Windows-only (D3D12); VA-API on Linux is "not supported". **(inference)** browser export on Linux/NVIDIA is software H.264. | https://developer.chrome.com/blog/d3d12-video-encoding , https://chromium.googlesource.com/chromium/src/+/HEAD/docs/gpu/vaapi.md |
| R-T19 | Mediabunny (MPL-2.0) muxes MP4/WebM over WebCodecs and supersedes mp4-muxer. | https://github.com/Vanilagy/mediabunny |
| R-T20 | Remotion is free only for individuals and companies of up to 3 people. | https://www.remotion.dev/docs/license/pricing |
| R-T21 | FFmpeg is LGPL 2.1+ by default; `--enable-gpl` (x264) makes the build GPL; patent fees are a separate warning. | https://www.ffmpeg.org/legal.html |
| R-T22 | RTX 40 cards support AV1 NVENC. | https://blogs.nvidia.com/blog/av1-obs29-youtube |
| R-T23 | Loro 1.x: stable encoding, built-in movable tree, time travel; its Rust websocket server is 0.1.0. | https://github.com/loro-dev/loro , https://loro.dev/blog/loro-protocol |
| R-T24 | Yjs has no native move (delete and reinsert); trees need a third-party library. | https://discuss.yjs.dev/t/moving-elements-in-lists/92 |
| R-T25 | Automerge 3.0 cut memory more than 10x; its sync server is minimal and unsecured. | https://automerge.org/blog/automerge-3/ |
| R-T26 | File pickers (`showOpenFilePicker`) are Chromium-only. | https://caniuse.com/native-filesystem-api |
| R-T27 | OPFS sync access handles are Baseline since 2023. | https://developer.mozilla.org/en-US/docs/Web/API/FileSystemFileHandle/createSyncAccessHandle |

## Local spike (run on the owner's machine, then deleted)

| ID | Finding |
|---|---|
| R-S1 | `canvaskit-wasm` in Node 26 with no browser: init 22 ms, a 1280x800 frame with a rounded rect and a shaped, wrapped paragraph rendered and PNG-encoded in 64 ms; two renders gave byte-identical PNGs. The WASM file is 7.3 MB. `yoga-layout` computed a row layout with gap and padding correctly in the same process. |
| R-S2 | The machine's FFmpeg lists `h264_nvenc`, `hevc_nvenc`, `av1_nvenc`. Google Chrome 159 is installed. Node 26 and cargo 1.98 are present; pnpm is not. Not tested: whether Chrome uses the GPU for WebGL/WebCodecs here (`chrome://gpu`). |
