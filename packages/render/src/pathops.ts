import type { CanvasKit, Path, PathBuilder } from "canvaskit-wasm";

/** A shape's outline as Klein draws it: its kind, its box, and what decides the outline. */
export type Outline = {
  kind: "rect" | "ellipse" | "line" | "path";
  /** The box in the parent's coordinates, and the turn about its centre in degrees. */
  x: number;
  y: number;
  w: number;
  h: number;
  rotation?: number;
  radius?: number;
  d?: string;
  evenOdd?: boolean;
};
export type BooleanOp = "union" | "subtract" | "intersect" | "exclude";
/** Path data in its own box, placed at x, y in the parent: what a Klein path node holds. */
export type Placed = { d: string; x: number; y: number; w: number; h: number; evenOdd: boolean };
export type Stroke = { width: number; cap?: "butt" | "round" | "square"; join?: "miter" | "round" | "bevel" };

/** The most path data one node may hold (the schema's limit). */
const MAX_D = 100_000;

/**
 * Path geometry through Skia's PathOps: booleans, a stroke's outline, a shape as a path. Each result is a Placed
 * path or a plain-message Error; degenerate input (zero length, self-intersecting, coincident edges) gives one of
 * the two, never a crash.
 */
export function pathOps(ck: CanvasKit) {
  const made = new Set<{ delete(): void }>();
  const keep = <T extends { delete(): void }>(o: T): T => {
    made.add(o);
    return o;
  };
  const build = (fill: (b: PathBuilder) => unknown): Path => {
    const b = keep(new ck.PathBuilder());
    fill(b);
    return keep(b.detach());
  };
  /** The outline in the parent's coordinates. */
  const pathOf = (s: Outline): Path => {
    const { w, h } = s;
    const rad = ((s.rotation ?? 0) * Math.PI) / 180;
    const [cos, sin] = [Math.cos(rad), Math.sin(rad)];
    const [cx, cy] = [w / 2, h / 2];
    // as evaluate places a box: turned about its centre, then moved to x, y
    const m = [cos, -sin, s.x + cx - cos * cx + sin * cy, sin, cos, s.y + cy - sin * cx - cos * cy, 0, 0, 1];
    return build((b) => {
      if (s.kind === "path") {
        const read = ck.Path.MakeFromSVGString(s.d ?? "");
        if (!read) throw new Error("the path data cannot be read");
        b.addPath(keep(read));
        if (s.evenOdd) b.setFillType(ck.FillType.EvenOdd);
      } else if (s.kind === "ellipse") b.addOval(ck.XYWHRect(0, 0, w, h));
      else if (s.kind === "line") b.moveTo(0, 0).lineTo(w, 0);
      else b.addRRect(ck.RRectXY(ck.XYWHRect(0, 0, w, h), s.radius ?? 0, s.radius ?? 0));
      b.transform(m);
    });
  };
  /** The path moved to start at its bounds' corner, as a node holds it. */
  const placed = (p: Path | null, what: string): Placed => {
    if (!p) throw new Error(`Skia could not ${what} these shapes`);
    keep(p);
    const [l, t, r, btm] = p.computeTightBounds();
    if (p.isEmpty() || ![l, t, r, btm].every(Number.isFinite)) throw new Error(`nothing is left to ${what}`);
    const at = build((b) => {
      b.addPath(p);
      b.offset(-(l as number), -(t as number));
    });
    const d = at.toSVGString();
    if (d.length > MAX_D)
      throw new Error(`the result is ${d.length} characters of path data; at most ${MAX_D}`);
    return {
      d,
      x: l as number,
      y: t as number,
      w: (r as number) - (l as number),
      h: (btm as number) - (t as number),
      evenOdd: p.getFillType() === ck.FillType.EvenOdd,
    };
  };
  const OPS = {
    union: ck.PathOp.Union,
    subtract: ck.PathOp.Difference,
    intersect: ck.PathOp.Intersect,
    exclude: ck.PathOp.XOR,
  } as const;

  const run = <T>(f: () => T): T => {
    try {
      return f();
    } finally {
      for (const o of [...made].reverse()) o.delete();
      made.clear();
    }
  };
  return {
    /** The shapes combined in order: the first, then each next one with `op` (subtract takes the rest away). */
    boolean: (shapes: readonly Outline[], op: BooleanOp): Placed =>
      run(() => {
        if (shapes.length < 2) throw new Error("a boolean needs at least two shapes");
        let acc: Path | null = pathOf(shapes[0] as Outline);
        for (const s of shapes.slice(1)) {
          const next = ck.Path.MakeFromOp(acc as Path, pathOf(s), OPS[op]);
          if (!next) throw new Error(`Skia could not ${op} these shapes`);
          acc = keep(next);
        }
        return placed(acc, op);
      }),
    /** The area a stroke covers, as a filled outline. */
    outline: (shape: Outline, stroke: Stroke): Placed =>
      run(() => {
        if (!(stroke.width > 0)) throw new Error("there is no stroke to outline");
        const stroked = pathOf(shape).makeStroked({
          width: stroke.width,
          cap: { butt: ck.StrokeCap.Butt, round: ck.StrokeCap.Round, square: ck.StrokeCap.Square }[
            stroke.cap ?? "butt"
          ],
          join: { miter: ck.StrokeJoin.Miter, round: ck.StrokeJoin.Round, bevel: ck.StrokeJoin.Bevel }[
            stroke.join ?? "miter"
          ],
        });
        // a union with nothing merges the stroke's own overlaps into one clean outline
        return placed(
          stroked && ck.Path.MakeFromOp(keep(stroked), keep(new ck.Path()), ck.PathOp.Union),
          "outline",
        );
      }),
    /** A shape, or several together, as one path. */
    flatten: (shapes: readonly Outline[]): Placed =>
      run(() => {
        if (!shapes.length) throw new Error("there is nothing to flatten");
        if (shapes.length === 1) return placed(pathOf(shapes[0] as Outline).copy(), "flatten");
        let acc = pathOf(shapes[0] as Outline);
        for (const s of shapes.slice(1)) {
          const next = ck.Path.MakeFromOp(acc, pathOf(s), ck.PathOp.Union);
          if (!next) throw new Error("Skia could not flatten these shapes");
          acc = keep(next);
        }
        return placed(acc, "flatten");
      }),
  };
}
