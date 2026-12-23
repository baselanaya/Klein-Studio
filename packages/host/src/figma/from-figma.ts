/**
 * Figma's file format (REST JSON, or the plugin's export of the same shape) as a Klein document: a pure function,
 * no network, no files. What Klein cannot hold is listed in `warnings`, one line per kind with a count.
 */
import {
  DEFAULTS,
  type Doc,
  FORMAT_VERSION,
  type Kind,
  MAX_DEPTH,
  MAX_NODES,
  oddValue,
  orderBetween,
  parse,
  validateProps,
} from "@klein/core";
import type { FigmaEffect, FigmaFile, FigmaNode, FigmaPaint, FigmaVariables, TypeStyle } from "./rest.ts";

/** Why a file is refused whole. */
export class FigmaRefused extends Error {}

export type FromFigmaOptions = {
  /** Only these Figma node ids, each with what is inside it; every page when absent. */
  nodes?: readonly string[];
  /** Asset hashes by imageRef, for image fills. */
  images?: ReadonlyMap<string, string>;
  /** The file's local variables, when the caller fetched them; else the file's own `variables`. */
  variables?: FigmaVariables;
  /** The font families Klein draws; the first is the fallback. */
  fonts?: readonly string[];
  name?: string;
};

type Props = Record<string, unknown>;
type Draft = {
  figma: FigmaNode;
  kind: Kind;
  name: string;
  props: Props;
  children: Draft[];
};
type Space = {
  /** The page position of the Klein parent's origin, when its space is not rotated. */
  origin: { x: number; y: number };
  /** The offset of a group's origin in its container's space (relativeTransform route). */
  offset: { x: number; y: number };
  rotated: boolean;
  /** The parent lays its children out (auto layout). */
  flow: "row" | "column" | null;
};

const BUNDLED = ["Hanken Grotesk", "Commit Mono"];

// --- untrusted input, read field by field -------------------------------------------------------------------
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
// biome-ignore lint/suspicious/noControlCharactersInRegex: these are the characters taken out
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
/** A string from the file, without control characters (tab and line breaks stay, for text). */
const str = (v: unknown, max = 10_000): string | undefined =>
  typeof v === "string" ? v.slice(0, max).replace(CONTROL, "") : undefined;
/** A warning on one line, whatever names from the file it quotes (host's oneLine). */
export const oneLine = (s: string) => s.replace(/[\p{C}\p{Z}\s]+/gu, " ").trim();
/**
 * `base`, or `base` cut short with a counter after it, whichever `taken` does not hold first. The counter grows,
 * so this ends however long the base is.
 */
export function unique(base: string, taken: (name: string) => boolean, max = 32): string {
  if (!taken(base)) return base;
  for (let i = 2; ; i++) {
    const name = `${base.slice(0, max - String(i).length)}${i}`;
    if (!taken(name)) return name;
  }
}
const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const rec = (v: unknown): Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
/** An own entry of an untrusted record: never one from Object.prototype. */
const own = <T>(r: unknown, k: string): T | undefined => {
  const o = rec(r);
  return Object.hasOwn(o, k) && k !== "__proto__" ? (o[k] as T) : undefined;
};
const round = (v: number) => Math.round(v * 100) / 100;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

const hex2 = (v: number) =>
  Math.round(clamp01(v) * 255)
    .toString(16)
    .padStart(2, "0")
    .toUpperCase();
/** A Figma colour (0..1 channels) as #RRGGBB, or #RRGGBBAA when it is not opaque. */
export function hexOf(c: unknown, opacity = 1): string | undefined {
  const o = rec(c);
  const r = num(o.r);
  const g = num(o.g);
  const b = num(o.b);
  if (r === undefined || g === undefined || b === undefined) return;
  const a = clamp01((num(o.a) ?? 1) * opacity);
  return `#${hex2(r)}${hex2(g)}${hex2(b)}${a < 1 ? hex2(a) : ""}`;
}

/** A name a document may use as a mode, axis value or variant value: letters, digits, _ . - */
const label = (s: string) =>
  s
    .trim()
    .replace(/[^A-Za-z0-9_.-]+/g, "-")
    .replace(/^[^A-Za-z0-9]+/, "")
    .slice(0, 32) || "x";
/** An axis or property name: lowerCamel ASCII. */
const camel = (s: string) => {
  const words = s
    .replace(/#.*$/, "")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  const out = words
    // a first word in capitals is lowered whole ("URL" → "url"), otherwise only its first letter ("showIcon")
    .map((w, i) =>
      i
        ? w[0]?.toUpperCase() + w.slice(1)
        : w === w.toUpperCase()
          ? w.toLowerCase()
          : w[0]?.toLowerCase() + w.slice(1),
    )
    .join("")
    .replace(/^[^a-z]+/, "");
  return out.slice(0, 32) || "prop";
};

const BLEND: Record<string, string> = {
  MULTIPLY: "multiply",
  SCREEN: "screen",
  OVERLAY: "overlay",
  DARKEN: "darken",
  LIGHTEN: "lighten",
  COLOR_DODGE: "color-dodge",
  COLOR_BURN: "color-burn",
  HARD_LIGHT: "hard-light",
  SOFT_LIGHT: "soft-light",
  DIFFERENCE: "difference",
  EXCLUSION: "exclusion",
  HUE: "hue",
  SATURATION: "saturation",
  COLOR: "color",
  LUMINOSITY: "luminosity",
};
const MAIN = { MIN: "start", CENTER: "center", MAX: "end", SPACE_BETWEEN: "space-between" } as const;
const CROSS = { MIN: "start", CENTER: "center", MAX: "end", BASELINE: "baseline" } as const;
const H = { LEFT: "left", RIGHT: "right", CENTER: "center", LEFT_RIGHT: "stretch", SCALE: "scale" } as const;
const V = { TOP: "top", BOTTOM: "bottom", CENTER: "center", TOP_BOTTOM: "stretch", SCALE: "scale" } as const;
const FIT = { FILL: "cover", FIT: "contain", STRETCH: "stretch", CROP: "cover", TILE: "cover" } as const;
/** Figma's paddings and spacing by Klein's bind path. */
const BOUND: Record<string, string> = {
  itemSpacing: "gap",
  paddingTop: "padding[0]",
  paddingRight: "padding[1]",
  paddingBottom: "padding[2]",
  paddingLeft: "padding[3]",
  cornerRadius: "radius",
  topLeftRadius: "radius",
  opacity: "opacity",
  strokeWeight: "strokeWidth",
  width: "w",
  height: "h",
  minWidth: "minW",
  maxWidth: "maxW",
  minHeight: "minH",
  maxHeight: "maxH",
  characters: "content",
  fontSize: "size",
  fontWeight: "weight",
  letterSpacing: "letterSpacing",
};
const SKIPPED_TYPES = new Set([
  "STICKY",
  "SHAPE_WITH_TEXT",
  "CONNECTOR",
  "WIDGET",
  "EMBED",
  "LINK_UNFURL",
  "MEDIA",
  "STAMP",
  "CODE_BLOCK",
  "TABLE",
  "TABLE_CELL",
  "WASHI_TAPE",
  "HIGHLIGHT",
]);

const deepEqual = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return (
    ka.length === kb.length &&
    ka.every((k) => deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
  );
};

/** The last id segment of an instance's copy of a node: "I1:2;3:4" is a copy of "3:4". */
const sourceId = (id: string) => id.slice(id.lastIndexOf(";") + 1);

/** Counts what was not kept, one line per kind. */
class Warnings {
  private counts = new Map<string, number>();
  add(raw: string, n = 1) {
    const kind = oneLine(raw).slice(0, 300);
    this.counts.set(kind, (this.counts.get(kind) ?? 0) + n);
  }
  lines(): string[] {
    return [...this.counts].map(([k, n]) => (n > 1 ? `${k} (${n})` : k));
  }
}

/** Refuses a file too big or too deep before any work: the walk below recurses once per level. */
function measure(root: FigmaNode) {
  let count = 0;
  const stack: [unknown, number][] = [[root, 1]];
  for (let top = stack.pop(); top; top = stack.pop()) {
    const [n, depth] = top;
    // the document, a page and Klein's own levels come on top of the file's
    if (depth > MAX_DEPTH - 2) throw new FigmaRefused(`the file is more than ${MAX_DEPTH - 2} levels deep`);
    if (++count > MAX_NODES * 4)
      throw new FigmaRefused(
        `the file has more than ${MAX_NODES * 4} layers; import part of it with --node <id>`,
      );
    for (const c of list(rec(n).children)) stack.push([c, depth + 1]);
  }
}

export function fromFigma(
  file: FigmaFile,
  opts: FromFigmaOptions = {},
): { doc: Doc; warnings: string[]; ids: ReadonlyMap<string, string> } {
  const document = rec(file).document as FigmaNode | undefined;
  if (!document || typeof document !== "object" || !Array.isArray(document.children))
    throw new FigmaRefused("not a Figma file: it has no document with pages");
  const pick = opts.nodes?.length ? new Set(opts.nodes) : undefined;
  measure(document);
  const warn = new Warnings();
  const fonts = opts.fonts ?? BUNDLED;
  const images = opts.images ?? new Map<string, string>();
  const styleMeta = rec(file.styles);

  // every Figma node by id, and each component's set
  const byId = new Map<string, FigmaNode>();
  const setOf = new Map<string, FigmaNode>();
  {
    const stack: FigmaNode[] = [document];
    for (let n = stack.pop(); n; n = stack.pop()) {
      const id = str(n.id, 200);
      if (id && !byId.has(id)) byId.set(id, n);
      for (const c of list<FigmaNode>(n.children)) {
        if (typeof c !== "object" || c === null) continue;
        if (n.type === "COMPONENT_SET" && c.type === "COMPONENT" && typeof c.id === "string")
          setOf.set(c.id, n);
        stack.push(c);
      }
    }
  }

  // --- the nodes written, in tree order ---------------------------------------------------------------------
  type Out = { id: string; kind: Kind; name: string; parent: string | null; order: string; props: Props };
  const out: Out[] = [];
  const outById = new Map<string, Out>();
  const kids = new Map<string, string | null>(); // the last order key under each parent
  let serial = 0;
  const mint = (prefix: string) => `${prefix}${(++serial).toString(36)}`;
  const put = (kind: Kind, name: string, parent: string | null, props: Props, id = mint("n")): string => {
    const last = parent === null ? null : (kids.get(parent) ?? null);
    const order = orderBetween(last, null);
    if (parent !== null) kids.set(parent, order);
    const o: Out = { id, kind, name: name.slice(0, 200), parent, order, props };
    out.push(o);
    outById.set(id, o);
    if (out.length > MAX_NODES)
      throw new FigmaRefused(
        `the import would be more than ${MAX_NODES} nodes; import part of it with --node <id>`,
      );
    return id;
  };
  const docId = put(
    "document",
    str(opts.name, 200) ?? str(file.name, 200) ?? "Figma import",
    null,
    {},
    "doc",
  );

  // --- variables and modes ------------------------------------------------------------------------------------
  const vars = opts.variables ?? file.variables;
  const varIds = new Map<string, string>(); // Figma variable id → Klein id
  const modeName = new Map<string, string>(); // Figma mode id → Klein mode name
  const modesOf = new Map<string, string[]>(); // Figma collection id → Klein mode names
  if (vars) {
    const collections = rec(vars.variableCollections);
    const variables = Object.entries(rec(vars.variables)).filter(([k]) => k !== "__proto__");
    const made = new Map<string, string>();
    for (const [cid, raw] of Object.entries(collections)) {
      if (cid === "__proto__") continue;
      const c = rec(raw);
      const modes = list<{ modeId?: unknown; name?: unknown }>(c.modes);
      const first = str(c.defaultModeId);
      const sorted = [...modes].sort((a, b) => Number(b.modeId === first) - Number(a.modeId === first));
      const names: string[] = [];
      for (const m of sorted.slice(0, 16)) {
        const n = unique(label(str(m.name, 64) ?? "Mode"), (x) => names.includes(x));
        names.push(n);
        if (typeof m.modeId === "string") modeName.set(m.modeId, n);
      }
      if (modes.length > 16) warn.add("variable collections with more than 16 modes: the first 16 are kept");
      if (!names.length) continue;
      modesOf.set(cid, names);
      made.set(cid, put("collection", str(c.name, 200) ?? "Variables", docId, { modes: names }));
    }
    // ids first, so an alias may name a variable that comes later
    for (const [vid, raw] of variables) {
      const v = rec(raw);
      if (v.resolvedType === "BOOLEAN") continue;
      if (made.has(str(v.variableCollectionId) ?? "")) varIds.set(vid, mint("v"));
    }
    let booleans = 0;
    for (const [vid, raw] of variables) {
      const v = rec(raw);
      if (v.resolvedType === "BOOLEAN") {
        booleans++;
        continue;
      }
      const cid = str(v.variableCollectionId) ?? "";
      const parent = made.get(cid);
      const id = varIds.get(vid);
      const names = modesOf.get(cid);
      if (!parent || !id || !names) continue;
      const value = (x: unknown): unknown => {
        const a = rec(x);
        if (a.type === "VARIABLE_ALIAS") {
          const to = varIds.get(str(a.id) ?? "");
          if (to) return { alias: to };
          warn.add("variable aliases to variables outside the file: the mode's value is left out");
          return;
        }
        if (v.resolvedType === "COLOR") return hexOf(x);
        if (v.resolvedType === "FLOAT") return num(x);
        if (v.resolvedType === "STRING") return str(x);
      };
      const byMode = rec(v.valuesByMode);
      const values: Record<string, unknown> = {};
      for (const [mid, x] of Object.entries(byMode)) {
        const name = modeName.get(mid);
        const got = mid === "__proto__" ? undefined : value(x);
        if (name && got !== undefined) values[name] = got;
      }
      const base = values[names[0] as string];
      if (base === undefined) {
        warn.add("variables with no value in their collection's first mode: left out");
        varIds.delete(vid);
        continue;
      }
      delete values[names[0] as string];
      const props: Props = { value: base, ...(Object.keys(values).length ? { values } : {}) };
      if (!validateProps("variable", props).ok) {
        warn.add("variables whose value Klein cannot hold: left out");
        varIds.delete(vid);
        continue;
      }
      put("variable", str(v.name, 200) ?? "variable", parent, props, id);
    }
    if (booleans)
      warn.add("boolean variables (Klein's variables hold colours, numbers and strings)", booleans);
  }
  let unboundVars = 0;
  /** The Klein variable an alias names, if it was imported. */
  const bound = (a: unknown): string | undefined => {
    const id = str(rec(a).id);
    if (!id) return;
    const to = varIds.get(id);
    if (!to) unboundVars++;
    return to;
  };

  // --- styles ---------------------------------------------------------------------------------------------------
  const styleIds = new Map<string, string>(); // Figma style id → Klein style or variable id
  let styleColl: string | undefined;
  const styleName = (id: string) => str(rec(own(styleMeta, id)).name, 200) ?? "Style";
  const effectStyle = (id: string, shadows: unknown[], blur: number | undefined) => {
    const known = styleIds.get(id);
    if (known) return known;
    const made = put("style", styleName(id), docId, { shadows, ...(blur ? { blur } : {}) });
    styleIds.set(id, made);
    return made;
  };
  const fillStyle = (id: string, color: string) => {
    const known = styleIds.get(id);
    if (known) return known;
    styleColl ??= put("collection", "Color styles", docId, { modes: ["Default"] });
    const made = put("variable", styleName(id), styleColl, { value: color });
    styleIds.set(id, made);
    return made;
  };

  // --- paints and effects ----------------------------------------------------------------------------------------
  const paintsOf = (raw: unknown, bind: Props, at: string, w: number, h: number): Props[] => {
    const outPaints: Props[] = [];
    for (const p of list<FigmaPaint>(raw)) {
      if (typeof p !== "object" || p === null || p.visible === false) continue;
      const opacity = num(p.opacity) ?? 1;
      if (p.blendMode && p.blendMode !== "NORMAL" && p.blendMode !== "PASS_THROUGH")
        warn.add("blend modes on single fills or strokes (Klein blends whole layers): drawn normal");
      const stops = () =>
        list<{ position?: unknown; color?: unknown }>(p.gradientStops)
          .slice(0, 64)
          .map((s) => ({ at: clamp01(num(s.position) ?? 0), color: hexOf(s.color, opacity) }))
          .filter((s): s is { at: number; color: string } => s.color !== undefined);
      const handles = list<{ x?: unknown; y?: unknown }>(p.gradientHandlePositions).map(
        (v) => [round(num(v.x) ?? 0), round(num(v.y) ?? 0)] as [number, number],
      );
      if (p.type === "SOLID") {
        const color = hexOf(p.color, opacity);
        if (!color) continue;
        const v = rec(p.boundVariables).color;
        const vid = v ? bound(v) : undefined;
        if (vid) bind[`${at}[${outPaints.length}].color`] = vid;
        outPaints.push({ kind: "solid", color });
      } else if (p.type === "GRADIENT_LINEAR" && handles.length >= 2) {
        const s = stops();
        if (s.length >= 2) outPaints.push({ kind: "linear", from: handles[0], to: handles[1], stops: s });
      } else if (p.type === "GRADIENT_RADIAL" && handles.length >= 2) {
        const s = stops();
        const [c = [0.5, 0.5], e = [1, 0.5], f] = handles;
        // in pixels: Klein's radius is one number, Figma's ellipse has two
        const rx = Math.hypot((e[0] - c[0]) * w, (e[1] - c[1]) * h);
        const ry = f ? Math.hypot((f[0] - c[0]) * w, (f[1] - c[1]) * h) : rx;
        if (Math.abs(rx - ry) > 1) warn.add("elliptical radial gradients: drawn as circles");
        const radius = round(Math.max(rx, ry) / Math.max(w, h, 1));
        if (s.length >= 2 && radius > 0) outPaints.push({ kind: "radial", center: c, radius, stops: s });
      } else if (p.type === "GRADIENT_ANGULAR" || p.type === "GRADIENT_DIAMOND") {
        warn.add("angular and diamond gradients: drawn in their first colour");
        const first = stops()[0];
        if (first) outPaints.push({ kind: "solid", color: first.color });
      } else if (p.type === "IMAGE") {
        const hash = images.get(str(p.imageRef, 200) ?? "");
        if (!hash) {
          warn.add("image fills whose image was not fetched: left out");
          continue;
        }
        if (p.scaleMode === "TILE") warn.add("tiled image fills: drawn to cover");
        if (opacity < 1) warn.add("image fill opacity: drawn opaque");
        outPaints.push({ kind: "image", asset: hash, fit: FIT[p.scaleMode ?? "FILL"] ?? "cover" });
      } else {
        warn.add(`${String(p.type).toLowerCase()} fills: left out`);
      }
    }
    return outPaints;
  };

  const effectsOf = (n: FigmaNode, props: Props, kind: Kind) => {
    const shadows: Props[] = [];
    let blur: number | undefined;
    for (const e of list<FigmaEffect>(n.effects)) {
      if (typeof e !== "object" || e === null || e.visible === false) continue;
      if (e.type === "DROP_SHADOW") {
        const color = hexOf(e.color);
        if (!color) continue;
        if (num(e.spread)) warn.add("shadow spread: left out");
        const o = rec(e.offset);
        shadows.push({
          x: round(num(o.x) ?? 0),
          y: round(num(o.y) ?? 0),
          blur: round(Math.max(0, num(e.radius) ?? 0)),
          color,
        });
      } else if (e.type === "LAYER_BLUR") blur = round(Math.max(0, num(e.radius) ?? 0));
      else if (e.type === "INNER_SHADOW") warn.add("inner shadows: left out");
      else if (e.type === "BACKGROUND_BLUR") warn.add("background blurs: left out");
      else warn.add(`${String(e.type).toLowerCase()} effects: left out`);
    }
    if (!shadows.length && blur === undefined) return;
    if (kind === "text" || kind === "group") {
      warn.add(`effects on ${kind === "text" ? "texts" : "groups"}: left out`);
      return;
    }
    if (shadows.length) props.shadows = shadows;
    if (blur) props.blur = blur;
    const sid = str(own(n.styles, "effect"), 200);
    if (sid) props.effectStyle = effectStyle(sid, shadows, blur);
  };

  // --- one node's own props --------------------------------------------------------------------------------------
  const textOf = (n: FigmaNode, props: Props, bind: Props) => {
    const s = rec(n.style) as TypeStyle;
    let content = str(n.characters, 100_000) ?? "";
    if ((n.characters?.length ?? 0) > 100_000) warn.add("texts longer than 100,000 characters: cut");
    const family = str(s.fontFamily, 64);
    const fontOk = (f: string | undefined) => {
      if (!f) return undefined;
      if (fonts.includes(f)) return f;
      warn.add(`font "${f}" is not bundled: ${fonts[0]} is drawn instead`);
      return undefined;
    };
    const font = fontOk(family);
    if (font && font !== DEFAULTS.text.font) props.font = font;
    const size = num(s.fontSize);
    if (size && size > 0) props.size = round(size);
    const weight = num(s.fontWeight);
    if (weight && weight !== 400) props.weight = Math.min(900, Math.max(100, Math.round(weight)));
    const fs = size && size > 0 ? size : 16;
    if (s.lineHeightUnit === "PIXELS" && num(s.lineHeightPx))
      props.lineHeight = round((s.lineHeightPx ?? 0) / fs);
    else if (s.lineHeightUnit === "FONT_SIZE_%" && num(s.lineHeightPercentFontSize))
      props.lineHeight = round((s.lineHeightPercentFontSize ?? 100) / 100);
    const ls = num(s.letterSpacing);
    if (ls) props.letterSpacing = round(Math.max(-100, Math.min(100, ls)));
    if (s.italic === true || /italic/i.test(str(s.fontStyle, 64) ?? "")) props.italic = true;
    const align = { LEFT: "left", CENTER: "center", RIGHT: "right", JUSTIFIED: "left" }[
      s.textAlignHorizontal ?? "LEFT"
    ];
    if (s.textAlignHorizontal === "JUSTIFIED") warn.add("justified text: drawn left aligned");
    if (align && align !== "left") props.align = align;
    if (s.textAlignVertical && s.textAlignVertical !== "TOP")
      warn.add("vertical text alignment: drawn from the top");
    if (s.textDecoration === "STRIKETHROUGH") warn.add("strikethrough text: left out");
    if (num(s.paragraphSpacing) || num(s.paragraphIndent)) warn.add("paragraph spacing and indent: left out");
    if (s.textCase === "UPPER" || s.textCase === "LOWER") {
      const cased = s.textCase === "UPPER" ? content.toUpperCase() : content.toLowerCase();
      if (cased.length === content.length) {
        content = cased;
        warn.add("text case: written into the characters");
      } else warn.add("text case: left out");
    } else if (s.textCase && s.textCase !== "ORIGINAL") warn.add("text case: left out");
    props.content = content;
    const fills = paintsOf(n.fills, bind, "fills", 1, 1);
    if (fills.length)
      props.fills = fills.filter((f) => f.kind === "solid" || f.kind === "linear" || f.kind === "radial");
    else if (Array.isArray(n.fills)) props.fills = [];
    // runs: one per stretch of characters with the same override; Klein underlines only in runs
    const underline = s.textDecoration === "UNDERLINE";
    const given = list<number>(n.characterStyleOverrides).slice(0, content.length);
    const marks = underline ? Array.from({ length: content.length }, (_, i) => given[i] ?? 0) : given;
    const table = rec(n.styleOverrideTable);
    const runs: Props[] = [];
    for (let i = 0; i < marks.length; ) {
      const m = marks[i];
      let j = i + 1;
      while (j < marks.length && marks[j] === m) j++;
      const o = rec(m ? own(table, String(m)) : undefined);
      if (Object.keys(o).length || underline) {
        const run: Props = { start: i, end: j };
        if (underline && o.textDecoration !== "NONE") run.underline = true;
        const w = num(o.fontWeight);
        if (w) run.weight = Math.min(900, Math.max(100, Math.round(w)));
        const sz = num(o.fontSize);
        if (sz && sz > 0) run.size = round(sz);
        const color = paintsOf(o.fills, {}, "fills", 1, 1).find((p) => p.kind === "solid");
        if (color) run.color = color.color;
        const f = str(o.fontFamily, 64);
        if (f && f !== family) {
          const ok = fontOk(f);
          if (ok) run.font = ok;
        }
        if (o.italic === true || /italic/i.test(str(o.fontStyle, 64) ?? "")) run.italic = true;
        if (o.textDecoration === "UNDERLINE") run.underline = true;
        if (o.textDecoration === "STRIKETHROUGH") warn.add("strikethrough text: left out");
        const url = str(rec(o.hyperlink).url, 2000);
        if (url && /^(https?:|mailto:)/.test(url)) run.link = url;
        if (Object.keys(run).length > 2) runs.push(run);
      }
      i = j;
    }
    if (runs.length > 1000) warn.add("texts with more than 1,000 styled runs: the rest are drawn plain");
    if (runs.length) props.runs = runs.slice(0, 1000);
    const tid = str(own(n.styles, "text"), 200);
    if (tid) {
      let made = styleIds.get(tid);
      if (!made) {
        const st: Props = {};
        for (const k of ["font", "size", "weight", "lineHeight", "letterSpacing", "italic"])
          if (props[k] !== undefined) st[k] = props[k];
        made = put("style", styleName(tid), docId, st);
        styleIds.set(tid, made);
      }
      props.textStyle = made;
    }
  };

  /** A node's Klein kind, or undefined for what is skipped. */
  const kindOf = (n: FigmaNode): Kind | undefined => {
    switch (n.type) {
      case "FRAME":
      case "COMPONENT":
      case "SECTION":
      case "COMPONENT_SET":
        return "frame";
      case "INSTANCE":
        return "instance";
      case "GROUP":
        return "group";
      case "RECTANGLE": {
        const radii = list<number>(n.rectangleCornerRadii);
        const mixed = radii.length === 4 && radii.some((r) => r !== radii[0]);
        return mixed && n.fillGeometry?.length ? "path" : "rect";
      }
      case "ELLIPSE": {
        const a = rec(n.arcData);
        const full =
          !n.arcData ||
          (Math.abs((num(a.endingAngle) ?? 0) - (num(a.startingAngle) ?? 0)) >= 2 * Math.PI - 1e-3 &&
            !num(a.innerRadius));
        return full ? "ellipse" : "path";
      }
      case "LINE":
        return "line";
      case "TEXT":
        return "text";
      case "VECTOR":
      case "STAR":
      case "REGULAR_POLYGON":
      case "BOOLEAN_OPERATION":
        return "path";
      default:
        return;
    }
  };

  /** The box of `n` in its Klein parent's space: Klein rotates about the centre, Figma about the top left. */
  const placeOf = (n: FigmaNode, space: Space) => {
    const bb = rec(n.absoluteBoundingBox);
    const size = rec(n.size);
    const w = Math.max(0, num(size.x) ?? num(bb.width) ?? 0);
    const h = Math.max(0, num(size.y) ?? num(bb.height) ?? 0);
    const t = list<number[]>(n.relativeTransform);
    const [a, , tx] = list<number>(t[0]);
    const [b, , ty] = list<number>(t[1]);
    let rotation = 0;
    if (num(a) !== undefined && num(b) !== undefined)
      rotation = (Math.atan2(b as number, a as number) * 180) / Math.PI;
    else if (num(n.rotation)) rotation = -(n.rotation as number);
    let cx: number;
    let cy: number;
    if (!space.rotated && num(bb.x) !== undefined && num(bb.y) !== undefined) {
      cx = (bb.x as number) + (num(bb.width) ?? w) / 2 - space.origin.x;
      cy = (bb.y as number) + (num(bb.height) ?? h) / 2 - space.origin.y;
    } else if (num(tx) !== undefined && num(ty) !== undefined) {
      const c = list<number>(t[0]);
      const d = list<number>(t[1]);
      cx = (tx as number) + (num(c[0]) ?? 1) * (w / 2) + (num(c[1]) ?? 0) * (h / 2) - space.offset.x;
      cy = (ty as number) + (num(d[0]) ?? 0) * (w / 2) + (num(d[1]) ?? 1) * (h / 2) - space.offset.y;
    } else {
      cx = w / 2;
      cy = h / 2;
    }
    rotation = round(rotation);
    return { x: round(cx - w / 2), y: round(cy - h / 2), w: round(w), h: round(h), rotation };
  };

  /** Sizing on one axis: Klein's w or h. */
  const sizing = (n: FigmaNode, axis: "h" | "v", parentFlow: Space["flow"], fixed: number) => {
    const explicit = axis === "h" ? n.layoutSizingHorizontal : n.layoutSizingVertical;
    if (explicit === "HUG") return "hug";
    if (explicit === "FILL") return parentFlow ? "fill" : fixed;
    if (explicit === "FIXED") return fixed;
    // the older properties, for files that predate layoutSizing
    const mine = n.layoutMode === "HORIZONTAL" ? "h" : n.layoutMode === "VERTICAL" ? "v" : undefined;
    if (mine) {
      const mode = mine === axis ? n.primaryAxisSizingMode : n.counterAxisSizingMode;
      if (mode === "AUTO") return "hug";
    }
    if (parentFlow) {
      const main = parentFlow === "row" ? "h" : "v";
      if (axis === main ? n.layoutGrow === 1 : n.layoutAlign === "STRETCH") return "fill";
    }
    if (n.type === "TEXT") {
      const r = rec(n.style).textAutoResize;
      if (r === "WIDTH_AND_HEIGHT") return "hug";
      if (r === "HEIGHT" && axis === "v") return "hug";
    }
    return fixed;
  };

  const look = (n: FigmaNode, kind: Kind, props: Props, bind: Props, w: number, h: number) => {
    const fills = paintsOf(n.fills, bind, "fills", w, h);
    if (fills.length) props.fills = fills;
    let strokes = paintsOf(n.strokes, bind, "strokes", w, h);
    const weight = num(n.strokeWeight);
    const sides = rec(n.individualStrokeWeights);
    if (strokes.length && kind !== "text" && kind !== "group") {
      props.strokes = strokes;
      const ws = [num(sides.top), num(sides.right), num(sides.bottom), num(sides.left)];
      const boxy = kind === "frame" || kind === "rect" || kind === "instance";
      if (ws.every((x) => x !== undefined) && boxy)
        props.strokeWidths = ws.map((x) => Math.max(0, x as number));
      else if (weight !== undefined) {
        props.strokeWidth = Math.max(0, round(weight));
        // Klein draws per-side strokes inside the box, as Figma's default for frames and rectangles is
        if (boxy && (n.strokeAlign ?? "INSIDE") === "INSIDE" && weight > 0)
          props.strokeWidths = [weight, weight, weight, weight].map(round);
        else if (n.strokeAlign === "OUTSIDE" || (n.strokeAlign === "INSIDE" && !boxy))
          warn.add("strokes aligned inside or outside a shape: drawn centred");
      }
      const cap = own<string>({ ROUND: "round", SQUARE: "square" }, n.strokeCap ?? "");
      if (cap) props.strokeCap = cap;
      else if (n.strokeCap && n.strokeCap !== "NONE") warn.add("arrow and other stroke caps: drawn flat");
      const join = own<string>({ ROUND: "round", BEVEL: "bevel" }, n.strokeJoin ?? "");
      if (join) props.strokeJoin = join;
      const dash = list<number>(n.strokeDashes).filter((d) => num(d) !== undefined && d >= 0);
      if (dash.length) props.strokeDash = dash.slice(0, 8).map(round);
    } else if (strokes.length) {
      warn.add(`strokes on ${kind === "text" ? "texts" : "groups"}: left out`);
      strokes = [];
    }
    effectsOf(n, props, kind);
    const sid = str(own(n.styles, "fill"), 200);
    if (sid && fills.length === 1 && fills[0]?.kind === "solid" && kind !== "group") {
      bind["fills[0].color"] ??= fillStyle(sid, fills[0].color as string);
    }
    const stid = str(own(n.styles, "stroke"), 200);
    if (stid && strokes.length === 1 && strokes[0]?.kind === "solid")
      bind["strokes[0].color"] ??= fillStyle(stid, strokes[0].color as string);
    if (own(n.styles, "grid")) warn.add("layout grids: left out");
  };

  /** A node, drafted with what is inside it; undefined for what is skipped. */
  const draft = (n: FigmaNode, space: Space, depth: number): Draft | undefined => {
    if (typeof n !== "object" || n === null) return;
    if (n.type === "SLICE") {
      warn.add("slices: left out");
      return;
    }
    if (SKIPPED_TYPES.has(n.type)) {
      warn.add(`${n.type.toLowerCase().replace(/_/g, " ")} layers: left out`);
      return;
    }
    let kind = kindOf(n);
    if (!kind) {
      warn.add(`layers of type ${str(n.type, 40) ?? "unknown"}: left out`);
      return;
    }
    if (kind === "instance" && !componentKnown(n)) {
      warn.add("instances of components that are not in the file: detached into frames");
      kind = "frame";
    }
    const props: Props = {};
    const bind: Props = {};
    const name = str(n.name, 200) ?? kind;
    const box = placeOf(n, space);
    const absolute = space.flow !== null && n.layoutPositioning === "ABSOLUTE";
    if (!space.flow || absolute) {
      if (box.x) props.x = box.x;
      if (box.y) props.y = box.y;
    }
    if (absolute) props.absolute = true;
    if (box.rotation && kind !== "group") props.rotation = box.rotation;
    else if (box.rotation) warn.add("rotated groups: their layers keep their own rotation");
    if (n.visible === false) props.visible = false;
    const opacity = num(n.opacity);
    if (opacity !== undefined && opacity < 1) props.opacity = round(clamp01(opacity));
    if (!space.flow && kind !== "group") {
      const c = rec(n.constraints);
      const hh = H[c.horizontal as keyof typeof H];
      const vv = V[c.vertical as keyof typeof V];
      const cons: Props = {};
      if (hh && hh !== "left") cons.h = hh;
      if (vv && vv !== "top") cons.v = vv;
      if (Object.keys(cons).length && depth > 0) props.constraints = cons;
    }
    const blend = BLEND[n.blendMode ?? ""];
    if (blend && kind !== "group") props.blend = blend;
    else if (blend) warn.add("blend modes on groups: drawn normal");
    else if (n.blendMode === "LINEAR_BURN" || n.blendMode === "LINEAR_DODGE")
      warn.add("linear burn and linear dodge blends: drawn normal");
    if (kind !== "group") {
      const w = sizing(n, "h", space.flow, box.w);
      const h = sizing(n, "v", space.flow, box.h);
      if (kind === "text") {
        if (w !== "hug") props.w = w;
        if (h !== "hug") props.h = h;
      } else if (kind === "line") {
        props.w = box.w;
        props.h = 0;
      } else {
        props.w = w;
        props.h = h;
      }
      for (const [k, to] of [
        ["minWidth", "minW"],
        ["maxWidth", "maxW"],
        ["minHeight", "minH"],
        ["maxHeight", "maxH"],
      ] as const) {
        const v = num(n[k]);
        if (v !== undefined && v >= 0) props[to] = round(v);
      }
    }
    // the rest by kind
    if (kind === "text") textOf(n, props, bind);
    else if (kind !== "group") look(n, kind, props, bind, box.w, box.h);
    if (kind === "group" && list(n.fills).length) warn.add("fills on groups: left out");
    if (n.isMask === true) {
      if (kind === "rect" || kind === "ellipse" || kind === "path") {
        props.mask = true;
        if (n.maskType === "ALPHA" || n.maskType === "LUMINANCE")
          warn.add("alpha and luminance masks: clip by the shape's outline");
      } else {
        warn.add("masks made of frames, groups or texts: hidden, nothing is clipped");
        props.visible = false;
      }
    }
    if (kind === "rect" || kind === "frame" || kind === "instance") {
      const radii = list<number>(n.rectangleCornerRadii).filter((r) => num(r) !== undefined);
      const r = num(n.cornerRadius) ?? (radii.length ? Math.max(...radii) : undefined);
      if (radii.length === 4 && radii.some((x) => x !== radii[0]))
        warn.add("corner radii that differ per corner on frames: the largest is used");
      if (r) props.radius = round(Math.max(0, r));
    }
    if (kind === "path") pathOf(n, props);
    if (kind === "frame" || kind === "instance") frameOf(n, props);
    // variable bindings on the node itself
    for (const [k, v] of Object.entries(rec(n.boundVariables))) {
      const path = Object.hasOwn(BOUND, k) ? BOUND[k] : undefined;
      if (k === "fills" || k === "strokes" || k === "componentProperties") continue; // read with each paint
      if (!path) {
        if (k !== "__proto__") warn.add(`variables bound to ${k}: the value is kept, not the binding`);
        continue;
      }
      const target =
        kind === "text" ? path : path === "content" || path === "size" || path === "weight" ? "" : path;
      const vid = target ? bound(Array.isArray(v) ? v[0] : v) : undefined;
      if (vid && target) bind[target] = vid;
    }
    if (Object.keys(bind).length) props.bind = bind;
    const modes = rec(n.explicitVariableModes);
    const picked = Object.values(modes)
      .map((m) => modeName.get(str(m) ?? ""))
      .filter((m): m is string => !!m);
    if (picked.length && (kind === "frame" || kind === "instance")) {
      props.mode = picked[0];
      if (new Set(picked).size > 1)
        warn.add("frames that pick different modes per collection: the first is used");
    }
    const children: Draft[] = [];
    if (kind !== "path" && kind !== "text" && Array.isArray(n.children)) {
      const bb = rec(n.absoluteBoundingBox);
      const inner: Space =
        kind === "group"
          ? {
              origin: { x: num(bb.x) ?? space.origin.x, y: num(bb.y) ?? space.origin.y },
              offset: {
                x: space.offset.x + box.x,
                y: space.offset.y + box.y,
              },
              rotated: space.rotated,
              flow: null,
            }
          : {
              origin: { x: num(bb.x) ?? 0, y: num(bb.y) ?? 0 },
              offset: { x: 0, y: 0 },
              rotated: space.rotated || box.rotation !== 0,
              flow:
                props.layout === "row" || props.layout === "column"
                  ? (props.layout as "row" | "column")
                  : null,
            };
      for (const c of n.children) {
        const d = draft(c, inner, depth + 1);
        if (d) children.push(d);
      }
    }
    if (kind === "group" && !children.length) return;
    return { figma: n, kind, name, props, children };
  };

  const pathOf = (n: FigmaNode, props: Props) => {
    if (n.type === "BOOLEAN_OPERATION") warn.add("boolean operations: flattened into paths");
    let geo = list<{ path?: unknown; windingRule?: unknown }>(n.fillGeometry);
    const fills = (props.fills as Props[] | undefined) ?? [];
    const strokes = (props.strokes as Props[] | undefined) ?? [];
    // a stroke-only vector: its stroke's outline, filled with the stroke's paint
    if (!fills.length && strokes.length && list(n.strokeGeometry).length) {
      geo = list(n.strokeGeometry);
      props.fills = strokes;
      delete props.strokes;
      delete props.strokeWidth;
      delete props.strokeWidths;
      delete props.strokeCap;
      delete props.strokeJoin;
      delete props.strokeDash;
    }
    const d = geo
      .map((g) => str(g.path, 100_001) ?? "")
      .join(" ")
      .trim();
    if (!d) {
      warn.add("vectors without geometry (export with geometry=paths): left empty");
      return;
    }
    if (d.length > 100_000 || !/^[MmLlHhVvCcSsQqTtAaZz0-9eE+\-.,\s]*$/.test(d)) {
      warn.add("vector paths longer than 100,000 characters or not path data: left empty");
      return;
    }
    props.d = d;
    if (geo.some((g) => g.windingRule === "EVENODD")) props.fillRule = "evenodd";
  };

  const frameOf = (n: FigmaNode, props: Props) => {
    if (n.clipsContent === true) props.clip = true;
    const mode = n.layoutMode;
    if (mode === "HORIZONTAL" || mode === "VERTICAL") {
      props.layout = mode === "HORIZONTAL" ? "row" : "column";
      const gap = num(n.itemSpacing);
      if (gap) props.gap = round(Math.max(-10_000, gap));
      const pad = [n.paddingTop, n.paddingRight, n.paddingBottom, n.paddingLeft].map((p) =>
        round(Math.max(0, num(p) ?? 0)),
      );
      if (pad.some(Boolean)) props.padding = pad;
      const main = MAIN[n.primaryAxisAlignItems ?? "MIN"];
      if (main && main !== "start") props.mainAlign = main;
      const cross = CROSS[n.counterAxisAlignItems ?? "MIN"];
      if (cross && cross !== "start") props.crossAlign = cross;
      if (n.layoutWrap === "WRAP") {
        props.wrap = true;
        const cs = num(n.counterAxisSpacing);
        if (cs !== undefined && cs !== (gap ?? 0))
          warn.add("wrapped rows with their own line spacing: the item gap is used");
      }
      if (n.strokesIncludedInLayout) warn.add("strokes included in layout: left out of layout");
      if (n.itemReverseZIndex) warn.add("reversed stacking in auto layout: drawn in order");
    } else if (mode === "GRID") warn.add("grid auto layout: children keep their places, no layout");
    if (list(n.layoutGrids).length) warn.add("layout grids: left out");
  };

  // --- components ------------------------------------------------------------------------------------------------
  /** The components this import writes: an instance of any other is detached. */
  const written = new Set<string>();
  const componentKnown = (n: FigmaNode) => written.has(str(n.componentId, 200) ?? "");

  /** Figma node ids (of components and what is inside them) → Klein ids, as written. */
  const kleinOf = new Map<string, string>();
  /** Drafts of components and what is inside them, by Figma id: what an instance is compared with. */
  const draftOf = new Map<string, Draft>();
  const index = (d: Draft) => {
    draftOf.set(d.figma.id, d);
    for (const c of d.children) index(c);
  };

  /** A component set's axes, its base variant and each variant's axis values. */
  type SetInfo = {
    axes: Record<string, string[]>;
    base: FigmaNode;
    values: Map<string, Record<string, string>>;
  };
  const sets = new Map<string, SetInfo>();
  const setInfo = (set: FigmaNode): SetInfo | undefined => {
    const known = sets.get(set.id);
    if (known) return known;
    const members = list<FigmaNode>(set.children).filter((c) => c?.type === "COMPONENT");
    if (!members.length) return;
    const axes: Record<string, string[]> = {};
    const axisName = new Map<string, string>();
    const defaults = new Map<string, string>();
    for (const [k, def] of Object.entries(rec(set.componentPropertyDefinitions))) {
      const d = rec(def);
      if (d.type !== "VARIANT" || k === "__proto__") continue;
      const name = camel(k);
      axisName.set(k, name);
      const opts = list<string>(d.variantOptions).filter((o) => typeof o === "string");
      const dv = str(d.defaultValue);
      if (dv) defaults.set(name, label(dv));
      axes[name] = [...new Set(opts.map(label))];
    }
    const values = new Map<string, Record<string, string>>();
    for (const m of members) {
      const v: Record<string, string> = {};
      for (const pair of (str(m.name, 1000) ?? "").split(",")) {
        const [k, val] = pair.split("=").map((s) => s.trim());
        if (!k || val === undefined) continue;
        const a = axisName.get(k) ?? camel(k);
        axisName.set(k, a);
        v[a] = label(val);
        axes[a] ??= [];
        if (!axes[a].includes(v[a])) axes[a].push(v[a]);
      }
      values.set(m.id, v);
    }
    const matches = (v: Record<string, string> | undefined) => [...defaults].every(([a, d]) => v?.[a] === d);
    const base = members.find((m) => defaults.size && matches(values.get(m.id))) ?? (members[0] as FigmaNode);
    const bv = values.get(base.id) ?? {};
    // the base's values first: an instance that picks none is the base
    for (const [a, vals] of Object.entries(axes)) {
      const first = bv[a] ?? vals[0];
      axes[a] = [first, ...vals.filter((x) => x !== first)].filter((x): x is string => !!x).slice(0, 32);
    }
    for (const a of Object.keys(axes)) if (!axes[a]?.length) delete axes[a];
    const combos = Object.values(axes).reduce((n, v) => n * v.length, 1);
    if (Object.keys(axes).length > 8 || combos > 256) {
      warn.add("component sets with more than 8 axes or 256 combinations: only the default variant is kept");
      const info = { axes: {}, base, values: new Map() };
      sets.set(set.id, info);
      return info;
    }
    const info = { axes, base, values };
    sets.set(set.id, info);
    return info;
  };
  const keyOf = (axes: Record<string, string[]>, v: Record<string, string>) =>
    Object.keys(axes)
      .filter((a) => v[a] !== undefined)
      .map((a) => `${a}=${v[a]}`)
      .join(",");

  /** A variant's layer → the base's layer it was matched to. */
  const twin = new Map<Draft, Draft>();
  const twinIds = new Set<string>();
  /** Matches a variant's layers to the base's, by name then by position; each gets the base's Klein id. */
  const matchVariant = (base: Draft, other: Draft) => {
    const pair = (b: Draft, o: Draft) => {
      twin.set(o, b);
      twinIds.add(o.figma.id);
      const id = kleinOf.get(b.figma.id);
      if (id) kleinOf.set(o.figma.id, id);
      const used = new Set<Draft>();
      for (const [i, oc] of o.children.entries()) {
        const bc =
          b.children.find((c) => !used.has(c) && c.name === oc.name && c.kind === oc.kind) ??
          (b.children[i] && !used.has(b.children[i] as Draft) && b.children[i]?.kind === oc.kind
            ? b.children[i]
            : undefined);
        if (!bc) continue;
        used.add(bc);
        pair(bc, oc);
      }
    };
    pair(base, other);
  };

  const DEFINING = new Set(["x", "y", "constraints", "absolute"]);
  const SKIP = new Set(["component", "variant", "properties", "axes", "variants"]);
  /** The Klein id of a component's layer, or of the layer an instance's copy copies. */
  const idOf = (d: Draft) => kleinOf.get(d.figma.id) ?? kleinOf.get(sourceId(d.figma.id));
  let structural = 0;
  /**
   * What `inst` changes in `comp`: its own differing props, and `o:<path>:<prop>` for what is inside. `match` finds
   * the component draft a layer copies; the path is of Klein ids.
   */
  const diff = (
    inst: Draft,
    comp: Draft,
    out: Props,
    path: string,
    match: (c: Draft, comp: Draft) => Draft | undefined,
  ) => {
    const prefix = path ? `o:${path}:` : "";
    const keys = new Set([...Object.keys(inst.props), ...Object.keys(comp.props)]);
    for (const k of keys) {
      if (SKIP.has(k) || k.startsWith("o:")) continue;
      if (!path && DEFINING.has(k)) continue;
      const a = inst.props[k];
      const b = comp.props[k];
      if (deepEqual(a, b)) continue;
      const fallback = (DEFAULTS[comp.kind === "instance" ? "frame" : comp.kind] as Props)[k];
      const value = a === undefined ? fallback : a;
      if (value === undefined) continue;
      out[`${prefix}${k}`] = value;
    }
    if (inst.kind === "instance" && comp.kind === "instance") {
      const vi = inst.props.variant;
      if (vi && !deepEqual(vi, comp.props.variant) && path) out[`${prefix}variant`] = vi;
      if (inst.props.component !== comp.props.component) swapped++;
    }
    const seen = new Set<Draft>();
    for (const c of inst.children) {
      const m = match(c, comp);
      const id = m ? idOf(m) : undefined;
      if (!m || !id || seen.has(m)) {
        structural++;
        continue;
      }
      seen.add(m);
      diff(c, m, out, path ? `${path}/${id}` : id, match);
    }
    for (const m of comp.children) {
      const id = idOf(m);
      if (!seen.has(m) && id) out[`o:${path ? `${path}/` : ""}${id}:visible`] = false;
    }
  };
  let swapped = 0;
  /** In a non-base variant, an instance's copy names the variant's layer: the base's twin of it. */
  const twinIn = (comp: Draft, c: Draft) => {
    const v = draftOf.get(sourceId(c.figma.id));
    return comp.children.find((x) => x === v || (v && twin.get(v) === x));
  };

  // --- writing ---------------------------------------------------------------------------------------------------
  const pendingInstances: { id: string; d: Draft }[] = [];
  const pendingLinks: { id: string; n: FigmaNode }[] = [];
  const emit = (d: Draft, parent: string) => {
    if (d.figma.type === "COMPONENT_SET") return emitSet(d, parent);
    const props = d.props;
    if (d.figma.type === "COMPONENT") props.component = true;
    const id = put(d.kind, d.name, parent, props);
    kleinOf.set(d.figma.id, id);
    if (list(d.figma.interactions).length || d.figma.transitionNodeID) pendingLinks.push({ id, n: d.figma });
    if (d.kind === "instance") {
      pendingInstances.push({ id, d });
      return;
    }
    for (const c of d.children) emit(c, id);
    if (d.figma.type === "COMPONENT") {
      index(d);
      defineProperties(d.figma, id, d);
    }
  };
  const emitSet = (set: Draft, parent: string) => {
    warn.add("component set frames: their variants become one component's variants, drawn as the default");
    const info = setInfo(set.figma);
    const base = set.children.find((c) => c.figma.id === info?.base.id);
    if (!info || !base) return;
    // the base keeps its place on the canvas: the set's, plus its own inside the set
    const sp = set.props;
    base.props.x = round(((sp.x as number) ?? 0) + ((base.props.x as number) ?? 0));
    base.props.y = round(((sp.y as number) ?? 0) + ((base.props.y as number) ?? 0));
    if (!base.props.x) delete base.props.x;
    if (!base.props.y) delete base.props.y;
    if (Object.keys(info.axes).length) base.props.axes = info.axes;
    base.props.component = true;
    base.name = set.name;
    emit(base, parent);
    const baseId = kleinOf.get(base.figma.id) as string;
    const node = outById.get(baseId);
    const variants: Record<string, Props> = {};
    for (const other of set.children) {
      if (other === base || other.figma.type !== "COMPONENT") continue;
      index(other);
      matchVariant(base, other);
      const key = keyOf(info.axes, info.values.get(other.figma.id) ?? {});
      if (!key) continue;
      const layer: Props = {};
      diff(other, base, layer, "", (c, comp) => {
        const b = twin.get(c);
        return b && comp.children.includes(b) ? b : undefined;
      });
      delete layer.axes;
      delete layer.component;
      if (Object.keys(layer).length) variants[key] = layer;
    }
    if (node && Object.keys(variants).length) node.props.variants = variants;
  };

  /** Text, boolean and instance-swap properties, from the component's definitions and the layers that use them. */
  const propertyNames = new Map<string, Map<string, string>>(); // component Figma id → Figma key → Klein name
  const defineProperties = (c: FigmaNode, id: string, d: Draft) => {
    const set = setOf.get(c.id);
    const defs = { ...rec(set?.componentPropertyDefinitions), ...rec(c.componentPropertyDefinitions) };
    const names = new Map<string, string>();
    const found = new Map<string, { type: string; node: string }>();
    const walk = (x: Draft, path: string) => {
      for (const [field, key] of Object.entries(rec(x.figma.componentPropertyReferences))) {
        const def = rec(own(defs, str(key) ?? ""));
        const type = { characters: "text", visible: "boolean", mainComponent: "swap" }[field];
        const want = { characters: "TEXT", visible: "BOOLEAN", mainComponent: "INSTANCE_SWAP" }[field];
        if (!type || def.type !== want || !path || typeof key !== "string") continue;
        const name = unique(camel(key), (x) => found.has(x) && found.get(x)?.node !== path);
        names.set(key, name);
        found.set(name, { type, node: path });
      }
      for (const ch of x.children) {
        const kid = kleinOf.get(ch.figma.id);
        if (kid) walk(ch, path ? `${path}/${kid}` : kid);
      }
    };
    walk(d, "");
    if (!found.size) return;
    propertyNames.set(c.id, names);
    const node = outById.get(id);
    if (node) node.props.properties = Object.fromEntries(found);
  };

  const space0: Space = { origin: { x: 0, y: 0 }, offset: { x: 0, y: 0 }, rotated: false, flow: null };
  const chosenOf = new Map<FigmaNode, FigmaNode[]>();
  for (const page of document.children) {
    if (typeof page !== "object" || page === null || page.type !== "CANVAS") continue;
    const top = list<FigmaNode>(page.children);
    const chosen = pick ? pickIn(top, pick) : top;
    if (pick && !chosen.length) continue;
    chosenOf.set(page, chosen);
    // the components written: those outside an instance (an instance holds copies)
    const stack = [...chosen];
    for (let n = stack.pop(); n; n = stack.pop()) {
      if (typeof n !== "object" || n === null || n.type === "INSTANCE") continue;
      if (n.type === "COMPONENT" && typeof n.id === "string") written.add(n.id);
      stack.push(...list<FigmaNode>(n.children));
    }
  }
  let pages = 0;
  for (const [page, chosen] of chosenOf) {
    const bg = hexOf(page.backgroundColor);
    const pid = put(
      "page",
      str(page.name, 200) ?? "Page",
      docId,
      bg ? { background: bg } : {},
      `p${++pages}`,
    );
    for (const n of chosen) {
      const d = draft(n, space0, 0);
      if (d) emit(d, pid);
    }
  }
  if (!pages) {
    if (pick) throw new FigmaRefused(`none of the nodes ${[...pick].join(", ")} is in the file`);
    put("page", "Page 1", docId, {}, "p1");
  }

  // instances, once every component is written
  for (const { id, d } of pendingInstances) {
    const node = outById.get(id);
    const cid = str(d.figma.componentId, 200) ?? "";
    const main = draftOf.get(cid);
    const set = setOf.get(cid);
    const info = set ? setInfo(set) : undefined;
    const baseId = info ? kleinOf.get(info.base.id) : kleinOf.get(cid);
    if (!node || !main || !baseId) {
      if (node) {
        node.kind = "frame";
        warn.add("instances whose component could not be read: detached into empty frames");
      }
      continue;
    }
    const props: Props = { component: baseId };
    const picked = info?.values.get(cid);
    if (picked && Object.keys(picked).length) props.variant = picked;
    for (const k of ["x", "y", "absolute", "constraints", "rotation", "visible", "opacity"])
      if (d.props[k] !== undefined) props[k] = d.props[k];
    // an instance's copy of a layer ends in the layer's id ("I1:2;3:4" copies "3:4"), at every level
    diff(d, main, props, "", (c, comp) => {
      const want = sourceId(c.figma.id);
      return comp.children.find((x) => sourceId(x.figma.id) === want) ?? twinIn(comp, c);
    });
    // property values, which say the same as some overrides in the component's own words
    const names = propertyNames.get(info ? info.base.id : cid);
    const values: Props = {};
    for (const [key, v] of Object.entries(rec(d.figma.componentProperties))) {
      const name = names?.get(key);
      const val = rec(v).value;
      if (!name) continue;
      if (rec(v).type === "INSTANCE_SWAP") {
        const to = kleinOf.get(str(val, 200) ?? "");
        if (to) values[name] = to;
      } else if (typeof val === "string" || typeof val === "boolean") values[name] = val;
    }
    if (Object.keys(values).length) {
      props.properties = values;
      // the property says it; the same override beside it would only repeat it
      const defs = rec(outById.get(baseId)?.props.properties);
      for (const name of Object.keys(values)) {
        const def = rec(own(defs, name));
        const prop = { text: "content", boolean: "visible" }[str(def.type) ?? ""];
        if (prop && typeof def.node === "string") delete props[`o:${def.node}:${prop}`];
      }
    }
    for (const k of Object.keys(props)) if (props[k] === undefined) delete props[k];
    node.props = props;
  }
  if (structural) warn.add("layers added inside instances or variants: left out", structural);
  if (swapped) warn.add("nested instances swapped without an instance-swap property: shown as the original");

  // prototype links, once every frame has its id
  const frames = new Set(out.filter((o) => o.kind === "frame" || o.kind === "instance").map((o) => o.id));
  for (const { id, n } of pendingLinks) {
    const node = outById.get(id);
    if (!node) continue;
    let link: Props | undefined;
    for (const it of list<Record<string, unknown>>(n.interactions)) {
      const trigger = rec(it.trigger).type;
      for (const act of list<Record<string, unknown>>(it.actions)) {
        if (link) break;
        const to = kleinOf.get(str(act.destinationId, 200) ?? "");
        if (act.type !== "NODE" || (act.navigation ?? "NAVIGATE") !== "NAVIGATE" || !to || !frames.has(to)) {
          warn.add("prototype actions other than going to a frame: left out");
          continue;
        }
        if (trigger !== "ON_CLICK" && trigger !== "ON_HOVER") {
          warn.add("prototype triggers other than click and hover: left out");
          continue;
        }
        const t = rec(act.transition);
        const kind = {
          DISSOLVE: "dissolve",
          SLIDE_IN: "slide",
          SLIDE_OUT: "slide",
          MOVE_IN: "slide",
          MOVE_OUT: "slide",
          PUSH: "push",
          SMART_ANIMATE: "dissolve",
        }[str(t.type) ?? ""];
        if (t.type === "SMART_ANIMATE") warn.add("smart animate: shown as a dissolve");
        link = { to, ...(trigger === "ON_HOVER" ? { on: "hover" } : {}) };
        if (kind) link.transition = kind;
        const from = { LEFT: "right", RIGHT: "left", TOP: "bottom", BOTTOM: "top" }[str(t.direction) ?? ""];
        if (from && (kind === "slide" || kind === "push")) link.from = from;
        const dur = num(t.duration);
        if (kind && dur !== undefined) link.duration = round(Math.min(5, Math.max(0, dur)));
      }
    }
    if (!link && n.transitionNodeID) {
      const to = kleinOf.get(n.transitionNodeID);
      if (to && frames.has(to)) link = { to };
    }
    if (link && link.to !== id) node.props.link = link;
  }

  if (unboundVars)
    warn.add(
      "variable bindings to variables that were not read: the value is kept, not the binding",
      unboundVars,
    );

  // the last line of defence: a value Klein cannot hold is dropped, and said
  for (const o of out) {
    // what an op would refuse: numbers past Klein's range, control characters (str took them out of strings)
    for (const [key, value] of Object.entries(o.props))
      if (oddValue(value)) {
        delete o.props[key];
        warn.add(`values Klein could not read (${key}): left out`);
      }
    if (oddValue(o.name)) o.name = o.name.replace(CONTROL, "");
    const r = validateProps(o.kind, o.props);
    if (r.ok) continue;
    for (const issue of r.issues) {
      const key = issue.path.split(/[.[]/)[0] ?? "";
      if (key && Object.hasOwn(o.props, key)) {
        delete o.props[key];
        warn.add(`values Klein could not read (${key}): left out`);
      }
    }
  }
  const parsed = parse({ format: "klein", version: FORMAT_VERSION, root: docId, nodes: out });
  if (!parsed.ok)
    throw new FigmaRefused(
      `the import does not make a valid document: ${parsed.problems
        .slice(0, 3)
        .map((p) => `${p.path}: ${p.message}`)
        .join("; ")}`,
    );
  // the Figma id of each node written (a variant's layers name the base's twin, so they are left out)
  const ids = new Map([...kleinOf].filter(([fid, kid]) => outById.has(kid) && !twinIds.has(fid)));
  return { doc: parsed.doc, warnings: warn.lines(), ids };
}

/** The nodes of `top` (a page's layers) that are picked or hold a picked node: the picked ones themselves. */
function pickIn(top: readonly FigmaNode[], pick: ReadonlySet<string>): FigmaNode[] {
  const found: FigmaNode[] = [];
  const stack = [...top];
  for (let n = stack.pop(); n; n = stack.pop()) {
    if (typeof n !== "object" || n === null) continue;
    if (pick.has(n.id)) found.push(n);
    else stack.push(...list<FigmaNode>(n.children));
  }
  return found.reverse();
}
