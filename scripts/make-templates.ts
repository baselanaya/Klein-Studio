// Writes packages/host/templates/<name>.klein, the files `klein_create_document template:` copies. Each is built
// through the tools an agent uses (klein_apply in a temporary workspace), then copied with ids numbered in tree
// order, so running this again writes the same bytes; packages/host/test/templates.test.ts holds the committed
// files to a fresh build. Everything is fictional: Tessel, a meal planner for a household, its people and copy.
// Logos are paths, fonts are the bundled ones, so no template has an asset file.
//
//   node scripts/make-templates.ts
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fromKit, type Id, parse, serialize } from "@klein/core";
import lucide from "../packages/host/src/icons/lucide.json" with { type: "json" };
import { type Ctx, callTool, TEMPLATES } from "../packages/host/src/tools.ts";
import { openWorkspace } from "../packages/host/src/workspace.ts";

export type Template = (typeof TEMPLATES)[number];
type Props = Record<string, unknown>;
/** A node to create, with its children: flattened into create (and icon) ops. */
type El = { kind: string; name: string; props: Props; children: El[]; ref?: string; glyph?: string };

// ---------------------------------------------------------------------------------------------------------------
// The brand. Light values first; dark mode values second. Text colours hold AA on the surfaces they sit on.
// ---------------------------------------------------------------------------------------------------------------

const COLOURS: Record<string, [string, string]> = {
  paper: ["#FBF7F0", "#141413"],
  surface: ["#FFFFFF", "#1F1E1C"],
  sunken: ["#F2ECE2", "#2A2926"],
  line: ["#E6DED1", "#38362F"],
  ink: ["#1D1B18", "#F5F0E8"],
  muted: ["#625C53", "#B4ADA2"],
  brand: ["#B9411F", "#F08A62"],
  "on-brand": ["#FFFFFF", "#1D1B18"],
  saffron: ["#F4C15D", "#E8B24F"],
  "saffron-soft": ["#FBE7BE", "#4A3B1C"],
  basil: ["#2E6A4E", "#7CC39C"],
  "basil-soft": ["#DCEBDF", "#1F3A2C"],
};
const light = (v: string) => (COLOURS[v] as [string, string])[0];
const dark = (v: string) => (COLOURS[v] as [string, string])[1];
/** The palette the brand rules hold to: every colour of both modes. */
const PALETTE = [...new Set(Object.values(COLOURS).flat())];

const STYLES: Record<string, Props> = {
  Poster: { size: 120, weight: 700, lineHeight: 1, letterSpacing: -4 },
  Display: { size: 72, weight: 700, lineHeight: 1.05, letterSpacing: -2 },
  Title: { size: 40, weight: 700, lineHeight: 1.1, letterSpacing: -1 },
  Headline: { size: 28, weight: 700, lineHeight: 1.15, letterSpacing: -0.5 },
  Heading: { size: 20, weight: 600, lineHeight: 1.3 },
  "Body large": { size: 20, weight: 400, lineHeight: 1.5 },
  Body: { size: 16, weight: 400, lineHeight: 1.5 },
  Label: { size: 16, weight: 600, lineHeight: 1.25 },
  Small: { size: 14, weight: 500, lineHeight: 1.4 },
  Caption: { size: 12, weight: 600, lineHeight: 1.3, letterSpacing: 0.5 },
  Mono: { size: 14, weight: 400, lineHeight: 1.4, font: "Commit Mono" },
};
const SIZES = [...new Set(Object.values(STYLES).map((s) => s.size as number))].sort((a, b) => a - b);
const WEIGHTS = [...new Set(Object.values(STYLES).map((s) => s.weight as number))].sort((a, b) => a - b);
// a 2 px grid: a phone screen is 390 wide; everything else in the templates sits on 4
const BRAND = { palette: PALETTE, tolerance: 2, sizes: SIZES, weights: WEIGHTS, grid: 2, contrast: "AA" };

// ---------------------------------------------------------------------------------------------------------------
// Building blocks
// ---------------------------------------------------------------------------------------------------------------

const el = (kind: string, name: string, props: Props = {}, children: El[] = [], ref?: string): El => ({
  kind,
  name,
  props,
  children,
  ...(ref ? { ref } : {}),
});
/** Fills and strokes from the brand's variables, bound by name, with the light value as the fallback. */
function paint(fill?: string, stroke?: string, width = 1): Props {
  const bind: Record<string, string> = {};
  const out: Props = {};
  if (fill) {
    out.fills = [{ kind: "solid", color: light(fill) }];
    bind["fills[0].color"] = `name:${fill}`;
  }
  if (stroke) {
    out.strokes = [{ kind: "solid", color: light(stroke) }];
    out.strokeWidth = width;
    bind["strokes[0].color"] = `name:${stroke}`;
  }
  return { ...out, bind };
}
const frame = (name: string, props: Props, children: El[] = [], ref?: string) =>
  el("frame", name, props, children, ref);
const col = (name: string, props: Props, children: El[] = [], ref?: string) =>
  frame(name, { layout: "column", w: "fill", h: "hug", ...props }, children, ref);
const row = (name: string, props: Props, children: El[] = [], ref?: string) =>
  frame(name, { layout: "row", crossAlign: "center", h: "hug", ...props }, children, ref);
const text = (
  name: string,
  content: string,
  style: string,
  colour: string,
  props: Props = {},
  ref?: string,
) => el("text", name, { content, textStyle: `name:${style}`, ...paint(colour), ...props }, [], ref);
const icon = (glyph: string, size: number, colour: string, ref?: string): El => ({
  kind: "icon",
  name: glyph,
  glyph,
  props: { w: size, h: size, ...paint(undefined, colour, size >= 24 ? 2 : 1.75) },
  children: [],
  ...(ref ? { ref } : {}),
});
const instance = (name: string, component: string, props: Props = {}, ref?: string) =>
  el("instance", name, { component, ...props }, [], ref);

let refs = 0;
/** Create ops for a tree, each node after its parent; a ref is made up where the tree names none. */
function opsOf(node: El, parent: string): unknown[] {
  const ref = node.ref ?? `$e${++refs}`;
  if (node.glyph) return [{ op: "icon", ref, name: node.glyph, at: { parent }, props: node.props }];
  return [
    { op: "create", ref, kind: node.kind, name: node.name, at: { parent }, props: node.props },
    ...node.children.flatMap((c) => opsOf(c, ref)),
  ];
}

// ---------------------------------------------------------------------------------------------------------------
// One template's build: a document in a temporary workspace, written through the tools
// ---------------------------------------------------------------------------------------------------------------

class Build {
  /** Every ref made so far, without its $: the ids the later calls name. */
  readonly id: Record<string, string> = {};
  readonly ctx: Ctx;
  readonly doc: string;
  constructor(ctx: Ctx, doc: string) {
    this.ctx = ctx;
    this.doc = doc;
  }
  async call(name: string, args: Props): Promise<Props> {
    const r = await callTool(this.ctx, name, { doc: this.doc, ...args });
    if ("problems" in r)
      throw new Error(`${this.doc} ${name} ${String(args.label ?? "")}: ${JSON.stringify(r.problems)}`);
    return r.structured as Props;
  }
  /** One transaction; the refs it made are kept by name. */
  async apply(label: string, ops: unknown[]): Promise<void> {
    for (let i = 0; i < ops.length; i += 400) {
      const r = await this.call("klein_apply", { label, ops: ops.slice(i, i + 400) });
      for (const [k, v] of Object.entries(r.refs as Record<string, string>)) this.id[k.slice(1)] = v;
    }
  }
  /** A tree under `parent` (an id, or a ref made earlier by name). */
  tree(label: string, parent: string, node: El): Promise<void> {
    return this.apply(label, opsOf(node, this.id[parent] ?? parent));
  }
  ref(name: string): string {
    const v = this.id[name];
    if (!v) throw new Error(`${this.doc}: no ref ${name}`);
    return v;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The design system: variables with modes, text styles, the logo and the components
// ---------------------------------------------------------------------------------------------------------------

async function system(b: Build): Promise<void> {
  await b.apply("Colours, radii and type", [
    {
      op: "create",
      ref: "$colours",
      kind: "collection",
      name: "Colour",
      at: { parent: "doc" },
      props: { modes: ["light", "dark"] },
    },
    ...Object.keys(COLOURS).map((v) => ({
      op: "create",
      kind: "variable",
      name: v,
      at: { parent: "$colours" },
      props: { value: light(v), values: { dark: dark(v) } },
    })),
    ...Object.entries({ "radius-sm": 8, "radius-md": 16, "radius-lg": 24, "radius-xl": 32 }).map(
      ([name, value]) => ({
        op: "create",
        kind: "variable",
        name,
        at: { parent: "doc" },
        props: { value },
      }),
    ),
    ...Object.entries(STYLES).map(([name, props]) => ({
      op: "create",
      ref: `$style${name.replace(/\W/g, "")}`,
      kind: "style",
      name,
      at: { parent: "doc" },
      props: { font: "Hanken Grotesk", ...props },
    })),
    {
      op: "create",
      kind: "style",
      name: "Raised",
      at: { parent: "doc" },
      props: {
        shadows: [
          { x: 0, y: 1, blur: 2, color: "#1D1B1814" },
          { x: 0, y: 12, blur: 32, color: "#1D1B1814" },
        ],
      },
    },
    { op: "create", ref: "$components", kind: "page", name: "Components", at: { parent: "doc" } },
  ]);
  await components(b);
}

/** The mark: four tiles of a tessellation, two squares and two quarter circles, on a 32 grid. */
const MARK = [
  ["M0 0H14V14H0Z", "brand"],
  ["M18 0H32V14C24.268 14 18 7.732 18 0Z", "saffron"],
  ["M0 18C7.732 18 14 24.268 14 32H0Z", "basil"],
  ["M18 18H32V32H18Z", "ink"],
] as const;
/** On a background of one of the tiles' colours, that tile is white; on ink, the ink tile is paper. */
const mark = (size: number, on = "paper", ref?: string) =>
  frame(
    "Mark",
    { w: size, h: size },
    MARK.map(([d, c], i) =>
      el("path", `Tile ${i + 1}`, {
        d: d.replace(/[\d.]+/g, (n) => String(Math.round(((Number(n) * size) / 32) * 1000) / 1000)),
        w: size,
        h: size,
        ...paint(c === on ? (c === "ink" ? "paper" : "surface") : c),
      }),
    ),
    ref,
  );
/** The mark and the wordmark, for a background `on`: the word is ink, or paper on ink and basil. */
const lockup = (size: number, on = "paper", ref?: string) =>
  row(
    "Lockup",
    { gap: size / 3, w: "hug" },
    [
      mark(size, on),
      text(
        "Wordmark",
        "tessel",
        size >= 40 ? "Title" : "Headline",
        on === "ink" || on === "basil" ? "paper" : "ink",
      ),
    ],
    ref,
  );

async function components(b: Build): Promise<void> {
  await b.tree(
    "Components",
    "components",
    frame(
      "Components",
      {
        x: 0,
        y: 0,
        w: 1200,
        h: "hug",
        layout: "row",
        wrap: true,
        gap: 48,
        padding: [48, 48, 48, 48],
        ...paint("paper"),
      },
      [
        row(
          "Button",
          {
            component: true,
            w: "hug",
            h: 52,
            gap: 8,
            padding: [0, 24, 0, 24],
            mainAlign: "center",
            radius: 26,
            ...paint("brand"),
          },
          [
            text("Label", "Get started", "Label", "on-brand", {}, "$btnLabel"),
            icon("arrow-right", 20, "on-brand", "$btnIcon"),
          ],
          "$button",
        ),
        row(
          "Tag",
          {
            component: true,
            w: "hug",
            h: 28,
            gap: 6,
            padding: [0, 12, 0, 12],
            radius: 14,
            ...paint("saffron-soft"),
          },
          [text("Label", "Tonight", "Caption", "ink", {}, "$tagLabel")],
          "$tag",
        ),
        frame(
          "Avatar",
          {
            component: true,
            w: 36,
            h: 36,
            radius: 18,
            layout: "row",
            mainAlign: "center",
            crossAlign: "center",
            ...paint("basil", "paper", 2),
          },
          [text("Initials", "IO", "Caption", "paper", { letterSpacing: 0 }, "$initials")],
          "$avatar",
        ),
        row(
          "Meal row",
          {
            component: true,
            w: 344,
            gap: 16,
            padding: [12, 16, 12, 12],
            radius: 20,
            ...paint("surface"),
            effectStyle: "name:Raised",
          },
          [
            frame(
              "Thumb",
              {
                w: 48,
                h: 48,
                radius: 14,
                layout: "row",
                mainAlign: "center",
                crossAlign: "center",
                ...paint("saffron-soft"),
              },
              [icon("soup", 24, "brand", "$mealIcon")],
              "$mealThumb",
            ),
            col("Text", { gap: 2 }, [
              text("Title", "Miso aubergine bowls", "Label", "ink", {}, "$mealTitle"),
              text("Meta", "Thu · Theo cooks · 25 min", "Small", "muted", {}, "$mealMeta"),
            ]),
            icon("chevron-right", 20, "muted"),
          ],
          "$meal",
        ),
        frame(
          "Tab",
          {
            component: true,
            w: 72,
            h: 56,
            layout: "column",
            gap: 4,
            mainAlign: "center",
            crossAlign: "center",
          },
          [
            icon("calendar-days", 24, "muted", "$tabIcon"),
            text("Label", "Plan", "Caption", "muted", {}, "$tabLabel"),
          ],
          "$tab",
        ),
      ],
      "$sheet",
    ),
  );
  const id = (r: string) => b.ref(r);
  const btn = id("button");
  const tag = id("tag");
  const tab = id("tab");
  await b.apply("Variants and properties", [
    {
      op: "set",
      id: btn,
      props: {
        axes: { style: ["primary", "secondary", "quiet"], size: ["md", "sm"] },
        properties: {
          label: { type: "text", node: id("btnLabel") },
          icon: { type: "boolean", node: id("btnIcon") },
        },
      },
    },
    {
      op: "set",
      id: `${btn}@style=secondary`,
      props: { ...paint("surface", "line"), radius: 26 },
    },
    { op: "set", id: `${btn}@style=secondary/${id("btnLabel")}`, props: paint("ink") },
    { op: "set", id: `${btn}@style=secondary/${id("btnIcon")}`, props: paint(undefined, "ink", 1.75) },
    { op: "set", id: `${btn}@style=quiet`, props: { ...paint("sunken") } },
    { op: "set", id: `${btn}@style=quiet/${id("btnLabel")}`, props: paint("ink") },
    { op: "set", id: `${btn}@style=quiet/${id("btnIcon")}`, props: paint(undefined, "ink", 1.75) },
    { op: "set", id: `${btn}@size=sm`, props: { h: 44, padding: [0, 16, 0, 16], radius: 22 } },
    {
      op: "set",
      id: tag,
      props: {
        axes: { tone: ["saffron", "basil", "plain"] },
        properties: { label: { type: "text", node: id("tagLabel") } },
      },
    },
    { op: "set", id: `${tag}@tone=basil`, props: paint("basil-soft") },
    { op: "set", id: `${tag}@tone=plain`, props: paint("sunken") },
    {
      op: "set",
      id: id("avatar"),
      props: {
        axes: { tone: ["basil", "brand", "ink"] },
        properties: { initials: { type: "text", node: id("initials") } },
      },
    },
    { op: "set", id: `${id("avatar")}@tone=brand`, props: paint("brand", "paper", 2) },
    { op: "set", id: `${id("avatar")}@tone=ink`, props: paint("ink", "paper", 2) },
    {
      op: "set",
      id: id("meal"),
      props: {
        properties: {
          title: { type: "text", node: id("mealTitle") },
          meta: { type: "text", node: id("mealMeta") },
        },
        axes: { tone: ["saffron", "basil"] },
      },
    },
    { op: "set", id: `${id("meal")}@tone=basil/${id("mealThumb")}`, props: paint("basil-soft") },
    { op: "set", id: `${id("meal")}@tone=basil/${id("mealIcon")}`, props: paint(undefined, "basil", 2) },
    {
      op: "set",
      id: tab,
      props: {
        axes: { current: ["no", "yes"] },
        properties: { label: { type: "text", node: id("tabLabel") } },
      },
    },
    { op: "set", id: `${tab}@current=yes/${id("tabLabel")}`, props: paint("brand") },
    { op: "set", id: `${tab}@current=yes/${id("tabIcon")}`, props: paint(undefined, "brand", 2) },
  ]);
}

// ---------------------------------------------------------------------------------------------------------------
// Pieces that several templates share
// ---------------------------------------------------------------------------------------------------------------

const button = (b: Build, label: string, variant: Props = {}, props: Props = {}, ref?: string) =>
  instance(`Button ${label}`, b.ref("button"), { properties: { label }, variant, ...props }, ref);
const tag = (b: Build, label: string, tone = "saffron") =>
  instance("Tag", b.ref("tag"), { properties: { label }, variant: { tone } });
const avatar = (b: Build, initials: string, tone: string) =>
  instance(`Avatar ${initials}`, b.ref("avatar"), { properties: { initials }, variant: { tone } });
const meal = (b: Build, title: string, meta: string, tone = "saffron", props: Props = {}) =>
  instance(title, b.ref("meal"), { properties: { title, meta }, variant: { tone }, ...props });

/** A bowl of risotto from above, drawn on a 104 grid and scaled, each part on the brand's 4 px grid. */
function bowl(size: number): El {
  const k = size / 104;
  const snap = (v: number) => Math.round((v * k) / 4) * 4;
  const at = (name: string, x: number, y: number, d: number, colour: string) =>
    el("ellipse", name, {
      x: snap(x),
      y: snap(y),
      w: Math.max(4, snap(d)),
      h: Math.max(4, snap(d)),
      ...paint(colour),
    });
  return frame("Bowl", { w: size, h: size }, [
    at("Rim", 0, 0, 104, "surface"),
    at("Risotto", 12, 12, 80, "saffron-soft"),
    at("Leek 1", 28, 28, 20, "basil"),
    at("Leek 2", 60, 32, 16, "basil"),
    at("Leek 3", 36, 56, 24, "basil"),
    at("Char 1", 64, 60, 8, "ink"),
    at("Char 2", 52, 24, 8, "ink"),
  ]);
}
const ICONS = lucide.icons as unknown as Record<string, [string, string]>;
/** A Lucide outline at 24 px, its own coordinates: what an override of an icon's path takes. */
const glyphPath = (name: string) => (ICONS[name] as [string, string])[0];

/** The tonight card: the bowl on saffron, the dish, who cooks, and the start button. */
function tonight(b: Build, w: number | "fill", ref?: string): El {
  return col(
    "Tonight",
    { w, radius: 24, clip: true, ...paint("surface"), effectStyle: "name:Raised" },
    [
      row("Plate", { w: "fill", h: 112, mainAlign: "center", ...paint("saffron") }, [bowl(88)], ref),
      col("Details", { gap: 10, padding: [16, 20, 20, 20] }, [
        row("Top", { w: "fill", mainAlign: "space-between" }, [
          tag(b, "Tonight"),
          row("Cooks", { gap: -8, w: "hug" }, [avatar(b, "IO", "basil"), avatar(b, "TM", "brand")]),
        ]),
        text("Dish", "Charred leek risotto", "Headline", "ink", { w: "fill" }),
        row("Meta", { gap: 16, w: "hug" }, [
          row("Time", { gap: 6, w: "hug" }, [
            icon("clock", 16, "muted"),
            text("Minutes", "35 min", "Small", "muted"),
          ]),
          row("Serves", { gap: 6, w: "hug" }, [
            icon("users", 16, "muted"),
            text("People", "Serves 4", "Small", "muted"),
          ]),
          row("Cook", { gap: 6, w: "hug" }, [
            icon("chef-hat", 16, "muted"),
            text("Who", "Ines cooks", "Small", "muted"),
          ]),
        ]),
        button(b, "Start cooking", {}, { w: "fill" }),
      ]),
    ],
    ref,
  );
}

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
function statusBar(colour = "ink"): El {
  return row("Status bar", { w: "fill", h: 48, padding: [0, 28, 0, 32], mainAlign: "space-between" }, [
    text("Time", "9:41", "Label", colour),
    row("Signals", { gap: 6, w: "hug" }, [
      icon("signal", 16, colour),
      icon("wifi", 16, colour),
      icon("battery-full", 20, colour),
    ]),
  ]);
}
function tabBar(b: Build, current: number): El {
  const tabs: [string, string][] = [
    ["calendar-days", "Plan"],
    ["list-checks", "List"],
    ["book-open", "Recipes"],
    ["users", "Household"],
  ];
  return row(
    "Tab bar",
    {
      absolute: true,
      x: 0,
      y: 760,
      w: 390,
      h: 84,
      padding: [4, 24, 24, 24],
      mainAlign: "space-between",
      crossAlign: "start",
      ...paint("surface", "line"),
      strokeWidths: [1, 0, 0, 0],
    },
    tabs.map(([g, label], i) =>
      instance(`Tab ${label}`, b.ref("tab"), {
        properties: { label },
        variant: { current: i === current ? "yes" : "no" },
        [`o:${b.ref("tabIcon")}:d`]: glyphPath(g),
      }),
    ),
  );
}

/** The plan screen: the week, tonight's dish and what comes after. */
function home(b: Build, ref: string): El {
  return col(
    "Plan",
    { w: 390, h: 844, clip: true, gap: 0, ...paint("paper"), padding: [0, 0, 84, 0] },
    [
      statusBar(),
      col("Header", { gap: 4, padding: [4, 24, 0, 24] }, [
        text("Week", "Week of 14 April", "Small", "muted"),
        row("Title row", { w: "fill", mainAlign: "space-between" }, [
          text("Title", "This week", "Title", "ink"),
          row("Household", { gap: -8, w: "hug" }, [
            avatar(b, "IO", "basil"),
            avatar(b, "TM", "brand"),
            avatar(b, "+2", "ink"),
          ]),
        ]),
      ]),
      row(
        "Days",
        { w: "fill", gap: 6, padding: [16, 24, 0, 24] },
        DAYS.map((d, i) =>
          col(
            `Day ${d}`,
            {
              w: "fill",
              h: 64,
              gap: 2,
              radius: 16,
              mainAlign: "center",
              crossAlign: "center",
              ...(i === 2 ? paint("ink") : paint("surface", "line")),
            },
            [
              text("Weekday", d, "Caption", i === 2 ? "paper" : "muted"),
              text("Date", String(12 + i), "Label", i === 2 ? "paper" : "ink"),
            ],
          ),
        ),
        "$days",
      ),
      col("Tonight slot", { padding: [16, 24, 0, 24] }, [tonight(b, "fill")]),
      col("Coming up", { gap: 12, padding: [20, 24, 0, 24] }, [
        row("Heading row", { w: "fill", mainAlign: "space-between" }, [
          text("Heading", "Coming up", "Heading", "ink"),
          text("All", "All 5", "Small", "muted"),
        ]),
        meal(b, "Miso aubergine bowls", "Thu · Theo cooks · 25 min", "basil", { w: "fill" }),
        meal(b, "Lemon chickpea stew", "Fri · Ines cooks · 40 min", "saffron", { w: "fill" }),
      ]),
      tabBar(b, 0),
    ],
    `$${ref}`,
  );
}

/** The shared list: what to buy, by aisle, some of it bought. */
function list(b: Build, ref: string): El {
  const item = (name: string, qty: string, done: boolean) =>
    row(name, { w: "fill", h: 52, gap: 12, padding: [0, 16, 0, 16] }, [
      frame(
        "Tick",
        {
          w: 24,
          h: 24,
          radius: 12,
          layout: "row",
          mainAlign: "center",
          crossAlign: "center",
          ...(done ? paint("basil") : paint(undefined, "line", 2)),
        },
        done ? [icon("check", 16, "surface")] : [text("Blank", " ", "Caption", "muted")],
      ),
      text("Item", name, "Body", done ? "muted" : "ink", { w: "fill" }),
      text("Quantity", qty, "Mono", "muted"),
    ]);
  const aisle = (name: string, items: [string, string, boolean][]) =>
    col(name, { gap: 8 }, [
      text("Aisle", name.toUpperCase(), "Caption", "muted", { letterSpacing: 1 }),
      col(
        "Items",
        { radius: 20, clip: true, ...paint("surface", "line") },
        items.map(([n, q, d]) => item(n, q, d)),
      ),
    ]);
  return col(
    "List",
    { w: 390, h: 844, clip: true, ...paint("paper"), padding: [0, 0, 84, 0] },
    [
      statusBar(),
      col("Header", { gap: 4, padding: [8, 24, 0, 24] }, [
        text("Shared", "Shared with Ines and Theo", "Small", "muted"),
        text("Title", "Shopping list", "Title", "ink"),
      ]),
      col("Aisles", { gap: 20, padding: [20, 24, 0, 24] }, [
        aisle("Produce", [
          ["Leeks", "3", true],
          ["Lemons", "2", false],
          ["Baby spinach", "200 g", false],
        ]),
        aisle("Pantry", [
          ["Arborio rice", "500 g", true],
          ["Chickpeas", "2 tins", false],
          ["White miso", "1 jar", false],
        ]),
      ]),
      row("Add", { w: "fill", padding: [20, 24, 0, 24] }, [
        button(b, "Add an item", { style: "secondary" }, { w: "fill" }),
      ]),
      tabBar(b, 1),
    ],
    `$${ref}`,
  );
}

// ---------------------------------------------------------------------------------------------------------------
// The templates
// ---------------------------------------------------------------------------------------------------------------

/** The landing page, a responsive set: the component is the 1440 page, its width=390 variant the phone's. */
async function landing(b: Build): Promise<void> {
  const feature = (glyph: string, title: string, body: string) =>
    col(title, { gap: 16, padding: [32, 32, 32, 32], radius: 24, ...paint("paper") }, [
      row("Icon", { w: 48, h: 48, radius: 16, mainAlign: "center", ...paint("basil-soft") }, [
        icon(glyph, 24, "basil"),
      ]),
      text("Title", title, "Heading", "ink", { w: "fill" }),
      text("Body", body, "Body", "muted", { w: "fill" }),
    ]);
  await b.apply("Landing page", [{ op: "set", id: "p1", name: "Landing" }]);
  await b.tree(
    "Landing page",
    "p1",
    col(
      "Landing",
      { component: true, w: 1440, ...paint("paper") },
      [
        row(
          "Nav",
          { w: "fill", padding: [24, 80, 24, 80], mainAlign: "space-between" },
          [
            lockup(32),
            row(
              "Links",
              { gap: 40, w: "hug" },
              ["How it works", "Recipes", "Pricing"].map((l) => text(l, l, "Label", "muted")),
              "$links",
            ),
            button(b, "Get the app", { size: "sm" }, { properties: { label: "Get the app", icon: false } }),
          ],
          "$nav",
        ),
        row(
          "Hero",
          { w: "fill", gap: 64, padding: [48, 80, 96, 80] },
          [
            col("Copy", { gap: 24 }, [
              tag(b, "New: shared plans", "basil"),
              text("Headline", "Dinner, decided together.", "Display", "ink", { w: "fill" }, "$headline"),
              text(
                "Lead",
                "Tessel turns the week's meals into one plan the whole household shares: who cooks, what to buy, and what is still in the fridge.",
                "Body large",
                "muted",
                { w: "fill", maxW: 560 },
                "$lead",
              ),
              row(
                "Actions",
                { gap: 12, w: "fill" },
                [
                  button(b, "Get Tessel free"),
                  button(
                    b,
                    "See how it works",
                    { style: "secondary" },
                    { properties: { label: "See how it works", icon: false } },
                  ),
                ],
                "$actions",
              ),
              text("Note", "Free for households of up to six.", "Small", "muted"),
            ]),
            col(
              "Visual",
              {
                w: 560,
                gap: 16,
                padding: [48, 48, 48, 48],
                radius: 32,
                crossAlign: "center",
                ...paint("basil"),
              },
              [
                tonight(b, "fill"),
                meal(b, "Miso aubergine bowls", "Thu · Theo cooks · 25 min", "basil", { w: "fill" }),
              ],
              "$visual",
            ),
          ],
          "$hero",
        ),
        col(
          "How it works",
          { gap: 48, padding: [96, 80, 96, 80], ...paint("surface") },
          [
            col("Head", { gap: 12 }, [
              text("Eyebrow", "HOW IT WORKS", "Caption", "brand", { letterSpacing: 1 }),
              text("Title", "One plan for the whole household", "Title", "ink", { w: "fill" }, "$featTitle"),
            ]),
            row(
              "Cards",
              { w: "fill", gap: 24, crossAlign: "start" },
              [
                feature(
                  "calendar-days",
                  "Plan the week in one go",
                  "Drag meals onto days, and Tessel asks who is cooking. Everyone sees the same week.",
                ),
                feature(
                  "list-checks",
                  "A list that writes itself",
                  "Ingredients land on one shared list, by aisle, and tick off for everyone at once.",
                ),
                feature(
                  "refrigerator",
                  "Use what is left",
                  "Tell Tessel what is in the fridge and it moves the dishes that use it up the week.",
                ),
              ],
              "$cards",
            ),
          ],
          "$features",
        ),
        col(
          "Quote",
          { gap: 32, padding: [96, 80, 96, 80], crossAlign: "center" },
          [
            text(
              "Words",
              "\u201CWe stopped asking what is for dinner. The plan on the fridge door just says it.\u201D",
              "Title",
              "ink",
              { w: 880, align: "center" },
              "$quoteText",
            ),
            row("Who", { gap: 12, w: "hug" }, [
              avatar(b, "MR", "brand"),
              col("Name", { gap: 0, w: "hug" }, [
                text("Name", "Maren R.", "Label", "ink"),
                text("Household", "Cooks on Tuesdays, household of four", "Small", "muted"),
              ]),
            ]),
          ],
          "$quote",
        ),
        col(
          "Call to action",
          { padding: [0, 80, 96, 80] },
          [
            row(
              "Band",
              {
                w: "fill",
                gap: 32,
                padding: [56, 64, 56, 64],
                radius: 32,
                mainAlign: "space-between",
                ...paint("ink"),
              },
              [
                col("Words", { gap: 8 }, [
                  text(
                    "Title",
                    "Plan this week in five minutes.",
                    "Title",
                    "paper",
                    { w: "fill" },
                    "$ctaTitle",
                  ),
                  text("Body", "Free on your phone, for the whole household.", "Body large", "paper", {
                    w: "fill",
                  }),
                ]),
                button(b, "Get Tessel free"),
              ],
              "$band",
            ),
          ],
          "$ctaWrap",
        ),
        row(
          "Footer",
          {
            w: "fill",
            gap: 24,
            padding: [32, 80, 48, 80],
            mainAlign: "space-between",
            ...paint(undefined, "line"),
            strokeWidths: [1, 0, 0, 0],
          },
          [lockup(20), text("Fine print", "\u00A9 2026 Tessel, a fictional company.", "Small", "muted")],
          "$footer",
        ),
      ],
      "$landing",
    ),
  );
  const L = b.ref("landing");
  const at = (r: string, props: Props) => ({ op: "set", id: `${L}@width=390/${b.ref(r)}`, props });
  await b.apply("Phone width", [
    { op: "set", id: L, props: { axes: { width: ["1440", "390"] } } },
    { op: "set", id: `${L}@width=390`, props: { w: 390 } },
    at("nav", { padding: [16, 20, 16, 20] }),
    at("links", { visible: false }),
    at("hero", { layout: "column", gap: 40, padding: [24, 20, 56, 20] }),
    at("headline", { textStyle: b.ref("styleTitle") }),
    at("lead", { textStyle: b.ref("styleBody") }),
    at("actions", { wrap: true }),
    at("visual", { w: "fill", padding: [24, 24, 24, 24], radius: 24 }),
    at("features", { gap: 32, padding: [56, 20, 56, 20] }),
    at("featTitle", { textStyle: b.ref("styleHeadline") }),
    at("cards", { layout: "column", gap: 16 }),
    at("quote", { gap: 24, padding: [56, 20, 56, 20] }),
    at("quoteText", { w: "fill", textStyle: b.ref("styleHeadline") }),
    at("ctaWrap", { padding: [0, 20, 56, 20] }),
    at("band", { layout: "column", crossAlign: "start", gap: 24, padding: [32, 24, 32, 24], radius: 24 }),
    at("ctaTitle", { textStyle: b.ref("styleHeadline") }),
    at("footer", { layout: "column", crossAlign: "start", gap: 16, padding: [24, 20, 32, 20] }),
    {
      op: "create",
      kind: "instance",
      name: "Landing, 390",
      at: { parent: "p1" },
      props: { component: L, variant: { width: "390" }, x: 1540 },
    },
  ]);
}

/**
 * A video scene: a phone on the stage showing the plan screen, the title in by lines, the end card, and the music
 * slot. `calm`: the reduced-motion version, the same picture held still, no blocks and no sound.
 */
async function video(b: Build, name: string, calm: boolean): Promise<string> {
  const p = calm ? "calm" : "film";
  await b.apply(`${name}: scene`, [
    {
      op: "create",
      ref: `$${p}`,
      kind: "scene",
      name,
      at: { parent: "doc" },
      props: { w: 1920, h: 1080, duration: calm ? 4 : 9, fps: 30, background: light("saffron") },
    },
    {
      op: "create",
      ref: `$${p}Stage`,
      kind: "stage",
      name: "Stage",
      at: { parent: `$${p}` },
      props: { environment: "soft", shadow: 0.35 },
    },
    {
      op: "create",
      ref: `$${p}Camera`,
      kind: "camera",
      name: "Camera",
      at: { parent: `$${p}Stage` },
      props: { position: [-12, 2, 38], lookAt: [-8, 0, 0], fov: 30 },
    },
    {
      op: "create",
      ref: `$${p}Phone`,
      kind: "device",
      name: "Phone",
      at: { parent: `$${p}Stage` },
      props: { model: "phone", screen: b.ref("home"), finish: "graphite", rotation: [0, -16, 0] },
    },
  ]);
  const scene = b.ref(p);
  await b.tree(
    `${name}: words`,
    scene,
    text("Title", "Dinner, decided together.", "Poster", "ink", { x: 160, y: 380, w: 800 }, `$${p}Title`),
  );
  await b.tree(
    `${name}: line`,
    scene,
    text(
      "Line",
      "One shared plan for the week's meals.",
      "Headline",
      "ink",
      { x: 160, y: 668, w: 720 },
      `$${p}Line`,
    ),
  );
  if (calm) return scene;
  await b.tree(
    `${name}: end card`,
    scene,
    col(
      "End card",
      { x: 160, y: 476, w: 720, gap: 24, opacity: 0 },
      [
        lockup(64, "saffron"),
        text("Where", "Plan the week together at tessel.example", "Headline", "ink", { w: "fill" }),
      ],
      "$endCard",
    ),
  );
  // the title is split into its lines first: the fade out then names the frame that holds them
  await b.apply(`${name}: title by lines`, [
    { op: "stagger", children_of: b.ref(`${p}Title`), start: 0.4, step: 0.12 },
  ]);
  const { matches } = (await b.call("klein_find_nodes", {
    where: { name: "Title", kind: "frame", within: scene },
  })) as {
    matches: { id: string }[];
  };
  const title = matches[0]?.id;
  if (!title) throw new Error("the title was not split into lines");
  const block = (target: string, prop: string, from: unknown, to: unknown, t0: number, t1: number) => ({
    op: "create",
    kind: "block",
    name: `${prop} ${t0}`,
    at: { parent: scene },
    props: {
      target,
      prop,
      ...(from === undefined ? {} : { from }),
      to,
      t0,
      t1,
      ease: { spring: { bounce: 0 } },
    },
  });
  await b.apply(`${name}: motion`, [
    // the lines rise 24 px into place, so their frame, which hugs them at rest, is that much taller
    { op: "set", id: title, props: { h: 264 } },
    block(b.ref(`${p}Camera`), "position", [-4, 4, 50], [-12, 2, 38], 0, 4),
    block(b.ref(`${p}Phone`), "rotation", [0, -40, 0], [0, -16, 0], 0, 4),
    block(b.ref(`${p}Line`), "opacity", 0, 1, 1.4, 2),
    block(b.ref(`${p}Line`), "y", 692, 668, 1.4, 2),
    block(title, "opacity", undefined, 0, 5, 5.5),
    block(b.ref(`${p}Line`), "opacity", undefined, 0, 5, 5.5),
    block(b.ref("endCard"), "opacity", 0, 1, 5.8, 6.4),
    block(b.ref("endCard"), "y", 500, 476, 5.8, 6.4),
    // the slot: klein_import_asset a track, then set asset on it; without one the video is silent
    {
      op: "create",
      kind: "audio",
      name: "Music slot",
      at: { parent: scene },
      props: { start: 0, fadeIn: 0.5, fadeOut: 2, gain: -6 },
    },
  ]);
  await b.apply(`${name}: days on the screen`, [
    { op: "stagger", children_of: b.ref("days"), start: 1.2, step: 0.06 },
  ]);
  return scene;
}

async function launchVideo(b: Build): Promise<void> {
  const film = await video(b, "Launch video", false);
  const calm = await video(b, "Launch video, reduced motion", true);
  await b.apply("Reduced motion", [{ op: "set", id: film, props: { reducedMotion: calm } }]);
}

/** Square posts for a feed, 1080 by 1080: the announcement and the dish of the week. */
async function squares(b: Build): Promise<void> {
  await b.apply("Posts page", [{ op: "set", id: "p1", name: "Posts" }]);
  await b.tree(
    "Announcement",
    "p1",
    col(
      "Announcement",
      { w: 1080, h: 1080, gap: 0, padding: [80, 80, 80, 80], mainAlign: "space-between", ...paint("paper") },
      [
        row("Top", { w: "fill", mainAlign: "space-between" }, [
          lockup(48),
          text("Now", "Now on your phone", "Heading", "muted"),
        ]),
        text("Headline", "Dinner, decided together.", "Poster", "ink", { w: "fill" }),
        row("Bottom", { w: "fill", gap: 24, crossAlign: "end" }, [
          col("Plan", { gap: 16, padding: [32, 32, 32, 32], radius: 32, ...paint("saffron") }, [
            meal(b, "Charred leek risotto", "Wed · Ines cooks · 35 min", "saffron", { w: "fill" }),
            meal(b, "Miso aubergine bowls", "Thu · Theo cooks · 25 min", "basil", { w: "fill" }),
          ]),
          text("Where", "tessel.example", "Heading", "muted"),
        ]),
      ],
    ),
  );
  await b.tree(
    "Dish of the week",
    "p1",
    col(
      "Dish of the week",
      { x: 1160, w: 1080, h: 1080, gap: 48, padding: [80, 80, 80, 80], ...paint("basil") },
      [
        row("Top", { w: "fill", mainAlign: "space-between" }, [
          text("Eyebrow", "DISH OF THE WEEK", "Label", "paper", { letterSpacing: 2 }),
          text("Number", "No. 14", "Mono", "paper"),
        ]),
        row("Plate", { w: "fill", h: "fill", mainAlign: "center" }, [bowl(520)]),
        col("Words", { gap: 16 }, [
          text("Dish", "Charred leek risotto", "Display", "paper", { w: "fill" }),
          text("Meta", "35 minutes, serves four, and it uses up the leeks.", "Body large", "paper", {
            w: "fill",
          }),
        ]),
      ],
    ),
  );
}

/** Stories, 1080 by 1920: a question and the week. */
async function stories(b: Build): Promise<void> {
  await b.apply("Stories page", [{ op: "set", id: "p1", name: "Stories" }]);
  const footer = (colour: string) =>
    row("Swipe", { w: "fill", gap: 12, mainAlign: "center" }, [
      text("Words", "Plan yours at tessel.example", "Heading", colour),
      icon("arrow-up-right", 24, colour),
    ]);
  await b.tree(
    "Question",
    "p1",
    col(
      "Question",
      { w: 1080, h: 1920, padding: [160, 80, 160, 80], mainAlign: "space-between", ...paint("basil") },
      [
        lockup(48, "basil"),
        col("Middle", { gap: 64 }, [
          text("Headline", "What's for dinner tonight?", "Poster", "paper", { w: "fill" }),
          tonight(b, "fill"),
        ]),
        footer("paper"),
      ],
    ),
  );
  await b.tree(
    "The week",
    "p1",
    col(
      "The week",
      { x: 1160, w: 1080, h: 1920, padding: [160, 80, 160, 80], mainAlign: "space-between", ...paint("ink") },
      [
        col("Top", { gap: 48 }, [
          lockup(48, "ink"),
          text("Headline", "Five dinners.\nFour cooks.\nOne list.", "Display", "paper", { w: "fill" }),
        ]),
        col(
          "Days",
          { gap: 16 },
          [
            ["Mon", "Lemon chickpea stew", "Ines"],
            ["Tue", "Green shakshuka", "Maren"],
            ["Wed", "Charred leek risotto", "Ines"],
            ["Thu", "Miso aubergine bowls", "Theo"],
            ["Fri", "Pizza night", "Everyone"],
          ].map(([d, dish, who], i) =>
            row(
              `${d}`,
              {
                w: "fill",
                gap: 24,
                padding: [28, 32, 28, 32],
                radius: 24,
                ...paint(i === 2 ? "saffron" : "surface"),
              },
              [
                text("Day", String(d), "Mono", i === 2 ? "ink" : "muted"),
                text("Dish", String(dish), "Headline", "ink", { w: "fill" }),
                text("Who", String(who), "Body", i === 2 ? "ink" : "muted"),
              ],
            ),
          ),
        ),
        footer("paper"),
      ],
    ),
  );
}

/** The foundations sheet: colours in both modes, type, every component's variants, and the logo. */
async function foundations(b: Build): Promise<void> {
  const swatch = (v: string, mode: "light" | "dark") =>
    col(v, { w: 152, gap: 8 }, [
      frame("Chip", { w: "fill", h: 88, radius: 16, ...paint(v, "line") }),
      text("Name", v, "Label", "ink"),
      text("Value", mode === "light" ? light(v) : dark(v), "Mono", "muted"),
    ]);
  const section = (title: string, note: string, children: El[], props: Props = {}) =>
    col(title, { gap: 24, ...props }, [
      col("Head", { gap: 4 }, [
        text("Title", title, "Headline", "ink"),
        text("Note", note, "Body", "muted", { w: "fill" }),
      ]),
      ...children,
    ]);
  const palette = (mode: "light" | "dark") =>
    row(
      mode === "light" ? "Light" : "Dark",
      {
        w: "fill",
        wrap: true,
        gap: 24,
        padding: [32, 32, 32, 32],
        radius: 24,
        crossAlign: "start",
        ...paint("paper", "line"),
        ...(mode === "dark" ? { mode: "dark" } : {}),
      },
      Object.keys(COLOURS).map((v) => swatch(v, mode)),
    );
  await b.apply("Foundations page", [{ op: "set", id: "p1", name: "Foundations" }]);
  await b.tree(
    "Foundations",
    "p1",
    col("Foundations", { w: 1440, gap: 80, padding: [80, 80, 96, 80], ...paint("surface") }, [
      row("Header", { w: "fill", mainAlign: "space-between", crossAlign: "end" }, [
        col("Title", { gap: 16, w: "hug" }, [lockup(48), text("What", "Design system", "Display", "ink")]),
        text("Version", "v1.0, April 2026", "Mono", "muted"),
      ]),
      section(
        "Colour",
        "Twelve colours, each with a light and a dark value. Bind to them by name; a frame set to dark draws its layers in the dark values.",
        [palette("light"), palette("dark")],
      ),
      section(
        "Type",
        "Hanken Grotesk for everything, Commit Mono for quantities and values. Sizes and weights come from these styles only.",
        [
          col(
            "Ramp",
            { gap: 20, padding: [32, 32, 32, 32], radius: 24, ...paint("paper", "line") },
            Object.entries(STYLES)
              .filter(([n]) => n !== "Poster")
              .map(([n, st]) =>
                row(n, { w: "fill", gap: 32, crossAlign: "baseline" }, [
                  text("Spec", `${n}  ${String(st.size)}/${String(st.weight)}`, "Mono", "muted", { w: 240 }),
                  text("Sample", n === "Mono" ? "500 g arborio rice" : "Charred leek risotto", n, "ink", {
                    w: "fill",
                  }),
                ]),
              ),
          ),
        ],
      ),
      section(
        "Components",
        "Button in three styles and two sizes, tags, avatars, the meal row and the tab. Every one is a component with properties.",
        [
          row("Buttons", { w: "fill", gap: 16, wrap: true }, [
            button(b, "Primary"),
            button(b, "Secondary", { style: "secondary" }),
            button(b, "Quiet", { style: "quiet" }),
            button(b, "Small", { size: "sm" }),
            button(
              b,
              "Small secondary",
              { size: "sm", style: "secondary" },
              { properties: { label: "Small secondary", icon: false } },
            ),
          ]),
          row("Small parts", { w: "fill", gap: 32 }, [
            row("Tags", { gap: 8, w: "hug" }, [
              tag(b, "Tonight"),
              tag(b, "Vegetarian", "basil"),
              tag(b, "30 min", "plain"),
            ]),
            row("Avatars", { gap: 8, w: "hug" }, [
              avatar(b, "IO", "basil"),
              avatar(b, "TM", "brand"),
              avatar(b, "MR", "ink"),
            ]),
            row("Tabs", { gap: 8, w: "hug" }, [
              instance("Tab Plan", b.ref("tab"), {
                properties: { label: "Plan" },
                variant: { current: "yes" },
              }),
              instance("Tab List", b.ref("tab"), {
                properties: { label: "List" },
                [`o:${b.ref("tabIcon")}:d`]: glyphPath("list-checks"),
              }),
            ]),
          ]),
          row("Cards", { w: "fill", gap: 24, crossAlign: "start" }, [
            col("Rows", { w: 400, gap: 12 }, [
              meal(b, "Miso aubergine bowls", "Thu · Theo cooks · 25 min", "basil", { w: "fill" }),
              meal(b, "Lemon chickpea stew", "Fri · Ines cooks · 40 min", "saffron", { w: "fill" }),
            ]),
            tonight(b, 400),
          ]),
        ],
      ),
      section(
        "Logo",
        "The mark is four tiles of a tessellation. Keep a clear space of half its size around it.",
        [
          frame("logos", { w: "fill", h: "hug", layout: "row", gap: 24 }, [
            row(
              "On paper",
              { w: "fill", h: 200, mainAlign: "center", radius: 24, ...paint("paper", "line") },
              [lockup(48)],
            ),
            row("On ink", { w: "fill", h: 200, mainAlign: "center", radius: 24, ...paint("ink") }, [
              lockup(48, "ink"),
            ]),
            row("On basil", { w: "fill", h: 200, mainAlign: "center", radius: 24, ...paint("basil") }, [
              lockup(48, "basil"),
            ]),
            row("Mark", { w: 200, h: 200, mainAlign: "center", radius: 24, ...paint("saffron") }, [
              mark(96, "saffron"),
            ]),
          ]),
        ],
      ),
    ]),
  );
}

type Builder = (b: Build) => Promise<void>;
const rules = (b: Build) => b.apply("Brand rules", [{ op: "set", id: "doc", props: { brand: BRAND } }]);
const BUILDERS: Record<Template, Builder> = {
  "mobile-app": async (b) => {
    await system(b);
    await screens(b);
  },
  landing: async (b) => {
    await system(b);
    await landing(b);
  },
  "launch-video": async (b) => {
    await system(b);
    await screens(b);
    await launchVideo(b);
  },
  "social-square": async (b) => {
    await system(b);
    await squares(b);
  },
  "social-story": async (b) => {
    await system(b);
    await stories(b);
  },
  "design-system": async (b) => {
    await system(b);
    await foundations(b);
    await rules(b);
  },
  "launch-kit": async (b) => {
    await system(b);
    await foundations(b);
    await b.apply("Screens page", [
      { op: "create", ref: "$screens", kind: "page", name: "Screens", at: { parent: "doc", after: "p1" } },
    ]);
    await screens(b, b.ref("screens"));
    // the video first: a stagger on the plan's days goes to the first scene whose device shows it
    await launchVideo(b);
    await hero(b);
    // the code manifest klein pack reads: each export adds its frame's entry
    await b.call("klein_export", { target: b.ref("home"), format: "react", save_as: "plan" });
    await b.call("klein_export", { target: b.ref("list"), format: "html", save_as: "list" });
    await rules(b);
  },
};

/** A still stage: both screens on two phones, from the hero angle. Nothing moves, so it needs no calmer scene. */
async function hero(b: Build): Promise<void> {
  await b.apply("Hero shot", [
    {
      op: "create",
      ref: "$hero",
      kind: "scene",
      name: "Hero shot",
      at: { parent: "doc" },
      props: { w: 1600, h: 1200, duration: 1, fps: 30, background: light("basil-soft") },
    },
    {
      op: "create",
      ref: "$heroStage",
      kind: "stage",
      name: "Stage",
      at: { parent: "$hero" },
      props: { environment: "soft", shadow: 0.4 },
    },
    {
      op: "create",
      kind: "camera",
      name: "Camera",
      at: { parent: "$heroStage" },
      props: { position: [0, 5, 44], lookAt: [0, 0, -2], fov: 30 },
    },
    {
      op: "create",
      kind: "device",
      name: "Plan phone",
      at: { parent: "$heroStage" },
      props: {
        model: "phone",
        screen: b.ref("home"),
        finish: "graphite",
        position: [-5, 0, 0],
        rotation: [0, 14, 0],
      },
    },
    {
      op: "create",
      kind: "device",
      name: "List phone",
      at: { parent: "$heroStage" },
      props: {
        model: "phone",
        screen: b.ref("list"),
        finish: "sand",
        position: [5, 0, -4],
        rotation: [0, -14, 0],
      },
    },
  ]);
}

/** The plan and list screens, and the plan again in dark mode, on `page` (the first page, renamed, by default). */
async function screens(b: Build, page = "p1"): Promise<void> {
  if (page === "p1") await b.apply("Screens page", [{ op: "set", id: "p1", name: "Screens" }]);
  await b.tree("Plan screen", page, home(b, "home"));
  await b.tree("List screen", page, list(b, "list"));
  await b.apply("Place the screens and a dark plan", [
    { op: "set", id: b.ref("list"), props: { x: 450 } },
    { op: "copy", id: b.ref("home"), ref: "$homeDark", at: { parent: page } },
    { op: "set", id: "$homeDark", name: "Plan, dark", props: { x: 900, mode: "dark" } },
  ]);
}

/** The template's document, built and checked, as the bytes of the file. `look`: a folder for a PNG per screen. */
export async function buildTemplate(name: Template, look?: string): Promise<string> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "klein-template-")));
  try {
    mkdirSync(join(root, ".git"));
    const ctx: Ctx = {
      actor: { kind: "user", id: "user:make-templates", name: "make-templates" },
      roots: [root],
      workspace: openWorkspace({ journalDir: join(root, ".journal") }),
    };
    const doc = `${name}.klein`;
    const b = new Build(ctx, doc);
    refs = 0;
    await b.call("klein_create_document", { name: TITLES[name] });
    await BUILDERS[name](b);
    const outline = (await b.call("klein_get_outline", { depth: 2, limit: 200 })).nodes as {
      id: string;
      name: string;
      kind: string;
      parent: string | null;
    }[];
    const problems: string[] = [];
    for (const n of outline.filter((x) => x.kind === "page" || x.kind === "scene")) {
      const { issues } = (await b.call("klein_check", { target: n.id })) as { issues: Props[] };
      for (const i of issues) problems.push(`${n.name}: ${i.code} ${String(i.name)} ${String(i.message)}`);
    }
    if (look)
      for (const n of outline.filter((x) => x.kind === "frame" || x.kind === "instance")) {
        const r = await callTool(ctx, "klein_render_image", { doc, target: n.id, max_px: 2048 });
        const png = "images" in r ? r.images?.[0] : undefined;
        if (png)
          writeFileSync(
            join(look, `${name}-${n.name.replace(/[^A-Za-z0-9]+/g, "-")}.png`),
            Buffer.from(png.data, "base64"),
          );
      }
    if (problems.length) throw new Error(`${name} has issues:\n${problems.join("\n")}`);
    const saved = parse(JSON.parse(readFileSync(join(root, doc), "utf8")));
    if (!saved.ok) throw new Error(`${doc} does not parse`);
    let n = 0;
    const copy = fromKit(saved.doc, TITLES[name], {
      whole: true,
      mint: () => `t_${(n++).toString(36)}` as Id,
    });
    return serialize(copy);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const TITLES: Record<Template, string> = {
  "mobile-app": "Tessel app",
  landing: "Tessel landing page",
  "launch-video": "Tessel launch video",
  "social-square": "Tessel square posts",
  "social-story": "Tessel stories",
  "design-system": "Tessel design system",
  "launch-kit": "Tessel launch kit",
};

if (import.meta.main) {
  const dir = "packages/host/templates";
  mkdirSync(dir, { recursive: true });
  const args = process.argv.slice(2);
  const look = args.find((a) => a.startsWith("--look="))?.slice(7);
  const names = args.filter((a) => !a.startsWith("--")) as Template[];
  for (const name of names.length ? names : TEMPLATES) {
    const bytes = await buildTemplate(name, look);
    writeFileSync(join(dir, `${name}.klein`), bytes);
    console.log(`${dir}/${name}.klein: ${bytes.length} bytes`);
  }
}
