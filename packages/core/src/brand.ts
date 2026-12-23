/**
 * Brand guard (M16): a document's `brand` rules on its root, checked layer by layer. Colours, type and the grid
 * are read here; contrast at the brand's level is a11y.ts's, beside WCAG AA.
 */
import type { ResolvedLayer } from "./scene.ts";
import type { Brand, Paint } from "./schema.ts";
import type { Doc, Node } from "./types.ts";

export type BrandCode = "brand-colour" | "brand-type" | "brand-grid" | "brand-contrast";
/** A ΔE (CIEDE2000) of about 2 is a difference people see only side by side. */
export const TOLERANCE = 2;
const EPSILON = 0.01; // pixels: below this a position is on the grid, as rounding

/** The document's brand rules, if it has any. */
export const brandOf = (doc: Doc): Brand | undefined => {
  const b = doc.nodes.get(doc.root)?.props.brand as Brand | undefined;
  return b && Object.keys(b).length ? b : undefined;
};

type Lab = readonly [number, number, number];
const channel = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
/** CIELAB (D65) of an sRGB `#RRGGBB…`; alpha is not read. */
export function labOf(hex: string): Lab {
  const [r, g, b] = [1, 3, 5].map((i) => channel(Number.parseInt(hex.slice(i, i + 2), 16) / 255)) as [
    number,
    number,
    number,
  ];
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  const x = f((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047);
  const y = f(0.2126729 * r + 0.7151522 * g + 0.072175 * b);
  const z = f((0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

const rad = (deg: number) => (deg * Math.PI) / 180;
/** CIEDE2000 (Sharma, Wu and Dalal 2005), with kL = kC = kH = 1. */
export function deltaE(p: Lab, q: Lab): number {
  const [l1, a1, b1] = p;
  const [l2, a2, b2] = q;
  const c7 = ((Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2) ** 7;
  const g = 0.5 * (1 - Math.sqrt(c7 / (c7 + 25 ** 7)));
  const [x1, x2] = [(1 + g) * a1, (1 + g) * a2];
  const [c1, c2] = [Math.hypot(x1, b1), Math.hypot(x2, b2)];
  const hue = (b: number, a: number) =>
    a === 0 && b === 0 ? 0 : ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
  const [h1, h2] = [hue(b1, x1), hue(b2, x2)];
  const grey = c1 * c2 === 0;
  let dh = grey ? 0 : h2 - h1;
  if (dh > 180) dh -= 360;
  else if (dh < -180) dh += 360;
  const dH = 2 * Math.sqrt(c1 * c2) * Math.sin(rad(dh / 2));
  const l = (l1 + l2) / 2;
  const c = (c1 + c2) / 2;
  let h = h1 + h2;
  if (!grey) h = Math.abs(h1 - h2) > 180 ? (h < 360 ? (h + 360) / 2 : (h - 360) / 2) : h / 2;
  const t =
    1 -
    0.17 * Math.cos(rad(h - 30)) +
    0.24 * Math.cos(rad(2 * h)) +
    0.32 * Math.cos(rad(3 * h + 6)) -
    0.2 * Math.cos(rad(4 * h - 63));
  const theta = 30 * Math.exp(-(((h - 275) / 25) ** 2));
  const rc = 2 * Math.sqrt(c ** 7 / (c ** 7 + 25 ** 7));
  const sl = 1 + (0.015 * (l - 50) ** 2) / Math.sqrt(20 + (l - 50) ** 2);
  const sc = 1 + 0.045 * c;
  const sh = 1 + 0.015 * c * t;
  const rt = -Math.sin(rad(2 * theta)) * rc;
  const [dl, dc, dhh] = [(l2 - l1) / sl, (c2 - c1) / sc, dH / sh];
  return Math.sqrt(dl * dl + dc * dc + dhh * dhh + rt * dc * dhh);
}

/** How far each colour is from a palette, by palette: a board repeats a few colours thousands of times. */
const nearest = new WeakMap<readonly string[], Map<string, number>>();
type Far = { palette: readonly string[]; memo: Map<string, number>; hex: string; d: number };
function nearer(far: Far, hex: string) {
  let d = far.memo.get(hex);
  if (d === undefined) {
    const lab = labOf(hex);
    d = Math.min(...far.palette.map((p) => deltaE(lab, labOf(p))));
    far.memo.set(hex, d);
  }
  if (d > far.d) {
    far.hex = hex;
    far.d = d;
  }
}
function furthest(far: Far, paints: readonly Paint[]) {
  for (const p of paints)
    if (p.kind === "solid") nearer(far, p.color);
    else if (p.kind !== "image") for (const st of p.stops) nearer(far, st.color);
}

const list = (xs: readonly number[]) => xs.join(", ");
const off = (v: unknown, step: number) =>
  typeof v === "number" && Math.abs(v - Math.round(v / step) * step) > EPSILON;
const sizeOff = (sizes: readonly number[], s: number) => {
  for (const a of sizes) if (Math.abs(a - s) < EPSILON) return false;
  return true;
};
type Found = { code: Exclude<BrandCode, "brand-contrast">; message: string };
const NONE: readonly Found[] = [];

/**
 * What checks a layer against `rules`: its brand issues, at most one per code. `doc` is resolved, so a layer
 * inside an instance is its node there. Colours are as drawn, so one bound to a palette variable passes; shadows
 * are not brand colour. Grid: x and y unless an auto layout or the canvas places the node, w and h when they are
 * numbers. Make one per lint, not per layer.
 */
export function brandCheck(rules: Brand): (doc: Doc, l: ResolvedLayer) => readonly Found[] {
  const memo = memoOf(rules);
  return (doc, l) => check(rules, memo, doc, l);
}
const memoOf = ({ palette }: Brand) => {
  let memo = palette && nearest.get(palette);
  if (palette && !memo) {
    memo = new Map();
    nearest.set(palette, memo);
  }
  return memo;
};

type Run = { color?: string | undefined; size?: number | undefined; weight?: number | undefined };
/**
 * What checks one value a block gives a property against `rules`, as a layer drawn with it would be: colours
 * (`fills`, `strokes`, `runs`) and type (`size`, `weight`, `runs`, on a text). Values are as a valid block holds them.
 */
export function brandOfValue(
  rules: Brand,
): (prop: string, value: unknown, text: boolean) => readonly Found[] {
  const memo = memoOf(rules);
  return (prop, value, text) => {
    const paints = (prop === "fills" || prop === "strokes" ? value : []) as readonly Paint[];
    const runs = prop === "runs" ? (value as readonly Run[]) : undefined;
    const t = text
      ? {
          ...(prop === "size" ? { size: value as number } : {}),
          ...(prop === "weight" ? { weight: value as number } : {}),
          ...(runs ? { runs } : {}),
        }
      : undefined;
    return looks(rules, memo, paints, [], runs, t) ?? NONE;
  };
}

// a board has 50,000 layers: a layer on brand builds no message and no list
function check(
  rules: Brand,
  memo: Map<string, number> | undefined,
  doc: Doc,
  l: ResolvedLayer,
): readonly Found[] {
  let out = looks(rules, memo, l.style.fills, l.style.strokes, l.text?.runs, l.text);
  const { grid } = rules;
  const n = grid === undefined ? undefined : doc.nodes.get(l.addr as Node["id"]);
  if (grid !== undefined && n) {
    const p = n.props;
    if (off(p.x, grid) || off(p.y, grid) || off(p.w, grid) || off(p.h, grid)) {
      const parent = n.parent === null ? undefined : doc.nodes.get(n.parent);
      const flow =
        parent?.kind === "frame" && (parent.props.layout === "row" || parent.props.layout === "column");
      const placed = parent?.kind !== "page" && !(flow && !p.absolute);
      const bad = (["x", "y", "w", "h"] as const).filter(
        (k) => (placed || k === "w" || k === "h") && off(p[k], grid),
      );
      if (bad.length) {
        out ??= [];
        out.push({
          code: "brand-grid",
          message: `${bad.map((k) => `${k} ${p[k]}`).join(", ")} ${bad.length > 1 ? "are" : "is"} off the ${grid}px grid`,
        });
      }
    }
  }
  return out ?? NONE;
}

/** The colour and type issues of what a layer draws (type only on a text, `t`); undefined when on brand. */
function looks(
  rules: Brand,
  memo: Map<string, number> | undefined,
  fills: readonly Paint[],
  strokes: readonly Paint[],
  runs: readonly Run[] | undefined,
  t: { size?: number; weight?: number; runs?: readonly Run[] } | undefined,
): Found[] | undefined {
  let out: Found[] | undefined;
  const { palette, sizes, weights } = rules;
  if (palette && memo) {
    const tolerance = rules.tolerance ?? TOLERANCE;
    const far: Far = { palette, memo, hex: "", d: tolerance };
    furthest(far, fills);
    furthest(far, strokes);
    if (runs) for (const r of runs) if (r.color) nearer(far, r.color);
    if (far.hex)
      out = [
        {
          code: "brand-colour",
          message: `${far.hex.slice(0, 7)} is not in the palette (ΔE ${far.d.toFixed(1)} from the nearest; at most ${tolerance})`,
        },
      ];
  }
  if (t && (sizes || weights)) {
    let size: number | undefined;
    let weight: number | undefined;
    if (sizes && t.size !== undefined && sizeOff(sizes, t.size)) size = t.size;
    if (weights && t.weight !== undefined && !weights.includes(t.weight)) weight = t.weight;
    if (t.runs)
      for (const r of t.runs) {
        if (size === undefined && sizes && r.size !== undefined && sizeOff(sizes, r.size)) size = r.size;
        if (weight === undefined && weights && r.weight !== undefined && !weights.includes(r.weight))
          weight = r.weight;
      }
    if (size !== undefined || weight !== undefined) {
      const said = [
        ...(size === undefined ? [] : [`size ${size}px is not one of ${list(sizes ?? [])}`]),
        ...(weight === undefined ? [] : [`weight ${weight} is not one of ${list(weights ?? [])}`]),
      ];
      out ??= [];
      out.push({ code: "brand-type", message: said.join("; ") });
    }
  }
  return out;
}
