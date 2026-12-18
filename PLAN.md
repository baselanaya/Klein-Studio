# Klein — plan

> **This file is now the research study and the first draft.** The current plan lives in [docs/](docs/):
>
> | Doc | What it decides |
> |---|---|
> | [docs/product.md](docs/product.md) | Positioning, target users, the full feature list tagged MVP / v1 / later, differentiators, design direction, open questions |
> | [docs/architecture.md](docs/architecture.md) | Platform decision, system diagram, document model, renderer, `evaluate`, persistence, collaboration, export, security, budgets, testing |
> | [docs/mcp.md](docs/mcp.md) | The MCP server: transports, live attach, every tool and resource, safety |
> | [docs/roadmap.md](docs/roadmap.md) | Milestones M0 to M10 with acceptance criteria; repo layout and tooling |
> | [docs/plans/m0-document-core.md](docs/plans/m0-document-core.md) | Task-level plan for the first milestone |
> | [docs/risks.md](docs/risks.md) | Top risks and mitigations |
> | [docs/research.md](docs/research.md) | Sources behind the decisions |
> | [docs/adr/](docs/adr/) | The three decisions that are hard to reverse |
> | [GLOSSARY.md](GLOSSARY.md) | The project's vocabulary |
>
> Where this file and docs/ disagree, docs/ wins. The main changes from the draft below: the goal widened from a
> Raylight-class video tool to a design-and-motion tool for people working with agents; the "browser only or Tauri"
> question is settled (a local Node host serving a web editor, no Rust at launch); the editor is Vite + React, not
> Next.js; 2D is drawn with Skia (CanvasKit), 3D with three.js; Remotion is not used; the MCP server moved from
> "later" to the second milestone; multiplayer uses no CRDT library.
>
> **Note, 2026-12-18:** Raylight 3.0 (announced 2026-12-07) pivoted to "a free design canvas for agents" that stores
> real HTML, so §1 below describes Raylight as it was when this study was written. The current comparison is
> [docs/research/landscape-2026-12.md](docs/research/landscape-2026-12.md); the plan that follows from it is
> [docs/plans/v1-product.md](docs/plans/v1-product.md). The text below is kept as written.

Production-level portfolio project, kept separate from portfolio-main. Goal: a better tool than Raylight. An original product in the same category as Raylight (raylight.app):
a browser editor that turns app screens into 3D product/launch videos. Not a copy of its name, branding or UI.

## 1. What Raylight is (researched 2026-12-16)

It is **not** a Figma replacement for UI design. It is a **motion-design editor for product videos** that
also lets you design screens, so a team can design the product and cut its launch video in one tool.

| Area | What it has | Source |
|---|---|---|
| Canvas | 3D scene; screens, text, shapes as layers; snapping, smart guides, grouping | raylight.app, huntscreens |
| Devices | 3D mockups (iPhone, iPad, MacBook) holding your screens | alternativeto, raylight.app "3D mockups" |
| Animation | Timeline **blocks** (drag/resize) instead of keyframe graphs; a diamond next to any field animates it; springs, easing, staggered text | raylight.app |
| Camera | Set the shot's start and end frames; the camera moves between them; depth of field, bloom, dolly, zooms, tilted screenshots | raylight.app, moge |
| Screens | Real HTML/CSS screens with states, breakpoints, prototypes; React+Tailwind → layers | raylight.app, /mcp |
| Import | Figma frames (SVG → editable layers), After Effects projects | raylight.app, moge |
| Sound | Multitrack: AI voiceover from a script, AI music, sound effects (credit-priced) | raylight.app/pricing |
| Recording | Mac app (native Swift) recording an area/window/display, webcam as its own layer, mic and system audio, uploads to the project | raylight.app/capture |
| AI | Built-in agent; MCP server (plan_film, apply_edits, render_stills, render_filmstrip, export_video); REST API, TS SDK, CLI, GitHub Action: brief in, 5–15 s feature video out | raylight.app/mcp, /platform |
| Collab | Live multiplayer edits and playheads; review links with scrubbing; free viewers and commenters | raylight.app, pricing |
| Export | MP4 1080p60 (free, badge) to 4K60 (paid); hosted share pages, embeds | raylight.app/pricing |
| Business | Freemium $0 / 12 / 24 / 49 per month plus Enterprise; credits for AI; templates marketplace | raylight.app/pricing |

Not confirmed: tech stack, launch date, export formats beyond MP4.

## 2. How it most likely works (inferred, not confirmed)

1. **Document model**: a JSON scene graph (layers with transforms, styles, content), plus a list of
   timeline blocks, each saying "property P of layer L goes from A to B between t0 and t1 with easing E".
   Blocks are the authoring UI; underneath they compile to keyframe tracks.
2. **Evaluation**: `evaluate(doc, t) → scene state` is a pure function of time. That one function drives
   the editor preview, scrubbing, still thumbnails and the final render, so the preview and the export
   always match.
3. **Renderer**: WebGL/WebGPU (three.js or similar). Screens are textures drawn onto device meshes;
   HTML screens get rasterised to textures. Post-processing handles depth of field and bloom.
4. **Export**: step `t` frame by frame, render offscreen, encode (WebCodecs in the browser, or headless
   Chrome + FFmpeg on a render server for cloud/4K/API exports).
5. **AI/MCP**: the agent never touches pixels; it edits the JSON document (`apply_edits`) and checks the
   result with rendered stills. That is why one doc format can serve the UI, the API and the agent.
6. **Collab**: CRDT (Yjs/Automerge-style) over the same JSON document.

## 3. What we build — MVP first

Goal: drop in a screenshot or screen recording, put it on a 3D device, animate camera and text with
blocks, export an MP4. Everything else comes later.

**Stack** (reuses what you already know from portfolio-main and demo-studio):
- Next.js + React + TypeScript, Tailwind
- `@react-three/fiber` + `drei` (device models, environment light) + `postprocessing` (DoF, bloom)
- Zustand for editor state; the document stays plain JSON (zod-validated)
- Export v1: in-browser WebCodecs + `mp4-muxer`. Export v2: Remotion render server (you already run it)

**Milestones**
1. Doc model + `evaluate(doc, t)` + tests (pure, no UI). Easing set: linear, ease-in/out, spring.
2. 3D viewport: one device (laptop or phone, a free CC0 model), image/video as the screen texture,
   orbit camera, environment light.
3. Timeline: tracks, drag/resize blocks, playhead, scrubbing, play/pause.
4. Camera shots: "set start view / set end view" from the current viewport, which compiles into a camera block.
5. Text layers with staggered-in animation; shapes; background colour/gradient.
6. Export MP4 1080p at 30/60 fps through WebCodecs; check the output matches the preview frame by frame.
7. Save/load projects (local file, then a small DB).

**Later, in this order**: DoF/bloom polish → more devices → audio track (import music; AI voice later) →
Figma SVG import → templates → MCP server over the doc (`plan`, `apply_edits`, `render_still`, `export`) →
cloud render → multiplayer (Yjs) → Linux screen recorder (PipeWire portal, since theirs is Mac-only).

**Possible differentiators**: Linux/Windows support, open document format, local-first, and an agent
API in the MVP rather than as a paid add-on.

## 4. Decisions

- Portfolio project, built to production standard: tests, CI, typed doc schema, error handling, docs, a live demo.
- Must beat Raylight on purpose, not on feature count. Candidate edges: works on Linux/Windows, open
  document format, local-first, agent API in the free core, frame-exact preview = export.
- Settled in docs/architecture.md §1 and docs/adr/0001: local web host; desktop shell deferred.

Owner decisions and S0 results: [docs/decisions.md](docs/decisions.md).
