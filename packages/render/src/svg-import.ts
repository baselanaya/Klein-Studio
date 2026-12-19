// SVG in: a bounded XML tokenizer (no DOCTYPE, no entities but the five predefined and numeric ones, nothing
// fetched or opened) and a translator from the documented subset to Klein layers. The tokenizer needs no CanvasKit,
// so the host can check a file before it keeps it.
import type { Paint } from "@klein/core";
import type { CanvasKit, Path } from "canvaskit-wasm";

/** At most this many bytes of SVG: the asset store's cap. */
export const MAX_SVG_BYTES = 4 * 2 ** 20;
export const MAX_SVG_ELEMENTS = 10_000;
export const MAX_SVG_DEPTH = 64;
/** One attribute value, and all path data and point lists together. */
export const MAX_SVG_ATTR = 2 ** 20;
export const MAX_SVG_PATH_DATA = 2 * 2 ** 20;

export type XmlEl = { name: string; attrs: Map<string, string>; children: (XmlEl | string)[] };

/** Why a file is not read: a plain message, never a stack of parser state. */
export class SvgRefused extends Error {}
const refuse = (why: string): never => {
  throw new SvgRefused(why);
};

const NAME_START = /[A-Za-z_:]/;
const isNameChar = (c: string) => /[A-Za-z0-9_:.-]/.test(c);
const isSpace = (c: string | undefined) => c === " " || c === "\t" || c === "\n" || c === "\r";
const PREDEFINED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** Text with its character and entity references replaced; any other entity is refused. */
function decode(s: string): string {
  if (!s.includes("&")) return s;
  let out = "";
  let i = 0;
  while (i < s.length) {
    const amp = s.indexOf("&", i);
    if (amp < 0) break;
    out += s.slice(i, amp);
    const semi = s.indexOf(";", amp);
    if (semi < 0 || semi - amp > 12) refuse("a bare & in text or an attribute");
    const ref = s.slice(amp + 1, semi);
    let ch: string | undefined;
    if (ref.startsWith("#x") || ref.startsWith("#X")) ch = codePoint(Number.parseInt(ref.slice(2), 16), ref);
    else if (ref.startsWith("#")) ch = codePoint(Number.parseInt(ref.slice(1), 10), ref);
    else ch = Object.hasOwn(PREDEFINED, ref) ? PREDEFINED[ref] : undefined;
    if (ch === undefined)
      refuse(`the entity &${ref.slice(0, 12)}; is not one of XML's five; entities are not read`);
    out += ch;
    i = semi + 1;
  }
  return out + s.slice(i);
}
const codePoint = (n: number, ref: string) => {
  if (!Number.isInteger(n) || n < 1 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff))
    refuse(`&${ref}; is not a character`);
  return String.fromCodePoint(n);
};

/**
 * The element tree of an SVG document. Throws SvgRefused for anything past the caps, a DOCTYPE or an entity
 * declaration, a reference to an entity other than the predefined five, or malformed markup. Each character is
 * looked at a bounded number of times: no regular expression runs over more than one character of the input.
 */
export function parseXml(text: string): XmlEl {
  if (text.length > MAX_SVG_BYTES) refuse(`larger than ${MAX_SVG_BYTES / 2 ** 20} MiB`);
  const n = text.length;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const stack: XmlEl[] = [];
  let root: XmlEl | undefined;
  let elements = 0;
  let pathData = 0;
  const skipTo = (end: string, what: string) => {
    const at = text.indexOf(end, i);
    if (at < 0) refuse(`an unclosed ${what}`);
    i = at + end.length;
  };
  const readName = () => {
    const start = i;
    if (!NAME_START.test(text[i] ?? "")) refuse("malformed markup: expected a name");
    while (i < n && isNameChar(text[i] as string)) i++;
    return text.slice(start, i);
  };
  const skipSpace = () => {
    while (isSpace(text[i])) i++;
  };

  while (i < n) {
    const lt = text.indexOf("<", i);
    const end = lt < 0 ? n : lt;
    if (end > i) {
      const raw = text.slice(i, end);
      const top = stack.at(-1);
      if (top) top.children.push(decode(raw));
      else if (raw.trim()) refuse("text outside the <svg> element");
      i = end;
      continue;
    }
    // at a "<"
    if (text.startsWith("<!--", i)) skipTo("-->", "comment");
    else if (text.startsWith("<![CDATA[", i)) {
      const start = i + 9;
      skipTo("]]>", "CDATA section");
      const top = stack.at(-1);
      if (!top) refuse("text outside the <svg> element");
      else top.children.push(text.slice(start, i - 3));
    } else if (text.startsWith("<!", i))
      refuse("declares a DOCTYPE or entities; SVG with declarations is not read");
    else if (text.startsWith("<?", i)) skipTo("?>", "processing instruction");
    else if (text.startsWith("</", i)) {
      i += 2;
      const name = readName();
      skipSpace();
      if (text[i] !== ">") refuse(`malformed markup at </${name}`);
      i++;
      const open = stack.pop();
      if (!open || open.name !== name) refuse(`</${name}> closes nothing open`);
      if (!stack.length) break;
    } else {
      i++;
      const name = readName();
      if (root && !stack.length) refuse("more than one root element");
      if (++elements > MAX_SVG_ELEMENTS) refuse(`more than ${MAX_SVG_ELEMENTS} elements`);
      if (stack.length >= MAX_SVG_DEPTH) refuse(`nested more than ${MAX_SVG_DEPTH} deep`);
      const el: XmlEl = { name, attrs: new Map(), children: [] };
      for (;;) {
        const before = i;
        skipSpace();
        const c = text[i];
        if (c === undefined) refuse(`an unclosed <${name}>`);
        if (c === ">" || c === "/") break;
        if (i === before) refuse(`malformed markup in <${name}>`);
        const key = readName();
        skipSpace();
        if (text[i] !== "=") refuse(`malformed attribute ${key} in <${name}>`);
        i++;
        skipSpace();
        const q = text[i];
        if (q !== '"' && q !== "'") refuse(`attribute ${key} in <${name}> is not quoted`);
        const close = text.indexOf(q as string, i + 1);
        if (close < 0) refuse(`attribute ${key} in <${name}> is not closed`);
        const raw = text.slice(i + 1, close);
        if (raw.length > MAX_SVG_ATTR) refuse(`attribute ${key} is longer than ${MAX_SVG_ATTR} characters`);
        if (raw.includes("<")) refuse(`attribute ${key} in <${name}> holds a <`);
        if (key === "d" || key === "points") {
          pathData += raw.length;
          if (pathData > MAX_SVG_PATH_DATA) refuse(`more than ${MAX_SVG_PATH_DATA} characters of path data`);
        }
        if (el.attrs.has(key)) refuse(`attribute ${key} repeats in <${name}>`);
        el.attrs.set(key, decode(raw));
        i = close + 1;
      }
      const top = stack.at(-1);
      if (top) top.children.push(el);
      else root = el;
      if (text[i] === "/") {
        if (text[i + 1] !== ">") refuse(`malformed markup in <${name}>`);
        i += 2;
        if (!stack.length) break;
      } else {
        i++;
        stack.push(el);
      }
    }
  }
  if (stack.length) refuse(`an unclosed <${stack.at(-1)?.name}>`);
  if (!root) refuse("no <svg> element");
  // after the root: only comments, processing instructions and space
  for (; i < n; ) {
    skipSpace();
    if (i >= n) break;
    if (text.startsWith("<!--", i)) skipTo("-->", "comment");
    else if (text.startsWith("<?", i)) skipTo("?>", "processing instruction");
    else if (text.startsWith("<!", i))
      refuse("declares a DOCTYPE or entities; SVG with declarations is not read");
    else refuse("content after the root element");
  }
  if ((root as XmlEl).name !== "svg") refuse(`the root element is <${(root as XmlEl).name}>, not <svg>`);
  return root as XmlEl;
}

// ---------------------------------------------------------------------------------------------------------------
// What is read and what is dropped. Shared by the check (no CanvasKit) and the translator.

/** Drawn, or holding what is drawn. */
const SHAPES = new Set(["rect", "circle", "ellipse", "line", "polyline", "polygon", "path"]);
const CONTAINERS = new Set(["svg", "g", "a", "switch"]);
/** Read where they are referred to, never drawn where they stand. */
const DEFINITIONS = new Set([
  "defs",
  "symbol",
  "clipPath",
  "linearGradient",
  "radialGradient",
  "stop",
  "title",
  "desc",
  "metadata",
]);
const TEXT = new Set(["text", "tspan"]);
const ANIMATION = new Set([
  "animate",
  "animateTransform",
  "animateMotion",
  "animateColor",
  "set",
  "discard",
  "mpath",
]);
const DROPPED: Record<string, string> = {
  script: "scripts are dropped",
  style: "CSS style sheets (<style>) are dropped; style attributes are read",
  foreignObject: "foreignObject is dropped",
  image: "images are dropped",
  filter: "filters are dropped",
  mask: "masks (<mask>) are dropped; clip-path is kept",
  pattern: "patterns are dropped",
  marker: "markers are dropped",
  textPath: "text on a path is dropped",
};

/** What an element and its attributes would lose, each said once by `warn`. */
function audit(el: XmlEl, warn: (m: string) => void) {
  const { name } = el;
  if (ANIMATION.has(name)) warn("animation is dropped");
  else if (Object.hasOwn(DROPPED, name)) warn(DROPPED[name] as string);
  else if (name.startsWith("fe")) warn("filters are dropped");
  else if (
    !SHAPES.has(name) &&
    !CONTAINERS.has(name) &&
    !DEFINITIONS.has(name) &&
    !TEXT.has(name) &&
    name !== "use"
  )
    warn(`unknown elements are dropped (<${name.slice(0, 40)}>)`);
  for (const [key, value] of el.attrs) {
    if (key.startsWith("on")) warn("event handlers (onload, onclick …) are dropped");
    else if (key === "href" || key === "xlink:href") {
      if (!value.trim().startsWith("#"))
        warn("links and external references are dropped; nothing is fetched");
    } else if (key === "filter") warn("filters are dropped");
    else if (key === "mask") warn("masks (<mask>) are dropped; clip-path is kept");
    else if (key.startsWith("marker")) warn("markers are dropped");
  }
}

/** The warnings an import of this tree would give, without drawing it. */
export function auditSvg(root: XmlEl): string[] {
  const warnings: string[] = [];
  const warn = (m: string) => {
    if (!warnings.includes(m)) warnings.push(m);
  };
  const walk = (el: XmlEl) => {
    audit(el, warn);
    if (Object.hasOwn(DROPPED, el.name) || ANIMATION.has(el.name)) return;
    for (const c of el.children) if (typeof c !== "string") walk(c);
  };
  walk(root);
  return warnings;
}

// ---------------------------------------------------------------------------------------------------------------
// Numbers, lengths, colours and transforms, read by hand.

const isDigit = (c: string | undefined) => c !== undefined && c >= "0" && c <= "9";

/** The numbers in a list such as "1, 2 -3.5e2", up to the first thing that is not one, and at most `max`. */
export function numbers(s: string, max = Number.POSITIVE_INFINITY): number[] {
  const out: number[] = [];
  const n = s.length;
  let i = 0;
  while (i < n && out.length < max) {
    const c = s[i];
    if (c === " " || c === "," || c === "\t" || c === "\n" || c === "\r") {
      i++;
      continue;
    }
    const start = i;
    if (c === "+" || c === "-") i++;
    let digits = false;
    while (isDigit(s[i])) {
      i++;
      digits = true;
    }
    if (s[i] === ".") {
      i++;
      while (isDigit(s[i])) {
        i++;
        digits = true;
      }
    }
    if (!digits) return out;
    if (s[i] === "e" || s[i] === "E") {
      let j = i + 1;
      if (s[j] === "+" || s[j] === "-") j++;
      if (isDigit(s[j])) {
        i = j;
        while (isDigit(s[i])) i++;
      }
    }
    const v = Number(s.slice(start, i));
    if (!Number.isFinite(v)) return out;
    out.push(v);
  }
  return out;
}

const UNITS: Record<string, number> = {
  px: 1,
  pt: 4 / 3,
  pc: 16,
  mm: 96 / 25.4,
  cm: 96 / 2.54,
  in: 96,
  em: 16,
};
/** A length in pixels; a percentage is of `ref`. */
function length(v: string | undefined, ref: number, fallback: number): number {
  if (v === undefined) return fallback;
  // a length is a number and a unit: anything longer is not one, and is not read past its start
  const t = v.slice(0, 64).trim();
  const [n] = numbers(t, 1);
  if (n === undefined) return fallback;
  if (t.endsWith("%")) return (n / 100) * ref;
  const unit = t.slice(-2);
  return Object.hasOwn(UNITS, unit) ? n * (UNITS[unit] as number) : n;
}

/** a b c d e f, as SVG's matrix(): x' = a x + c y + e, y' = b x + d y + f. */
export type Mat = [number, number, number, number, number, number];
const IDENTITY: Mat = [1, 0, 0, 1, 0, 0];
const mul = (m: Mat, n: Mat): Mat => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];
const apply = (m: Mat, x: number, y: number): [number, number] => [
  m[0] * x + m[2] * y + m[4],
  m[1] * x + m[3] * y + m[5],
];
const translate = (x: number, y: number): Mat => [1, 0, 0, 1, x, y];
/** How much a matrix scales lengths, on average. */
const scaleOf = (m: Mat) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
/** Moves and scales the same both ways, with no turn or skew: a rect stays a rect. */
const plain = (m: Mat) =>
  Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9 && m[0] > 0 && Math.abs(m[0] - m[3]) < 1e-9 * m[0];

export function parseTransform(s: string | undefined): Mat {
  let m = IDENTITY;
  if (!s) return m;
  let i = 0;
  while (i < s.length) {
    while (i < s.length && " ,\t\n\r".includes(s[i] as string)) i++;
    const start = i;
    while (i < s.length && /[A-Za-z]/.test(s[i] as string)) i++;
    const name = s.slice(start, i);
    while (i < s.length && " \t\n\r".includes(s[i] as string)) i++;
    if (!name || s[i] !== "(") break;
    const close = s.indexOf(")", i);
    if (close < 0) break;
    const a = numbers(s.slice(i + 1, close));
    i = close + 1;
    const [p = 0, q, r, t, u, v] = a;
    let step: Mat | undefined;
    const rad = (p * Math.PI) / 180;
    if (name === "matrix" && a.length === 6) step = [p, q, r, t, u, v] as Mat;
    else if (name === "translate") step = translate(p, q ?? 0);
    else if (name === "scale") step = [p, 0, 0, q ?? p, 0, 0];
    else if (name === "rotate") {
      const turn: Mat = [Math.cos(rad), Math.sin(rad), -Math.sin(rad), Math.cos(rad), 0, 0];
      step = q !== undefined && r !== undefined ? mul(mul(translate(q, r), turn), translate(-q, -r)) : turn;
    } else if (name === "skewX") step = [1, 0, Math.tan(rad), 1, 0, 0];
    else if (name === "skewY") step = [1, Math.tan(rad), 0, 1, 0, 0];
    if (!step) break; // an unreadable transform list keeps what was read before it, as browsers do not; rare
    m = mul(m, step);
  }
  return m;
}

const NAMED: Record<string, string> = {
  black: "000000",
  white: "ffffff",
  red: "ff0000",
  green: "008000",
  blue: "0000ff",
  yellow: "ffff00",
  orange: "ffa500",
  purple: "800080",
  gray: "808080",
  grey: "808080",
  silver: "c0c0c0",
  maroon: "800000",
  olive: "808000",
  lime: "00ff00",
  aqua: "00ffff",
  cyan: "00ffff",
  teal: "008080",
  navy: "000080",
  fuchsia: "ff00ff",
  magenta: "ff00ff",
  pink: "ffc0cb",
  brown: "a52a2a",
  gold: "ffd700",
  coral: "ff7f50",
  tomato: "ff6347",
  crimson: "dc143c",
  indigo: "4b0082",
  violet: "ee82ee",
  salmon: "fa8072",
  skyblue: "87ceeb",
  steelblue: "4682b4",
  tan: "d2b48c",
  beige: "f5f5dc",
  ivory: "fffff0",
  khaki: "f0e68c",
  lavender: "e6e6fa",
  darkgray: "a9a9a9",
  darkgrey: "a9a9a9",
  lightgray: "d3d3d3",
  lightgrey: "d3d3d3",
  dimgray: "696969",
  whitesmoke: "f5f5f5",
};

/** [r, g, b, a] (0..255, a 0..1), null for none, undefined for what is not a colour this reads. */
function parseColor(v: string, current: string): [number, number, number, number] | null | undefined {
  if (v.length > MAX_PAINT) return;
  const t = v.trim().toLowerCase();
  if (t === "none" || t === "transparent") return null;
  if (t === "currentcolor")
    return current.trim().toLowerCase() === "currentcolor" ? [0, 0, 0, 1] : parseColor(current, "black");
  if (t.startsWith("#")) {
    const h = t.slice(1);
    if (!/^[0-9a-f]+$/.test(h) || ![3, 4, 6, 8].includes(h.length)) return;
    const full = h.length <= 4 ? [...h].map((c) => c + c).join("") : h;
    const n = (k: number) => Number.parseInt(full.slice(k * 2, k * 2 + 2), 16);
    return [n(0), n(1), n(2), full.length === 8 ? n(3) / 255 : 1];
  }
  if (t.startsWith("rgb")) {
    const open = t.indexOf("(");
    const close = t.indexOf(")");
    if (open < 0 || close < open) return;
    const parts = t
      .slice(open + 1, close)
      .split(/[\s,/]+/)
      .filter(Boolean);
    if (parts.length < 3) return;
    const ch = (p: string, max: number) => {
      const [x = 0] = numbers(p);
      return Math.max(0, Math.min(max, p.endsWith("%") ? (x / 100) * max : x));
    };
    return [
      ch(parts[0] as string, 255),
      ch(parts[1] as string, 255),
      ch(parts[2] as string, 255),
      parts[3] ? ch(parts[3], 1) : 1,
    ];
  }
  const hex = Object.hasOwn(NAMED, t) ? NAMED[t] : undefined;
  return hex ? parseColor(`#${hex}`, current) : undefined;
}

const hex2 = (n: number) =>
  Math.round(Math.max(0, Math.min(255, n)))
    .toString(16)
    .padStart(2, "0");
const colorHex = ([r, g, b, a]: [number, number, number, number], alpha: number) => {
  const al = Math.max(0, Math.min(1, a * alpha));
  return `#${hex2(r)}${hex2(g)}${hex2(b)}${al < 1 ? hex2(al * 255) : ""}`.toUpperCase();
};

// ---------------------------------------------------------------------------------------------------------------
// Size and viewport.

type Box = { x: number; y: number; w: number; h: number };

/** The size an SVG is drawn at: width and height, else the viewBox's, else a browser's 300 x 150. */
export function svgSize(root: XmlEl): { width: number; height: number } {
  const vb = viewBox(root);
  const ratio = vb ? vb.h / vb.w : 0.5;
  const w = length(root.attrs.get("width"), vb?.w ?? 300, Number.NaN);
  const h = length(root.attrs.get("height"), vb?.h ?? 150, Number.NaN);
  const width = w > 0 ? w : h > 0 && vb ? h / ratio : (vb?.w ?? 300);
  const height = h > 0 ? h : w > 0 && vb ? w * ratio : (vb?.h ?? 150);
  const clampSide = (v: number) => Math.min(16384, Math.max(1, v));
  return { width: clampSide(width), height: clampSide(height) };
}

function viewBox(el: XmlEl): Box | undefined {
  const [x, y, w, h] = numbers(el.attrs.get("viewBox") ?? "");
  if (x === undefined || y === undefined || !(w !== undefined && w > 0) || !(h !== undefined && h > 0))
    return;
  return { x, y, w, h };
}

/** From the viewBox to a viewport of w x h at 0, 0 (preserveAspectRatio). */
function viewportMatrix(el: XmlEl, w: number, h: number): Mat {
  const vb = viewBox(el);
  if (!vb) return IDENTITY;
  const par = (el.attrs.get("preserveAspectRatio") ?? "xMidYMid meet").slice(0, 64).trim().split(/\s+/);
  const align = par[0] ?? "xMidYMid";
  let sx = w / vb.w;
  let sy = h / vb.h;
  if (align !== "none") {
    sx = sy = par[1] === "slice" ? Math.max(sx, sy) : Math.min(sx, sy);
  }
  const at = (axis: "x" | "y", free: number) =>
    align.includes(`${axis}Mid`) ? free / 2 : align.includes(`${axis}Max`) ? free : 0;
  const tx = align === "none" ? 0 : at("x", w - vb.w * sx);
  const ty = align === "none" ? 0 : at("y", h - vb.h * sy);
  return [sx, 0, 0, sy, tx - vb.x * sx, ty - vb.y * sy];
}

// ---------------------------------------------------------------------------------------------------------------
// The translator.

/** A layer to create: a Klein kind, its name and props, and its children in order. */
export type SvgLayer = {
  kind: "frame" | "group" | "rect" | "ellipse" | "path" | "text";
  name: string;
  props: Record<string, unknown>;
  children?: SvgLayer[];
};

/** The auto layout of a frame from a design tool, by the layer id in the SVG (plugins/figma). */
export type LayoutHint = {
  /** Where the layer is and how big, in the SVG's own units. */
  x: number;
  y: number;
  width: number;
  height: number;
  layout?: "row" | "column";
  gap?: number;
  padding?: [number, number, number, number];
  mainAlign?: "start" | "center" | "end" | "space-between";
  crossAlign?: "start" | "center" | "end" | "baseline";
  wrap?: boolean;
  /** How it is sized inside an auto-layout frame (and a frame by its own content). */
  w?: "fixed" | "hug" | "fill";
  h?: "fixed" | "hug" | "fill";
  absolute?: boolean;
  radius?: number;
  clip?: boolean;
};

export type TextMeasure = (t: {
  content: string;
  font: string;
  size: number;
  weight: number;
  italic: boolean;
  letterSpacing: number;
}) => {
  w: number;
  baseline: number;
};

/**
 * What one import may spend in all, across every element, <use> expansion, clip and gradient: elements visited,
 * layers made, characters of path data and text turned into layers, gradient stops written. Past any of them the
 * rest of the file is dropped with a warning. A <use> spends again each time it is drawn.
 */
export const SVG_BUDGET = { visits: 20_000, layers: 10_000, chars: 2 * 2 ** 20, stops: 20_000 } as const;
export type SvgSpent = { -readonly [K in keyof typeof SVG_BUDGET]: number };
export const MAX_SVG_LAYERS = SVG_BUDGET.layers;
/** The longest path data Klein keeps on one path, read or written; a clip's outlines together count as one. */
const MAX_D = 100_000;
const MAX_STOPS = 64;
/** A fill, stroke or colour value: url(#id) and a fallback colour fit in far less. */
const MAX_PAINT = 200;
const MAX_CLIP_CHILDREN = 256;
/** A <use> inside what another <use> draws, this many deep at most: the stack stays shallow. */
const MAX_USE_DEPTH = 16;
const MAX_TEXT = 10_000;

const INHERITED = [
  "fill",
  "fill-opacity",
  "fill-rule",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-dasharray",
  "color",
  "font-size",
  "font-family",
  "font-weight",
  "font-style",
  "text-anchor",
  "letter-spacing",
  "visibility",
  "clip-rule",
] as const;
type Style = Record<string, string>;
const ROOT_STYLE: Style = {
  fill: "black",
  stroke: "none",
  "stroke-width": "1",
  color: "black",
  "font-size": "16",
};

/** An element's own presentation values: attributes, then its style attribute's declarations over them. */
function ownStyle(el: XmlEl): Map<string, string> {
  const own = new Map(el.attrs);
  const decls = el.attrs.get("style");
  if (decls)
    for (const decl of decls.split(";")) {
      const colon = decl.indexOf(":");
      if (colon < 0) continue;
      const key = decl.slice(0, colon).trim();
      const value = decl
        .slice(colon + 1)
        .replace("!important", "")
        .trim();
      if (key && value) own.set(key, value);
    }
  return own;
}

type Ctx = { m: Mat; style: Style; uses: readonly string[]; flex: boolean };

const round = (v: number) => Math.round(v * 1000) / 1000;
const fmt = (v: number) => String(round(v) === 0 ? 0 : round(v));

/**
 * The SVG as one frame of Klein layers in its own coordinates (x, y from its top left). `warn` hears what was
 * dropped or changed, each thing once. Nothing the file names is fetched or opened: a reference is followed only
 * to an element of the same file, by id.
 */
export function importSvg(
  ck: CanvasKit,
  root: XmlEl,
  opts: {
    name?: string;
    hints?: ReadonlyMap<string, LayoutHint>;
    measure?: TextMeasure;
    warn: (m: string) => void;
    /** Filled with what the import spent of SVG_BUDGET. */
    spent?: SvgSpent;
  },
): SvgLayer {
  const { warn } = opts;
  const hints = opts.hints ?? new Map<string, LayoutHint>();
  for (const w of auditSvg(root)) warn(w);
  const ids = new Map<string, XmlEl>();
  const index = (el: XmlEl) => {
    const id = el.attrs.get("id");
    if (id !== undefined && !ids.has(id)) ids.set(id, el);
    for (const c of el.children) if (typeof c !== "string") index(c);
  };
  index(root);
  const size = svgSize(root);
  const spent = Object.assign(opts.spent ?? ({} as SvgSpent), { visits: 0, layers: 0, chars: 0, stops: 0 });
  let full = false;
  /** Spends `n` of one budget; false, once and for the rest of the import, when that is past the budget. */
  const afford = (k: keyof SvgSpent, n: number) => {
    if (full) return false;
    spent[k] += n;
    if (spent[k] <= SVG_BUDGET[k]) return true;
    full = true;
    warn(`this SVG is more than one import may do (${k}); the rest is dropped`);
    return false;
  };
  // per element, read once however often a <use> draws it; freed when the import ends
  const cached: { delete(): void }[] = [];
  const styles = new Map<XmlEl, Map<string, string>>();
  const ownOf = (el: XmlEl) => {
    let own = styles.get(el);
    if (!own) {
      own = ownStyle(el);
      styles.set(el, own);
    }
    return own;
  };
  const transforms = new Map<XmlEl, Mat>();
  const transformOf = (el: XmlEl) => {
    let m = transforms.get(el);
    if (!m) {
      m = parseTransform(el.attrs.get("transform"));
      transforms.set(el, m);
    }
    return m;
  };
  /** CanvasKit objects made for one shape, freed when it is done. */
  let scratch: { delete(): void }[] = [];
  const keep = <T extends { delete(): void }>(o: T): T => {
    scratch.push(o);
    return o;
  };
  const freeScratch = () => {
    for (const o of scratch.reverse()) o.delete();
    scratch = [];
  };

  const styleOf = (el: XmlEl, parent: Style): { style: Style; own: Map<string, string> } => {
    const own = ownOf(el);
    const style: Style = { ...parent };
    for (const k of INHERITED) {
      const v = own.get(k);
      if (v !== undefined && v !== "inherit") style[k] = v;
    }
    // em and % font sizes are of the parent's
    const fs = own.get("font-size")?.slice(0, 64);
    if (fs) {
      const parentSize = length(parent["font-size"], 16, 16);
      style["font-size"] = String(
        fs.trim().endsWith("em") ? (numbers(fs)[0] ?? 1) * parentSize : length(fs, parentSize, parentSize),
      );
    }
    return { style, own };
  };
  const opacityOf = (v: string | undefined) => {
    const [n] = numbers(v?.slice(0, 64) ?? "", 1);
    if (n === undefined) return 1;
    return Math.max(0, Math.min(1, v?.trim().endsWith("%") ? n / 100 : n));
  };
  const refOf = (v: string | undefined): string | undefined => {
    if (!v) return;
    const t = v.slice(0, MAX_PAINT).trim();
    if (!t.startsWith("url(")) return;
    const close = t.indexOf(")");
    const inner = t
      .slice(4, close < 0 ? undefined : close)
      .trim()
      .replace(/^['"]|['"]$/g, "");
    return inner.startsWith("#") ? inner.slice(1) : undefined;
  };
  const hrefOf = (el: XmlEl) => {
    const h = (el.attrs.get("href") ?? el.attrs.get("xlink:href"))?.slice(0, 256).trim();
    return h?.startsWith("#") ? h.slice(1) : undefined;
  };

  /** A gradient element's attribute, its own or from the gradients its href names. */
  const gradientChain = (el: XmlEl): XmlEl[] => {
    const chain = [el];
    for (let at = el; chain.length < 8; ) {
      const next = ids.get(hrefOf(at) ?? "");
      if (!next || chain.includes(next) || (next.name !== "linearGradient" && next.name !== "radialGradient"))
        break;
      chain.push(next);
      at = next;
    }
    return chain;
  };

  /** A paint for a fill or stroke over a shape whose user-space bounds are `user` and whose layer box is `box`. */
  const paintOf = (
    value: string | undefined,
    alpha: number,
    style: Style,
    user: Box,
    m: Mat,
    box: Box,
  ): Paint | null | undefined => {
    if (value === undefined) return;
    if (value.length > MAX_PAINT) {
      warn(`a fill or stroke longer than ${MAX_PAINT} characters is dropped`);
      return;
    }
    // SVG's grammar: one url(#id), then at most one fallback colour
    let colour = value.trim();
    if (colour.startsWith("url(")) {
      const el = ids.get(refOf(colour) ?? "");
      if (el && (el.name === "linearGradient" || el.name === "radialGradient"))
        return gradientOf(el, alpha, style, user, m, box);
      if (el?.name !== "pattern") warn("a fill or stroke that names nothing in the file is dropped");
      colour = colour.slice(colour.indexOf(")") + 1).trim();
      if (!colour || colour.startsWith("url(")) return;
    }
    const c = parseColor(colour, style.color ?? "black");
    if (c === undefined) {
      warn(`colours other than #hex, rgb() and common names are drawn black (${colour.slice(0, 30)})`);
      return { kind: "solid", color: colorHex([0, 0, 0, 1], alpha) };
    }
    return c && { kind: "solid", color: colorHex(c, alpha) };
  };

  /** What a gradient element says, through its href chain: read once per element. */
  const gradients = new Map<
    XmlEl,
    {
      attr: (k: string) => string | undefined;
      bbox: boolean;
      gt: Mat;
      stops: { at: number; color: string; opacity: number }[];
    }
  >();
  const gradientSpec = (el: XmlEl) => {
    const known = gradients.get(el);
    if (known) return known;
    const chain = gradientChain(el);
    const attr = (k: string) => chain.find((g) => g.attrs.has(k))?.attrs.get(k);
    const withStops = chain.find((g) => g.children.some((c) => typeof c !== "string" && c.name === "stop"));
    const stops: { at: number; color: string; opacity: number }[] = [];
    let last = 0;
    for (const s of withStops?.children ?? []) {
      if (typeof s === "string" || s.name !== "stop") continue;
      if (stops.length === MAX_STOPS) {
        warn(`gradients keep their first ${MAX_STOPS} stops`);
        break;
      }
      const own = ownOf(s);
      const off = (own.get("offset") ?? "0").slice(0, 64);
      const [n = 0] = numbers(off, 1);
      const at = Math.max(last, Math.min(1, Math.max(0, off.trim().endsWith("%") ? n / 100 : n)));
      last = at;
      stops.push({
        at: round(at),
        color: own.get("stop-color") ?? "black",
        opacity: opacityOf(own.get("stop-opacity")),
      });
    }
    const spec = {
      attr,
      bbox: attr("gradientUnits") !== "userSpaceOnUse",
      gt: parseTransform(attr("gradientTransform")),
      stops,
    };
    gradients.set(el, spec);
    return spec;
  };

  const gradientOf = (
    el: XmlEl,
    alpha: number,
    style: Style,
    user: Box,
    m: Mat,
    box: Box,
  ): Paint | undefined => {
    const spec = gradientSpec(el);
    if (!afford("stops", spec.stops.length)) return;
    const { attr, bbox, gt } = spec;
    const stops = spec.stops.map((s) => {
      const c = parseColor(s.color, style.color ?? "black") ?? [0, 0, 0, 0];
      return { at: s.at, color: colorHex(c, alpha * s.opacity) };
    });
    if (!stops.length) return;
    if (stops.length === 1) return { kind: "solid", color: (stops[0] as { color: string }).color };
    // gradient space, through the gradient's transform, the shape's bounds (for objectBoundingBox) and the shape's
    // transform, to the unit box of the layer
    const toUser: Mat = bbox ? mul([user.w, 0, 0, user.h, user.x, user.y], gt) : gt;
    const full = mul(m, toUser);
    const unit = (x: number, y: number): [number, number] => {
      const [ax, ay] = apply(full, x, y);
      return [round((ax - box.x) / (box.w || 1)), round((ay - box.y) / (box.h || 1))];
    };
    const len = (k: string, fallback: string, ref: number) => {
      const v = (attr(k) ?? fallback).slice(0, 64);
      return bbox
        ? v.trim().endsWith("%")
          ? (numbers(v, 1)[0] ?? 0) / 100
          : (numbers(v, 1)[0] ?? 0)
        : length(v, ref, 0);
    };
    if (el.name === "linearGradient") {
      return {
        kind: "linear",
        from: unit(len("x1", "0%", size.width), len("y1", "0%", size.height)),
        to: unit(len("x2", "100%", size.width), len("y2", "0%", size.height)),
        stops,
      };
    }
    const diag = Math.hypot(size.width, size.height) / Math.SQRT2;
    const cx = len("cx", "50%", size.width);
    const cy = len("cy", "50%", size.height);
    const r = len("r", "50%", diag);
    const c = unit(cx, cy);
    const edge = unit(cx + r, cy);
    // shortcut: the radius is measured across; a userSpaceOnUse circle on a box that is not square draws as an
    // ellipse, and fx/fy are not read. Read them when such files turn up.
    const radius = Math.hypot(edge[0] - c[0], ((edge[1] - c[1]) * (box.h || 1)) / (box.w || 1));
    return radius > 0
      ? { kind: "radial", center: c, radius: round(radius), stops }
      : { kind: "solid", color: (stops.at(-1) as { color: string }).color };
  };

  /** Path data from a CanvasKit path: conics (arcs) as cubics, numbers to a thousandth. */
  const dOf = (path: Path): string => {
    const cmds = path.toCmds();
    let out = "";
    let px = 0;
    let py = 0;
    for (let i = 0; i < cmds.length; ) {
      const verb = cmds[i++];
      const p = (k: number) => fmt(cmds[i + k] as number);
      if (verb === ck.MOVE_VERB) {
        out += `M${p(0)} ${p(1)}`;
        [px, py] = [cmds[i] as number, cmds[i + 1] as number];
        i += 2;
      } else if (verb === ck.LINE_VERB) {
        out += `L${p(0)} ${p(1)}`;
        [px, py] = [cmds[i] as number, cmds[i + 1] as number];
        i += 2;
      } else if (verb === ck.QUAD_VERB) {
        out += `Q${p(0)} ${p(1)} ${p(2)} ${p(3)}`;
        [px, py] = [cmds[i + 2] as number, cmds[i + 3] as number];
        i += 4;
      } else if (verb === ck.CONIC_VERB) {
        const [x1, y1, x2, y2, w] = [0, 1, 2, 3, 4].map((k) => cmds[i + k] as number) as [
          number,
          number,
          number,
          number,
          number,
        ];
        // a conic of weight w is close to the cubic whose handles go 4w / 3(1 + w) of the way to its control point
        const k = (4 * w) / (3 * (1 + w));
        out += `C${fmt(px + k * (x1 - px))} ${fmt(py + k * (y1 - py))} ${fmt(x2 + k * (x1 - x2))} ${fmt(y2 + k * (y1 - y2))} ${fmt(x2)} ${fmt(y2)}`;
        [px, py] = [x2, y2];
        i += 5;
      } else if (verb === ck.CUBIC_VERB) {
        out += `C${p(0)} ${p(1)} ${p(2)} ${p(3)} ${p(4)} ${p(5)}`;
        [px, py] = [cmds[i + 4] as number, cmds[i + 5] as number];
        i += 6;
      } else out += "Z";
    }
    return out;
  };

  type Outline = { path: Path; rect?: { x: number; y: number; w: number; h: number; r: number }; oval?: Box };
  const outlines = new Map<XmlEl, Outline | null>();
  /** How much reading a shape costs: its path data or points, or a little for the others. */
  const charsOf = (el: XmlEl) => (el.attrs.get("d") ?? el.attrs.get("points") ?? "").length + 16;
  /** A shape element's outline in its own user space, or null if it draws nothing. Read once per element. */
  const outline = (el: XmlEl): Outline | null => {
    if (outlines.has(el)) return outlines.get(el) as Outline | null;
    const outer = scratch;
    scratch = cached;
    try {
      const got = readOutline(el);
      outlines.set(el, got);
      return got;
    } finally {
      scratch = outer;
    }
  };
  const readOutline = (el: XmlEl): Outline | null => {
    const a = el.attrs;
    if (charsOf(el) > MAX_D) {
      warn(`a path longer than ${MAX_D} characters is dropped`);
      return null;
    }
    const n = (k: string, ref: number) => length(a.get(k), ref, 0);
    const { width: vw, height: vh } = size;
    const builder = keep(new ck.PathBuilder());
    if (el.name === "rect") {
      const [x, y, w, h] = [n("x", vw), n("y", vh), n("width", vw), n("height", vh)];
      if (!(w > 0 && h > 0)) return null;
      let rx = a.has("rx") ? n("rx", vw) : Number.NaN;
      let ry = a.has("ry") ? n("ry", vh) : Number.NaN;
      if (Number.isNaN(rx)) rx = Number.isNaN(ry) ? 0 : ry;
      if (Number.isNaN(ry)) ry = rx;
      rx = Math.min(Math.max(0, rx), w / 2);
      ry = Math.min(Math.max(0, ry), h / 2);
      builder.addRRect(ck.RRectXY(ck.XYWHRect(x, y, w, h), rx, ry));
      return {
        path: keep(builder.snapshot()),
        ...(Math.abs(rx - ry) < 1e-9 ? { rect: { x, y, w, h, r: rx } } : {}),
      };
    }
    if (el.name === "circle" || el.name === "ellipse") {
      const diag = Math.hypot(vw, vh) / Math.SQRT2;
      const rx = el.name === "circle" ? n("r", diag) : n("rx", vw);
      const ry = el.name === "circle" ? rx : n("ry", vh);
      if (!(rx > 0 && ry > 0)) return null;
      const oval = { x: n("cx", vw) - rx, y: n("cy", vh) - ry, w: 2 * rx, h: 2 * ry };
      builder.addOval(ck.XYWHRect(oval.x, oval.y, oval.w, oval.h));
      return { path: keep(builder.snapshot()), oval };
    }
    if (el.name === "line") {
      builder.moveTo(n("x1", vw), n("y1", vh)).lineTo(n("x2", vw), n("y2", vh));
      return { path: keep(builder.snapshot()) };
    }
    if (el.name === "polyline" || el.name === "polygon") {
      const pts = numbers(a.get("points") ?? "");
      if (pts.length < 4) return null;
      builder.moveTo(pts[0] as number, pts[1] as number);
      for (let k = 2; k + 1 < pts.length; k += 2) builder.lineTo(pts[k] as number, pts[k + 1] as number);
      if (el.name === "polygon") builder.close();
      return { path: keep(builder.snapshot()) };
    }
    const d = a.get("d") ?? "";
    if (!d.trim()) return null;
    const path = ck.Path.MakeFromSVGString(d);
    if (!path) {
      warn("path data that could not be read is dropped");
      return null;
    }
    return { path: keep(path) };
  };

  const boundsOf = (path: Path): Box => {
    const [l, t, r, b] = path.computeTightBounds() as unknown as [number, number, number, number];
    return { x: l, y: t, w: r - l, h: b - t };
  };

  /** The look of a shape: fills, strokes and their details, over the layer box `box`. */
  const lookOf = (style: Style, user: Box, m: Mat, box: Box, el: XmlEl) => {
    const props: Record<string, unknown> = {};
    const fill = paintOf(style.fill, opacityOf(style["fill-opacity"]), style, user, m, box);
    const stroke = paintOf(style.stroke, opacityOf(style["stroke-opacity"]), style, user, m, box);
    const width =
      length(style["stroke-width"], Math.hypot(size.width, size.height) / Math.SQRT2, 1) * scaleOf(m);
    props.fills = fill ? [fill] : [];
    props.strokes = stroke && width > 0 ? [stroke] : [];
    if (stroke && width > 0) {
      props.strokeWidth = round(width);
      const cap = style["stroke-linecap"];
      if (cap === "round" || cap === "square") props.strokeCap = cap;
      const join = style["stroke-linejoin"];
      if (join === "round" || join === "bevel") props.strokeJoin = join;
      const dash = numbers(style["stroke-dasharray"] ?? "").map((v) => round(Math.max(0, v) * scaleOf(m)));
      const even = dash.length % 2 ? [...dash, ...dash] : dash;
      if (even.some((v) => v > 0)) {
        if (even.length > 8) warn("dash patterns longer than 8 values are cut to 8");
        props.strokeDash = even.slice(0, 8);
      }
    }
    if (
      el.name !== "rect" &&
      el.name !== "circle" &&
      el.name !== "ellipse" &&
      style["fill-rule"] === "evenodd"
    )
      props.fillRule = "evenodd";
    return props;
  };

  const nameOf = (el: XmlEl, fallback: string) => (el.attrs.get("id") ?? fallback).slice(0, 200);

  const shape = (el: XmlEl, ctx: Ctx): SvgLayer | undefined => {
    if (!afford("chars", charsOf(el))) return;
    try {
      return shapeOf(el, ctx);
    } finally {
      freeScratch();
    }
  };
  const shapeOf = (el: XmlEl, ctx: Ctx): SvgLayer | undefined => {
    const got = outline(el);
    if (!got) return;
    const user = boundsOf(got.path);
    const { m } = ctx;
    const s = m[0];
    if (got.rect && plain(m)) {
      const [x, y] = apply(m, got.rect.x, got.rect.y);
      const box = { x, y, w: got.rect.w * s, h: got.rect.h * s };
      const look = lookOf(ctx.style, user, m, box, el);
      const radius = got.rect.r * s;
      return {
        kind: "rect",
        name: nameOf(el, "Rectangle"),
        props: { ...box, ...(radius ? { radius: round(radius) } : {}), ...look },
      };
    }
    if (got.oval && plain(m)) {
      const [x, y] = apply(m, got.oval.x, got.oval.y);
      const box = { x, y, w: got.oval.w * s, h: got.oval.h * s };
      return {
        kind: "ellipse",
        name: nameOf(el, "Ellipse"),
        props: { ...box, ...lookOf(ctx.style, user, m, box, el) },
      };
    }
    const b = keep(new ck.PathBuilder(got.path));
    b.transform([m[0], m[2], m[4], m[1], m[3], m[5], 0, 0, 1]);
    const placed = keep(b.snapshot());
    const box = boundsOf(placed);
    const moved = keep(new ck.PathBuilder(placed));
    moved.offset(-box.x, -box.y);
    const d = dOf(keep(moved.snapshot()));
    if (d.length > MAX_D) {
      warn(`a path longer than ${MAX_D} characters is dropped`);
      return;
    }
    return {
      kind: "path",
      name: nameOf(el, el.name === "path" ? "Path" : el.name[0]?.toUpperCase() + el.name.slice(1)),
      props: { ...box, d, ...lookOf(ctx.style, user, m, box, el) },
    };
  };

  const textLayers = (el: XmlEl, ctx: Ctx): SvgLayer[] => {
    const out: SvgLayer[] = [];
    const s = scaleOf(ctx.m);
    if (!plain(ctx.m)) warn("turned or skewed text is placed without its turn");
    const first = (k: string, node: XmlEl) => numbers(node.attrs.get(k)?.slice(0, 64) ?? "", 1)[0];
    let [cx, cy] = [first("x", el) ?? 0, first("y", el) ?? 0];
    // a run of text in one style at one place: text and the tspans in it that do not move it
    const emit = (content: string, style: Style, own: Map<string, string>) => {
      if (!content.trim() || style.visibility === "hidden" || !afford("chars", content.length)) return;
      if (content.length > MAX_TEXT) warn(`text longer than ${MAX_TEXT} characters is cut there`);
      // shaped once to place it: a bounded run, however long the file's
      const text = content.slice(0, MAX_TEXT).replace(/\s+/g, " ");
      const families = (style["font-family"] ?? "")
        .slice(0, 256)
        .split(",")
        .map((f) => f.trim().replace(/^['"]|['"]$/g, ""));
      const first = families[0] ?? "";
      const font = /^(?:monospace|ui-monospace)$/i.test(first)
        ? "Commit Mono"
        : !first || /^(?:sans-serif|serif|system-ui|ui-sans-serif|cursive|fantasy)$/i.test(first)
          ? "Hanken Grotesk"
          : first.slice(0, 64);
      const fw = (style["font-weight"] ?? "400").slice(0, 16);
      const weight =
        fw === "bold" || fw === "bolder"
          ? 700
          : fw === "lighter"
            ? 300
            : Math.max(100, Math.min(900, numbers(fw)[0] ?? 400));
      const size = length(style["font-size"], 16, 16) * s;
      if (!(size > 0)) return;
      const run = {
        content: text,
        font,
        size: round(size),
        weight,
        italic: style["font-style"] === "italic" || style["font-style"] === "oblique",
        letterSpacing: round(length(style["letter-spacing"], 16, 0) * s),
      };
      const measured = opts.measure?.(run) ?? { w: 0, baseline: size * 0.8 };
      const [ax, ay] = apply(ctx.m, cx, cy);
      const anchor = style["text-anchor"];
      const x = ax - (anchor === "middle" ? measured.w / 2 : anchor === "end" ? measured.w : 0);
      const fill = paintOf(
        style.fill,
        opacityOf(style["fill-opacity"]),
        style,
        { x: 0, y: 0, w: 1, h: 1 },
        IDENTITY,
        { x: 0, y: 0, w: 1, h: 1 },
      );
      if (fill && fill.kind !== "solid") warn("gradients on text are drawn in their first colour");
      const color =
        fill &&
        (fill.kind === "solid" ? fill.color : fill.kind === "image" ? undefined : fill.stops[0]?.color);
      const props: Record<string, unknown> = {
        x,
        y: ay - measured.baseline,
        ...run,
        fills: color ? [{ kind: "solid", color }] : [],
      };
      if (!run.italic) delete props.italic;
      if (!run.letterSpacing) delete props.letterSpacing;
      const op = opacityOf(own.get("opacity"));
      if (op < 1) props.opacity = op;
      out.push({ kind: "text", name: nameOf(el, text.trim().slice(0, 40)), props });
      cx += measured.w / (s || 1);
    };
    const walk = (node: XmlEl, parent: Style, depth: number) => {
      const { style, own } = styleOf(node, parent);
      if (own.get("display") === "none") return;
      let pending = "";
      for (const c of node.children) {
        if (typeof c === "string") {
          pending += c;
          continue;
        }
        if (!afford("visits", 1)) return;
        if (c.name !== "tspan" || depth > 8) {
          audit(c, warn);
          continue;
        }
        const moves = ["x", "y", "dx", "dy"].some((k) => c.attrs.has(k));
        const tspanStyle = styleOf(c, style);
        const sameLook = INHERITED.every((k) => tspanStyle.style[k] === style[k]);
        if (!moves && sameLook) {
          pending += c.children.filter((t) => typeof t === "string").join("");
          continue;
        }
        emit(pending, style, own);
        pending = "";
        const [x, y] = [first("x", c), first("y", c)];
        if (x !== undefined) cx = x;
        if (y !== undefined) cy = y;
        cx += first("dx", c) ?? 0;
        cy += first("dy", c) ?? 0;
        walk(c, style, depth + 1);
      }
      emit(pending, style, own);
    };
    walk(el, ctx.style, 0);
    return out;
  };

  /** Clip outlines already made, by clipPath and the matrix they were made under. */
  const clips = new Map<XmlEl, Map<string, { box: Box; d: string; evenOdd: boolean } | null>>();
  /** One outline of everything in a clipPath, in the user space of the element it clips. */
  const clipLayer = (clip: XmlEl, ctx: Ctx): SvgLayer | undefined => {
    let byMatrix = clips.get(clip);
    if (!byMatrix) {
      byMatrix = new Map();
      clips.set(clip, byMatrix);
    }
    const key = ctx.m.join(",");
    let made = byMatrix.get(key);
    if (made === undefined) {
      try {
        made = clipOutline(clip, ctx);
      } finally {
        freeScratch();
      }
      byMatrix.set(key, made);
    }
    // a fresh layer each time: settle() moves what it is given
    return made
      ? {
          kind: "path",
          name: nameOf(clip, "Clip"),
          props: { ...made.box, d: made.d, mask: true, ...(made.evenOdd ? { fillRule: "evenodd" } : {}) },
        }
      : undefined;
  };
  const clipOutline = (clip: XmlEl, ctx: Ctx) => {
    if (clip.attrs.get("clipPathUnits") === "objectBoundingBox")
      warn("clipPathUnits objectBoundingBox is read as userSpaceOnUse");
    const builder = keep(new ck.PathBuilder());
    let evenOdd = false;
    let chars = 0;
    let count = 0;
    const m = mul(ctx.m, transformOf(clip));
    for (const c of clip.children) {
      if (typeof c === "string") continue;
      if (++count > MAX_CLIP_CHILDREN) {
        warn(`a clipPath keeps its first ${MAX_CLIP_CHILDREN} shapes`);
        break;
      }
      const el = c.name === "use" ? ids.get(hrefOf(c) ?? "") : c;
      if (!el || !SHAPES.has(el.name)) continue;
      chars += charsOf(el);
      if (chars > MAX_D) {
        warn(`a clipPath with more than ${MAX_D} characters of outline keeps the shapes before it`);
        break;
      }
      // a clip shape costs two visits: it is outlined, transformed and joined to the rest
      if (!afford("visits", 2) || !afford("chars", charsOf(el))) return null;
      const got = outline(el);
      if (!got) continue;
      if ((ownOf(el).get("clip-rule") ?? ownOf(clip).get("clip-rule")) === "evenodd") evenOdd = true;
      const at =
        c === el
          ? IDENTITY
          : translate(length(c.attrs.get("x"), size.width, 0), length(c.attrs.get("y"), size.height, 0));
      const t = mul(mul(m, at), transformOf(el));
      const one = keep(new ck.PathBuilder(got.path));
      one.transform([t[0], t[2], t[4], t[1], t[3], t[5], 0, 0, 1]);
      builder.addPath(keep(one.snapshot()));
    }
    const path = keep(builder.snapshot());
    const box = boundsOf(path);
    const moved = keep(new ck.PathBuilder(path));
    moved.offset(-box.x, -box.y);
    const d = dOf(keep(moved.snapshot()));
    return d.length > MAX_D ? null : { box, d, evenOdd };
  };

  /** The layers of one element (none, one, or several for text), in absolute coordinates. */
  const visit = (el: XmlEl, parent: Ctx): SvgLayer[] => {
    if (!afford("visits", 1)) return [];
    const { name } = el;
    if (DEFINITIONS.has(name) || Object.hasOwn(DROPPED, name) || ANIMATION.has(name)) return [];
    if (!SHAPES.has(name) && !CONTAINERS.has(name) && name !== "text" && name !== "use") return [];
    const { style, own } = styleOf(el, parent.style);
    if (own.get("display") === "none" || (style.visibility === "hidden" && name !== "g")) return [];
    let m = mul(parent.m, transformOf(el));
    const ctx: Ctx = { ...parent, m, style, flex: false };
    let made: SvgLayer[] = [];
    if (SHAPES.has(name)) {
      const one = shape(el, ctx);
      if (one) made = [one];
    } else if (name === "text") made = textLayers(el, ctx);
    else if (name === "use") {
      const id = hrefOf(el);
      const target = ids.get(id ?? "");
      if (id === undefined) return [];
      if (!target) {
        warn("a <use> that names nothing in the file is dropped");
        return [];
      }
      if (parent.uses.includes(id)) {
        warn("a <use> that holds itself is dropped");
        return [];
      }
      if (parent.uses.length >= MAX_USE_DEPTH) {
        warn(`a <use> inside more than ${MAX_USE_DEPTH} others is dropped`);
        return [];
      }
      m = mul(
        m,
        translate(length(el.attrs.get("x"), size.width, 0), length(el.attrs.get("y"), size.height, 0)),
      );
      const inner: Ctx = { ...ctx, m, uses: [...parent.uses, id] };
      if (target.name === "symbol" || target.name === "svg") {
        const w = length(el.attrs.get("width") ?? target.attrs.get("width"), size.width, size.width);
        const h = length(el.attrs.get("height") ?? target.attrs.get("height"), size.height, size.height);
        const vm = mul(m, viewportMatrix(target, w, h));
        made = children(target, { ...inner, m: vm, style: styleOf(target, style).style });
        if (made.length)
          made = [{ kind: "group", name: nameOf(target, "Symbol"), props: {}, children: made }];
      } else made = visit(target, inner);
    } else {
      // svg, g, a, switch
      if (name === "svg") {
        const x = length(el.attrs.get("x"), size.width, 0);
        const y = length(el.attrs.get("y"), size.height, 0);
        const w = length(el.attrs.get("width"), size.width, size.width);
        const h = length(el.attrs.get("height"), size.height, size.height);
        // shortcut: a nested <svg> does not clip to its viewport; wrap it in a mask when files need it
        ctx.m = mul(mul(m, translate(x, y)), viewportMatrix(el, w, h));
      }
      const id = el.attrs.get("id");
      const hint = id === undefined ? undefined : hints.get(id);
      if (hint?.layout) made = [frameOf(el, ctx, hint)];
      else {
        const kids = children(el, ctx);
        if (kids.length) made = [{ kind: "group", name: nameOf(el, "Group"), props: {}, children: kids }];
      }
    }
    if (!made.length || !afford("layers", made.length)) return [];
    const opacity = opacityOf(own.get("opacity"));
    const clipId = refOf(own.get("clip-path"));
    const clip = clipId === undefined ? undefined : ids.get(clipId);
    if (clipId !== undefined && clip?.name !== "clipPath")
      warn("a clip-path that names nothing in the file is dropped");
    // the clip is in the user space of the element, its transform included. A hinted frame clips to its own box
    const mask = clip?.name === "clipPath" && made[0]?.kind !== "frame" ? clipLayer(clip, ctx) : undefined;
    if (mask || (opacity < 1 && made.length > 1)) {
      made = [
        {
          kind: "group",
          name: mask ? `${nameOf(el, "Clip")}` : nameOf(el, "Group"),
          props: {},
          children: mask ? [mask, ...made] : made,
        },
      ];
      if (!afford("layers", 1)) return [];
    }
    const top = made[0] as SvgLayer;
    if (opacity < 1) top.props.opacity = round(opacity * ((top.props.opacity as number | undefined) ?? 1));
    // inside an auto-layout frame: how the layer is sized there, from its own hint
    const hint = parent.flex ? hints.get(el.attrs.get("id") ?? "") : undefined;
    if (hint && made.length === 1 && top.kind !== "group") {
      if (hint.w === "fill") top.props.w = "fill";
      if (hint.h === "fill") top.props.h = "fill";
    }
    if (hint?.absolute && made.length === 1) top.props.absolute = true;
    return made;
  };

  const children = (el: XmlEl, ctx: Ctx): SvgLayer[] =>
    el.children.flatMap((c) => (typeof c === "string" ? [] : visit(c, ctx)));

  /** A group with a layout hint, as an auto-layout frame at the hint's box. */
  const frameOf = (el: XmlEl, ctx: Ctx, hint: LayoutHint): SvgLayer => {
    const [x, y] = apply(ctx.m, hint.x, hint.y);
    const s = scaleOf(ctx.m);
    const box = { x, y, w: hint.width * s, h: hint.height * s };
    const props: Record<string, unknown> = { ...box, layout: hint.layout };
    if (hint.gap) props.gap = round(hint.gap * s);
    if (hint.padding?.some((p) => p)) props.padding = hint.padding.map((p) => round(p * s));
    if (hint.mainAlign && hint.mainAlign !== "start") props.mainAlign = hint.mainAlign;
    if (hint.crossAlign && hint.crossAlign !== "start") props.crossAlign = hint.crossAlign;
    if (hint.wrap) props.wrap = true;
    if (hint.radius) props.radius = round(hint.radius * s);
    if (hint.w === "hug") props.w = "hug";
    if (hint.h === "hug") props.h = "hug";
    let kids = children(el, { ...ctx, flex: true });
    // the frame's own fill is drawn as a first rect over its whole box
    const first = kids[0];
    const near = (a: unknown, b: number) => typeof a === "number" && Math.abs(a - b) < 0.5;
    if (
      first?.kind === "rect" &&
      !(first.props.strokes as unknown[]).length &&
      near(first.props.x, box.x) &&
      near(first.props.y, box.y) &&
      near(first.props.w, box.w) &&
      near(first.props.h, box.h)
    ) {
      props.fills = first.props.fills;
      if (first.props.radius) props.radius = first.props.radius;
      kids = kids.slice(1);
    }
    // a clip to the frame's own box is the frame's clip
    const clipId = refOf(ownOf(el).get("clip-path"));
    if (hint.clip || clipId !== undefined) props.clip = true;
    return { kind: "frame", name: nameOf(el, "Frame"), props, children: kids };
  };

  const rootM = viewportMatrix(root, size.width, size.height);
  const rootStyle = styleOf(root, ROOT_STYLE).style;
  let kids: SvgLayer[];
  try {
    kids = children(root, { m: rootM, style: rootStyle, uses: [], flex: false });
  } finally {
    freeScratch();
    for (const o of cached.reverse()) o.delete();
  }
  const title = root.children.find((c): c is XmlEl => typeof c !== "string" && c.name === "title");
  const titleText = title?.children
    .filter((c) => typeof c === "string")
    .join("")
    .trim();
  const frame: SvgLayer = {
    kind: "frame",
    name: (opts.name ?? (titleText || "SVG")).slice(0, 200),
    props: { w: round(size.width), h: round(size.height) },
    children: kids,
  };
  settle(frame);
  return frame;
}

/**
 * From absolute coordinates to each layer's parent's: a group starts at the top left of what it holds, a frame at
 * its own box.
 */
function settle(root: SvgLayer) {
  const walk = (l: SvgLayer, ox: number, oy: number) => {
    const p = l.props;
    let kx = 0;
    let ky = 0;
    if (l.kind === "group") {
      const kids = l.children ?? [];
      kx = Math.min(...kids.map((k) => (k.props.x as number | undefined) ?? 0));
      ky = Math.min(...kids.map((k) => (k.props.y as number | undefined) ?? 0));
      p.x = kx;
      p.y = ky;
    } else {
      kx = (p.x as number | undefined) ?? 0;
      ky = (p.y as number | undefined) ?? 0;
    }
    if (l !== root) {
      p.x = round((p.x as number) - ox);
      p.y = round((p.y as number) - oy);
      if (!p.x) delete p.x;
      if (!p.y) delete p.y;
    }
    for (const k of ["w", "h"] as const) if (typeof p[k] === "number") p[k] = round(p[k] as number);
    for (const k of l.children ?? []) walk(k, kx, ky);
  };
  walk(root, 0, 0);
}
