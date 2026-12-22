/**
 * A path as the pen tool and point editing see it: contours of anchors, each with the handles of the curves on
 * either side of it. Pure. Path data comes in as Skia's commands (Path.toCmds()), so every SVG command, relative
 * or absolute, arcs too, is read by the same parser that draws it; it goes out as M, L, C and Z only.
 */
export type Point = { x: number; y: number };
/** An anchor, with the handle of the curve coming in and of the one going out. No handle: a corner on that side. */
export type Anchor = { x: number; y: number; in?: Point; out?: Point };
export type Contour = { points: Anchor[]; closed: boolean };
/** A point to drag: an anchor of a contour, or one of its handles. */
export type PointRef = { c: number; i: number; part: "anchor" | "in" | "out" };

// Path.toCmds() verbs
const MOVE = 0;
const LINE = 1;
const QUAD = 2;
const CONIC = 3;
const CUBIC = 4;
const CLOSE = 5;

const lerp = (a: Point, b: Point, k: number): Point => ({
  x: a.x + (b.x - a.x) * k,
  y: a.y + (b.y - a.y) * k,
});
const same = (a: Point, b: Point) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;

export function fromCmds(cmds: ArrayLike<number>): Contour[] {
  const out: Contour[] = [];
  let c: Contour | undefined;
  const at = (i: number): Point => ({ x: cmds[i] as number, y: cmds[i + 1] as number });
  /** A curve from the last anchor: its two handles and where it ends. */
  const curve = (c1: Point, c2: Point, to: Point) => {
    const last = c?.points.at(-1);
    if (!c || !last) return;
    last.out = c1;
    c.points.push({ ...to, in: c2 });
  };
  for (let i = 0; i < cmds.length; ) {
    const verb = cmds[i++];
    if (verb === MOVE) {
      c = { points: [at(i)], closed: false };
      out.push(c);
      i += 2;
    } else if (verb === LINE) {
      c?.points.push(at(i));
      i += 2;
    } else if (verb === QUAD || verb === CONIC) {
      // a conic of weight w is close to the cubic whose handles go 4w / 3(1 + w) of the way to its control
      // point: 2/3 for a quad (w = 1), and the usual 0.5523 for a quarter circle
      const w = verb === CONIC ? (cmds[i + 4] as number) : 1;
      const k = (4 * w) / (3 * (1 + w));
      const from = c?.points.at(-1);
      const [ctrl, to] = [at(i), at(i + 2)];
      if (from) curve(lerp(from, ctrl, k), lerp(to, ctrl, k), to);
      i += verb === CONIC ? 5 : 4;
    } else if (verb === CUBIC) {
      curve(at(i), at(i + 2), at(i + 4));
      i += 6;
    } else if (verb === CLOSE) {
      if (!c) continue;
      c.closed = true;
      // a contour drawn back to its start ends on its first anchor, not on a second one in the same place
      const [first, last] = [c.points[0], c.points.at(-1)];
      if (first && last && c.points.length > 1 && same(first, last)) {
        c.points.pop();
        if (last.in) first.in = last.in;
        else delete first.in;
      }
    } else break; // not a verb Skia writes
  }
  return out;
}

const round = (v: number) => Math.round(v * 100) / 100 || 0; // no -0, no 0.30000000000000004 in a file
const num = (p: Point) => `${round(p.x)} ${round(p.y)}`;
/** Path data in M, L, C and Z. */
export function toD(contours: readonly Contour[]): string {
  let d = "";
  for (const { points, closed } of contours) {
    const first = points[0];
    if (!first) continue;
    d += `M${num(first)}`;
    const segment = (a: Anchor, b: Anchor) =>
      a.out || b.in ? `C${num(a.out ?? a)} ${num(b.in ?? b)} ${num(b)}` : `L${num(b)}`;
    points.slice(1).forEach((b, i) => {
      d += segment(points[i] as Anchor, b);
    });
    const last = points.at(-1) as Anchor;
    if (closed) d += `${last.out || first.in ? segment(last, first) : ""}Z`;
  }
  return d;
}

/** The contours stretched about their origin, the corner of a path's box. */
export function scaled(contours: readonly Contour[], sx: number, sy: number): Contour[] {
  const s = (p: Point): Point => ({ x: p.x * sx, y: p.y * sy });
  return contours.map(({ points, closed }) => ({
    closed,
    points: points.map((a) => ({ ...s(a), ...(a.in && { in: s(a.in) }), ...(a.out && { out: s(a.out) }) })),
  }));
}

/** The segments of the contours as cubics (a line is one whose handles are its ends). */
function* cubics(contours: readonly Contour[]) {
  for (const { points, closed } of contours) {
    const n = points.length;
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const [a, b] = [points[i] as Anchor, points[(i + 1) % n] as Anchor];
      yield [a, a.out ?? a, b.in ?? b, b] as const;
    }
  }
}
/** Where a cubic turns along one axis, 0 < t < 1: the roots of its derivative. */
function turns(p0: number, p1: number, p2: number, p3: number): number[] {
  const a = -p0 + 3 * p1 - 3 * p2 + p3;
  const b = 2 * (p0 - 2 * p1 + p2);
  const c = p1 - p0;
  const roots =
    Math.abs(a) < 1e-9
      ? Math.abs(b) < 1e-9
        ? []
        : [-c / b]
      : b * b - 4 * a * c < 0
        ? []
        : [1, -1].map((s) => (-b + s * Math.sqrt(b * b - 4 * a * c)) / (2 * a));
  return roots.filter((t) => t > 0 && t < 1);
}
const at = (p0: number, p1: number, p2: number, p3: number, t: number) =>
  (1 - t) ** 3 * p0 + 3 * t * (1 - t) ** 2 * p1 + 3 * t * t * (1 - t) * p2 + t ** 3 * p3;

/**
 * The contours as a path node holds them: `d` from the corner of the box the curve fills (not its handles), and
 * that box. x and y are where the box is in the contours' own space.
 */
export function placed(contours: readonly Contour[]): {
  x: number;
  y: number;
  w: number;
  h: number;
  d: string;
} {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const { points } of contours) {
    xs.push(...points.slice(0, 1).map((p) => p.x));
    ys.push(...points.slice(0, 1).map((p) => p.y));
  }
  for (const [p0, p1, p2, p3] of cubics(contours)) {
    xs.push(p3.x, ...turns(p0.x, p1.x, p2.x, p3.x).map((t) => at(p0.x, p1.x, p2.x, p3.x, t)));
    ys.push(p3.y, ...turns(p0.y, p1.y, p2.y, p3.y).map((t) => at(p0.y, p1.y, p2.y, p3.y, t)));
  }
  if (!xs.length) return { x: 0, y: 0, w: 1, h: 1, d: "" };
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  const by = (p: Point): Point => ({ x: p.x - x, y: p.y - y });
  const moved = contours.map((c) => ({
    closed: c.closed,
    points: c.points.map((a) => ({
      ...by(a),
      ...(a.in ? { in: by(a.in) } : {}),
      ...(a.out ? { out: by(a.out) } : {}),
    })),
  }));
  return {
    x: round(x),
    y: round(y),
    w: round(Math.max(1, Math.max(...xs) - x)),
    h: round(Math.max(1, Math.max(...ys) - y)),
    d: toD(moved),
  };
}

/** A smooth anchor: its outgoing handle at `out`, the incoming one mirrored through it. */
export const smooth = (a: Point, out: Point): Anchor => ({
  x: a.x,
  y: a.y,
  in: { x: 2 * a.x - out.x, y: 2 * a.y - out.y },
  out,
});

/**
 * An anchor or a handle dragged to `to`. An anchor takes its handles with it; a handle turns the other one with
 * it, the same length on the other side, unless `broken` (Alt) or the anchor has no other handle.
 */
export function drag(contours: readonly Contour[], ref: PointRef, to: Point, broken: boolean): Contour[] {
  return contours.map((c, ci) =>
    ci !== ref.c
      ? c
      : {
          closed: c.closed,
          points: c.points.map((a, i) => {
            if (i !== ref.i) return a;
            if (ref.part === "anchor") {
              const [dx, dy] = [to.x - a.x, to.y - a.y];
              const by = (p: Point) => ({ x: p.x + dx, y: p.y + dy });
              return { ...to, ...(a.in ? { in: by(a.in) } : {}), ...(a.out ? { out: by(a.out) } : {}) };
            }
            const other = ref.part === "in" ? "out" : "in";
            const next: Anchor = { ...a, [ref.part]: to };
            if (!broken && a[other]) next[other] = { x: 2 * a.x - to.x, y: 2 * a.y - to.y };
            return next;
          }),
        },
  );
}
