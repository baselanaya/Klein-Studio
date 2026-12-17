# Owner decisions (2026-12-17)

Answers to the open questions in product.md. These override anything in the other docs that disagrees.

| # | Question | Decision | Effect on the plan |
|---|---|---|---|
| 1 | Rust in the project? | **Yes** | `crates/klein-encode`: a Rust sidecar the daemon pipes raw frames into; it encodes with NVENC (h264/hevc/av1) through FFmpeg's libraries and falls back to x264. Pulled into M8. The hosted demo keeps WebCodecs. Later candidates: path booleans and hit-testing in Rust compiled to WASM, if profiling asks for it. |
| 2 | Licence | **MIT**, public repo | `LICENSE` added. Paid assets (device models, fonts) never go in the repo; see 8. |
| 3 | Narrowed "Figma replacement" claim | **Accepted** | product.md wording stands: new projects, no `.fig` import at launch. |
| 4 | Time budget | **Owner + Claude, starting now** | Full roadmap (M0–M10). S0 done 2026-12-17. |
| 5 | Name | **Klein Studio** | npm package `klein-studio` (free on 2026-12-17), CLI command `klein`, file extension `.klein`. Trademark and domain not checked yet. |
| 6 | Real-time human collaboration at launch? | **No** | Stays v1, as planned. |
| 7 | Demo hosting | **On the owner's portfolio site** | M10 deploys the editor bundle to a route on portfolio-main; no separate site app needed. |
| 8 | Device models | **Paid, realistic** | Buy models whose licence allows real-time use in a distributed/web app. Keep them out of the MIT repo: a gitignored `assets/devices/` locally and a separate asset host for the demo. The code keeps a procedural fallback so clones of the repo still work. Licence text is checked before purchase (risks.md). |
| 9 | Themes (decided after M6) | **One dark-toned theme only** | Light theme, the System/Light/Dark switch and light visual baselines go away. Dark tokens become the only tokens. Plan from docs/design-review-2026-12.md. |

## S0 verification spike — results (2026-12-17, RTX 4070 Laptop, Chrome stable, Linux)

| Check | Result |
|---|---|
| WebGL2, visible Chrome | hardware: ANGLE on RTX 4070 (OpenGL ES 3.2); WebGPU adapter available |
| WebGL2, headless Chrome | SwiftShader (CPU) by default; **RTX 4070 with `--use-angle=vulkan --enable-features=Vulkan --ignore-gpu-blocklist`** (or `--use-angle=gl-egl`). No WebGPU headless. The daemon must launch headless Chrome with these flags. |
| WebCodecs encoders | software only on Linux Chrome: H.264, VP9, AV1 yes; HEVC no; no hardware encode. 60 frames of 1080p H.264 in 352 ms (simple frames). |
| Native encode (for the Rust sidecar) | 10 s of 1080p60: h264_nvenc 1.7 s, libx264 2.1 s; 10 s of 4K60 h264_nvenc 5.6 s |
| localhost page → loopback WebSocket | works, no prompt |
| stdio MCP | official SDK round trip works; Claude Code 2.1.349 lists a project `.mcp.json` server (pending the usual approval). Codex 0.174 not tested (needs a config change). |

Verdict: the platform decision (ADR 0001) holds. 4K export should go through the Rust NVENC sidecar.
