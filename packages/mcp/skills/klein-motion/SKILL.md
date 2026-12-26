---
name: klein-motion
description: Make motion and launch videos in Klein Studio with scenes, animated blocks, 3D device mockups (phone, tablet, laptop), camera moves, and MP4, WebM, GIF, PNG-sequence or Lottie export. Use when asked to animate a design, make a promo, launch or product video, or put a screen on a device with Klein's klein_* tools.
---

# Motion and video with Klein

Read the reference once: `klein://docs/motion`, `klein://docs/devices`, `klein://docs/camera` and
`klein://docs/export` (or `klein_get_schema { topic: "motion" }` and the other topics where the client has no
resources). Times are seconds; 3D units are centimetres and degrees.

## The structure

- A **scene** is a child of the document: `{ w: 1920, h: 1080, duration: 12, fps: 60, background: "#0B0B0F" }`.
  It holds 2D layers (as a page does), **blocks**, and at most one **stage**.
- A **block** animates one property of one layer of its own scene:
  `{ target, prop, from?, to, t0, t1, ease }`. Without `from` it starts from the value at `t0`; after `t1` it
  holds `to`. A later block on the same property takes over at its `t0`; blocks never blend.
- A **stage** holds one **camera** and the **devices**. A device is
  `{ model: "phone" | "tablet" | "laptop", screen: "<frame id>", position, rotation, finish }`. `asset: "<id>"`
  draws a glTF model the person installed (docs/devices.md) instead; the drawn model stands in if it is missing.

Build the whole skeleton (scene, stage, camera, device, title layers, blocks) in one `klein_apply` with
`$ref`s; blocks can name `$ref`s as `target`.

## Recipes

**Entrance and stagger.** Opacity 0 → 1 and y 24 → 0 over 0.5 s with `{ "spring": { "bounce": 0 } }`. For a list,
one op writes the pair for each item, 0.06 s apart:

```json
{ "op": "stagger", "children_of": "$list", "start": 0.4 }
```

`targets: [ids]` names the layers instead. `children_of` a text splits it into its lines, or its letters with
`"by": "character"`. `prop`, `from`, `to`, `step`, `length` and `ease` change what moves and how. One layer alone:

```json
{ "op": "create", "kind": "block", "at": { "parent": "$scene" },
  "props": { "target": "$title", "prop": "opacity", "from": 0, "to": 1, "t0": 0.2, "t1": 0.7,
             "ease": { "spring": { "bounce": 0 } } } }
```

In an auto-layout frame, a block on x or y moves the child by its value minus the rest value.

**Camera poses: never by hand.** Ask for them:
`klein_render_image { doc, target: "<scene id>", suggest_camera: true }` returns `cameras` for the views
`front`, `hero-left`, `hero-right` and `top-down` (the whole device in the middle), `screen` (the screen face on),
`close-up` (the top half of the screen at the picture's full height: a laptop's sides are cut), and `device-left` and `device-right` (the device at an angle in that half,
turned to the other half, which is left for a headline). They frame all devices in the scene's shape (a device as
`target` frames only it; a number such as `suggest_camera: 0.6` is the part of the frame height to fill). Copy a
pose into the camera: `{ "op": "set", "id": "<camera id>", "props": { "position": [...], "lookAt": [...], "fov": 30 } }`.

**Camera moves.** A block on `position` from one suggested pose to another. Between two views of the same
subject, orbit: `"orbit": { "around": <the poses' lookAt> }` keeps the distance, where a straight line would pass
too close and cut the device. `"degrees": 360` circles all the way round. For a flight past several points, give
`"through": [[x, y, z], ...]`: a smooth curve through each. If the poses' `lookAt` differ, add a block on
`lookAt` with the same `t0`, `t1` and ease. `roll` (degrees) tilts the horizon for energy; keep it under 10.
Hold each pose a beat before moving.

**Presets.** Depth of field, on the camera: soft `{ "aperture": 0.3 }`, product hero `{ "aperture": 0.6 }`,
dreamy `{ "aperture": 1 }`; `focus` 0 keeps the lookAt sharp. Bloom, on the stage: off `0` for UI to read
exactly, subtle `0.2` (the default), glow `0.6` for a dark scene with a bright screen.

**Screen shapes.** The screen keeps the frame's shape, wide per high: phone 0.3 to 0.9, tablet 0.5 to 2, laptop
1.2 to 2.4. A 390 × 844 frame fits a phone exactly and a 1440 × 900 frame a laptop. A taller frame (a whole
landing page) is a page: the screen takes the model's usual shape (phone 390 × 844, tablet 3:4, laptop 16:10)
at the page's full width, and the page is cropped, never stretched. A 1440 px page on a laptop shows 1440 × 900
px of it: its middle, or from the device's `scroll` (pixels down the frame) on.

**Scrolling a device screen.** Animate the device's `scroll` with a block from `0` to `content height - 900`
(for a 1440-wide page on a laptop), with an ease such as `{ "cubic": [0.65, 0, 0.35, 1] }`. Give `from`.

**The stage and 2D layers.** Every 2D layer of the scene draws over the stage, whatever the order: a full-frame
backdrop hides the devices. The scene's `background` colour and the stage's `environment` are what is behind
them. Put titles and captions over the stage, in the half a `device-left` or `device-right` pose leaves empty.

**Animating what is on a screen.** Point the device at the real page frame and put the blocks in the scene:
a block may target any layer on a frame a device of its scene shows, and a layer inside an instance by its
address (`instance/…/layer`, as `set` takes it). The video moves them; the page itself stays as it is, and an
edit to the page shows in the video.

## Look before exporting

- `klein_render_image { doc, target: "<scene id>", frames: 8 }`: a filmstrip, the time under each frame. Use
  `frames: [0.5, 2, 3.5]` for the moments that matter, `columns` to lay it out. It draws the 3D stage.
- `klein_render_image { doc, target: "<scene id>", t: 2.5 }`: one moment, larger.
- Check: is every device framed at every key time, does the text clear the device, does the motion read in
  order? Fix with one apply and look again.
- `klein_check { doc, target: "<scene id>" }` judges overlap among layers shown at the same moment and flags a
  scene over the 120 s export limit (`export-limit`).

## Export

1. `klein_export { doc, format: "mp4", target: "<scene id>", save_as: "launch.mp4", wait_seconds: 45 }` starts a
   job, waits for it and returns its `job` id and `state`: a short export is `done` in this one call.
   `codec: "hevc"` or `"av1"` where the encoder has them (default h264); `scale: 0.5` for a quick draft. `format: "webm"` keeps a transparent background (VP9) for overlays; `format: "gif"` makes one palette for
   the whole scene, at most 50 fps, no sound. `format: "png-seq"` writes a folder of frames for a compositor and
   needs no encoder.
2. While `state` is `queued` or `running`, wait with `klein_job { id: "<job id>", wait_seconds: 45 }`: it answers
   when the job ends or after 45 s. Never poll without `wait_seconds` and never sleep in a shell.
3. When `state` is `done`, report `path`, `bytes` and `duration`. On `failed`, read `error`.
   `klein_job { id: "<job id>", cancel: true }` stops it and leaves no file.

Sound: import the file with `klein_import_asset` (WAV, MP3, FLAC, OGG or M4A, up to 10 minutes; it answers
`seconds`), then create an `audio` in the scene: `{ asset, start: 2, in: 0.5, gain: -6, fadeOut: 1 }`. `start` is
where it plays in the scene, `in` and `out` trim the file. Every audio in the scene is mixed into the MP4.
To time motion to music, `klein_check` the scene: it answers each sound's `bpm`, `beats` and `hits` in scene
seconds, and `off_beat` lists blocks that start just off a beat. Start a block's `t0` on a beat or a hit.

Footage: import an MP4, MOV or WebM the same way, then create a `video` in the scene:
`{ asset, x: 0, y: 0, w: 1920, h: 1080, fit: "cover", start: 1, in: 4, out: 7 }` shows seconds 4 to 7 of the file
from 1 s in the scene, frame by frame. For its sound, add an `audio` with the same `asset`, `start`, `in` and `out`.

Lottie: `klein_export { format: "lottie", target: "<scene id>", save_as: "intro.json" }` writes a 2D scene for
lottie-web and the app players, text as outlines. What it leaves out (the 3D stage, sound, clips, blur, shadows)
comes back in `warnings`.

Replay: `klein_export { format: "replay", target: "<frame id>", save_as: "build.mp4", t: 0.5 }` films how this
session built the frame, one captioned step per transaction, with `build.vtt` beside it. `revs: [from, to]` picks
the part of the session; `klein_get_history` gives the revisions.

Motion as code: `klein_export { format: "react" | "html", target: "<scene id>", motion: "css" | "waapi" |
"framer-motion" }` writes the scene as a page that plays its blocks (framer-motion is React only). What a page cannot
play (the 3D stage, a blur) comes back in `warnings`.

One export per document at a time: a second is refused as `busy`, naming the running job; wait for it.
Clients with MCP Tasks get the export as a task instead of a job id.
