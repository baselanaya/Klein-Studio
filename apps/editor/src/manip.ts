/**
 * What a drag means, as ops. Pure geometry: page points and distances in, `set` and `create` ops out.
 * A layer's `transform` takes its own box (0, 0, w, h) to the page, so it carries the rotation of the layer
 * and of everything it is inside; the maths here undoes exactly as much of it as each property needs.
 */
import {
  DEFAULTS,
  type Doc,
  type Id,
  type Kind,
  type Mat2D,
  type Op,
  type Paint,
  type Place,
  type Rect,
  type ResolvedLayer,
  type TempRef,
} from "@klein/core";
import { canvasMetrics as M } from "@klein/tokens";
import { type Contour, scaled, toD } from "./pen.ts";
import { apply, invert, union } from "./view.ts";

export type Point = { x: number; y: number };
/** A layer as a drag sees it: where its properties put it, and where that is on the page. */
export type Item = {
  id: Id;
  kind: Kind;
  x: number;
  y: number;
  /** The laid-out size, whatever the properties say (a number, hug or fill). */
  w: number;
  h: number;
  rotation: number;
  transform: Mat2D;
  rect: Rect;
  /** A path's drawing, which a resize stretches with the box. */
  contours?: readonly Contour[];
};
export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
/** The corners of a box on the page: nw, ne, se, sw. */
export type Quad = readonly [Point, Point, Point, Point];
export type CreateKind = "frame" | "rect" | "ellipse" | "line" | "text" | "image";

const DIR: Record<Handle, readonly [number, number]> = {
  nw: [-1, -1],
  n: [0, -1],
  ne: [1, -1],
  e: [1, 0],
  se: [1, 1],
  s: [0, 1],
  sw: [-1, 1],
  w: [-1, 0],
};
const round = (v: number) => Math.round(v * 100) / 100 || 0; // no -0, no 0.30000000000000004 in a file
const rad = (deg: number) => (deg * Math.PI) / 180;
const turn = (p: Point, deg: number): Point => {
  const [c, s] = [Math.cos(rad(deg)), Math.sin(rad(deg))];
  return { x: c * p.x - s * p.y, y: s * p.x + c * p.y };
};
/** The transform's linear part only: for distances, which have no position. */
const linear = (m: Mat2D): Mat2D => [m[0], m[1], m[2], m[3], 0, 0];
/** A page distance in the axes of the item's parent: the item's transform without the item's own turn. */
const inParent = (item: Item, d: Point): Point =>
  turn(apply(invert(linear(item.transform)), d), item.rotation);
const centre = (item: Item): Point => apply(item.transform, { x: item.w / 2, y: item.h / 2 });
const set = (id: Id, props: Record<string, number | string>): Op => ({ op: "set", id, props });
/** A path's `d` for its box at w by h: it is in the box's own space, so it does not follow w and h by itself. */
const stretched = (it: Item, w: number, h: number) =>
  it.contours ? { d: toD(scaled(it.contours, it.w > 0 ? w / it.w : 1, it.h > 0 ? h / it.h : 1)) } : {};

export function itemOf(doc: Doc, layer: ResolvedLayer): Item | undefined {
  const node = doc.nodes.get(layer.addr as Id); // a NodeAddr when the doc is resolved
  if (!node) return undefined;
  const p = { ...DEFAULTS[node.kind], ...node.props } as { x?: number; y?: number; rotation?: number };
  return {
    id: node.id,
    kind: node.kind,
    x: p.x ?? 0,
    y: p.y ?? 0,
    w: layer.size.w,
    h: layer.size.h,
    rotation: p.rotation ?? 0,
    transform: layer.transform,
    rect: layer.rect,
  };
}
/** The ids that are not inside another of the ids: moving a frame and its child must not move the child twice. */
export function outermost(doc: Doc, ids: readonly Id[]): Id[] {
  const all = new Set(ids);
  return ids.filter((id) => {
    for (let n = doc.nodes.get(id); n?.parent; n = doc.nodes.get(n.parent))
      if (all.has(n.parent)) return false;
    return true;
  });
}

export const quadOf = (item: Item): Quad => [
  apply(item.transform, { x: 0, y: 0 }),
  apply(item.transform, { x: item.w, y: 0 }),
  apply(item.transform, { x: item.w, y: item.h }),
  apply(item.transform, { x: 0, y: item.h }),
];
export const quadOfRect = (r: Rect): Quad => [
  { x: r.x, y: r.y },
  { x: r.x + r.w, y: r.y },
  { x: r.x + r.w, y: r.y + r.h },
  { x: r.x, y: r.y + r.h },
];
/** One item: its own turned box. Several: the box around them all. */
export const selectionQuad = (items: readonly Item[]): Quad | undefined =>
  items.length === 1
    ? quadOf(items[0] as Item)
    : items.length
      ? quadOfRect(union(items.map((i) => i.rect)))
      : undefined;

const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
/** The handles of a selection. A side shorter than 32 px on screen has no handle in its middle: it would cover the layer. */
export function handles(
  [nw, ne, se, sw]: Quad,
  zoom = Number.POSITIVE_INFINITY,
): { handle: Handle; x: number; y: number }[] {
  const long = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y) * zoom >= 32;
  const all: { handle: Handle; x: number; y: number }[] = [
    { handle: "nw", ...nw },
    { handle: "n", ...mid(nw, ne) },
    { handle: "ne", ...ne },
    { handle: "e", ...mid(ne, se) },
    { handle: "se", ...se },
    { handle: "s", ...mid(se, sw) },
    { handle: "sw", ...sw },
    { handle: "w", ...mid(sw, nw) },
  ];
  return all.filter(
    (h) => h.handle.length === 2 || (h.handle === "n" || h.handle === "s" ? long(nw, ne) : long(ne, se)),
  );
}
const inQuad = ([a, b, c, d]: Quad, p: Point): boolean => {
  const side = (u: Point, v: Point) => (v.x - u.x) * (p.y - u.y) - (v.y - u.y) * (p.x - u.x);
  const s = [side(a, b), side(b, c), side(c, d), side(d, a)];
  return s.every((v) => v >= 0) || s.every((v) => v <= 0);
};
/**
 * The handle under a page point, if any. A handle is 8 px with a 24 px target whatever the zoom; just outside
 * a corner, for 12 px more, the pointer turns the selection instead.
 */
export function pickHandle(
  quad: Quad,
  p: Point,
  zoom: number,
): { handle: Handle; rotate: boolean } | undefined {
  // inside the selection only the handle itself counts, so a small layer can still be moved by its middle
  const reach = (M.handleSize / 2 + (inQuad(quad, p) ? 1 : M.handleHitSlop)) / zoom;
  const near = handles(quad, zoom)
    .map((h) => ({ ...h, d: Math.hypot(h.x - p.x, h.y - p.y), corner: h.handle.length === 2 }))
    .sort((a, b) => Number(b.corner) - Number(a.corner) || a.d - b.d); // corners first: on a small box they win
  const on = near.find((h) => h.d <= reach);
  if (on) return { handle: on.handle, rotate: false };
  const beside = near.find(
    (h) => h.corner && h.d <= (M.handleSize / 2 + M.handleHitSlop + M.rotateZone) / zoom,
  );
  return beside && !inQuad(quad, p) ? { handle: beside.handle, rotate: true } : undefined;
}

/** Moves the items by a distance on the page. */
export const moveOps = (items: readonly Item[], dx: number, dy: number): Op[] =>
  items.map((it) => {
    const d = inParent(it, { x: dx, y: dy });
    return set(it.id, { x: round(it.x + d.x), y: round(it.y + d.y) });
  });

const least = (kind: Kind, axis: "w" | "h") => (kind === "line" && axis === "h" ? 0 : 1);
/**
 * Drags a handle by a distance on the page. The side or corner opposite the handle stays where it is, also
 * when the layer is turned. `keepRatio` holds the proportions.
 */
export function resizeOps(
  items: readonly Item[],
  handle: Handle,
  dx: number,
  dy: number,
  keepRatio: boolean,
): Op[] {
  const [hx, hy] = DIR[handle];
  const [ax, ay] = [(1 - hx) / 2, (1 - hy) / 2]; // where the fixed point is in the box, 0..1
  /** The scale each axis takes, given what the pointer asks for. */
  const scales = (w: number, h: number, lx: number, ly: number): [number, number] => {
    let sx = w > 0 ? (w + hx * lx) / w : 1;
    let sy = h > 0 ? (h + hy * ly) / h : 1;
    if (keepRatio && w > 0 && h > 0) {
      const s = hx && hy ? Math.max(sx, sy) : hx ? sx : sy;
      sx = s;
      sy = s;
    }
    return [sx, sy];
  };
  const only = items.length === 1 ? items[0] : undefined;
  if (only) {
    const it = only;
    const local = apply(invert(linear(it.transform)), { x: dx, y: dy });
    const [sx, sy] = scales(it.w, it.h, local.x, local.y);
    const grown = keepRatio || hx !== 0;
    const tall = keepRatio || hy !== 0;
    const w = grown ? Math.max(least(it.kind, "w"), it.w > 0 ? it.w * sx : hx * local.x) : it.w;
    const h = tall ? Math.max(least(it.kind, "h"), it.h > 0 ? it.h * sy : hy * local.y) : it.h;
    // in the parent's axes: the fixed point before, and the centre that keeps it there after
    const c0 = { x: it.x + it.w / 2, y: it.y + it.h / 2 };
    const a0 = turn({ x: (ax - 0.5) * it.w, y: (ay - 0.5) * it.h }, it.rotation);
    const a1 = turn({ x: (ax - 0.5) * w, y: (ay - 0.5) * h }, it.rotation);
    const c1 = { x: c0.x + a0.x - a1.x, y: c0.y + a0.y - a1.y };
    return [
      set(it.id, {
        x: round(c1.x - w / 2),
        y: round(c1.y - h / 2),
        ...(grown ? { w: round(w) } : {}),
        ...(tall ? { h: round(h) } : {}),
        ...stretched(it, w, h),
      }),
    ];
  }
  // several: the box around them is what the handle is on, and each one keeps its place in it
  const box = union(items.map((i) => i.rect));
  const [sx, sy] = scales(box.w, box.h, dx, dy).map((s) => Math.max(s, 0.01)) as [number, number];
  const fixed = { x: box.x + ax * box.w, y: box.y + ay * box.h };
  // shortcut: a turned layer in a multi-selection is scaled along its own axes, so it keeps its shape but
  // not exactly its place in the box; scale it as a group transform when groups can carry one.
  return items.flatMap((it) => {
    if (it.kind === "group") return [];
    const c = centre(it);
    const to = { x: fixed.x + (c.x - fixed.x) * sx, y: fixed.y + (c.y - fixed.y) * sy };
    const d = inParent(it, { x: to.x - c.x, y: to.y - c.y });
    const w = Math.max(least(it.kind, "w"), it.w * sx);
    const h = Math.max(least(it.kind, "h"), it.h * sy);
    return [
      set(it.id, {
        x: round(it.x + d.x + (it.w - w) / 2),
        y: round(it.y + d.y + (it.h - h) / 2),
        ...(sx !== 1 ? { w: round(w) } : {}),
        ...(sy !== 1 ? { h: round(h) } : {}),
        ...stretched(it, w, h),
      }),
    ];
  });
}

export const snapAngle = (degrees: number) => Math.round(degrees / 15) * 15 || 0;
/** A turn as a file holds it: -180 < r <= 180. */
const normal = (deg: number) => round(deg - 360 * Math.ceil((deg - 180) / 360));
/** Turns the items clockwise about the centre of the selection. One item turns in place. */
export function rotateOps(items: readonly Item[], degrees: number): Op[] {
  const only = items.length === 1;
  const box = union(items.map((i) => i.rect));
  const about = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  return items.map((it) => {
    if (only) return set(it.id, { rotation: normal(it.rotation + degrees) });
    const c = centre(it);
    const r = turn({ x: c.x - about.x, y: c.y - about.y }, degrees);
    const d = inParent(it, { x: about.x + r.x - c.x, y: about.y + r.y - c.y });
    return set(it.id, {
      x: round(it.x + d.x),
      y: round(it.y + d.y),
      rotation: normal(it.rotation + degrees),
    });
  });
}

const FILL = { frame: "#FFFFFF", rect: "#D9D9D9", ellipse: "#D9D9D9" } as const;

/** Text colours for a new text: near white on dark, near black on light. */
const INK = { light: "#F5F5F7", dark: "#111114" } as const;
/**
 * The fill a new text gets in `parent`: readable on the nearest solid fill under it, which on the page itself is
 * the dark pasteboard. The schema's default stays black, so files that never set a fill look as they did.
 */
export function textFill(doc: Doc, parent: Id): Paint[] {
  for (let n = doc.nodes.get(parent); n; n = n.parent ? doc.nodes.get(n.parent) : undefined) {
    const fills = (n.props.fills ?? []) as Paint[];
    const solid = fills.findLast((p) => p.kind === "solid");
    if (solid?.kind !== "solid") continue;
    const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(solid.color.slice(i, i + 2), 16) / 255) as [
      number,
      number,
      number,
    ];
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return [{ kind: "solid", color: lum > 0.5 ? INK.dark : INK.light }];
  }
  return [{ kind: "solid", color: INK.light }];
}
/**
 * A new layer from a drag between two page points (in either direction), inside `parent`: a frame, with the
 * transform of its layer, or the page. A click (no distance) makes one of a usual size at the point.
 */
export function createOp(
  kind: CreateKind,
  parent: { id: Id; transform?: Mat2D },
  a: Point,
  b: Point,
  name: string,
  more: Record<string, unknown> = {},
): Op {
  const into = parent.transform ? invert(parent.transform) : ([1, 0, 0, 1, 0, 0] as const);
  const [p, q] = [apply(into, a), apply(into, b)];
  const dragged = Math.hypot(q.x - p.x, q.y - p.y) >= 3;
  const box = dragged
    ? { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: Math.abs(q.x - p.x), h: Math.abs(q.y - p.y) }
    : { x: p.x, y: p.y, w: 100, h: 100 };
  let props: Record<string, unknown> = {
    x: round(box.x),
    y: round(box.y),
    w: round(Math.max(1, box.w)),
    h: round(Math.max(1, box.h)),
  };
  if (kind === "line") {
    // a line lies along the top of its box and turns about the box's centre: from p to q
    const length = dragged ? Math.hypot(q.x - p.x, q.y - p.y) : 100;
    const end = dragged ? q : { x: p.x + 100, y: p.y };
    const angle = (Math.atan2(end.y - p.y, end.x - p.x) * 180) / Math.PI;
    props = {
      x: round((p.x + end.x) / 2 - length / 2),
      y: round((p.y + end.y) / 2),
      w: round(length),
      ...(Math.abs(angle) > 0.005 ? { rotation: normal(angle) } : {}),
    };
  } else if (kind === "text") {
    // hug its words unless a width was dragged out
    props = {
      x: round(box.x),
      y: round(box.y),
      content: "Text",
      ...(dragged ? { w: round(Math.max(1, box.w)) } : {}),
    };
  } else if (kind !== "image") {
    props.fills = [{ kind: "solid", color: FILL[kind] }];
  }
  return { op: "create", ref: "$new", kind, name, at: { parent: parent.id }, props: { ...props, ...more } };
}

export type Align = "left" | "centerX" | "right" | "top" | "centerY" | "bottom";
/**
 * Lines layers up: several along the box around them all, one along `within` (its frame). A layer that is
 * already there gets no op.
 */
export function alignOps(items: readonly Item[], how: Align, within?: Rect): Op[] {
  const to = items.length > 1 ? union(items.map((i) => i.rect)) : within;
  if (!to) return [];
  return items.flatMap((it) => {
    const r = it.rect;
    const dx =
      how === "left"
        ? to.x - r.x
        : how === "right"
          ? to.x + to.w - r.x - r.w
          : how === "centerX"
            ? to.x + to.w / 2 - r.x - r.w / 2
            : 0;
    const dy =
      how === "top"
        ? to.y - r.y
        : how === "bottom"
          ? to.y + to.h - r.y - r.h
          : how === "centerY"
            ? to.y + to.h / 2 - r.y - r.h / 2
            : 0;
    return Math.abs(dx) < 0.005 && Math.abs(dy) < 0.005 ? [] : moveOps([it], dx, dy);
  });
}

/** Makes the gaps between three or more layers equal along one axis. The first and the last stay where they are. */
export function distributeOps(items: readonly Item[], axis: "x" | "y"): Op[] {
  if (items.length < 3) return [];
  const [lo, len] = axis === "x" ? (["x", "w"] as const) : (["y", "h"] as const);
  const sorted = [...items].sort((a, b) => a.rect[lo] - b.rect[lo]);
  const [first, last] = [sorted[0] as Item, sorted.at(-1) as Item];
  const taken = sorted.reduce((sum, it) => sum + it.rect[len], 0);
  const gap = (last.rect[lo] + last.rect[len] - first.rect[lo] - taken) / (sorted.length - 1);
  let at = first.rect[lo];
  return sorted.flatMap((it) => {
    const d = at - it.rect[lo];
    at += it.rect[len] + gap;
    return Math.abs(d) < 0.005 ? [] : moveOps([it], axis === "x" ? d : 0, axis === "y" ? d : 0);
  });
}

/** A copy of each layer, just above it in the same parent. `refs` name the copies, to select them. */
export function duplicateOps(of: readonly { id: Id; parent: Id }[]): { ops: Op[]; refs: TempRef[] } {
  const refs = of.map((_, i) => `$copy${i}` as TempRef);
  return {
    ops: of.map((n, i) => ({
      op: "copy",
      id: n.id,
      ref: refs[i] as TempRef,
      at: { parent: n.parent, after: n.id },
    })),
    refs,
  };
}

/**
 * Wraps layers in a frame that lays them out: a row if they stand side by side, a column if they are stacked, in
 * the order they stand, with the smallest gap they had. The frame hugs them, so nothing moves on the page.
 * The layers must share a parent that is not turned. How they stand is read from where they are laid out, as
 * an auto-layout parent ignores their `x` and `y`; those place the new frame in a parent without one.
 */
export function wrapOps(items: readonly Item[], at: Place, name: string): Op[] {
  if (!items.length) return [];
  const spread = (lo: "x" | "y") =>
    Math.max(...items.map((i) => i.rect[lo])) - Math.min(...items.map((i) => i.rect[lo]));
  const row = spread("x") >= spread("y");
  const [lo, len] = row ? (["x", "w"] as const) : (["y", "h"] as const);
  const sorted = [...items].sort((a, b) => a.rect[lo] - b.rect[lo]);
  const gaps = sorted
    .slice(1)
    .map((it, i) => it.rect[lo] - (sorted[i] as Item).rect[lo] - (sorted[i] as Item).rect[len]);
  return [
    {
      op: "create",
      ref: "$new" as TempRef,
      kind: "frame",
      name,
      at,
      props: {
        x: round(Math.min(...items.map((i) => i.x))),
        y: round(Math.min(...items.map((i) => i.y))),
        w: "hug",
        h: "hug",
        layout: row ? "row" : "column",
        gap: round(Math.max(0, gaps.length ? Math.min(...gaps) : 0)),
        // side by side, things of different heights share a middle; stacked, they share a left edge
        ...(row ? { crossAlign: "center" } : {}),
      },
    },
    ...sorted.map((it): Op => ({ op: "move", id: it.id, at: { parent: "$new" as TempRef } })),
  ];
}
