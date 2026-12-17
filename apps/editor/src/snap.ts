import type { Rect } from "@klein/core";

/** A snap line to draw: at `at` on its axis ("x": a vertical line at x = at), from `from` to `to` on the other. */
export type Guide = { axis: "x" | "y"; at: number; from: number; to: number };
/** A gap to label: along `axis` from `from` to `to`, drawn at `at` on the other axis. */
export type Distance = { axis: "x" | "y"; from: number; to: number; at: number; value: number };

const EPS = 0.01;
type Axis = "x" | "y";
const lo = (r: Rect, a: Axis) => (a === "x" ? r.x : r.y);
const size = (r: Rect, a: Axis) => (a === "x" ? r.w : r.h);
const hi = (r: Rect, a: Axis) => lo(r, a) + size(r, a);
/** The three lines of a box on one axis: its near edge, its middle, its far edge. */
const lines = (r: Rect, a: Axis) => [lo(r, a), lo(r, a) + size(r, a) / 2, hi(r, a)];
const cross = (a: Axis): Axis => (a === "x" ? "y" : "x");

/** The smallest move along one axis that puts one of `own` on one of the others' lines; 0 if none is near enough. */
function pull(own: readonly number[], others: readonly Rect[], a: Axis, threshold: number): number {
  let best = 0;
  let near = threshold + EPS;
  for (const o of others)
    for (const target of lines(o, a))
      for (const line of own) {
        const d = target - line;
        if (Math.abs(d) < near) {
          near = Math.abs(d);
          best = d;
        }
      }
  return best;
}

/** A guide for every line of `own` that lies on a line of another box, spanning both. */
function guidesFor(
  own: readonly number[],
  span: readonly [number, number],
  others: readonly Rect[],
  a: Axis,
): Guide[] {
  const out = new Map<number, Guide>();
  for (const line of own)
    for (const o of others)
      if (lines(o, a).some((t) => Math.abs(t - line) < EPS)) {
        const g = out.get(line) ?? { axis: a, at: line, from: span[0], to: span[1] };
        g.from = Math.min(g.from, lo(o, cross(a)));
        g.to = Math.max(g.to, hi(o, cross(a)));
        out.set(line, g);
      }
  return [...out.values()].sort((p, q) => p.at - q.at);
}

/**
 * Snapping a box that is being moved: how far to nudge it so that an edge or its centre lands on an edge or the
 * centre of another box, on each axis by itself, and the lines to draw. All in one space (page units); the
 * caller gives the threshold in that space (6 screen pixels over the zoom).
 */
export function snapMove(
  box: Rect,
  others: readonly Rect[],
  threshold: number,
): { dx: number; dy: number; guides: Guide[] } {
  const dx = pull(lines(box, "x"), others, "x", threshold);
  const dy = pull(lines(box, "y"), others, "y", threshold);
  const moved = { ...box, x: box.x + dx, y: box.y + dy };
  // every line the box now stands on, whether it was pulled there or was there already
  const guides = (["x", "y"] as const).flatMap((a) =>
    guidesFor(lines(moved, a), [lo(moved, cross(a)), hi(moved, cross(a))], others, a),
  );
  return { dx, dy, guides };
}

/** Snapping one point (a corner being resized, a shape being drawn), on the axes that are free to move. */
export function snapPoint(
  p: { x: number; y: number },
  others: readonly Rect[],
  threshold: number,
  axes: { x: boolean; y: boolean } = { x: true, y: true },
): { x: number; y: number; guides: Guide[] } {
  const x = p.x + (axes.x ? pull([p.x], others, "x", threshold) : 0);
  const y = p.y + (axes.y ? pull([p.y], others, "y", threshold) : 0);
  const guides = [
    ...(x !== p.x ? guidesFor([x], [y, y], others, "x") : []),
    ...(y !== p.y ? guidesFor([y], [x, x], others, "y") : []),
  ];
  return { x, y, guides };
}

/**
 * The gaps worth reading out around a box: on each side, to the nearest other box that it faces (they overlap
 * across the axis); where nothing is nearer, to the side of the container. Left, right, top, bottom.
 */
export function distances(box: Rect, others: readonly Rect[], container?: Rect): Distance[] {
  const out: Distance[] = [];
  for (const a of ["x", "y"] as const) {
    const c = cross(a);
    const facing = others.filter((o) => lo(o, c) < hi(box, c) - EPS && hi(o, c) > lo(box, c) + EPS);
    const mid = (o: Rect) => (Math.max(lo(o, c), lo(box, c)) + Math.min(hi(o, c), hi(box, c))) / 2;
    const before = facing.filter((o) => hi(o, a) <= lo(box, a) + EPS).sort((p, q) => hi(q, a) - hi(p, a))[0];
    const after = facing.filter((o) => lo(o, a) >= hi(box, a) - EPS).sort((p, q) => lo(p, a) - lo(q, a))[0];
    const centre = lo(box, c) + size(box, c) / 2;
    if (before)
      out.push({
        axis: a,
        from: hi(before, a),
        to: lo(box, a),
        at: mid(before),
        value: lo(box, a) - hi(before, a),
      });
    else if (container)
      out.push({
        axis: a,
        from: lo(container, a),
        to: lo(box, a),
        at: centre,
        value: lo(box, a) - lo(container, a),
      });
    if (after)
      out.push({
        axis: a,
        from: hi(box, a),
        to: lo(after, a),
        at: mid(after),
        value: lo(after, a) - hi(box, a),
      });
    else if (container)
      out.push({
        axis: a,
        from: hi(box, a),
        to: hi(container, a),
        at: centre,
        value: hi(container, a) - hi(box, a),
      });
  }
  return out.filter((d) => d.value > EPS);
}
