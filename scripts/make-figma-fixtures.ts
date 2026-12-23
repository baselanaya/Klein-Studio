// Writes fixtures/figma/*.json: Figma files in the REST API's shape (GET /v1/files/:key?geometry=paths), made by
// hand here because no Figma account is used. Every box is worked out by the small auto layout below, on its own,
// so the import test compares Klein's layout with an independent one. images.json and variables.json carry the
// plugin export's additions (images inline, local variables); the others are what the REST API answers.
//
//   node scripts/make-figma-fixtures.ts
import { mkdirSync, writeFileSync } from "node:fs";
import type { FigmaFile, FigmaNode, Rgba } from "../packages/host/src/figma/rest.ts";
import { solidPng } from "../packages/host/test/png.ts";

type Node = FigmaNode;
type Size = number | "hug" | "fill";
type Layout = {
  mode: "HORIZONTAL" | "VERTICAL";
  gap?: number;
  pad?: [number, number, number, number];
  main?: "MIN" | "CENTER" | "MAX" | "SPACE_BETWEEN";
  cross?: "MIN" | "CENTER" | "MAX";
};
type Spec = {
  type: string;
  name: string;
  w: Size;
  h: Size;
  /** In a parent without auto layout (or absolute in one): from the parent's top left. */
  x?: number;
  y?: number;
  rotation?: number; // degrees, clockwise on screen
  layout?: Layout;
  absolute?: boolean;
  props?: Partial<Node>;
  children?: Spec[];
  /** An instance: a copy of this component, changed by `edit`. */
  of?: Node;
  edit?: (copy: Node) => void;
};

let serial = 0;
const id = () => `${Math.floor(serial / 1000) + 1}:${(serial++ % 1000) + 1}`;
const rgb = (hex: string, a = 1): Rgba => ({
  r: Number.parseInt(hex.slice(1, 3), 16) / 255,
  g: Number.parseInt(hex.slice(3, 5), 16) / 255,
  b: Number.parseInt(hex.slice(5, 7), 16) / 255,
  a,
});
const solid = (hex: string, extra: object = {}) => ({ type: "SOLID" as const, color: rgb(hex), ...extra });

/** The size a spec takes on one axis before its parent decides "fill": hug sums or takes the largest child. */
function natural(s: Spec, axis: "w" | "h"): number {
  // an instance is its component's size
  if (s.of?.size) return axis === "w" ? s.of.size.x : s.of.size.y;
  const v = s[axis];
  if (typeof v === "number") return v;
  if (v === "fill") return 0;
  const l = s.layout;
  const kids = (s.children ?? []).filter((c) => !c.absolute && c.props?.visible !== false);
  if (!l) return Math.max(0, ...kids.map((c) => natural(c, axis)));
  const [t, r, b, lft] = l.pad ?? [0, 0, 0, 0];
  const main = (l.mode === "HORIZONTAL") === (axis === "w");
  const sizes = kids.map((c) => natural(c, axis));
  const inner = main
    ? sizes.reduce((a, x) => a + x, 0) + (l.gap ?? 0) * Math.max(0, kids.length - 1)
    : Math.max(0, ...sizes);
  return inner + (axis === "w" ? lft + r : t + b);
}

const sizing = (v: Size) => (v === "hug" ? "HUG" : v === "fill" ? "FILL" : "FIXED");

/** Builds the node at (x, y) on the page, w × h, and lays out what is inside it. `cx, cy`: its container's corner. */
function build(s: Spec, x: number, y: number, w: number, h: number, cx: number, cy: number): Node {
  if (s.of) return instance(s, x, y, cx, cy);
  const rot = ((s.rotation ?? 0) * Math.PI) / 180;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  // the box's corners after turning about its centre: Figma's bounding box is axis aligned
  const mx = x + w / 2;
  const my = y + h / 2;
  const xs = [-1, 1].flatMap((a) => [-1, 1].map((b) => mx + (a * w * cos) / 2 - (b * h * sin) / 2));
  const ys = [-1, 1].flatMap((a) => [-1, 1].map((b) => my + (a * w * sin) / 2 + (b * h * cos) / 2));
  const bb = {
    x: Math.min(...xs),
    y: Math.min(...ys),
    width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys),
  };
  const ox = mx - (w / 2) * cos + (h / 2) * sin;
  const oy = my - (w / 2) * sin - (h / 2) * cos;
  const node: Node = {
    id: id(),
    name: s.name,
    type: s.type,
    absoluteBoundingBox: bb,
    relativeTransform: [
      [cos, -sin, ox - cx],
      [sin, cos, oy - cy],
    ],
    size: { x: w, y: h },
    ...s.props,
  };
  if (s.absolute) node.layoutPositioning = "ABSOLUTE";
  if (typeof s.w !== "number" || typeof s.h !== "number" || s.layout) {
    node.layoutSizingHorizontal = sizing(s.w);
    node.layoutSizingVertical = sizing(s.h);
  }
  const l = s.layout;
  if (l) {
    node.layoutMode = l.mode;
    node.itemSpacing = l.gap ?? 0;
    [node.paddingTop, node.paddingRight, node.paddingBottom, node.paddingLeft] = l.pad ?? [0, 0, 0, 0];
    node.primaryAxisAlignItems = l.main ?? "MIN";
    node.counterAxisAlignItems = l.cross ?? "MIN";
  }
  const kids = s.children ?? [];
  // groups and booleans hold no space of their own: their layers' corners are their container's
  const container = s.type === "GROUP" || s.type === "BOOLEAN_OPERATION" ? [cx, cy] : [x, y];
  const [kx, ky] = container as [number, number];
  if (!l) {
    node.children = kids.map((c) => {
      const base = s.type === "GROUP" ? [cx, cy] : [x, y];
      const cw = typeof c.w === "number" ? c.w : natural(c, "w");
      const ch = typeof c.h === "number" ? c.h : natural(c, "h");
      return build(c, (base[0] as number) + (c.x ?? 0), (base[1] as number) + (c.y ?? 0), cw, ch, kx, ky);
    });
    if (s.type === "GROUP" && node.children.length) {
      const boxes = node.children.map(
        (c) => c.absoluteBoundingBox as { x: number; y: number; width: number; height: number },
      );
      const gx = Math.min(...boxes.map((b) => b.x));
      const gy = Math.min(...boxes.map((b) => b.y));
      const gw = Math.max(...boxes.map((b) => b.x + b.width)) - gx;
      const gh = Math.max(...boxes.map((b) => b.y + b.height)) - gy;
      node.absoluteBoundingBox = { x: gx, y: gy, width: gw, height: gh };
      node.relativeTransform = [
        [1, 0, gx - cx],
        [0, 1, gy - cy],
      ];
      node.size = { x: gw, y: gh };
    }
    return node;
  }
  const [t, r, b, lft] = l.pad ?? [0, 0, 0, 0];
  const row = l.mode === "HORIZONTAL";
  const innerMain = (row ? w - lft - r : h - t - b) as number;
  const innerCross = (row ? h - t - b : w - lft - r) as number;
  const flow = kids.filter((c) => !c.absolute && c.props?.visible !== false);
  const mainOf = (c: Spec) => (row ? c.w : c.h);
  const crossOf = (c: Spec) => (row ? c.h : c.w);
  const fixed = flow.reduce((a, c) => a + (mainOf(c) === "fill" ? 0 : natural(c, row ? "w" : "h")), 0);
  const fills = flow.filter((c) => mainOf(c) === "fill").length;
  const gap = l.gap ?? 0;
  const free = innerMain - fixed - gap * Math.max(0, flow.length - 1);
  const share = fills ? Math.max(0, free) / fills : 0;
  let at = l.main === "CENTER" ? free / 2 : l.main === "MAX" ? free : 0;
  const between =
    l.main === "SPACE_BETWEEN" && flow.length > 1
      ? (free + gap * (flow.length - 1)) / (flow.length - 1)
      : gap;
  if (l.main === "SPACE_BETWEEN") at = 0;
  if (fills) at = 0;
  node.children = kids.map((c) => {
    if (c.absolute || c.props?.visible === false) {
      const cw = typeof c.w === "number" ? c.w : natural(c, "w");
      const ch = typeof c.h === "number" ? c.h : natural(c, "h");
      return build(c, x + (c.x ?? 0), y + (c.y ?? 0), cw, ch, x, y);
    }
    const m = mainOf(c) === "fill" ? share : natural(c, row ? "w" : "h");
    const k = crossOf(c) === "fill" ? innerCross : natural(c, row ? "h" : "w");
    const off = l.cross === "CENTER" ? (innerCross - k) / 2 : l.cross === "MAX" ? innerCross - k : 0;
    const px = row ? x + lft + at : x + lft + off;
    const py = row ? y + t + off : y + t + at;
    at += m + (fills ? gap : between);
    return build(c, px, py, row ? m : k, row ? k : m, x, y);
  });
  return node;
}

/** An instance of a built component at (x, y): its copy, with ids as Figma writes them ("I<instance>;<layer>"). */
function instance(s: Spec, x: number, y: number, cx: number, cy: number): Node {
  const main = s.of as Node;
  const at = main.absoluteBoundingBox as { x: number; y: number; width: number; height: number };
  const iid = id();
  const dx = x - at.x;
  const dy = y - at.y;
  const copy = (n: Node, top: boolean): Node => {
    const bb = n.absoluteBoundingBox;
    const out: Node = {
      ...structuredClone(n),
      id: top ? iid : `I${iid};${n.id.startsWith("I") ? n.id.slice(1) : n.id}`,
      ...(bb ? { absoluteBoundingBox: { ...bb, x: bb.x + dx, y: bb.y + dy } } : {}),
    };
    if (n.children) out.children = n.children.map((c) => copy(c, false));
    return out;
  };
  const node = copy(main, true);
  node.type = "INSTANCE";
  node.name = s.name;
  node.componentId = main.id;
  delete node.componentPropertyDefinitions;
  node.relativeTransform = [
    [1, 0, x - cx],
    [0, 1, y - cy],
  ];
  if (s.absolute) node.layoutPositioning = "ABSOLUTE";
  s.edit?.(node);
  return node;
}

/** The first layer named `name` inside `n`. */
function find(n: Node, name: string): Node {
  const stack = [n];
  for (let c = stack.pop(); c; c = stack.pop()) {
    if (c.name === name) return c;
    stack.push(...(c.children ?? []).toReversed());
  }
  throw new Error(`no layer "${name}"`);
}

/** A top-level frame on a page, built at (x, y). */
const top = (s: Spec): Node => build(s, s.x ?? 0, s.y ?? 0, natural(s, "w"), natural(s, "h"), 0, 0);
const page = (name: string, children: Node[], bg = "#F5F5F5"): Node => ({
  id: id(),
  name,
  type: "CANVAS",
  backgroundColor: rgb(bg),
  children,
});
const file = (name: string, pages: Node[], extra: Partial<FigmaFile> = {}): FigmaFile => ({
  name,
  document: { id: "0:0", name: "Document", type: "DOCUMENT", children: pages },
  components: {},
  componentSets: {},
  styles: {},
  ...extra,
});

const text = (
  name: string,
  characters: string,
  size: number,
  w: Size,
  h: number,
  extra: Partial<Node> = {},
  style: object = {},
): Spec => ({
  type: "TEXT",
  name,
  w,
  h,
  props: {
    characters,
    style: {
      fontFamily: "Inter",
      fontWeight: 400,
      fontSize: size,
      lineHeightPx: Math.round(size * 1.4),
      lineHeightUnit: "PIXELS",
      letterSpacing: 0,
      textAlignHorizontal: "LEFT",
      textAlignVertical: "TOP",
      textAutoResize: typeof w === "number" ? "NONE" : "HEIGHT",
      ...style,
    },
    fills: [solid("#14161A")],
    characterStyleOverrides: [],
    styleOverrideTable: {},
    ...extra,
  },
});
const shadow = (y: number, blur: number, a: number) => ({
  type: "DROP_SHADOW" as const,
  visible: true,
  color: rgb("#000000", a),
  offset: { x: 0, y },
  radius: blur,
  spread: 0,
  blendMode: "NORMAL",
});

// --- 1. A landing page with auto layout, and a prototype link -------------------------------------------------
function landing(): FigmaFile {
  serial = 0;
  const button = (name: string, label: string, primary: boolean): Spec => ({
    type: "FRAME",
    name,
    w: "hug",
    h: "hug",
    layout: { mode: "HORIZONTAL", pad: [12, 20, 12, 20], main: "CENTER", cross: "CENTER" },
    props: {
      fills: primary ? [solid("#002FA7")] : [],
      strokes: primary ? [] : [solid("#002FA7")],
      strokeWeight: 1,
      strokeAlign: "INSIDE",
      cornerRadius: 8,
    },
    children: [
      text(
        "Label",
        label,
        16,
        120,
        24,
        { fills: [solid(primary ? "#FFFFFF" : "#002FA7")] },
        { fontWeight: 600, textAlignHorizontal: "CENTER" },
      ),
    ],
  });
  const card = (title: string, body: string, tint: string): Spec => ({
    type: "FRAME",
    name: `Card ${title}`,
    w: "fill",
    h: "hug",
    layout: { mode: "VERTICAL", gap: 12, pad: [24, 24, 24, 24] },
    props: {
      fills: [solid("#FFFFFF")],
      cornerRadius: 16,
      effects: [shadow(4, 16, 0.08)],
      clipsContent: true,
    },
    children: [
      { type: "RECTANGLE", name: "Icon", w: 40, h: 40, props: { fills: [solid(tint)], cornerRadius: 10 } },
      text("Title", title, 20, "fill", 28, {}, { fontWeight: 700 }),
      text("Body", body, 15, "fill", 66),
    ],
  });
  const pricing = top({
    type: "FRAME",
    name: "Pricing",
    x: 1600,
    w: 1440,
    h: 600,
    props: { fills: [solid("#FFFFFF")] },
    children: [{ ...text("Heading", "Pricing", 48, 600, 68, {}, { fontWeight: 700 }), x: 120, y: 120 }],
  });
  const desktop = top({
    type: "FRAME",
    name: "Desktop",
    w: 1440,
    h: "hug",
    layout: { mode: "VERTICAL" },
    props: { fills: [solid("#F7F8FA")], clipsContent: true },
    children: [
      {
        type: "FRAME",
        name: "Nav",
        w: "fill",
        h: "hug",
        layout: { mode: "HORIZONTAL", pad: [20, 120, 20, 120], main: "SPACE_BETWEEN", cross: "CENTER" },
        props: {
          fills: [solid("#FFFFFF")],
          strokes: [solid("#E5E7EB")],
          individualStrokeWeights: { top: 0, right: 0, bottom: 1, left: 0 },
          strokeWeight: 1,
        },
        children: [
          text("Logo", "Tidewell", 22, 140, 32, {}, { fontWeight: 800, letterSpacing: -0.5 }),
          {
            type: "FRAME",
            name: "Links",
            w: "hug",
            h: "hug",
            layout: { mode: "HORIZONTAL", gap: 32, cross: "CENTER" },
            props: { fills: [] },
            children: [
              text("Features", "Features", 15, 80, 22),
              text("Pricing", "Pricing", 15, 70, 22),
              text("About", "About", 15, 60, 22),
            ],
          },
          button("Sign up", "Sign up", true),
        ],
      },
      {
        type: "FRAME",
        name: "Hero",
        w: "fill",
        h: "hug",
        layout: { mode: "VERTICAL", gap: 24, pad: [96, 120, 96, 120], cross: "CENTER" },
        props: {
          fills: [
            {
              type: "GRADIENT_LINEAR",
              gradientHandlePositions: [
                { x: 0, y: 0 },
                { x: 1, y: 1 },
                { x: 0, y: 1 },
              ],
              gradientStops: [
                { position: 0, color: rgb("#EEF2FF") },
                { position: 1, color: rgb("#FDF2F8") },
              ],
            },
          ],
        },
        children: [
          text(
            "Headline",
            "Ferries that run on time",
            56,
            900,
            80,
            {},
            { fontWeight: 800, textAlignHorizontal: "CENTER", letterSpacing: -1.5 },
          ),
          text(
            "Subhead",
            "Live departures, quiet alerts and one ticket for every crossing.",
            20,
            760,
            30,
            { fills: [solid("#4B5563")] },
            { textAlignHorizontal: "CENTER" },
          ),
          {
            type: "FRAME",
            name: "Actions",
            w: "hug",
            h: "hug",
            layout: { mode: "HORIZONTAL", gap: 16 },
            props: { fills: [] },
            children: [button("Get started", "Get started", true), button("See routes", "See routes", false)],
          },
        ],
      },
      {
        type: "FRAME",
        name: "Features",
        w: "fill",
        h: "hug",
        layout: { mode: "HORIZONTAL", gap: 24, pad: [64, 120, 96, 120] },
        props: { fills: [] },
        children: [
          card("Live", "Every boat on the map, every few seconds, with its delay.", "#C7D2FE"),
          card("Alerts", "One quiet message when your crossing changes, never more.", "#FBCFE8"),
          card("Tickets", "Buy once, board any ferry on the line, all day long.", "#BBF7D0"),
        ],
      },
    ],
  });
  const signUp = find(desktop, "Sign up");
  signUp.interactions = [
    {
      trigger: { type: "ON_CLICK" },
      actions: [
        {
          type: "NODE",
          destinationId: pricing.id,
          navigation: "NAVIGATE",
          transition: { type: "SLIDE_IN", direction: "LEFT", duration: 0.3 },
        },
      ],
    },
  ];
  return file("Landing", [page("Landing", [desktop, pricing])]);
}

// --- 2. A component set with variants, and instances with overrides --------------------------------------------
function components(): FigmaFile {
  serial = 0;
  const variant = (size: "Small" | "Large", style: "Primary" | "Ghost"): Spec => {
    const big = size === "Large";
    return {
      type: "COMPONENT",
      name: `Size=${size}, Style=${style}`,
      w: big ? 160 : 120,
      h: big ? 48 : 36,
      layout: {
        mode: "HORIZONTAL",
        gap: 8,
        pad: big ? [12, 20, 12, 20] : [8, 12, 8, 12],
        main: "CENTER",
        cross: "CENTER",
      },
      props: {
        fills: style === "Primary" ? [solid("#002FA7")] : [],
        strokes: style === "Ghost" ? [solid("#002FA7")] : [],
        strokeWeight: 1,
        strokeAlign: "INSIDE",
        cornerRadius: big ? 10 : 8,
      },
      children: [
        {
          type: "ELLIPSE",
          name: "Icon",
          w: big ? 16 : 12,
          h: big ? 16 : 12,
          props: {
            fills: [solid(style === "Primary" ? "#FFFFFF" : "#002FA7")],
            componentPropertyReferences: { visible: "Show icon#2:0" },
          },
        },
        text(
          "Label",
          "Button",
          big ? 16 : 14,
          big ? 72 : 60,
          big ? 24 : 20,
          {
            fills: [solid(style === "Primary" ? "#FFFFFF" : "#002FA7")],
            componentPropertyReferences: { characters: "Label#1:0" },
          },
          { fontWeight: 600, textAlignHorizontal: "CENTER" },
        ),
      ],
    };
  };
  const set = top({
    type: "COMPONENT_SET",
    name: "Button",
    x: 0,
    y: 0,
    w: 400,
    h: 140,
    props: {
      fills: [],
      strokes: [solid("#9747FF")],
      strokeDashes: [10, 5],
      componentPropertyDefinitions: {
        Size: { type: "VARIANT", defaultValue: "Small", variantOptions: ["Small", "Large"] },
        Style: { type: "VARIANT", defaultValue: "Primary", variantOptions: ["Primary", "Ghost"] },
        "Label#1:0": { type: "TEXT", defaultValue: "Button" },
        "Show icon#2:0": { type: "BOOLEAN", defaultValue: true },
      },
    },
    children: [
      { ...variant("Small", "Primary"), x: 20, y: 20 },
      { ...variant("Large", "Primary"), x: 200, y: 20 },
      { ...variant("Small", "Ghost"), x: 20, y: 80 },
      { ...variant("Large", "Ghost"), x: 200, y: 80 },
    ],
  });
  const [smallPrimary, largePrimary, , largeGhost] = set.children as Node[];
  const card = top({
    type: "COMPONENT",
    name: "Card",
    x: 480,
    y: 0,
    w: 280,
    h: "hug",
    layout: { mode: "VERTICAL", gap: 12, pad: [20, 20, 20, 20] },
    props: { fills: [solid("#FFFFFF")], cornerRadius: 12, effects: [shadow(2, 8, 0.1)] },
    children: [
      text("Title", "Morning crossing", 18, "fill", 26, {}, { fontWeight: 700 }),
      text("Detail", "Departs 07:40 from Pier 3", 14, "fill", 20, { fills: [solid("#4B5563")] }),
      { type: "INSTANCE", name: "Action", w: 120, h: 36, of: smallPrimary as Node },
    ],
  });
  const screen = top({
    type: "FRAME",
    name: "Screen",
    x: 0,
    y: 240,
    w: 760,
    h: "hug",
    layout: { mode: "VERTICAL", gap: 20, pad: [32, 32, 32, 32] },
    props: { fills: [solid("#F3F4F6")] },
    children: [
      {
        type: "FRAME",
        name: "Buttons",
        w: "fill",
        h: "hug",
        layout: { mode: "HORIZONTAL", gap: 16, cross: "CENTER" },
        props: { fills: [] },
        children: [
          {
            type: "INSTANCE",
            name: "Buy",
            w: 160,
            h: 48,
            of: largePrimary as Node,
            edit: (n) => {
              n.componentProperties = {
                Size: { type: "VARIANT", value: "Large" },
                Style: { type: "VARIANT", value: "Primary" },
                "Label#1:0": { type: "TEXT", value: "Buy ticket" },
                "Show icon#2:0": { type: "BOOLEAN", value: true },
              };
              find(n, "Label").characters = "Buy ticket";
            },
          },
          {
            type: "INSTANCE",
            name: "Cancel",
            w: 160,
            h: 48,
            of: largeGhost as Node,
            edit: (n) => {
              n.componentProperties = {
                Size: { type: "VARIANT", value: "Large" },
                Style: { type: "VARIANT", value: "Ghost" },
                "Label#1:0": { type: "TEXT", value: "Cancel" },
                "Show icon#2:0": { type: "BOOLEAN", value: false },
              };
              find(n, "Label").characters = "Cancel";
              find(n, "Icon").visible = false;
            },
          },
          {
            type: "INSTANCE",
            name: "Danger",
            w: 120,
            h: 36,
            of: smallPrimary as Node,
            edit: (n) => {
              n.fills = [solid("#DC2626")];
              find(n, "Label").characters = "Delete";
              n.overrides = [{ id: n.id, overriddenFields: ["fills"] }];
            },
          },
        ],
      },
      {
        type: "INSTANCE",
        name: "Trip card",
        w: 280,
        h: 154,
        of: card,
        edit: (n) => {
          find(n, "Title").characters = "Evening crossing";
          find(n, "Detail").characters = "Departs 18:10 from Pier 1";
          find(find(n, "Action"), "Label").characters = "Book";
        },
      },
    ],
  });
  return file("Components", [page("Components", [set, card, screen])], {
    components: Object.fromEntries(
      [...(set.children ?? []), card].map((c) => [
        c.id,
        { key: `k${c.id}`, name: c.name ?? "", ...(c === card ? {} : { componentSetId: set.id }) },
      ]),
    ),
    componentSets: { [set.id]: { key: "kset", name: "Button" } },
  });
}

// --- 3. Text styles and mixed runs --------------------------------------------------------------------------------
function typography(): FigmaFile {
  serial = 0;
  const article = top({
    type: "FRAME",
    name: "Article",
    w: 720,
    h: "hug",
    layout: { mode: "VERTICAL", gap: 16, pad: [48, 48, 48, 48] },
    props: { fills: [solid("#FFFFFF")] },
    children: [
      text(
        "Eyebrow",
        "Field notes",
        13,
        "fill",
        20,
        { fills: [solid("#002FA7")], styles: { text: "S:eyebrow" } },
        { fontWeight: 700, letterSpacing: 1.5, textCase: "UPPER" },
      ),
      text(
        "Title",
        "How the harbour keeps time",
        40,
        "fill",
        56,
        { styles: { text: "S:h1" } },
        { fontWeight: 800, letterSpacing: -1, lineHeightPx: 48 },
      ),
      text(
        "Lede",
        "Every ferry reports its place twice a minute. We bold the late ones, colour the cancelled and link the timetable.",
        18,
        "fill",
        84,
        {
          styles: { text: "S:body" },
          // "bold" 3..7 bold; "colour the cancelled" in red; "timetable" a link, underlined
          characterStyleOverrides: [],
          styleOverrideTable: {
            "1": { fontWeight: 700 },
            "2": { fills: [solid("#DC2626")], italic: true, fontStyle: "Italic" },
            "3": {
              textDecoration: "UNDERLINE",
              hyperlink: { type: "URL", url: "https://example.com/timetable" },
              fills: [solid("#002FA7")],
            },
          },
        },
        { lineHeightUnit: "FONT_SIZE_%", lineHeightPercentFontSize: 150 },
      ),
      text(
        "Quote",
        "Nobody waits on the pier.",
        24,
        "fill",
        36,
        { fills: [solid("#374151")] },
        { fontFamily: "Hanken Grotesk", italic: true, fontStyle: "Italic", textAlignHorizontal: "CENTER" },
      ),
      text(
        "Caption",
        "Updated 07:40, Pier 3",
        13,
        "fill",
        20,
        { fills: [solid("#6B7280")] },
        { textAlignHorizontal: "RIGHT", fontFamily: "Roboto Mono" },
      ),
    ],
  });
  const lede = find(article, "Lede");
  const chars = lede.characters ?? "";
  const marks = Array.from({ length: chars.length }, () => 0);
  const mark = (word: string, m: number) => {
    const at = chars.indexOf(word);
    for (let i = at; i < at + word.length; i++) marks[i] = m;
  };
  mark("bold the late ones", 1);
  mark("colour the cancelled", 2);
  mark("timetable", 3);
  lede.characterStyleOverrides = marks;
  return file("Typography", [page("Type", [article])], {
    styles: {
      "S:eyebrow": { key: "e", name: "Label/Eyebrow", styleType: "TEXT" },
      "S:h1": { key: "h", name: "Heading/H1", styleType: "TEXT" },
      "S:body": { key: "b", name: "Body/Large", styleType: "TEXT" },
    },
  });
}

// --- 4. Vectors, booleans, masks and blends -------------------------------------------------------------------
const circle = (cx: number, cy: number, r: number) =>
  `M${cx - r} ${cy}A${r} ${r} 0 1 0 ${cx + r} ${cy}A${r} ${r} 0 1 0 ${cx - r} ${cy}Z`;
const starPath = (cx: number, cy: number, outer: number, inner: number) => {
  const pts = Array.from({ length: 10 }, (_, i) => {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 ? inner : outer;
    return `${(cx + r * Math.cos(a)).toFixed(2)} ${(cy + r * Math.sin(a)).toFixed(2)}`;
  });
  return `M${pts.join("L")}Z`;
};
/** A thick segment as a filled quad: how a stroke's outline (strokeGeometry) is drawn. */
const quad = ([x0, y0]: [number, number], [x1, y1]: [number, number], w: number) => {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const nx = (-(y1 - y0) / len) * (w / 2);
  const ny = ((x1 - x0) / len) * (w / 2);
  const p = (x: number, y: number) => `${(x).toFixed(2)} ${(y).toFixed(2)}`;
  return `M${p(x0 + nx, y0 + ny)}L${p(x1 + nx, y1 + ny)}L${p(x1 - nx, y1 - ny)}L${p(x0 - nx, y0 - ny)}Z`;
};
function vectors(): FigmaFile {
  serial = 0;
  const board = top({
    type: "FRAME",
    name: "Shapes",
    w: 800,
    h: 400,
    props: { fills: [solid("#FFFFFF")], clipsContent: true },
    children: [
      {
        type: "STAR",
        name: "Star",
        x: 40,
        y: 40,
        w: 120,
        h: 120,
        props: {
          fills: [solid("#F59E0B")],
          fillGeometry: [{ path: starPath(60, 60, 60, 26), windingRule: "NONZERO" }],
        },
      },
      {
        type: "BOOLEAN_OPERATION",
        name: "Union",
        x: 200,
        y: 40,
        w: 160,
        h: 120,
        props: {
          booleanOperation: "UNION",
          fills: [solid("#002FA7")],
          fillGeometry: [{ path: `${circle(60, 60, 60)} ${circle(100, 60, 60)}`, windingRule: "NONZERO" }],
        },
        children: [
          { type: "ELLIPSE", name: "A", x: 0, y: 0, w: 120, h: 120, props: { fills: [solid("#002FA7")] } },
          { type: "ELLIPSE", name: "B", x: 40, y: 0, w: 120, h: 120, props: { fills: [solid("#002FA7")] } },
        ],
      },
      {
        type: "BOOLEAN_OPERATION",
        name: "Punched",
        x: 400,
        y: 40,
        w: 120,
        h: 120,
        props: {
          booleanOperation: "SUBTRACT",
          fills: [solid("#E0447C")],
          fillGeometry: [{ path: `M0 0L120 0L120 120L0 120Z ${circle(60, 60, 30)}`, windingRule: "EVENODD" }],
        },
        children: [],
      },
      {
        type: "ELLIPSE",
        name: "Ring",
        x: 560,
        y: 40,
        w: 120,
        h: 120,
        props: {
          fills: [solid("#0F766E")],
          arcData: { startingAngle: 0, endingAngle: 2 * Math.PI, innerRadius: 0.6 },
          fillGeometry: [{ path: `${circle(60, 60, 60)} ${circle(60, 60, 36)}`, windingRule: "EVENODD" }],
        },
      },
      {
        type: "VECTOR",
        name: "Check",
        x: 40,
        y: 220,
        w: 120,
        h: 90,
        props: {
          fills: [],
          strokes: [solid("#16A34A")],
          strokeWeight: 12,
          strokeCap: "ROUND",
          strokeGeometry: [
            {
              path: `${quad([10, 50], [45, 80], 12)} ${quad([45, 80], [110, 10], 12)}`,
              windingRule: "NONZERO",
            },
          ],
        },
      },
      {
        type: "LINE",
        name: "Divider",
        x: 200,
        y: 260,
        w: 160,
        h: 0,
        props: { strokes: [solid("#9CA3AF")], strokeWeight: 2, strokeDashes: [6, 4] },
      },
      {
        type: "RECTANGLE",
        name: "Tilted",
        x: 420,
        y: 220,
        w: 80,
        h: 80,
        rotation: 15,
        props: { fills: [solid("#7C3AED")], cornerRadius: 8, opacity: 0.9 },
      },
      {
        type: "GROUP",
        name: "Masked",
        x: 0,
        y: 0,
        w: "hug",
        h: "hug",
        children: [
          {
            type: "ELLIPSE",
            name: "Mask",
            x: 580,
            y: 220,
            w: 120,
            h: 120,
            props: { isMask: true, fills: [solid("#000000")] },
          },
          {
            type: "RECTANGLE",
            name: "Stripe A",
            x: 560,
            y: 220,
            w: 160,
            h: 60,
            props: { fills: [solid("#F43F5E")] },
          },
          {
            type: "RECTANGLE",
            name: "Stripe B",
            x: 560,
            y: 280,
            w: 160,
            h: 60,
            props: { fills: [solid("#FB923C")], blendMode: "MULTIPLY" },
          },
        ],
      },
    ],
  });
  return file("Vectors", [page("Vectors", [board])]);
}

// --- 5. Image fills, as the plugin exports them (bytes inline) --------------------------------------------------
function imageFills(): FigmaFile {
  serial = 0;
  const sky = Buffer.from(solidPng(64, 48, [96, 165, 250])).toString("base64");
  const sand = Buffer.from(solidPng(48, 48, [253, 230, 138])).toString("base64");
  const board = top({
    type: "FRAME",
    name: "Gallery",
    w: 640,
    h: "hug",
    layout: { mode: "HORIZONTAL", gap: 24, pad: [32, 32, 32, 32] },
    props: { fills: [solid("#111827")] },
    children: [
      {
        type: "RECTANGLE",
        name: "Cover",
        w: 240,
        h: 180,
        props: { fills: [{ type: "IMAGE", imageRef: "img-sky", scaleMode: "FILL" }], cornerRadius: 12 },
      },
      {
        type: "RECTANGLE",
        name: "Fit",
        w: 160,
        h: 180,
        props: { fills: [solid("#1F2937"), { type: "IMAGE", imageRef: "img-sand", scaleMode: "FIT" }] },
      },
      {
        type: "FRAME",
        name: "Tile",
        w: "fill",
        h: 180,
        props: {
          fills: [{ type: "IMAGE", imageRef: "img-sand", scaleMode: "TILE" }],
          cornerRadius: 90,
          clipsContent: true,
        },
        children: [],
      },
    ],
  });
  return file("Images", [page("Images", [board], "#1F2937")], {
    generator: "klein-plugin",
    images: { "img-sky": sky, "img-sand": sand },
  });
}

// --- 6. Variables with light and dark modes -------------------------------------------------------------------
function variables(): FigmaFile {
  serial = 0;
  const alias = (vid: string) => ({ type: "VARIABLE_ALIAS" as const, id: vid });
  const themed = (name: string, mode: string, x: number): Node => {
    const n = top({
      type: "FRAME",
      name,
      x,
      w: 320,
      h: "hug",
      layout: { mode: "VERTICAL", gap: 12, pad: [24, 24, 24, 24] },
      props: {
        fills: [{ ...solid("#FFFFFF"), boundVariables: { color: alias("VariableID:1") } }],
        cornerRadius: 16,
        explicitVariableModes: { "VariableCollectionId:1": mode },
        boundVariables: {
          itemSpacing: alias("VariableID:4"),
          paddingLeft: alias("VariableID:5"),
          paddingRight: alias("VariableID:5"),
        },
      },
      children: [
        text(
          "Title",
          "Pier 3 status",
          20,
          "fill",
          28,
          { fills: [{ ...solid("#111827"), boundVariables: { color: alias("VariableID:2") } }] },
          { fontWeight: 700 },
        ),
        text("Body", "Boarding now, gate closes in four minutes.", 15, "fill", 44, {
          fills: [{ ...solid("#4B5563"), boundVariables: { color: alias("VariableID:3") } }],
        }),
        {
          type: "RECTANGLE",
          name: "Bar",
          w: "fill",
          h: 8,
          props: {
            fills: [{ ...solid("#002FA7"), boundVariables: { color: alias("VariableID:6") } }],
            cornerRadius: 4,
          },
        },
      ],
    });
    return n;
  };
  const light = themed("Status light", "1:0", 0);
  const dark = themed("Status dark", "1:1", 400);
  // in dark mode the bound values are the dark ones: what Figma shows
  dark.fills = [{ ...solid("#111827"), boundVariables: { color: alias("VariableID:1") } }];
  for (const [n, hex] of [
    ["Title", "#F9FAFB"],
    ["Body", "#D1D5DB"],
  ] as const)
    find(dark, n).fills = [
      { ...solid(hex), boundVariables: { color: alias(n === "Title" ? "VariableID:2" : "VariableID:3") } },
    ];
  const color = (hex: string) => rgb(hex);
  return file("Variables", [page("Themes", [light, dark])], {
    generator: "klein-plugin",
    variables: {
      variableCollections: {
        "VariableCollectionId:1": {
          id: "VariableCollectionId:1",
          name: "Theme",
          modes: [
            { modeId: "1:0", name: "Light" },
            { modeId: "1:1", name: "Dark" },
          ],
          defaultModeId: "1:0",
        },
        "VariableCollectionId:2": {
          id: "VariableCollectionId:2",
          name: "Primitives",
          modes: [{ modeId: "2:0", name: "Value" }],
          defaultModeId: "2:0",
        },
      },
      variables: {
        "VariableID:1": {
          id: "VariableID:1",
          name: "surface",
          variableCollectionId: "VariableCollectionId:1",
          resolvedType: "COLOR",
          valuesByMode: { "1:0": color("#FFFFFF"), "1:1": color("#111827") },
        },
        "VariableID:2": {
          id: "VariableID:2",
          name: "text/strong",
          variableCollectionId: "VariableCollectionId:1",
          resolvedType: "COLOR",
          valuesByMode: { "1:0": color("#111827"), "1:1": color("#F9FAFB") },
        },
        "VariableID:3": {
          id: "VariableID:3",
          name: "text/muted",
          variableCollectionId: "VariableCollectionId:1",
          resolvedType: "COLOR",
          valuesByMode: { "1:0": color("#4B5563"), "1:1": color("#D1D5DB") },
        },
        "VariableID:4": {
          id: "VariableID:4",
          name: "space/gap",
          variableCollectionId: "VariableCollectionId:2",
          resolvedType: "FLOAT",
          valuesByMode: { "2:0": 12 },
        },
        "VariableID:5": {
          id: "VariableID:5",
          name: "space/inset",
          variableCollectionId: "VariableCollectionId:2",
          resolvedType: "FLOAT",
          valuesByMode: { "2:0": 24 },
        },
        "VariableID:6": {
          id: "VariableID:6",
          name: "accent",
          variableCollectionId: "VariableCollectionId:1",
          resolvedType: "COLOR",
          valuesByMode: { "1:0": alias("VariableID:7"), "1:1": color("#93C5FD") },
        },
        "VariableID:7": {
          id: "VariableID:7",
          name: "blue/700",
          variableCollectionId: "VariableCollectionId:2",
          resolvedType: "COLOR",
          valuesByMode: { "2:0": color("#002FA7") },
        },
        "VariableID:8": {
          id: "VariableID:8",
          name: "flags/beta",
          variableCollectionId: "VariableCollectionId:2",
          resolvedType: "BOOLEAN",
          valuesByMode: { "2:0": true },
        },
        "VariableID:9": {
          id: "VariableID:9",
          name: "copy/cta",
          variableCollectionId: "VariableCollectionId:1",
          resolvedType: "STRING",
          valuesByMode: { "1:0": "Board now", "1:1": "Board now" },
        },
      },
    },
  });
}

const out = "fixtures/figma";
mkdirSync(out, { recursive: true });
for (const [name, make] of [
  ["landing", landing],
  ["components", components],
  ["typography", typography],
  ["vectors", vectors],
  ["images", imageFills],
  ["variables", variables],
] as const) {
  writeFileSync(`${out}/${name}.json`, `${JSON.stringify(make(), null, 1)}\n`);
  console.log(`wrote ${out}/${name}.json`);
}
