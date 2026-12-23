// Plugin API layers in the shape of Figma's REST API file (packages/host/src/figma/rest.ts), which
// `klein import figma` reads: the export for people without a token. Pure: it reads properties and calls
// getStyledTextSegments, so the tests pass plain objects. Mixed values (figma.mixed, a symbol) read as absent.
import type {
  ColorStop,
  FigmaEffect,
  FigmaFile,
  FigmaNode,
  FigmaPaint,
  FigmaVariables,
  Interaction,
  TypeStyle,
} from "../../packages/host/src/figma/rest.ts";

type Rgb = { r: number; g: number; b: number; a?: number };
type M = readonly [readonly [number, number, number], readonly [number, number, number]];
/** A Plugin API paint: like REST's, with a gradient transform in place of handles and an image hash. */
export type PluginPaint = {
  type: string;
  visible?: boolean;
  opacity?: number;
  blendMode?: string;
  color?: Rgb;
  gradientTransform?: M;
  gradientStops?: readonly ColorStop[];
  scaleMode?: string;
  imageHash?: string | null;
  boundVariables?: { color?: { type: "VARIABLE_ALIAS"; id: string } };
};
type Mixed = symbol;
type Seg = {
  start: number;
  end: number;
  fontName?: { family: string; style: string };
  fontSize?: number;
  fontWeight?: number;
  fills?: readonly PluginPaint[];
  textDecoration?: string;
  hyperlink?: { type: string; value: string } | null;
};
/** The part of a Plugin API SceneNode this reads. */
export type PluginNode = {
  id: string;
  name: string;
  type: string;
  visible?: boolean;
  children?: readonly PluginNode[];
  absoluteBoundingBox?: { x: number; y: number; width: number; height: number } | null;
  relativeTransform?: M;
  width?: number;
  height?: number;
  opacity?: number;
  blendMode?: string;
  isMask?: boolean;
  maskType?: string;
  fills?: readonly PluginPaint[] | Mixed;
  strokes?: readonly PluginPaint[];
  strokeWeight?: number | Mixed;
  strokeTopWeight?: number;
  strokeRightWeight?: number;
  strokeBottomWeight?: number;
  strokeLeftWeight?: number;
  strokeAlign?: "INSIDE" | "OUTSIDE" | "CENTER";
  strokeCap?: string | Mixed;
  strokeJoin?: string | Mixed;
  dashPattern?: readonly number[];
  cornerRadius?: number | Mixed;
  topLeftRadius?: number;
  topRightRadius?: number;
  bottomRightRadius?: number;
  bottomLeftRadius?: number;
  effects?: readonly FigmaEffect[];
  fillGeometry?: readonly { windingRule: string; data: string }[];
  strokeGeometry?: readonly { windingRule: string; data: string }[];
  arcData?: { startingAngle: number; endingAngle: number; innerRadius: number };
  booleanOperation?: string;
  clipsContent?: boolean;
  layoutMode?: string;
  layoutWrap?: string;
  itemSpacing?: number;
  counterAxisSpacing?: number | null;
  paddingTop?: number;
  paddingRight?: number;
  paddingBottom?: number;
  paddingLeft?: number;
  primaryAxisAlignItems?: string;
  counterAxisAlignItems?: string;
  primaryAxisSizingMode?: string;
  counterAxisSizingMode?: string;
  layoutSizingHorizontal?: string;
  layoutSizingVertical?: string;
  layoutAlign?: string;
  layoutGrow?: number;
  layoutPositioning?: string;
  minWidth?: number | null;
  maxWidth?: number | null;
  minHeight?: number | null;
  maxHeight?: number | null;
  constraints?: { horizontal: string; vertical: string };
  characters?: string;
  fontName?: { family: string; style: string } | Mixed;
  fontSize?: number | Mixed;
  fontWeight?: number | Mixed;
  letterSpacing?: { unit: string; value: number } | Mixed;
  lineHeight?: { unit: string; value?: number } | Mixed;
  textAlignHorizontal?: string;
  textAlignVertical?: string;
  textAutoResize?: string;
  textDecoration?: string | Mixed;
  textCase?: string | Mixed;
  fillStyleId?: string | Mixed;
  strokeStyleId?: string;
  textStyleId?: string | Mixed;
  effectStyleId?: string;
  boundVariables?: Record<string, unknown>;
  explicitVariableModes?: Record<string, string>;
  reactions?: readonly { trigger?: unknown; actions?: readonly unknown[]; action?: unknown }[];
  componentPropertyDefinitions?: FigmaNode["componentPropertyDefinitions"];
  componentPropertyReferences?: Record<string, string> | null;
  componentProperties?: FigmaNode["componentProperties"];
  getStyledTextSegments?: (fields: readonly string[]) => readonly Seg[];
};

/** What the plugin looked up before: async in Figma, so read beforehand and passed in. */
export type Lookups = {
  /** An instance's main component id. */
  mainOf: (instance: PluginNode) => string | undefined;
  /** A style's name and type, by id. */
  styleOf: (id: string) => { name: string; styleType: "FILL" | "TEXT" | "EFFECT" | "GRID" } | undefined;
};

const plain = <T>(v: T | Mixed | undefined): T | undefined => (typeof v === "symbol" ? undefined : v);

/** Where the gradient's handles are, in the node's unit box: the inverse of its gradient transform. */
function handles(t: M, radial: boolean) {
  const [[a, b, c], [d, e, f]] = t;
  const det = a * e - b * d || 1;
  const inv = (x: number, y: number) => ({
    x: Math.round(((e * (x - c) - b * (y - f)) / det) * 1e4) / 1e4,
    y: Math.round(((-d * (x - c) + a * (y - f)) / det) * 1e4) / 1e4,
  });
  return radial ? [inv(0.5, 0.5), inv(1, 0.5), inv(0.5, 1)] : [inv(0, 0.5), inv(1, 0.5), inv(0, 1)];
}

export function paintOf(p: PluginPaint, images: Set<string>): FigmaPaint | undefined {
  const base = {
    ...(p.visible === false ? { visible: false } : {}),
    ...(p.opacity !== undefined && p.opacity !== 1 ? { opacity: p.opacity } : {}),
    ...(p.blendMode && p.blendMode !== "NORMAL" ? { blendMode: p.blendMode } : {}),
  };
  if (p.type === "SOLID" && p.color)
    return {
      type: "SOLID",
      color: { r: p.color.r, g: p.color.g, b: p.color.b, a: 1 },
      ...base,
      ...(p.boundVariables?.color ? { boundVariables: { color: p.boundVariables.color } } : {}),
    };
  if (
    (p.type === "GRADIENT_LINEAR" ||
      p.type === "GRADIENT_RADIAL" ||
      p.type === "GRADIENT_ANGULAR" ||
      p.type === "GRADIENT_DIAMOND") &&
    p.gradientTransform
  )
    return {
      type: p.type,
      gradientHandlePositions: handles(p.gradientTransform, p.type !== "GRADIENT_LINEAR"),
      gradientStops: (p.gradientStops ?? []).map((s) => ({ position: s.position, color: s.color })),
      ...base,
    };
  if (p.type === "IMAGE" && p.imageHash) {
    images.add(p.imageHash);
    return { type: "IMAGE", imageRef: p.imageHash, scaleMode: (p.scaleMode ?? "FILL") as "FILL", ...base };
  }
  return { type: p.type as "SOLID", ...base };
}

const paints = (v: readonly PluginPaint[] | Mixed | undefined, images: Set<string>) =>
  (plain(v) ?? []).map((p) => paintOf(p, images)).filter((p): p is FigmaPaint => !!p);

/** A text's style in REST's words. */
function typeStyle(n: {
  fontName?: unknown;
  fontSize?: unknown;
  fontWeight?: unknown;
  letterSpacing?: unknown;
  lineHeight?: unknown;
  textDecoration?: unknown;
  textCase?: unknown;
}): TypeStyle {
  const s: TypeStyle = {};
  const font = plain(n.fontName as { family: string; style: string } | Mixed | undefined);
  const size = plain(n.fontSize as number | Mixed | undefined);
  if (font) {
    s.fontFamily = font.family;
    s.fontStyle = font.style;
    if (/italic/i.test(font.style)) s.italic = true;
  }
  if (typeof size === "number") s.fontSize = size;
  const weight = plain(n.fontWeight as number | Mixed | undefined);
  if (typeof weight === "number") s.fontWeight = weight;
  const ls = plain(n.letterSpacing as { unit: string; value: number } | Mixed | undefined);
  if (ls) s.letterSpacing = ls.unit === "PERCENT" ? (ls.value * (size ?? 16)) / 100 : ls.value;
  const lh = plain(n.lineHeight as { unit: string; value?: number } | Mixed | undefined);
  if (lh?.unit === "PIXELS" && lh.value !== undefined) {
    s.lineHeightUnit = "PIXELS";
    s.lineHeightPx = lh.value;
  } else if (lh?.unit === "PERCENT" && lh.value !== undefined) {
    s.lineHeightUnit = "FONT_SIZE_%";
    s.lineHeightPercentFontSize = lh.value;
  } else if (lh) s.lineHeightUnit = "INTRINSIC_%";
  const deco = plain(n.textDecoration as string | Mixed | undefined);
  if (deco) s.textDecoration = deco as "NONE";
  const textCase = plain(n.textCase as string | Mixed | undefined);
  if (textCase) s.textCase = textCase;
  return s;
}

/** One layer and what is inside it. */
export function serializeNode(
  n: PluginNode,
  look: Lookups,
  images: Set<string>,
  styles: FigmaFile["styles"],
  depth = 0,
): FigmaNode {
  if (depth > 60) throw new Error("the selection is more than 60 levels deep");
  const out: FigmaNode = { id: n.id, name: n.name, type: n.type };
  if (n.visible === false) out.visible = false;
  if (n.absoluteBoundingBox) out.absoluteBoundingBox = { ...n.absoluteBoundingBox };
  if (n.relativeTransform) out.relativeTransform = [[...n.relativeTransform[0]], [...n.relativeTransform[1]]];
  if (n.width !== undefined && n.height !== undefined) out.size = { x: n.width, y: n.height };
  const copy = <K extends keyof FigmaNode & keyof PluginNode>(...keys: K[]) => {
    for (const k of keys) {
      const v = plain(n[k] as unknown);
      if (v !== undefined && v !== null) (out as Record<string, unknown>)[k] = v;
    }
  };
  copy(
    "opacity",
    "blendMode",
    "isMask",
    "maskType",
    "strokeAlign",
    "clipsContent",
    "layoutMode",
    "layoutWrap",
    "itemSpacing",
    "counterAxisSpacing",
    "paddingTop",
    "paddingRight",
    "paddingBottom",
    "paddingLeft",
    "primaryAxisAlignItems",
    "counterAxisAlignItems",
    "primaryAxisSizingMode",
    "counterAxisSizingMode",
    "layoutSizingHorizontal",
    "layoutSizingVertical",
    "layoutAlign",
    "layoutGrow",
    "layoutPositioning",
    "minWidth",
    "maxWidth",
    "minHeight",
    "maxHeight",
    "constraints",
    "arcData",
    "booleanOperation",
    "explicitVariableModes",
    "componentPropertyDefinitions",
    "componentPropertyReferences",
    "componentProperties",
  );
  if (n.type !== "TEXT") {
    // a symbol from figma.mixed never reaches JSON
    out.fills = paints(n.fills, images);
  }
  out.strokes = paints(n.strokes, images);
  const sw = plain(n.strokeWeight);
  if (typeof sw === "number") out.strokeWeight = sw;
  else if (n.strokeTopWeight !== undefined) {
    out.strokeWeight = Math.max(
      n.strokeTopWeight,
      n.strokeRightWeight ?? 0,
      n.strokeBottomWeight ?? 0,
      n.strokeLeftWeight ?? 0,
    );
    out.individualStrokeWeights = {
      top: n.strokeTopWeight,
      right: n.strokeRightWeight ?? 0,
      bottom: n.strokeBottomWeight ?? 0,
      left: n.strokeLeftWeight ?? 0,
    };
  }
  const cap = plain(n.strokeCap);
  if (cap) out.strokeCap = cap;
  const join = plain(n.strokeJoin);
  if (join) out.strokeJoin = join as "ROUND";
  if (n.dashPattern?.length) out.strokeDashes = [...n.dashPattern];
  const radius = plain(n.cornerRadius);
  if (typeof radius === "number") out.cornerRadius = radius;
  else if (n.topLeftRadius !== undefined)
    out.rectangleCornerRadii = [
      n.topLeftRadius,
      n.topRightRadius ?? 0,
      n.bottomRightRadius ?? 0,
      n.bottomLeftRadius ?? 0,
    ];
  if (n.effects?.length) out.effects = n.effects.map((e) => ({ ...e }));
  if (n.fillGeometry?.length)
    out.fillGeometry = n.fillGeometry.map((g) => ({ path: g.data, windingRule: g.windingRule as "NONZERO" }));
  if (n.strokeGeometry?.length)
    out.strokeGeometry = n.strokeGeometry.map((g) => ({
      path: g.data,
      windingRule: g.windingRule as "NONZERO",
    }));
  if (n.boundVariables && Object.keys(n.boundVariables).length)
    out.boundVariables = JSON.parse(JSON.stringify(n.boundVariables)) as FigmaNode["boundVariables"];
  const st: Record<string, string> = {};
  for (const [k, id] of [
    ["fill", plain(n.fillStyleId)],
    ["stroke", n.strokeStyleId],
    ["text", plain(n.textStyleId)],
    ["effect", n.effectStyleId],
  ] as const) {
    if (!id) continue;
    const meta = look.styleOf(id);
    if (!meta) continue;
    st[k] = id;
    if (styles) styles[id] = meta;
  }
  if (Object.keys(st).length) out.styles = st;
  const reactions = (n.reactions ?? []).map((r) => ({
    trigger: r.trigger,
    actions: r.actions ?? (r.action ? [r.action] : []),
  }));
  if (reactions.length) out.interactions = reactions as Interaction[];
  if (n.type === "INSTANCE") {
    const main = look.mainOf(n);
    if (main) out.componentId = main;
  }
  if (n.type === "TEXT") text(n, out, images);
  if (n.children && n.type !== "TEXT")
    out.children = n.children.map((c) => serializeNode(c, look, images, styles, depth + 1));
  return out;
}

const FIELDS = ["fontName", "fontSize", "fontWeight", "fills", "textDecoration", "hyperlink"] as const;
function text(n: PluginNode, out: FigmaNode, images: Set<string>) {
  out.characters = n.characters ?? "";
  const segs = n.getStyledTextSegments?.(FIELDS) ?? [];
  const first = segs[0];
  const base = typeStyle(first ?? n);
  base.textAlignHorizontal = n.textAlignHorizontal as "LEFT";
  base.textAlignVertical = n.textAlignVertical as "TOP";
  base.textAutoResize = n.textAutoResize as "NONE";
  Object.assign(
    base,
    Object.fromEntries(
      Object.entries(
        typeStyle({
          letterSpacing: n.letterSpacing,
          lineHeight: n.lineHeight,
          textCase: n.textCase,
          fontSize: n.fontSize,
        }),
      ).filter(([k]) => k !== "fontSize"),
    ),
  );
  out.style = base;
  out.fills = paints(first?.fills ?? n.fills, images);
  if (segs.length < 2) return;
  // every segment that is not the first's style becomes an override, the table keyed by its number
  const key = (s: Seg) =>
    JSON.stringify([s.fontName, s.fontSize, s.fontWeight, s.fills, s.textDecoration, s.hyperlink]);
  const table: Record<string, TypeStyle> = {};
  const ids = new Map<string, number>([[key(first as Seg), 0]]);
  const marks: number[] = [];
  for (const s of segs) {
    let id = ids.get(key(s));
    if (id === undefined) {
      id = ids.size;
      ids.set(key(s), id);
      const all: TypeStyle = { ...typeStyle(s), fills: paints(s.fills, images) };
      if (s.hyperlink?.type === "URL") all.hyperlink = { type: "URL", url: s.hyperlink.value };
      // only what differs from the base, as Figma's own table holds
      const was: Record<string, unknown> = { ...base, fills: out.fills };
      table[String(id)] = Object.fromEntries(
        Object.entries(all).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(was[k])),
      ) as TypeStyle;
    }
    for (let i = s.start; i < s.end; i++) marks[i] = id;
  }
  let last = marks.length;
  while (last > 0 && !marks[last - 1]) last--;
  out.characterStyleOverrides = Array.from({ length: last }, (_, i) => marks[i] ?? 0);
  out.styleOverrideTable = table;
}

/** The plugin's export: the layers on pages, the variables, and the images inline. */
export function exportFile(
  name: string,
  pages: readonly { id: string; name: string; backgroundColor?: Rgb; layers: readonly PluginNode[] }[],
  look: Lookups,
  variables: FigmaVariables | undefined,
): { file: FigmaFile; images: Set<string> } {
  const images = new Set<string>();
  const styles: NonNullable<FigmaFile["styles"]> = {};
  const children = pages.map((p) => ({
    id: p.id,
    name: p.name,
    type: "CANVAS",
    ...(p.backgroundColor ? { backgroundColor: { ...p.backgroundColor, a: 1 } } : {}),
    children: p.layers.map((l) => serializeNode(l, look, images, styles)),
  }));
  return {
    file: {
      name,
      generator: "klein-plugin",
      document: { id: "0:0", name: "Document", type: "DOCUMENT", children },
      styles,
      ...(variables ? { variables } : {}),
    },
    images,
  };
}
