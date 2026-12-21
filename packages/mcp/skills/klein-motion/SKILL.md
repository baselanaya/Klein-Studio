---
name: klein-motion
description: Make motion and launch videos in Klein Studio with scenes, animated blocks, 3D device mockups (phone, tablet, laptop), camera moves, and MP4 or PNG-sequence export. Use when asked to animate a design, make a promo, launch or product video, or put a screen on a device with Klein's klein_* tools.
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
  `{ model: "phone" | "tablet" | "laptop", screen: "<frame id>", position, rotation, finish }`.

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
`front`, `hero-left`, `hero-right`, `top-down` and `close-up`, framing all devices (a device as `target`
frames only it; a number such as `suggest_camera: 0.6` is the part of the frame height to fill). Copy a pose
into the camera: `{ "op": "set", "id": "<camera id>", "props": { "position": [...], "lookAt": [...], "fov": 30 } }`.

**Camera moves.** Two blocks with the same `t0`, `t1` and ease, one on `position` and one on `lookAt`, from
one suggested pose to another. Moves are straight lines, so the middle of a move between two side views frames
tighter than either end: look at the middle frame, and if the device is cut, add a third pose (say `front`) and
split the move into two pairs of blocks back to back. Hold each pose a beat before moving.

**Phone and tablet.** The screen keeps the frame's aspect (phone 0.3 to 0.9 wide per high). A 390 × 844 frame
fits a phone exactly.

**Laptop: mind the crop.** A laptop screen is 1.2 to 2.4 wide per high. A taller frame (a long landing page)
is cropped around its middle, never stretched. Make a dedicated 1440 × 900 frame as the screen: `clip: true`,
layout `"none"`, holding the content (or a `copy` of the page frame) as one child.

**Scrolling a device screen.** In that clipped screen frame, animate the content child's `y` from `0` to
`-(content height - 900)` with an ease such as `{ "cubic": [0.65, 0, 0.35, 1] }`.

**Animating what is on a screen.** Blocks only target layers of their own scene, never a node on a page or
inside an instance. A screen frame on a page shows still; to animate its content, the screen frame must be a
layer of the scene: `copy` the page frame into the scene, place it outside the scene's area (`x: -4000`) so it
does not also draw flat, point the device's `screen` at the copy, and put blocks on the copy's children.
The copy no longer follows the original; say so to the person.

## Look before exporting

- `klein_render_image { doc, target: "<scene id>", frames: 8 }`: a filmstrip, the time under each frame. Use
  `frames: [0.5, 2, 3.5]` for the moments that matter, `columns` to lay it out. It draws the 3D stage.
- `klein_render_image { doc, target: "<scene id>", t: 2.5 }`: one moment, larger.
- Check: is every device framed at every key time, does the text clear the device, does the motion read in
  order? Fix with one apply and look again.
- `klein_check { doc, target: "<scene id>" }` judges overlap among layers shown at the same moment and flags a
  scene over the 120 s export limit (`export-limit`).

## Export

1. `klein_export { doc, format: "mp4", target: "<scene id>", save_as: "launch.mp4" }` starts a job and returns
   its `job` id. `codec: "hevc"` or `"av1"` where the encoder has them (default h264); `scale: 0.5` for a quick
   draft. `format: "png-seq"` writes a folder of frames for a compositor and needs no encoder.
2. Wait with `klein_job { id: "<job id>", wait_seconds: 25 }`: it answers when the job ends or after 25 s. Call
   it again while `state` is `queued` or `running`. Never poll without `wait_seconds` and never sleep in a shell.
3. When `state` is `done`, report `path`, `bytes` and `duration`. On `failed`, read `error`.
   `klein_job { id: "<job id>", cancel: true }` stops it and leaves no file.

One export per document at a time: a second is refused as `busy`, naming the running job; wait for it.
Clients with MCP Tasks get the export as a task instead of a job id.
