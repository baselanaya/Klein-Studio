/**
 * A Klein document (the `.klein` file's JSON) in Figma's file shape (rest.ts), for the plugin to rebuild as Figma
 * layers. A pure function with no imports, so the plugin bundles it as it is. Instances and variants are written
 * out whole, as Figma's own files hold them; what Figma has no place for is listed in `warnings`.
 */
import type {
  FigmaEffect,
  FigmaFile,
  FigmaNode,
  FigmaPaint,
  FigmaVariables,
  Rgba,
  Transform,
} from "./rest.ts";

type Props = Record<string, unknown>;
type KNode = { id: string; kind: string; name: string; parent: string | null; order: string; props: Props };
export type Boxes = ReadonlyMap<string, { w: number; h: number }>;

const rec = (v: unknown): Props =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Props) : {};
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
// biome-ignore lint/suspicious/noPrototypeBuiltins: the plugin bundles this file, and Figma's sandbox may lack Object.hasOwn
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const own = (r: unknown, k: string): unknown => {
  const o = rec(r);
  return has(o, k) && k !== "__proto__" ? o[k] : undefined;
};
const lastOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** #RRGGBB or #RRGGBBAA as Figma's 0..1 channels. */
export function rgbaOf(hex: unknown): Rgba | undefined {
  if (typeof hex !== "string" || !/^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(hex)) return;
  const c = (i: number) => Math.round((Number.parseInt(hex.slice(i, i + 2), 16) / 255) * 1e4) / 1e4;
  return { r: c(1), g: c(3), b: c(5), a: hex.length === 9 ? c(7) : 1 };
}

const TEXT_DEFAULTS = { font: "Hanken Grotesk", size: 16, weight: 400, lineHeight: 1.3, letterSpacing: 0 };
const NOT_FIGMA: Record<string, string> = {
  scene: "scenes and their motion have no Figma equivalent: left out",
  block: "motion blocks have no Figma equivalent: left out",
  audio: "sounds have no Figma equivalent: left out",
  stage: "the 3D stage has no Figma equivalent: left out",
  video: "video clips: drawn as empty rectangles",
  comment: "comments: left out",
  font: "font files: not sent; Figma uses its own fonts",
};
const BLEND = new Set([
  "multiply",
  "screen",
  "overlay",
  "darken",
  "lighten",
  "color-dodge",
  "color-burn",
  "hard-light",
  "soft-light",
  "difference",
  "exclusion",
  "hue",
  "saturation",
  "color",
  "luminosity",
]);
const MAIN: Record<string, string> = {
  start: "MIN",
  center: "CENTER",
  end: "MAX",
  "space-between": "SPACE_BETWEEN",
};
const CROSS: Record<string, string> = { start: "MIN", center: "CENTER", end: "MAX", baseline: "BASELINE" };
const H: Record<string, string> = {
  left: "LEFT",
  right: "RIGHT",
  center: "CENTER",
  stretch: "LEFT_RIGHT",
  scale: "SCALE",
};
const V: Record<string, string> = {
  top: "TOP",
  bottom: "BOTTOM",
  center: "CENTER",
  stretch: "TOP_BOTTOM",
  scale: "SCALE",
};
const SCALE: Record<string, FigmaPaint["scaleMode"]> = { cover: "FILL", contain: "FIT", stretch: "STRETCH" };
/** Klein's bind paths by the Figma field a variable binds. */
const BOUND: Record<string, string> = {
  gap: "itemSpacing",
  "padding[0]": "paddingTop",
  "padding[1]": "paddingRight",
  "padding[2]": "paddingBottom",
  "padding[3]": "paddingLeft",
  radius: "topLeftRadius",
  opacity: "opacity",
  strokeWidth: "strokeWeight",
  w: "width",
  h: "height",
  minW: "minWidth",
  maxW: "maxWidth",
  minH: "minHeight",
  maxH: "maxHeight",
  content: "characters",
  size: "fontSize",
  weight: "fontWeight",
  letterSpacing: "letterSpacing",
};

class Warnings {
  private counts = new Map<string, number>();
  add(kind: string) {
    this.counts.set(kind, (this.counts.get(kind) ?? 0) + 1);
  }
  lines() {
    return [...this.counts].map(([k, n]) => (n > 1 ? `${k} (${n})` : k));
  }
}

/** The Klein file's nodes, read as untrusted JSON: what is not a node is skipped. */
function nodesOf(file: unknown): KNode[] {
  const f = rec(file);
  if (f.format !== "klein" || !Array.isArray(f.nodes)) throw new Error("not a Klein document");
  if (f.nodes.length > 50_000) throw new Error("a Klein document holds at most 50,000 nodes");
  return f.nodes
    .map((n) => rec(n))
    .filter(
      (n) =>
        typeof n.id === "string" &&
        typeof n.kind === "string" &&
        (typeof n.parent === "string" || n.parent === null) &&
        typeof n.order === "string",
    )
    .map((n) => ({
      id: n.id as string,
      kind: n.kind as string,
      name: typeof n.name === "string" ? n.name.slice(0, 200) : (n.kind as string),
      parent: n.parent as string | null,
      order: n.order as string,
      props: rec(n.props),
    }));
}

export type ToFigmaOptions = {
  /** Only this node (a page, frame or component) and what is inside it. */
  node?: string;
  /** Laid-out sizes by node id, for sizes that hug or fill; `klein export figma` passes them. */
  boxes?: Boxes;
  /** Image bytes by asset hash, base64, written into the file's `images`. */
  images?: Readonly<Record<string, string>>;
};

export function toFigma(file: unknown, opts: ToFigmaOptions = {}): { file: FigmaFile; warnings: string[] } {
  const nodes = nodesOf(file);
  const warn = new Warnings();
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const kids = new Map<string, KNode[]>();
  for (const n of nodes) {
    if (n.parent === null) continue;
    const at = kids.get(n.parent);
    if (at) at.push(n);
    else kids.set(n.parent, [n]);
  }
  for (const k of kids.values())
    k.sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : a.id < b.id ? -1 : 1));
  const childrenOf = (id: string) => kids.get(id) ?? [];
  const root = nodes.find((n) => n.kind === "document" && n.parent === null);
  if (!root) throw new Error("the Klein document has no root");

  // --- variables ------------------------------------------------------------------------------------------------
  const variables: FigmaVariables = { variables: {}, variableCollections: {} };
  const modeIds = new Map<string, Map<string, string>>(); // collection id → mode name → mode id
  for (const c of childrenOf(root.id).filter((n) => n.kind === "collection")) {
    const modes = list<string>(c.props.modes).filter((m) => typeof m === "string");
    const names = modes.length ? modes : ["Default"];
    const ids = new Map(names.map((m, i) => [m, `${c.id}:${i}`]));
    modeIds.set(c.id, ids);
    (variables.variableCollections as Record<string, unknown>)[c.id] = {
      id: c.id,
      name: c.name,
      modes: names.map((m) => ({ modeId: ids.get(m), name: m })),
      defaultModeId: ids.get(names[0] as string),
    };
    for (const v of childrenOf(c.id).filter((n) => n.kind === "variable")) {
      const value = (x: unknown) => {
        const a = rec(x);
        if (typeof a.alias === "string") return { type: "VARIABLE_ALIAS", id: a.alias };
        return rgbaOf(x) ?? x;
      };
      const base = v.props.value;
      // an alias has no type of its own: a plain value in another mode, or the variable it names, gives it
      let typed: unknown = [base, ...Object.values(rec(v.props.values))].find(
        (x) => typeof rec(x).alias !== "string",
      );
      for (
        let hop = 0, a = rec(base).alias;
        typed === undefined && typeof a === "string" && hop < 16;
        hop++
      ) {
        const target = byId.get(a)?.props.value;
        if (typeof rec(target).alias === "string") a = rec(target).alias;
        else typed = target;
      }
      const type = rgbaOf(typed) ? "COLOR" : typeof typed === "number" ? "FLOAT" : "STRING";
      const byMode: Record<string, unknown> = { [ids.get(names[0] as string) as string]: value(base) };
      for (const [m, x] of Object.entries(rec(v.props.values))) {
        const mid = ids.get(m);
        if (mid) byMode[mid] = value(x);
      }
      (variables.variables as Record<string, unknown>)[v.id] = {
        id: v.id,
        name: v.name,
        variableCollectionId: c.id,
        resolvedType: type,
        valuesByMode: byMode,
      };
    }
  }
  const hasVariables = Object.keys(variables.variables ?? {}).length > 0;

  // --- styles ---------------------------------------------------------------------------------------------------
  const styles: Record<string, { name: string; styleType: "TEXT" | "EFFECT" }> = {};
  for (const s of childrenOf(root.id).filter((n) => n.kind === "style")) {
    const text = ["font", "size", "weight", "lineHeight", "letterSpacing", "italic"].some(
      (k) => k in s.props,
    );
    styles[s.id] = { name: s.name, styleType: text ? "TEXT" : "EFFECT" };
  }

  // --- one node -------------------------------------------------------------------------------------------------
  const alias = (id: unknown) =>
    typeof id === "string" ? { type: "VARIABLE_ALIAS" as const, id } : undefined;
  const paintsOf = (raw: unknown, bind: Props, at: string, w: number, h: number): FigmaPaint[] => {
    const out: FigmaPaint[] = [];
    for (const [i, p] of list<Props>(raw).entries()) {
      const stops = () =>
        list<Props>(p.stops)
          .map((s) => ({ position: num(s.at) ?? 0, color: rgbaOf(s.color) }))
          .filter((s): s is { position: number; color: Rgba } => !!s.color);
      const v = alias(own(bind, `${at}[${i}].color`));
      if (p.kind === "solid") {
        const c = rgbaOf(p.color);
        if (!c) continue;
        const { a = 1, ...rgb } = c;
        out.push({
          type: "SOLID",
          color: { ...rgb, a: 1 },
          ...(a < 1 ? { opacity: a } : {}),
          ...(v ? { boundVariables: { color: v } } : {}),
        });
      } else if (p.kind === "linear") {
        const [fx = 0, fy = 0] = list<number>(p.from);
        const [tx = 1, ty = 0] = list<number>(p.to);
        // the third handle sets the gradient's width: perpendicular to its line, in pixels
        const dx = (tx - fx) * w;
        const dy = (ty - fy) * h;
        out.push({
          type: "GRADIENT_LINEAR",
          gradientHandlePositions: [
            { x: fx, y: fy },
            { x: tx, y: ty },
            { x: fx - dy / Math.max(w, 1), y: fy + dx / Math.max(h, 1) },
          ],
          gradientStops: stops(),
        });
      } else if (p.kind === "radial") {
        const [cx = 0.5, cy = 0.5] = list<number>(p.center);
        const r = (num(p.radius) ?? 0.5) * Math.max(w, h);
        out.push({
          type: "GRADIENT_RADIAL",
          gradientHandlePositions: [
            { x: cx, y: cy },
            { x: cx + r / Math.max(w, 1), y: cy },
            { x: cx, y: cy + r / Math.max(h, 1) },
          ],
          gradientStops: stops(),
        });
      } else if (p.kind === "image" && typeof p.asset === "string") {
        out.push({ type: "IMAGE", imageRef: p.asset, scaleMode: SCALE[String(p.fit)] ?? "FILL" });
      }
    }
    return out;
  };

  /** Figma's fields for a Klein node's props (its own, or as an instance or variant resolves them). */
  const convert = (
    kind: string,
    p: Props,
    id: string,
    name: string,
    place: { x: number; y: number },
    inFlow: boolean,
  ): FigmaNode | undefined => {
    const type =
      kind === "frame"
        ? "FRAME"
        : kind === "rect" || kind === "image" || kind === "video"
          ? "RECTANGLE"
          : kind === "ellipse"
            ? "ELLIPSE"
            : kind === "line"
              ? "LINE"
              : kind === "path"
                ? "VECTOR"
                : kind === "text"
                  ? "TEXT"
                  : kind === "group"
                    ? "GROUP"
                    : kind === "instance"
                      ? "INSTANCE"
                      : undefined;
    if (!type) return;
    const box = opts.boxes?.get(id);
    const sizeOf = (v: unknown, laid: number | undefined, fallback: number) =>
      typeof v === "number" ? v : (laid ?? fallback);
    const w = sizeOf(p.w ?? (kind === "text" ? "hug" : 100), box?.w, kind === "text" ? 100 : 100);
    const h =
      kind === "line"
        ? 0
        : sizeOf(p.h ?? (kind === "text" ? "hug" : 100), box?.h, kind === "text" ? 24 : 100);
    const deg = num(p.rotation) ?? 0;
    const rad = (deg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    // Klein turns a box about its centre, Figma about its top left
    const cx = place.x + w / 2;
    const cy = place.y + h / 2;
    const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
    const relativeTransform: Transform = [
      [r6(cos), r6(-sin), r6(cx - (w / 2) * cos + (h / 2) * sin)],
      [r6(sin), r6(cos), r6(cy - (w / 2) * sin - (h / 2) * cos)],
    ];
    const n: FigmaNode = { id, name, type, relativeTransform, size: { x: w, y: h } };
    if (p.visible === false) n.visible = false;
    if (num(p.opacity) !== undefined && (p.opacity as number) < 1) n.opacity = p.opacity as number;
    if (typeof p.blend === "string" && BLEND.has(p.blend))
      n.blendMode = p.blend.toUpperCase().replace(/-/g, "_");
    if (inFlow && p.absolute === true) n.layoutPositioning = "ABSOLUTE";
    const cons = rec(p.constraints);
    if (!inFlow && (cons.h || cons.v))
      n.constraints = { horizontal: H[String(cons.h)] ?? "LEFT", vertical: V[String(cons.v)] ?? "TOP" };
    const sizing = (v: unknown) => (v === "hug" ? "HUG" : v === "fill" ? "FILL" : "FIXED");
    if (kind !== "group" && kind !== "line") {
      n.layoutSizingHorizontal = sizing(p.w ?? (kind === "text" ? "hug" : 100)) as "HUG";
      n.layoutSizingVertical = sizing(p.h ?? (kind === "text" ? "hug" : 100)) as "HUG";
    }
    for (const [k, to] of [
      ["minW", "minWidth"],
      ["maxW", "maxWidth"],
      ["minH", "minHeight"],
      ["maxH", "maxHeight"],
    ] as const)
      if (num(p[k]) !== undefined) n[to] = p[k] as number;
    const bind = rec(p.bind);
    const boundVariables: Record<string, { type: "VARIABLE_ALIAS"; id: string }> = {};
    for (const [path, v] of Object.entries(bind)) {
      const field = has(BOUND, path) ? BOUND[path] : undefined;
      const a = alias(v);
      if (field && a) boundVariables[field] = a;
    }
    if (Object.keys(boundVariables).length) n.boundVariables = boundVariables;
    if (kind === "group") return n;

    const fills = paintsOf(
      p.fills ?? (kind === "text" ? [{ kind: "solid", color: "#000000" }] : []),
      bind,
      "fills",
      w,
      h,
    );
    n.fills = fills;
    if (kind === "text") {
      textOf(n, p);
      return n;
    }
    const lineDefault = kind === "line" ? [{ kind: "solid", color: "#000000" }] : [];
    n.strokes = paintsOf(p.strokes ?? lineDefault, bind, "strokes", w, h);
    const sides = list<number>(p.strokeWidths);
    if (sides.length === 4) {
      const [top = 0, right = 0, bottom = 0, left = 0] = sides;
      n.strokeAlign = "INSIDE";
      if (sides.every((s) => s === top)) n.strokeWeight = top;
      else {
        n.strokeWeight = Math.max(...sides);
        n.individualStrokeWeights = { top, right, bottom, left };
      }
    } else {
      n.strokeWeight = num(p.strokeWidth) ?? 1;
      n.strokeAlign = "CENTER";
    }
    if (p.strokeCap === "round" || p.strokeCap === "square") n.strokeCap = p.strokeCap.toUpperCase();
    if (p.strokeJoin === "round" || p.strokeJoin === "bevel")
      n.strokeJoin = p.strokeJoin.toUpperCase() as "ROUND";
    const dash = list<number>(p.strokeDash).filter((d) => num(d) !== undefined);
    if (dash.length) n.strokeDashes = dash;
    const effects: FigmaEffect[] = list<Props>(p.shadows).map((s) => ({
      type: "DROP_SHADOW",
      visible: true,
      color: rgbaOf(s.color) ?? { r: 0, g: 0, b: 0, a: 0.25 },
      offset: { x: num(s.x) ?? 0, y: num(s.y) ?? 0 },
      radius: num(s.blur) ?? 0,
      spread: 0,
      blendMode: "NORMAL",
    }));
    if (num(p.blur)) effects.push({ type: "LAYER_BLUR", visible: true, radius: p.blur as number });
    if (effects.length) n.effects = effects;
    if (typeof p.effectStyle === "string" && styles[p.effectStyle]) n.styles = { effect: p.effectStyle };
    if (num(p.radius)) n.cornerRadius = p.radius as number;
    if (p.mask === true) n.isMask = true;
    if (kind === "path") {
      const d = typeof p.d === "string" ? p.d : "";
      n.fillGeometry = d ? [{ path: d, windingRule: p.fillRule === "evenodd" ? "EVENODD" : "NONZERO" }] : [];
    }
    if (kind === "frame" || kind === "instance") {
      if (p.clip === true) n.clipsContent = true;
      if (p.layout === "row" || p.layout === "column") {
        n.layoutMode = p.layout === "row" ? "HORIZONTAL" : "VERTICAL";
        n.itemSpacing = num(p.gap) ?? 0;
        const [t = 0, r = 0, b = 0, l = 0] = list<number>(p.padding);
        Object.assign(n, { paddingTop: t, paddingRight: r, paddingBottom: b, paddingLeft: l });
        n.primaryAxisAlignItems = (MAIN[String(p.mainAlign)] ?? "MIN") as "MIN";
        n.counterAxisAlignItems = (CROSS[String(p.crossAlign)] ?? "MIN") as "MIN";
        if (p.wrap === true) {
          n.layoutWrap = "WRAP";
          n.counterAxisSpacing = num(p.gap) ?? 0;
        }
      }
      if (typeof p.mode === "string") {
        const picked: Record<string, string> = {};
        for (const [cid, ids] of modeIds) {
          const mid = ids.get(p.mode);
          if (mid) picked[cid] = mid;
        }
        if (Object.keys(picked).length) n.explicitVariableModes = picked;
      }
    }
    if (kind === "image" && typeof p.asset === "string")
      n.fills = [...fills, { type: "IMAGE", imageRef: p.asset, scaleMode: SCALE[String(p.fit)] ?? "FILL" }];
    return n;
  };

  const textOf = (n: FigmaNode, p: Props) => {
    const t: Props = { ...TEXT_DEFAULTS, ...p };
    const content = typeof p.content === "string" ? p.content : "";
    n.characters = content;
    const size = num(t.size) ?? 16;
    n.style = {
      fontFamily: typeof t.font === "string" ? t.font : TEXT_DEFAULTS.font,
      fontWeight: num(t.weight) ?? 400,
      fontSize: size,
      italic: t.italic === true,
      letterSpacing: num(t.letterSpacing) ?? 0,
      lineHeightUnit: "FONT_SIZE_%",
      lineHeightPercentFontSize: Math.round((num(t.lineHeight) ?? 1.3) * 1000) / 10,
      lineHeightPx: Math.round((num(t.lineHeight) ?? 1.3) * size * 100) / 100,
      textAlignHorizontal:
        (own({ center: "CENTER", right: "RIGHT" }, String(p.align)) as "CENTER" | undefined) ?? "LEFT",
      textAutoResize:
        p.w === undefined || p.w === "hug"
          ? "WIDTH_AND_HEIGHT"
          : p.h === undefined || p.h === "hug"
            ? "HEIGHT"
            : "NONE",
    };
    if (typeof p.textStyle === "string" && styles[p.textStyle]) n.styles = { text: p.textStyle };
    const runs = list<Props>(p.runs);
    if (!runs.length) return;
    const marks = Array.from({ length: content.length }, () => 0);
    const table: Record<string, Props> = {};
    for (const [i, r] of runs.entries()) {
      const start = Math.max(0, num(r.start) ?? 0);
      const end = Math.min(content.length, num(r.end) ?? 0);
      const o: Props = {};
      if (num(r.weight)) o.fontWeight = r.weight;
      if (num(r.size)) o.fontSize = r.size;
      if (typeof r.font === "string") o.fontFamily = r.font;
      if (r.italic === true) o.italic = true;
      if (r.underline === true) o.textDecoration = "UNDERLINE";
      const c = rgbaOf(r.color);
      if (c)
        o.fills = [
          { type: "SOLID", color: { ...c, a: 1 }, ...(c.a !== undefined && c.a < 1 ? { opacity: c.a } : {}) },
        ];
      if (typeof r.link === "string") o.hyperlink = { type: "URL", url: r.link };
      table[String(i + 1)] = o;
      for (let k = start; k < end; k++) marks[k] = i + 1;
    }
    let last = marks.length;
    while (last > 0 && marks[last - 1] === 0) last--;
    n.characterStyleOverrides = marks.slice(0, last);
    n.styleOverrideTable = table as NonNullable<FigmaNode["styleOverrideTable"]>;
  };

  // --- components, variants, instances --------------------------------------------------------------------------
  const components: NonNullable<FigmaFile["components"]> = {};
  const componentSets: NonNullable<FigmaFile["componentSets"]> = {};
  /** The Figma component of a Klein component for these axis values. */
  const memberOf = new Map<string, string>();
  /** A component's axes, as the core schema allows them: at most 8, each of at most 32 names. */
  const axesMemo = new Map<string, [string, string[]][]>();
  const axesOf = (c: KNode): [string, string[]][] => {
    const known = axesMemo.get(c.id);
    if (known) return known;
    const axes = Object.entries(rec(c.props.axes))
      .filter((e): e is [string, unknown[]] => e[0] !== "__proto__" && Array.isArray(e[1]) && e[1].length > 0)
      .map(
        ([a, v]) =>
          [a, v.filter((x): x is string => typeof x === "string").slice(0, 32)] as [string, string[]],
      )
      .filter(([, v]) => v.length > 0);
    const kept = axes.length <= 8 ? axes : [];
    if (!kept.length && axes.length)
      warn.add("components with more than 8 axes: written without their variants");
    axesMemo.set(c.id, kept);
    return kept;
  };
  const comboKey = (c: KNode, values: Record<string, string>) =>
    axesOf(c)
      .map(([a, vals]) => `${a}=${values[a] ?? vals[0]}`)
      .join(",");
  /** Variant layers for these values, lowest first: single axes in order, then combinations (resolve.ts's rule). */
  const layersFor = (c: KNode, values: Record<string, string>): Props[] => {
    const axes = axesOf(c).map(([a]) => a);
    const hits: { rank: number; order: number; props: Props }[] = [];
    for (const [key, props] of Object.entries(rec(c.props.variants))) {
      const pairs = key.split(",").map((s) => s.split("="));
      if (!pairs.every(([a, v]) => a !== undefined && values[a] === v)) continue;
      hits.push({ rank: pairs.length, order: axes.indexOf(pairs[0]?.[0] ?? ""), props: rec(props) });
    }
    return hits.sort((a, b) => a.rank - b.rank || a.order - b.order).map((h) => h.props);
  };
  const propertyOverrides = (c: KNode, values: unknown): Props => {
    const out: Props = {};
    for (const [name, v] of Object.entries(rec(values))) {
      const def = rec(own(c.props.properties, name));
      const prop = { text: "content", boolean: "visible", swap: "swapTo" }[String(def.type)];
      if (prop && typeof def.node === "string") out[`o:${def.node}:${prop}`] = v;
    }
    return out;
  };
  const DEFINING = new Set(["x", "y", "component", "axes", "variants", "properties", "slot"]);
  let depthGuard = 0;

  /**
   * A Klein subtree as Figma layers. `over` holds what an instance or variant changes (`o:<path>:<prop>` keys and
   * the root's own props); `prefix` makes the copy's ids ("I<instance>;" as Figma writes them).
   */
  const subtree = (
    n: KNode,
    p: Props,
    figmaId: string,
    place: { x: number; y: number },
    inFlow: boolean,
    over: Map<string, Props>,
    path: string,
    prefix: string,
  ): FigmaNode | undefined => {
    if (++depthGuard > 200_000) throw new Error("the document expands past 200,000 layers");
    if (has(NOT_FIGMA, n.kind)) {
      warn.add(NOT_FIGMA[n.kind] as string);
      if (n.kind !== "video") return;
    }
    if (n.kind === "instance") return instanceOf(n, p, figmaId, place, inFlow, over, path);
    const node = convert(n.kind, p, figmaId, n.name, place, inFlow);
    if (!node) return;
    if (p.component === true && !prefix) {
      node.type = "COMPONENT";
      components[figmaId] = { key: figmaId, name: n.name };
      defineProps(n, node);
    }
    if (n.kind === "video") return node;
    const flow = p.layout === "row" || p.layout === "column";
    const children: FigmaNode[] = [];
    for (const c of childrenOf(n.id)) {
      const cpath = path ? `${path}/${c.id}` : c.id;
      const cp = { ...c.props, ...over.get(cpath) };
      // a group's layers are placed in its container's space, a frame's in its own
      const origin = n.kind === "group" ? place : { x: 0, y: 0 };
      const pos = { x: origin.x + (num(cp.x) ?? 0), y: origin.y + (num(cp.y) ?? 0) };
      const out = subtree(c, cp, `${prefix}${c.id}`, pos, flow && n.kind !== "group", over, cpath, prefix);
      if (out) children.push(out);
    }
    if (n.kind === "group" && !children.length) return;
    if (
      n.kind !== "text" &&
      n.kind !== "path" &&
      n.kind !== "rect" &&
      n.kind !== "ellipse" &&
      n.kind !== "line"
    )
      node.children = children;
    return node;
  };

  /** A component's text and boolean properties as Figma's definitions and references. */
  const defineProps = (c: KNode, node: FigmaNode) => {
    const defs: NonNullable<FigmaNode["componentPropertyDefinitions"]> = {};
    for (const [name, raw] of Object.entries(rec(c.props.properties))) {
      const def = rec(raw);
      const type = { text: "TEXT", boolean: "BOOLEAN", swap: "INSTANCE_SWAP" }[String(def.type)] as
        | "TEXT"
        | undefined;
      if (!type || typeof def.node !== "string") continue;
      const target = byId.get(lastOf(def.node));
      defs[`${name}#0`] = {
        type,
        defaultValue:
          type === "TEXT"
            ? String(target?.props.content ?? "")
            : type === "BOOLEAN"
              ? target?.props.visible !== false
              : "",
      };
    }
    if (Object.keys(defs).length) node.componentPropertyDefinitions = defs;
  };
  const refsOf = (c: KNode, node: FigmaNode, prefix: string, suffix = "") => {
    for (const [name, raw] of Object.entries(rec(c.props.properties))) {
      const def = rec(raw);
      const field = { text: "characters", boolean: "visible", swap: "mainComponent" }[String(def.type)];
      if (!field || typeof def.node !== "string") continue;
      const want = `${prefix}${lastOf(def.node)}${suffix}`;
      const stack = [node];
      for (let x = stack.pop(); x; x = stack.pop()) {
        if (x.id === want)
          x.componentPropertyReferences = { ...x.componentPropertyReferences, [field]: `${name}#0` };
        stack.push(...(x.children ?? []));
      }
    }
  };

  /** `o:<path>:<prop>` keys as a map from path to props, after variant layers, properties and own props. */
  const overridesOf = (props: Props): { root: Props; over: Map<string, Props> } => {
    const root: Props = {};
    const over = new Map<string, Props>();
    for (const [k, v] of Object.entries(props)) {
      const m = /^o:([a-z][a-z0-9_]*(?:\/[a-z][a-z0-9_]*)*):([A-Za-z]+)$/.exec(k);
      if (m) over.set(m[1] as string, { ...over.get(m[1] as string), [m[2] as string]: v });
      else root[k] = v;
    }
    return { root, over };
  };

  const instanceOf = (
    n: KNode,
    p: Props,
    figmaId: string,
    place: { x: number; y: number },
    inFlow: boolean,
    outer: Map<string, Props>,
    path: string,
  ): FigmaNode | undefined => {
    const c = byId.get(String(p.component));
    if (c?.kind !== "frame" || c.props.component !== true) {
      warn.add("instances whose component is gone: left out");
      return;
    }
    const values: Record<string, string> = {};
    for (const [a, vals] of axesOf(c)) {
      const want = own(p.variant, a);
      values[a] = typeof want === "string" && vals.includes(want) ? want : (vals[0] as string);
    }
    // what reaches inside from an instance this one is in: "o:<this>/<rest>" keys
    const deeper: Props = {};
    for (const [opath, props] of outer)
      if (path && opath.startsWith(`${path}/`))
        for (const [k, v] of Object.entries(props)) deeper[`o:${opath.slice(path.length + 1)}:${k}`] = v;
    const merged = [...layersFor(c, values), propertyOverrides(c, p.properties), p, deeper].reduce<Props>(
      (a, b) => Object.assign(a, b),
      {},
    );
    const { root, over } = overridesOf(merged);
    const shared: Props = {};
    for (const [k, v] of Object.entries(c.props)) if (!DEFINING.has(k)) shared[k] = v;
    const look: Props = { ...shared };
    for (const [k, v] of Object.entries(root))
      if (k !== "component" && k !== "variant" && k !== "properties" && !k.startsWith("o:")) look[k] = v;
    look.x = p.x;
    look.y = p.y;
    for (const [k, v] of Object.entries(look)) if (v === undefined) delete look[k];
    const copy = subtree(
      { ...c, kind: "frame" },
      { ...look, component: false },
      figmaId,
      place,
      inFlow,
      over,
      "",
      `I${figmaId.replace(/^I/, "")};`,
    );
    if (!copy) return;
    copy.type = "INSTANCE";
    copy.name = n.name;
    copy.componentId = memberOf.get(`${c.id}|${comboKey(c, values)}`) ?? c.id;
    // the copy's layers name the layers of the variant it shows, as Figma's do
    const suffix = copy.componentId.slice(c.id.length);
    if (suffix) suffixed(copy, suffix);
    const props: NonNullable<FigmaNode["componentProperties"]> = {};
    for (const [a, v] of Object.entries(values)) props[a] = { type: "VARIANT", value: v };
    for (const [name, v] of Object.entries(rec(p.properties))) {
      const def = rec(own(c.props.properties, name));
      const type = { text: "TEXT", boolean: "BOOLEAN", swap: "INSTANCE_SWAP" }[String(def.type)] as
        | "TEXT"
        | undefined;
      if (type && (typeof v === "string" || typeof v === "boolean")) props[`${name}#0`] = { type, value: v };
    }
    if (Object.keys(props).length) copy.componentProperties = props;
    refsOf(c, copy, `I${figmaId.replace(/^I/, "")};`, suffix);
    return copy;
  };

  /** A component with axes as a component set: one component per combination, the base first. */
  /**
   * A variant member's layer ids, or an instance copy's, with the member's suffix after them. Inside a nested
   * instance the ids name its own component's layers, so only their "I<instance>;" prefix follows the rename.
   */
  const suffixed = (node: FigmaNode, suffix: string) => {
    const walk = (x: FigmaNode, renamed: [string, string][]) => {
      for (const ch of x.children ?? []) {
        const before = ch.id;
        const outer = renamed.find(([from]) => ch.id.startsWith(`I${from};`));
        ch.id = outer ? `I${outer[1]};${ch.id.slice(outer[0].length + 2)}` : `${ch.id}${suffix}`;
        const inner: [string, string][] =
          ch.type === "INSTANCE"
            ? [...renamed, [before.replace(/^I/, ""), ch.id.replace(/^I/, "")]]
            : renamed;
        walk(ch, inner);
      }
    };
    walk(node, []);
  };
  const setOf = (c: KNode, place: { x: number; y: number }): FigmaNode | undefined => {
    const axes = axesOf(c);
    // capped as it grows: a full product of many axes would not fit in memory
    const combos: Record<string, string>[] = axes.reduce<Record<string, string>[]>(
      (acc, [a, vals]) => acc.flatMap((x) => vals.map((v) => ({ ...x, [a]: v }))).slice(0, 65),
      [{}],
    );
    if (combos.length > 64)
      warn.add("components with more than 64 variant combinations: the first 64 are written");
    const w = num(c.props.w) ?? opts.boxes?.get(c.id)?.w ?? 160;
    const h = num(c.props.h) ?? opts.boxes?.get(c.id)?.h ?? 60;
    const members: FigmaNode[] = [];
    for (const [i, values] of combos.slice(0, 64).entries()) {
      const merged = layersFor(c, values).reduce<Props>((a, b) => Object.assign(a, b), {});
      const { root, over } = overridesOf(merged);
      const look: Props = { ...c.props, ...root, x: (i % 4) * (w + 40), y: Math.floor(i / 4) * (h + 40) };
      delete look.axes;
      delete look.variants;
      const key = comboKey(c, values);
      const id = i ? `${c.id}~${i}` : c.id;
      // a member's layers need ids of their own: the base keeps the Klein ids
      const suffix = i ? `~${i}` : "";
      const node = subtree(c, look, id, { x: look.x as number, y: look.y as number }, false, over, "", "");
      if (!node) continue;
      if (suffix) suffixed(node, suffix);
      node.type = "COMPONENT";
      node.name = key.replace(/=/g, "=").split(",").join(", ");
      components[id] = { key: id, name: node.name, componentSetId: `${c.id}~set` };
      memberOf.set(`${c.id}|${key}`, id);
      refsOf(c, node, "", suffix);
      members.push(node);
    }
    const defs: NonNullable<FigmaNode["componentPropertyDefinitions"]> = {};
    for (const [a, vals] of axes)
      defs[a] = { type: "VARIANT", defaultValue: vals[0] as string, variantOptions: vals };
    Object.assign(defs, members[0]?.componentPropertyDefinitions ?? {});
    for (const m of members) delete m.componentPropertyDefinitions;
    componentSets[`${c.id}~set`] = { key: `${c.id}~set`, name: c.name };
    return {
      id: `${c.id}~set`,
      name: c.name,
      type: "COMPONENT_SET",
      relativeTransform: [
        [1, 0, place.x],
        [0, 1, place.y],
      ],
      size: { x: Math.min(4, members.length) * (w + 40), y: Math.ceil(members.length / 4) * (h + 40) },
      componentPropertyDefinitions: defs,
      fills: [],
      children: members,
    };
  };

  // --- pages ----------------------------------------------------------------------------------------------------
  const pages: FigmaNode[] = [];
  const start = opts.node ? byId.get(opts.node) : undefined;
  if (opts.node && !start) throw new Error(`node "${opts.node}" is not in the document`);
  const startPage = (() => {
    let n = start;
    while (n && n.kind !== "page") n = n.parent === null ? undefined : byId.get(n.parent);
    return n;
  })();
  // components first: an instance names the component set member of its variant
  const order = (ns: KNode[]) => [
    ...ns.filter((n) => n.kind === "frame" && n.props.component === true),
    ...ns.filter((n) => !(n.kind === "frame" && n.props.component === true)),
  ];
  for (const page of childrenOf(root.id)) {
    if (has(NOT_FIGMA, page.kind)) {
      warn.add(NOT_FIGMA[page.kind] as string);
      continue;
    }
    if (page.kind !== "page") continue;
    if (startPage && page !== startPage) continue;
    const layers = start && start !== startPage ? [start] : childrenOf(page.id);
    const out: { at: number; node: FigmaNode }[] = [];
    const ordered = order(layers);
    for (const n of ordered) {
      const place = { x: num(n.props.x) ?? 0, y: num(n.props.y) ?? 0 };
      const made =
        n.kind === "frame" && n.props.component === true && axesOf(n).length
          ? setOf(n, place)
          : subtree(n, n.props, n.id, place, false, new Map(), "", "");
      if (made) out.push({ at: layers.indexOf(n), node: made });
    }
    const bg = rgbaOf(page.props.background);
    pages.push({
      id: page.id,
      name: page.name,
      type: "CANVAS",
      ...(bg ? { backgroundColor: bg } : {}),
      children: out.sort((a, b) => a.at - b.at).map((o) => o.node),
    });
  }
  // prototype links, once every frame is written
  const all = new Map<string, FigmaNode>();
  const stack = [...pages];
  for (let x = stack.pop(); x; x = stack.pop()) {
    all.set(x.id, x);
    stack.push(...(x.children ?? []));
  }
  for (const n of nodes) {
    const link = rec(n.props.link);
    const target = all.get(n.id);
    if (!target || typeof link.to !== "string" || !all.has(link.to)) continue;
    const from = { left: "RIGHT", right: "LEFT", top: "BOTTOM", bottom: "TOP" }[String(link.from)];
    const type = { dissolve: "DISSOLVE", slide: "SLIDE_IN", push: "PUSH" }[String(link.transition)];
    target.interactions = [
      {
        trigger: { type: link.on === "hover" ? "ON_HOVER" : "ON_CLICK" },
        actions: [
          {
            type: "NODE",
            destinationId: link.to,
            navigation: "NAVIGATE",
            transition: type
              ? { type, duration: num(link.duration) ?? 0.3, ...(from ? { direction: from } : {}) }
              : null,
          },
        ],
      },
    ];
  }
  const fileName = typeof root.name === "string" ? root.name : "Klein";
  const images: Record<string, string> = {};
  const used = new Set<string>();
  for (const x of all.values())
    for (const p of [...(x.fills ?? []), ...(x.strokes ?? [])])
      if (p.type === "IMAGE" && p.imageRef) used.add(p.imageRef);
  for (const ref of used) {
    const b64 = opts.images ? own(opts.images, ref) : undefined;
    if (typeof b64 === "string") images[ref] = b64;
    else warn.add("images not sent with the file (export with klein export figma to bring them)");
  }
  return {
    file: {
      name: fileName,
      document: { id: "0:0", name: "Document", type: "DOCUMENT", children: pages },
      components,
      componentSets,
      styles,
      ...(hasVariables ? { variables } : {}),
      ...(Object.keys(images).length ? { images } : {}),
      generator: "klein",
    },
    warnings: warn.lines(),
  };
}
