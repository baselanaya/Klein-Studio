import { childrenOf } from "./index-derived.ts";
import { layout, textRun } from "./layout.ts";
import { sampleScene } from "./motion.ts";
import { resolveDoc, sourceOf } from "./resolve.ts";
import type {
  Clip,
  Env,
  Mat2D,
  Rect,
  ResolvedDevice,
  ResolvedLayer,
  ResolvedScene,
  ResolvedStage,
} from "./scene.ts";
import { DEFAULTS, type Paint, propsOf } from "./schema.ts";
import type { Doc, Id, Node } from "./types.ts";

const IDENTITY: Mat2D = [1, 0, 0, 1, 0, 0];
/** `m` after `n`: the point goes through `n` first. */
const mul = (m: Mat2D, n: Mat2D): Mat2D => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];
/** Move to the box's place, turned clockwise about the box's centre. */
const place = (box: Rect, degrees: number): Mat2D => {
  if (!degrees) return [1, 0, 0, 1, box.x, box.y];
  const cos = Math.cos((degrees * Math.PI) / 180);
  const sin = Math.sin((degrees * Math.PI) / 180);
  const cx = box.w / 2;
  const cy = box.h / 2;
  return [cos, sin, -sin, cos, box.x + cx - cos * cx + sin * cy, box.y + cy - sin * cx - cos * cy];
};
const bounds = (m: Mat2D, w: number, h: number): Rect => {
  const xs = [m[4], m[0] * w + m[4], m[2] * h + m[4], m[0] * w + m[2] * h + m[4]];
  const ys = [m[5], m[1] * w + m[5], m[3] * h + m[5], m[1] * w + m[3] * h + m[5]];
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
};

const rgba = (color: string) => (color.length === 7 ? `${color}FF` : color).toUpperCase();
const resolved = (paints: readonly Paint[] = []): Paint[] =>
  paints.map((p) =>
    p.kind === "solid"
      ? { ...p, color: rgba(p.color) }
      : p.kind === "image"
        ? p
        : { ...p, stops: p.stops.map((s) => ({ ...s, color: rgba(s.color) })) },
  );

const PAINT_KIND = { frame: "rect", rect: "rect", image: "rect", ellipse: "ellipse", line: "line" } as const;

/**
 * What a page, a scene or a design node looks like, as flat layers in paint order. Pure: the same arguments give
 * the same scene. A scene, and a node inside one, is shown as its blocks leave it at `t` seconds; for anything
 * else `t` is only carried through.
 */
export function evaluate(
  input: Doc,
  target: Id,
  t: number,
  env: Env,
  /** `inPlace`: a node directly on a page is drawn where it is on the page, turned as it is, not at the origin. */
  opts: { inPlace?: boolean } = {},
): ResolvedScene {
  const source = resolveDoc(input);
  let doc = source;
  let root = doc.nodes.get(target);
  if (!root || root.kind === "document" || root.kind === "block" || root.kind === "variable")
    throw new Error(`cannot evaluate "${target}": it is not a page, a scene or a node on one`);
  let scene: Node | undefined = root;
  while (scene && scene.kind !== "scene") scene = scene.parent ? doc.nodes.get(scene.parent) : undefined;
  let shift: ReadonlyMap<Id, { x: number; y: number }> = new Map();
  if (scene) {
    ({ doc, shift } = sampleScene(source, scene.id, t));
    root = doc.nodes.get(target) as Node;
  }
  const boxes = layout(doc, target, env);
  const rootBox = boxes.get(target);
  if (!rootBox || propsOf(root).visible === false)
    throw new Error(`cannot evaluate "${target}": it is hidden`);

  const flatten = (origin: Mat2D): ResolvedLayer[] => {
    const layers: ResolvedLayer[] = [];
    // shortcut: opacity multiplies down to each layer, so overlapping children of a faded frame show through
    // each other; composite the subtree as one when that is visible in real designs.
    const walk = (n: Node, parent: Mat2D, clips: readonly Clip[], fade: number) => {
      const laid = boxes.get(n.id);
      if (!laid) return; // hidden
      const moved = shift.get(n.id);
      const box = moved ? { ...laid, x: laid.x + moved.x, y: laid.y + moved.y } : laid;
      const p = propsOf(n);
      const transform = n === root && !opts.inPlace ? parent : mul(parent, place(box, p.rotation));
      const opacity = fade * (p.opacity ?? 1);
      const { w, h } = box;
      if (n.kind !== "group" && n.kind !== "page" && n.kind !== "scene") {
        const image: Paint[] =
          n.kind === "image" && p.asset ? [{ kind: "image", asset: p.asset, fit: p.fit }] : [];
        layers.push({
          addr: n.id,
          source: sourceOf(n.id),
          kind:
            n.kind === "text" || n.kind === "path" ? n.kind : PAINT_KIND[n.kind as keyof typeof PAINT_KIND],
          transform,
          size: { w, h },
          rect: bounds(transform, w, h),
          clips,
          opacity,
          style: {
            fills: [...resolved(p.fills), ...image],
            strokes: resolved(p.strokes),
            strokeWidth: p.strokeWidth ?? 0,
            radius: p.radius ?? 0,
            shadows: (p.shadows ?? []).map((s) => ({ ...s, color: rgba(s.color) })),
            blur: p.blur ?? 0,
          },
          ...(n.kind === "text"
            ? { text: { ...textRun(p), lines: env.text.measure(textRun(p), w).lines } }
            : {}),
          ...(n.kind === "path" ? { path: p.d } : {}),
        });
      }
      const inside = n.kind === "frame" && p.clip ? [...clips, { transform, w, h, radius: p.radius }] : clips;
      for (const child of childrenOf(doc, n.id)) walk(child, transform, inside, opacity);
    };
    walk(root, origin, [], 1);
    return layers;
  };

  let layers = flatten(IDENTITY);
  let size = { w: rootBox.w, h: rootBox.h };
  if (root.kind === "page") {
    // a page has no edges: the scene is the bounds of what is on it, moved to start at 0, 0
    const x = Math.min(...layers.map((l) => l.rect.x));
    const y = Math.min(...layers.map((l) => l.rect.y));
    size = layers.length
      ? {
          w: Math.max(...layers.map((l) => l.rect.x + l.rect.w)) - x,
          h: Math.max(...layers.map((l) => l.rect.y + l.rect.h)) - y,
        }
      : { w: 0, h: 0 };
    if (layers.length && (x || y)) layers = flatten([1, 0, 0, 1, -x, -y]);
  }
  if (root.kind === "scene") {
    const p = { ...DEFAULTS.scene, ...root.props } as { [k in "w" | "h" | "duration" | "fps"]: number } & {
      background: string;
    };
    return {
      size: { w: p.w, h: p.h },
      t,
      duration: p.duration,
      fps: p.fps,
      background: rgba(p.background),
      stage: stageOf(source, doc, root.id, t, env),
      layers,
    };
  }
  return { size, t, duration: 0, fps: 0, background: "#00000000", stage: null, layers };
}

/** Only a scene's stage at `t`, without laying out its 2D layers: what a stage view needs each frame. */
export function stageAt(source: Doc, scene: Id, t: number, env: Env): ResolvedStage | null {
  const doc = resolveDoc(source);
  if (doc.nodes.get(scene)?.kind !== "scene") return null;
  return stageOf(doc, sampleScene(doc, scene, t).doc, scene, t, env);
}

/** A frame on a page shows the same at every time: one evaluation per document, env and frame. */
const screens = new WeakMap<Env, WeakMap<Doc, Map<Id, ResolvedScene | null>>>();
function screenOf(source: Doc, frame: unknown, t: number, env: Env): ResolvedScene | null {
  const node = typeof frame === "string" ? source.nodes.get(frame as Id) : undefined;
  if (node?.kind !== "frame") return null;
  let inScene = false;
  for (let n: Node | undefined = node; n; n = n.parent ? source.nodes.get(n.parent) : undefined)
    if (n.kind === "scene") inScene = true;
  const draw = () => {
    try {
      return evaluate(source, node.id, t, env);
    } catch {
      return null; // hidden
    }
  };
  if (inScene) return draw(); // it moves with the scene's time
  const byDoc = screens.get(env) ?? new WeakMap<Doc, Map<Id, ResolvedScene | null>>();
  screens.set(env, byDoc);
  const byId = byDoc.get(source) ?? new Map<Id, ResolvedScene | null>();
  byDoc.set(source, byId);
  if (!byId.has(node.id)) byId.set(node.id, draw());
  return byId.get(node.id) ?? null;
}

/** The scene's stage at `t`, from the sampled document; screens come from the document as it is. */
function stageOf(source: Doc, sampled: Doc, scene: Id, t: number, env: Env): ResolvedStage | null {
  const stage = childrenOf(sampled, scene).find((n) => n.kind === "stage");
  if (!stage) return null;
  const kids = childrenOf(sampled, stage.id);
  // biome-ignore lint/suspicious/noExplicitAny: the values were checked against PROPS when they were written
  const read = (n: Node | undefined, kind: "stage" | "camera" | "device"): any => ({
    ...DEFAULTS[kind],
    ...n?.props,
  });
  const s = read(stage, "stage");
  const c = read(
    kids.find((n) => n.kind === "camera"),
    "camera",
  );
  const devices: ResolvedDevice[] = kids
    .filter((n) => n.kind === "device")
    .map((n) => {
      const d = read(n, "device");
      return {
        addr: n.id,
        model: d.model,
        ...(d.asset ? { asset: d.asset } : {}),
        finish: d.finish,
        position: d.position,
        rotation: d.rotation,
        screen: screenOf(source, d.screen, t, env),
      };
    });
  return {
    environment: s.environment,
    floor: s.floor,
    shadow: s.shadow,
    bloom: s.bloom,
    camera: { position: c.position, lookAt: c.lookAt, fov: c.fov, focus: c.focus, aperture: c.aperture },
    devices,
  };
}
