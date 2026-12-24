/**
 * Accessibility checks (WCAG 2.2) on an evaluated design: text contrast against the colours actually under it,
 * target size, text size, flashing and reduced motion. Only what can be known is reported: a text over an image or
 * a gradient, or over nothing, has no contrast issue, so every issue is a real one.
 */
import { drawnOf } from "./evaluate.ts";
import { childrenOf } from "./index-derived.ts";
import { sourceOf } from "./resolve.ts";
import type { Clip, Rect, ResolvedLayer } from "./scene.ts";
import type { Doc, Id, Node } from "./types.ts";

export type A11yCode = "contrast" | "target-size" | "small-text" | "flashing" | "reduced-motion";
export type A11yIssue = {
  code: A11yCode | "brand-contrast";
  layer?: ResolvedLayer;
  id?: Id;
  message: string;
  advisory?: true;
};

/**
 * States only a control has: what a pointer or a press shows (codegen's :hover, :active, :focus-visible, :disabled)
 * and a value a person sets (a checkbox's, a switch's, an option's).
 */
const CONTROL_STATES = new Set([
  "hover",
  "pressed",
  "focus",
  "disabled",
  "checked",
  "unchecked",
  "on",
  "off",
  "selected",
]);
const BUTTON = /\bbutton\b/i;
const MIN_TARGET = 24; // px, WCAG 2.2 AA (2.5.8)
const COMFORT_TARGET = 44; // px, AAA (2.5.5): advisory
const MIN_TEXT = 12; // px: below this, a text is reported (advisory)

type RGBA = [number, number, number, number];
const rgba = (hex: string): RGBA =>
  [1, 3, 5, 7].map((i) => Number.parseInt(hex.slice(i, i + 2) || "ff", 16) / 255) as RGBA;
/** `top` over the opaque colour `under`. */
const over = (top: RGBA, under: RGBA): RGBA => {
  const a = top[3];
  return [
    top[0] * a + under[0] * (1 - a),
    top[1] * a + under[1] * (1 - a),
    top[2] * a + under[2] * (1 - a),
    1,
  ];
};
const channel = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
/** Relative luminance (WCAG). */
export const luminance = (c: RGBA) =>
  0.2126 * channel(c[0]) + 0.7152 * channel(c[1]) + 0.0722 * channel(c[2]);
export const contrast = (a: RGBA, b: RGBA) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
};
const hexOf = (c: RGBA) =>
  `#${c
    .slice(0, 3)
    .map((v) =>
      Math.round(v * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")
    .toUpperCase()}`;
const meets = (a: Rect, b: Rect) =>
  Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.5 &&
  Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0.5;
type Shape = { kind: string; rect: Rect; style: { radius: number } };
/** Whether a point is inside a layer's shape (a rectangle with its radius, or an ellipse), with half a pixel of slack. */
function inside(l: Shape, x: number, y: number): boolean {
  const { x: lx, y: ly, w, h } = l.rect;
  const [px, py] = [
    Math.min(Math.max(x, lx + 0.5), lx + w - 0.5),
    Math.min(Math.max(y, ly + 0.5), ly + h - 0.5),
  ];
  if (Math.abs(px - x) > 0.5 || Math.abs(py - y) > 0.5) return false;
  if (l.kind === "ellipse")
    return ((px - lx - w / 2) / (w / 2)) ** 2 + ((py - ly - h / 2) / (h / 2)) ** 2 <= 1.0001;
  const r = Math.min(l.style.radius, w / 2, h / 2);
  const cx = Math.min(Math.max(px, lx + r), lx + w - r);
  const cy = Math.min(Math.max(py, ly + r), ly + h - r);
  return (px - cx) ** 2 + (py - cy) ** 2 <= r * r + 0.0001;
}
/** Whether a layer's shape and each of its clips hold all of `r`: they are convex, so they hold its corners. */
function holds(l: ResolvedLayer, r: Rect): boolean {
  const corners: [number, number][] = [
    [r.x, r.y],
    [r.x + r.w, r.y],
    [r.x, r.y + r.h],
    [r.x + r.w, r.y + r.h],
  ];
  // shortcut: a rotated or path clip makes the layer unknown even where it cannot reach `r`, upgrade if such texts go unchecked
  const covers = (s: Shape | undefined) => !!s && corners.every(([x, y]) => inside(s, x, y));
  return covers(l) && l.clips.every((c) => covers(clipShape(c)));
}
/**
 * Whether an auto layout places the node. On a page, a clip that hides what it places hides content, by mistake
 * or to scroll.
 */
export function inFlow(doc: Doc, id: Id): boolean {
  const n = doc.nodes.get(id);
  const parent = n?.parent ? doc.nodes.get(n.parent) : undefined;
  return parent?.kind === "frame" && (parent.props.layout ?? "none") !== "none" && !n?.props.absolute;
}
/** Whether a layer is an unturned rectangle or ellipse in an opaque colour: what it is over is not seen. */
export function opaque(l: ResolvedLayer): boolean {
  const [a, b, c, d] = l.transform;
  if (Math.abs(b) > 1e-6 || Math.abs(c) > 1e-6 || a <= 0 || d <= 0) return false; // rotated or flipped
  if (l.kind !== "rect" && l.kind !== "ellipse") return false;
  if (l.opacity < 0.999 || l.style.blur > 0 || l.style.blend) return false;
  return l.style.fills.some((f) => f.kind === "solid" && rgba(f.color)[3] >= 0.999);
}
/** Whether a layer hides all of `r`: nothing painted before it is seen there. */
export const hides = (l: ResolvedLayer, r: Rect) => opaque(l) && holds(l, r);
/** A clip as a shape in scene space; undefined when rotated, flipped or cut to a path: what it holds is unknown. */
function clipShape(c: Clip): Shape | undefined {
  const [a, b, cc, d, x, y] = c.transform;
  if (Math.abs(b) > 1e-6 || Math.abs(cc) > 1e-6 || a <= 0 || d <= 0 || c.shape?.kind === "path") return;
  // the larger scale over-states the corner's cut, so a corner that may be cut never reads as covered
  const style = { radius: c.radius * Math.max(a, d) };
  return { kind: c.shape?.kind ?? "rect", rect: { x, y, w: c.w * a, h: c.h * d }, style };
}

/**
 * The opaque colour under a layer: the layers painted before it that cover its whole box, from the nearest down,
 * until one is opaque. Undefined when something under it is not a plain colour (an image, a gradient, a clip that
 * may cut it, a rotation) or nothing opaque is: the contrast cannot be known.
 */
function backdrop(
  layers: readonly ResolvedLayer[],
  grid: Grid,
  index: number,
  background: string,
): RGBA | undefined {
  const target = layers[index] as ResolvedLayer;
  const stack: RGBA[] = [];
  for (const i of grid.under(target.rect, index)) {
    const l = layers[i] as ResolvedLayer;
    const t = target.rect;
    const cuts = l.clips.map(clipShape);
    if (cuts.some((s) => s && !meets(s.rect, t))) continue; // clipped away from the text: not under it
    if (!holds(l, t)) {
      // under part of the text only (or with corners that may cut it): what is under it is not one colour
      if (meets(l.rect, target.rect) && l.style.fills.length) return;
      continue;
    }
    const [a, b, c, d] = l.transform;
    if (Math.abs(b) > 1e-6 || Math.abs(c) > 1e-6 || a <= 0 || d <= 0) return; // rotated or flipped
    if (l.style.blur > 0) return;
    for (const fill of l.style.fills.toReversed()) {
      if (fill.kind !== "solid") return;
      const c = rgba(fill.color);
      c[3] *= l.opacity;
      stack.push(c);
      if (c[3] >= 0.999)
        return stack.reduceRight<RGBA | undefined>(
          (under, top) => (under ? over(top, under) : top),
          undefined,
        );
    }
  }
  const bg = rgba(background);
  if (bg[3] < 0.999) return;
  return stack.reduceRight((under, top) => over(top, under), bg);
}

const CELL = 256;
type Grid = { under(r: Rect, before: number): Iterable<number> };
/**
 * The shapes that can be under a text, by the 256 px cells of a grid they touch, so each text is held only against
 * what is near it (a board of 50,000 nodes would otherwise be every text against every layer).
 */
function gridOf(layers: readonly ResolvedLayer[]): Grid {
  const cells = new Map<string, number[]>();
  const big: number[] = [];
  const keysOf = (r: Rect) => {
    const [x0, x1] = [Math.floor(r.x / CELL), Math.floor((r.x + r.w) / CELL)];
    const [y0, y1] = [Math.floor(r.y / CELL), Math.floor((r.y + r.h) / CELL)];
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 64) return null;
    const keys: string[] = [];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) keys.push(`${x} ${y}`);
    return keys;
  };
  layers.forEach((l, i) => {
    if (l.text || l.kind === "line" || l.kind === "path") return;
    const keys = keysOf(l.rect);
    if (!keys) big.push(i);
    else
      for (const k of keys) {
        const list = cells.get(k);
        if (list) list.push(i);
        else cells.set(k, [i]);
      }
  });
  return {
    // nearest first, lazily: the lists are in paint order, so walk each back from `before` and take the largest
    *under(r, before) {
      const lists = [big, ...(keysOf(r) ?? [...cells.keys()]).map((k) => cells.get(k) ?? [])];
      const at = lists.map((list) => {
        let lo = 0;
        let hi = list.length; // the first index not below `before`
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if ((list[mid] as number) < before) lo = mid + 1;
          else hi = mid;
        }
        return lo - 1;
      });
      let last = -1;
      for (;;) {
        let pick = -1;
        let best = -1;
        for (let j = 0; j < lists.length; j++) {
          const v = (lists[j] as number[])[at[j] as number];
          if (v !== undefined && v > best) [pick, best] = [j, v];
        }
        if (pick < 0) return;
        const i = (lists[pick] as number[])[at[pick] as number] as number;
        at[pick] = (at[pick] as number) - 1;
        if (i !== last) yield i;
        last = i;
      }
    },
  };
}

/**
 * The checks on one frame's layers, in paint order. `doc` is resolved; `input` is the document before that, which
 * still holds each instance's component and variant. `level`: the brand's contrast level, for brand-contrast.
 */
export function a11y(
  input: Doc,
  doc: Doc,
  target: Id,
  layers: readonly ResolvedLayer[],
  background: string,
  level?: "AA" | "AAA",
): A11yIssue[] {
  const out: A11yIssue[] = [];
  const grid = gridOf(layers);
  const memo = new Map<Id, boolean>();
  let page = true;
  for (let n = doc.nodes.get(target); n; n = n.parent ? doc.nodes.get(n.parent) : undefined)
    if (n.kind === "scene") page = false;
  layers.forEach((l, i) => {
    // one its clips cut all away is not seen (M19: a highlight before it opens), save what a page's auto layout places
    if (!drawnOf(l) && !(page && inFlow(doc, l.addr as Id))) return;
    if (l.text && l.opacity > 0.01) {
      const size = Math.min(l.text.size, ...(l.text.runs ?? []).map((r) => r.size ?? l.text?.size ?? 0));
      if (size < MIN_TEXT)
        out.push({
          code: "small-text",
          layer: l,
          message: `text at ${size}px is hard to read; use at least ${MIN_TEXT}px`,
          advisory: true,
        });
      if (inactive(input, doc, l.addr as Id, memo)) return; // 1.4.3 exempts text of a disabled control
      const fill = l.style.fills[0];
      const under = fill?.kind === "solid" ? backdrop(layers, grid, i, background) : undefined;
      if (fill?.kind !== "solid" || !under) return;
      // large text (24px, or 18.66px bold) needs 3:1, other text 4.5:1 (1.4.3)
      const large = l.text.size >= 24 || (l.text.size >= 18.66 && l.text.weight >= 700);
      const need = large ? 3 : 4.5;
      const colours = [fill.color, ...(l.text.runs ?? []).flatMap((r) => (r.color ? [r.color] : []))];
      let worst: { ratio: number; ink: RGBA } | undefined;
      for (const hex of colours) {
        const ink = rgba(hex);
        ink[3] *= l.opacity;
        const ratio = contrast(over(ink, under), under);
        if (!worst || ratio < worst.ratio) worst = { ratio, ink: over(ink, under) };
      }
      if (worst && worst.ratio < need - 0.005)
        out.push({
          code: "contrast",
          layer: l,
          message: `text ${hexOf(worst.ink)} on ${hexOf(under)} is ${worst.ratio.toFixed(2)}:1; ${large ? "large " : ""}text needs ${need}:1 (WCAG AA)`,
        });
      // the brand's level is reported apart from AA, so a persona can deny it (1.4.6: 7:1, large 4.5:1)
      const brand = level === "AAA" ? (large ? 4.5 : 7) : need;
      if (level && worst && worst.ratio < brand - 0.005)
        out.push({
          code: "brand-contrast",
          layer: l,
          message: `text ${hexOf(worst.ink)} on ${hexOf(under)} is ${worst.ratio.toFixed(2)}:1; the brand asks for ${brand}:1 (${level})`,
        });
      return;
    }
    const node = doc.nodes.get(l.addr as Id);
    if (!node || !interactive(input, doc, node)) return;
    const small = Math.min(l.size.w, l.size.h);
    if (small < MIN_TARGET)
      out.push({
        code: "target-size",
        layer: l,
        message: `a target of ${fmt(l.size.w)}×${fmt(l.size.h)}px; WCAG AA needs ${MIN_TARGET}×${MIN_TARGET}px`,
      });
    else if (small < COMFORT_TARGET)
      out.push({
        code: "target-size",
        layer: l,
        message: `a target of ${fmt(l.size.w)}×${fmt(l.size.h)}px; ${COMFORT_TARGET}×${COMFORT_TARGET}px is easier to tap`,
        advisory: true,
      });
  });
  const scene = doc.nodes.get(target);
  if (scene?.kind === "scene") out.push(...motion(doc, scene));
  return out;
}
const fmt = (n: number) => String(Math.round(n * 10) / 10);

/** Whether a layer is inside something disabled: by name, or an instance shown in its disabled state. */
function inactive(input: Doc, doc: Doc, id: Id, memo: Map<Id, boolean>): boolean {
  const known = memo.get(id);
  if (known !== undefined) return known;
  const n = doc.nodes.get(id);
  // shortcut: a nested instance's variant set by an outer override (o:path:variant) is not seen, read the expanded
  // variant if disabled controls inside components get reported
  const out =
    !!n &&
    (/\b(disabled|inactive)\b/i.test(n.name) ||
      (input.nodes.get(sourceOf(id))?.props.variant as Record<string, unknown> | undefined)?.state ===
        "disabled" ||
      (n.parent !== null && inactive(input, doc, n.parent, memo)));
  memo.set(id, out);
  return out;
}

/**
 * Whether a node acts as a control: it has a prototype link; it is (an instance of) a component whose state axis
 * holds a state only a control has; or the code export makes it a <button> and it holds a label or an icon. A name
 * alone is not a control (M19): "Content Button" was an empty section, and a chart bar's states (met, today) are
 * its own. shortcut: a checkbox whose states are words of its own (todo, done) is not a target, give components a
 * role if such controls go unchecked
 */
function interactive(input: Doc, doc: Doc, n: Node): boolean {
  if (n.kind !== "frame" && n.kind !== "instance" && n.kind !== "rect" && n.kind !== "ellipse") return false;
  if (n.props.link) return true;
  const src = input.nodes.get(sourceOf(n.id)) ?? n;
  const comp = src.kind === "instance" ? (input.nodes.get(src.props.component as Id) ?? src) : src;
  const states = (comp.props.axes as Record<string, unknown> | undefined)?.state;
  if (Array.isArray(states) && states.some((s) => CONTROL_STATES.has(String(s)))) return true;
  // as codegen picks <button> (its ELEMENTS): by the node's name, and an instance's by its component's too
  const named = src.kind === "instance" ? `${n.name} ${comp.name}` : n.name;
  return BUTTON.test(named) && childrenOf(doc, n.id).length > 0;
}

/**
 * Flashing (2.3.1): a layer whose opacity or visibility jumps (by half or more) more than six times in any
 * second, three flashes. A scene that moves, ships as code (the root's code manifest) and names no calmer scene
 * for reduced motion is advisory (2.3.3): only code can follow a reader's setting, a video plays as it was made.
 */
function motion(doc: Doc, scene: Node): A11yIssue[] {
  const out: A11yIssue[] = [];
  const blocks = childrenOf(doc, scene.id).filter((b) => b.kind === "block");
  const jumps = new Map<string, number[]>();
  const last = new Map<string, number>();
  for (const b of blocks.toSorted((x, y) => Number(x.props.t0 ?? 0) - Number(y.props.t0 ?? 0))) {
    const {
      target,
      prop,
      from,
      to,
      t0 = 0,
      t1 = 0.5,
    } = b.props as Record<string, unknown> & { t0?: number; t1?: number };
    if (prop !== "opacity" && prop !== "visible") continue;
    const key = `${target}`;
    const num = (v: unknown) => (v === true ? 1 : v === false ? 0 : typeof v === "number" ? v : undefined);
    const start = num(from) ?? last.get(key) ?? 1;
    const end = num(to);
    if (end === undefined) continue;
    last.set(key, end);
    if (Math.abs(end - start) >= 0.5) jumps.set(key, [...(jumps.get(key) ?? []), (t0 + t1) / 2]);
  }
  for (const [target, times] of jumps)
    for (let i = 0; i + 6 < times.length; i++)
      if ((times[i + 6] as number) - (times[i] as number) <= 1) {
        out.push({
          code: "flashing",
          id: target as Id,
          message: "it flashes more than 3 times a second (WCAG 2.3.1)",
        });
        break;
      }
  const code = doc.nodes.get(doc.root)?.props.code;
  const asCode = Array.isArray(code) && code.some((e) => (e as { frame?: unknown }).frame === scene.id);
  if (blocks.length && asCode && typeof scene.props.reducedMotion !== "string")
    out.push({
      code: "reduced-motion",
      id: scene.id,
      message: "it moves; name a calmer scene as reducedMotion for people who ask for less motion",
      advisory: true,
    });
  return out;
}
