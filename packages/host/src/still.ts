import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { brotliDecompressSync } from "node:zlib";
import {
  childrenOf,
  type Doc,
  type Env,
  emptyDoc,
  evaluate,
  type Id,
  type LintIssue,
  lint,
  type Mat2D,
  openSession,
  type ResolvedLayer,
  type ResolvedScene,
} from "@klein/core";
import { createRenderer, FONT_FILES, fontInfo, fontUrl, type Renderer, SHEET, toSvg } from "@klein/render";
import CanvasKitInit from "canvaskit-wasm";
import { type AssetStore, assetStore } from "./assets.ts";

export const MAX_STILL_SIDE = 16384;
export const MAX_STILL_AREA = 100_000_000;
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

/** A document's font nodes: [family, asset hash] pairs, sorted, each once. */
export function facesOf(doc: Doc | undefined): [string, string][] {
  const faces = new Map<string, [string, string]>();
  for (const n of doc ? childrenOf(doc, doc.root) : []) {
    const { family, asset } = n.props as { family?: unknown; asset?: unknown };
    if (n.kind === "font" && typeof family === "string" && typeof asset === "string")
      faces.set(`${family}\n${asset}`, [family, asset]);
  }
  return [...faces.keys()].sort().map((k) => faces.get(k) as [string, string]);
}

// One renderer per assets folder and set of document fonts: it keeps that folder's decoded images, which are named
// by content and so never go stale, and draws exactly the fonts of the document asking, so a picture never depends
// on what was drawn before it. A font node whose family is bundled is not added (the renderer refuses it).
// shortcut: renderers are never freed, a new one per font set a folder has seen (each import adds one); free the
// oldest when long sessions with many font imports show up in memory.
const renderers = new Map<string, { renderer: Renderer; store: AssetStore }>();
async function open(assetsDir: string, doc?: Doc) {
  const faces = facesOf(doc);
  const key = JSON.stringify([assetsDir, faces]);
  let made = renderers.get(key);
  if (!made) {
    loaded ??= load();
    const { ck, fonts } = await loaded;
    const store = assetStore(assetsDir);
    const renderer = createRenderer(ck, fonts, (hash) => store.read(hash)?.bytes ?? null);
    for (const [family, asset] of faces) {
      const file = store.read(asset);
      // a missing file: the text falls back; lint names the asset
      if (file && ["ttf", "otf", "woff2"].includes(file.ext))
        renderer.addFont(family, file.bytes.slice().buffer);
    }
    made = { store, renderer };
    renderers.set(key, made);
  }
  const { store, renderer } = made;
  // each call looks an asset up once, however often layout and lint ask for its size
  const seen = new Map<string, ReturnType<AssetStore["read"]>>();
  const read = (hash: string) => {
    if (!seen.has(hash)) seen.set(hash, store.read(hash));
    return seen.get(hash) ?? null;
  };
  const env: Env = { text: renderer.text, assets: { size: read } };
  return { renderer, env, read };
}

/**
 * The largest scale at which a picture w·s + dw wide and h·s + dh tall (dw, dh: a sheet's margins, which do not
 * scale) covers at most `patches` squares of 28 px. Each side may round up to a whole square, so the bound is
 * (w·s + dw + 28)(h·s + dh + 28) ≤ 784 · patches.
 */
export function patchScale(w: number, h: number, patches: number, dw = 0, dh = 0): number {
  const [p, q] = [dw + 28, dh + 28];
  const [a, b, c] = [w * h, w * q + h * p, p * q - 784 * patches];
  return a > 0 ? (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a) : Infinity;
}

/** One painted image of a page or a design node: PNG bytes or SVG text. Throws an Error with a plain message. */
export async function renderStill(
  doc: Doc,
  target: Id,
  opts: {
    assetsDir: string;
    format: "png" | "svg";
    scale?: number;
    /** The long edge at most. */
    maxSide?: number;
    /** At most this many squares of 28 px (`patchScale`). */
    maxPatches?: number;
    t?: number;
  },
): Promise<Uint8Array | string> {
  if (!((opts.scale ?? 1) > 0)) throw new Error("scale must be more than 0");
  const { renderer, env, read } = await open(opts.assetsDir, doc);
  const scene = evaluate(doc, target, opts.t ?? 0, env);
  const { w: sw, h: sh } = scene.size;
  const edge = Math.max(sw, sh);
  const max = opts.maxSide ?? Infinity;
  // edge × (max / edge) can come out a float above max, its ceil a pixel past: then a hair under
  const side = edge * (max / edge) > max ? (max - 1e-6) / edge : max / edge;
  const scale = Math.min(
    opts.scale ?? 1,
    edge > 0 ? side : Infinity,
    opts.maxPatches ? patchScale(sw, sh, opts.maxPatches) : Infinity,
  );
  const [w, h] = [Math.ceil(scene.size.w * scale), Math.ceil(scene.size.h * scale)];
  if (!(w > 0 && h > 0)) throw new Error(`nothing to draw: "${target}" has no area`);
  if (w > MAX_STILL_SIDE || h > MAX_STILL_SIDE)
    throw new Error(`the still would be ${w} x ${h}; the limit is ${MAX_STILL_SIDE} on a side`);
  // CanvasKit's heap aborts on a raster near 16384 x 16384, though either side alone is allowed
  if (opts.format !== "svg" && w * h > MAX_STILL_AREA)
    throw new Error(
      `the still would be ${w} x ${h}; the limit is ${MAX_STILL_AREA / 1e6} M pixels: lower scale`,
    );
  return opts.format === "svg" ? toSvg(scene, read) : renderer.toPng(scene, scale);
}

type Box = [number, number, number, number];
const moved = (m: Mat2D, dx: number, dy: number): Mat2D => [m[0], m[1], m[2], m[3], m[4] + dx, m[5] + dy];
const shifted = (l: ResolvedLayer, dx: number, dy: number): ResolvedLayer => ({
  ...l,
  transform: moved(l.transform, dx, dy),
  rect: { ...l.rect, x: l.rect.x + dx, y: l.rect.y + dy },
  clips: l.clips.map((c) => ({ ...c, transform: moved(c.transform, dx, dy) })),
});

/**
 * A target at two versions, compared: before, after and a heat map side by side on one PNG whose long edge fits
 * `maxSide`, and the boxes that changed, [x, y, w, h] in the target's coordinates. A target missing from `before`
 * counts as empty. A page is drawn in its own coordinates, not from its content's corner as a still is, so
 * content added at an edge does not move everything else. Throws an Error with a plain message.
 */
export async function renderDiff(
  before: Doc,
  after: Doc,
  target: Id,
  opts: { assetsDir: string; scale?: number; maxSide?: number; maxPatches?: number; t?: number },
): Promise<{ png: Uint8Array; width: number; height: number; boxes: Box[] }> {
  const { renderer, env } = await open(opts.assetsDir, after); // shortcut: both sides in after's fonts
  const t = opts.t ?? 0;
  let origin = [0, 0];
  let scenes: (ResolvedScene | null)[];
  if (after.nodes.get(target)?.kind === "page") {
    const layers = [before, after].map((doc) =>
      doc.nodes.get(target)?.kind !== "page"
        ? []
        : childrenOf(doc, target).flatMap((c) => {
            try {
              return evaluate(doc, c.id, t, env, { inPlace: true }).layers;
            } catch {
              return []; // hidden, or nothing to draw
            }
          }),
    );
    const all = layers.flat();
    if (!all.length) throw new Error(`nothing to draw: "${target}" is empty`);
    const [x, y] = [Math.min(...all.map((l) => l.rect.x)), Math.min(...all.map((l) => l.rect.y))];
    const w = Math.max(...all.map((l) => l.rect.x + l.rect.w)) - x;
    const h = Math.max(...all.map((l) => l.rect.y + l.rect.h)) - y;
    origin = [x, y];
    scenes = layers.map((list) => ({
      size: { w, h },
      t,
      duration: 0,
      fps: 0,
      background: "#00000000",
      stage: null,
      layers: list.map((l) => shifted(l, -x, -y)),
    }));
  } else {
    const was = (() => {
      try {
        return before.nodes.has(target) ? evaluate(before, target, t, env) : null;
      } catch {
        return null; // hidden before
      }
    })();
    scenes = [was, evaluate(after, target, t, env)];
  }
  if (scenes.some((s) => s?.stage)) throw new Error("a stage is 3D: a comparison draws 2D only");
  const w = Math.max(...scenes.map((s) => s?.size.w ?? 0));
  const h = Math.max(...scenes.map((s) => s?.size.h ?? 0));
  if (!(w > 0 && h > 0)) throw new Error(`nothing to draw: "${target}" has no area`);
  // three pictures in a row, with the sheet's edges, gutters and labels, fit maxSide; each picture rounds up a
  // pixel, three across and one down
  const max = Math.min(opts.maxSide ?? 1024, MAX_STILL_SIDE);
  const [dw, dh] = [2 * SHEET.pad + 2 * SHEET.gap + 3, 2 * SHEET.pad + SHEET.label + 1];
  const scale = Math.min(
    opts.scale ?? 1,
    (max - dw) / (3 * w),
    (max - dh) / h,
    opts.maxPatches ? patchScale(3 * w, h, opts.maxPatches, dw, dh) : Infinity,
  );
  if (!(scale * Math.min(w, h) >= 1))
    throw new Error("the comparison would be too small to see: raise max_px");
  const d = renderer.toDiff(scenes[0] ?? null, scenes[1] ?? null, scale);
  const [ox, oy] = origin as [number, number];
  return {
    ...d,
    boxes: d.boxes.map(([x, y, bw, bh]): Box => [x + Math.floor(ox), y + Math.floor(oy), bw, bh]),
  };
}

/** What draws a document, and every font file it draws text with (built in, then the document's own). */
export async function drawing(assetsDir: string, doc: Doc) {
  const { renderer, env, read } = await open(assetsDir, doc);
  loaded ??= load();
  const { ck, fonts } = await loaded;
  const own = facesOf(doc).flatMap(([family, asset]) => {
    const file = read(asset);
    if (!file || !["ttf", "otf", "woff2"].includes(file.ext)) return [];
    // a file put in the assets folder by hand never met klein_import_asset's checks: the same bounded read
    // here, so a WOFF2 whose Brotli stream would grow past its own table sizes never reaches fontkit
    try {
      fontInfo(file.bytes, brotliDecompressSync);
    } catch {
      return [];
    }
    return [{ family, data: file.bytes }];
  });
  return {
    ck,
    renderer,
    env,
    fonts: [...fonts.map((f) => ({ family: f.family, data: new Uint8Array(f.data) })), ...own],
  };
}

/** CanvasKit, loaded once per process: PathOps and SVG path parsing for lowered ops. */
export const canvasKit = async () => {
  loaded ??= load();
  return (await loaded).ck;
};

/**
 * Loads CanvasKit and the fonts and shapes one line of text, so the first call that measures or paints does not
 * pay for it (about 40 ms of a first call). What stays in that call is its own document's text, shaped once.
 */
export async function warm(): Promise<void> {
  const session = openSession(emptyDoc("warm"));
  const page = childrenOf(session.doc, session.doc.root)[0];
  if (!page) return;
  session.apply({
    actor: { kind: "user", id: "warm" },
    label: "Warm",
    ops: [{ op: "create", kind: "text", at: { parent: page.id }, props: { content: "Warm 0123" } }],
  });
  // no assets folder: the line names no asset, so nothing is read from one
  await renderStill(session.doc, page.id, { assetsDir: "", format: "png" });
}

/**
 * What `evaluate`, `layout` and `lint` need for a document: real text measurement, in its own fonts too, and the
 * assets beside it.
 */
export const stillEnv = async (assetsDir: string, doc?: Doc): Promise<Env> =>
  (await open(assetsDir, doc)).env;

/** Lint for a page or a design node, with real text measurement and the assets beside the file. */
export async function check(doc: Doc, target: Id, assetsDir: string): Promise<readonly LintIssue[]> {
  return lint(doc, target, (await open(assetsDir, doc)).env);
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
    /** The whole sheet at most this many squares of 28 px (`patchScale`). */
    maxPatches?: number;
    /** Paints the whole scene, stage and all, at `t` and at most `maxSide` on its long edge (a render tab). */
    paint?: (t: number, maxSide: number) => Promise<Uint8Array>;
  },
): Promise<Uint8Array> {
  if (doc.nodes.get(scene)?.kind !== "scene") throw new Error(`"${scene}" is not a scene`);
  const n = opts.times.length;
  if (n < 1) throw new Error("a filmstrip needs at least one frame");
  if (n > MAX_FILMSTRIP_FRAMES) throw new Error(`a filmstrip has at most ${MAX_FILMSTRIP_FRAMES} frames`);
  const { renderer, env } = await open(opts.assetsDir, doc);
  const frames = opts.times.map((t) => evaluate(doc, scene, t, env));
  const { w, h } = (frames[0] as (typeof frames)[number]).size;
  const cols = Math.min(Math.max(1, Math.floor(opts.columns ?? 4)), n);
  const rows = Math.ceil(n / cols);
  // what the sheet adds around the frames does not scale; the frames take what is left of `maxSide`
  const max = Math.min(opts.maxSide ?? 1600, MAX_STILL_SIDE);
  const across = (max - 2 * SHEET.pad - (cols - 1) * SHEET.gap) / (cols * w);
  const down = (max - 2 * SHEET.pad - (rows - 1) * SHEET.gap - rows * SHEET.label) / (rows * h);
  // the margins as patchScale takes them, each frame rounding up a pixel
  const [dw, dh] = [
    2 * SHEET.pad + (cols - 1) * SHEET.gap + cols,
    2 * SHEET.pad + (rows - 1) * SHEET.gap + rows * (SHEET.label + 1),
  ];
  const scale = Math.min(
    1,
    across,
    down,
    opts.maxPatches ? patchScale(cols * w, rows * h, opts.maxPatches, dw, dh) : Infinity,
  );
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
