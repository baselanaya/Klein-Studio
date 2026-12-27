# Changelog

All notable changes to the published packages. Versions follow [Semantic Versioning](https://semver.org).

## 1.0.0 (unreleased)

The first public release.

- `klein-studio`: the `klein` CLI, the MCP server, the browser editor and the Klein skills.
- `@klein-studio/core`: the document model as a library, with types.
- `@klein-studio/encode-<platform>`: the video encoder for Linux x64 and macOS (arm64 and x64),
  installed by `klein-studio` as an optional dependency. Windows uses the browser's WebCodecs encoder.
- The MCP Registry entry `io.github.baselanaya/klein-studio` (`server.json`), a Claude Desktop bundle
  (`klein-studio-1.0.0.mcpb`, a release asset) and a GitHub Action that posts `klein diff` pictures on pull requests.

In M18 (fluency):

- MCP: the daemon starts with `klein mcp`, so the first call answers in about 60 ms; `klein_get_schema` answers
  in a one-line shorthand a quarter smaller; `klein_export` takes `wait_seconds` and a list of times;
  `wait_seconds` goes to 45; a cancelled call stops waiting; a client is the same actor after the daemon
  restarts; two new ops, `mode` and `bind`, make a theme in three ops.
- Editor: a refused call reads as refused, an agent's change never moves your view, an export shows its frame
  count, and the command palette reaches pages, export, settings and the shortcuts list (`?`).

In M19 (the benchmark):

- MCP: `klein_render_image` takes a list of up to 8 targets, a PNG each in one call, and draws each look as large
  as the model keeps (2,576 px, 4,784 squares of 28 px) and no larger. Filmstrips and stills have no strip of
  background along an edge, and a comparison shows dark text on a transparent frame.
- MCP: a `script` op stands among other ops in one call, its answer names what it made, and an error names its
  line. A variant's address reaches inside a nested instance, and `bind` moves one variable's bindings to another.
- MCP: the answer to a changed variable counts what follows it as drawn, through the variables that alias it
  and into instances.
- MCP: `klein_check` judges what a person sees, `intended` marks an issue that is the design, and a later check
  counts the advisories it gave before. Old Lucide icon names draw the icon they became.
- Stage: `suggest_camera` frames the device as built, in the scene's shape, with three more views (`screen`,
  `device-left`, `device-right`); a whole 1440 px page on a laptop shows 1440 x 900 of it.
- Code export: absolute layers, fill items in a column and a nested instance's variants come out where the
  design has them.

In M20 (live collaboration):

- Editor: people on one document see each other live: cursor, selection, page and playhead, and who is here.
  Nothing of it is kept, and no tool reads it.
- CLI: `klein share <file> --listen <addr> --cert <cert.pem> --key <key.pem>` lets one guest edit a document with
  you from their browser, over TLS, while it runs. It prints a link that works once, for 15 minutes. A guest may
  edit, undo, redo and revert that document, and nothing of yours.
- MCP: a read the daemon dropped as it restarted is asked again of the new daemon, so only a write in flight
  answers `daemon-restarted`.
- Daemon: a document's history log is cut back once it passes 64 MiB, so after a restart undo reaches back over
  fewer than 500 changes when they are large.
- MCP: a 3D still the machine cannot paint, as its browser has no WebGL, is refused `no-webgl` with a hint that
  the document is fine. A context lost while painting is refused the same way: it used to give a black stage. A
  video job that fails so says why in its `error`, and `klein_export` with `wait_seconds` carries that `error`.
- Editor: a command chosen in the palette runs even when the palette is opened again at once, and what is typed
  then is kept. Settings, Present and Export open even when asked for again straight after they close.

After M20, from a hard test (one agent, one brief: a design system, pages, a prototype, a video and code):

- Code export: a radial gradient keeps its radius, so a glow is its own size, with a soft edge.
- Code export: an instance that picks a width of a responsive component, as a mobile page's 390 px nav does, is
  exported at that width. A component whose widths would take it past 64 variants keeps its other variants, drawn at
  its first width, and the export says so.
- Code export: a path filled with a gradient is drawn with it, as an SVG gradient. It was black. A solid fill that an
  instance or a state gives the path still wins. A gradient that a variant or a state gives a component's path, or in
  React an instance does, is not drawn, and the export says so.
- Code export: a responsive page exported itself keeps each component in it at the component's own size, and each
  instance in it follows the page at every breakpoint: the variant it picks there, what its overridden layers are
  there, and whether it shows. An instance is written once for each variant it picks, with what its slots hold. A
  component made in the page whose layers a breakpoint changes is drawn as at the widest breakpoint, and the export
  says so.
- Code export: a layer that one instance overrides keeps its variants and its hover and pressed looks in every other
  instance, also through a component that holds it. The instance that overrides it keeps its own look in every state,
  as Klein draws it. When the override covers only part of what a state changes, such as a stroke's width but not its
  colour, the export says the state's change is lost for that instance. A prototype link is not an override, and a
  binding overrides only the properties it binds, so instances with either keep their pressed and disabled looks and
  their variant's colours and sizes. A layer passed on into a nested instance keeps the rest of its look, such as its
  padding, and strokes taken away on some sides are gone.
- Code export: every fill and stroke is drawn, in Klein's order, gradients included. A path draws each of its fills and
  strokes; an image fill is left out, and the export says so. A solid fill or stroke from an instance, a state or a
  breakpoint wins over a path's one gradient. A box, an ellipse or a line whose strokes CSS cannot draw, a gradient or
  several, draws them in an SVG of its own, inside it and under what it holds, at any size it is drawn; a bound width
  or corner follows its variable in every mode. What it holds still blends with what is behind it, and so does what
  instances put in its slots when every instance's content blends; otherwise the export says so. A variant, a state or
  a breakpoint that gives such strokes draws the first solid one, and the export says so; it also says when one
  changes the width or corners of strokes drawn in SVG. An image with such strokes keeps its first solid stroke.
  Markup import leaves the stroke SVG out.
- Code export: an ellipse that is not a circle is drawn as an ellipse. It was a pill.

After M20, from a look at what other tools give agents:

- MCP: `klein_check` on a scene with sound gives each sound's tempo, its beats and its hits in scene seconds, and
  lists the blocks that start just off a beat (within a quarter of a beat, more than a frame off), so an agent can
  time a video to its music without hearing it. The sound is read by the video encoder (`--audio-envelope`).
- Comments: a comment may name the moment it is about (`t`, in seconds of its scene). The editor's timeline shows
  each open one as a pin at its time, and pressing the pin moves the playhead there.

What each milestone built before this release is in [docs/plans/](docs/plans).
