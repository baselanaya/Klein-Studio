import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Doc, type Env, evaluate, type Id, type LintIssue, lint } from "@klein/core";
import { createRenderer, FONT_FILES, fontUrl, type Renderer, toSvg } from "@klein/render";
import CanvasKitInit from "canvaskit-wasm";
import { type AssetStore, assetStore } from "./assets.ts";

export const MAX_STILL_SIDE = 16384;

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
  opts: { assetsDir: string; format: "png" | "svg"; scale?: number; maxSide?: number },
): Promise<Uint8Array | string> {
  if (!((opts.scale ?? 1) > 0)) throw new Error("scale must be more than 0");
  const { renderer, env, read } = await open(opts.assetsDir);
  const scene = evaluate(doc, target, 0, env);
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
