import { childrenOf } from "./index-derived.ts";
import { layout, textRun } from "./layout.ts";
import { sampleScene } from "./motion.ts";
import type { Clip, Env, Mat2D, Rect, ResolvedLayer, ResolvedScene } from "./scene.ts";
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
  source: Doc,
  target: Id,
  t: number,
  env: Env,
  /** `inPlace`: a node directly on a page is drawn where it is on the page, turned as it is, not at the origin. */
  opts: { inPlace?: boolean } = {},
): ResolvedScene {
  let doc = source;
  let root = doc.nodes.get(target);
  if (!root || root.kind === "document" || root.kind === "block")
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
          source: n.id,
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
      stage: null,
      layers,
    };
  }
  return { size, t, duration: 0, fps: 0, background: "#00000000", stage: null, layers };
}
