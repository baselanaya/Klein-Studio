import { type Doc, emptyDoc, evaluate, type Id, type Op, openSession } from "@klein/core";
import { lowerFor } from "../../packages/host/src/lower.ts";
import "../../packages/host/src/lower-markup.ts";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stillEnv } from "../../packages/host/src/still.ts";
import { buildHints, type FigmaNode, fileName, withHints } from "./hints.ts";

const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
/** A Figma page at an offset: a card (column, padding 16, gap 12) with a toolbar row and two icons in it. */
const card: FigmaNode = {
  name: "Card",
  type: "FRAME",
  absoluteBoundingBox: box(1000, 500, 200, 120),
  absoluteRenderBounds: box(1000, 500, 200, 120),
  layoutMode: "VERTICAL",
  itemSpacing: 12,
  paddingTop: 16,
  paddingRight: 16,
  paddingBottom: 16,
  paddingLeft: 16,
  counterAxisAlignItems: "CENTER",
  layoutSizingHorizontal: "FIXED",
  layoutSizingVertical: "HUG",
  cornerRadius: 12,
  clipsContent: true,
  children: [
    {
      name: "Row",
      type: "FRAME",
      absoluteBoundingBox: box(1016, 516, 168, 24),
      layoutMode: "HORIZONTAL",
      itemSpacing: 8,
      primaryAxisAlignItems: "SPACE_BETWEEN",
      layoutSizingHorizontal: "FILL",
      layoutSizingVertical: "HUG",
      children: [
        { name: "Icon", type: "RECTANGLE", absoluteBoundingBox: box(1016, 516, 24, 24) },
        { name: "Icon", type: "RECTANGLE", absoluteBoundingBox: box(1160, 516, 24, 24) },
        { name: "Hidden", type: "RECTANGLE", visible: false, absoluteBoundingBox: box(0, 0, 1, 1) },
      ],
    },
    {
      name: "Body",
      type: "RECTANGLE",
      absoluteBoundingBox: box(1016, 552, 168, 52),
      layoutGrow: 0,
      layoutAlign: "STRETCH",
    },
    {
      name: "Badge",
      type: "ELLIPSE",
      absoluteBoundingBox: box(1180, 490, 30, 30),
      layoutPositioning: "ABSOLUTE",
    },
  ],
};

test("buildHints: auto layout in Klein's words, ids as Figma's SVG export writes them", () => {
  expect(buildHints(card)).toEqual({
    version: 1,
    layers: {
      Card: {
        x: 0,
        y: 0,
        width: 200,
        height: 120,
        layout: "column",
        gap: 12,
        padding: [16, 16, 16, 16],
        crossAlign: "center",
        h: "hug",
        radius: 12,
        clip: true,
      },
      Row: {
        x: 16,
        y: 16,
        width: 168,
        height: 24,
        layout: "row",
        mainAlign: "space-between",
        w: "fill",
        h: "hug",
      },
      Icon: { x: 16, y: 16, width: 24, height: 24 },
      Icon_2: { x: 160, y: 16, width: 24, height: 24 },
      Body: { x: 16, y: 52, width: 168, height: 52, w: "fill" },
      Badge: { x: 180, y: -10, width: 30, height: 30, absolute: true },
    },
  });
});

test("withHints: the hint goes in as escaped metadata; no layout, no change", () => {
  const svg = `<svg width="1" height="1"></svg>`;
  const out = withHints(svg, { version: 1, layers: { "a<&>": { x: 0, y: 0, width: 1, height: 1 } } });
  expect(out).toBe(
    `<svg width="1" height="1"><metadata id="klein-layout">{"version":1,"layers":{"a&lt;&amp;&gt;":{"x":0,"y":0,"width":1,"height":1}}}</metadata>\n</svg>`,
  );
  expect(withHints(svg, { version: 1, layers: {} })).toBe(svg);
  expect(fileName("Card / Hero: v2")).toBe("Card _ Hero_ v2.svg");
});

test("round trip: Figma's export with the plugin's hint comes back as auto-layout frames, boxes within 1 px", async () => {
  // what Figma writes for `card` with svgIdAttribute (its shape, not its bytes)
  const exported = `<svg width="200" height="120" viewBox="0 0 200 120" fill="none" xmlns="http://www.w3.org/2000/svg">
<g id="Card" clip-path="url(#clip0_4_7)">
<rect width="200" height="120" rx="12" fill="white"/>
<g id="Row">
<rect id="Icon" x="16" y="16" width="24" height="24" fill="#7C5CFF"/>
<rect id="Icon_2" x="160" y="16" width="24" height="24" fill="#7C5CFF"/>
</g>
<rect id="Body" x="16" y="52" width="168" height="52" fill="#EEF0F4"/>
<circle id="Badge" cx="195" cy="5" r="15" fill="#F43F5E"/>
</g>
<defs>
<clipPath id="clip0_4_7"><rect width="200" height="120" rx="12" fill="white"/></clipPath>
</defs>
</svg>`;
  const hints = buildHints(card);
  const svg = withHints(exported, hints);
  const assetsDir = join(mkdtempSync(join(tmpdir(), "klein-figma-")), "doc.klein.assets");
  const { lower } = await lowerFor(assetsDir);
  const s = openSession(emptyDoc("figma"));
  const ops = [{ op: "markup", ref: "$card", at: { parent: "p1" }, svg }] as unknown as Op[];
  const r = s.apply({ actor: { kind: "agent", id: "test" }, label: "import", ops }, { lower });
  expect(r.ok).toBe(true);
  if (!r.ok) return;
  const doc = s.doc as Doc;
  const byName = (name: string) => [...doc.nodes.values()].find((n) => n.name === name);
  expect(byName("Card")).toMatchObject({ kind: "frame", props: { layout: "column", h: "hug", clip: true } });
  expect(byName("Row")).toMatchObject({ kind: "frame", props: { layout: "row", w: "fill" } });
  expect(byName("Badge")?.props.absolute).toBe(true);
  const scene = evaluate(doc, r.refs.$card as Id, 0, await stillEnv(assetsDir));
  for (const [name, h] of Object.entries(hints.layers)) {
    const rect = scene.layers.find((l) => l.addr === byName(name)?.id)?.rect;
    expect(rect, name).toBeDefined();
    if (!rect) continue;
    for (const [k, v] of [
      ["x", h.x],
      ["y", h.y],
      ["w", h.width],
      ["h", h.height],
    ] as const)
      expect(Math.abs(rect[k] - v), `${name}.${k}`).toBeLessThanOrEqual(1);
  }
});
