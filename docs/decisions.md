# Owner decisions (2026-12-17)

Answers to the open questions in product.md. These override anything in the other docs that disagrees.

| # | Question | Decision | Effect on the plan |
|---|---|---|---|
| 1 | Rust in the project? | **Yes** | `crates/klein-encode`: a Rust sidecar the daemon pipes raw frames into; it encodes with NVENC (h264/hevc/av1) through FFmpeg's libraries and falls back to x264. Pulled into M8. The hosted demo keeps WebCodecs. Later candidates: path booleans and hit-testing in Rust compiled to WASM, if profiling asks for it. |
| 2 | Licence | **MIT**; the repository goes public with the 0.x preview (row 19) | Private until then (corrected 2026-12-18: this row said "public repo"). `LICENSE` added. Paid assets (device models, fonts) never go in the repo; see 8. |
| 3 | Narrowed "Figma replacement" claim | **Accepted** | product.md wording stands: new projects, no `.fig` import at launch. |
| 4 | Time budget | **Owner + Claude, starting now** | Full roadmap (M0–M10). S0 done 2026-12-17. |
| 5 | Name | **Klein Studio** | npm package `klein-studio` (free on 2026-12-17), CLI command `klein`, file extension `.klein`. Kept by the owner on 2026-12-23 after a trademark first pass (not legal advice, [docs/research/name-search-2026-12.md](research/name-search-2026-12.md)): medium risk, no live KLEIN STUDIO mark in classes 9 or 42; Calvin Klein's IR 1719911 covers design-creation software in class 42; a design studio trades on klein.studio; FLUX.2 [klein] crowds search. Keyline was checked as an alternative and came back high risk. An attorney should review IR 1719911 before any filing. |
| 6 | Real-time human collaboration at launch? | **No** (updated 2026-12-18, row 10) | Out of the v1 launch (M17). Planned after launch as M20 (moved from M18 on 2026-12-24, after agent fluency and the benchmark), on the replica protocol. Comments, per-transaction review and git cover v1. |
| 7 | Demo hosting | **On the owner's portfolio site** | M10 deploys the editor bundle to a route on portfolio-main; no separate site app needed. |
| 8 | Device models | **Paid, realistic** | Buy models whose licence allows real-time use in a distributed/web app. Keep them out of the MIT repo: a gitignored `assets/devices/` locally and a separate asset host for the demo. The code keeps a procedural fallback so clones of the repo still work. Licence text is checked before purchase (risks.md). |
| 9 | Themes (decided after M6) | **One dark-toned theme only** | Light theme, the System/Light/Dark switch and light visual baselines go away. Dark tokens become the only tokens. Plan from docs/design-review-2026-12.md. |

## Owner decisions (2026-12-18), on [plans/v1-product.md](plans/v1-product.md) §12

The owner delegated every product decision to the lead; these are the lead's answers and are final. Rows 10 to 18
answer the plan's open questions 1 to 9, row 19 question 10, and row 20 is new.

| # | Question | Decision | Effect on the plan |
|---|---|---|---|
| 10 | Real-time person-to-person collaboration in v1? | **Out of the v1 launch; after it, as M20** | M20 (M18 until 2026-12-24) builds presence, cursors and two people live on one document on the existing replica protocol. v1 covers the asynchronous case with comments (M15), per-transaction review and git. Replaces row 6's "stays v1". |
| 11 | Remote mode? | **Yes: loopback Streamable HTTP, plus opt-in remote `--listen` with TLS and a token** | M15. No hosted service and no accounts. |
| 12 | Lottie export? | **In v1 (M14)**, for the subset Klein's motion model maps to cleanly | Transforms, opacity, shapes, text as shapes, easing and springs baked to keyframes. Anything unsupported is reported in `warnings`, never dropped silently. |
| 13 | Device models | **Only models licensed for distributed web use** | Served from a separate host for the demo; opt-in `klein devices install` shows the licence; procedural devices stay the fallback. Klein stays free and MIT. Refines row 8. |
| 14 | Accent colour | **Yes, as M16 describes** | One "you" accent token with four AA-checked hues and three backdrop shades, inside the dark-only theme (row 9 stands). |
| 15 | Sandboxed `script` op | **Yes, in v1 (M15)** | Default-on only after a security review of its fuzz and escape suite passes. |
| 16 | Scope and cut line | **No planned cuts: the goal is a full product** | The plan's cut order stays only as an emergency fallback. |
| 17 | 0.x npm preview after M11 | **Yes, in the plan** | Each public step still needs the lead's explicit go at the time. |
| 18 | Agent benchmark spend | **One full benchmark (about $45) at the end of each phase from M11, not nightly** | The deterministic scripted part still runs nightly with no model. |
| 19 | Name and visibility | **Trademark search before the preview; the repository goes public with the preview** | The search result is recorded here before any public step. |
| 20 | Originality | **Five signature features join the plan** | Explorations (M15), session replay film and motion to code (M14), brand guard (M16), one-file story and `klein pack` (M17). They extend the phases' scope; see the plan's Originality section. |
| 21 | Encoder licence | **LGPL, no x264** | Chosen by the owner on 2026-12-23, as risks.md R7 and ADR 0004 planned. The npm encoder packages link FFmpeg statically, configured LGPL-2.1 with no GPL, version 3 or nonfree part. H.264 and HEVC come only from encoders whose vendor carries the patent licence: NVENC, VideoToolbox (macOS) and Media Foundation (Windows). Without one, video export falls back to WebCodecs in the editor. A local build against the system's FFmpeg may still use its x264. See release.md, "The encoder packages". |

## S0 verification spike — results (2026-12-17, a laptop with a discrete GPU, Chrome stable, Linux)

| Check | Result |
|---|---|
| WebGL2, visible Chrome | hardware: ANGLE on the discrete GPU (OpenGL ES 3.2); WebGPU adapter available |
| WebGL2, headless Chrome | SwiftShader (CPU) by default; **the discrete GPU with `--use-angle=vulkan --enable-features=Vulkan --ignore-gpu-blocklist`** (or `--use-angle=gl-egl`). No WebGPU headless. The daemon must launch headless Chrome with these flags. |
| WebCodecs encoders | software only on Linux Chrome: H.264, VP9, AV1 yes; HEVC no; no hardware encode. 60 frames of 1080p H.264 in 352 ms (simple frames). |
| Native encode (for the Rust sidecar) | 10 s of 1080p60: h264_nvenc 1.7 s, libx264 2.1 s; 10 s of 4K60 h264_nvenc 5.6 s |
| localhost page → loopback WebSocket | works, no prompt |
| stdio MCP | official SDK round trip works; Claude Code 2.1.349 lists a project `.mcp.json` server (pending the usual approval). Codex 0.174 not tested (needs a config change). |

Verdict: the platform decision (ADR 0001) holds. 4K export should go through the Rust NVENC sidecar.
