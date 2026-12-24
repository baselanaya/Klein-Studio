/**
 * The 3D stage in the browser: three.js is fetched the first time a scene with a stage is shown or asked for, so
 * the 2D editor never pays for it. One painter per tab, shared by the canvas and by stills.
 */
import { type Doc, type Env, evaluate, type Id, type ResolvedScene } from "@klein/core";
import type { Renderer } from "@klein/render";
import type { DeviceAsset, StagePainter } from "@klein/render/stage";

/** The M1 still limit (host/still.ts): no side of a still is longer. */
const MAX_STILL_SIDE = 16384;

/** What a picture can wait for: the images and clip frames it shows (the editor's assets give it). */
type Deps = {
  renderer: Renderer;
  env: Env & { assets: { ready?(keys: readonly string[]): Promise<boolean> } };
};

/**
 * The scene at `t` once every image and clip frame it shows has arrived: a picture that is kept (a still, a video
 * frame) never has a missing image or a stand-in frame in it. A file that arrived can change a size, so the scene
 * is evaluated again until nothing new comes; one that never comes is drawn without, as on the canvas.
 */
async function settled(deps: Deps, doc: Doc, target: Id, t: number): Promise<ResolvedScene> {
  for (;;) {
    const scene = evaluate(doc, target, t, deps.env);
    const keys = scene.layers.flatMap((l) =>
      l.style.fills.flatMap((f) => (f.kind === "image" ? [f.asset] : [])),
    );
    if (!keys.length || !(await deps.env.assets.ready?.(keys))) return scene;
  }
}

let loading: Promise<StagePainter> | undefined;

/** Bought models named in the editor server's devices folder, if it has any (docs/devices.md). */
async function models(m: typeof import("@klein/render/stage")): Promise<Map<string, DeviceAsset>> {
  const found = new Map<string, DeviceAsset>();
  // a pack opened from a file asks nothing outside its folder, the hosted demo has no server, and the devices folder
  // is the owner's, not a guest's (M20, main.tsx): procedural devices
  if (
    location.protocol === "file:" ||
    import.meta.env.MODE === "demo" ||
    new URLSearchParams(location.search).get("guest") === "1"
  )
    return found;
  try {
    const response = await fetch("/devices/manifest.json");
    if (!response.ok) return found; // none installed: procedural devices
    const checked = m.checkManifest(await response.json());
    if (!checked.ok) {
      console.warn(`assets/devices/manifest.json: ${checked.message}`);
      return found;
    }
    for (const [id, entry] of Object.entries(checked.devices))
      try {
        found.set(id, await m.loadDeviceAsset(id, entry, `/devices/${encodeURIComponent(entry.file)}`));
      } catch (e) {
        console.warn((e as Error).message);
      }
  } catch {
    // no server to ask: procedural devices
  }
  return found;
}

/** The tab's stage painter, made on first use. */
export async function stagePainter(renderer: Renderer): Promise<StagePainter> {
  // a painter whose context the browser took away (software GL's watchdog, a GPU reset) is made again
  if (loading && (await loading).lost) loading = undefined;
  loading ??= import("@klein/render/stage").then(async (m) =>
    m.createStagePainter({
      screen: (scene, w, h) => renderer.toRgba(scene, w, h),
      models: await models(m),
    }),
  );
  const made = loading;
  // a load that failed (the network, a server restarted with new chunks) is tried again on the next ask
  made.catch(() => {
    if (loading === made) loading = undefined;
  });
  return made;
}

/**
 * A still as PNG bytes, painted here: the stage by three.js under the 2D layers by CanvasKit. The same picture
 * the daemon would paint for a 2D target, and the only way to paint one with a stage.
 */
export async function stillPng(
  deps: Deps,
  doc: Doc,
  target: Id,
  t: number,
  maxSide: number,
): Promise<Uint8Array> {
  const scene = await settled(deps, doc, target, t);
  const long = Math.max(scene.size.w, scene.size.h);
  const scale = Math.min(1, Math.min(maxSide, MAX_STILL_SIDE) / long);
  const [w, h] = [Math.ceil(scene.size.w * scale), Math.ceil(scene.size.h * scale)];
  if (!scene.stage) return deps.renderer.toPng(scene, scale);
  const painter = await stagePainter(deps.renderer);
  painter.render(scene.stage, scene.background, w, h);
  return deps.renderer.toPng(scene, scale, painter.pixels());
}

/**
 * One video frame, RGBA rows top first, w × h: the still's picture at `t` (stage under the layers), at the largest
 * scale that fits. The frame stepper calls it at `t = i / fps` (architecture §9), here and in the render tab.
 */
export async function framePixels(
  deps: Deps,
  doc: Doc,
  target: Id,
  t: number,
  w: number,
  h: number,
): Promise<Uint8Array> {
  const scene = await settled(deps, doc, target, t);
  if (!scene.stage) return deps.renderer.toFrame(scene, w, h);
  const painter = await stagePainter(deps.renderer);
  painter.render(scene.stage, scene.background, w, h);
  return deps.renderer.toFrame(scene, w, h, painter.pixels());
}
