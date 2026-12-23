// The plugin's JSON export (serialize.ts) and its import (build.ts) as pure functions: Plugin API nodes become
// the REST file shape Klein reads, and a file Klein wrote becomes layers through a fake of the Plugin API.
import { readFileSync } from "node:fs";
import { serialize } from "@klein/core";
import { fromFigma } from "../../packages/host/src/figma/from-figma.ts";
import type { FigmaFile } from "../../packages/host/src/figma/rest.ts";
import { toFigma } from "../../packages/host/src/figma/to-figma.ts";
import {
  type Api,
  buildFile,
  gradientTransform,
  type Live,
  type LiveCollection,
  styleName,
} from "./build.ts";
import { exportFile, type Lookups, type PluginNode, paintOf } from "./serialize.ts";

const MIXED = Symbol("mixed");
const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
const at = (x: number, y: number): [[number, number, number], [number, number, number]] => [
  [1, 0, x],
  [0, 1, y],
];
const none: Lookups = { mainOf: () => undefined, styleOf: () => undefined };

test("gradient handles survive the Plugin API's transform both ways", () => {
  for (const [handles, radial] of [
    [
      [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
        { x: -0.5, y: 0.5 },
      ],
      false,
    ],
    [
      [
        { x: 0.2, y: 0.5 },
        { x: 0.9, y: 0.5 },
        { x: 0.2, y: 1 },
      ],
      false,
    ],
    [
      [
        { x: 0.5, y: 0.5 },
        { x: 1, y: 0.5 },
        { x: 0.5, y: 1 },
      ],
      true,
    ],
  ] as const) {
    const paint = paintOf(
      {
        type: radial ? "GRADIENT_RADIAL" : "GRADIENT_LINEAR",
        gradientTransform: gradientTransform(handles, radial),
        gradientStops: [],
      },
      new Set(),
    );
    const back = (paint as { gradientHandlePositions: { x: number; y: number }[] }).gradientHandlePositions;
    for (const [i, h] of handles.entries()) {
      expect(back[i]?.x).toBeCloseTo(h.x, 3);
      expect(back[i]?.y).toBeCloseTo(h.y, 3);
    }
  }
});

test("font styles by weight", () => {
  expect([styleName(), styleName(700), styleName(600, true), styleName(400, true)]).toEqual([
    "Regular",
    "Bold",
    "SemiBold Italic",
    "Italic",
  ]);
});

test("the export: auto layout, mixed text as runs, images by hash, an instance's main component, variables", () => {
  const card: PluginNode = {
    id: "1:1",
    name: "Card",
    type: "FRAME",
    absoluteBoundingBox: box(100, 100, 200, 80),
    relativeTransform: at(100, 100),
    width: 200,
    height: 80,
    fills: [
      {
        type: "SOLID",
        color: { r: 1, g: 1, b: 1 },
        boundVariables: { color: { type: "VARIABLE_ALIAS", id: "V:1" } },
      },
    ],
    layoutMode: "VERTICAL",
    itemSpacing: 8,
    paddingTop: 12,
    paddingRight: 12,
    paddingBottom: 12,
    paddingLeft: 12,
    layoutSizingHorizontal: "FIXED",
    layoutSizingVertical: "HUG",
    cornerRadius: MIXED,
    topLeftRadius: 4,
    topRightRadius: 4,
    bottomRightRadius: 0,
    bottomLeftRadius: 0,
    children: [
      {
        id: "1:2",
        name: "Title",
        type: "TEXT",
        absoluteBoundingBox: box(112, 112, 176, 20),
        width: 176,
        height: 20,
        characters: "Hi there",
        fontName: MIXED,
        fontSize: 16,
        fontWeight: MIXED,
        fills: MIXED,
        layoutSizingHorizontal: "FILL",
        layoutSizingVertical: "HUG",
        getStyledTextSegments: () => [
          {
            start: 0,
            end: 3,
            fontName: { family: "Hanken Grotesk", style: "Bold" },
            fontSize: 16,
            fontWeight: 700,
            fills: [{ type: "SOLID", color: { r: 0, g: 0, b: 0 } }],
            textDecoration: "NONE",
            hyperlink: null,
          },
          {
            start: 3,
            end: 8,
            fontName: { family: "Hanken Grotesk", style: "Regular" },
            fontSize: 16,
            fontWeight: 400,
            fills: [{ type: "SOLID", color: { r: 1, g: 0, b: 0 } }],
            textDecoration: "NONE",
            hyperlink: null,
          },
        ],
      },
      {
        id: "1:3",
        name: "Photo",
        type: "RECTANGLE",
        absoluteBoundingBox: box(112, 140, 40, 40),
        width: 40,
        height: 40,
        fills: [{ type: "IMAGE", imageHash: "h1", scaleMode: "FILL" }],
      },
      {
        id: "1:4",
        name: "Badge",
        type: "INSTANCE",
        absoluteBoundingBox: box(160, 140, 20, 20),
        width: 20,
        height: 20,
        children: [],
      },
    ],
  };
  const { file, images } = exportFile(
    "Doc",
    [{ id: "0:1", name: "Page", layers: [card] }],
    { ...none, mainOf: (n) => (n.id === "1:4" ? "9:9" : undefined) },
    {
      variableCollections: {
        C: { id: "C", name: "Theme", modes: [{ modeId: "m", name: "Light" }], defaultModeId: "m" },
      },
      variables: {
        "V:1": {
          id: "V:1",
          name: "surface",
          variableCollectionId: "C",
          resolvedType: "COLOR",
          valuesByMode: { m: { r: 1, g: 1, b: 1, a: 1 } },
        },
      },
    },
  );
  expect([...images]).toEqual(["h1"]);
  const node = file.document?.children?.[0]?.children?.[0];
  expect(node?.children?.[2]?.componentId).toBe("9:9");
  expect(node?.rectangleCornerRadii).toEqual([4, 4, 0, 0]);
  const { doc, warnings } = fromFigma(file, { images: new Map([["h1", "b".repeat(64)]]) });
  const by = (name: string) => [...doc.nodes.values()].find((n) => n.name === name);
  expect(by("Card")?.props).toMatchObject({
    layout: "column",
    gap: 8,
    padding: [12, 12, 12, 12],
    w: 200,
    h: "hug",
    radius: 4,
    bind: { "fills[0].color": by("surface")?.id },
  });
  expect(by("Title")?.props).toMatchObject({
    content: "Hi there",
    w: "fill",
    // the first segment is the base style; the rest are runs of what differs from it
    weight: 700,
    fills: [{ kind: "solid", color: "#000000" }],
    runs: [{ start: 3, end: 8, weight: 400, color: "#FF0000" }],
  });
  expect(by("Photo")?.props.fills).toEqual([{ kind: "image", asset: "b".repeat(64), fit: "cover" }]);
  expect(warnings).toEqual([
    "corner radii that differ per corner on frames: the largest is used",
    "instances of components that are not in the file: detached into frames",
  ]);
});

/** A fake of the parts of the Plugin API build.ts calls: layers are plain objects that record what is set. */
function fakeApi() {
  let serial = 0;
  const calls: string[] = [];
  const live = (type: string, id = `L${++serial}`): Live => {
    const kids: Live[] = [];
    const node: Live = {
      id,
      name: "",
      type,
      get children() {
        return kids;
      },
      appendChild(c: Live) {
        kids.push(c);
      },
      remove() {},
      resize(w: number, h: number) {
        node.width = w;
        node.height = h;
      },
      addComponentProperty(name: string) {
        return `${name}#${serial}:0`;
      },
      setProperties(values: Record<string, string | boolean>) {
        calls.push(`${node.name}.setProperties ${JSON.stringify(values)}`);
      },
      setBoundVariable() {},
      setExplicitVariableModeForCollection(_c: LiveCollection, mode: string) {
        calls.push(`${node.name}.mode ${mode}`);
      },
      setRangeFontSize() {},
      setRangeFontName() {},
      setRangeFills() {},
      setRangeTextDecoration() {},
      setRangeHyperlink() {},
      createInstance() {
        const copy = (src: Live, prefix: string): Live => {
          const c = live(
            src.type === "COMPONENT" ? "INSTANCE" : src.type,
            src === node ? `L${++serial}` : `I${prefix};${src.id}`,
          );
          for (const [k, v] of Object.entries(src))
            if (!["id", "type", "children"].includes(k) && typeof v !== "function") c[k] = v;
          for (const ch of src.children ?? []) c.appendChild?.(copy(ch, prefix));
          return c;
        };
        const made = copy(node, `L${serial + 1}`);
        return made;
      },
    };
    return node;
  };
  const collection = (name: string): LiveCollection => {
    const modes = [{ modeId: `${name}:0`, name: "Mode 1" }];
    return {
      id: name,
      modes,
      renameMode(id, n) {
        const m = modes.find((x) => x.modeId === id);
        if (m) m.name = n;
      },
      addMode(n) {
        modes.push({ modeId: `${name}:${modes.length}`, name: n });
        return `${name}:${modes.length - 1}`;
      },
    };
  };
  const api: Api = {
    createPage: () => live("PAGE"),
    createFrame: () => live("FRAME"),
    createRectangle: () => live("RECTANGLE"),
    createEllipse: () => live("ELLIPSE"),
    createLine: () => live("LINE"),
    createText: () => live("TEXT"),
    createComponent: () => live("COMPONENT"),
    createNodeFromSvg: () => live("FRAME"),
    group: (nodes, parent) => {
      const g = live("GROUP");
      for (const n of nodes) g.appendChild?.(n);
      parent.appendChild?.(g);
      return g;
    },
    combineAsVariants: (nodes, parent) => {
      calls.push(`combineAsVariants ${nodes.map((n) => n.name).join(" | ")}`);
      const set = live("COMPONENT_SET");
      for (const n of nodes) set.appendChild?.(n);
      parent.appendChild?.(set);
      return set;
    },
    loadFontAsync: async (f) => {
      if (f.family !== "Inter") throw new Error("no such font");
    },
    createImage: () => ({ hash: "img" }),
    base64Decode: () => new Uint8Array(),
    variables: {
      createVariableCollection: collection,
      createVariable: (name) => ({
        id: name,
        setValueForMode: (m, v) => calls.push(`${name}[${m}] = ${JSON.stringify(v)}`),
      }),
      createVariableAlias: (v) => ({ type: "VARIABLE_ALIAS", id: v.id }),
      setBoundVariableForPaint: (p) => p,
    },
  };
  return { api, calls };
}

const fixture = (name: string) =>
  JSON.parse(
    readFileSync(new URL(`../../fixtures/figma/${name}.json`, import.meta.url), "utf8"),
  ) as FigmaFile;
/** A Klein document as `klein export figma` writes it for the plugin. */
const viaKlein = (name: string) => toFigma(JSON.parse(serialize(fromFigma(fixture(name)).doc))).file;

test("the import builds a component set, instances with their properties and text overrides", async () => {
  const { api, calls } = fakeApi();
  const { pages, warnings, layers } = await buildFile(viaKlein("components"), api);
  expect(pages.map((p) => p.name)).toEqual(["Components"]);
  expect(layers).toBeGreaterThan(20);
  expect(calls).toContain(
    "combineAsVariants size=Small, style=Primary | size=Small, style=Ghost | size=Large, style=Primary | size=Large, style=Ghost",
  );
  expect(calls.filter((c) => c.includes("setProperties"))).toEqual(
    expect.arrayContaining([
      expect.stringMatching(/^Cancel\.setProperties \{"label#\d+:0":"Cancel","showIcon#\d+:0":false\}$/),
    ]),
  );
  // the danger button's label is the copy's own text
  const all: Live[] = [];
  const stack = [...pages];
  for (let n = stack.pop(); n; n = stack.pop()) {
    all.push(n);
    stack.push(...(n.children ?? []));
  }
  const danger = all.find((n) => n.name === "Danger");
  expect(danger?.children?.find((c) => c.type === "TEXT")?.characters).toBe("Delete");
  expect(warnings).toEqual(['font "Hanken Grotesk" is not available in Figma: Inter is used (3)']);
});

test("the import makes variables with their modes and sets a frame's mode", async () => {
  const { api, calls } = fakeApi();
  const { warnings } = await buildFile(viaKlein("variables"), api);
  expect(calls).toContain('surface[Theme:1] = {"r":0.0667,"g":0.0941,"b":0.1529,"a":1}');
  expect(calls).toContain("Status dark.mode Theme:1");
  expect(warnings).toEqual(['font "Hanken Grotesk" is not available in Figma: Inter is used (2)']);
});
