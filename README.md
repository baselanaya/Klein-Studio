# Klein Studio

A design tool that agents can drive. A design is a `.klein` file in your repository: plain JSON, one node per
line, so it diffs and merges like code. Agents edit it through an MCP server with atomic, undoable transactions,
check their own work with lint and rendered stills, and never need an editor open. MIT licensed.

![A mobile settings screen designed through the MCP server](docs/demo/m2-settings.png)

The screen above was made by [`scripts/demo-m2.ts`](scripts/demo-m2.ts): a scripted agent session over MCP that
creates the file, applies the design in four batches, is told by the tools that a footnote overflows its frame,
fixes it, and renders the still.

![The editor while an agent lays out a ferry timetable: rose edges on the new layers, one chip per change](docs/demo/m3-2-live.png)

And you can watch. `klein open design.klein` (or the agent's `klein_open_in_editor`) shows the document in a
browser tab that follows the daemon live: each transaction an agent commits is on the canvas within a frame or
two, edged in that agent's tint, with one chip in the lane at the bottom. Pointing at a chip shows what it
touched. The screenshot is from [`scripts/demo-m3.ts`](scripts/demo-m3.ts), a scripted agent designing a ferry
timetable poster with the editor open ([recording](docs/demo/m3-live.gif), [after](docs/demo/m3-4-after.png)).

Since M4 a person designs in the same tab: draw frames, shapes, lines, text and images; move, resize and rotate
with handles; edit fill, stroke, effects and text in the properties panel (scrub fields, a colour picker);
rename, reorder and reparent in the layers list; undo and redo. Every action has a key. The person and each
agent stay separate actors: an agent's change that lands in the middle of a drag is kept, and the person's undo
takes back only the person's changes.

![A card drawn by hand beside a panel an agent built, the colour picker open](docs/demo/m4-4-picker.png)

From [`scripts/demo-m4.ts`](scripts/demo-m4.ts) ([recording](docs/demo/m4-editing.webm),
[multi-select](docs/demo/m4-2-multi-select.png), [rotate](docs/demo/m4-3-rotate.png),
[layers](docs/demo/m4-5-layers-drag.png), [done](docs/demo/m4-6-done.png)).

Since M5 an agent's work can be reviewed. Each chip in the agent lane can be accepted or reverted, in any order;
a revert takes back that change only and lists what it kept because someone changed it later. A chip can show
the document as it was before it. A change that deletes a page waits for the person's answer and the agent is
told plainly when it is refused (View > Ask before destructive changes turns the question off). Designing by
hand got comfortable: type on the canvas (IME and clipboard included), snapping with guides and distances,
align and distribute, auto layout with fixed, hug and fill sizing, copy, paste and duplicate, and a command
palette (Ctrl or Cmd+K).

![An agent asks to delete a page; the person is asked first](docs/demo/m5-7-approval.png)

From [`scripts/demo-m5.ts`](scripts/demo-m5.ts) ([recording](docs/demo/m5-review.webm),
[typing](docs/demo/m5-1-typing.png), [snapping](docs/demo/m5-2-snap.png),
[auto layout](docs/demo/m5-3-auto-layout.png), [palette](docs/demo/m5-4-palette.png),
[reverted, with what was kept](docs/demo/m5-5-reverted.png), [before](docs/demo/m5-6-before.png)).

Since M6 a document can move. A scene sits beside the pages with a length and a frame rate, and blocks on its
timeline take a layer's property to a value over a span of time, with a curve or a spring. The timeline scrubs
and plays the scene on the canvas; blocks drag, trim and take keys; with Record on, a change at the playhead
becomes a pose there. An agent animates with the same four ops and checks its work with a filmstrip,
`klein_render_image` with `frames`.

![A scene playing: the title has settled, the list is coming in line by line](docs/demo/m6-8-playing-stagger.png)

![The filmstrip an agent asked for: eight frames of the scene with the time under each](docs/demo/m6-7-filmstrip.png)

From [`scripts/demo-m6.ts`](scripts/demo-m6.ts) ([recording](docs/demo/m6-motion.webm),
[scrubbing](docs/demo/m6-1-scrub.png), [playing](docs/demo/m6-2-playing.png),
[dragging a block](docs/demo/m6-3-block-drag.png), [a block's properties](docs/demo/m6-4-block-properties.png),
[recording a pose](docs/demo/m6-5-record.png), [an agent's stagger](docs/demo/m6-6-agent-stagger.png)).

Since M7 a scene can hold a 3D stage: a phone, tablet or laptop drawn by Klein whose screen is a frame from
the pages, live, and a camera that moves with blocks like anything else. Change a button on the page and the
phone shows it at once. Select the camera and drag on the scene to turn it; with Record on each drag is a shot.
An agent asks `klein_render_image` with `suggest_camera` for framing, and the same tool paints a stage even with the editor
closed: the daemon starts a headless Chrome for it. Bought device models can replace Klein's own
([docs/devices.md](docs/devices.md)).

![The second shot of a two-shot camera move, painted by the daemon with the editor closed](docs/demo/m7-7-still-second-shot.png)

From [`scripts/demo-m7.ts`](scripts/demo-m7.ts) ([recording](docs/demo/m7-stage.webm),
[the page](docs/demo/m7-1-page.png), [the stage](docs/demo/m7-2-stage.png),
[recoloured live](docs/demo/m7-3-recoloured.png), [the camera](docs/demo/m7-4-camera.png),
[after the move](docs/demo/m7-5-second-shot.png), [first shot, headless](docs/demo/m7-6-still-first-shot.png)).

### Video export (M8)

![The export dialog part-way through a 1080p60 export: gold progress, a tick per second of the scene](docs/demo/m8-2-progress.png)

From [`scripts/demo-m8.ts`](scripts/demo-m8.ts): the M7 phone with its camera move and a title card, exported
from the dialog at 1080p60 ([the dialog](docs/demo/m8-1-export-dialog.png), [done](docs/demo/m8-3-done.png),
[the MP4](docs/demo/m8-export.mp4)). An agent does the same with `klein_export` (`format: "mp4"`) and `klein_job`; from a
shell, `klein export video launch.klein --scene <id> -o launch.mp4`. Encoding on this computer needs the
sidecar: `cargo build --release` (FFmpeg's development packages and libclang), or set `KLEIN_ENCODE`.

### Components, variables and code export (M9)

![The exported React + Tailwind settings screen in Chrome beside Klein's own render of it](docs/demo/m9-5-export-side-by-side.png)

From [`scripts/demo-m9.ts`](scripts/demo-m9.ts): the settings screen rebuilt on two components and nine
variables ([an instance with overrides](docs/demo/m9-1-instance.png), [fields bound to variables](docs/demo/m9-2-binding.png),
[Accent changed once](docs/demo/m9-3-variable-ripple.png), [and on the phone](docs/demo/m9-4-variable-on-phone.png)).
`klein_export` with `format: "react"` writes a frame as React and Tailwind: auto-layout as flex, variables as CSS variables,
components as React components ([the example](docs/demo/m9-export/)). Built in Chrome, every element's box is
within a pixel of Klein's (`e2e/codegen.spec.ts`).

Status: milestones M0 to M14 are done. M0 to M9 are in the
[roadmap](docs/roadmap.md), later ones in the [v1 plan](docs/plans/v1-product.md) (document core, headless rendering,
daemon and MCP server, the live viewer, direct manipulation, review and comfort, motion, the 3D stage, video
export, components and code export).
Nothing is published to npm yet.

## Try it

Needs Node 22.18 or later.

```bash
npm ci
npm run check                 # lint, types, tests
npm run build                 # packages/mcp/dist/cli.mjs, the `klein` command

node packages/mcp/dist/cli.mjs new app.klein
node packages/mcp/dist/cli.mjs render fixtures/stills/card.klein --node main -o card.png
node scripts/demo-m2.ts       # the agent session that drew the picture above
```

| Command | What it does |
|---|---|
| `klein new <file>` | a new document with one page |
| `klein validate <file>` | checks a file against the format; lists every problem with its path |
| `klein apply <file> <tx.json> [--dry-run]` | applies one transaction of ops |
| `klein render <file> --node <id> -o out.png` | draws a page or a node to PNG or SVG, with no browser |
| `klein check <file> [--node <id>]` | lint: overflow, clipped text, overlapping text, missing fonts and assets |
| `klein diff a.klein b.klein [-o diff.png] [--node <id>]` | compares the two pictures of a node (default: the first page): before, after and a heat map, and the changed boxes; exits 1 when they differ, for CI |
| `klein mcp` | the MCP server, on stdio |
| `klein skill install [--dir <path>] [--force]` | copies the Klein skills (`klein-design`, `klein-motion`, `klein-review`) into `~/.claude/skills/` for Claude Code; refuses to overwrite a different skill of the same name unless `--force` |
| `klein daemon` | the background process that owns open documents; `klein mcp` starts it |
| `klein doctor` | checks Node, Chrome and its WebGL2, `klein-encode` and its encoders, fonts and the daemon's folder and port; prints a fix for each missing piece and exits 1 if one is missing |

### Your settings

The editor keeps your accent (ultramarine, teal, azure or violet) and canvas backdrop (dark, black or grey) in
`editor.json` in your config directory: `$XDG_CONFIG_HOME/klein`, else `~/.config/klein`;
`~/Library/Application Support/klein` on macOS; `%APPDATA%\klein` on Windows. `KLEIN_CONFIG_DIR` overrides it.
Pick them with "Settings" in the command palette (`Ctrl K`) or the View menu. No document holds them. The daemon
reads and writes the file for the editor tab only, behind the tab's own checks, and keeps keys it does not know. A
file over 64 kB, or one that is not JSON, gives you the defaults and a notice; the next save keeps it as
`editor.json.bad`.

**Shortcuts.** Settings lists every command with its key. Choose a key's button and press the new key (Escape
cancels); Reset puts one back, Reset all puts every one back. A key another command already has is refused with
that command's name, and so are the browser's own keys (`Ctrl W`, `T`, `N`, `Q`, `R`, `F5` and the rest) and
the keys for moving around (Tab, Escape, Enter, Space, the arrows, Page Up and Down). The file keeps only what you
changed, as `"keys": { "tool-rect": "J", "tool-hand": null }` (`null`: no key); a hand-edited conflict puts
the keys back to the defaults with a notice. Ctrl also means Cmd.

**Layouts.** Drag the edge of the layers, the properties or the timeline to resize it; double-click the edge, or
press Enter on it, to fold the panel away and back (a folded timeline keeps its play controls). From the keyboard,
Tab reaches the edges after the panels: the arrows move one 16 px (64 with Shift), Home and End go to the least
and most. Three presets, in Settings or the palette ("Layout: Design", "Motion", "Review"), which you can give
keys: Design is the default; Motion makes the timeline taller and the layers narrower; Review folds the layers
and the timeline and leaves the canvas, the agent lane and narrow properties. The file keeps
`"layout": { "left": { "size": 248, "collapsed": false }, "right": …, "timeline": … }`; a size out of range is
brought within it, and a layout that cannot be read goes back to Design with a notice.

## Connect an agent

The server speaks MCP over stdio and must be started **in your project folder**: that folder is the only place it
will read or write. Build first (`npm run build`), then point the client at the built file.

**Claude Code**, from the project folder:

```bash
claude mcp add klein -- node /absolute/path/to/Klein-Studio/packages/mcp/dist/cli.mjs mcp
```

or copy [`.mcp.json.example`](.mcp.json.example) to `.mcp.json` in the project and fix the path.

**Codex CLI**:

```bash
codex mcp add klein -- node /absolute/path/to/Klein-Studio/packages/mcp/dist/cli.mjs mcp
```

or in `~/.codex/config.toml`:

```toml
[mcp_servers.klein]
command = "node"
args = ["/absolute/path/to/Klein-Studio/packages/mcp/dist/cli.mjs", "mcp"]
```

Once the package is published, the command becomes `npx -y klein-studio@0.1 mcp` in each of these.

**Over HTTP**, for clients that take a URL: `klein serve --http` in the project folder serves the same tools
(and `--as`, `--tools`, `--root` as `klein mcp` takes them) as MCP Streamable HTTP on `127.0.0.1`, at an
OS-chosen port or `--port <n>`. It prints the URL and the path of a private file that holds the bearer token, never
the token itself, and the line to add it to Claude Code:

```bash
export KLEIN_TOKEN="$(cat <token file>)"   # a builtin: the token is in no process's arguments
claude mcp add --transport http klein http://127.0.0.1:<port>/mcp --header 'Authorization: Bearer ${KLEIN_TOKEN}'
```

Other clients take the same URL and an `Authorization: Bearer <token>` header in their config. Each server makes a
fresh token when it starts (`http-<port>.token` beside the daemon's discovery file) and removes it when it stops,
so add the client again after a restart. `--listen <addr> --cert <cert.pem> --key <key.pem>` serves another
address, over TLS only, for a remote agent reaching your machine through your own tunnel; it still needs the token.

Then ask for something: *"Create design/settings.klein and design a mobile settings screen in it. Check your work
and show me a still."*

### The tools

| Tool | |
|---|---|
| `klein_list_documents`, `klein_create_document` | find and make `.klein` files; `from: "brand.klein"` starts one with a brand kit's variables, styles, components, fonts and logos; `template: "launch-kit"` starts from a whole template |
| `klein_get_outline`, `klein_get_nodes`, `klein_find_nodes` | read the tree, paginated and bounded |
| `klein_get_schema` | properties, defaults and layout rules, generated from the same table that validates files |
| `klein_apply` | the only way to change a document: one atomic batch of `create`, `set`, `move`, `copy`, `delete`, with dry run, lint of what it touched and an optional still |
| `klein_check`, `klein_render_image` | measure and look; with `brand` rules on the document root (a palette, type sizes and weights, a grid, a contrast level), lint reports `brand-colour`, `brand-type`, `brand-grid` and `brand-contrast`, the lane marks a change that adds them, and a persona may deny it |
| `klein_get_history`, `klein_revert` | undo your own steps without touching anyone else's later work, or return to a revision |
| `klein_import_asset` | register an image |
| `klein_export`, `klein_job` | export a still, code, Lottie, a video or a replay to `klein-out/`; follow or cancel a long export |
| `klein_open_in_editor`, `klein_get_editor_state` | show a document in the person's browser; ask what they have selected and where they are looking |

**Branches.** An agent forks a document with `{"op":"branch","name":"dark"}` and then names the branch as
`app.klein#dark` in any call: reads, applies, renders, exports and reverts see only that branch, while the file and
main stay as they were. Several agents can each work their own branch at once. `{"op":"merge","branch":"dark"}`
brings a branch into main as one transaction; a property both sides changed is listed in `conflicts` and kept as
main has it unless `"prefer":"theirs"`. In the editor, the branch menu in the header shows up to four branches
side by side, each with a Merge button that lists its conflicts; Undo takes a merge back.

**Templates.** `klein_create_document` with `template:` copies a whole starting file under new ids: `mobile-app`
(a plan screen, a list screen and the plan in dark mode), `landing` (a 1440 page with its 390 phone width as one
responsive set), `launch-video` (a phone on the stage, the title in by lines, an end card, a calmer scene for
reduced motion, and an empty `Music slot`), `social-square` and `social-story` (posts at 1080 by 1080 and 1080 by
1920), `design-system` (colours in light and dark, type, components with variants, the logo, and brand rules) and
`launch-kit` (all of it in one file: the design system, the screens, a stage with two phones and the launch video).
All of them are one fictional product, Tessel, a meal planner for a household. They pass `klein_check` with no
issue and are made by `scripts/make-templates.ts`, so change the script and run it rather than editing the files.
To give a video its music, import a track and set it on the slot: `klein_import_asset` a WAV or MP3, then
`{"op":"set","id":"<Music slot id>","props":{"asset":"<hash>"}}`. Until then the slot is silent and every export
format takes the scene.

All sixteen definitions together are under 5,000 tokens, and no answer exceeds 20,000. The design is in
[docs/mcp.md](docs/mcp.md).

## What an agent can and cannot touch

- Paths are resolved to real paths and must be inside the folder `klein mcp` was started in. A symlink that leaves
  it is refused. The home directory and `/` are refused as workspaces.
- Nothing is read or written through a name that starts with a dot (`.git`, `.claude`, `.env`, …).
- Tools write three things only: `.klein` documents, the `.assets` folder beside a document, and files in
  `klein-out/`. Imported assets must be real PNG, JPEG or WebP images, checked by their bytes.
- A connection works as a persona, fixed when it connects: `klein mcp --as reviewer` (read, render, comment),
  `designer` (everything but deleting pages and components), `exporter` (read and export) or `full` (the
  default). `klein.agents.json` in the workspace may narrow them or add others, each with its tools, what it may
  change, and whether a deleted page or a restored revision asks you or is refused (a file there never widens a
  persona or relaxes an approval, since a cloned repository can carry one)
  ([docs/mcp.md](docs/mcp.md) §6). "Asks you" asks in the editor, or with no editor open, in your MCP client if it
  can ask (elicitation); a client that cannot ask lets it go ahead. Nothing an agent sends can change its persona,
  and no Klein tool writes that file. Out of scope: an agent with a shell can edit any file you can, that one
  included.
- The `script` op runs an agent's JavaScript in QuickJS (WebAssembly) in a worker thread, with no access to
  Node, files, the network or the clock: it reads the frame it was given and returns ops, at most 2,000, within
  2 s and 64 MB. Those ops are checked and applied like any others, change only that frame, and are one
  transaction you can revert; the lane shows the source. `reviewer` and `exporter` cannot run scripts, and
  `"script": false` in `klein.agents.json` takes them from any persona
  ([docs/security/script-op.md](docs/security/script-op.md)).
- The daemon listens on loopback only. Its discovery file is private to your user (mode `0600` in a `0700`
  directory); a front end and the daemon prove to each other that they know its secret without sending it.
- `klein serve --http` answers only on `127.0.0.1` unless `--listen` names an address, which needs TLS. Every
  request needs the token (compared in constant time), must name `127.0.0.1` or `localhost` as its host (so a DNS
  name that resolves to your machine is refused), and must not come from a web page of another origin; a body over
  256 kB is refused. The token names the persona: whoever holds the reviewer's token is a reviewer. Every client
  of one server is one agent to the daemon, so they share its leases and undo history.
- The editor is served by the daemon on `127.0.0.1` only. A browser tab gets in with a one-time code (60 seconds,
  one use) that it trades for an `HttpOnly`, `SameSite=Strict` session cookie; the agent never sees the code or
  the port. Every request and WebSocket upgrade must name the daemon's own host (so a DNS name that resolves to
  your machine is refused) and come from the editor's own origin (so a page on another site, or on another local
  port, cannot connect even though your browser holds the cookie). The page runs under a Content-Security-Policy
  with no inline script, no `eval` and no other origin, and cannot be framed. A signed-in tab works on the one
  document it shows, as you: it can edit, undo, redo and revert it, answer the agent's requests for approval on it,
  and run its exports. It cannot act as an agent, call any other tool, or touch another document.
- A file changed by something else (a `git checkout`, another editor) is never overwritten: the daemon reloads
  it, and if it had an unsaved edit it writes that beside the file as `<name>.conflict.klein`.

## Layout of the repository

```
packages/core     the document: schema, ops, sessions and undo, layout, evaluate, lint. Pure TypeScript.
packages/render   resolved scene to pixels (CanvasKit) or SVG; bundled fonts
packages/host     Node: asset store, stills, path sandbox, workspace, daemon, the MCP tool table
packages/mcp      the `klein` CLI and MCP server (published as klein-studio)
packages/tokens   the design system's tokens
apps/editor       the browser editor: React shell, CanvasKit canvas, a replica fed by the daemon
e2e/              Playwright: real Chrome and a scripted MCP agent against a daemon of the test's own
docs/             product, architecture, MCP design, roadmap, plans
fixtures/         documents, golden stills, evaluation questions
```

Words such as *frame*, *transaction* and *still* have one meaning each: see [GLOSSARY.md](GLOSSARY.md).
