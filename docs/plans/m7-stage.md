# M7 Stage: Devices and Camera Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** a design frame on a 3D phone with a moving camera: live in the editor, the same picture in a still an agent asks for with the editor closed or hidden.

**Architecture:** Three new kinds under a scene: `stage` (light, floor shadow, bloom), one `camera` and any number of `device`s. Their properties are ordinary animatable properties, so a camera move is two blocks and M6's sampler, timeline and pose-to-pose recording work on them unchanged. `evaluate` of a scene with a stage returns `stage: ResolvedStage`: the camera, the devices with their size and placement, and each device's screen as the frame's own `ResolvedScene`, evaluated from the document as it is (no re-export: the screen is the frame). A three.js painter in `@klein/render/stage` (browser only, loaded lazily) turns a `ResolvedStage` into pixels: procedural phone, tablet and laptop built around the screen's aspect, a studio environment, a soft floor shadow, depth of field and bloom from three's own addons. The editor draws the stage's canvas into its CanvasKit surface under the scene's 2D layers. Device geometry sizes and camera suggestions are pure maths in core, so the daemon can answer `klein_suggest_camera` without a GPU. The daemon has no WebGL: a still of a stage scene is painted by a visible editor tab of that document, else by a headless Chrome the daemon starts on the same bundle in render mode; either posts the PNG back behind the session cookie.

**Tech Stack:** as M6, plus `three` 0.187.0 (pinned, in `@klein/render`, lazily imported by the editor). No `postprocessing` package and no `puppeteer-core`: three's addons have the passes, and the daemon starts Chrome itself with `--remote-debugging-pipe` (no port) and never speaks CDP.

**Spec:** [../roadmap.md](../roadmap.md) M7; [../architecture.md](../architecture.md) §4.1, §5, §9; [../mcp.md](../mcp.md) §3, §5.4; [../decisions.md](../decisions.md) rows 1, 8, 9; [../risks.md](../risks.md) "Paid device models"; [../research.md](../research.md) S0; [m6-motion.md](m6-motion.md) Deviations.

## Global Constraints

- Everything in the M0 to M6 plans' Global Constraints still holds; one dark theme only (decision 9).
- World units are centimetres; angles are degrees. A device's screen is the frame it names, fitted to the screen's aspect.
- `evaluate` stays pure: the same `(doc, target, t)` gives the same `ResolvedStage`; the painter adds no randomness, so the same `t` gives the same frame on one machine.
- No Rust in M7 (decision 1: the sidecar is M8). No paid or third-party model is downloaded or committed; `assets/devices/` is gitignored and procedural devices are the fallback (decision 8).
- What the daemon serves or accepts stays behind the session cookie, the Host and Origin checks. Headless Chrome is started only by the daemon, on loopback, with `--remote-debugging-pipe` and no port, a private temporary profile, and is stopped (and its profile removed) on idle and on daemon exit; a pipe closed by a dead daemon ends it too.
- A still of a stage obeys the M1 limits: `max_px` at most 2048, the long edge capped by `MAX_STILL_SIDE`.
- three.js is imported only by `@klein/render/stage` and only through a dynamic `import()` in the editor: the 2D editor's first-paint bundle does not grow.
- Colour roles: ultramarine is the person, rose is agents, gold is time (camera blocks on the timeline are gold like every block).

## File Structure

```
packages/core/src/schema.ts         stage, camera, device in PROPS, DEFAULTS, CHILD_KINDS
packages/core/src/stage.ts          deviceSize, resolveStage, suggestCamera (pure maths, new)
packages/core/src/scene.ts          ResolvedStage, ResolvedDevice, ResolvedCamera
packages/core/src/evaluate.ts       a scene's stage; stage nodes draw no 2D layer
packages/core/src/apply.ts          `screen` takes a $ref and must name a frame
packages/render/src/stage/devices.ts  procedural phone, tablet, laptop (three.js, new)
packages/render/src/stage/painter.ts  createStagePainter: ResolvedStage -> canvas (new)
packages/render/src/stage/gltf.ts     manifest check and glTF device loader (new)
packages/host/src/editor.ts         render requests to tabs; POST /rendered/<id>; render tabs; /devices/*
packages/host/src/headless.ts       start, reuse and stop headless Chrome (new)
packages/host/src/tools.ts          klein_render_image of a stage scene; klein_suggest_camera
apps/editor/src/stage.ts            stage view for the canvas and stills in the browser (new)
apps/editor/src/canvas.ts           draws the stage under the scene's layers; orbit the camera
apps/editor/src/main.tsx            render mode (?render=1): no UI, answers render requests
apps/editor/src/ui/inspector.tsx    stage, camera and device sections
e2e/stage.spec.ts                   texture update, determinism, baselines, hidden/closed tab stills, fps (new)
scripts/demo-m7.ts                  docs/demo/m7-*.png and m7-stage.webm (new)
docs/devices.md                     what a bought model must provide and how to drop one in (new)
```

## Review Focus

1. **A device whose `screen` names a deleted frame, or a frame that is hidden**: the device shows a dark, blank screen; nothing throws (Task 1).
2. **A camera with `position` equal to `lookAt`, or looking straight down**: no NaN reaches three.js; the camera keeps a usable up vector (Task 1, Task 2).
3. **Headless Chrome missing or failing to start**: `klein_render_image` of a stage answers a plain refusal that says how to fix it (set `KLEIN_CHROME`), within its timeout, and leaves no process behind (Task 4).
4. **A render tab or person tab posting to `/rendered/<id>`** with a wrong id, no cookie, another Origin or an oversized body is refused; an id is good once (Task 4).
5. **The person zooms or pans while a stage plays**: the stage is re-rendered at the new size without stretching or a blank frame (Task 3).

---

### Task 1: Core — stage kinds, resolved stage, camera maths

**Files:** Create `packages/core/src/stage.ts`, `test/stage.test.ts`. Modify `schema.ts`, `types.ts`, `scene.ts`, `evaluate.ts`, `apply.ts`, `index.ts`.

```ts
// schema (all animatable; vectors mix component by component)
// stage  { environment: "studio"|"soft"|"night", floor: number /* y in cm */, shadow: 0..1, bloom: 0..3 }
//        defaults "studio", -10, 0.45, 0.2
// camera { position: [x,y,z], lookAt: [x,y,z], fov: 10..100, focus: >= 0 /* 0: the lookAt distance */, aperture: 0..1 }
//        defaults [0, 4, 60], [0, 0, 0], 30, 0, 0
// device { model: "phone"|"tablet"|"laptop", asset?: slug, screen?: id, position, rotation: [x,y,z] degrees,
//          finish: "graphite"|"silver"|"sand" }  defaults "phone", [0,0,0], [0,0,0], "graphite"
// CHILD_KINDS: scene += stage; stage: [camera, device]
export type Vec3 = readonly [number, number, number];
export function deviceSize(model: DeviceModel, aspect: number): { body: Vec3; screen: { w: number; h: number }; center: Vec3 };
export function resolveStage(source: Doc, sampled: Doc, scene: Id, env: Env): ResolvedStage | null;
export function suggestCamera(stage: ResolvedStage, target: Id | null, view: View, fill: number): { position: Vec3; lookAt: Vec3; fov: number };
```

- [x] Tests (red first): a scene with a stage evaluates to a `ResolvedStage` with the camera's sampled values at `t` (a block on `position` moves it); a device's `screen` is the frame's `ResolvedScene` and is the same object at two times when the frame is on a page; a deleted or non-frame `screen` gives `screen: null`; `screen: "$card"` resolves in one batch and naming a rect is `bad-value`; stage kinds draw no 2D layer; phone 15 cm tall whatever the aspect, a laptop's screen 30 cm wide; `suggestCamera` "front" puts the device's centre on the axis at a distance where its height is `fill` of the frame, hero views are 30° off, "top-down" is finite; camera at its lookAt gives finite numbers.
- [x] Implement; `npm run check`; commit `feat(core): stage, camera and device kinds; resolved stage; camera maths`.

### Task 2: The three.js painter and procedural devices

**Files:** Create `packages/render/src/stage/{devices,painter,gltf}.ts`, `packages/render/test/stage.test.ts`. Modify `packages/render/package.json` (`"./stage"` export).

```ts
export interface StagePainter {
  /** Draws the stage at w × h device pixels onto its own canvas and returns it. Skips work when nothing changed. */
  render(stage: ResolvedStage, background: string, w: number, h: number): HTMLCanvasElement | OffscreenCanvas;
  /** RGBA rows top first, of the last render. */
  pixels(): Uint8Array;
  dispose(): void;
}
export function createStagePainter(opts: {
  canvas?: HTMLCanvasElement | OffscreenCanvas;
  /** The 2D painter for a screen: RGBA at the given pixel size. */
  screen(scene: ResolvedScene, w: number, h: number): Uint8Array;
  /** Bought models by id, if any were found (gltf.ts). */
  models?: ReadonlyMap<string, DeviceModelAsset>;
}): StagePainter;
export function buildDevice(model: DeviceModel, finish: Finish, aspect: number): THREE.Group; // child "screen"
export function checkManifest(json: unknown): { ok: true; devices: Record<string, ManifestEntry> } | { ok: false; message: string };
export async function loadDeviceAsset(entry: ManifestEntry, url: string): Promise<DeviceModelAsset>;
```

- [x] Unit tests (red first, Node, no GL): `buildDevice` for each model has a mesh named `screen` whose bounding box matches `deviceSize(...).screen` to 0.1 cm and whose UVs span 0..1; finishes differ in material colour; `checkManifest` refuses a missing `screen` name, a `uv` outside 0..1, a file name with a slash; `loadDeviceAsset` finds the named screen mesh in a hand-made glTF fixture and gives it the screen material.
- [x] Painter: PMREM of `RoomEnvironment` per environment, a key light with PCF soft shadow on a `ShadowMaterial` floor at `floor`, ACES tone mapping, `BokehPass` when `aperture > 0`, `UnrealBloomPass` when `bloom > 0`; the screen is a `MeshBasicMaterial` texture (not tone-mapped) re-uploaded only when the screen's `ResolvedScene` object changes.
- [x] Commit `feat(render): three.js stage painter and procedural devices`.

### Task 3: Editor — the stage on the canvas, camera from the viewport, fold-ins

**Files:** Create `apps/editor/src/stage.ts`. Modify `canvas.ts`, `motion.ts` (vectors are posable), `ui/inspector.tsx`, `ui/layers.tsx` (icons), `actions.ts` ("Add stage" to a scene: stage, camera, a phone on the selected frame), text tool default fill, font select width.

- The canvas, on a scene with a stage, loads the stage module on first need and draws its canvas at the scene's rect under the 2D layers, at the on-screen pixel size (capped at the scene's size × dpr); a new `t`, a new document or a new size re-renders it.
- With the camera selected, a drag on the scene orbits the camera about `lookAt`, Shift+drag pans both, Alt+drag dollies; one gesture, one undo step; with Record on, the recording client turns it into a pose (camera blocks), so two poses are a two-shot move.
- Inspector: Stage (environment, floor shadow, bloom), Camera (position, look at, field of view, focus, aperture), Device (model, finish, screen frame, position, rotation).
- Fold-ins: new text gets `fills: [{kind:"solid", color: "#F4F4F5"}]` (text.primary of the dark theme) from the text tool; the core default stays `#000000` so existing files do not change. The font select truncates with an ellipsis instead of wrapping.
- [x] Unit tests (red first): `recordOps` turns a `set` of `position: [..]` at 1 s into a block; orbit maths (`orbit(pos, lookAt, dx, dy)` keeps the distance, clamps pitch to ±85°).
- [x] e2e (red first, `e2e/stage.spec.ts`): an agent builds scene + stage + camera + phone on a page frame; the canvas probe reports a stage drawn; changing a button's colour on the page changes the pixels at the phone's screen in the editor and in a still (texture update); a camera drag with Record on writes blocks; the text tool's new text is light; the font select's text is one line (its height equals a single-line select's).
- [x] Commit `feat(editor): the stage on the canvas; camera from the viewport`.

### Task 4: Daemon — stills of a stage from a tab or headless Chrome; klein_suggest_camera

**Files:** Create `packages/host/src/headless.ts`, `packages/host/test/headless.test.ts`. Modify `editor.ts`, `tools.ts`, `packages/mcp/src/cli.ts`, `apps/editor/src/main.tsx`, `doc-client.ts`.

```ts
// editor server
link(real: string, opts?: { render?: boolean }): string;     // render: lands on /?doc=…&render=1
render(real: string, req: RenderRequest, waitMs: number, from: "visible" | "render"): Promise<Uint8Array | null>;
// tab protocol: daemon → tab {type:"render", id, rev, target, t, maxSide}; tab → POST /rendered/<id> (image/png)
// headless.ts
export function headlessChrome(opts: { binary?: string; idleMs?: number; gpu?: boolean }): {
  ensure(url: () => string): Promise<void>; stop(): Promise<void>; readonly pid: number | undefined };
// tool
klein_suggest_camera in { doc, scene, target?: id /* a device; default every device */, view, fill? } out { position, lookAt, fov }
```

- Path: a visible person tab of the document (10 s), else a render tab, started on demand (20 s first time). Render tabs are not "attached" for `klein_get_editor_state` and are never asked for approval. Chrome binary: `KLEIN_CHROME`, else the first of `google-chrome-stable`, `google-chrome`, `chromium`, `chromium-browser` on PATH. GPU flags per S0 unless `KLEIN_CHROME_GPU=0`.
- [x] Tests (red first): POST `/rendered/<id>` without a cookie, from another Origin, with an unknown or used id, or over 32 MiB is refused; a render tab is not `attached`; `headlessChrome` with a binary that does not exist rejects with a message naming `KLEIN_CHROME`; `stop` leaves no process; `klein_suggest_camera` answers finite numbers and refuses a non-device target; tool definitions stay under 5,000 tokens.
- [x] e2e: `klein_render_image` of a stage scene with no tab open, then with the editor open and its tab hidden (headless both times), then with it visible (the tab): each a PNG of the scene's size whose screen region shows the frame's colour; two renders at the same `t` are byte-identical; afterwards no Chrome started by the daemon is left once it stops. CI runs it with software GL (`KLEIN_CHROME_GPU=0`).
- [x] Commit `feat(host): stills of a stage from a tab or headless Chrome; klein_suggest_camera`.

### Task 5: Acceptance, performance, demo, docs

- [x] Stage visual baseline (local GPU only, like the other baselines) with a 3D tolerance justified by measured run-to-run difference.
- [x] Perf: a two-shot camera move on a phone played at 1920 × 1080 in real Chrome on the GPU; median, p95, frames over budget. Not measured while another heavy program runs.
- [x] `scripts/demo-m7.ts` → `docs/demo/m7-*.png`, `m7-stage.webm`; look at each at full size.
- [x] `docs/devices.md`; README, GLOSSARY, architecture §4.1/§5/§9, mcp.md "As built in M7"; Deviations below.

## Deviations

- `ResolvedDevice` carries `position` and `rotation` (cm, degrees, XYZ order), not a matrix: the painter and `suggestCamera` both want them, and three builds its own matrix.
- One stage per scene and its first camera are used; more are allowed by the schema and ignored. `klein_suggest_camera` frames one device or all of them.
- Bloom's threshold is 1 and the composer does not tone map: at 0.82 with Neutral tone mapping in the last pass, a light screen glowed and washed out and the background came out black. A soft shoulder above white feeds the glow instead. The plain path (no glow, no blur) still uses Neutral.
- The glass front is a weak mirror (specular 0.25, a thin clearcoat): at full strength the key light was a white band across the bezel when face on.
- Headless Chrome uses ANGLE on desktop GL on the GPU: on Vulkan the headless WebGL context was lost after the first frame (found by the determinism test). CI sets `KLEIN_CHROME_GPU=0` (SwiftShader).
- A painter whose WebGL context is lost is made again and the stage redrawn; CI's Chrome runs with `--disable-gpu-watchdog`, since SwiftShader's first compile of three's shaders tripped the watchdog and left the first stage of a run empty.
- The stage canvas keeps its drawing buffer (`preserveDrawingBuffer`): CI's software GL showed an empty stage without it.
- The stage baseline is a still painted by the visible tab, compared at the editor's tolerance (`look`, 5 pixels): ten runs on the reference machine differed by no pixel, so no looser tolerance was justified.
- New text's fill is chosen by the editor (`#F5F5F7` on dark, `#111114` on light, by the luminance of the nearest filled ancestor); the core default stays an empty fill list.
- The font row gives the family two thirds of its width and the select truncates with an ellipsis.
- The stage is not drawn in the filmstrip (it is 2D, painted in Node) and is not in video export (M8).
- Test-first lapses: the painter, devices and glTF loader were written before their unit tests; the texture-update and camera-drag e2e tests passed on their first run because the code already existed.

## Left out on purpose

Video export (M8); instances and variables on screens (M9); more than one camera per stage and cuts between cameras; a stage in a filmstrip (2D layers only there for now); orbiting by touch; device shadows on each other beyond the floor; WebGPU.
