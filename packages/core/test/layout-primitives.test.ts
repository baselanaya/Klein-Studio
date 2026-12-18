// M12 layout primitives, each against the numbers CSS gives for the same box (worked out by hand in the comments).
// fakeEnv: a character is size / 2 wide, a line is size × lineHeight high, the first baseline is at size.
import { layout } from "../src/layout.ts";
import { resolveDoc } from "../src/resolve.ts";
import type { Id } from "../src/types.ts";
import { docOf, fakeEnv, type T } from "./env.ts";

const boxes = (top: T[], target: string, ...ids: string[]) => {
  const all = layout(resolveDoc(docOf(...top)), target as Id, fakeEnv);
  return ids.map((id) => {
    const b = all.get(id as Id);
    return b ? [b.x, b.y, b.w, b.h] : null;
  });
};

test("an absolute child of an auto-layout frame sits at its x, y and takes no room", () => {
  // the flow: a at 10 (padding), b at 10 + 50 + 10 = 70; the badge is at (90, -6), its own size; hug height 10+30+10
  const f: T = [
    "frame",
    "f",
    { layout: "row", gap: 10, padding: [10, 10, 10, 10], w: "hug", h: "hug" },
    [
      ["rect", "a", { w: 50, h: 30 }],
      ["rect", "badge", { absolute: true, x: 90, y: -6, w: 16, h: 16 }],
      ["rect", "b", { w: 50, h: 30 }],
    ],
  ];
  expect(boxes([f], "f", "f", "a", "badge", "b")).toEqual([
    [0, 0, 130, 50],
    [10, 10, 50, 30],
    [90, -6, 16, 16],
    [70, 10, 50, 30],
  ]);
});

test("wrap starts a new line when the next item does not fit; gap is between lines too", () => {
  // inner width 200: 80 + 10 + 80 = 170 fits, a third 80 does not; line 2 at y 40 + 10 = 50
  const f: T = [
    "frame",
    "f",
    { layout: "row", wrap: true, gap: 10, w: 200, h: "hug" },
    [
      ["rect", "a", { w: 80, h: 40 }],
      ["rect", "b", { w: 80, h: 40 }],
      ["rect", "c", { w: 80, h: 40 }],
    ],
  ];
  expect(boxes([f], "f", "f", "c")).toEqual([
    [0, 0, 200, 90],
    [0, 50, 80, 40],
  ]);
});

test("min and max: a fill child is held to them, a hugging text wraps at max width", () => {
  // the row is 400: a fills to max 150, b fills the rest 250. The text "aaaa bbbb cccc" (16 px: 8 per char) is
  // 112 wide; max 80 wraps it to two lines of 9 × 8 = 72 and "cccc"... "aaaa bbbb" is 72 wide: two lines, 2 × 20.8
  const f: T = [
    "frame",
    "f",
    { layout: "row", w: 400, h: 100 },
    [
      ["rect", "a", { w: "fill", h: 10, maxW: 150 }],
      ["rect", "b", { w: "fill", h: 10 }],
    ],
  ];
  expect(boxes([f], "f", "a", "b")).toEqual([
    [0, 0, 150, 10],
    [150, 0, 250, 10],
  ]);
  const t: T = ["frame", "g", { layout: "column" }, [["text", "t", { content: "aaaa bbbb cccc", maxW: 80 }]]];
  expect(boxes([t], "g", "t")).toEqual([[0, 0, 80, 42]]);
  const m: T = ["frame", "h", { layout: "column" }, [["rect", "r", { w: 10, h: 10, minW: 30 }]]];
  expect(boxes([m], "h", "r")).toEqual([[0, 0, 30, 10]]);
});

test("a negative gap pulls each item back over the one before", () => {
  // 40 + (-10) + 40 + (-10) + 40 = 100
  const f: T = [
    "frame",
    "f",
    { layout: "row", gap: -10, w: "hug", h: "hug" },
    [
      ["ellipse", "a", { w: 40, h: 40 }],
      ["ellipse", "b", { w: 40, h: 40 }],
      ["ellipse", "c", { w: 40, h: 40 }],
    ],
  ];
  expect(boxes([f], "f", "f", "b", "c")).toEqual([
    [0, 0, 100, 40],
    [30, 0, 40, 40],
    [60, 0, 40, 40],
  ]);
});

test("baseline alignment lines up first baselines in a row", () => {
  // big: 32 px, baseline 32; small: 16 px, baseline 16, moved down 16. Heights: 32 × 1.3 = 41.6 → 42, 20.8 → 21.
  // The button (padding 6, label 16 px) has its baseline at 6 + 16 = 22, so it moves down 10. Row height: 42.
  const f: T = [
    "frame",
    "f",
    { layout: "row", crossAlign: "baseline", gap: 8 },
    [
      ["text", "big", { content: "Aa", size: 32 }],
      ["text", "small", { content: "Aa", size: 16 }],
      ["frame", "btn", { layout: "row", padding: [6, 6, 6, 6] }, [["text", "lbl", { content: "Go" }]]],
    ],
  ];
  const [big, small, btn] = boxes([f], "f", "big", "small", "btn");
  expect([big?.[1], small?.[1], btn?.[1]]).toEqual([0, 16, 10]);
});

test("constraints: an instance resized from its component moves and stretches its children", () => {
  // component 200 × 100; instance 300 × 160 (+100, +60)
  const c: T = [
    "frame",
    "c",
    { component: true, w: 200, h: 100 },
    [
      ["rect", "l", { x: 10, y: 10, w: 20, h: 20 }],
      ["rect", "r", { x: 170, y: 10, w: 20, h: 20, constraints: { h: "right", v: "bottom" } }],
      ["rect", "m", { x: 90, y: 40, w: 20, h: 20, constraints: { h: "center", v: "center" } }],
      ["rect", "s", { x: 10, y: 70, w: 180, h: 20, constraints: { h: "stretch" } }],
      ["rect", "k", { x: 50, y: 25, w: 100, h: 50, constraints: { h: "scale", v: "scale" } }],
    ],
  ];
  const i: T = ["instance", "i", { component: "c", y: 200, w: 300, h: 160 }];
  expect(boxes([c, i], "i", "i/l", "i/r", "i/m", "i/s", "i/k")).toEqual([
    [10, 10, 20, 20],
    [270, 70, 20, 20],
    [140, 70, 20, 20],
    [10, 70, 280, 20],
    [75, 40, 150, 80],
  ]);
  // the component itself is drawn as designed
  expect(boxes([c, i], "c", "r")).toEqual([[170, 10, 20, 20]]);
});

test("a hugging text is as wide as it was shaped, to the fraction of a pixel", () => {
  // "abc" at 15 px: 3 × 7.5 = 22.5, not rounded up to 23 (a browser does not round it)
  const f: T = ["frame", "f", { layout: "row" }, [["text", "t", { content: "abc", size: 15 }]]];
  expect(boxes([f], "f", "t")?.[0]?.[2]).toBe(22.5);
});

test("a page's background is its scene's; strokes per side, caps and dashes reach the layer", async () => {
  const { evaluate } = await import("../src/evaluate.ts");
  const doc = docOf([
    "rect",
    "r",
    { w: 10, h: 10, strokeWidths: [0, 0, 2, 0], strokeCap: "round", strokeDash: [4, 2] },
  ]);
  const nodes = new Map(doc.nodes);
  const page = nodes.get("p1" as Id);
  if (page) nodes.set(page.id, { ...page, props: { background: "#101214" } });
  const s = evaluate({ ...doc, nodes }, "p1" as Id, 0, fakeEnv);
  expect(s.background).toBe("#101214FF");
  expect(s.layers[0]?.style).toMatchObject({
    strokeWidths: [0, 0, 2, 0],
    strokeCap: "round",
    strokeDash: [4, 2],
  });
});
