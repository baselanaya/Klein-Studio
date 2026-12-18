import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Doc, type Env, evaluate, type Id, type LintIssue, lint } from "@klein/core";
import { createRenderer, FONT_FILES, fontUrl, type Renderer, SHEET, toSvg } from "@klein/render";
import CanvasKitInit from "canvaskit-wasm";
import { type AssetStore, assetStore } from "./assets.ts";

export const MAX_STILL_SIDE = 16384;
export const MAX_FILMSTRIP_FRAMES = 24;

// CanvasKit and the fonts load once per process. The package is CommonJS: its `default` is the function.
let loaded: ReturnType<typeof load> | undefined;
async function load() {
  const ck = await CanvasKitInit.default();
  const fonts = FONT_FILES.map(({ family, file }) => ({
    family,
    data: new Uint8Array(readFileSync(fileURLToPath(fontUrl(file)))).buffer,
  }));
  return { ck, fonts };
}

// One renderer per assets folder: it keeps that folder's decoded images, which are named by content and so
// never go stale.
const renderers = new Map<string, { renderer: Renderer; store: AssetStore }>();
async function open(assetsDir: string) {
  let made = renderers.get(assetsDir);
  if (!made) {
    loaded ??= load();
    const { ck, fonts } = await loaded;
    const store = assetStore(assetsDir);
    made = { store, renderer: createRenderer(ck, fonts, (hash) => store.read(hash)?.bytes ?? null) };
    renderers.set(assetsDir, made);
  }
  // each call looks an asset up once, however often layout and lint ask for its size
  const seen = new Map<string, ReturnType<AssetStore["read"]>>();
  const read = (hash: string) => {
    if (!seen.has(hash)) seen.set(hash, made.store.read(hash));
    return seen.get(hash) ?? null;
  };
  const env: Env = { text: made.renderer.text, assets: { size: read } };
  return { renderer: made.renderer, env, read };
}

/** One painted image of a page or a design node: PNG bytes or SVG text. Throws an Error with a plain message. */
export async function renderStill(
  doc: Doc,
  target: Id,
  opts: { assetsDir: string; format: "png" | "svg"; scale?: number; maxSide?: number; t?: number },
): Promise<Uint8Array | string> {
  if (!((opts.scale ?? 1) > 0)) throw new Error("scale must be more than 0");
  const { renderer, env, read } = await open(opts.assetsDir);
  const scene = evaluate(doc, target, opts.t ?? 0, env);
  // `maxSide` lowers the scale until the long edge fits
  const long = Math.max(scene.size.w, scene.size.h);
  const scale = Math.min(opts.scale ?? 1, long > 0 ? (opts.maxSide ?? Infinity) / long : Infinity);
  const [w, h] = [Math.ceil(scene.size.w * scale), Math.ceil(scene.size.h * scale)];
  if (!(w > 0 && h > 0)) throw new Error(`nothing to draw: "${target}" has no area`);
  if (w > MAX_STILL_SIDE || h > MAX_STILL_SIDE)
    throw new Error(`the still would be ${w} x ${h}; the limit is ${MAX_STILL_SIDE} on a side`);
  return opts.format === "svg" ? toSvg(scene, read) : renderer.toPng(scene, scale);
}

/** What `evaluate`, `layout` and `lint` need for a document: real text measurement and the assets beside it. */
export const stillEnv = async (assetsDir: string): Promise<Env> => (await open(assetsDir)).env;

/** Lint for a page or a design node, with real text measurement and the assets beside the file. */
export async function check(doc: Doc, target: Id, assetsDir: string): Promise<readonly LintIssue[]> {
  return lint(doc, target, (await open(assetsDir)).env);
}

/**
 * Several stills of a scene on one PNG, in a grid, the time under each: what an agent looks at to see motion.
 * `maxSide` bounds the sheet's long edge; frames are never drawn larger than the scene.
 */
export async function renderFilmstrip(
  doc: Doc,
  scene: Id,
  opts: {
    assetsDir: string;
    times: readonly number[];
    columns?: number;
    maxSide?: number;
    /** Paints the whole scene, stage and all, at `t` and at most `maxSide` on its long edge (a render tab). */
    paint?: (t: number, maxSide: number) => Promise<Uint8Array>;
  },
): Promise<Uint8Array> {
  if (doc.nodes.get(scene)?.kind !== "scene") throw new Error(`"${scene}" is not a scene`);
  const n = opts.times.length;
  if (n < 1) throw new Error("a filmstrip needs at least one frame");
  if (n > MAX_FILMSTRIP_FRAMES) throw new Error(`a filmstrip has at most ${MAX_FILMSTRIP_FRAMES} frames`);
  const { renderer, env } = await open(opts.assetsDir);
  const frames = opts.times.map((t) => evaluate(doc, scene, t, env));
  const { w, h } = (frames[0] as (typeof frames)[number]).size;
  const cols = Math.min(Math.max(1, Math.floor(opts.columns ?? 4)), n);
  const rows = Math.ceil(n / cols);
  // what the sheet adds around the frames does not scale; the frames take what is left of `maxSide`
  const max = Math.min(opts.maxSide ?? 1600, MAX_STILL_SIDE);
  const across = (max - 2 * SHEET.pad - (cols - 1) * SHEET.gap) / (cols * w);
  const down = (max - 2 * SHEET.pad - (rows - 1) * SHEET.gap - rows * SHEET.label) / (rows * h);
  const scale = Math.min(1, across, down);
  if (!(Math.floor(w * scale) >= 8 && Math.floor(h * scale) >= 8))
    throw new Error(
      "the frames would be too small to see: ask for fewer frames, more columns or a larger max_px",
    );
  // floor, so rounding a frame up never pushes the sheet past `maxSide`
  const fit = Math.min(Math.floor(w * scale) / w, Math.floor(h * scale) / h);
  // a scene with a stage is painted whole elsewhere, one frame at a time (architecture §9)
  const side = Math.ceil(Math.max(w, h) * fit);
  const pictures: Uint8Array[] = [];
  if (frames[0]?.stage && opts.paint) for (const t of opts.times) pictures.push(await opts.paint(t, side));
  else if (frames[0]?.stage) throw new Error("a scene with a stage is 3D: it needs a browser to paint it");
  return renderer.toSheet(
    frames,
    opts.times.map((t) => `${t.toFixed(2)} s`),
    cols,
    fit,
    pictures,
  );
}
