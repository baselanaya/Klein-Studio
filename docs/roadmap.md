# Klein: roadmap

Status: proposal, 2026-12-16. From an empty repository to a portfolio launch, sized for one developer.
Reads with [product.md](product.md), [architecture.md](architecture.md) and [mcp.md](mcp.md).

## 1. Principles

- Every milestone ends with something runnable and a test that proves it.
- Agent-first order: the core, the daemon and the MCP server come before the editor UI. The first public demo (M2)
  has no UI at all, which removes the largest risk (the document model) before the most expensive work (the editor).
- One mutation path, one owner per document and one evaluate from the first day. Nothing is added that bypasses them.
- Estimates are focused developer-days and are guesses with a wide error (plus or minus a third). Total: about 90
  days, roughly 18 weeks full-time. The first draft said 65; adversarial review judged the editor milestones at
  about half their real size, and the numbers below were raised.

## 2. Repository layout and tooling

```
klein/
  package.json            npm workspaces (pnpm is not installed on the dev machine; npm needs nothing extra)
  tsconfig.base.json      strict, noUncheckedIndexedAccess, exactOptionalPropertyTypes
  biome.json              lint + format (one tool)
  vitest.config.ts
  packages/
    core/                 @klein/core     pure: schema, doc, ops, session, evaluate, lint, codec
    render/               @klein/render   /2d CanvasKit painter, /stage three.js painter
    codegen/              @klein/codegen  React + Tailwind export
    host/                 @klein/host     Node: daemon, workspace sandbox, document store, headless render, encoders
    mcp/                  klein-studio    the published package: CLI `klein` + MCP server (decisions 5)
  apps/
    editor/               Vite + React editor
                          (no apps/site: the demo is a route on the portfolio site, decisions 7)
  fixtures/               .klein documents, golden PNGs, golden frame sets, old format versions
  docs/                   this folder; adr/ for decisions
  GLOSSARY.md
```

| Concern | Choice | Why |
|---|---|---|
| Language | TypeScript 5, strict, ESM | one language across core, host, editor |
| Runtime | Node 22.18+ (dev machine has 26) | runs TypeScript sources directly in development (type stripping); the published package is built to JavaScript |
| Packages | npm workspaces | already installed; nothing to add |
| Schema | zod 4 | one table gives types, validation and JSON Schema |
| Tests | Vitest, fast-check, Playwright | unit, property, end-to-end and visual |
| Lint/format | Biome | one fast tool |
| Package build | tsdown (at M2, when the CLI is first run by an agent) | Node will not strip types inside `node_modules`, so the published `bin` must be JavaScript |
| Editor build | Vite + React 19 | the editor is a client-only app; Next.js would add a server it does not need |
| Editor UI | Tailwind, Radix primitives, Motion (springs), Zustand (view state only) | accessible primitives, interruptible springs |
| 2D | canvaskit-wasm | same pixels in browser and Node (verified, R-S1) |
| Layout | yoga-layout | flexbox semantics that map to code export (verified, R-S1) |
| 3D | three.js, postprocessing | WebGL2 everywhere |
| Video | Mediabunny over WebCodecs; FFmpeg later | MPL-2.0, replaces mp4-muxer |
| MCP | @modelcontextprotocol/server and /client (v2) | official SDK |
| Ordering | fractional-indexing | small, well-tested; subtle to write by hand |
| CI | GitHub Actions | free for public repositories (the repository is private until the 0.x preview, decisions 19) |

Not used: Next.js for the editor, Remotion (licence limits and a different rendering model), a CRDT library.
Rust: `crates/klein-encode` (NVENC sidecar, M8), per [decisions.md](decisions.md).

## 3. Milestones

Each has a goal, scope, acceptance criteria and tests. "Done" means the criteria pass in CI.

### S0. Verification spike (half a day, before any code)

Throwaway. Settles the facts the platform decision rests on (architecture §1.2):

- `chrome://gpu` on the dev machine shows WebGL2 hardware-accelerated.
- A page encodes 60 frames of 1080p with WebCodecs; note which codecs `isConfigSupported` accepts and the speed.
- A page served from `http://localhost:<port>` opens a WebSocket to a loopback server with no permission prompt.
- A ten-line stdio MCP server is listed by Claude Code and Codex.

If any fails, stop and revisit the platform decision. Record results in research.md.

### M0. Document core (5 days) — start here

**Goal:** a validated, versioned document that can be loaded, edited through transactions, undone and saved, from a CLI.

Scope: workspace and CI; property table for `document`, `page`, `frame`, `rect`, `text`; `parse`/`serialize`;
ops with temp refs; `Session` with apply, dry-run, idempotency key, per-actor compare-and-restore undo, subscribe;
`klein validate`, `klein apply`, `klein new` run from source.

Acceptance:
- `klein validate fixtures/hello.klein` exits 0; an invalid file exits 1 and prints each problem with a path.
- `klein apply fixtures/hello.klein tx.json` writes the file; `git diff` shows only added node lines.
- CI is green on push.

Tests: unit tests for each op and each problem code; property tests for invariants 1 to 4 of architecture §4.4,
including two-actor undo.

The task-level plan is in [plans/m0-document-core.md](plans/m0-document-core.md).

### M1. Evaluate and headless stills (8 days)

**Goal:** `klein render file.klein --node <id> -o out.png` draws a designed frame with no browser.

Scope: remaining static kinds (`ellipse`, `line`, `path`, `image`, `group`); fills (solid, linear, radial, image),
strokes, radius, shadow, blur; auto-layout through Yoga including `mainAlign` and `crossAlign`; text through CanvasKit
paragraphs with bundled fonts; `evaluate` for pages and frames (no instances yet); the 2D painter on a CPU surface;
`lint` (overflow, clipped text, overlap); asset store by hash; `copy` op; PNG and SVG output.

Acceptance:
- Five fixture documents render to PNGs that match stored goldens byte for byte, on Linux CI and the dev machine.
- A frame with `layout: column`, a `fill` child and a `hug` child lays out as the equivalent CSS flexbox does
  (checked against numbers computed by hand in the test).
- `klein check` reports a text node that overflows its parent.

Tests: golden stills; layout unit tests; property: hug frames contain their children; `evaluate` determinism.

The task-level plan is in [plans/m1-evaluate-stills.md](plans/m1-evaluate-stills.md).

### M2. Daemon and MCP server (8 days) — first demo

**Goal:** an agent designs a screen in a `.klein` file and checks its own work, with no editor, and two agent
clients on one file cannot corrupt it.

Scope: the daemon with single ownership per real path, discovery file with exclusive create, version check, mutual
HMAC, detached start, idle exit; save-after-commit with content-hash check and conflict file; crash journal; path
sandbox and write allowlist per connection; `klein mcp` over stdio as a front end; `klein_list_documents`,
`klein_create_document`, `klein_get_outline`, `klein_get_nodes`, `klein_find_nodes`, `klein_get_schema`,
`klein_apply`, `klein_check`, `klein_render_image`, `klein_get_history`, `klein_revert`, `klein_import_asset`;
`Session.revert/restore`; token caps; package build so `npx` can run it.

Acceptance:
- From Claude Code, one prompt produces a plausible mobile settings screen in a new file, and the transcript shows
  the agent fixing at least one issue that `issues` or a still revealed.
- Two MCP clients applying to the same file interleave without losing either's edits (scripted test).
- `git checkout` of the file while it is open is never overwritten: the next apply works on the checked-out content.
- All tool definitions together are under 5,000 tokens; `klein_get_outline` on a 5,000-node fixture paginates and
  stays under the 20,000-token cap.
- Refused, each with a test: a path outside the root; a symlink pointing outside; a path through `.git/`; a root of
  the home directory; importing a non-image file as an asset.

Tests: MCP contract tests through the SDK client; sandbox and daemon tests; the first five evaluation questions.

Deliverable: a short recording. This is already a portfolio piece.

### M3. Viewer and live agent (7 days) — second demo

**Goal:** `klein open file.klein` shows the document in the browser, and the agent's edits appear as they happen.

Scope: daemon serves the editor on `http://localhost` with one-time-code sign-in; editor shell with the design
tokens of product.md §8; CanvasKit WebGL canvas with pan, zoom and culling; `DocClient` with `RemoteDoc` and
`LocalDoc`; replica updated from the daemon's ordered ops; click and marquee selection (read-only); layers tree
(read-only); agent presence on canvas; the agent lane as a list (label, actor, hover highlights what it touched);
`klein_open_in_editor`, `klein_get_editor_state`; per-session MCP call log.

Acceptance:
- With the editor open, `klein_apply` from Claude Code shows new nodes within 100 ms, tinted for that agent, as one
  chip in the lane.
- Closing the tab and calling a tool again works; reopening shows the same history.
- Two tabs on one file stay identical.
- A page from another origin cannot connect to the daemon (test).
- Pan and zoom hold 60 fps on the 5,000-node fixture.

Tests: Playwright with a scripted MCP client; daemon auth tests; replica property test (replica equals the
daemon's document after any sequence of transactions).

### M4. Direct manipulation (12 days)

**Goal:** a person can design in the editor.

Scope: `Session.gesture` and the preview overlay; move, resize, rotate, multi-select; create frame, rectangle,
ellipse, line, text, image; layers tree editing (rename, reorder, reparent by drag); properties panel for geometry,
fills, strokes, radius, effects, text properties; colour picker; undo and redo; keyboard map; springs and
interaction rules of product.md §8.

Acceptance:
- Open, draw a frame with three children, move and resize them, undo everything, redo, reload: the document
  round-trips.
- A drag is one undo step and holds above 55 fps on the 5,000-node fixture.
- An agent transaction that arrives during a drag is not lost when the drag commits (scripted test).
- Every action in this milestone is reachable from the keyboard; the layers tree passes an automated accessibility check.

Tests: Playwright end-to-end; visual regression of the chrome; performance fixture recorded.

### M5. Review, text and layout comfort (9 days)

**Goal:** agent work can be reviewed, and designing a real screen by hand is comfortable.

Scope: lane accept and revert with the list of what could not be reverted; before/after toggle; approval prompt for
destructive transactions and the `auto`/`ask` setting; in-canvas text editing (a hidden DOM input drives the
document, so the browser owns IME and clipboard); auto-layout controls; fixed/hug/fill; snapping, smart guides and
distance readouts; alignment and distribution; copy, paste, duplicate; command palette.

Acceptance:
- Reverting a chip removes that transaction's effects and nothing a later edit wrote; the lane shows what was kept.
- A transaction deleting a page waits for approval and fails cleanly on denial.
- Rebuild the M2 settings screen by hand in under five minutes (timed by the owner).
- Typing through an IME inserts the composed text correctly.

Tests: end-to-end for revert, approval and text entry (including composition events); snapping unit tests.

### M6. Motion: scenes, blocks, timeline (9 days)

**Goal:** animate any property and scrub it.

Scope: `scene` and `block` kinds; block sampler with the semantics of architecture §4.5; easing and the closed-form
spring; `evaluate` for scenes; timeline sheet (tracks per target, drag/resize blocks, playhead, play/pause, loop);
pose-to-pose recording; stagger preset for children and text lines; `klein_render_filmstrip`.

Acceptance:
- A title fades and slides in with a spring; scrubbing shows the same frame every time at the same `t`.
- Two overlapping blocks on one property behave as specified.
- An agent adds a staggered entrance to five list items in one batch and verifies it with a filmstrip.

Tests: property tests for block continuity and determinism; sampler unit tests for every rule, including the spring
formula at fixed points; timeline end-to-end.

### M7. Stage: devices and camera (9 days)

**Goal:** a design frame on a 3D phone with a moving camera.

Scope: `stage`, `device`, `camera` kinds; three.js stage painter; procedural phone, tablet and laptop with bezels and
believable materials; frame-to-screen texture; environment light and soft shadow; camera pose-to-pose from the
viewport; depth of field and bloom; `klein_suggest_camera`; headless Chrome render path in the daemon; visibility
reporting from tabs.

Acceptance:
- Editing a button's colour in the design updates the phone screen in the scene without any re-export.
- A two-shot camera move plays at 60 fps at 1080p on the dev machine.
- `klein_render_image` of a 3D scene works with the editor closed, and with the editor tab hidden.

Tests: stage visual regression with tolerance; texture-update test; headless render test in CI with software GL.

### M8. Video export (6 days)

**Goal:** an MP4 that matches the preview.

Scope: frame stepper; Rust `klein-encode` sidecar (raw RGBA over a pipe → NVENC, x264 fallback) for local and 4K exports; WebCodecs + Mediabunny encoder for the hosted demo; export dialog with progress and cancel;
jobs in the daemon; `klein_export_video`, `klein_job`; `klein export video` in the CLI.

Acceptance:
- A 10-second 1080p60 scene exports in 20 seconds or less on the dev machine, or the measured number is recorded and
  the FFmpeg encoder is pulled forward (risks R4).
- Golden-frame test: decoded frames match the preview painter's frames at 40 dB PSNR or better; frame count and
  duration are exact. CI runs it in Chrome (`channel: "chrome"`), because other Chromium builds may lack H.264.
- Cancelling leaves no partial file.

Tests: golden frames in CI; job lifecycle tests.

### M9. Components, variables, code export (11 days)

**Goal:** enough design-system support to call it a design tool, and code out.

Scope: component flag on frames, `instance` kind, expansion in `evaluate`, overrides by NodeAddr, orphan handling;
`variable` kind and binding UI; `@klein/codegen` React + Tailwind (auto-layout to flex, variables to CSS variables,
components to React components); `klein_export_code`.

Acceptance:
- Changing a component updates every instance; an override survives the change.
- Changing a colour variable updates every bound node, including on the device screen in a scene.
- An exported settings screen compiles, and in a browser each element's box is within 1 px of its box in Klein
  (boxes, not pixels: browser and Skia text rasterise differently).

Tests: instance and override property tests; codegen snapshot tests; rendered-box comparison.

### M10. Launch (7 days)

> Superseded by [plans/v1-product.md](plans/v1-product.md) (proposal, 2026-12-18): fix-first, then M10 to M17 with launch last.

**Goal:** something a stranger can try in a minute and an engineer can judge in ten.

Scope: package name chosen and published with provenance; hosted demo (static, in-tab Session, sample documents);
landing page; README with the two-minute recording; docs for the file format and the MCP tools; full evaluation set;
`klein doctor`; licence, notices and trademark check ([risks.md](risks.md)); the launch video, made in Klein by an agent.

Acceptance:
- `npx klein-studio open` works on a clean Linux, macOS and Windows machine with Node and Chrome.
- The demo URL loads to an editable sample in under three seconds on a laptop.
- Every budget in architecture §11 is measured and reported, met or not.
- CI is green including nightly evaluations.

## 4. Sequence, cut line and honest durations

```
S0 -> M0 -> M1 -> M2 (demo 1: agent designs headless)
               -> M3 (demo 2: watch the agent work live)
               -> M4 -> M5
               -> M6 -> M7 -> M8 (demo 3: design to launch video)
               -> M9
                         -> M10 launch
```

| Plan | Contents | Days |
|---|---|---|
| Full | S0, M0 to M10 | about 90 (18 weeks) |
| With video, reduced design | M0 to M3; M4 without rotate, effects and layers editing (7); M5 lane and approvals only (3); M6 to M8; M9 variables and code export only (6); M10 (6) | about 75 (15 weeks) |
| No motion | M0 to M3; reduced M4; reduced M9; M10 | about 55 (11 weeks) |

There is no eight-week version that includes video. The thesis is M2, M3 and M6 to M8 (agent, live document, film);
cut from M4, M5 and M9 first, in that order of preference, and say what was cut. The launch demo (product.md §7)
needs variables and lane revert, so those two survive every cut.

Where each MVP feature of product.md §5 lands:

| Milestone | MVP features |
|---|---|
| M0 | open format, transactions, CLI validate/apply |
| M1 | all static node kinds, fills incl. gradients and image, strokes, radius, shadow, blur, auto-layout, sizing, layout lint, images, PNG and SVG export per node, path nodes |
| M2 | MCP read/edit/check/still/history, headless use, daemon |
| M3 | `klein open`, canvas pan/zoom, pages, live attach, agent lane (view), offline |
| M4 | select/move/resize/rotate, layers tree, properties panel, colour picker, undo/redo, keyboard |
| M5 | lane review and approvals, text editing, auto-layout controls, snapping and guides, command palette |
| M6 | scenes, blocks, easing and spring, stagger, filmstrip |
| M7 | 3D stage, devices, camera, depth of field and bloom |
| M8 | MP4 export, video through MCP |
| M9 | components, instances, overrides, variables, React + Tailwind export |
| M10 | hosted demo, three-OS smoke test, docs |

## 5. After launch (v1)

In rough order: desktop shell; glTF devices; Streamable HTTP transport; FFmpeg/NVENC encoder with 4K and AV1; markup
import; SVG file import; video clips as layers; real-time relay for people; variants and modes; pen tool and
booleans; audio track; GitHub Action; visual `klein diff`.

## 6. Execution

The detailed plan for M0 is written; later milestones get their own plan file when they start, because each depends
on what the previous one taught. Review the M0 plan before any code is written.
