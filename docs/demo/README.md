# Demo gallery

One recorded session per milestone, M2 to M9. Each section names the script that made its pictures, so you can
run it again after `npm run build`. Everything shown is fictional. The screenshots are from the milestone they
belong to, so the editor in the early ones is plainer than the editor today
([the current look](../design-system/screenshots/editor-1440x900.png)).

The README's live demo is a real Claude Opus 5.5 session filmed in real time, uncut: [live/](live/README.md).

The first real agent session against the server, with its prompt and its tool calls, is in
[m2-claude-code.md](m2-claude-code.md).

## M2: an agent designs through MCP

![A mobile settings screen designed through the MCP server](m2-settings.png)

The screen was made by [`scripts/demo-m2.ts`](../../scripts/demo-m2.ts): a scripted agent session over MCP that
creates the file, applies the design in four batches, is told by the tools that a footnote overflows its frame,
fixes it, and renders the still.

## M3: watch it live

![The editor while an agent lays out a ferry timetable: rose edges on the new layers, one chip per change](m3-2-live.png)

`klein open design.klein` (or the agent's `klein_open_in_editor`) shows the document in a
browser tab that follows the daemon live: each transaction an agent commits is on the canvas within a frame or
two, edged in that agent's tint, with one chip in the lane at the bottom. Pointing at a chip shows what it
touched. The screenshot is from [`scripts/demo-m3.ts`](../../scripts/demo-m3.ts), a scripted agent designing a ferry
timetable poster with the editor open ([recording](m3-live.webm), [after](m3-4-after.png)).

## M4: design by hand in the same tab

A person designs in the same tab: draw frames, shapes, lines, text and images; move, resize and rotate
with handles; edit fill, stroke, effects and text in the properties panel (scrub fields, a colour picker);
rename, reorder and reparent in the layers list; undo and redo. Every action has a key. The person and each
agent stay separate actors: an agent's change that lands in the middle of a drag is kept, and the person's undo
takes back only the person's changes.

![A card drawn by hand beside a panel an agent built, the colour picker open](m4-4-picker.png)

From [`scripts/demo-m4.ts`](../../scripts/demo-m4.ts) ([recording](m4-editing.webm),
[multi-select](m4-2-multi-select.png), [rotate](m4-3-rotate.png),
[layers](m4-5-layers-drag.png), [done](m4-6-done.png)).

## M5: review and comfort

An agent's work can be reviewed. Each chip in the agent lane can be accepted or reverted, in any order;
a revert takes back that change only and lists what it kept because someone changed it later. A chip can show
the document as it was before it. A change that deletes a page waits for the person's answer and the agent is
told plainly when it is refused (View > Ask before destructive changes turns the question off). Designing by
hand got comfortable: type on the canvas (IME and clipboard included), snapping with guides and distances,
align and distribute, auto layout with fixed, hug and fill sizing, copy, paste and duplicate, and a command
palette (Ctrl or Cmd+K).

![An agent asks to delete a page; the person is asked first](m5-7-approval.png)

From [`scripts/demo-m5.ts`](../../scripts/demo-m5.ts) ([recording](m5-review.webm),
[typing](m5-1-typing.png), [snapping](m5-2-snap.png),
[auto layout](m5-3-auto-layout.png), [palette](m5-4-palette.png),
[reverted, with what was kept](m5-5-reverted.png), [before](m5-6-before.png)).

## M6: motion

A document can move. A scene sits beside the pages with a length and a frame rate, and blocks on its
timeline take a layer's property to a value over a span of time, with a curve or a spring. The timeline scrubs
and plays the scene on the canvas; blocks drag, trim and take keys; with Record on, a change at the playhead
becomes a pose there. An agent animates with the same four ops and checks its work with a filmstrip,
`klein_render_image` with `frames`.

![A scene playing: the title has settled, the list is coming in line by line](m6-8-playing-stagger.png)

![The filmstrip an agent asked for: eight frames of the scene with the time under each](m6-7-filmstrip.png)

From [`scripts/demo-m6.ts`](../../scripts/demo-m6.ts) ([recording](m6-motion.webm),
[scrubbing](m6-1-scrub.png), [playing](m6-2-playing.png),
[dragging a block](m6-3-block-drag.png), [a block's properties](m6-4-block-properties.png),
[recording a pose](m6-5-record.png), [an agent's stagger](m6-6-agent-stagger.png)).

## M7: the 3D stage

A scene can hold a 3D stage: a phone, tablet or laptop drawn by Klein whose screen is a frame from
the pages, live, and a camera that moves with blocks like anything else. Change a button on the page and the
phone shows it at once. Select the camera and drag on the scene to turn it; with Record on each drag is a shot.
An agent asks `klein_render_image` with `suggest_camera` for framing, and the same tool paints a stage even with the editor
closed: the daemon starts a headless Chrome for it. Bought device models can replace Klein's own
([docs/devices.md](../devices.md)).

![The second shot of a two-shot camera move, painted by the daemon with the editor closed](m7-7-still-second-shot.png)

From [`scripts/demo-m7.ts`](../../scripts/demo-m7.ts) ([recording](m7-stage.webm),
[the page](m7-1-page.png), [the stage](m7-2-stage.png),
[recoloured live](m7-3-recoloured.png), [the camera](m7-4-camera.png),
[after the move](m7-5-second-shot.png), [first shot, headless](m7-6-still-first-shot.png)).

## M8: video export

![The export dialog part-way through a 1080p60 export: gold progress, a tick per second of the scene](m8-2-progress.png)

From [`scripts/demo-m8.ts`](../../scripts/demo-m8.ts): the M7 phone with its camera move and a title card, exported
from the dialog at 1080p60 ([the dialog](m8-1-export-dialog.png), [done](m8-3-done.png),
[the MP4](m8-export.mp4)). An agent does the same with `klein_export` (`format: "mp4"`) and `klein_job`; from a
shell, `klein export video launch.klein --scene <id> -o launch.mp4`. Encoding on this computer needs the
sidecar: `cargo build --release` (FFmpeg's development packages and libclang), or set `KLEIN_ENCODE`.

## M9: components, variables and code export

![The exported React + Tailwind settings screen in Chrome beside Klein's own render of it](m9-5-export-side-by-side.png)

From [`scripts/demo-m9.ts`](../../scripts/demo-m9.ts): the settings screen rebuilt on two components and nine
variables ([an instance with overrides](m9-1-instance.png), [fields bound to variables](m9-2-binding.png),
[Accent changed once](m9-3-variable-ripple.png), [and on the phone](m9-4-variable-on-phone.png)).
`klein_export` with `format: "react"` writes a frame as React and Tailwind: auto-layout as flex, variables as CSS variables,
components as React components ([the example](m9-export/)). Built in Chrome, every element's box is
within a pixel of Klein's ([`e2e/codegen.spec.ts`](../../e2e/codegen.spec.ts)).
