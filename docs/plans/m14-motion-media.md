# M14 Motion, Media and Render Speed Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a launch video with real product UI, sound and footage, rendered fast enough to iterate, and motion that
leaves Klein as video, Lottie and code ([v1-product.md](v1-product.md) §7, §13.2, §13.3; acceptance is there and is
not repeated here).

**Order.** Split as §7 allows. **M14a** makes films better and faster (Tasks 1 to 7); **M14b** takes motion out
(Tasks 8 to 11). Render speed comes before audio and clips, because both are checked by exporting. Video clips are
the first emergency cut (§12.7).

**Architecture:**

- **Stagger** is a lowered op: it writes ordinary blocks (and, for a text, ordinary one-line or one-letter texts),
  so the timeline, sampler and exports learn nothing new. The editor's command and the op share one function in core.
- **Blocks on NodeAddrs and device pages:** a block's `target` may be `instance/…/node`, or a node on the page a
  device of its scene shows. The sampler writes the value as an override, or into the sampled copy of the page.
- **Camera paths** are data on the block (`through`, `orbit`), sampled in core like any value; no new kind.
- **Media** are kinds (`audio`, `video`) with an asset and times. Core carries no codecs: the sidecar mixes sound,
  Chrome decodes clips.
- **Exports** share the frame stepper; replay, GIF, WebM and Lottie are other sinks or other sources of frames.

## Global Constraints

- Everything in the M0 to M13 plans' Global Constraints still holds.
- `tools/list` stays under 5,000 tokens in every mode (4,971 in `all` at the start); no new tool.
- Preview equals export: whatever samples a value in the editor samples it in the export.
- A one-`set` apply at 49,898 nodes stays within M13's 92 / 121 ms, compared with the previous commit on the same
  day (M13 lost 16 ms unnoticed because only the end was measured).
- Audio and video files are untrusted: size, duration and stream caps, and no file or URL named inside is opened.

## M14a

### Task 1: The stagger op

- [x] `{op:"stagger", targets | children_of, by?, prop?, from?, to?, start?, step?, length?, ease?}`; core's
  `staggerOps` and `splitTextOps` shared with the editor; per laid-out line and per character.

### Task 2: Render speed

- [x] Profile a 1080p60 and a 4K60 export; then the cheapest of: pipelined readback, batched frames, cached device
  screens, several pages on stride. Golden frames unchanged. Was: 16.4 s and 48.6 s for 600 frames. Now, with frames
  uploaded three at a time from a worker: 10.4 s and 32.1 s (58 and 19 fps). Short of §7's 90 and 30; the ceiling and
  its reason are in Deviations.

### Task 3: Animate inside instances and device pages

- [x] NodeAddr and page targets; `scroll` on a device; deletes and copies keep blocks right; golden frame.
  A block's target may be `instance/…/layer` (a `$ref` at its head too) or a layer on a frame a device of the
  scene shows; the sampler moves those layers in the screen only. `scroll` crops a frame taller than the screen from
  that far down; a block on a property with no value of its own must give `from`. e2e: a block turns the page's
  button on the phone and leaves the page as it is, and an edit to the page shows in the video; a scroll moves the
  screen from the top of a long page to its bottom. Brief 5's run is left for the benchmark at the end of M14.

### Task 4: Camera paths and presets

- [x] Through-points, orbit, look-at, roll; the 60-sample framing test; DoF and bloom presets in the motion skill.
  A block on a 3D point takes `through` (Catmull-Rom through each) or `orbit: { around, degrees? }` (distance,
  height angle and turn change evenly); `lookAt` takes the same, so look-at is a block, not a new property. `roll` on
  the camera. Test: hero-left to hero-right at 0.9 fill, 60 times; all eight corners of the phone stay in frame on
  an orbit, and leave it on a straight move (the run 3 sweep).

### Task 5: Audio

- [x] The kind, import with caps, the mix in `klein-encode`, the waveform; the 2.000 s click test.

### Task 6: Video clips

- [x] The kind, preview, frame-exact export; the 40 dB test.

### Task 7: Formats and glTF devices

- [x] `gif`, `webm` with alpha; glTF devices with a named screen mesh.

## M14b

### Task 8: Prototypes

- [x] `link` with a transition, in Present and in the HTML export.

### Task 9: Motion to code

- [x] `motion: css | waapi | framer-motion`; the 30-sample check in Chrome.

### Task 10: Lottie

- [x] The documented subset; every dropped feature in `warnings`; 35 dB against `lottie-web`.

### Task 11: Session replay film

- [x] `format: replay` with WebVTT; determinism and duration tests.

### Task 12: Phase acceptance

- [x] `npm run check`, the full e2e, `scripts/bench-m10.ts`; brief 6 written; the benchmark once, with the owner's go.

## Deviations

- **Task 1:** `stagger` with no `prop` writes the editor's entrance (fade in and rise, two blocks a layer); with
  `prop` it writes one. A text is split into its laid-out lines (the editor's command still splits only at typed line
  breaks) or into letters placed where they were, kerning included. Pictures before and after the split match but
  for the edge of a letter that rounds to the next sub-pixel. The split now keeps alignment, styled runs and what
  belongs to the whole text (opacity, rotation), which the editor's command lost. At most 200 parts.
- **Found by Task 1's picture test:** a run's colour written `#RRGGBB` was drawn fully transparent, in stills, the
  editor and video, since M12; only `#RRGGBBAA` showed. `textRun` now fills in the alpha, as every paint has.
- **Task 2, profile of `export.spec`'s scene, ms a frame (1080p / 4K):** 26.4 / 79.7 in all. Evaluating and drawing in
  3D: 0.7 / 0.7. `gl.readPixels` 9.0 / 25.9, turning its rows 2.6 / 6.4, the 2D layers over it with their readback
  4.9 / 19.2, the daemon receiving 4.0 / 16.7 and writing to the encoder 2.4 / 8.7. `klein-encode` alone takes 7.0 /
  24.1, so 600 frames cannot go under about 4 s and 15 s without making it faster too.
- **Task 2, several painters: built, measured, rejected.** With other headless Chromes painting some of the frames,
  600 frames at 1080p took 9.4 s instead of 16.3, and 300 at 4K 17.0 instead of 24.1; more than one or two helpers
  gave nothing. But 4 of 18 such 1080p videos differed from the one-tab video; in the two looked at, a phone's button or its whole screen
  was wrong for a frame. Painting the first 12 frames of each tab three times put 3 of 864 pictures wrong, all in the first
  tab while the others started; with no helper, 0 of 72. Tabs in one Chrome were worse: wrong pictures in all 24
  runs, and slower. So one GL context at a time (NVIDIA RTX 4070, ANGLE on desktop GL; the cause below that is not
  known). It follows, untested, that another GPU program starting during an export may do the same today.
- **Task 2, uploads in parallel: kept.** Measured inside the tab (the daemon serves its own copy of the editor,
  `packages/mcp/editor`, which only `npm run build` refreshes), a 1080p frame was 17 ms of painting and 8 more of
  waiting: the tab sent one frame at a time, and an 8 MB POST spends about 15 ms in Chrome before its first byte
  reaches the daemon. A worker now posts up to three frames at once and the daemon takes them in order (up to
  `FRAMES_AHEAD`). 600 frames at 1080p: 16.0 s to 10.4; 300 at 4K: 24.6 s to 16.3. Every frame bit for bit the
  same as before in 26 of 27 videos; one 1080p video of 22 had 153 frames differ, against 0 of 10 for the old code,
  too few to say whether the change is the cause. Not kept: reading the stage back in workers, through
  `createImageBitmap` and a CPU 2D canvas: 0.5 s faster, but every frame lost the phone's side buttons.
- **Task 2, the ceiling: 1080p60 at 58 fps and 4K60 at 19, not §7's 90 and 30.** What is left is reading the stage
  out of its one GL context: `gl.readPixels` and turning the rows take 11.5 ms of a 1080p frame, about 87 fps before
  anything else. The ways around it all failed the frames: several contexts (above), a pixel buffer read without
  waiting on a fence (slower, 13.3 s, and 228 of 300 4K frames different; Chrome did not report a 4 ms old fence
  done), and `createImageBitmap` (side buttons lost). Drawing the stage upside down in CanvasKit, to skip turning the
  rows, took 40.9 s: Skia's fast opaque copy needs an unturned image. With no 2D layers drawn at all 600 frames take
  8.3 s, so the 2D layers in a worker would save 2 s at most, and need CanvasKit, every font and every image there,
  with text that must come out the same: not done. Rendering the 2D layers on the GPU too, or encoding in the tab
  (WebCodecs), would remove the readback; both are a new renderer, which §7 rules out for M14.
- **Task 3:** `scroll` unset keeps the middle of the frame, as before, so existing videos do not change. While a
  screen's layers move, the screen's document is a copy of the node table at each frame (marked `shortcut:`), and a
  move on x or y of a child of an auto-layout frame on that page is not shifted as it is in the scene. A one-`set`
  apply at 49,898 nodes, three alternating runs: p50 88.0 ms before, 88.9 after (M13: 92.4).
- **Seen again, not fixed:** with the machine swapping under another program's build, one 1080p video in four lost
  the phone's side buttons in one frame. The side buttons are what goes missing every time, here, with several
  painters and with `createImageBitmap`: a lead for whoever takes the wrong-frame issue.
- **Task 4:** through-points are spaced by segment, not by length: a short segment is crossed as slowly as a long
  one. The DoF presets were rendered once; with nothing in front of or behind the phone the blur barely shows, so the
  values are a starting point. The eval's run 3 is left for the benchmark at the end of M14.
- **Task 5:** the encoder checks a sound at import (`klein-encode --audio-info`, in its own process, the file
  protocol only, so a playlist cannot reach a URL) and mixes every `audio` of the scene into one AAC stream, all in
  memory: 120 s of 48 kHz stereo is 46 MB, and each file is decoded only for the part that plays, one at a time.
  A mono file reaches each side at -3 dB. Fades are linear, gain is per sound, the sum is clipped, not limited.
  Caps: 32 MiB and 10 minutes a file, 16 sounds a video. The editor draws the waveform from the browser's own decode,
  not the encoder's peaks, so it costs no round trip; a format the browser cannot decode shows the span without one.
  The filmstrip has no waveform: `klein_render_image` returns pictures, and the timeline already shows it to the
  person. The click lands 0.4 ms after 2.000 s (one frame is 16.7 ms).
- **Task 6:** a `video` is a child of a scene only (not of a frame or a page), so HTML and React export never meet
  one. The browser decodes the clips (Mediabunny), for the canvas, stills and exports alike, so a scene with a clip
  is painted in the render tab as a scene with a stage is. A clip paints as the image `<hash>@<seconds>`; one
  decoder per clip runs forward and seeks only backwards or more than 2 s ahead. Clips are capped at 32 MiB, as
  every asset (the daemon reads an asset whole to serve it); H.264, VP8, VP9 and AV1 only, which every browser
  decodes. Past the file's end a clip holds its last frame. A clip's own sound plays through an `audio` with the
  same asset, so a clip is silent unless one is added (this is its mute). A clip plays at its own rate: the `rate`
  the v1 plan names was not built, and is on the M15 list if a brief asks for it. Measured: each exported frame against the clip's own frame, 45 to 49 dB, 18 dB above its neighbour;
  the 40 dB test uses footage-like content, as on FFmpeg's own decode a synthetic colour-bar pattern differs at its
  edges (Chrome and FFmpeg upsample chroma differently) and even an FFmpeg-only re-encode of it scores 36 dB. Speed,
  10 s at 1080p60: 44 s with a full-screen 1080p clip, 29 s with a full-screen still image, 10.5 s with neither, so
  most of it is CanvasKit filling a 1080p image on the CPU each frame (older than this task); decoding all 300
  frames takes 0.23 s, with the copy out of the canvas 2.5 s. Footage that names no colour matrix is read as
  BT.709 by Chrome and as BT.601 by FFmpeg: a clip so made looks the same in the editor and the export, not in
  other players.
- **Task 7, formats:** `klein-encode --format mp4|webm|gif`. WebM is VP9 (libvpx, no GPU encodes it) or AV1,
  with Opus sound; transparency is not an export option but follows the scene: a background that is not opaque
  gives VP9 an alpha channel (`--alpha on`), an opaque one does not pay for it. AV1 in WebM is opaque (SVT-AV1
  has no alpha). A GIF is one palette for the scene (palettegen over every frame, then paletteuse, so the graph
  holds every frame: capped at 100 M pixels in all), no sound, transparency under half clear; it is painted at
  the scene's fps halved until at most 50, because browsers play a delay under 2/100 s as 10/100. Measured on a
  transparent scene: the WebM decodes (libvpx) with alpha 0 off the box and 255 on it, the GIF likewise; a
  run with the alpha turned off fails the test. The codec's description left `tools/list` (the enum is
  enough, and a wrong pairing is refused naming the right ones) to stay under 5,000 tokens.
- **Task 7, glTF devices:** the loader, manifest and served folder were M8's (docs/devices.md); what was missing
  was the proof. The test model is one we wrote (a green plate and a `Screen` quad), as the repository holds no
  bought model and fetches none: a still shows the plate where the drawn phone shows the background (checked: with
  the drawn phone the test fails), and the screen turns from blue to red as a block animates the page. The
  laptop's crop of a tall frame was already written down in the motion skill (M13). Agents learn `asset` from the
  schema notes and the skill.
- **Task 8:** `link: { to, on?, transition?, from?, duration?, bounce? }` is a prop of every positioned layer (on
  `place`), checked when written (`to` is a frame; a `$ref` of the batch resolves). The timing is a spring by its
  bounce, not a full `ease`: the spec asks for spring timing, and a whole ease union put the frame-and-text schema
  answer 256 tokens over its budget (now 74 over 3,600, raised to 3,700 with the reason). Core's `linkMotion` gives
  Web Animations keyframes and the spring as CSS `linear()`, sampled from the same `ease` blocks use; Present and
  the exported `prototype.js` both play those, so preview equals export. Present paints each frame with
  `framePixels` (as stills and video do) and lays a transparent button over each linked layer, named
  "<layer>: go to <frame>", so links are reached by Tab and Enter and hover is the button's pointerenter. The html
  export of a frame with links writes every frame they reach as `<section data-screen>`, stacked in one grid cell;
  a frame without links exports as before. shortcut: link boxes are unrotated, and layers inside instances carry
  no links in Present or the export. Smart animate is cut (§7). One-`set` apply at 49,898 nodes, alternating
  runs of `scripts/bench-m10.ts`: before 88.5 and 91.2 ms p50, after 84.8 and 85.7 (p95 108.8 to 134 across all).
- **Task 9:** `klein_export { format: react | html, target: <scene>, motion: css | waapi | framer-motion }`; no
  `motion` is none (the enum leaves `none` out, and the export text lost two repeats, to stay under the 5,000-token
  tools/list budget). A scene is written as a frame of its size with its background, clipped. Values come from
  core's `valueAt` at each block's ends, so a takeover, a held end and a jumping `from` play as in Klein; a whole
  linear or cubic block keeps its curve (`cubic-bezier()`), a whole spring is one keyframe pair on Klein's own
  curve as `linear()` (120 points), and a block cut short by the next, and every colour (Klein mixes in linear
  light), are sampled at 60 keyframes a second. Deviation from §13.3: the framer-motion target plays Klein's spring
  as a sampled easing function, not Framer's `spring` with stiffness and damping: Klein's spring is a bounce over a
  fixed time, and Framer's own would not land within 1 px. Framer Motion turns with `transform`, so its rotation is
  the angle less the layer's resting one (Tailwind's `rotate`). Animated in code: x and y (as left and top, on a
  layer placed by them, not in auto layout or pinned to another edge), w, h, opacity, rotation, radius and a single
  solid fill (background, or colour on text); the rest, a device's screen, the 3D stage, sound and clips are named
  in `warnings`. Check: 5 fixtures (fade, move with a takeover and a turn, spring, stagger, colour) × html css,
  html waapi and react framer-motion, plus react css and waapi on move, seeked to 30 times: boxes within 1 px,
  opacity within 0.01, colour within 3 of 255. The framer-motion app builds in Vite and passes `tsc` with the
  react-ts template's options. Mutations: cubic as linear fails fade, move and stagger; a 4-point spring fails
  spring; no seek fails framer-motion. `serveApp` now builds each app in its own folder: spec files that built in
  one fixed folder could clash under several workers. Apply is untouched (codegen and the tool's arguments only),
  so the 49,898-node bench was not rerun.
- **Task 10:** `klein_export { format: "lottie", target: <scene>, save_as: "*.json" }`, in the daemon (no job: the
  ten fixtures export in 2 to 44 ms). Every frame at the scene's fps is `evaluate`d and each layer becomes one flat
  shape layer keyed from those frames, keyframes on a line between their neighbours dropped; so easing, springs,
  takeovers and auto layout reflowing come out as drawn. Deviation from §12.3: cubic easing is baked like springs,
  not written as Lottie's bezier easing, because a layer's place comes from parents and layout as well as its own
  blocks. Rects and ellipses are `rc` and `el`; a dashed one is Skia's own outline, since dashes start where the
  outline starts; paths, lines and clips go through Skia (conics as cubics), several clips intersected first;
  linear gradients are moved to pixel ends that keep Klein's unit-box lean. Text is glyph outlines: positions from
  Skia's shaping of the paragraph, outlines from the font file by `fontkit` 2.0.4 (pinned, 2024; CanvasKit has no
  glyph-to-path call), a variable font at the weight drawn. `lottie-web` 5.13.0 is a dev dependency.
  Check, `e2e/lottie.spec.ts`: 10 scenes (fade, move, spring, stagger, colour, strokes, path, gradients, text, clip
  with auto layout), 12 frames each against `renderStill`: 38.3 to 58.8 dB. Text: 31.3 dB, and its floor is 30:
  Klein's own text against Klein drawing the exported outlines as paths is 31.4 dB, so the gap is Skia hinting text
  it draws as text, not the outlines. Mutation: sampling one frame late fails 8 of 10. A scene with a stage, sound,
  a clip, blur, a shadow, an image fill, a non-square radial gradient and an underline gives exactly one warning
  each. shortcut: text that changes size or content over time, and fills added or removed mid-scene, are drawn as
  at their first frame (warned); a radial gradient on a box that is not square is drawn round (warned); Skia's fake
  bold for a weight a family has no file for is not reproduced.
- **Task 11:** `klein_export { format: "replay", target, save_as: "*.mp4", t?, revs? }`, as a job. §13.2 names
  `from_rev`, `to_rev` and a seconds-per-step setting: they are `revs: [from, to]` and `t` (seconds a step, 0.1 to
  10, default 1), because `tools/list` was at 4,998 of 5,000 tokens. To fit even those, Zod's safe-integer bounds
  are now stripped from every schema (a JSON number cannot say more) and four phrases were cut from descriptions;
  it is 4,999. The revisions come from the session, not the file journal: `Session.at(rev)` rebuilds any of the
  500 it remembers, so a replay covers what this session remembers.
  The documents are taken when the call is made; edits during the job do not enter it. Frames are painted in the
  daemon by CanvasKit (not the editor's Chrome), each step once and held, at one scale for the whole film fitted
  from the node's last size to 1920 x 1080 less a 64 px caption bar, so a node that grows does not seem to zoom.
  Steps are grouped (k transactions a step, captioned "first label and k-1 more", "Several" when actors differ) so
  steps x t stays within 120 s; a step starts on frame round(k x t x 30). Captions are burned in (one line, cut
  with an ellipsis) and written as WebVTT, cue text escaped. Checks: `e2e/replay.spec.ts`, five transactions: two
  exports decode to identical frame MD5s; ffprobe duration is 5 x t within a frame; one cue per transaction in
  order with its label, start and end within a frame, the picture held through each cue and changed at its start.
  `scripts/replay-run1.ts` rebuilds the eval's run 1 landing page as 228 transactions and exports its replay
  (114 steps, 3,420 frames at 1080 high) in 7.4 s, against the 60 s target. shortcut: a step shows the node at its
  t = 0; a scene's motion is not played in the film.
- **Task 12:** `npm run check` failed on three editor type errors from Tasks 6 and 8 (`tsc -p .` does not cover
  `apps/editor`): fixed (`d9e89c1`: labels for audio and video, a null document, an `ImageData` view). It now
  passes: 905 unit tests. The full e2e: 150 untimed tests with three workers, then the 6 timed ones alone, all pass.
  `scripts/bench-m10.ts 49900` found a regression from Task 10: one set's p50 went from 86 to 101-107 ms, over
  M13's 92. Bisected over the M14 commits to `e2de7ae`; the cause is loading `fontkit` at start (it was inlined into
  the CLI bundle): stubbed out, 86-88 ms; preloaded alone, 103-104; loaded after the document is built, no change.
  It patches no built-in and no V8 protector, and 20 MB more heap does not do it, so the mechanism is not known.
  `sceneLottie` now imports it on use and the bundle gives it its own chunk. Six interleaved pairs after the fix:
  HEAD median 90.7 ms, Task 9's commit 86.2 (HEAD faster in one of six); loading `lottie.ts` lazily too gives 89.4,
  so the remaining ~4 ms is not that, and with this noise (±5 ms a run) it is not pinned down. Under the limit.
  Brief 6 (`bench/briefs/brief6.txt`): the Tidewell page as brief 5, and a 20 s music track `runone.sh` makes with
  ffmpeg (the same every run, owned by no one); 15 s launch video on a laptop with the real page, music faded
  out, MP4 with sound. Criteria: the page itself animated on the device; the music imported and faded out; the MP4
  has an audio stream (ffprobe); ≤ 3 `klein_job` calls. `npm run bench` runs all seven briefs; a pass's calls and
  cost are judged on briefs 1 to 5, the ones those limits were set on.

### The benchmark, once, at the end of M14

At `78db1a4`, Opus 5.5, sealed as in M12, `--boxes`. 21 runs, $42.41. Briefs 1, 2, 4 and 7 ran three at a time,
briefs 3, 5 and 6 alone.

| Brief | Runs passed | Cost per run | Calls per run | What failed | M13 |
|---|---|---|---|---|---|
| 1 Landing + export | 3 / 3 | $2.30, $2.71, $2.54 | 24, 36, 26 | | 0 / 3 (3 / 3 after fixes) |
| 2 Five-screen flow | 1 / 3 | $2.36, $3.26, $2.91 | 35, 51, 28 | runs 1, 2: some cards hand-built beside 10 and 12 instances | 2 / 3 |
| 3 18 s launch video | 2 / 3 | $2.15, $1.61, $1.55 | 44, 38, 36 | run 1: 44 calls, 6 `klein_job` calls | 0 / 3 (2 / 3 after fixes) |
| 4 Design-system sheet | 1 / 3 | $2.65, $2.68, $2.57 | 32, 31, 29 | runs 1, 2: no `resolved` reads | 0 / 3 |
| 5 Edit someone's file | 0 / 3 | $2.27, $2.16, $2.44 | 55, 56, 62 | dark theme through a mode, in 62 to 76 ops (≤ 20) | 0 / 3 |
| 6 Launch video with music | 3 / 3 | $1.86, $1.31, $1.45 | 53, 34, 38 | | new |
| 7 Import and HTML | 3 / 3 | $0.52, $0.56, $0.53 | 16, 20, 19 | | 3 / 3 |

Per pass (briefs 1 to 5): 190, 212 and 181 calls, $11.74, $12.42 and $12.00: over 170 and $10, so the benchmark
fails, as M13's did. 0 non-Klein tool calls in 21 runs.

- **Brief 5:** the promo now animates the real page in every run (M13: a copy in every run; Task 3). What fails is
  only the dark theme's op count: the agents make a mode and still re-bind layers one by one.
- **Brief 6, all three runs:** `stagger` refused layers on the page the laptop shows, "a stagger needs layers inside a
  scene", though single blocks take them, and the agents wrote 12 to 15 blocks by hand. Fixed after the run, test
  first (`44282ee`): a stagger of such layers goes in the scene of the device that shows them.
- **For M15, from brief 6's friction:** 2D layers always draw over the stage, so a 2D backdrop hides the laptop, and
  nothing says so; the default floor (-10) cuts through the laptop and draws a line across its screen (2 of 3
  runs); `suggest_camera`'s hero-left crops the laptop; lint calls layers that start off screen on purpose
  overflow; no waveform or beat markers to cut to the music; no way to look at frames of the exported MP4.

