# Landscape 2026-12: from prototype to a product agents use

Status: research only, no decisions. Written 2026-12-18, after M9. Every web source was accessed on 2026-12-18
unless a row in §10 says otherwise. A date in brackets after a claim is the date of the source, not of access.
Vendor claims are marked *vendor*. Claims from third-party blogs or directories are marked *secondary*: treat them
as leads, not facts. Klein's own state comes from README.md, docs/mcp.md (§11 to §16, "as built"), docs/roadmap.md
and the code as of commit `bfb1f21`.

## 0. Key findings

1. **Agent-facing design tools went mainstream during 2026.** Figma's remote MCP server now documents 48 tools (20 read, 19 write, 9 Weave),
   including general write access through `use_figma` (since about March 2026, *secondary* date). Spline V2 (2026-08-20), pen.dev
   (formerly Pencil), Paper, Penpot, Rive, LottieFiles Creator and Google Stitch all ship MCP servers. Having an
   MCP server is now expected, not a differentiator.
2. **The market is converging on "HTML is the canvas."** Raylight 3.0 [2026-12-07] repositioned itself from a
   3D launch-video tool to "a free design canvas for agents" that stores real HTML/CSS. Paper designs in HTML.
   Spline's 2D product exposes `2d_write_html`. Figma has `html_to_figma` and `generate_figma_design`. HeyGen's
   HyperFrames (Apache-2.0, about 110k stars) turns agent-written HTML into MP4. Braintrust's eval [2026-07-20]
   found that a medium matching the shipped code (HTML) avoided Figma's frame-scale failures. Klein is a Skia node
   model, so the **markup round trip (JSX/Tailwind in, React/HTML out)** is now a must for v1, not a nice-to-have.
3. **Most competitors write through "run code" tools:** Figma `use_figma`, Penpot `execute_code`, Spline
   `3d_run_code`, pen.dev `execute` and OpenPencil `eval`. Klein's declarative, atomic, revertible ops are the
   deliberate alternative. That remains a real edge for review and safety, but agents lose loops and generation.
   A sandboxed script that *compiles to ops* inside one transaction would keep both.
4. **Almost every live-editing competitor needs an app or browser tab open.** Those are Raylight, Penpot, Rive,
   pen.dev, Paper local, and Figma for some features. The servers that do not are cloud-only and need an account
   (Figma remote, Spline hosted, Paper remote, LottieFiles hosted). **Klein is the only one found that is local,
   headless, account-free and also live when an editor is open.** That combination is the strongest positioning.
5. **The closest open-source competitor is OpenPencil** (MIT, 10.8k stars, created 2026-02-27). It reads and writes
   `.fig`, `.pen` and `.sketch` files, has 100+ AI tools, MCP, a CLI with XPath queries, lint, P2P collaboration and
   Tauri desktop builds. It has no motion, 3D or video. Klein's open format, MIT licence and git-friendliness are
   therefore no longer unique on their own (pen.dev's `.pen` is also JSON). The *combination* with motion, 3D, video,
   deterministic renders and per-transaction review still is.
6. **Figma moved into motion.** Figma Motion [2026-06-24, open beta] adds a timeline, presets, an agent that writes
   keyframes, and MP4/GIF/WebM/SVG export, with z-axis 3D "coming". Its MCP server exposes `get_motion_context` and
   `export_video`. Figma has no devices, camera, springs or stage yet. Klein's motion lead is real but narrowing.
7. **MCP 2026-07-28 is the current spec.** It is stateless (no `initialize`), adds `server/discover`, a formal
   extensions framework (MCP Apps: Stable; Tasks: Beta), and Multi Round-Trip Requests, which replace server-sent
   elicitation and sampling. It deprecates Sampling, Roots, Logging and Dynamic Client Registration. Klein's SDK
   (1.32.2) speaks 2025-11-25. Klein uses none of resources, prompts, progress, elicitation, Tasks or MCP Apps
   (§5). The cheapest large wins are a Klein Agent Skill, progress and Tasks for video export, and an MCP App that
   shows a scrubbable preview with approve and revert buttons inside Claude.
8. **Klein's tool-definition budget is full:** 4,981 of 5,000 tokens. A real product needs more surface
   (markup import, compare, diff, comments, fonts, Lottie). That means consolidation, resources and skills, not
   more tools (§5.3).

## 1. Raylight today (the original concept)

The [first study](first-study.md) looked at Raylight on 2026-12-16. Since then the most important fact is a change of direction that the first study did
not capture: **Raylight 3.0, announced 2026-12-07, is "a free design canvas for agents"** that stores real HTML and
CSS, with motion and video as the paid part [Sulat, 2026-12-08].

| Area | Now (2026-12-18) | Source |
|---|---|---|
| Positioning | One canvas for product design and motion. Real HTML/CSS screens with states, breakpoints and prototypes "that sync back to code". Design is free on every plan; plans are for video | raylight.app; Sulat |
| Motion | Diamond-per-field keyframes, springs, easing, staggered text; 3D camera between start and end frames, depth of field and bloom; 3D mockups | raylight.app |
| Import | Figma frames (plugin), After Effects projects, "bring in pages of a running app as layers" | raylight.app |
| Sound | Voiceover, music and sound effects on the timeline; MCP tools `render_waveform` and `check_sync` (each sound against its beat) | raylight.app, /mcp |
| Capture | "Capture for Mac" | raylight.app |
| MCP | `https://api.raylight.app/mcp`, Streamable HTTP, OAuth 2.0 with PKCE. 14 grouped tools plus `get_editor_status` and `list_projects`: `get_screen`, `read_screen_nodes`, `measure_screen`, `code_to_layers`, `plan_film`, `apply_edits` (≤200 edits), `get_brand`, `search_motion_references`, `render_stills`, `render_filmstrip`, `render_waveform`, `check_sync`, `export_video` (cloud, paid plans), `get_export`, `update_share_page`. "Every edit runs through your live editor tab." Tool calls are free and uncapped on every plan | raylight.app/mcp; Sulat |
| Other | API, Figma plugin, templates marketplace, Academy, community feed, creator programme ("get paid to post") | raylight.app |
| Pricing | Free $0 (1080p60 with badge; full editor; 1 min / 50 MB uploads). Hobby $12/mo yearly or $15 monthly (4K60, 300 credits). Pro $24/$29 per editor (cloud and API exports, 1,000 credits). Max $49/$59 per editor (5,000 credits, 10 client workspaces, white-label). Enterprise by quote. Credits are 1 cent each, for Raylight's own AI, sound and API video. Viewers and commenters are free | raylight.app/pricing; Sulat |
| Benchmark (*vendor*) | Rebuilding a shadcn settings page: Raylight 26 s / $0.32, Paper 4 m 14 s / $2.02, Figma 6 m 32 s / $2.67. Sulat notes that Raylight imported the HTML while the others redrew it, that the runs were on different days, and that the launch post gave different numbers. Nobody has re-run it | Sulat |

**What users praise or complain about.** No independent hands-on review, Reddit thread or Product Hunt discussion
was found. The evidence is thin:
- The 3.0 launch on X drew about 29k views against a directory median of 198k, with a high reply rate. Replies were
  bought with credits, so engagement is inflated [launchvideo.com, *secondary*].
- The criticism on record is about the benchmark's method [Sulat].
- The structural weaknesses are visible from the docs: you need a live browser tab for every edit, you need an
  account and the cloud, video features sit behind credits, and capture is Mac-only.

**What this means for Klein.** Raylight's thesis is now *HTML canvas plus agents plus video*. Klein's
counter-position should be *a local, deterministic, reviewable file plus agents plus video*. Raylight's
`check_sync` and `render_waveform` show where it is going: audio as a first-class, agent-checkable track. Klein has
no audio at all.

## 2. Agent-facing design and motion tools

### 2.1 Design canvases

**Figma (remote and desktop MCP).**
- Two servers. The remote one is `mcp.figma.com/mcp` and does not need the app. The desktop one runs through the
  app and covers "specific organisation and enterprise needs". Only the remote server can write.
- The documented tools number 20 read, 19 write and 9 Weave:
  - Read: `get_design_context`, `get_metadata` (XML outline), `get_screenshot`, `get_variable_defs`,
    `get_motion_context`, `search_design_system`, `get_comments`, Code Connect tools, shader tools and others.
  - Write: `use_figma` ("creates, edits, and inspects content"), `generate_figma_design` (live web UI to layers),
    `html_to_figma`, `upload_assets`, `save_file_version`, `create_branch` (Org/Enterprise),
    `set_comment_resolved_state`, `generate_image` / `generate_vector_illustration` (AI credits), `export_video`
    and others.
- There is one prompt, `create_design_system_rules`, plus a family of Agent Skills (`figma-use`, `figma-spec`,
  `figma-shaders`, …).
- Access depends on the seat:
  - Writing outside your drafts needs a Full seat.
  - Read tools are rate-limited at 10, 15 or 20 calls a minute (Starter, Professional, Organization) for Dev and
    Full seats. View and Collab seats get a small monthly cap.
  - Write tools are exempt from rate limits. Writing is free in beta and "will become usage-based" (*secondary*;
    one source says the beta wording was gone by 2026-12-05).
- About 21 clients are catalogued.
- Strengths: the design-system reach (libraries, Code Connect) and the ecosystem.
- Gaps: you need an account, a seat and the cloud. Output is oversized on large files (the overflow recorded in
  docs/mcp.md [R-F10]). Braintrust saw frame-scale failures when output went to HTML [2026-07-20]. There is no
  per-transaction undo or review; the nearest is `save_file_version`.

**Figma Make.**
- A prompt-to-app/prototype product inside Figma. It has been generally available since 2026.
- It runs on shared AI credits: a Professional Full seat is $16/month with 3,000 credits, and Starter gets 150 a
  day, up to 500 a month. Credit use varies by model.
- Forum users complained about credit limits (March 2026, *secondary*).
- It is relevant to Klein only as the "generate from prompt" bar. Klein brings no model by design.

**Figma Motion** [2026-06-24, open beta]. Described in finding 6.

**pen.dev (formerly Pencil.dev).**
- Desktop app, web app (app.pen.dev), and VS Code/Cursor and Chrome extensions; High Agency Inc., a16z speedrun.
- Uses `.pen` JSON with a public schema.
- Tools:
  - Its own: `get_style`, `read_skill`, `get_app_state`, `execute`, `comments`, `save`, `open_document`,
    `close_document`, `browser`.
  - `spawn_agents`, behind a flag: multi-agent built in.
- Also MCP, WebMCP and a CLI. The app must be running; it talks over a Unix socket or named pipe [docs updated
  2026-12-11].
- Imports `.fig` and HTML. Has a pen tool, shaders, components and variables. Exports PNG/JPEG/WEBP/PDF and
  HTML/Tailwind.
- Pricing not shown; free at present (*secondary*).
- Older community notes describe a cap of about 25 ops per call with unclear rollback errors [R-C3 in
  docs/research.md].

**Penpot** (MPL-2.0, 63.6k stars).
- The official MCP server is now in the main repository; the standalone repo was archived on 2026-02-03.
- Tools: `execute_code`, `high_level_overview`, `penpot_api_info`, `export_shape`, `import_image`.
- Local (`npx @penpot/mcp`) or remote (`/mcp/stream`, OAuth or key).
- Both modes need a connected Penpot tab with the MCP plugin. A suspended tab breaks the session.
- Strength: open source and self-hostable.
- Gaps: a code-execution surface only, and the tab dependency.

**OpenPencil** (MIT, 10.8k stars, Tauri, created 2026-02-27).
- Reads and writes `.fig`. Opens `.pen` and `.sketch`.
- Built-in AI with bring-your-own-key and 100+ tools, plus an MCP server.
- A headless CLI: `tree`, `find`, XPath `query`, `export` to PNG/JPG/WEBP/SVG/PDF/PPTX/HTML/JSX/Storybook/`.fig`,
  `import` HTML or a URL, `lint` for naming, layout and accessibility, `analyze` colours and type scale, and `eval`
  with the Figma Plugin API.
- Taffy for flex and grid layout. P2P WebRTC collaboration and an optional cloud. A Vue SDK.
- No motion, 3D or video.
- **The most direct open-source competitor to Klein's design half.**

**Paper.**
- An HTML/CSS canvas.
- MCP over stdio through `paper mcp`. The desktop app must have the file open. There is also a legacy loopback
  HTTP server and a remote early-access server at `mcp.paper.design` that works with the laptop closed.
- The tools are not enumerated in the docs. About 24 bidirectional tools (*secondary*).
- Pricing: Free has 100 MCP calls a week. Pro is $16/editor/month yearly with 1M calls a week and video export.
- Braintrust [2026-07-20]: Paper and Figma tied on quality. Paper was 30% faster and cheaper on complex pages, and
  self-check count did not correlate with quality.

**tldraw agent starter kit.**
- The model gets a screenshot plus simplified shape lists (Blurry, Focused, PeripheralCluster) and streams actions:
  create, update, delete, align, distribute, pen strokes, a todo list, viewport moves and scheduled reviews. Up to 20
  follow-ups a turn.
- The SDK needs a licence key in production. Sources conflict on whether the kit itself is MIT.
- "tldraw computer" is closed.
- No official MCP server (as of 2026-06, *secondary*).
- Lesson for Klein: the *viewport-aware, level-of-detail* shape summary.

**Onlook** (Apache-2.0, 28.4k stars). A visual editor for real Next.js/Tailwind code. MCP and the hosted product
have limited free calls (*secondary*). Code-native, not a design document.

**v0 (Vercel), Lovable.** Prompt-to-app builders.
- v0 has a free "Design Mode" for visual edits and an MCP endpoint mirroring its API (*secondary*).
- Lovable: Pro about $25/month; visual edits don't cost credits (*secondary*).
- Relevant as the "generate code from prompt" bar, not as design documents.

**Google Stitch.**
- "Vibe design" with an agent and native MCP export.
- A `DESIGN.md` file carries design rules between tools.
- Figma export through a partner (divriots) (*secondary*, 2026).
- `DESIGN.md` is worth noting as a cross-tool design-rules convention.

**Claude Design** (Anthropic Labs, 2026-04-17). Conversational prototypes, slides and one-pagers. Reads codebases
and design systems. Research preview on paid Claude plans [TechCrunch]. Relevant as the "agent makes visuals with no
canvas tool" baseline.

### 2.2 Motion, 3D and code video

**Rive.**
- MCP is built into the desktop editor (Windows and macOS) at `127.0.0.1:9791/mcp`. The editor must be open.
- Agents can build artboards, shapes, bones, state machines, data binding and Luau scripts.
- Edits that would make the runtime refuse a file are refused and undone.
- Lesson: validate against the runtime, not just the schema.

**LottieFiles Creator MCP.**
- Local bridge [2026-04-15]. Hosted at `creator.mcp.lottiefiles.com/mcp` [2026-11].
- Prompt to animation, edits and variations.
- Accessibility checks for contrast, excessive motion and WCAG.
- Exports Lottie JSON, dotLottie, MP4, WebM and GIF.

**Jitter.**
- Web motion design. Free: 720p30, 3 files, and video/GIF/Lottie export. Pro adds 1080p60, ProRes and WebM. Max
  adds 4K120 and transparent or frame-by-frame export.
- AI credits. The pricing page shows no prices ("--").
- No MCP or public API found.
- It sets the export bar for motion designers: ProRes, alpha, Lottie.

**Spline V2** [2026-08-20].
- Two servers:
  - Hosted at `mcp.spline.design/mcp`, with OAuth and a cloud editor per conversation; the app is not needed.
  - Desktop, over stdio.
- 3D tools:
  - Scene and code: `3d_run_code`, `3d_get_scene`.
  - Seeing the result: `3d_take_screenshot`, `3d_set_view`, `3d_render_path_traced`, `3d_render_video`.
  - Checking against a reference: `3d_analyze_reference`, `3d_compare_reference`, `3d_match_camera`.
  - Versions and comments: `3d_list_versions`, `3d_restore_version`, comment tools.
  - Guides: `3d_load_skill`.
- A 2D product ("Hana") with HTML-writing, object CRUD, `2d_find_space`, `2d_reserve_frames` and `2d_review_frame`.
- Daily tool-call allowance per plan, plus a per-minute cap.
- **The best "see what I made" surface found:** reference compare and camera matching.

**Remotion** (80k stars, source-available).
- Free for individuals and companies of up to 3 people. Company licence is usage-based; Enterprise from $500/month.
- Recommends Agent Skills over MCP. Its MCP endpoint's status conflicts between sources.
- Not used by Klein (docs/roadmap.md).

**Motion Canvas** (MIT, 21.3k stars, last push 2026-07-02) and **Revideo** (MIT, 4.3k stars, last push
2026-07-15). Both are code-first; activity has slowed.

**HyperFrames** (HeyGen, Apache-2.0, 109.8k stars, active 2026-12-18).
- Agents write HTML; it renders MP4. It can also edit footage.
- It has a Remotion porting skill.
- **The dominant agent-video tool of 2026.**
- Gaps: no design document, no timeline for people, no 3D stage.

### 2.3 Competitor matrix

"App open" means an app or tab must be running for writes. "Write model" is how an agent changes things.

| Product | Agent transport | Write model | App open? | See what I made | Motion / video | 3D | Local, no account | Open file | Licence / price (2026-12) |
|---|---|---|---|---|---|---|---|---|---|
| **Klein** (M9) | stdio | 5 declarative ops, ≤500 per atomic batch, dry run, refs | **No** (headless or live) | still, outline, filmstrip, lint, boxes | timeline, springs, MP4 to 4K, NVENC | devices, camera, DoF | **Yes** | `.klein` JSON, one node per line | MIT, free |
| Figma MCP | remote HTTP (desktop: local) | `use_figma` (Plugin API JS) and generators | No (remote) | `get_screenshot`, metadata XML | Motion beta, `export_video` | z-axis "coming" | No | No (`.fig` closed) | seat-based; read rate limits; writes free in beta |
| Raylight 3.0 | remote HTTP, OAuth | `apply_edits` ≤200, `code_to_layers` | **Yes** (tab) | stills, filmstrip, waveform, sync | yes, with audio | devices, camera | No | No | free design; video $12 to $49+ |
| pen.dev | local socket, CLI, WebMCP | `execute`, `spawn_agents` | Yes | via app (`get_app_state`) | no | no | partly | `.pen` JSON | free now; EULA |
| OpenPencil | MCP, CLI, in-app | 100+ tools, `eval` | No for CLI | export, lint, analyze | no | no | Yes | `.fig`/`.pen`/own | MIT |
| Penpot | local or remote | `execute_code` | **Yes** (tab plus plugin) | `export_shape` | no | no | self-host | open format | MPL-2.0 |
| Paper | stdio, local HTTP, remote (EA) | HTML writes | Yes, except remote | screenshots | video export (Pro) | no | partly | no | Free 100 calls/wk; Pro $16 |
| tldraw agent kit | in-app (no MCP) | streamed actions | Yes | screenshot plus shape LOD | no | no | n/a | tldraw JSON | SDK licence key |
| Spline V2 | remote HTTP or stdio | `3d_run_code`, object CRUD | No (hosted) | screenshot, path-traced render, reference compare | `3d_render_video` | **yes** | No | no | plans with daily call caps |
| Rive | local HTTP | ~30 editor operations | Yes | (editor) | state machines | no | Yes (desktop) | `.riv` binary | freemium |
| LottieFiles Creator | remote HTTP | prompt plus edits | No | a11y checks | Lottie, MP4, GIF | no | No | Lottie (open spec) | freemium |
| Jitter | none | none | n/a | n/a | video, GIF, Lottie, ProRes | no | No | no | freemium |
| HyperFrames | agent writes files | HTML | No | render | MP4 | via WebGL in HTML | Yes | HTML | Apache-2.0 |
| Remotion | skills | React code | No | render | MP4 | via three.js | Yes | code | source-available, paid >3 people |
| Onlook | hosted MCP | code edits | n/a | browser | no | no | self-host | code | Apache-2.0 |
| Stitch / Make / v0 / Lovable / Claude Design | hosted, some MCP | prompt generation | No | preview | no (Make: some) | no | No | no | credits |

## 3. How leading servers handle "see what I made"

| Pattern | Who | Klein |
|---|---|---|
| Screenshot of a node or selection | Figma `get_screenshot`, Spline `3d_take_screenshot`, Penpot `export_shape` | `klein_render_image` (2D painted in Node, 3D in headless Chrome, same bytes for the same `t`) |
| Contact sheet over time | Raylight `render_filmstrip` | `klein_render_filmstrip` |
| Structure next to pixels | tldraw (shape LOD plus screenshot), Figma `get_metadata` XML | outline, `klein_check` boxes; `annotate` was dropped in M2 |
| Measurement without pixels | Raylight `measure_screen` | `klein_check` lint and boxes; lint in every `klein_apply` result |
| Compare to a reference image | Spline `3d_compare_reference`, `3d_match_camera` | **missing** |
| Audio checks | Raylight `render_waveform`, `check_sync` | **missing** (no audio) |
| Rendered before/after between versions | none found as a tool; Spline and Figma restore versions | **missing**; `klein diff` is on the v1 roadmap; the editor already shows "before" for a chip |
| Accessibility check | LottieFiles (motion, contrast), OpenPencil `lint` | `low-contrast` planned; not built |
| Self-review prompt | Spline `2d_review_frame` | prompt `review_design` planned; not built |

The Braintrust result [2026-07-20] that the number of self-checks did not predict quality argues for checks that
*measure* (lint, boxes, reference diff, contrast) over more screenshots.

## 4. MCP spec and tool-design practice (state at 2026-12-18)

**Spec.** 2026-07-28 is current. The previous revision was 2025-11-25.

- **Stateless core.**
  - No `initialize`; every request carries its version and capabilities in `_meta`.
  - Servers MUST implement `server/discover`.
  - No `Mcp-Session-Id`; servers keep cross-call state in explicit handles passed as tool arguments.
  - `subscriptions/listen` replaces `resources/subscribe`.
- **Multi Round-Trip Requests.** A server returns `resultType: "input_required"` with `inputRequests`, and the
  client retries with the answers. This replaces server-initiated `elicitation/create`, `sampling/createMessage`
  and `roots/list`.
- **Deprecated** (12-month window): Sampling, Roots, Logging, HTTP+SSE, and Dynamic Client Registration (use Client
  ID Metadata Documents).
- **Minor changes:**
  - Deterministic `tools/list` order (SHOULD, for prompt caching).
  - `ttlMs` and `cacheScope` on list results.
  - Any JSON Schema 2020-12 in `inputSchema`/`outputSchema`; any JSON value in `structuredContent`.
  - OpenTelemetry `traceparent` in `_meta`.
  - The `iss` check (RFC 9207).
- **Extensions**, negotiated through `extensions` in capabilities:

  | Extension | Stage |
  |---|---|
  | MCP Apps (`io.modelcontextprotocol/ui`, `ui://` resources rendered inline) | Stable |
  | Tasks (polling with `tasks/get`, input mid-flight with `tasks/update`, durable handles) | Beta, to Core |
  | Skills over MCP | Beta |
  | Server Cards, Events | Beta |
  | OAuth client credentials, enterprise-managed authorization | Stable |

  A UI tool MUST still return useful text for clients without the UI extension.
- **Clients.** Anthropic announced 2026-07-28 support with MCP Apps and Tasks [2026-07-28]. Claude Code is reported
  to support elicitation (v2.1.76, about March 2026) and Tasks in public beta (≥ v2.1.304) (*secondary*; dates
  conflict). Klein's `@modelcontextprotocol/sdk` 1.32.2 has `LATEST_PROTOCOL_VERSION = '2025-11-25'`. The latest
  on npm is 1.32.3 [2026-12-17]. `@modelcontextprotocol/ext-apps` is 2.2.0.

**Tool-design practice** (Anthropic, "Writing effective tools for agents" [2025-09-11]):
- Few, workflow-shaped tools.
- Namespacing.
- Meaningful names over ids.
- `response_format` concise or detailed.
- Truncate with guidance (Claude Code's default cap is 25k tokens).
- Paginate and filter.
- Actionable errors.
- Prompt-engineered descriptions.
- Evals with held-out tasks.

"Code execution with MCP" [Anthropic, 2025-11] and deferred tool loading or tool search cut definition tokens when a
client connects many servers (*secondary* figures of about 85%). Vendors now pair an MCP server with **Agent
Skills**: Figma (`figma-use` …), Remotion (skills preferred over MCP), Spline (`3d_load_skill`) and pen.dev
(`read_skill`).

### 4.1 Checklist with Klein's status

✅ done · ◐ partial · ❌ missing · — deliberately not adopted

| # | Practice | Klein (M9) | Note |
|---|---|---|---|
| 1 | Few workflow tools, namespaced | ✅ 19 `klein_*` tools | |
| 2 | Definition-token budget asserted | ✅ 4,981 / 5,000, tested | **at the ceiling**; see §5.3 |
| 3 | Deterministic `tools/list` order | ◐ table order, not asserted | add a test (spec SHOULD) |
| 4 | Response cap, truncation with hints | ✅ 20k cap | |
| 5 | Pagination and filters | ✅ `limit`/`cursor` | `find_nodes` has no regex, by design |
| 6 | `response_format` | ◐ `get_nodes` only | |
| 7 | Actionable errors with op index and hint | ✅ | |
| 8 | Structured output | ◐ `structuredContent` always; `outputSchema` not published (budget) | 2026-07-28 allows any JSON; publish it if the budget is re-planned |
| 9 | Batching, atomic, dry run, temp refs, idempotency key | ✅ ≤500 ops | better than Raylight (200) and pen.dev (~25, *secondary*) |
| 10 | Optimistic concurrency | ✅ `base_rev` | |
| 11 | Annotations (read-only, destructive, idempotent) | ✅ | |
| 12 | Server instructions and prompt-injection framing | ✅ | |
| 13 | Resources (`klein://docs/*`, outline, node PNG) | ❌ planned in mcp.md §7, not built | |
| 14 | Prompts (`design_screen`, `make_launch_video`, `review_design`) | ❌ planned, not built | |
| 15 | Agent Skill package and/or Skills over MCP | ❌ | **high value, no tool budget** |
| 16 | Progress notifications | ❌ | video export polls `klein_job` |
| 17 | Tasks extension for long jobs | ❌ | `klein_export_video` is the natural candidate; keep `klein_job` as the fallback |
| 18 | Elicitation (MRTR) for approval when no editor is attached | ❌ | headless destructive transactions apply at once today |
| 19 | MCP Apps (`ui://` preview: scrub the filmstrip, approve or revert in chat) | ❌ | text fallback required |
| 20 | Sampling | — | deprecated; Klein brings no model: correct |
| 21 | Roots | ◐ uses client roots if sent | deprecated; move to start-up config or a tool argument |
| 22 | Protocol 2026-07-28: `server/discover`, stateless | ❌ SDK speaks 2025-11-25 | follow the SDK; keep 2025-11-25 for older clients |
| 23 | Streamable HTTP (loopback) | ❌ | on the v1 roadmap |
| 24 | Remote auth: OAuth 2.1, CIMD, PKCE, `iss` check | — | only if a hosted mode is built (§6) |
| 25 | See: still, filmstrip, lint, boxes | ✅ | |
| 26 | See: annotated still, reference compare, rendered diff between revisions | ❌ | §3 |
| 27 | Evals (read questions and scored write tasks) in CI | ◐ `fixtures/evals/m2.xml`; no nightly job found | mcp.md §9 promises a nightly run |
| 28 | Observability | ◐ per-connection JSONL call log | OpenTelemetry `traceparent` optional |
| 29 | Distribution: npm, MCP Registry `server.json`, `.mcpb` bundle | ❌ | M10 publishes npm |
| 30 | Sandbox and security | ✅ path sandbox, dot-dir refusal, loopback, HMAC, one-time code | stronger than any competitor's documented security |

## 5. Feature inventory for v1 of a real product

**must**: without it, designers or agents will not use Klein daily. **should**: expected; ship if the time
allows. **could**: later or opportunistic. "Have" means already built (M0 to M9).

### 5.1 By area

**Import**

| Feature | v1 | Why |
|---|---|---|
| PNG/JPEG/WebP | have | |
| SVG as editable layers | **must** | the route for Figma frames, icons and illustrations; every competitor imports SVG |
| JSX/Tailwind or HTML markup to layers (`klein_insert_markup`) | **must** | the industry's fastest agent path (Raylight `code_to_layers`, Figma `html_to_figma`, OpenPencil, pen.dev) |
| Custom fonts (TTF/OTF/WOFF2) | **must** | `klein_import_asset` is images-only today; brand work needs brand fonts |
| Google Fonts catalogue (fetch on demand, licence recorded) | should | |
| Lottie JSON import (shapes and keyframes to nodes and blocks) | could | Lottie spec 1.0 is open (Linux Foundation) |
| A live web page as layers | could | Figma, OpenPencil and pen.dev have it; needs a browser, which the daemon already drives |
| Figma: a Klein plugin that exports a selection as SVG/JSON | should | stays inside Figma's plugin terms |
| `.fig` parsing | **no for v1** | §7.1 legal; OpenPencil exists for people who need it |
| `.penpot` import | could | open format |

**Export**

| Feature | v1 | Why |
|---|---|---|
| PNG and SVG per node | have | |
| PNG/SVG sets: several nodes × scales (1×/2×/3×) in one call | **must** | the daily handoff task |
| PDF (vector) | should | decks and print; OpenPencil and pen.dev have it |
| MP4 H.264/HEVC/AV1 to 4K | have | |
| GIF, WebM, PNG sequence | **must** | on the roadmap; social and docs embeds |
| Transparent video (ProRes 4444 or WebM alpha) | should | Jitter puts this on its paid tier; motion designers expect it |
| Lottie export of 2D scenes (no stage) | should | the in-app animation deliverable; Jitter, LottieFiles and Figma (via LottieFiles) all have it |
| React + Tailwind | have | |
| HTML + CSS | **must** | closes the HTML round trip (§0.2) |
| SwiftUI, Vue, Flutter | could | |
| Design tokens (DTCG JSON) | should | |
| Animation code (CSS keyframes or motion.dev) | could | Figma Dev Mode offers it |

**Vector**

| Feature | v1 | |
|---|---|---|
| Path nodes | have | |
| Pen tool and Bézier point editing | **must** | a "Figma replacement" is not credible without it |
| Boolean operations (Skia PathOps, live or flattened) | **must** | |
| Outline stroke, flatten | should | |
| Vector networks | no | cut in product.md |

**Layout, text and styling**

| Feature | v1 | |
|---|---|---|
| Wrap, min/max size, constraints | **must** | on the roadmap |
| Mixed text styles within one text node | **must** | check what M4/M5 support; agents write rich text constantly |
| Blend modes, masks | **must** | |
| Rulers, layout grids | should | |
| CSS-style grid layout | could | OpenPencil has it via Taffy |

**Components and system**

| Feature | v1 | |
|---|---|---|
| Components, instances, overrides, variables | have | |
| Variants and component properties | **must** | |
| Variable modes (theming inside documents) | **must** | separate from the editor's single dark theme |
| Text and effect styles | should | |
| Libraries shared across files | should | |
| `DESIGN.md`-style rules (read or emit) | could | Stitch's convention |

**Motion, 3D and audio**

| Feature | v1 | |
|---|---|---|
| Timeline, blocks, springs, stagger, stage, camera | have | |
| Audio track (import, trim, mix into the MP4), waveform | **must** | Raylight's launch videos all have sound; agents can make the audio files themselves |
| Video clips and screen recordings as layers | **must** | launch videos show the real product |
| Agent tool to check sound against beats (like `check_sync`) | should | |
| Per-character text animation, a motion preset library | should | |
| glTF devices, more environments | should | |
| Graph (curve) editor | could | |
| Linux/Windows screen recorder | could | Raylight's capture is Mac-only |

**Assets and templates**

| Feature | v1 | |
|---|---|---|
| Starter templates (`mobile-app`, `launch-video`, social formats) | **must** | planned in mcp.md; not built |
| A bundled icon set (Lucide ISC, or Phosphor/Tabler MIT) | **must** | §7.1 |
| Iconify search with each set's licence in the result | should | filter out non-permissive sets |
| Sample library of motion recipes (resources) | should | |

**AI-native**

Klein brings no model; the user's agent is the AI.

| Feature | v1 | |
|---|---|---|
| Accessibility lint: contrast (WCAG), touch target, minimum text size, flashing (2.3.1), reduced-motion variant | **must** | LottieFiles and OpenPencil lint for accessibility |
| Design-system lint: unbound colours, off-scale spacing or type | should | `unbound-color` is already planned |
| Compare to a reference image (SSIM plus a heat map) | should | Spline has it |
| Rendered diff between two revisions | **must** | `klein diff`; feeds review |
| Critique prompt or skill (`review_design`) | **must** | needs no tool budget |
| Style transfer: apply another document's variables and styles | could | |
| Generate images in Klein | no | the agent's job |

**History and review**

| Feature | v1 | |
|---|---|---|
| Per-actor undo, revert in any order, approvals | have | |
| Named checkpoints in history | should | Figma `save_file_version`; Klein has revisions but no labels beyond the transaction label |
| A git merge driver for `.klein` | should | the file merges like code; a driver resolves node-level conflicts |
| Branching beyond git | no | git is the branch model |

**Comments**

| Feature | v1 | |
|---|---|---|
| Comments anchored to nodes, stored in the file, readable and resolvable by agents | should | Figma, pen.dev and Spline expose comments to agents. Without multiplayer, comments are the asynchronous channel between people and agents |

**Hosted and remote**

| Feature | v1 | |
|---|---|---|
| Streamable HTTP on loopback | should | on the roadmap |
| Hosted demo (in-tab session) | have at M10 | |
| Hosted multi-user service | could | owner's decision: no real-time human multiplayer at launch; a hosted mode brings OAuth, storage and cost |

**Multi-agent**

| Feature | v1 | |
|---|---|---|
| One actor per connection, tinted lane, `base_rev` | have | |
| Subtree leases or claims: an agent claims a frame, others get `locked` | should | pen.dev ships `spawn_agents`; parallel agents on one file is the next pain |
| Agent personas with permissions per actor: read-only reviewer, no-delete, export-only | should | needs a config file next to `.mcp.json`; enforced in the daemon, never by an argument the agent sets |

**Customisation**

| Feature | v1 | |
|---|---|---|
| Rebindable shortcuts | should | |
| Panel layouts (dock, collapse, save) | could | |
| Themes | no | owner decision 9: one dark theme |

**Extensibility**

| Feature | v1 | |
|---|---|---|
| Publish `@klein/core` (schema, ops, evaluate) as a library | should | the file format plus CLI plus MCP is the plugin system |
| Sandboxed script tool that compiles to ops in one transaction (QuickJS or similar) | should | gives loops and generation without giving up review; the answer to finding 3 |
| An in-editor plugin runtime | could | |

**Distribution**

| Feature | v1 | |
|---|---|---|
| npm with provenance | **must** (M10) | |
| MCP Registry `server.json` | **must** | |
| `.mcpb` bundle for Claude Desktop | should | |
| Agent Skill (`klein-design`, `klein-motion`) | **must** | |
| `klein doctor` | **must** (M10) | |
| GitHub Action | should | |
| Desktop shell | could | |

### 5.2 Must list, in one place

- SVG import
- Markup import
- Custom fonts
- Export sets
- HTML/CSS export
- GIF, WebM and PNG-sequence export
- Pen tool and booleans
- Wrap, min/max and constraints
- Mixed text styles
- Blend modes and masks
- Variants and variable modes
- Audio track
- Video clips as layers
- Templates
- A bundled icon set
- Accessibility lint
- Rendered revision diff
- Critique prompt or skill
- npm, MCP Registry and an Agent Skill
- `klein doctor`

### 5.3 What this means for the MCP surface

There is no room for a twentieth tool: 19 tools use 4,981 of 5,000 tokens. Ways to add surface without growing
definitions:
- Put workflows in an **Agent Skill** and **resources** (`klein://docs/*`, recipes, templates, icon search
  results). These cost nothing until read.
- Fold new verbs into existing tools:
  - Markup import becomes an op inside `klein_apply` (`{op:"markup", at, jsx}`), so it stays atomic and revertible.
  - Export sets go into `klein_render_image` (`targets[]`, `scales[]`).
  - Revision diff and reference compare become modes of `klein_check` or `klein_render_image` (`compare_to: rev |
    path`).
  - Fonts go through `klein_import_asset`.
  - GIF, WebM and Lottie are formats of `klein_export_video`, renamed `klein_export_media`.
  - Comments are a node kind (`comment`), written through `klein_apply` and found through `klein_find_nodes`.
- Re-measure the budget against real tokenizer counts. `bytes / 3` over-counts deliberately, and clients with tool
  search defer definitions. Consider raising the budget to about 6k tokens with `outputSchema` published.

## 6. Differentiators

These are ranked by how hard they are to copy and how much an agent feels them.

1. **Headless, local, account-free, and live when watched.** Every competitor found needs either a running app or
   tab, or a cloud account (§2.3). Klein's daemon owns the document either way, with one history. This is
   architecture (ADR 0001), not a feature a competitor adds in a sprint.
2. **Reviewable transactions.** Klein has per-actor undo that never erases later work, revert of any agent change in
   any order, and approvals keyed to the exact effect. The transaction log is the audit trail. Competitors offer
   version restore (Spline, Figma `save_file_version`) or plain undo (Raylight). None offer per-transaction revert
   that keeps later work. Extend it with personas and permissions, leases, a rendered diff per transaction, and an
   MCP App that lets a person approve from the chat.
3. **Deterministic renders.** The same document and `t` give the same bytes (asserted). The preview equals the
   export, and golden tests are possible. No competitor documents this. It makes `klein diff`, CI visual tests
   (a GitHub Action that fails a PR when a screen changes unexpectedly) and reproducible video possible. Publish it
   as a guarantee, with the caveats: 3D bytes are stable per painter, not across GPUs.
4. **Design, motion, 3D stage and video in one open file.** Raylight has this but only in the cloud. Spline has 3D
   and video, but no UI design or code export. Figma has design and 2D motion in beta. HyperFrames has video only as
   HTML code. OpenPencil has design only. Only Klein has all four locally, under MIT.
5. **Code round trip.** React + Tailwind export is already within a pixel in Chrome (`e2e/codegen.spec.ts`). Add
   markup import and HTML export, and Klein meets the "HTML is the canvas" tools on their ground while keeping a
   structured document that motion and 3D can address.
6. **Declarative ops, with scripts as an option.** Competitors give agents `eval`. Klein gives atomic,
   lint-checked, revertible ops, plus (proposed) a sandboxed script that produces ops. That keeps safety and
   review without losing loops.

**What is not a differentiator any more:** an MCP server; an open JSON format in git (pen.dev, OpenPencil); a
filmstrip (Raylight); free agent calls (Raylight's are free and uncapped); being open source (Penpot, OpenPencil,
HyperFrames).

## 7. Risks

### 7.1 Legal

| Risk | Detail | Mitigation |
|---|---|---|
| `.fig` format | Undocumented binary. Figma's Terms of Service (effective 2026-03-11) forbid reverse engineering the Services. Community files carry a licence with a similar clause. OpenPencil and pen.dev import `.fig` anyway; interoperability exceptions (EU Software Directive art. 6, US DMCA §1201(f)) may apply, but this is not legal advice. Figma can change the format at any time | No `.fig` parsing in v1. Use SVG import plus a Figma plugin that exports through the Plugin API, or the REST API with the user's own token |
| Trademarks: competitors | Naming Figma or Raylight in comparisons is nominative use; logos and UI likeness are not | Text names only, factual claims with dates; keep product.md's narrowed "Figma replacement" wording; no look-alike UI (risks.md R9) |
| Trademark: "Klein" | Not cleared (decisions.md #5). Klein Tools is a large hand-tools brand; "Klein Design, Inc." holds 5 US marks of unknown scope; no design tool named Klein was found | Run a USPTO/EUIPO search in classes 9 and 42 before M10; keep `klein-studio` as the package name |
| Device likeness | Apple's marketing guidelines: Apple product images used "as is"; generic devices must not include details unique to Apple products (Home button, sensor housing, Ring/Silent switch, volume controls); no Apple logo | Procedural devices stay generic; bought models are checked for logos and trade dress and kept out of the repo (decisions.md #8) |
| Icon sets | Lucide: ISC (Feather-derived parts MIT). Phosphor, Tabler, Heroicons: MIT. Material Symbols: Apache-2.0. Font Awesome Free: icons CC BY 4.0 (attribution), fonts OFL, code MIT. Iconify aggregates sets under mixed licences, including some share-alike and GPL | Bundle one ISC or MIT set with its notice. For Iconify, return `license` with each icon and refuse non-permissive sets by default |
| Fonts | SIL OFL allows bundling and embedding but not selling the font alone, and has Reserved Font Name rules for modified versions. Google Fonts mixes OFL, Apache-2.0 and the Ubuntu Font Licence. Apple's SF fonts must never ship (risks.md R7) | Record each font's licence in the asset store; code export references fonts and does not copy them unless the licence allows it |
| Lottie | Spec 1.0 / 1.0.1 by the Lottie Animation Community (Linux Foundation); lottie-web and dotlottie-web are MIT | Low risk; implement against the spec |
| Codecs | H.264/HEVC patent pools (risks.md R7). AV1 is royalty-free under AOMedia's licence, but third-party pools assert patents | Unchanged: system or user-supplied FFmpeg, NVENC through the driver |
| Dependencies | Remotion (paid above 3 people), tldraw SDK (licence key) | Not used; CI licence allowlist (risks.md R7) |

### 7.2 Technical

| Risk | Detail | Mitigation |
|---|---|---|
| MCP spec churn | 2026-07-28 removes `initialize` and sessions and deprecates Roots. Klein's SDK speaks 2025-11-25. Clients will straddle both for a year | Follow the official SDK's 2026-07-28 release; keep 2025-11-25 working; contract tests for both versions |
| Tool budget | 4,981 / 5,000 | §5.3 |
| Skia text vs browser text | HTML/CSS export and markup import widen the surface where CanvasKit's line breaking differs from Chrome's | Extend `e2e/codegen.spec.ts` to text-heavy fixtures; lint when a text box would wrap differently |
| SVG import fidelity | Filters, masks, `<use>`, CSS in SVG | Support a documented subset; report what was dropped as `warnings`, like code export does |
| Boolean ops and pen tool | Robustness of PathOps on degenerate paths; hit-testing performance | Property tests; Rust/WASM only if profiling asks (decisions.md #1) |
| Audio | Sync, resampling and mixing in the NVENC sidecar | The sidecar muxes; the editor previews with WebAudio; frame-exact offsets |
| Headless Chrome dependency | 3D stills and video need Chrome (`KLEIN_CHROME`) | `klein doctor`; clear errors (already done) |
| Script tool | A sandbox escape or a denial of service in the shared daemon | QuickJS-in-WASM with memory, time and op caps; no I/O; output is ops only |
| MCP Apps rendering | Uneven host support (an open bug report of UI not rendering in Claude Desktop) | Text and image fallback always; the App is an enhancement |

### 7.3 Scope

- **Same failure mode as R1, larger now.** §5's must list is roughly another M4 to M9 of work. The thesis features
  are agent, live, film. Sequence the work so that every step is demoable, in this order:
  1. Agent surface: skill, resources, prompts, Tasks/progress, MCP App, export sets.
  2. Markup round trip: markup import, HTML export.
  3. Vector: SVG import, pen tool, booleans.
  4. Video completeness: audio, clips, GIF/WebM.
  5. Variants and modes.
  6. Diff and accessibility lint.
- **Don't chase HTML canvases on their terms.** Klein's value is the structured, animatable, reviewable
  document. Markup is an import and export format, not the storage model.
- **A hosted mode would turn a local tool into a service** with OAuth, storage, abuse handling and cost. Keep it as
  "could" unless the portfolio goal changes.
- **Competitive speed.** Figma Motion's 3D, OpenPencil's pace (10.8k stars in ten months) and Raylight's free design
  tier can each close a gap in months. Lean on the architectural differentiators (§6, items 1 to 3), which they
  cannot copy quickly.

## 8. Source list

All accessed 2026-12-18. Source dates in brackets where the page gives one.

| # | Source | URL |
|---|---|---|
| 1 | Raylight home | https://raylight.app |
| 2 | Raylight pricing | https://raylight.app/pricing |
| 3 | Raylight MCP | https://raylight.app/mcp |
| 4 | Sulat, "Raylight 3.0 is a free design canvas for agents" [2026-12-08] | https://news.sulat.com/2026/12/08/raylight/ |
| 5 | LaunchVideo directory, Raylight 3.0 launch (*secondary*) | https://www.launchvideo.com/directory/raylight-app-2 |
| 6 | Figma MCP server docs | https://developers.figma.com/docs/figma-mcp-server/ |
| 7 | Figma MCP tools and prompts | https://developers.figma.com/docs/figma-mcp-server/tools-and-prompts/ |
| 8 | Figma MCP rate limits | https://developers.figma.com/docs/figma-mcp-server/rate-limits-access/ |
| 9 | Figma MCP server guide (community README) | https://cdn.jsdelivr.net/gh/figma/mcp-server-guide@main/README.md |
| 10 | Figma Motion announcement [2026-06-24] | https://www.figma.com/blog/introducing-figma-motion/ |
| 11 | Figma Motion export help | https://help.figma.com/hc/pl/articles/41307983648407 |
| 12 | Figma AI credits update | https://www.figma.com/blog/updates-to-ai-credits-in-figma/ |
| 13 | Figma pricing | https://www.figma.com/pricing/ |
| 14 | Figma Terms of Service [effective 2026-03-11] | https://www.figma.com/legal/tos/ |
| 15 | growthmethod, Figma MCP write access (*secondary*) | https://growthmethod.com/figma-mcp-server/ |
| 16 | pen.dev | https://www.pen.dev |
| 17 | pen.dev AI integration docs [2026-12-11] | https://docs.pencil.dev/getting-started/ai-integration |
| 18 | Penpot MCP help | https://help.penpot.app/mcp/ |
| 19 | Smashing Magazine, Penpot MCP [2026-01] | https://smashingmagazine.com/2026/01/penpot-experimenting-mcp-servers-ai-powered-design-workflows/ |
| 20 | OpenPencil README (GitHub API) | https://github.com/open-pencil/open-pencil |
| 21 | Paper MCP docs | https://paper.design/docs/mcp |
| 22 | Paper pricing | https://paper.design/pricing |
| 23 | Braintrust, Paper vs Figma MCP [2026-07-20] | https://www.braintrust.dev/evals/paper-vs-figma-mcp |
| 24 | tldraw agent starter kit | https://tldraw.dev/starter-kits/agent |
| 25 | tldraw FAQ (Computer is closed) | https://tldraw.dev/faq |
| 26 | Onlook repository | https://github.com/onlook-dev/onlook |
| 27 | v0 pricing (*secondary*) | https://dupple.com/learn/v0-pricing |
| 28 | Lovable plans and credits | https://docs.lovable.dev/introduction/plans-and-credits |
| 29 | Google Stitch announcement | https://blog.google/innovation-and-ai/models-and-research/google-labs/stitch-ai-ui-design/ |
| 30 | divriots, Stitch to Figma export | https://divriots.com/blog/divriots-powers-google-stitch-export-feature |
| 31 | Anthropic, Introducing Claude Design [2026-04-17] | https://www.anthropic.com/news/claude-design-anthropic-labs |
| 32 | TechCrunch, Claude Design [2026-04-17] | https://techcrunch.com/2026/04/17/anthropic-launches-claude-design-a-new-product-for-creating-quick-visuals/ |
| 33 | Rive MCP docs | https://rive.app/docs/editor/ai/mcp |
| 34 | LottieFiles, "Lottie Creator now speaks MCP" [2026-04-15, updated 2026-11] | https://lottiefiles.com/blog/working-with-lottie-animations/your-ai-can-now-control-lottie-creator-heres-what-that-actually-means |
| 35 | LottieFiles Creator MCP docs | https://docs.lottiefiles.com/en/creator/13_ai-tools/lottie-creator-mcp |
| 36 | Jitter pricing | https://jitter.video/pricing/ |
| 37 | Spline MCP server docs | https://docs.spline.design/generate/spline-mcp-server |
| 38 | Spline V2 blog [2026-08-20] | https://blog.spline.design/spline-v2 |
| 39 | Remotion licence and pricing | https://www.remotion.dev/docs/license/pricing |
| 40 | Remotion agents: skills over MCP | https://www.remotion.dev/docs/agents/skills-over-mcp |
| 41 | Motion Canvas, Revideo, HyperFrames, Remotion repositories (GitHub API: stars, licence, last push) | https://github.com/motion-canvas/motion-canvas, https://github.com/midrender/revideo (formerly redotvideo), https://github.com/heygen-com/hyperframes, https://github.com/remotion-dev/remotion |
| 42 | MCP spec changelog, 2026-07-28 | https://modelcontextprotocol.io/specification/latest/changelog |
| 43 | MCP extensions overview | https://modelcontextprotocol.io/extensions/overview |
| 44 | SEP-1865 MCP Apps | https://modelcontextprotocol.io/seps/1865-mcp-apps-interactive-user-interfaces-for-mcp |
| 45 | ext-apps issue #671 (UI not rendering) | https://github.com/modelcontextprotocol/ext-apps/issues/671 |
| 46 | Claude blog, "Bringing MCP 2026-07-28 to Claude" [2026-07-28] | https://claude.com/blog/bringing-mcp-2026-07-28-to-claude |
| 47 | Claude Code MCP tasks and elicitation (*secondary*) | https://www.developersdigest.tech/blog/claude-code-mcp-tasks-elicitations-long-running-tools-2026 |
| 48 | Anthropic, "Writing effective tools for agents" [2025-09-11] | https://www.anthropic.com/engineering/writing-tools-for-agents |
| 49 | Anthropic, "Code execution with MCP" [2025-11] | https://www.anthropic.com/engineering/code-execution-with-mcp |
| 50 | npm registry: `@modelcontextprotocol/sdk` 1.32.3 [2026-12-17], `@modelcontextprotocol/ext-apps` 2.2.0 | https://www.npmjs.com/package/@modelcontextprotocol/sdk |
| 51 | Lottie 1.0 specification (Linux Foundation) [2024-09-17] | https://www.linuxfoundation.org/press/lottie-animation-community-announces-lottie-v1.0-specification |
| 52 | Lottie spec site | https://lottie.github.io |
| 53 | Apple marketing resources and identity guidelines | https://developer.apple.com/app-store/marketing/guidelines/ |
| 54 | Icon and font licences (GitHub API licence fields: lucide, phosphor-icons/core, tabler-icons, heroicons, material-design-icons, Font-Awesome, rsms/inter) | https://github.com/lucide-icons/lucide, https://github.com/FortAwesome/Font-Awesome |
| 55 | Trademark directory, Klein Design, Inc. (*secondary*) | https://trademarkdir.com/owner/klein-design-inc |

Not verified: Raylight's changelog page returned no content; prices hidden on Jitter's page; Paper's and Penpot's
remote tool lists; exact Claude Code version numbers for Tasks and elicitation; the Font Awesome attribution method;
the "Klein" trademark position, for which no USPTO or EUIPO search was run.
