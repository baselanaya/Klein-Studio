# Klein: product

Status: proposal, 2026-12-16. Nothing here is approved until the owner signs off (see "Open questions" at the end).
Sources are listed in [research.md](research.md) and cited as `[R-n]`. Anything not read in a source is marked **(inference)**.

## 1. Positioning

**Klein is a local-first design and motion canvas with an open file format that AI coding agents can drive: design
your screens, then turn the same file into a launch video, on any OS, with no cloud.**

The name is used as a working title. It must not borrow Figma's or Raylight's names, branding, UI layouts or copy
(see [risks.md](risks.md), R9).

### What the owner asked for, and how this plan reads it

Said by the owner: Klein should be a Figma replacement, better than Raylight, with MCP support so agents can use the
app, plus features that make it much more attractive; a portfolio project built to production standard; solo developer.

Assumptions this plan adds (correct them if wrong):

- "Figma replacement" means *for the target users below, on new projects*, not feature parity. One person cannot
  rebuild Figma. Klein replaces the part of Figma a developer or design engineer uses to design and hand off product
  screens. It does not bring existing Figma work across at launch (SVG import is v1), and it has no pen tool,
  variants or text styles at launch. The honest launch claim is "a design tool you can use instead of Figma when
  you start a project with an agent", and the site should say that.
- "Better than Raylight" means better *on purpose* (local, open, agent-first, every OS, no credits), not on feature count.
- The portfolio audience is engineers and hiring managers, so engineering quality that can be shown (tests, a clean core,
  a working agent loop, a live demo) is worth more than breadth.

## 2. Target users

| User | Job to be done | Why current tools fail them |
|---|---|---|
| Solo developer or indie founder who works with Claude Code, Codex or Cursor | Design a few screens, keep them in the repo, get code out, cut a launch video | Figma's write-capable MCP is remote-only, seat-gated and client-gated [R-F7, R-F9]; Raylight's MCP is remote, needs an account and works through a live editor tab [R-C1] |
| Design engineer in a small team | Keep design and code in one review flow | `.fig` is an undocumented binary [R-F15]; no design diffs in pull requests |
| Linux user | A design tool that runs natively and offline | Figma has no official Linux app and no offline mode [R-F14, R-F16]; motion and mockup tools are Mac or browser (inference) [R-C12] |
| AI agent (as a user) | Read a design cheaply, edit it safely, see the result | Figma responses overflow context (351k tokens against a 25k cap) [R-F10]; writes are imperative plugin scripts [R-F7]; Pencil batches are capped near 25 ops with cryptic rollback errors [R-C3] |

Not the target: large design teams, design-system organisations, illustrators, motion designers who need After Effects depth.

## 3. Why Klein is better for these users

### Versus Figma

| Figma today | Klein |
|---|---|
| Cloud document, undocumented binary format [R-F15] | One JSON file (`.klein`) in your repo, published schema, diffable in git |
| No offline mode; about 2 GB per-tab memory ceiling [R-F13, R-F14] | Works with no network; the document is a local file |
| No Linux desktop app [R-F16] | Linux, Windows and macOS from one build |
| MCP: desktop server is read-only and needs a paid Dev/Full seat; write needs the remote server, a Full seat and a catalogued client; read calls are rate-limited per seat [R-F5 to R-F9] | Local stdio MCP, no account, no seat, no rate limit, read and write |
| Agent writes by running Plugin-API JavaScript [R-F7] | Agent writes a declarative, validated batch of ops with dry-run, diff and undo |
| Static design; video is a different tool | The same document has a timeline and a 3D stage |

What Figma keeps: vector networks, mature components and variants, plugins, real-time multiplayer at scale, prototyping,
FigJam, the ecosystem. Klein does not compete there.

### Versus Raylight

| Raylight today | Klein |
|---|---|
| Cloud project; MCP is remote HTTP with OAuth and every edit runs through a live editor tab [R-C1] | Local file; agent works headless on the file or attaches to the open editor |
| Cloud export from MCP needs a paid plan; the free tier's exports carry a badge; AI audio is credit-priced [R-C2] | Local render, no credits, no badge |
| Capture app is Mac-only (docs/research/first-study.md §1) | Linux first-class |
| Screens are HTML/CSS [R-C1] | Screens are design nodes with auto-layout, components and code export |

What Raylight keeps at launch: more polished devices and motion presets (Klein's devices are generic procedural
models until glTF import in v1, and on the axis viewers judge first, the look of the video, Klein starts behind),
AI voice and music, capture app, hosted share pages, live multiplayer, templates
marketplace, After Effects import. These are cut or deferred below.

## 4. Scope rule

A feature is in the launch only if the demo in section 7 needs it. Everything else is `v1` (the three months after
launch) or `later` (unscheduled). Tags:

- **MVP**: in the portfolio launch (roadmap M0 to M10).
- **v1**: next, after launch.
- **later**: not scheduled; listed so the cut is deliberate.
- **cut**: will not be built; reason given.

As of 2026-12-18 the launch is M17 of [plans/v1-product.md](plans/v1-product.md). An MVP row that M0 to M9 did
not fully build names the milestone that delivers the rest, e.g. "MVP (part); M13".

## 5. Feature list

### Design canvas
| Feature | Tag |
|---|---|
| Infinite canvas, pan/zoom, pages | MVP |
| Frames, rectangle, ellipse, line, text, image, group | MVP |
| Select, move, resize, rotate, multi-select, marquee | MVP |
| Snapping and smart guides, distance readouts | MVP |
| Layers tree, properties panel, colour picker | MVP |
| Fills (solid, linear, radial, image), strokes, radius, shadow, blur, opacity | MVP |
| Undo and redo per actor, full keyboard control, command palette | MVP |
| Rulers and layout grids | v1 |
| Blend modes, masks | v1 |
| Comments on canvas | later |

### Vector
| Feature | Tag |
|---|---|
| Path nodes (SVG path data, transform, style) | MVP |
| Pen tool with Bézier editing | v1 |
| Boolean operations (Skia PathOps) | v1 |
| Vector networks (Figma's graph model [R-F3]) | cut: large effort, small value for UI screens |

### Layout
| Feature | Tag |
|---|---|
| Auto-layout: row/column, gap, padding, main and cross alignment | MVP |
| Sizing per axis: fixed, hug, fill; absolute children | MVP |
| Wrap, min/max size | v1 |
| Constraints (pin left/right/centre/scale) for non-auto-layout frames | v1 |
| Grid layout | later |
| Layout lint: overflow, clipped text, overlap, off-grid values | MVP |

### Components and design system
| Feature | Tag |
|---|---|
| Components and instances with property overrides | MVP |
| Variables: colour, number, string; bound to any property | MVP (part: colour and number, bound to fills, strokes, radius, size, gap and padding); strings, modes and opacity, shadow and gradient bindings: M12 |
| Variable modes (light/dark) | v1 |
| Variants and component properties | v1 |
| Text and effect styles | v1 |
| Shared libraries across files | later |
| Token import/export (DTCG JSON) | v1 |

### Prototyping
| Feature | Tag |
|---|---|
| Click-through links between frames with transitions, playable in the editor | v1 |
| Interactive components, conditions, variables in prototypes | cut: the timeline covers the demo use; code is the real prototype |

### Code and dev handoff
| Feature | Tag |
|---|---|
| Export a frame to React + Tailwind (auto-layout maps to flex) | MVP |
| Export SVG and PNG per node | MVP |
| Markup import: a restricted JSX + Tailwind subset becomes editable layers | v1 |
| HTML + CSS export target | v1 |
| Inspect panel (measurements, CSS values) | v1 |
| Component-to-code mapping (like Code Connect) | later |

### Motion and 3D video
| Feature | Tag |
|---|---|
| Scenes with a timeline; blocks animate any animatable property | MVP |
| Easing: linear, cubic Bézier presets, spring (duration + bounce) | MVP |
| Staggered entrance presets for children and text lines (per character: v1) | MVP (part: an editor command only); the agent `stagger` op, per line and per character: M14 |
| 3D stage: phone, laptop and tablet built procedurally; a design frame is the screen | MVP |
| Camera shots set pose-to-pose from the viewport | MVP |
| Depth of field, bloom, environment light, shadows | MVP (basic), v1 (polish) |
| MP4 export 1080p at 30/60 fps, local, preview equals export | MVP |
| Image-sequence and GIF export | v1 |
| 4K, HEVC/AV1, hardware encode through FFmpeg/NVENC | v1 |
| Video clips and screen recordings as layers | v1 |
| glTF import for custom devices | v1 |
| Keyframe graph editor | later |
| After Effects import | cut |

### Audio
| Feature | Tag |
|---|---|
| One imported audio track, trimmed and muxed into the MP4 | v1 |
| Multitrack, waveform, beat markers | later |
| AI voiceover and music | cut for now: needs a paid third-party API, or an offline model of 0.3 to 1.1 GB and ONNX Runtime; agents can generate audio files themselves and import them |

### AI and agent
| Feature | Tag |
|---|---|
| MCP server over stdio: read, query, batch edit, dry-run, undo, lint | MVP |
| Headless use on a `.klein` file with no editor open | MVP |
| Live attach: agent edits appear in the open editor | MVP |
| Agent lane: per-transaction review, accept, revert (never erasing later edits); approval for destructive transactions | MVP |
| PNG stills, filmstrip and layout lint for agent self-checks | MVP |
| Timeline edits and video render through MCP | MVP |
| `klein` CLI (validate, apply, render, check, export) and a GitHub Action | MVP (CLI, part: no `export code` or `diff` yet); `diff`: M11; `export code`: M13; Action: M17 |
| Streamable HTTP transport on localhost | v1 |
| In-app chat panel (bring your own API key) | later |
| Hosted AI with credits | cut: Klein brings no model; the user's agent is the AI |

### Collaboration
| Feature | Tag |
|---|---|
| Human and agent editing the same live document | MVP |
| Design review through plain `git diff` (one node per line) | MVP |
| `klein diff`: a rendered before/after | v1 |
| Real-time multiplayer between people (relay server, cursors) | after launch: M20, on the replica protocol (decisions 10) |
| Share links with scrubbing and comments | later |
| Branching and merging beyond git | cut |

### Import and export
| Feature | Tag |
|---|---|
| Images (PNG, JPEG, WebP, SVG) | MVP (part: PNG, JPEG, WebP; SVG is refused today); SVG: M13 |
| SVG import as editable layers (the route for Figma frames) | v1 |
| Figma import through the REST API | later |
| `.fig` import | cut: undocumented binary [R-F15] |
| Penpot `.penpot` import (ZIP of JSON [R-P2]) | later |
| Packed `.kleinz` bundle (document + assets) | v1 |

### Platform
| Feature | Tag |
|---|---|
| `klein open file.klein`: a local daemon serves the editor in the user's Chromium-class browser | MVP |
| Hosted demo at a public URL (no install, sample files, in-tab only) | MVP; not built yet: M17 |
| Linux, Windows, macOS through the same build | MVP (Linux verified; others smoke-tested) |
| Works offline, no account | MVP |
| Installable desktop app (Chromium-class shell) | v1 |
| Linux screen recorder (PipeWire portal) | later |
| Mobile | cut |

## 6. Differentiators that make it attractive

1. **Agents are first-class local users.** One stdio command gives Claude Code, Codex or Cursor read and write access
   to the live document or to a file, with no account, seat, credit or rate limit. Why it matters: every competing
   write-capable design MCP found is gated by sign-in, plan or an open tab [R-C1, R-F7, R-F8].
2. **The design is a file in your repo.** `.klein` is deterministic JSON with a published schema. Why it matters: design
   changes show up in pull requests, CI can render them, and nothing is locked in.
3. **One document for the screen and the film.** The frame on the 3D device is the live design node, so fixing a
   button fixes the video. Why it matters: Raylight is the only tool found that joins design and motion, and it is
   cloud-only (inference from [R-C1, R-C12]).
4. **Preview equals export, and it is tested.** One pure `evaluate(doc, t)` drives the canvas, scrubbing, agent stills
   and the encoder; golden-frame tests prove it. Why it matters: it is the claim a reviewer can verify in CI.
5. **The agent lane.** Agent work arrives as labelled transactions you can scrub through, accept or revert one by one,
   with the still the agent looked at. Why it matters: the common fear with agent edits is not knowing what changed;
   only Raylight advertises user undo of agent edits [R-C1].
6. **Agents can see and measure.** Stills, filmstrips and a layout lint (overflow, clipping, overlap) come back with
   every edit, in bounded token budgets. Why it matters: overflow and clipping only exist at render time [R-C14], and
   token overflow is Figma's own listed known issue [R-F10].
7. **Linux, offline, local render.** Why it matters: it is the owner's platform and an unserved one [R-F16, R-C12].
8. **Scriptable.** The same core runs in a CLI: `klein render`, `klein export`, `klein diff`, later a GitHub Action
   that renders the launch video on push.

## 7. The launch demo (what "done" looks like)

A two-minute recording and a live URL showing:

1. One `claude mcp add` line (mcp.md §2), then one prompt. The agent creates a settings screen in `app.klein`,
   checks its own still, fixes an overflow the lint reported.
2. The editor is open beside the terminal; nodes appear live, in the agent's colour, as a reviewable transaction.
3. The owner drags a card, changes a colour variable, undoes one agent batch.
4. The agent puts the frame on a phone, adds two camera shots and a staggered title, renders a filmstrip, then an MP4.
5. `git diff app.klein` shows a readable change; `klein export code` produces a React + Tailwind component.

The launch video for Klein is made in Klein.

## 8. Design direction

The brief for the interface, written before any UI code. It is a direction for the owner to accept or change.

**Subject.** A workbench where a person and an agent shape the same object. The name points at Yves Klein's
monochromes and at the Klein bottle, a surface with one side: design and motion are one surface here.

**Palette.** The three monochromes become three roles, and each colour means exactly one thing:

| Token | Hex | Role |
|---|---|---|
| Ultramarine | `#002FA7` (dark theme `#5B7CFF`) | You: selection, handles, focus |
| Rose | `#E0447C` | Agents: presence and transactions (each connected agent gets its own tint of rose) |
| Gold | `#C9A227` | Time: playhead, blocks, animated-property marks |
| Ink | `#14161A` | Text, dark surfaces |
| Graphite | `#23262D` | Dark panels |
| Chalk | `#F6F7F9` | Light surfaces |

Chrome is neutral and quiet so the user's design carries the colour. There is one dark theme (decisions.md, 9).

**Type.** Interface: Hanken Grotesk. Numeric fields and code: Commit Mono with tabular figures. Display (site and
empty states only): Bricolage Grotesque. All three are SIL Open Font License; confirm before shipping (risks R7).
Tracking is size-specific: tight on display sizes, zero on body.

**Layout.**

```
+--------------------------------------------------------------+
| file · page                    zoom   present   agent status |
+---------+------------------------------------------+---------+
| layers  |                                          | props   |
|         |                canvas                    |         |
|         |                                          |         |
+---------+------------------------------------------+---------+
| agent lane: [tx] [tx] [tx pending]      accept · revert      |
+--------------------------------------------------------------+
| timeline (a sheet; collapsed while designing)                |
+--------------------------------------------------------------+
```

There is no "design mode" and "motion mode". Pages hold the design at rest; a scene adds time to it, and pulling
the timeline sheet up reveals that time. The stage (3D) is a kind of scene, opened like a frame.

**Signature.** The agent lane: a strip of rose transaction chips between canvas and timeline. Hovering a chip
highlights what it touched; scrubbing the strip replays the document; each chip can be accepted or reverted. Nothing
else in the interface is decorative.

**Interaction rules** (from Apple's fluid-interface guidance, applied to an editor):

- Respond on pointer-down. Dragging is 1:1 with pointer capture and keeps the grab offset.
- Every animation is a spring and can be interrupted and reversed. Panels and sheets use no bounce (about 0.35 s);
  bounce is used only after a flick (timeline sheet, canvas fling).
- Canvas pan and zoom carry release velocity; the timeline rubber-bands at its ends.
- Panels leave the way they came. Popovers grow from their trigger.
- Undo replaces confirmation. A confirmation appears only for irreversible actions (overwriting a file outside the
  workspace, reverting many transactions).
- `prefers-reduced-motion` swaps springs for short cross-fades; `prefers-contrast` and reduced transparency are honoured.
- Every action has a keyboard path; the layers tree is a real ARIA tree; focus is always visible.

**Copy.** Sentence case, plain verbs, the same verb through a flow ("Render video" produces "Video rendered").
Errors say what happened and what to do. Empty states invite the next action ("Drop an image, press F for a frame,
or connect an agent").

## 9. Deliberately not built

A hosted service, accounts, billing, AI credits, a plugin marketplace, a templates marketplace, FigJam-style
whiteboarding, slides, vector networks, `.fig` import, After Effects import, a mobile app. Each would cost weeks and
none is needed to prove the thesis.

## 10. Open questions for the owner

1. Is showing Rust a goal of this project? The plan uses TypeScript throughout because it is the fastest route to a
   demo; Rust would enter as a native encode sidecar or a shell, at a cost (architecture §1.4).
2. Licence and visibility: public repository? MIT/Apache-2.0, AGPL, or source-available?
3. Is the narrowed reading of "Figma replacement" (section 1) acceptable?
4. How many weeks, and full-time or part-time? The roadmap is about 90 developer-days (18 weeks full-time); reduced
   versions of 15 and 11 weeks are in roadmap §4.
5. Is the name "Klein" final? It needs a trademark and domain check, and the npm name `klein` is already taken, so
   a package name must be chosen.
6. Does real-time collaboration between people need to be in the launch? It is v1 here.
7. Where will the demo be hosted, and is a public demo with no accounts acceptable?
8. Realistic licensed device models, or generic procedural devices (the plan's choice)?
