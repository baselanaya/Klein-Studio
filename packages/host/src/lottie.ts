/**
 * A 2D scene as Lottie JSON (v1-product §12.3). Every frame at the scene's frame rate is evaluated as Klein draws
 * it, and each layer becomes one flat shape layer whose properties are keyframed from those frames; keyframes on
 * a straight line between their neighbours are dropped. So easing, springs, takeovers and layout that reflows all
 * come out as drawn, at every frame. Text is drawn as its glyph outlines: positions from Skia's shaping (as Klein
 * draws it), outlines from the font files. What Lottie cannot hold is named in warnings.
 */
import {
  type Clip,
  childrenOf,
  type Doc,
  evaluate,
  type Id,
  type Paint,
  type ResolvedLayer,
} from "@klein/core";
import type { CanvasKit, Path } from "canvaskit-wasm";
// type-only: loaded by the export itself. Loaded at start, fontkit slowed every klein_apply on a 50,000-node
// document from 86 to 104 ms p50; loaded after, it does not (M14 Task 12)
import type * as Fontkit from "fontkit";
import type { drawing } from "./still.ts";

type Drawing = Awaited<ReturnType<typeof drawing>>;
type Mat = readonly [number, number, number, number, number, number];
/** A Lottie bezier: vertices, and each one's in and out tangents relative to it. */
type P = [number, number];
type Shape = { c: boolean; v: P[]; i: P[]; o: P[] };
type Value = number | number[] | Shape;
/** An animatable value as sampled at one frame; `absent` is its value at a frame the layer is not drawn. */
type Leaf = { __a: Value; eps: number; absent?: number };
type Tree = { [key: string]: unknown };

/** The most frames one export samples: 120 s at 60 fps, the scene export limit. */
export const MAX_LOTTIE_FRAMES = 7200;
const PX = 0.01; // px, degrees, percent
const COLOUR = 0.0005; // 0..1
const A = (v: Value, eps = PX, absent?: number): Leaf => ({
  __a: v,
  eps,
  ...(absent === undefined ? {} : { absent }),
});
const still = (k: unknown) => ({ a: 0, k });
const BLEND: Record<string, number> = {
  multiply: 1,
  screen: 2,
  overlay: 3,
  darken: 4,
  lighten: 5,
  "color-dodge": 6,
  "color-burn": 7,
  "hard-light": 8,
  "soft-light": 9,
  difference: 10,
  exclusion: 11,
  hue: 12,
  saturation: 13,
  color: 14,
  luminosity: 15,
};

const rgba = (hex: string) =>
  [1, 3, 5, 7].map((k) => Number.parseInt(hex.slice(k, k + 2) || "FF", 16) / 255) as [
    number,
    number,
    number,
    number,
  ];
const apply = (m: Mat, x: number, y: number): P => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const invert = (m: Mat): Mat => {
  const det = m[0] * m[3] - m[1] * m[2];
  return [
    m[3] / det,
    -m[1] / det,
    -m[2] / det,
    m[0] / det,
    (m[2] * m[5] - m[3] * m[4]) / det,
    (m[1] * m[4] - m[0] * m[5]) / det,
  ];
};
const m9 = (m: Mat) => [m[0], m[2], m[4], m[1], m[3], m[5], 0, 0, 1];

/**
 * A linear gradient Klein gives in the unit box, as the ends Lottie takes in pixels: stretched to a box that is
 * not square, its bands lean, so the end is where the stretched gradient reaches 1 along its own steepest line.
 */
function linearEnds(from: P, to: P, w: number, h: number): [P, P] {
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  const len = dx * dx + dy * dy || 1;
  const [gx, gy] = [dx / (w || 1) / len, dy / (h || 1) / len]; // the gradient's slope per pixel
  const steep = gx * gx + gy * gy || 1;
  const start: P = [from[0] * w, from[1] * h];
  return [start, [start[0] + gx / steep, start[1] + gy / steep]];
}

/** A Skia path's contours as Lottie beziers, through `m`. Quads become cubics; conics, cubics close to them. */
function shapesOf(ck: CanvasKit, path: Path, m: Mat = [1, 0, 0, 1, 0, 0]): Shape[] {
  const cmds = path.toCmds();
  const out: Shape[] = [];
  let s: Shape | undefined;
  let last: P = [0, 0];
  const to = (x: number, y: number) => apply(m, x, y);
  const curve = (c1: P, c2: P, p: P) => {
    if (!s) return;
    s.o[s.o.length - 1] = [c1[0] - last[0], c1[1] - last[1]];
    s.v.push(p);
    s.i.push([c2[0] - p[0], c2[1] - p[1]]);
    s.o.push([0, 0]);
    last = p;
  };
  for (let k = 0; k < cmds.length; ) {
    const verb = cmds[k++];
    const pt = () => to(cmds[k++] as number, cmds[k++] as number);
    if (verb === ck.MOVE_VERB) {
      last = pt();
      s = { c: false, v: [last], i: [[0, 0]], o: [[0, 0]] };
      out.push(s);
    } else if (verb === ck.LINE_VERB) {
      const p = pt();
      curve(last, p, p);
    } else if (verb === ck.QUAD_VERB || verb === ck.CONIC_VERB) {
      const [q, p] = [pt(), pt()];
      const w = verb === ck.CONIC_VERB ? (cmds[k++] as number) : 1;
      const f = (4 * w) / (3 * (1 + w)); // exact for a quad (w 1), within 0.03 % of a quarter circle
      const at = (a: P): P => [a[0] + f * (q[0] - a[0]), a[1] + f * (q[1] - a[1])];
      curve(at(last), at(p), p);
    } else if (verb === ck.CUBIC_VERB) {
      const [c1, c2, p] = [pt(), pt(), pt()];
      curve(c1, c2, p);
    } else if (verb === ck.CLOSE_VERB && s) {
      s.c = true;
      // the last vertex on the first is one vertex: its in tangent moves to the first
      const [first, end] = [s.v[0] as P, s.v[s.v.length - 1] as P];
      if (s.v.length > 1 && Math.abs(first[0] - end[0]) < 1e-6 && Math.abs(first[1] - end[1]) < 1e-6) {
        s.v.pop();
        s.o.pop();
        s.i[0] = s.i.pop() as P;
      }
    }
  }
  return out.filter((c) => c.v.length > 1);
}

/** A path built with Skia's builder, transformed by `m`. The caller deletes it. */
function built(ck: CanvasKit, fill: (b: InstanceType<CanvasKit["PathBuilder"]>) => unknown, m?: Mat): Path {
  const b = new ck.PathBuilder();
  fill(b);
  if (m) b.transform(m9(m));
  const p = b.detach();
  b.delete();
  return p;
}

/** A clip's outline in scene coordinates. The caller deletes it. */
function clipPath(ck: CanvasKit, c: Clip): Path {
  const shape = c.shape;
  if (shape?.kind === "path") {
    const read = ck.Path.MakeFromSVGString(shape.d);
    const p = built(
      ck,
      (b) => {
        if (read) b.addPath(read);
        if (shape.evenOdd) b.setFillType(ck.FillType.EvenOdd);
      },
      c.transform,
    );
    read?.delete();
    return p;
  }
  return built(
    ck,
    (b) =>
      shape?.kind === "ellipse"
        ? b.addOval(ck.XYWHRect(0, 0, c.w, c.h))
        : b.addRRect(ck.RRectXY(ck.XYWHRect(0, 0, c.w, c.h), c.radius, c.radius)),
    c.transform,
  );
}

/** Each font file, read once; a variable one at each weight asked for. */
function fontBook(fontkit: typeof Fontkit, fonts: Drawing["fonts"]) {
  const files = fonts.map((f) => ({
    family: f.family,
    font: fontkit.create(Buffer.from(f.data)) as Fontkit.Font,
  }));
  const made = new Map<string, Fontkit.Font>();
  /** The file Skia draws `family` at `weight` with: a variable one moved to it, or the nearest weight. */
  return (family: string, weight: number): Fontkit.Font => {
    const key = `${family}|${weight}`;
    let font = made.get(key);
    if (!font) {
      const own = files.filter((f) => f.family === family);
      const pool = own.length ? own : files.filter((f) => f.family === files[0]?.family);
      const variable = pool.find((f) => "wght" in (f.font.variationAxes ?? {}));
      font = variable
        ? variable.font.getVariation({ wght: weight })
        : (pool.reduce((a, b) =>
            Math.abs((b.font["OS/2"]?.usWeightClass ?? 400) - weight) <
            Math.abs((a.font["OS/2"]?.usWeightClass ?? 400) - weight)
              ? b
              : a,
          )?.font as Fontkit.Font);
      made.set(key, font);
    }
    return font;
  };
}

type TextLayer = ResolvedLayer & { text: NonNullable<ResolvedLayer["text"]> };
/** A text's glyphs as outlines in the layer's box, grouped by the colour a run gives them (none: the fills). */
function glyphs(d: Drawing, fontOf: ReturnType<typeof fontBook>, l: TextLayer, warn: (m: string) => void) {
  const run = l.text;
  const p = d.renderer.paragraph(run, l.size.w);
  const groups = new Map<string, Shape[]>();
  // Skia's offsets count UTF-8 bytes; runs and codePointAt count UTF-16 units
  const unitAt: number[] = [];
  let unit = 0;
  for (const ch of run.content) {
    unitAt.push(...Array(Buffer.byteLength(ch)).fill(unit));
    unit += ch.length;
  }
  try {
    for (const line of p.getShapedLines())
      for (const g of line.runs) {
        for (let k = 0; k < g.glyphs.length; k++) {
          const at = unitAt[g.offsets[k] as number] ?? run.content.length;
          const on = (run.runs ?? []).filter((r) => r.start <= at && r.end > at);
          const style = Object.assign({ font: run.font, weight: run.weight, italic: run.italic }, ...on);
          if (style.underline) warn("an underline is left out");
          const cp = run.content.codePointAt(at) ?? 0;
          let font = fontOf(style.font, style.weight);
          if (cp > 32 && !font.hasGlyphForCodePoint(cp)) font = fontOf("", style.weight); // Skia's fallback
          const scale = g.size / font.unitsPerEm;
          // Skia leans a font without an italic face by a quarter of the height
          const lean = style.italic && !font.italicAngle ? 0.25 : 0;
          const [x, y] = [g.positions[2 * k] as number, g.positions[2 * k + 1] as number];
          const m: Mat = [scale, 0, lean * scale, -scale, x, y]; // font units are y-up
          const read = ck(d).Path.MakeFromSVGString(font.getGlyph(g.glyphs[k] as number).path.toSVG());
          if (!read) continue;
          const key = typeof style.color === "string" ? style.color : "";
          groups.set(key, [...(groups.get(key) ?? []), ...shapesOf(ck(d), read, m)]);
          read.delete();
        }
      }
  } finally {
    p.delete();
  }
  return groups;
}
const ck = (d: Drawing) => d.ck as CanvasKit;

/** The tree of one frame of one layer, its animatable values as Leafs. */
function frameOf(
  d: Drawing,
  l: ResolvedLayer,
  cache: Map<string, unknown>,
  fontOf: ReturnType<typeof fontBook>,
  warn: (m: string) => void,
): Tree {
  const { w, h } = l.size;
  const [a, b, c, dd, e, f] = l.transform;
  const sx = Math.hypot(a, b);
  const paint = (p: Paint): Tree | undefined => {
    if (p.kind === "image") {
      warn("an image fill is left out");
      return undefined;
    }
    if (p.kind === "solid") {
      const [r, g, bl, al] = rgba(p.color);
      return { ty: "fl", c: A([r, g, bl, 1], COLOUR), o: A(al * 100) };
    }
    const stops = p.stops.flatMap((s) => [s.at, ...rgba(s.color).slice(0, 3)]);
    const alpha = p.stops.flatMap((s) => [s.at, rgba(s.color)[3]]);
    if (p.kind === "radial" && Math.abs(w - h) > 0.5)
      warn("a radial gradient on a box that is not square is drawn round");
    const [s, en] =
      p.kind === "linear"
        ? linearEnds(p.from, p.to, w, h)
        : [
            [p.center[0] * w, p.center[1] * h],
            [p.center[0] * w + p.radius * w, p.center[1] * h],
          ];
    return {
      ty: "gf",
      t: p.kind === "linear" ? 1 : 2,
      s: A(s),
      e: A(en),
      g: { p: p.stops.length, k: A([...stops, ...alpha], COLOUR) },
      o: still(100),
      h: still(0),
      a: still(0),
    };
  };
  const fills = (rule: number) =>
    l.style.fills
      .map(paint)
      .filter((p): p is Tree => !!p)
      .map((p) => ({ ...p, r: rule }))
      .reverse(); // Lottie draws the first item of a group on top
  const stroke = (p: Paint): Tree | undefined => {
    const made = paint(p);
    if (!made) return undefined;
    const dash = l.style.strokeDash;
    const lengths = dash ? (dash.length % 2 ? [...dash, ...dash] : dash) : [];
    return {
      ...made,
      ty: made.ty === "fl" ? "st" : "gs",
      w: A(l.style.strokeWidth),
      lc: l.style.strokeCap === "round" ? 2 : l.style.strokeCap === "square" ? 3 : 1,
      lj: l.style.strokeJoin === "round" ? 2 : l.style.strokeJoin === "bevel" ? 3 : 1,
      ml: 4,
      ...(lengths.length
        ? {
            d: [
              ...lengths.map((v, k) => ({ n: k % 2 ? "g" : "d", nm: String(k), v: still(v) })),
              { n: "o", nm: "o", v: still(0) },
            ],
          }
        : {}),
    };
  };
  // one per group: lottie-web knows the items it has set up by identity
  const tr = () => ({
    ty: "tr",
    p: still([0, 0]),
    a: still([0, 0]),
    s: still([100, 100]),
    r: still(0),
    o: still(100),
  });
  const group = (it: unknown[]) => ({ ty: "gr", it: [...it, tr()] });
  const cached = <T>(key: string, make: () => T): T => {
    if (!cache.has(key)) cache.set(key, make());
    return cache.get(key) as T;
  };
  const sh = (s: Shape) => ({ ty: "sh", ks: A(s) });
  const shapes: unknown[] = [];
  if (l.text) {
    const text = l as TextLayer;
    const groups = cached(`text|${JSON.stringify(text.text)}|${w}`, () => glyphs(d, fontOf, text, warn));
    for (const [colour, outlines] of groups)
      shapes.push(
        group([
          ...outlines.map(sh),
          ...(colour ? [{ ...paint({ kind: "solid", color: colour }), r: 1 }] : fills(1)),
        ]),
      );
  } else {
    // dashes are laid from where the outline starts, so a dashed box is Skia's own outline, start and turn included
    const skia = l.style.strokeDash && (l.kind === "rect" || l.kind === "ellipse");
    const outline = () => {
      const p = built(ck(d), (bd) =>
        l.kind === "ellipse"
          ? bd.addOval(ck(d).XYWHRect(0, 0, w, h))
          : bd.addRRect(ck(d).RRectXY(ck(d).XYWHRect(0, 0, w, h), l.style.radius, l.style.radius)),
      );
      const out = shapesOf(ck(d), p);
      p.delete();
      return out.map(sh);
    };
    const geometry = skia
      ? outline()
      : l.kind === "rect"
        ? [{ ty: "rc", d: 1, s: A([w, h]), p: A([w / 2, h / 2]), r: A(l.style.radius) }]
        : l.kind === "ellipse"
          ? [{ ty: "el", d: 1, s: A([w, h]), p: A([w / 2, h / 2]) }]
          : l.kind === "line"
            ? [
                sh({
                  c: false,
                  v: [
                    [0, 0],
                    [w, 0],
                  ],
                  i: [
                    [0, 0],
                    [0, 0],
                  ],
                  o: [
                    [0, 0],
                    [0, 0],
                  ],
                }),
              ]
            : cached(`path|${l.path}`, () => {
                const p = ck(d).Path.MakeFromSVGString(l.path ?? "");
                const out = p ? shapesOf(ck(d), p) : [];
                p?.delete();
                return out;
              }).map(sh);
    const sides = l.style.strokeWidths;
    if (sides && l.kind === "rect") {
      // per side, inside the box as CSS borders are: the box less the box inset by each side
      const [t, r, bt, lf] = sides;
      const ir = Math.max(0, l.style.radius - Math.max(...sides));
      const [iw, ih] = [Math.max(0, w - lf - r), Math.max(0, h - t - bt)];
      const band = [
        { ty: "rc", d: 1, s: A([w, h]), p: A([w / 2, h / 2]), r: A(l.style.radius) },
        { ty: "rc", d: 1, s: A([iw, ih]), p: A([lf + iw / 2, t + ih / 2]), r: A(ir) },
      ];
      const inks = l.style.strokes.map(paint).filter((p): p is Tree => !!p);
      shapes.push(group([...band, ...inks.map((p) => ({ ...p, r: 2 })).reverse()]));
    }
    const strokes = sides ? [] : l.style.strokeWidth > 0 ? l.style.strokes.map(stroke).filter(Boolean) : [];
    shapes.push(group([...geometry, ...strokes.reverse(), ...fills(l.style.evenOdd ? 2 : 1)]));
  }
  if (l.style.blur > 0) warn("a blur is left out");
  if (l.style.shadows.length) warn("a shadow is left out");
  const masks: Tree[] = [];
  if (l.clips.length) {
    const [first, ...rest] = l.clips.map((c) => clipPath(ck(d), c));
    let cut = first as Path;
    for (const p of rest) {
      const next = ck(d).Path.MakeFromOp(cut, p, ck(d).PathOp.Intersect);
      cut.delete();
      p.delete();
      cut = next ?? built(ck(d), () => undefined);
    }
    for (const s of shapesOf(ck(d), cut, invert(l.transform)))
      masks.push({ inv: false, mode: "a", pt: A(s), o: still(100), x: still(0), nm: "Clip" });
    cut.delete();
  }
  return {
    ty: 4,
    nm: l.addr,
    sr: 1,
    ao: 0,
    bm: l.style.blend ? (BLEND[l.style.blend] ?? 0) : 0,
    ks: {
      o: A(l.opacity * 100, PX, 0),
      r: A((Math.atan2(b, a) * 180) / Math.PI),
      p: A([e, f]),
      a: still([0, 0]),
      s: A([sx * 100, ((a * dd - b * c) / sx) * 100]),
    },
    ...(masks.length ? { hasMask: true, masksProperties: masks } : {}),
    shapes,
  };
}

const leavesOf = (t: unknown, out: Leaf[] = []): Leaf[] => {
  if (t && typeof t === "object") {
    if ("__a" in t) out.push(t as Leaf);
    else for (const v of Object.values(t)) leavesOf(v, out);
  }
  return out;
};
const flat = (v: Value): number[] =>
  typeof v === "number" ? [v] : Array.isArray(v) ? v : [...v.v.flat(), ...v.i.flat(), ...v.o.flat()];
const lerpFits = (a: number[], b: number[], m: number[], u: number, eps: number) =>
  m.every((x, k) => Math.abs((a[k] as number) + ((b[k] as number) - (a[k] as number)) * u - x) <= eps);

/** One property over the frames: still, or keyframes with those between straight lines left out. */
function encode(values: Value[], eps: number): unknown {
  const nums = values.map(flat);
  const one = nums[0] as number[];
  if (
    nums.every((n) => n.length === one.length && n.every((x, k) => Math.abs(x - (one[k] as number)) <= eps))
  )
    return still(values[0]);
  const keep = [0];
  for (let k = 1; k < values.length; k++) {
    const from = keep[keep.length - 1] as number;
    const at = (j: number) => nums[j] as number[];
    // k + 1 can be reached on a line from `from` only if every frame between lies on it
    const next = k + 1 < values.length ? k + 1 : -1;
    const same = next > 0 && at(next).length === at(from).length && at(k).length === at(from).length;
    let line = same && next - from < 600;
    for (let j = from + 1; line && j <= k; j++)
      line = lerpFits(at(from), at(next), at(j), (j - from) / (next - from), eps);
    if (!line) keep.push(k);
  }
  if (keep[keep.length - 1] !== values.length - 1) keep.push(values.length - 1);
  const wrap = (v: Value) => (typeof v === "number" ? [v] : Array.isArray(v) ? v : [v]);
  const dims = Array.isArray(values[0]) ? (values[0] as number[]).length : 1;
  return {
    a: 1,
    k: keep.map((k, n) => {
      const last = n === keep.length - 1;
      // a shape whose vertex count changes cannot be blended: it holds until the next
      const hold = !last && (nums[keep[n + 1] as number] as number[]).length !== (nums[k] as number[]).length;
      return last
        ? { t: k, s: wrap(values[k] as Value) }
        : {
            t: k,
            s: wrap(values[k] as Value),
            ...(hold ? { h: 1 } : {}),
            i: { x: Array(dims).fill(1), y: Array(dims).fill(1) },
            o: { x: Array(dims).fill(0), y: Array(dims).fill(0) },
          };
    }),
  };
}

/** The frames of one layer merged: its tree at its first frame, every Leaf replaced by its values over time. */
function merge(frames: (Tree | undefined)[], warn: (m: string) => void): Tree {
  const plan = (t: Tree) => JSON.stringify(t, (_, v) => (v && typeof v === "object" && "__a" in v ? 0 : v));
  const base = frames.find(Boolean) as Tree;
  const shape = plan(base);
  const lists = frames.map((t) => {
    if (!t) return undefined;
    if (plan(t) === shape) return leavesOf(t);
    warn(
      "a change of shape over time, such as fills added or text that changes size (held as it was before the change)",
    );
    return null; // drawn, so held: only a frame without the layer is `absent`
  });
  const own = leavesOf(base);
  const first = lists.find(Boolean) as Leaf[];
  own.forEach((leaf, j) => {
    let held = (first[j] as Leaf).__a;
    const values = lists.map((list) => {
      if (list) held = (list[j] as Leaf).__a;
      return list === undefined && leaf.absent !== undefined ? leaf.absent : held;
    });
    Object.assign(leaf, encode(values, leaf.eps));
    delete (leaf as Partial<Leaf>).__a;
    delete (leaf as Partial<Leaf>).eps;
    delete (leaf as Partial<Leaf>).absent;
  });
  return base;
}

/** Rotations over frames, unwrapped so a turn past 180° goes on round rather than back. */
function unwrap(frames: (Tree | undefined)[]) {
  let prev: number | undefined;
  for (const t of frames) {
    const r = (t?.ks as { r: Leaf } | undefined)?.r;
    if (!r) continue;
    let deg = r.__a as number;
    if (prev !== undefined) deg += 360 * Math.round((prev - deg) / 360);
    r.__a = deg;
    prev = deg;
  }
}

/** A 2D scene as a Lottie animation, and what it could not carry. Throws a plain Error for what it refuses. */
export async function sceneLottie(
  doc: Doc,
  scene: Id,
  d: Drawing,
): Promise<{ json: Tree; warnings: string[] }> {
  const warnings: string[] = [];
  const say = (m: string) => {
    if (!warnings.includes(m)) warnings.push(m);
  };
  const first = evaluate(doc, scene, 0, d.env);
  const n = Math.max(1, Math.round(first.duration * first.fps));
  if (n > MAX_LOTTIE_FRAMES)
    throw new Error(`the scene is ${n} frames; Lottie export takes at most ${MAX_LOTTIE_FRAMES}`);
  for (const c of childrenOf(doc, scene))
    if (c.kind === "audio") say(`the sound "${c.name}" is left out: Lottie carries no audio`);
  const order: string[] = [];
  const byAddr = new Map<string, (Tree | undefined)[]>();
  const cache = new Map<string, unknown>();
  const fontOf = fontBook(await import("fontkit"), d.fonts);
  for (let k = 0; k < n; k++) {
    const frame = k ? evaluate(doc, scene, k / first.fps, d.env) : first;
    if (frame.stage) say("the 3D stage (devices and camera) is left out: Lottie is 2D");
    for (const l of frame.layers) {
      const name = doc.nodes.get(l.source)?.name ?? l.addr;
      if (doc.nodes.get(l.source)?.kind === "video") {
        say(`the clip "${name}" is left out: Lottie carries no video`);
        continue;
      }
      let list = byAddr.get(l.addr);
      if (!list) {
        list = Array(n).fill(undefined);
        byAddr.set(l.addr, list);
        // a layer first drawn later still goes where it is painted among the others
        const before = frame.layers.findIndex((x) => x.addr === l.addr);
        const after = frame.layers.slice(before + 1).find((x) => order.includes(x.addr));
        order.splice(after ? order.indexOf(after.addr) : order.length, 0, l.addr);
      }
      list[k] = frameOf(d, l, cache, fontOf, (what) => say(`"${name}": ${what}`));
    }
  }
  const layers: Tree[] = order.reverse().map((addr, ind) => {
    const frames = byAddr.get(addr) as (Tree | undefined)[];
    unwrap(frames);
    const name = addr;
    const merged = merge(frames, (what) => say(`"${name}": ${what}`));
    return { ddd: 0, ind: ind + 1, ...merged, ip: 0, op: n, st: 0 };
  });
  const [r, g, b, al] = rgba(first.background);
  if (al > 0)
    layers.push({
      ddd: 0,
      ind: layers.length + 1,
      ty: 4,
      nm: "Background",
      sr: 1,
      ao: 0,
      bm: 0,
      ks: { o: still(100), r: still(0), p: still([0, 0]), a: still([0, 0]), s: still([100, 100]) },
      shapes: [
        {
          ty: "gr",
          it: [
            {
              ty: "rc",
              d: 1,
              s: still([first.size.w, first.size.h]),
              p: still([first.size.w / 2, first.size.h / 2]),
              r: still(0),
            },
            { ty: "fl", c: still([r, g, b, 1]), o: still(al * 100), r: 1 },
            {
              ty: "tr",
              p: still([0, 0]),
              a: still([0, 0]),
              s: still([100, 100]),
              r: still(0),
              o: still(100),
            },
          ],
        },
      ],
      ip: 0,
      op: n,
      st: 0,
    });
  const json = {
    v: "5.7.4",
    nm: doc.nodes.get(scene)?.name ?? "Klein",
    fr: first.fps,
    ip: 0,
    op: n,
    w: first.size.w,
    h: first.size.h,
    ddd: 0,
    assets: [],
    layers,
    markers: [],
  };
  return { json, warnings };
}
