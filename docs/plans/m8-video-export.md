# M8 Video Export Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** an MP4 that matches the preview, stage included: exported by an agent (`klein_export_video`, `klein_job`), by the person from an export dialog, or from a terminal (`klein export video`), encoded on the GPU (NVENC) with x264 as the fallback; and, for the hosted demo, encoded in the tab with WebCodecs.

**Architecture:** One frame stepper, in the browser, because the stage is WebGL: for `i` in `0 … N-1` it evaluates the scene at `t = i / fps`, paints the stage with M7's painter under the 2D layers with the preview's CanvasKit painter, and hands over RGBA. Local exports run in the daemon's headless render tab (never the person's tab, which would freeze for the length of the export): the tab POSTs each frame to `/frames/<job>/<i>` behind the session cookie, and the daemon writes it into the stdin of `klein-encode`, a Rust sidecar that links FFmpeg's libraries, converts RGBA to BT.709 YUV 4:2:0 and encodes with NVENC (h264, hevc, av1) or falls back to software (libx264, libx265, libsvtav1). The sidecar writes a hidden temp file in `klein-out/`; the daemon renames it into place when the sidecar says done, and deletes it on failure or cancel. Exports are jobs in the daemon (queued, running, done, failed, cancelled) with progress. The in-tab path uses the same frame painter, feeds `VideoFrame`s to Mediabunny and downloads the MP4.

**Tech Stack:** as M7, plus Rust 1.98 with `ffmpeg-next` `=9.1.0` (system FFmpeg 6.1 on CI, 9.1 here) in a cargo workspace at the repo root; `mediabunny` `1.66.8` (pinned) in the editor, imported lazily.

**Spec:** [../roadmap.md](../roadmap.md) M8; [../architecture.md](../architecture.md) §9; [../decisions.md](../decisions.md) row 1; [../risks.md](../risks.md) R4; [../research.md](../research.md) S0; [m7-stage.md](m7-stage.md) Deviations.

## Global Constraints

- Everything in the M0 to M7 plans' Global Constraints still holds; one dark theme only (decision 9). Ultramarine is the person, rose is agents, gold is time.
- `t = frame / fps` exactly; frames `0 … ceil(duration × fps) - 1`; the same painter as the preview (risks R4). BT.709, limited range, tagged in the stream.
- Caps: a frame at most 3840 × 2160 pixels in area and 4096 on a side, even sides; fps 1 to 120; at most 120 s. The sidecar checks the same caps again.
- Output only to `<root>/klein-out/<plain name>.mp4` (sandbox `exportPath`: no links, no dot names); written to a hidden temp file there and renamed; no partial file is ever left at the name.
- The sidecar is spawned with an argument array, no shell; it is killed on cancel, on failure and when the daemon exits; if the daemon dies anyway, the sidecar sees its stdin close early, removes its output and exits.
- `/frames/<job>/<i>` is behind the Host, Origin and cookie checks like every route, accepts only a render tab's session, the job's random id, the next index and exactly `w × h × 4` bytes.
- Tool definitions stay under 5,000 tokens (bytes / 3) with the two new tools.

## File Structure

```
Cargo.toml, Cargo.lock                 cargo workspace (new)
crates/klein-encode/src/main.rs        args, caps, frame loop, progress lines (new)
crates/klein-encode/src/encode.rs      FFmpeg: open encoder (NVENC then software), scale, mux (new)
docs/adr/0004-encode-sidecar-links-ffmpeg.md   (new)
packages/render/src/paint.ts           toFrame: RGBA of a scene at a size, stage under
apps/editor/src/stage.ts               framePixels: the frame stepper's one frame
apps/editor/src/doc-client.ts          "frames" request from the daemon
apps/editor/src/main.tsx               render tab paints frames and POSTs them
apps/editor/src/export-browser.ts      WebCodecs + Mediabunny export (new)
apps/editor/src/ui/export-dialog.tsx   the export dialog (new)
packages/host/src/editor.ts            frames(real, spec, put); POST /frames/<job>/<i>; tab tool calls
packages/host/src/jobs.ts              job table and lifecycle (new)
packages/host/src/video.ts             sidecar spawn, pipe, rename, cleanup; findEncoder (new)
packages/host/src/tools.ts             klein_export_video, klein_job
packages/mcp/src/cli.ts                frames via headless; jobs; `klein export video`
e2e/export.spec.ts                     golden frames, dialog, cancel (new)
scripts/demo-m8.ts                     docs/demo/m8-*.png, m8-export.mp4 (new)
```

## Review Focus

1. **Cancel at any moment** (queued, first frame, mid-encode, after the last frame before rename): no file at the name, no temp file, no sidecar process (Task 3).
2. **The daemon killed with SIGKILL mid-export:** the sidecar exits and removes its file (Task 1, stdin closes early).
3. **No NVENC** (CI, another machine): the export still succeeds with libx264 and says which encoder it used (Task 1).
4. **A scene whose size at the chosen scale is odd, or over the cap:** odd sides are rounded up to even with background; over the cap is refused before any work (Task 3).
5. **The document changes during an export:** the video is of the revision the export started at (Task 2: the tab keeps the `Doc` it had).

---

### Task 1: The `klein-encode` sidecar and its ADR

**Files:** Create `Cargo.toml`, `crates/klein-encode/{Cargo.toml,src/main.rs,src/encode.rs}`, `docs/adr/0004-encode-sidecar-links-ffmpeg.md`. Modify `.gitignore` (`target/`), `.github/workflows/ci.yml` (FFmpeg dev packages, clippy, cargo test, release build).

```
klein-encode --width W --height H --fps F --frames N --out PATH [--codec h264|hevc|av1] [--encoder auto|gpu|cpu] [--quality 1..51]
klein-encode --probe            # {"encoders":["h264_nvenc",...]} the usable ones
stdin: N frames of W*H*4 RGBA. stdout: JSON lines {"encoder":"h264_nvenc"} then {"frame":n} then {"done":N}.
exit 0 done; 2 bad arguments; 3 input ended early (output removed); 4 encoder or I/O error (output removed).
```

- [ ] Unit tests (red first): argument parsing refuses odd sides, sides over 4096, area over 3840 × 2160, fps 0 or 121, frames over 120 × fps, a missing `--out`; encoder order for `auto` is the NVENC name then the software name per codec; `cpu` skips NVENC. Integration test: 12 frames of 64 × 64 through `cpu` give an MP4 that FFmpeg reads back as 12 frames of h264 at the fps; a short stdin exits 3 and leaves no file.
- [ ] Implement with `ffmpeg-next` (`codec`, `format`, `software-scaling` only): RGBA → YUV420P with swscale at BT.709 limited range; colour primaries, transfer and matrix tagged; `+faststart`; NVENC `preset p4`, `rc vbr`, `cq` from quality; x264 `preset veryfast`, `crf` from quality.
- [ ] ADR 0004: link the libraries, not spawn `ffmpeg` (decision row 1), with the reason and what it costs (dev headers and libclang to build; system FFmpeg at run time; GPL x264 only through the system's FFmpeg).
- [ ] `cargo clippy --all-targets -- -D warnings`, `cargo test`; commit `feat(encode): klein-encode sidecar: RGBA in, NVENC or x264 out`.

### Task 2: Frames from the render tab

**Files:** Modify `packages/render/src/paint.ts`, `apps/editor/src/stage.ts`, `doc-client.ts`, `main.tsx`, `packages/host/src/editor.ts`, `packages/host/test/editor.test.ts`, `packages/render/test/paint.test.ts`.

```ts
// render
toFrame(scene: ResolvedScene, w: number, h: number, under?: Uint8Array): Uint8Array; // RGBA, background, stage, layers; scale w / scene.w
// editor
framePixels(deps, doc, scene: Id, t: number, w: number, h: number): Promise<Uint8Array>;
// tab protocol: daemon → render tab {type:"frames", id, target, fps, frames, w, h}; tab → POST /frames/<id>/<i>; failure {type:"frames-failed", id, message}
// editor server
frames(real: string, spec: FrameSpec, put: (rgba: Uint8Array, i: number) => Promise<void>, signal: AbortSignal): Promise<void>;
type FrameSpec = { target: string; fps: number; frames: number; w: number; h: number };
```

- [ ] Tests (red first): `toFrame` of a scene at 2× is its `toPng` pixels; POST `/frames/…` without cookie, from another Origin, from a person's (non-render) session, with an unknown id, an index out of order or the wrong size is refused; frames arrive in order to `put`; abort answers the tab 410 and resolves; a tab that reports failure rejects with its message.
- [ ] Implement; the tab paints frame `i + 1` while frame `i` uploads, from the `Doc` it had when asked.
- [ ] Commit `feat(host): the render tab paints video frames and posts them to the daemon`.

### Task 3: Jobs, the export runner, the tools and the CLI

**Files:** Create `packages/host/src/{jobs,video}.ts`, `packages/host/test/{jobs,video}.test.ts`. Modify `tools.ts`, `index.ts`, `packages/mcp/src/cli.ts`, `packages/mcp/test/mcp.test.ts`, `docs/mcp.md`.

```ts
type JobState = "queued" | "running" | "done" | "failed" | "cancelled";
interface Job { id: string; state: JobState; frame: number; frames: number; root: string; path: string; encoder?: string; error?: string; seconds?: number }
createJobs(): { start(spec, run: (job, signal) => Promise<void>): Job; get(id): Job | undefined; cancel(id): Job | undefined; onChange(fn): () => void; stopAll(): Promise<void> }
encodeVideo(o: { binary: string; out: string; w; h; fps; frames; codec; encoder; signal; onProgress(frame, encoder) }): { put(rgba): Promise<void>; done: Promise<{ encoder: string }> }
klein_export_video in { doc, scene, save_as, scale?, codec? } out { job, state, frames, width, height, path }
klein_job in { id, cancel? } out { id, state, frame, frames, path, encoder?, error?, seconds? }
```

- [ ] Tests (red first): lifecycle queued → running → done with progress; a second job waits for the first; cancel while queued and while running; a run that throws is failed with its message; `encodeVideo` with a fake binary (a script) renames on success, removes the temp file and the name on cancel and on exit 4, kills the child on abort; caps refused before any work; `save_as` outside `.mp4` or with a path refused; tool definitions under 5,000 tokens.
- [ ] Daemon: one job at a time; `KLEIN_ENCODE`, else `target/release/klein-encode` beside the sources, else on PATH; kill sidecars on SIGTERM and idle exit. CLI `klein export video <file> --scene <id> -o <name.mp4> [--scale n] [--codec c]`: through the daemon, progress on stderr, Ctrl-C cancels.
- [ ] Commit `feat(host): video export jobs; klein_export_video, klein_job; klein export video`.

### Task 4: The export dialog and the in-tab encoder

**Files:** Create `apps/editor/src/ui/export-dialog.tsx`, `apps/editor/src/export-browser.ts`. Modify toolbar/timeline to open it, `styles.css`, `packages/host/src/editor.ts` (tab messages `export`, `cancel-job`, broadcast `job`).

- Dialog (`<dialog>`, modal): scene size × scale, fps and duration read-only, codec, encoder "This computer (Klein)" or "This browser"; Export; while running a gold progress bar with frame count and Cancel; done shows the path (or downloads) and the encoder used. Escape closes when idle.
- [ ] e2e (red first): open the dialog on a scene, export, watch progress reach done, the file exists; cancel mid-way leaves no file; in-browser export downloads an MP4.
- [ ] Commit `feat(editor): export dialog with progress and cancel; in-browser WebCodecs export`.

### Task 5: Golden frames, acceptance numbers, demo, docs

- [ ] `e2e/export.spec.ts` golden: a 2D-plus-stage scene exported with the sidecar (x264 on CI) and in the tab (WebCodecs): decoded with FFmpeg, frame count and duration exact, every compared frame ≥ 40 dB PSNR against `klein_render_image` at the same `t`.
- [ ] Timings (nothing else running): 10 s 1080p60 with NVENC and with x264; 10 s 4K60 with NVENC.
- [ ] `scripts/demo-m8.ts` → `docs/demo/m8-*.png`, `docs/demo/m8-export.mp4` (M7 phone stage plus an M6 title card, 1080p60, < 10 MB); ffprobe it.
- [ ] README, architecture §9, mcp.md, risks R4, Deviations below.

## Deviations

- **Frames are always painted by the daemon's headless render tab**, not by a visible tab of the document as
  stills are: a visible tab is throttled when hidden and would show the export's frames. The person's own
  exports from the dialog go through the daemon too (`{type: "tool"}` on the tab's socket, as `PERSON`).
- **Task 4's tab messages** became one generic `tool` message limited to `klein_export_video` and `klein_job`,
  instead of `export`, `cancel-job` and a broadcast `job`: the dialog polls `klein_job` every 150 ms.
- **`klein_job`** takes `{id, cancel?}` with no long-poll, and an unknown id is `unknown-node`;
  `klein_export_video` takes `scale` and `codec` instead of presets. Cancel reports `cancelled` at once and the
  cleanup finishes before the next job starts.
- **`tools/list` drops the SDK's `$schema` and `execution` fields** to stay under 5,000 tokens with 18 tools
  (5,366 before, 4,814 after). It overrides a private SDK handler map; the SDK is pinned (1.32.2).
- **`KLEIN_ENCODER=cpu|gpu`** forces the sidecar's path. The timing test uses it to measure x264 on a machine
  with NVENC.
- **Two painter fixes in `packages/render`** that the export needed: surfaces are freed with `dispose()`
  (`delete()` kept MakeSurface's pixels, so a 1080p export ran out of WebAssembly memory at frame 256), and
  a faded layer's offscreen is bounded to the layer (unbounded, it was a whole-frame offscreen: 74 ms against
  4.5 ms at 1080p). The bounded layer moves 8 and 15 channel values out of 480,000 in two golden stills by at
  most 4/255, so those goldens were updated, and a recorded picture's replay is now held to 4/255 instead of 2.
- **The under-image** (the stage's pixels) is drawn opaque when the scene's background is opaque: 0.8 ms
  against 44 ms a frame at 1080p.
- **PSNR** comes out at 41 to 43 dB against the 40 dB bar, limited by BT.709 4:2:0 and not by bitrate (risks R4).
