// The auto layout of a Figma selection as Klein's layout hint (packages/host/src/import-svg.ts LayoutHints): data
// only, keyed by the id Figma's SVG export writes for each layer (svgIdAttribute: the layer name, made unique).

type Box = { x: number; y: number; width: number; height: number };
/** The part of a Figma SceneNode this reads; the plugin passes real nodes, the tests plain objects. */
export type FigmaNode = {
  name: string;
  type: string;
  visible?: boolean;
  absoluteBoundingBox: Box | null;
  absoluteRenderBounds?: Box | null;
  children?: readonly FigmaNode[];
  layoutMode?: "NONE" | "HORIZONTAL" | "VERTICAL" | "GRID";
  itemSpacing?: number;
  paddingTop?: number;
  paddingRight?: number;
  paddingBottom?: number;
  paddingLeft?: number;
  primaryAxisAlignItems?: "MIN" | "CENTER" | "MAX" | "SPACE_BETWEEN";
  counterAxisAlignItems?: "MIN" | "CENTER" | "MAX" | "BASELINE";
  layoutWrap?: "NO_WRAP" | "WRAP";
  layoutSizingHorizontal?: "FIXED" | "HUG" | "FILL";
  layoutSizingVertical?: "FIXED" | "HUG" | "FILL";
  layoutGrow?: number;
  layoutAlign?: "MIN" | "CENTER" | "MAX" | "STRETCH" | "INHERIT";
  layoutPositioning?: "AUTO" | "ABSOLUTE";
  cornerRadius?: number | symbol;
  clipsContent?: boolean;
};

type Sizing = "fixed" | "hug" | "fill";
export type Hint = {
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
  w?: Sizing;
  h?: Sizing;
  absolute?: boolean;
  radius?: number;
  clip?: boolean;
};
export type Hints = { version: 1; layers: Record<string, Hint> };

const MAIN = { MIN: "start", CENTER: "center", MAX: "end", SPACE_BETWEEN: "space-between" } as const;
const CROSS = { MIN: "start", CENTER: "center", MAX: "end", BASELINE: "baseline" } as const;
const SIZING = { FIXED: "fixed", HUG: "hug", FILL: "fill" } as const;
const round = (v: number) => Math.round(v * 100) / 100;

/**
 * The hint for `root` and everything inside it: every auto-layout frame, and every child of one (its sizing).
 * Positions are from the top left of what Figma exports: the root's render bounds, which take in its shadows.
 */
export function buildHints(root: FigmaNode): Hints {
  const origin = root.absoluteRenderBounds ?? root.absoluteBoundingBox ?? { x: 0, y: 0, width: 0, height: 0 };
  const layers: Record<string, Hint> = {};
  const taken = new Map<string, number>();
  /** The id Figma writes: the name, and _2, _3 … for later layers of the same name, in document order. */
  const idOf = (name: string) => {
    const n = (taken.get(name) ?? 0) + 1;
    taken.set(name, n);
    return n === 1 ? name : `${name}_${n}`;
  };
  const walk = (node: FigmaNode, parent: FigmaNode | undefined) => {
    if (node.visible === false) return; // a hidden layer is not exported
    const id = idOf(node.name);
    const box = node.absoluteBoundingBox;
    const flex = node.layoutMode === "HORIZONTAL" || node.layoutMode === "VERTICAL";
    const inFlex = parent?.layoutMode === "HORIZONTAL" || parent?.layoutMode === "VERTICAL";
    if (box && (flex || inFlex)) {
      const hint: Hint = {
        x: round(box.x - origin.x),
        y: round(box.y - origin.y),
        width: round(box.width),
        height: round(box.height),
      };
      if (flex) {
        hint.layout = node.layoutMode === "HORIZONTAL" ? "row" : "column";
        if (node.itemSpacing && node.primaryAxisAlignItems !== "SPACE_BETWEEN") hint.gap = node.itemSpacing;
        const padding: [number, number, number, number] = [
          node.paddingTop ?? 0,
          node.paddingRight ?? 0,
          node.paddingBottom ?? 0,
          node.paddingLeft ?? 0,
        ];
        if (padding.some((p) => p)) hint.padding = padding;
        if (node.primaryAxisAlignItems && node.primaryAxisAlignItems !== "MIN")
          hint.mainAlign = MAIN[node.primaryAxisAlignItems];
        if (node.counterAxisAlignItems && node.counterAxisAlignItems !== "MIN")
          hint.crossAlign = CROSS[node.counterAxisAlignItems];
        if (node.layoutWrap === "WRAP") hint.wrap = true;
        if (typeof node.cornerRadius === "number" && node.cornerRadius > 0) hint.radius = node.cornerRadius;
        if (node.clipsContent) hint.clip = true;
      }
      let w = node.layoutSizingHorizontal && SIZING[node.layoutSizingHorizontal];
      let h = node.layoutSizingVertical && SIZING[node.layoutSizingVertical];
      // the older properties, for files that predate layoutSizing
      if (inFlex && !w && !h) {
        const row = parent?.layoutMode === "HORIZONTAL";
        const grow = node.layoutGrow === 1;
        const stretch = node.layoutAlign === "STRETCH";
        if (row ? grow : stretch) w = "fill";
        if (row ? stretch : grow) h = "fill";
      }
      if (w && w !== "fixed") hint.w = w;
      if (h && h !== "fixed") hint.h = h;
      if (inFlex && node.layoutPositioning === "ABSOLUTE") hint.absolute = true;
      layers[id] = hint;
    }
    for (const c of node.children ?? []) walk(c, node);
  };
  walk(root, undefined);
  return { version: 1, layers };
}

/** The SVG with the hint as `<metadata id="klein-layout">`, its JSON escaped as XML text. */
export function withHints(svg: string, hints: Hints): string {
  const end = svg.lastIndexOf("</svg>");
  if (end < 0 || !Object.keys(hints.layers).length) return svg;
  const json = JSON.stringify(hints).split("&").join("&amp;").split("<").join("&lt;").split(">").join("&gt;");
  return `${svg.slice(0, end)}<metadata id="klein-layout">${json}</metadata>\n${svg.slice(end)}`;
}

/** A file name from a layer name: letters, digits, space, - and _ only. */
export const fileName = (name: string) =>
  `${
    name
      .replace(/[^\w -]/g, "_")
      .trim()
      .slice(0, 80) || "frame"
  }.svg`;
