import { deepEqual } from "./apply.ts";
import { childrenOf } from "./index-derived.ts";
import { laidOut, type Rec, rgba, textRun } from "./layout.ts";
import { sampleScene } from "./motion.ts";
import { pathScale, scalePath } from "./path.ts";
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
  TextMeasurer,
} from "./scene.ts";
import { DEFAULTS, type Paint, propOf, propsOf } from "./schema.ts";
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
/**
 * The part of a layer's bounds its clips leave, each clip taken as its own bounds: never less than what is drawn.
 * Undefined when less than half a pixel is left across a side the layer has (a line keeps its height of 0).
 */
export function drawnOf(l: ResolvedLayer): Rect | undefined {
  let r = l.rect;
  for (const c of l.clips) {
    const b = bounds(c.transform, c.w, c.h);
    const x = Math.max(r.x, b.x);
    const y = Math.max(r.y, b.y);
    const w = Math.min(r.x + r.w, b.x + b.w) - x;
    const h = Math.min(r.y + r.h, b.y + b.h) - y;
    if (w < Math.min(0.5, r.w) || h < Math.min(0.5, r.h)) return;
    r = { x, y, w, h };
  }
  return r;
}

const resolved = (paints: readonly Paint[] = []): Paint[] =>
  paints.map((p) =>
    p.kind === "solid"
      ? { ...p, color: rgba(p.color) }
      : p.kind === "image"
        ? p
        : { ...p, stops: p.stops.map((s) => ({ ...s, color: rgba(s.color) })) },
  );

/**
 * A clip's picture at scene time t: the image `<hash>@<seconds into the file>`, which the asset source decodes to
 * the frame shown then; nothing before its start or from its out on. Seconds are kept to the microsecond, finer
 * than any frame, so the same t always names the same frame.
 */
function clipFrame(asset: string, p: ReturnType<typeof propsOf>, t: number): Paint[] {
  const at = (p.in ?? 0) + t - (p.start ?? 0);
  if (t < (p.start ?? 0) || (p.out !== undefined && at >= p.out)) return [];
  return [{ kind: "image", asset: `${asset}@${Math.round(at * 1e6) / 1e6}`, fit: p.fit }];
}

/** The clip a mask child makes, in the parent's space; undefined if the child is not a visible mask. */
/** A path's outline in the box it is laid out in: scaled with it when a resize changed the box (path.ts). */
const drawn = (p: { d?: string; w?: unknown; h?: unknown }, box: Rect): string | undefined => {
  const s = p.d === undefined ? undefined : pathScale(p, box);
  return s && p.d !== undefined ? scalePath(p.d, s.sx, s.sy) : p.d;
};

function maskOf(n: Node, box: Rect | undefined, parent: Mat2D): Clip | undefined {
  if (!propOf(n, "mask") || !box) return;
  if (n.kind !== "rect" && n.kind !== "ellipse" && n.kind !== "path") return;
  const p = propsOf(n);
  if (p.visible === false) return;
  const transform = mul(parent, place(box, p.rotation));
  const base = { transform, w: box.w, h: box.h, radius: n.kind === "rect" ? (p.radius ?? 0) : 0 };
  if (n.kind === "ellipse") return { ...base, shape: { kind: "ellipse" } };
  if (n.kind === "path")
    return {
      ...base,
      shape: { kind: "path", d: drawn(p, box) ?? "", ...(p.fillRule === "evenodd" ? { evenOdd: true } : {}) },
    };
  return base;
}

const PAINT_KIND = {
  frame: "rect",
  rect: "rect",
  image: "rect",
  video: "rect",
  ellipse: "ellipse",
  line: "line",
} as const;

/** The layers a node and everything inside it gave, and what they were drawn from besides the subtree itself. */
type Span = {
  layers: readonly ResolvedLayer[];
  box: Rect;
  parent: Mat2D;
  clips: readonly Clip[];
  fade: number;
};
/**
 * What evaluate learnt, for the next one to reuse (M11 Task 1); per measurer, since sizes come from it. `laid`: the
 * layout records, which hold for any target. `slots`: each flatten pass's spans, by target and whether it is drawn
 * in place. Every entry holds for its `doc`; a new document first drops the entries of the nodes that differ.
 */
type Memo = {
  laid: { doc: Doc; recs: Map<Id, Rec> };
  slots: Map<string, { doc: Doc; spans: Map<Id, Span>[] }>;
};
const memos = new WeakMap<TextMeasurer, Memo>();
const SLOTS = 64;

/**
 * The nodes of `b` whose subtree may differ from `a`'s: each node added, removed, moved or changed, and every
 * ancestor of one, in either document. Compared after resolving, so a component, variable or mode edit dirties
 * the instances and bound nodes it changes. An image is always dirty: its size comes from an asset that may
 * appear on disk later.
 */
function dirtyBetween(a: Doc, b: Doc): Set<Id> {
  const dirty = new Set<Id>();
  const up = (doc: Doc, id: Id, seen: Set<Id>) => {
    for (
      let n = doc.nodes.get(id);
      n && !seen.has(n.id);
      n = n.parent ? doc.nodes.get(n.parent) : undefined
    ) {
      seen.add(n.id);
      dirty.add(n.id);
    }
  };
  const inA = new Set<Id>();
  const inB = new Set<Id>();
  for (const [id, n] of b.nodes) {
    const was = a.nodes.get(id);
    if (n.kind === "image" || n.kind === "video" || (was !== n && !deepEqual(was, n))) {
      up(b, id, inB);
      if (was) up(a, id, inA);
    }
  }
  for (const id of a.nodes.keys()) if (!b.nodes.has(id)) up(a, id, inA);
  return dirty;
}

const sameM = (a: Mat2D, b: Mat2D) => a.every((v, i) => v === b[i]);
const sameRect = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
const sameClips = (a: readonly Clip[], b: readonly Clip[]) =>
  a === b ||
  (a.length === b.length &&
    a.every((c, i) => {
      const d = b[i] as Clip;
      return (
        c.w === d.w &&
        c.h === d.h &&
        c.radius === d.radius &&
        sameM(c.transform, d.transform) &&
        deepEqual(c.shape, d.shape)
      );
    }));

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
  if (
    !root ||
    root.kind === "document" ||
    root.kind === "block" ||
    root.kind === "audio" ||
    root.kind === "variable" ||
    root.kind === "comment"
  )
    throw new Error(`cannot evaluate "${target}": it is not a page, a scene or a node on one`);
  let scene: Node | undefined = root;
  while (scene && scene.kind !== "scene") scene = scene.parent ? doc.nodes.get(scene.parent) : undefined;
  let shift: ReadonlyMap<Id, { x: number; y: number }> = new Map();
  let screens: ReadonlyMap<Id, Node> = new Map();
  if (scene) {
    ({ doc, shift, screens } = sampleScene(source, scene.id, t));
    root = doc.nodes.get(target) as Node;
  }
  // shortcut: a scene is evaluated whole each time, as its sampled document is new at every t; memoise per t if
  // scrubbing a large scene is ever slow
  const slot = scene ? undefined : `${target} ${!!opts.inPlace}`;
  const memo = memos.get(env.text) ?? { laid: { doc, recs: new Map() }, slots: new Map() };
  memos.set(env.text, memo);
  let last: { from: Doc; dirty: Set<Id> } | undefined;
  const since = (from: Doc) => {
    if (last?.from !== from) last = { from, dirty: dirtyBetween(from, doc) };
    return last.dirty;
  };
  let mine = slot === undefined ? undefined : memo.slots.get(slot);
  if (mine) {
    if (mine.doc !== doc) for (const id of since(mine.doc)) for (const spans of mine.spans) spans.delete(id);
    mine.doc = doc;
    memo.slots.delete(slot as string); // to the back: the oldest go first
  } else mine = { doc, spans: [] };
  let recs = new Map<Id, Rec>();
  if (slot !== undefined) {
    memo.slots.set(slot, mine);
    if (memo.slots.size > SLOTS) memo.slots.delete(memo.slots.keys().next().value as string);
    const { laid } = memo;
    if (laid.doc !== doc) for (const id of since(laid.doc)) laid.recs.delete(id);
    laid.doc = doc;
    recs = laid.recs;
  }
  const spansOf = mine.spans;
  const layout = laidOut(doc, target, env, recs);
  const rootBox = layout.box(target);
  if (!rootBox || propOf(root, "visible") === false)
    throw new Error(`cannot evaluate "${target}": it is hidden`);

  let pass = 0;
  const flatten = (origin: Mat2D): ResolvedLayer[] => {
    const layers: ResolvedLayer[] = [];
    if (!spansOf[pass]) spansOf[pass] = new Map();
    const spans = spansOf[pass++] as Map<Id, Span>;
    // shortcut: opacity multiplies down to each layer, so overlapping children of a faded frame show through
    // each other; composite the subtree as one when that is visible in real designs.
    const walk = (n: Node, parent: Mat2D, clips: readonly Clip[], fade: number) => {
      const laid = n === root ? rootBox : layout.box(n.id);
      if (!laid) return; // hidden
      const was = spans.get(n.id);
      if (
        was &&
        was.fade === fade &&
        sameRect(was.box, laid) &&
        sameM(was.parent, parent) &&
        sameClips(was.clips, clips)
      ) {
        // nothing in the subtree changed, and it is drawn from the same place: the same layers
        for (const l of was.layers) layers.push(l);
        return;
      }
      const from = layers.length;
      const moved = shift.get(n.id);
      const box = moved ? { ...laid, x: laid.x + moved.x, y: laid.y + moved.y } : laid;
      const p = propsOf(n);
      const transform = n === root && !opts.inPlace ? parent : mul(parent, place(box, p.rotation));
      const opacity = fade * (p.opacity ?? 1);
      const { w, h } = box;
      if (n.kind !== "group" && n.kind !== "page" && n.kind !== "scene" && !p.mask) {
        const image: Paint[] =
          n.kind === "image" && p.asset
            ? [{ kind: "image", asset: p.asset, fit: p.fit }]
            : n.kind === "video" && p.asset
              ? clipFrame(p.asset, p, t)
              : [];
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
            ...(p.strokeWidths ? { strokeWidths: p.strokeWidths } : {}),
            ...(p.strokeCap === "round" || p.strokeCap === "square" ? { strokeCap: p.strokeCap } : {}),
            ...(p.strokeDash?.some((d: number) => d > 0) ? { strokeDash: p.strokeDash } : {}),
            ...(p.strokeJoin === "round" || p.strokeJoin === "bevel" ? { strokeJoin: p.strokeJoin } : {}),
            ...(n.kind === "path" && p.fillRule === "evenodd" ? { evenOdd: true } : {}),
            ...(p.blend && p.blend !== "normal" ? { blend: p.blend } : {}),
          },
          ...(n.kind === "text"
            ? { text: { ...textRun(p), lines: env.text.measure(textRun(p), w).lines } }
            : {}),
          ...(n.kind === "path" && p.d !== undefined ? { path: drawn(p, box) as string } : {}),
        });
      }
      const inside = n.kind === "frame" && p.clip ? [...clips, { transform, w, h, radius: p.radius }] : clips;
      // a mask is not drawn: its outline cuts every sibling after it (Figma's and Sketch's rule)
      let under = inside;
      for (const child of childrenOf(doc, n.id)) {
        walk(child, transform, under, opacity);
        const cut = maskOf(child, layout.box(child.id), transform);
        if (cut) under = [...under, cut];
      }
      spans.set(n.id, { layers: layers.slice(from), box: laid, parent, clips, fade });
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
      stage: stageOf(source, doc, screens, root.id, t, env),
      layers,
    };
  }
  const background =
    root.kind === "page" && typeof root.props.background === "string"
      ? rgba(root.props.background)
      : "#00000000";
  return { size, t, duration: 0, fps: 0, background, stage: null, layers };
}

/** Only a scene's stage at `t`, without laying out its 2D layers: what a stage view needs each frame. */
export function stageAt(source: Doc, scene: Id, t: number, env: Env): ResolvedStage | null {
  const doc = resolveDoc(source);
  if (doc.nodes.get(scene)?.kind !== "scene") return null;
  const { doc: sampled, screens } = sampleScene(doc, scene, t);
  return stageOf(doc, sampled, screens, scene, t, env);
}

/** A frame on a page shows the same at every time: one evaluation per document, env and frame. */
const drawnScreens = new WeakMap<Env, WeakMap<Doc, Map<Id, ResolvedScene | null>>>();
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
  const byDoc = drawnScreens.get(env) ?? new WeakMap<Doc, Map<Id, ResolvedScene | null>>();
  drawnScreens.set(env, byDoc);
  const byId = byDoc.get(source) ?? new Map<Id, ResolvedScene | null>();
  byDoc.set(source, byId);
  if (!byId.has(node.id)) byId.set(node.id, draw());
  return byId.get(node.id) ?? null;
}

/**
 * The scene's stage at `t`, from the sampled document. Screens come from the document as it is, with the layers on
 * them that the scene's blocks move (`screens`) at their values at `t`.
 */
function stageOf(
  source: Doc,
  sampled: Doc,
  screens: ReadonlyMap<Id, Node>,
  scene: Id,
  t: number,
  env: Env,
): ResolvedStage | null {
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
  // shortcut: the whole node table is copied at each t while a screen's layers move; keep the copy across frames
  // if that shows in a profile of a large document. A move on x or y inside an auto-layout frame is not shifted here.
  const moved = screens.size ? { ...source, nodes: new Map([...source.nodes, ...screens]) } : source;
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
        ...(typeof d.scroll === "number" ? { scroll: d.scroll } : {}),
        screen: screenOf(moved, d.screen, t, env),
      };
    });
  return {
    environment: s.environment,
    floor: s.floor,
    shadow: s.shadow,
    bloom: s.bloom,
    camera: {
      position: c.position,
      lookAt: c.lookAt,
      fov: c.fov,
      focus: c.focus,
      aperture: c.aperture,
      roll: c.roll,
    },
    devices,
  };
}
