// fromFigma and toFigma as pure functions: every mapped property, the warnings, and hostile or huge input.
import { readFileSync } from "node:fs";
import { type Doc, MAX_NODES, oddValue } from "@klein/core";
import { figmaKey } from "../src/figma/client.ts";
import { FigmaRefused, fromFigma, unique } from "../src/figma/from-figma.ts";
import type { FigmaFile, FigmaNode } from "../src/figma/rest.ts";
import { toFigma } from "../src/figma/to-figma.ts";

let serial = 0;
const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
const node = (type: string, extra: Partial<FigmaNode> = {}): FigmaNode => ({
  id: `9:${++serial}`,
  name: `${type} ${serial}`,
  type,
  absoluteBoundingBox: box(0, 0, 100, 50),
  size: { x: 100, y: 50 },
  ...extra,
});
const fileOf = (children: FigmaNode[], extra: Partial<FigmaFile> = {}): FigmaFile => ({
  name: "Test",
  document: {
    id: "0:0",
    type: "DOCUMENT",
    children: [{ id: "0:1", name: "Page", type: "CANVAS", children }],
  },
  ...extra,
});
const red = { r: 1, g: 0, b: 0, a: 1 };
const solid = (c = red, extra = {}) => ({ type: "SOLID" as const, color: c, ...extra });
/** The one layer a file of one layer becomes, and the warnings. */
function one(n: FigmaNode, extra: Partial<FigmaFile> = {}, images = new Map<string, string>()) {
  const r = fromFigma(fileOf([n], extra), { images });
  const out = [...r.doc.nodes.values()].find((x) => x.parent === "p1");
  return { props: out?.props ?? {}, kind: out?.kind, warnings: r.warnings, doc: r.doc, name: out?.name };
}
const read = (name: string) =>
  JSON.parse(
    readFileSync(new URL(`../../../fixtures/figma/${name}.json`, import.meta.url), "utf8"),
  ) as FigmaFile;
const byName = (doc: Doc, name: string) => [...doc.nodes.values()].find((n) => n.name === name);

describe("paints", () => {
  test("solid with alpha and paint opacity; hidden paints left out", () => {
    const { props } = one(
      node("RECTANGLE", {
        fills: [solid({ r: 0, g: 0.5, b: 1, a: 0.5 }, { opacity: 0.5 }), solid(red, { visible: false })],
      }),
    );
    expect(props.fills).toEqual([{ kind: "solid", color: "#0080FF40" }]);
  });
  test("linear and radial gradients in the unit box; angular is its first colour, warned", () => {
    const stops = [
      { position: 0, color: red },
      { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
    ];
    const { props, warnings } = one(
      node("RECTANGLE", {
        size: { x: 100, y: 100 },
        fills: [
          {
            type: "GRADIENT_LINEAR",
            gradientHandlePositions: [
              { x: 0, y: 0 },
              { x: 1, y: 1 },
              { x: 0, y: 1 },
            ],
            gradientStops: stops,
          },
          {
            type: "GRADIENT_RADIAL",
            gradientHandlePositions: [
              { x: 0.5, y: 0.5 },
              { x: 1, y: 0.5 },
              { x: 0.5, y: 1 },
            ],
            gradientStops: stops,
          },
          { type: "GRADIENT_ANGULAR", gradientHandlePositions: [], gradientStops: stops },
        ],
      }),
    );
    expect(props.fills).toEqual([
      {
        kind: "linear",
        from: [0, 0],
        to: [1, 1],
        stops: [
          { at: 0, color: "#FF0000" },
          { at: 1, color: "#0000FF" },
        ],
      },
      {
        kind: "radial",
        center: [0.5, 0.5],
        radius: 0.5,
        stops: [
          { at: 0, color: "#FF0000" },
          { at: 1, color: "#0000FF" },
        ],
      },
      { kind: "solid", color: "#FF0000" },
    ]);
    expect(warnings).toEqual(["angular and diamond gradients: drawn in their first colour"]);
  });
  test("image fills by their asset; one not fetched is warned; tile is cover, warned", () => {
    const hash = "a".repeat(64);
    const { props, warnings } = one(
      node("RECTANGLE", {
        fills: [
          { type: "IMAGE", imageRef: "r1", scaleMode: "FIT" },
          { type: "IMAGE", imageRef: "r1", scaleMode: "TILE" },
          { type: "IMAGE", imageRef: "missing", scaleMode: "FILL" },
        ],
      }),
      {},
      new Map([["r1", hash]]),
    );
    expect(props.fills).toEqual([
      { kind: "image", asset: hash, fit: "contain" },
      { kind: "image", asset: hash, fit: "cover" },
    ]);
    expect(warnings).toEqual([
      "tiled image fills: drawn to cover",
      "image fills whose image was not fetched: left out",
    ]);
  });
});

describe("strokes, effects, opacity, blend, masks", () => {
  test("an inside stroke on a rectangle is drawn inside; caps, joins, dashes", () => {
    const { props } = one(
      node("RECTANGLE", {
        strokes: [solid()],
        strokeWeight: 2,
        strokeAlign: "INSIDE",
        strokeCap: "ROUND",
        strokeJoin: "BEVEL",
        strokeDashes: [4, 2],
      }),
    );
    expect(props).toMatchObject({
      strokeWidth: 2,
      strokeWidths: [2, 2, 2, 2],
      strokeCap: "round",
      strokeJoin: "bevel",
      strokeDash: [4, 2],
    });
  });
  test("per-side strokes; an outside stroke is warned", () => {
    expect(
      one(
        node("FRAME", {
          strokes: [solid()],
          strokeWeight: 1,
          individualStrokeWeights: { top: 0, right: 1, bottom: 2, left: 3 },
        }),
      ).props.strokeWidths,
    ).toEqual([0, 1, 2, 3]);
    expect(
      one(node("ELLIPSE", { strokes: [solid()], strokeWeight: 1, strokeAlign: "OUTSIDE" })).warnings,
    ).toEqual(["strokes aligned inside or outside a shape: drawn centred"]);
  });
  test("drop shadows and layer blur; spread, inner shadows and background blur are warned", () => {
    const { props, warnings } = one(
      node("RECTANGLE", {
        effects: [
          {
            type: "DROP_SHADOW",
            color: { r: 0, g: 0, b: 0, a: 0.25 },
            offset: { x: 1, y: 2 },
            radius: 8,
            spread: 2,
          },
          { type: "INNER_SHADOW", color: red, offset: { x: 0, y: 0 }, radius: 1 },
          { type: "LAYER_BLUR", radius: 4 },
          { type: "BACKGROUND_BLUR", radius: 4 },
          { type: "DROP_SHADOW", visible: false, color: red, radius: 1 },
        ],
      }),
    );
    expect(props.shadows).toEqual([{ x: 1, y: 2, blur: 8, color: "#00000040" }]);
    expect(props.blur).toBe(4);
    expect(warnings).toEqual([
      "shadow spread: left out",
      "inner shadows: left out",
      "background blurs: left out",
    ]);
  });
  test("opacity, blend modes; a linear burn and a group's blend are warned", () => {
    expect(one(node("RECTANGLE", { opacity: 0.4, blendMode: "MULTIPLY" })).props).toMatchObject({
      opacity: 0.4,
      blend: "multiply",
    });
    expect(one(node("RECTANGLE", { blendMode: "LINEAR_BURN" })).warnings).toEqual([
      "linear burn and linear dodge blends: drawn normal",
    ]);
    const g = node("GROUP", { blendMode: "SCREEN", children: [node("RECTANGLE")] });
    expect(one(g).warnings).toEqual(["blend modes on groups: drawn normal"]);
  });
  test("a shape mask clips; a frame mask is hidden and warned", () => {
    expect(one(node("ELLIPSE", { isMask: true })).props.mask).toBe(true);
    const f = one(node("FRAME", { isMask: true }));
    expect(f.props.visible).toBe(false);
    expect(f.warnings).toEqual(["masks made of frames, groups or texts: hidden, nothing is clipped"]);
  });
});

describe("auto layout", () => {
  test("direction, gap, padding, alignment, wrap and sizing", () => {
    const parent = node("FRAME", {
      layoutMode: "HORIZONTAL",
      itemSpacing: 8,
      paddingTop: 1,
      paddingRight: 2,
      paddingBottom: 3,
      paddingLeft: 4,
      primaryAxisAlignItems: "SPACE_BETWEEN",
      counterAxisAlignItems: "CENTER",
      layoutWrap: "WRAP",
      counterAxisSpacing: 12,
      layoutSizingHorizontal: "FIXED",
      layoutSizingVertical: "HUG",
      minWidth: 50,
      children: [
        node("RECTANGLE", { layoutSizingHorizontal: "FILL", layoutSizingVertical: "FIXED" }),
        node("RECTANGLE", { layoutGrow: 1, layoutAlign: "STRETCH" }),
        node("RECTANGLE", {
          layoutPositioning: "ABSOLUTE",
          absoluteBoundingBox: box(10, 20, 5, 5),
          size: { x: 5, y: 5 },
        }),
      ],
    });
    const { props, doc, warnings } = one(parent);
    expect(props).toMatchObject({
      layout: "row",
      gap: 8,
      padding: [1, 2, 3, 4],
      mainAlign: "space-between",
      crossAlign: "center",
      wrap: true,
      w: 100,
      h: "hug",
      minW: 50,
    });
    const kids = [...doc.nodes.values()].filter(
      (n) => n.parent === [...doc.nodes.values()].find((x) => x.parent === "p1")?.id,
    );
    expect(kids.map((k) => [k.props.w, k.props.h])).toEqual([
      ["fill", 50],
      ["fill", "fill"],
      [5, 5],
    ]);
    expect(kids[0]?.props.x).toBeUndefined(); // in the flow: no place of its own
    expect(kids[2]?.props).toMatchObject({ absolute: true, x: 10, y: 20 });
    expect(warnings).toEqual(["wrapped rows with their own line spacing: the item gap is used"]);
  });
  test("files that predate layoutSizing: AUTO hugs; grid layout is warned; constraints outside auto layout", () => {
    const f = one(
      node("FRAME", {
        layoutMode: "VERTICAL",
        primaryAxisSizingMode: "AUTO",
        counterAxisSizingMode: "FIXED",
      }),
    );
    expect([f.props.w, f.props.h]).toEqual([100, "hug"]);
    expect(one(node("FRAME", { layoutMode: "GRID" })).warnings).toEqual([
      "grid auto layout: children keep their places, no layout",
    ]);
    const c = one(
      node("FRAME", {
        children: [node("RECTANGLE", { constraints: { horizontal: "LEFT_RIGHT", vertical: "BOTTOM" } })],
      }),
    );
    expect([...c.doc.nodes.values()].find((n) => n.kind === "rect")?.props.constraints).toEqual({
      h: "stretch",
      v: "bottom",
    });
  });
  test("a rotated layer keeps its centre: Klein turns about the centre, Figma about the corner", () => {
    const a = (15 * Math.PI) / 180;
    // a 80 × 80 square turned 15° whose centre is at (100, 100)
    const ox = 100 - 40 * Math.cos(a) + 40 * Math.sin(a);
    const oy = 100 - 40 * Math.sin(a) - 40 * Math.cos(a);
    const r = node("RECTANGLE", {
      size: { x: 80, y: 80 },
      absoluteBoundingBox: box(100 - 49.0, 100 - 49.0, 98, 98),
      relativeTransform: [
        [Math.cos(a), -Math.sin(a), ox],
        [Math.sin(a), Math.cos(a), oy],
      ],
    });
    expect(one(r).props).toMatchObject({ x: 60, y: 60, w: 80, h: 80, rotation: 15 });
  });
});

describe("text", () => {
  test("size, weight, line height, letter spacing, italic, alignment; an unbundled font falls back, warned", () => {
    const t = one(
      node("TEXT", {
        characters: "Hello",
        style: {
          fontFamily: "Inter",
          fontSize: 20,
          fontWeight: 700,
          lineHeightUnit: "PIXELS",
          lineHeightPx: 30,
          letterSpacing: 0.5,
          italic: true,
          textAlignHorizontal: "JUSTIFIED",
          textAutoResize: "WIDTH_AND_HEIGHT",
        },
        fills: [solid()],
      }),
    );
    expect(t.props).toEqual({
      content: "Hello",
      size: 20,
      weight: 700,
      lineHeight: 1.5,
      letterSpacing: 0.5,
      italic: true,
      fills: [{ kind: "solid", color: "#FF0000" }],
    });
    expect(t.warnings).toEqual([
      'font "Inter" is not bundled: Hanken Grotesk is drawn instead',
      "justified text: drawn left aligned",
    ]);
  });
  test("runs from the override table: weight, colour, italic, underline, link", () => {
    const t = one(
      node("TEXT", {
        characters: "ab cd ef",
        style: {
          fontFamily: "Hanken Grotesk",
          fontSize: 16,
          lineHeightUnit: "FONT_SIZE_%",
          lineHeightPercentFontSize: 150,
        },
        characterStyleOverrides: [1, 1, 0, 2, 2, 0, 3, 3],
        styleOverrideTable: {
          "1": { fontWeight: 700 },
          "2": { fills: [solid()], italic: true },
          "3": { textDecoration: "UNDERLINE", hyperlink: { type: "URL", url: "https://example.com" } },
        },
      }),
    );
    expect(t.props.lineHeight).toBe(1.5);
    expect(t.props.runs).toEqual([
      { start: 0, end: 2, weight: 700 },
      { start: 3, end: 5, color: "#FF0000", italic: true },
      { start: 6, end: 8, underline: true, link: "https://example.com" },
    ]);
    expect(t.warnings).toEqual([]);
  });
  test("text, effect and fill styles: a style node, and a colour variable bound to the fill", () => {
    const styles = {
      "S:t": { name: "Body", styleType: "TEXT" as const },
      "S:e": { name: "Shadow", styleType: "EFFECT" as const },
      "S:f": { name: "Brand", styleType: "FILL" as const },
    };
    const r = fromFigma(
      fileOf(
        [
          node("TEXT", {
            characters: "x",
            style: { fontFamily: "Hanken Grotesk", fontSize: 18 },
            styles: { text: "S:t" },
          }),
          node("RECTANGLE", {
            fills: [solid()],
            effects: [{ type: "DROP_SHADOW", color: red, offset: { x: 0, y: 1 }, radius: 2 }],
            styles: { effect: "S:e", fill: "S:f" },
          }),
        ],
        { styles },
      ),
    );
    const all = [...r.doc.nodes.values()];
    expect(byName(r.doc, "Body")).toMatchObject({ kind: "style", props: { size: 18 } });
    expect(all.find((n) => n.kind === "text")?.props.textStyle).toBe(byName(r.doc, "Body")?.id);
    expect(byName(r.doc, "Shadow")?.props.shadows).toEqual([{ x: 0, y: 1, blur: 2, color: "#FF0000" }]);
    const brand = byName(r.doc, "Brand");
    expect(brand).toMatchObject({ kind: "variable", props: { value: "#FF0000" } });
    expect(all.find((n) => n.kind === "rect")?.props).toMatchObject({
      effectStyle: byName(r.doc, "Shadow")?.id,
      bind: { "fills[0].color": brand?.id },
    });
  });
});

describe("components, variables and prototypes, from the fixtures", () => {
  test("a component set is one component with axes and variant layers; instances pick variants and override", () => {
    const { doc } = fromFigma(read("components"));
    const button = byName(doc, "Button");
    expect(button?.props).toMatchObject({
      component: true,
      axes: { size: ["Small", "Large"], style: ["Primary", "Ghost"] },
      properties: { label: { type: "text" }, showIcon: { type: "boolean" } },
    });
    expect(Object.keys(button?.props.variants as object).sort()).toEqual([
      "size=Large,style=Ghost",
      "size=Large,style=Primary",
      "size=Small,style=Ghost",
    ]);
    expect(byName(doc, "Cancel")?.props).toEqual({
      component: button?.id,
      variant: { size: "Large", style: "Ghost" },
      properties: { label: "Cancel", showIcon: false },
    });
    const label = [...doc.nodes.values()].find((n) => n.parent === button?.id && n.kind === "text");
    expect(byName(doc, "Danger")?.props).toMatchObject({
      fills: [{ kind: "solid", color: "#DC2626" }],
      [`o:${label?.id}:content`]: "Delete",
    });
    // a nested instance's text: the path runs through the instance inside the card
    const card = byName(doc, "Trip card")?.props ?? {};
    expect(Object.entries(card).find(([k]) => k.endsWith(":content") && k.split("/").length === 2)?.[1]).toBe(
      "Book",
    );
  });
  test("variables with light and dark modes, aliases, bindings and a frame's mode", () => {
    const { doc } = fromFigma(read("variables"));
    expect(byName(doc, "Theme")?.props).toEqual({ modes: ["Light", "Dark"] });
    const surface = byName(doc, "surface");
    expect(surface?.props).toEqual({ value: "#FFFFFF", values: { Dark: "#111827" } });
    expect(byName(doc, "accent")?.props).toEqual({
      value: { alias: byName(doc, "blue/700")?.id },
      values: { Dark: "#93C5FD" },
    });
    expect(byName(doc, "copy/cta")?.props.value).toBe("Board now");
    expect(byName(doc, "Status dark")?.props).toMatchObject({
      mode: "Dark",
      bind: {
        "fills[0].color": surface?.id,
        gap: byName(doc, "space/gap")?.id,
        "padding[3]": byName(doc, "space/inset")?.id,
      },
    });
  });
  test("without the variables (a REST answer that was refused), bindings are counted and the values kept", () => {
    const file = read("variables");
    delete file.variables;
    const r = fromFigma(file);
    expect(r.warnings).toContain(
      "variable bindings to variables that were not read: the value is kept, not the binding (14)",
    );
    expect(byName(r.doc, "Status dark")?.props.fills).toEqual([{ kind: "solid", color: "#111827" }]);
  });
  test("a click that slides in a frame is a Klein link", () => {
    const { doc } = fromFigma(read("landing"));
    const pricing = [...doc.nodes.values()].find((n) => n.name === "Pricing" && n.kind === "frame");
    expect(byName(doc, "Sign up")?.props.link).toEqual({
      to: pricing?.id,
      transition: "slide",
      from: "right",
      duration: 0.3,
    });
  });
  test("what Klein has no layer for is warned, by kind", () => {
    const r = fromFigma(fileOf([node("STICKY"), node("SLICE"), node("WIDGET"), node("MYSTERY")]));
    expect(r.warnings).toEqual([
      "sticky layers: left out",
      "slices: left out",
      "widget layers: left out",
      "layers of type MYSTERY: left out",
    ]);
  });
  test("--node picks a subtree; an instance whose component is not picked is detached", () => {
    const file = read("components");
    const screen = file.document?.children?.[0]?.children?.find((n) => n.name === "Screen") as FigmaNode;
    const r = fromFigma(file, { nodes: [screen.id] });
    expect([...r.doc.nodes.values()].filter((n) => n.kind === "instance")).toEqual([]);
    expect(r.warnings).toContain(
      "instances of components that are not in the file: detached into frames (5)",
    );
    expect(() => fromFigma(file, { nodes: ["404:404"] })).toThrow(FigmaRefused);
  });
});

describe("hostile and huge input", () => {
  test("not a file, too deep, too many layers: refused", () => {
    expect(() => fromFigma({} as FigmaFile)).toThrow(/not a Figma file/);
    let deep = node("FRAME");
    for (let i = 0; i < 100; i++) deep = node("FRAME", { children: [deep] });
    expect(() => fromFigma(fileOf([deep]))).toThrow(/levels deep/);
    const many = Array.from({ length: MAX_NODES + 10 }, (_, i) => ({ id: `1:${i}`, type: "RECTANGLE" }));
    expect(() => fromFigma(fileOf(many as FigmaNode[]))).toThrow(/more than 50000 nodes/);
  });
  test("wrong types, huge numbers and long paths make a valid document, with warnings", () => {
    const r = fromFigma(
      fileOf([
        {
          id: "1:1",
          type: "RECTANGLE",
          fills: "red",
          strokeWeight: "9",
          absoluteBoundingBox: null,
          children: {},
        } as unknown as FigmaNode,
        node("RECTANGLE", { opacity: Number.NaN, cornerRadius: 1e300, effects: [null, 4] as unknown as [] }),
        node("VECTOR", { fills: [solid()], fillGeometry: [{ path: `M0 0${"L1 1".repeat(30_000)}` }] }),
        node("VECTOR", { fills: [solid()], fillGeometry: [{ path: "M0 0 <script>" }] }),
      ]),
    );
    expect(r.doc.nodes.size).toBe(6);
    expect(r.warnings).toEqual([
      "vector paths longer than 100,000 characters or not path data: left empty (2)",
      "values Klein could not read (radius): left out",
    ]);
  });
  test("__proto__ and constructor keys never reach Object.prototype or a document", () => {
    const evil = JSON.parse(`{
      "id": "1:1", "type": "TEXT", "characters": "abc",
      "characterStyleOverrides": [1, 1, 1],
      "styleOverrideTable": { "__proto__": { "polluted": true }, "1": { "fontWeight": 700 } },
      "boundVariables": { "__proto__": { "id": "x" }, "constructor": { "id": "y" } },
      "componentPropertyReferences": { "__proto__": "x" }
    }`) as FigmaNode;
    const r = fromFigma(fileOf([evil]), {
      variables: JSON.parse(`{"__proto__": {"x": 1}, "variables": {"__proto__": {}}}`),
    });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect([...r.doc.nodes.values()].find((n) => n.kind === "text")?.props.runs).toEqual([
      { start: 0, end: 3, weight: 700 },
    ]);
  });
  test("control characters are taken out of names, text, fonts and mode names; warnings are one line", () => {
    const r = fromFigma(
      fileOf([
        node("TEXT", {
          name: "Bad\u0000\u001bname",
          characters: "a\u0007b\nc\td",
          style: { fontFamily: "Evil\u001b[31m\nFont" },
        }),
      ]),
      {
        variables: {
          variableCollections: {
            c: {
              id: "c",
              name: "Th\u0008eme",
              modes: [{ modeId: "m", name: "Li\u0000ght" }],
              defaultModeId: "m",
            },
          },
          variables: {
            v: {
              id: "v",
              name: "x\u007f",
              variableCollectionId: "c",
              resolvedType: "STRING",
              valuesByMode: { m: "va\u0001lue" },
            },
          },
        },
      },
    );
    const text = [...r.doc.nodes.values()].find((n) => n.kind === "text");
    expect(text?.name).toBe("Badname");
    expect(text?.props.content).toBe("ab\nc\td");
    for (const n of r.doc.nodes.values()) expect(oddValue([n.name, n.props]), n.id).toBeUndefined();
    expect(byName(r.doc, "Theme")?.props.modes).toEqual(["Light"]);
    expect(r.warnings).toEqual(['font "Evil[31m Font" is not bundled: Hanken Grotesk is drawn instead']);
    for (const w of r.warnings) expect(w).not.toMatch(/[\p{C}\n]/u);
  });
  test("names that repeat past 32 characters get a counter, and the dedupe ends", () => {
    expect(unique("a".repeat(32), () => false)).toBe("a".repeat(32));
    const taken = new Set(["a".repeat(32), `${"a".repeat(31)}2`]);
    expect(unique("a".repeat(32), (x) => taken.has(x))).toBe(`${"a".repeat(31)}3`);
    // 16 modes of the same long name
    const modes = Array.from({ length: 16 }, (_, i) => ({ modeId: `m${i}`, name: "Q".repeat(40) }));
    const r = fromFigma(fileOf([node("FRAME")]), {
      variables: {
        variableCollections: { c: { id: "c", name: "C", modes, defaultModeId: "m0" } },
        variables: {},
      },
    });
    const names = byName(r.doc, "C")?.props.modes as string[];
    expect(new Set(names).size).toBe(16);
    expect(names.every((n) => n.length <= 32)).toBe(true);
    // 40 text properties whose keys all read as the same long name, and one called constructor
    const key = (i: number) => `A very long property name past thirty two characters#${i}:0`;
    const texts = Array.from({ length: 40 }, (_, i) =>
      node("TEXT", { characters: "x", componentPropertyReferences: { characters: key(i) } }),
    );
    texts.push(
      node("TEXT", { characters: "y", componentPropertyReferences: { characters: "constructor#1:1" } }),
    );
    const defs = Object.fromEntries(
      [...Array.from({ length: 40 }, (_, i) => key(i)), "constructor#1:1"].map((k) => [
        k,
        { type: "TEXT" as const, defaultValue: "x" },
      ]),
    );
    const c = fromFigma(fileOf([node("COMPONENT", { componentPropertyDefinitions: defs, children: texts })]));
    const props = Object.keys(
      [...c.doc.nodes.values()].find((n) => n.props.component === true)?.props.properties as object,
    );
    expect(props).toHaveLength(41);
    expect(props).toContain("constructor");
  });
});

describe("toFigma", () => {
  const klein = (nodes: object[]) => ({ format: "klein", version: 3, root: "doc", nodes });
  const at = (id: string, kind: string, parent: string | null, props: object = {}, name = id) => ({
    id,
    kind,
    name,
    parent,
    order: "a0",
    props,
  });
  test("variant combinations are bounded as they are built; more than 8 axes are refused", () => {
    const values = Array.from({ length: 32 }, (_, i) => `v${i}`);
    const axes = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`axis${i}`, values]));
    const started = Date.now();
    const r = toFigma(
      klein([
        at("doc", "document", null),
        at("p1", "page", "doc"),
        at("c", "frame", "p1", { component: true, axes, w: 10, h: 10 }),
      ]),
    );
    expect(Date.now() - started).toBeLessThan(2000);
    const set = r.file.document?.children?.[0]?.children?.[0];
    expect(set?.type).toBe("COMPONENT_SET");
    expect(set?.children).toHaveLength(64);
    expect(r.warnings).toEqual([
      "components with more than 64 variant combinations: the first 64 are written",
    ]);
    const nine = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`axis${i}`, ["a", "b"]]));
    const r9 = toFigma(
      klein([
        at("doc", "document", null),
        at("p1", "page", "doc"),
        at("c", "frame", "p1", { component: true, axes: nine }),
      ]),
    );
    expect(r9.file.document?.children?.[0]?.children?.[0]?.type).toBe("COMPONENT");
    expect(r9.warnings).toEqual(["components with more than 8 axes: written without their variants"]);
  });
  test("scenes, the stage and motion are left out, said; not a Klein document is refused", () => {
    const r = toFigma(
      klein([
        at("doc", "document", null),
        at("p1", "page", "doc"),
        at("s", "scene", "doc"),
        at("b", "block", "s"),
      ]),
    );
    expect(r.warnings).toEqual(["scenes and their motion have no Figma equivalent: left out"]);
    expect(() => toFigma({ format: "nope" })).toThrow(/not a Klein document/);
  });
});

test("figmaKey: links of every kind, a bare key, and what is neither", () => {
  expect(figmaKey("https://www.figma.com/design/AbCdEf123456/Landing?node-id=12-34&t=x")).toEqual({
    key: "AbCdEf123456",
    nodes: ["12:34"],
  });
  expect(figmaKey("https://figma.com/file/AbCdEf123456/x")).toEqual({ key: "AbCdEf123456", nodes: [] });
  expect(figmaKey("https://www.figma.com/design/AbCdEf123456/branch/BrAnCh987654/x").key).toBe(
    "BrAnCh987654",
  );
  expect(figmaKey("AbCdEf123456")).toEqual({ key: "AbCdEf123456", nodes: [] });
  expect(() => figmaKey("https://evil.example/design/AbCdEf123456")).toThrow(/www.figma.com/);
  expect(() => figmaKey("http://www.figma.com/design/AbCdEf123456")).toThrow(/www.figma.com/);
  expect(() => figmaKey("not a key")).toThrow(/neither/);
});
