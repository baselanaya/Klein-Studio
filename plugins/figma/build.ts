// Figma layers from Figma's file shape (rest.ts), which the plugin gets from a .klein file through to-figma.ts
// or from `klein export figma`. Everything goes through `Api`, the part of the Plugin API it uses, so the tests
// run it against a fake. What Figma cannot take is returned as warnings, which the plugin's window lists.
import type {
  FigmaFile,
  FigmaNode,
  FigmaPaint,
  FigmaVariables,
  Rgba,
  Transform,
} from "../../packages/host/src/figma/rest.ts";

/** A live layer: the Plugin API's SceneNode, read and written field by field. */
export type Live = {
  id: string;
  name: string;
  type: string;
  readonly children?: readonly Live[];
  appendChild?(child: Live): void;
  remove?(): void;
  resize?(w: number, h: number): void;
  createInstance?(): Live;
  addComponentProperty?(name: string, type: string, value: string | boolean): string;
  setProperties?(values: Record<string, string | boolean>): void;
  setBoundVariable?(field: string, variable: LiveVariable | null): void;
  setExplicitVariableModeForCollection?(collection: LiveCollection, modeId: string): void;
  setRangeFontSize?(start: number, end: number, size: number): void;
  setRangeFontName?(start: number, end: number, font: Font): void;
  setRangeFills?(start: number, end: number, fills: unknown[]): void;
  setRangeTextDecoration?(start: number, end: number, d: string): void;
  setRangeHyperlink?(start: number, end: number, link: { type: "URL"; value: string } | null): void;
  [field: string]: unknown;
};
export type Font = { family: string; style: string };
export type LiveVariable = { id: string; setValueForMode(modeId: string, value: unknown): void };
export type LiveCollection = {
  id: string;
  readonly modes: readonly { modeId: string; name: string }[];
  renameMode(modeId: string, name: string): void;
  addMode(name: string): string;
};
export type Api = {
  createPage(): Live;
  createFrame(): Live;
  createRectangle(): Live;
  createEllipse(): Live;
  createLine(): Live;
  createText(): Live;
  createComponent(): Live;
  createNodeFromSvg(svg: string): Live;
  group(nodes: readonly Live[], parent: Live): Live;
  combineAsVariants(nodes: readonly Live[], parent: Live): Live;
  loadFontAsync(font: Font): Promise<void>;
  createImage(bytes: Uint8Array): { hash: string };
  base64Decode(data: string): Uint8Array;
  variables: {
    createVariableCollection(name: string): LiveCollection;
    createVariable(name: string, collection: LiveCollection, type: string): LiveVariable;
    createVariableAlias(v: LiveVariable): unknown;
    setBoundVariableForPaint(paint: unknown, field: "color", v: LiveVariable): unknown;
  };
};

const STYLE_OF_WEIGHT: Record<number, string> = {
  100: "Thin",
  200: "ExtraLight",
  300: "Light",
  400: "Regular",
  500: "Medium",
  600: "SemiBold",
  700: "Bold",
  800: "ExtraBold",
  900: "Black",
};
/** A font's style name from its weight, as most families name them ("Bold Italic"). */
export function styleName(weight = 400, italic = false): string {
  const w = STYLE_OF_WEIGHT[Math.round(weight / 100) * 100] ?? "Regular";
  if (!italic) return w;
  return w === "Regular" ? "Italic" : `${w} Italic`;
}

/** The gradient transform whose inverse puts the handles where they are (serialize.ts reads it back). */
export function gradientTransform(h: readonly { x: number; y: number }[], radial: boolean): Transform {
  const [p0 = { x: 0, y: 0.5 }, p1 = { x: 1, y: 0.5 }, p2 = { x: 0, y: 1 }] = h;
  // the inverse maps gradient space to the unit box: columns from the handles
  const [ox, oy] = radial ? [0.5, 0.5] : [0, 0.5];
  const a = (p1.x - p0.x) / (1 - ox);
  const d = (p1.y - p0.y) / (1 - ox);
  const b = (p2.x - p0.x) / (1 - oy);
  const e = (p2.y - p0.y) / (1 - oy);
  const c = p0.x - a * ox - b * oy;
  const f = p0.y - d * ox - e * oy;
  // invert [[a, b, c], [d, e, f]]
  const det = a * e - b * d || 1;
  const r = (v: number) => Math.round(v * 1e6) / 1e6;
  return [
    [r(e / det), r(-b / det), r((b * f - c * e) / det)],
    [r(-d / det), r(a / det), r((c * d - a * f) / det)],
  ];
}

type Ctx = {
  api: Api;
  file: FigmaFile;
  warn: Map<string, number>;
  byJsonId: Map<string, Live>;
  /** JSON component property keys → the keys Figma made. */
  propKeys: Map<string, string>;
  vars: Map<string, LiveVariable>;
  collections: Map<string, LiveCollection>;
  modes: Map<string, string>;
  images: Map<string, string>;
  fonts: Map<string, Font>;
  made: number;
};
const warnOf = (ctx: Ctx, m: string) => ctx.warn.set(m, (ctx.warn.get(m) ?? 0) + 1);

/** Klein's variables and modes as Figma's: the first mode renamed, the rest added. */
function makeVariables(ctx: Ctx, vars: FigmaVariables) {
  for (const [cid, c] of Object.entries(vars.variableCollections ?? {})) {
    try {
      const live = ctx.api.variables.createVariableCollection(c.name ?? "Variables");
      ctx.collections.set(cid, live);
      for (const [i, m] of (c.modes ?? []).entries()) {
        const first = live.modes[0];
        if (i === 0 && first) {
          live.renameMode(first.modeId, m.name);
          ctx.modes.set(m.modeId, first.modeId);
        } else ctx.modes.set(m.modeId, live.addMode(m.name));
      }
    } catch {
      warnOf(ctx, "variable collections Figma refused (modes past the plan's limit, say): left out");
    }
  }
  const entries = Object.entries(vars.variables ?? {});
  for (const [vid, v] of entries) {
    const coll = ctx.collections.get(v.variableCollectionId ?? "");
    if (!coll || !v.resolvedType) continue;
    try {
      ctx.vars.set(vid, ctx.api.variables.createVariable(v.name ?? "variable", coll, v.resolvedType));
    } catch {
      warnOf(ctx, "variables Figma refused (a name it does not take, say): left out");
    }
  }
  for (const [vid, v] of entries) {
    const live = ctx.vars.get(vid);
    if (!live) continue;
    for (const [mid, value] of Object.entries(v.valuesByMode ?? {})) {
      const mode = ctx.modes.get(mid);
      if (!mode) continue;
      const alias =
        typeof value === "object" && value !== null && "type" in value && value.type === "VARIABLE_ALIAS";
      const to = alias ? ctx.vars.get((value as { id: string }).id) : undefined;
      try {
        live.setValueForMode(mode, to ? ctx.api.variables.createVariableAlias(to) : value);
      } catch {
        warnOf(ctx, "variable values Figma refused: left at their default");
      }
    }
  }
}

function livePaint(ctx: Ctx, p: FigmaPaint): unknown {
  const opacity = p.opacity ?? 1;
  let out: Record<string, unknown> | undefined;
  if (p.type === "SOLID" && p.color) {
    const { r, g, b, a = 1 } = p.color;
    out = { type: "SOLID", color: { r, g, b }, opacity: a * opacity };
  } else if ((p.type === "GRADIENT_LINEAR" || p.type === "GRADIENT_RADIAL") && p.gradientHandlePositions) {
    out = {
      type: p.type,
      gradientTransform: gradientTransform(p.gradientHandlePositions, p.type === "GRADIENT_RADIAL"),
      gradientStops: (p.gradientStops ?? []).map((s) => ({
        position: s.position,
        color: { a: 1, ...s.color },
      })),
      opacity,
    };
  } else if (p.type === "IMAGE" && p.imageRef) {
    let hash = ctx.images.get(p.imageRef);
    const b64 = ctx.file.images?.[p.imageRef];
    if (!hash && typeof b64 === "string") {
      try {
        hash = ctx.api.createImage(ctx.api.base64Decode(b64)).hash;
        ctx.images.set(p.imageRef, hash);
      } catch {
        warnOf(ctx, "images Figma could not read: left out");
      }
    }
    if (!hash) {
      warnOf(ctx, "image fills without their image (export with klein export figma): left out");
      return;
    }
    out = { type: "IMAGE", imageHash: hash, scaleMode: p.scaleMode ?? "FILL", opacity };
  }
  if (!out) return;
  if (p.visible === false) out.visible = false;
  const v = p.boundVariables?.color ? ctx.vars.get(p.boundVariables.color.id) : undefined;
  return v ? ctx.api.variables.setBoundVariableForPaint(out, "color", v) : out;
}
const livePaints = (ctx: Ctx, ps: readonly FigmaPaint[] | undefined) =>
  (ps ?? []).map((p) => livePaint(ctx, p)).filter((p) => p !== undefined);

const size = (n: FigmaNode) => ({
  w: Math.max(0.01, n.size?.x ?? n.absoluteBoundingBox?.width ?? 100),
  h: n.size?.y ?? n.absoluteBoundingBox?.height ?? 100,
});

/** What a layer looks like: the fields both a new layer and an instance's override take. */
function look(ctx: Ctx, live: Live, n: FigmaNode) {
  if (n.visible === false) live.visible = false;
  if (n.opacity !== undefined) live.opacity = n.opacity;
  if (n.blendMode) live.blendMode = n.blendMode;
  if (n.type !== "GROUP") {
    if (n.fills) live.fills = livePaints(ctx, n.fills);
    if (n.strokes) live.strokes = livePaints(ctx, n.strokes);
    if (n.strokeWeight !== undefined) live.strokeWeight = n.strokeWeight;
    const s = n.individualStrokeWeights;
    if (s)
      Object.assign(live, {
        strokeTopWeight: s.top,
        strokeRightWeight: s.right,
        strokeBottomWeight: s.bottom,
        strokeLeftWeight: s.left,
      });
    if (n.strokeAlign && n.type !== "LINE") live.strokeAlign = n.strokeAlign;
    if (n.strokeCap) live.strokeCap = n.strokeCap;
    if (n.strokeJoin) live.strokeJoin = n.strokeJoin;
    if (n.strokeDashes) live.dashPattern = n.strokeDashes;
    if (n.cornerRadius !== undefined && n.type !== "ELLIPSE" && n.type !== "LINE" && n.type !== "TEXT")
      live.cornerRadius = n.cornerRadius;
    if (n.effects)
      live.effects = n.effects.map((e) =>
        e.type === "LAYER_BLUR"
          ? { type: "LAYER_BLUR", radius: e.radius ?? 0, visible: true }
          : {
              type: e.type,
              color: { r: 0, g: 0, b: 0, a: 0.25, ...e.color },
              offset: e.offset ?? { x: 0, y: 0 },
              radius: e.radius ?? 0,
              spread: e.spread ?? 0,
              visible: true,
              blendMode: "NORMAL",
            },
      );
  }
  if (n.isMask) live.isMask = true;
}

function place(live: Live, n: FigmaNode, inFlow: boolean) {
  if (inFlow && n.layoutPositioning !== "ABSOLUTE") return;
  const t = n.relativeTransform;
  if (t) live.relativeTransform = [[...t[0]], [...t[1]]];
}

function layout(live: Live, n: FigmaNode) {
  if (n.layoutMode !== "HORIZONTAL" && n.layoutMode !== "VERTICAL") return;
  live.layoutMode = n.layoutMode;
  for (const k of [
    "itemSpacing",
    "paddingTop",
    "paddingRight",
    "paddingBottom",
    "paddingLeft",
    "primaryAxisAlignItems",
    "counterAxisAlignItems",
    "layoutWrap",
    "counterAxisSpacing",
  ] as const)
    if (n[k] !== undefined) live[k] = n[k];
}

/** Sizing, which Figma takes only once the layer is inside its auto-layout parent. */
function sizing(live: Live, n: FigmaNode, inFlow: boolean, ctx: Ctx) {
  const auto = n.layoutMode === "HORIZONTAL" || n.layoutMode === "VERTICAL" || n.type === "TEXT";
  for (const [k, v] of [
    ["layoutSizingHorizontal", n.layoutSizingHorizontal],
    ["layoutSizingVertical", n.layoutSizingVertical],
  ] as const) {
    if (!v || v === "FIXED") continue;
    if ((v === "HUG" && !auto) || (v === "FILL" && !inFlow)) continue;
    try {
      live[k] = v;
    } catch {
      warnOf(ctx, "sizes Figma refused to hug or fill: kept fixed");
    }
  }
  if (inFlow && n.layoutPositioning === "ABSOLUTE") live.layoutPositioning = "ABSOLUTE";
  for (const k of ["minWidth", "maxWidth", "minHeight", "maxHeight"] as const)
    if (typeof n[k] === "number") live[k] = n[k];
}

function bind(ctx: Ctx, live: Live, n: FigmaNode) {
  for (const [field, a] of Object.entries(n.boundVariables ?? {})) {
    const v =
      !Array.isArray(a) && typeof a === "object" && "id" in a ? ctx.vars.get(String(a.id)) : undefined;
    if (!v) continue;
    const fields =
      field === "topLeftRadius"
        ? ["topLeftRadius", "topRightRadius", "bottomLeftRadius", "bottomRightRadius"]
        : [field];
    try {
      for (const f of fields) live.setBoundVariable?.(f, v);
    } catch {
      warnOf(ctx, `variables Figma will not bind to ${field}: the value is kept`);
    }
  }
  for (const [cid, mid] of Object.entries(n.explicitVariableModes ?? {})) {
    const coll = ctx.collections.get(cid);
    const mode = ctx.modes.get(mid);
    if (coll && mode) live.setExplicitVariableModeForCollection?.(coll, mode);
  }
}

async function font(ctx: Ctx, family: string, style: string): Promise<Font> {
  const key = `${family}|${style}`;
  const known = ctx.fonts.get(key);
  if (known) return known;
  let f: Font = { family, style };
  try {
    await ctx.api.loadFontAsync(f);
  } catch {
    // one line per family, counted by the styles that were missing
    const shown = family.replace(/[\p{C}\p{Z}\s]+/gu, " ").slice(0, 100);
    warnOf(ctx, `font "${shown}" is not available in Figma: Inter is used`);
    f = { family: "Inter", style: style.includes("Italic") ? "Italic" : "Regular" };
    try {
      await ctx.api.loadFontAsync(f);
    } catch {
      f = { family: "Inter", style: "Regular" };
      await ctx.api.loadFontAsync(f);
    }
  }
  ctx.fonts.set(key, f);
  return f;
}

async function text(ctx: Ctx, live: Live, n: FigmaNode) {
  const s = n.style ?? {};
  const f = await font(
    ctx,
    s.fontFamily ?? "Inter",
    s.fontStyle ?? styleName(s.fontWeight, s.italic === true),
  );
  live.fontName = f;
  live.characters = n.characters ?? "";
  if (s.fontSize) live.fontSize = s.fontSize;
  if (s.lineHeightUnit === "PIXELS" && s.lineHeightPx)
    live.lineHeight = { unit: "PIXELS", value: s.lineHeightPx };
  else if (s.lineHeightUnit === "FONT_SIZE_%" && s.lineHeightPercentFontSize)
    live.lineHeight = { unit: "PERCENT", value: s.lineHeightPercentFontSize };
  if (s.letterSpacing) live.letterSpacing = { unit: "PIXELS", value: s.letterSpacing };
  if (s.textAlignHorizontal) live.textAlignHorizontal = s.textAlignHorizontal;
  if (s.textAutoResize) live.textAutoResize = s.textAutoResize;
  if (s.textDecoration && s.textDecoration !== "NONE") live.textDecoration = s.textDecoration;
  const marks = n.characterStyleOverrides ?? [];
  const table = n.styleOverrideTable ?? {};
  for (let i = 0; i < marks.length; ) {
    const m = marks[i] ?? 0;
    let j = i + 1;
    while (j < marks.length && marks[j] === m) j++;
    // biome-ignore lint/suspicious/noPrototypeBuiltins: Figma's sandbox may lack Object.hasOwn
    const o = Object.prototype.hasOwnProperty.call(table, String(m)) ? table[String(m)] : undefined;
    if (m && o) {
      if (o.fontSize) live.setRangeFontSize?.(i, j, o.fontSize);
      if (o.fontFamily || o.fontWeight || o.italic)
        live.setRangeFontName?.(
          i,
          j,
          await font(
            ctx,
            o.fontFamily ?? f.family,
            o.fontStyle ?? styleName(o.fontWeight ?? s.fontWeight, o.italic ?? s.italic === true),
          ),
        );
      if (o.fills) live.setRangeFills?.(i, j, livePaints(ctx, o.fills));
      if (o.textDecoration) live.setRangeTextDecoration?.(i, j, o.textDecoration);
      if (o.hyperlink?.url) live.setRangeHyperlink?.(i, j, { type: "URL", value: o.hyperlink.url });
    }
    i = j;
  }
}

/** A path as a vector: Figma's own SVG import reads every path command Klein's paths may hold. */
function vector(ctx: Ctx, n: FigmaNode, parent: Live): Live | undefined {
  const { w, h } = size(n);
  const paths = (n.fillGeometry ?? []).map((g) => g.path).join(" ");
  if (!paths || !/^[MmLlHhVvCcSsQqTtAaZz0-9eE+\-.,\s]*$/.test(paths)) {
    warnOf(ctx, "vectors without path data: left out");
    return;
  }
  const rule = n.fillGeometry?.some((g) => g.windingRule === "EVENODD") ? ` fill-rule="evenodd"` : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><path d="${paths}"${rule} fill="#000"/></svg>`;
  const frame = ctx.api.createNodeFromSvg(svg);
  const made = frame.children?.[0];
  if (!made) {
    frame.remove?.();
    return;
  }
  parent.appendChild?.(made);
  frame.remove?.();
  return made;
}

const SKIP = new Set(["SLICE", "STICKY", "CONNECTOR", "WIDGET", "EMBED"]);

/** One layer and what is inside it, into `parent`. */
async function make(
  ctx: Ctx,
  n: FigmaNode,
  parent: Live,
  inFlow: boolean,
  depth: number,
): Promise<Live | undefined> {
  if (depth > 60) throw new Error("the file is more than 60 levels deep");
  if (++ctx.made > 50_000) throw new Error("the file holds more than 50,000 layers");
  if (SKIP.has(n.type)) return;
  const api = ctx.api;
  if (n.type === "COMPONENT_SET") return componentSet(ctx, n, parent, depth);
  if (n.type === "INSTANCE") {
    const main = ctx.byJsonId.get(n.componentId ?? "");
    if (main?.createInstance) return instance(ctx, n, main, parent, inFlow);
    warnOf(ctx, "instances whose component is not in the file: made as frames");
  }
  if (n.type === "GROUP" || n.type === "BOOLEAN_OPERATION") {
    if (n.type === "BOOLEAN_OPERATION") warnOf(ctx, "boolean operations: made as groups of their layers");
    const kids: Live[] = [];
    for (const c of n.children ?? []) {
      const k = await make(ctx, c, parent, false, depth + 1);
      if (k) kids.push(k);
    }
    if (!kids.length) return;
    const g = api.group(kids, parent);
    g.name = n.name ?? "Group";
    look(ctx, g, n);
    ctx.byJsonId.set(n.id, g);
    return g;
  }
  let live: Live | undefined;
  switch (n.type) {
    case "FRAME":
    case "SECTION":
    case "INSTANCE":
      live = api.createFrame();
      break;
    case "COMPONENT":
      live = api.createComponent();
      break;
    case "RECTANGLE":
      live = api.createRectangle();
      break;
    case "ELLIPSE":
      live = api.createEllipse();
      break;
    case "LINE":
      live = api.createLine();
      break;
    case "TEXT":
      live = api.createText();
      break;
    case "VECTOR":
    case "STAR":
    case "REGULAR_POLYGON":
      live = vector(ctx, n, parent);
      break;
    default:
      warnOf(ctx, `layers of type ${n.type}: left out`);
      return;
  }
  if (!live) return;
  if (n.type !== "VECTOR" && n.type !== "STAR" && n.type !== "REGULAR_POLYGON") parent.appendChild?.(live);
  live.name = n.name ?? n.type;
  ctx.byJsonId.set(n.id, live);
  const { w, h } = size(n);
  if (n.type === "LINE") live.resize?.(w, 0);
  else if (n.type !== "TEXT" || n.style?.textAutoResize !== "WIDTH_AND_HEIGHT")
    live.resize?.(w, Math.max(0.01, h));
  place(live, n, inFlow);
  if (n.type === "TEXT") await text(ctx, live, n);
  look(ctx, live, n);
  if (n.clipsContent !== undefined && (n.type === "FRAME" || n.type === "COMPONENT"))
    live.clipsContent = n.clipsContent;
  layout(live, n);
  if (n.constraints && !inFlow) live.constraints = n.constraints;
  const flow = n.layoutMode === "HORIZONTAL" || n.layoutMode === "VERTICAL";
  for (const c of n.children ?? []) await make(ctx, c, live, flow, depth + 1);
  sizing(live, n, inFlow, ctx);
  bind(ctx, live, n);
  if (n.type === "COMPONENT") properties(ctx, live, n);
  return live;
}

/** A component's text and boolean properties, and the layers that use them. */
function properties(ctx: Ctx, live: Live, n: FigmaNode) {
  for (const [key, def] of Object.entries(n.componentPropertyDefinitions ?? {})) {
    if (def.type === "VARIANT" || def.type === "INSTANCE_SWAP" || def.defaultValue === undefined) continue;
    try {
      const made = live.addComponentProperty?.(key.replace(/#.*$/, ""), def.type, def.defaultValue);
      if (made) ctx.propKeys.set(key, made);
    } catch {
      warnOf(ctx, "component properties Figma refused: left out");
    }
  }
  const stack = [...(n.children ?? [])];
  for (let c = stack.pop(); c; c = stack.pop()) {
    const refs = c.componentPropertyReferences;
    const target = ctx.byJsonId.get(c.id);
    if (refs && target) {
      const real: Record<string, string> = {};
      for (const [field, k] of Object.entries(refs)) {
        const made = ctx.propKeys.get(k);
        if (made) real[field] = made;
      }
      if (Object.keys(real).length) target.componentPropertyReferences = real;
    }
    stack.push(...(c.children ?? []));
  }
}

async function componentSet(ctx: Ctx, n: FigmaNode, parent: Live, depth: number) {
  const members: Live[] = [];
  for (const c of n.children ?? []) {
    if (c.type !== "COMPONENT") continue;
    // the set's text and boolean properties belong to each member until they are combined
    const m = await make(
      ctx,
      { ...c, componentPropertyDefinitions: n.componentPropertyDefinitions },
      parent,
      false,
      depth + 1,
    );
    if (m) members.push(m);
  }
  if (!members.length) return;
  const set = ctx.api.combineAsVariants(members, parent);
  set.name = n.name ?? "Component set";
  place(set, n, false);
  ctx.byJsonId.set(n.id, set);
  return set;
}

/** The descendants of a live instance by the id of the component layer each copies. */
function copiesIn(live: Live): Map<string, Live> {
  const out = new Map<string, Live>();
  const stack = [...(live.children ?? [])];
  for (let c = stack.pop(); c; c = stack.pop()) {
    out.set(c.id.slice(c.id.lastIndexOf(";") + 1), c);
    stack.push(...(c.children ?? []));
  }
  return out;
}

/** An instance of a component made earlier, changed where the file's copy differs from the component. */
async function instance(ctx: Ctx, n: FigmaNode, main: Live, parent: Live, inFlow: boolean) {
  const live = main.createInstance?.();
  if (!live) return;
  parent.appendChild?.(live);
  live.name = n.name ?? "Instance";
  ctx.byJsonId.set(n.id, live);
  place(live, n, inFlow);
  const copies = copiesIn(live);
  const jsonMain = findJson(ctx.file, n.componentId ?? "");
  const differs = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);
  const apply = async (target: Live, mine: FigmaNode, theirs: FigmaNode | undefined) => {
    const changed: FigmaNode = { id: mine.id, type: mine.type };
    for (const k of [
      "visible",
      "opacity",
      "fills",
      "strokes",
      "strokeWeight",
      "cornerRadius",
      "effects",
    ] as const)
      if (differs(mine[k], theirs?.[k]))
        (changed as Record<string, unknown>)[k] = mine[k] ?? (k === "visible" ? true : undefined);
    look(ctx, target, changed);
    if (mine.type === "TEXT" && mine.characters !== undefined && mine.characters !== theirs?.characters) {
      const f = target.fontName;
      if (f && typeof f === "object" && "family" in f) await ctx.api.loadFontAsync(f as Font);
      target.characters = mine.characters;
    }
  };
  const walk = async (mine: FigmaNode, theirs: FigmaNode | undefined) => {
    for (const c of mine.children ?? []) {
      const src = c.id.slice(c.id.lastIndexOf(";") + 1);
      const made = ctx.byJsonId.get(src);
      const target = made ? copies.get(made.id) : undefined;
      const twin = theirs?.children?.find((t) => t.id.slice(t.id.lastIndexOf(";") + 1) === src);
      if (target) await apply(target, c, twin);
      await walk(c, twin);
    }
  };
  if (jsonMain) await apply(live, { ...n, type: "FRAME" }, jsonMain);
  await walk(n, jsonMain);
  const values: Record<string, string | boolean> = {};
  for (const [k, v] of Object.entries(n.componentProperties ?? {})) {
    if (v.type === "VARIANT") continue;
    const real = ctx.propKeys.get(k);
    if (real) values[real] = v.value;
  }
  if (Object.keys(values).length) live.setProperties?.(values);
  sizing(live, n, inFlow, ctx);
  return live;
}

function findJson(file: FigmaFile, id: string): FigmaNode | undefined {
  const stack = [...(file.document?.children ?? [])];
  for (let n = stack.pop(); n; n = stack.pop()) {
    if (n.id === id) return n;
    stack.push(...(n.children ?? []));
  }
}

/** Builds every page of `file` as a new Figma page. */
export async function buildFile(
  file: FigmaFile,
  api: Api,
): Promise<{ pages: Live[]; warnings: string[]; layers: number }> {
  const ctx: Ctx = {
    api,
    file,
    warn: new Map(),
    byJsonId: new Map(),
    propKeys: new Map(),
    vars: new Map(),
    collections: new Map(),
    modes: new Map(),
    images: new Map(),
    fonts: new Map(),
    made: 0,
  };
  if (file.variables) makeVariables(ctx, file.variables);
  if (Object.keys(file.styles ?? {}).length)
    warnOf(ctx, "text and effect styles: applied as plain values, not as styles");
  const pages: Live[] = [];
  for (const canvas of file.document?.children ?? []) {
    if (canvas.type !== "CANVAS") continue;
    const page = api.createPage();
    page.name = canvas.name ?? "Page";
    if (canvas.backgroundColor) page.backgrounds = [{ type: "SOLID", color: rgb(canvas.backgroundColor) }];
    // components first, so an instance on the page finds its component
    const kids = canvas.children ?? [];
    const first = kids.filter((k) => k.type === "COMPONENT" || k.type === "COMPONENT_SET");
    for (const n of [...first, ...kids.filter((k) => !first.includes(k))]) await make(ctx, n, page, false, 1);
    pages.push(page);
  }
  const links = (() => {
    let count = 0;
    const stack = [...(file.document?.children ?? [])];
    for (let n = stack.pop(); n; n = stack.pop()) {
      if (n.interactions?.length) count++;
      stack.push(...(n.children ?? []));
    }
    return count;
  })();
  if (links) ctx.warn.set("prototype links: not made; set them in the prototype panel", links);
  return { pages, warnings: [...ctx.warn].map(([m, k]) => (k > 1 ? `${m} (${k})` : m)), layers: ctx.made };
}

const rgb = ({ r, g, b }: Rgba) => ({ r, g, b });
