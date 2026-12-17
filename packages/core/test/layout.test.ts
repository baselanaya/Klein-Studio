import { layout } from "../src/layout.ts";
import type { Id } from "../src/types.ts";
import { docOf, fakeEnv, HASH, type T } from "./env.ts";

/** Boxes of the named nodes as [x, y, w, h], after laying out the tree that holds `target`. */
const boxes = (top: T[], target: string, ...ids: string[]) => {
  const all = layout(docOf(...top), target as Id, fakeEnv);
  return ids.map((id) => {
    const b = all.get(id as Id);
    return b ? [b.x, b.y, b.w, b.h] : null;
  });
};

test("column with a fill child and a hug child lays out as CSS flexbox does", () => {
  // 390 x 844, padding 16, gap 12. Inner width 390 - 32 = 358.
  // A: fill width -> 358, at (16, 16), 100 high.
  // T: "Hello" hugs: 5 chars x 8 = 40 wide, ceil(16 x 1.3) = 21 high, at y = 16 + 100 + 12 = 128.
  // C: 50 wide, fills the rest: y = 128 + 21 + 12 = 161, height = 844 - 16 - 161 = 667.
  const frame: T = [
    "frame",
    "f",
    { w: 390, h: 844, layout: "column", padding: [16, 16, 16, 16], gap: 12 },
    [
      ["rect", "a", { w: "fill", h: 100 }],
      ["text", "t", { content: "Hello" }],
      ["rect", "c", { w: 50, h: "fill" }],
    ],
  ];
  expect(boxes([frame], "f", "f", "a", "t", "c")).toEqual([
    [0, 0, 390, 844],
    [16, 16, 358, 100],
    [16, 128, 40, 21],
    [16, 161, 50, 667],
  ]);
});

test("row with space-between and centre alignment", () => {
  // inner width 300 - 40 = 260; children 40 + 60 + 50 = 150; two gaps of (260 - 150) / 2 = 55.
  // x: 20, 20 + 40 + 55 = 115, 115 + 60 + 55 = 230. y centres in 100: (100 - h) / 2.
  const frame: T = [
    "frame",
    "f",
    {
      w: 300,
      h: 100,
      layout: "row",
      padding: [10, 20, 10, 20],
      mainAlign: "space-between",
      crossAlign: "center",
    },
    [
      ["rect", "a", { w: 40, h: 40 }],
      ["rect", "b", { w: 60, h: 20 }],
      ["rect", "c", { w: 50, h: 80 }],
    ],
  ];
  expect(boxes([frame], "f", "a", "b", "c")).toEqual([
    [20, 30, 40, 40],
    [115, 40, 60, 20],
    [230, 10, 50, 80],
  ]);
});

test("main end and cross end", () => {
  const frame: T = [
    "frame",
    "f",
    { w: 100, h: 100, layout: "column", mainAlign: "end", crossAlign: "end" },
    [["rect", "a", { w: 30, h: 20 }]],
  ];
  expect(boxes([frame], "f", "a")).toEqual([[70, 80, 30, 20]]);
});

test("a hug frame is its padding, children and gaps; x and y of its children are ignored", () => {
  const frame: T = [
    "frame",
    "f",
    { w: "hug", h: "hug", layout: "column", padding: [8, 8, 8, 8], gap: 4 },
    [
      ["rect", "a", { w: 100, h: 20, x: 999 }],
      ["rect", "b", { w: 50, h: 30 }],
    ],
  ];
  // w = 8 + 100 + 8; h = 8 + 20 + 4 + 30 + 8
  expect(boxes([frame], "f", "f", "a", "b")).toEqual([
    [0, 0, 116, 70],
    [8, 8, 100, 20],
    [8, 32, 50, 30],
  ]);
});

test("nested auto-layout: fill on both axes", () => {
  const frame: T = [
    "frame",
    "f",
    { w: 400, h: 200, layout: "row", gap: 10 },
    [
      ["frame", "left", { w: "fill", h: "fill", layout: "column" }, [["rect", "in", { w: "fill", h: 50 }]]],
      ["rect", "right", { w: 100, h: 100 }],
    ],
  ];
  expect(boxes([frame], "f", "left", "in", "right")).toEqual([
    [0, 0, 290, 200],
    [0, 0, 290, 50],
    [300, 0, 100, 100],
  ]);
});

test("text wraps at a fixed width and at a fill width, and its hug height grows", () => {
  // "aaaa bbbb cccc" at 8 per character: "aaaa bbbb" is 72, adding " cccc" makes 112.
  const content = "aaaa bbbb cccc";
  expect(boxes([["text", "t", { content, w: 80, x: 5, y: 6 }]], "p1", "t")).toEqual([[5, 6, 80, 42]]); // 2 x 20.8
  expect(boxes([["text", "t", { content }]], "p1", "t")).toEqual([[0, 0, 112, 21]]);
  const frame: T = [
    "frame",
    "f",
    { w: 116, h: "hug", layout: "column", padding: [8, 8, 8, 8] },
    [["text", "t", { content, w: "fill" }]],
  ];
  expect(boxes([frame], "f", "f", "t")).toEqual([
    [0, 0, 116, 58],
    [8, 8, 100, 42],
  ]);
});

test("without auto-layout children sit at x, y and fill is the parent's size", () => {
  const frame: T = [
    "frame",
    "f",
    { w: 200, h: 100, x: 40, y: 50 },
    [["rect", "a", { x: 10, y: 20, w: "fill", h: 30 }]],
  ];
  expect(boxes([frame], "p1", "f", "a")).toEqual([
    [40, 50, 200, 100],
    [10, 20, 200, 30],
  ]);
});

test("a hug frame without auto-layout and a group reach their children's far edges", () => {
  const frame: T = [
    "frame",
    "f",
    { w: "hug", h: "hug" },
    [
      ["rect", "a", { x: 10, y: 20, w: 50, h: 30 }],
      [
        "group",
        "g",
        { x: 5, y: 5 },
        [
          ["rect", "b", { x: 10, y: 10, w: 20, h: 20 }],
          ["rect", "wide", { w: "fill", h: 4 }], // fill inside something that hugs acts as hug: 0
        ],
      ],
    ],
  ];
  expect(boxes([frame], "f", "f", "a", "g", "b", "wide")).toEqual([
    [0, 0, 60, 50],
    [10, 20, 50, 30],
    [5, 5, 30, 30],
    [10, 10, 20, 20],
    [0, 0, 0, 4],
  ]);
});

test("a group inside auto-layout takes the space its children need", () => {
  const frame: T = [
    "frame",
    "f",
    { w: 200, h: 200, layout: "column", gap: 10 },
    [
      ["group", "g", {}, [["rect", "b", { x: 10, y: 10, w: 20, h: 20 }]]],
      ["rect", "after", { w: 10, h: 10 }],
    ],
  ];
  expect(boxes([frame], "f", "g", "b", "after")).toEqual([
    [0, 0, 30, 30],
    [10, 10, 20, 20],
    [0, 40, 10, 10],
  ]);
});

test("an invisible child takes no space and has no box", () => {
  const frame: T = [
    "frame",
    "f",
    { w: 100, h: 100, layout: "column", gap: 10 },
    [
      ["rect", "a", { w: 10, h: 10 }],
      ["rect", "hidden", { w: 10, h: 50, visible: false }],
      ["rect", "c", { w: 10, h: 10 }],
    ],
  ];
  expect(boxes([frame], "f", "a", "hidden", "c")).toEqual([[0, 0, 10, 10], null, [0, 20, 10, 10]]);
});

test("an image hugs its asset's size and keeps its proportions", () => {
  expect(
    boxes(
      [
        ["image", "i", { asset: HASH, w: "hug", h: "hug" }],
        ["image", "half", { asset: HASH, w: 32, h: "hug" }],
        ["image", "none", { w: "hug", h: "hug" }],
      ],
      "p1",
      "i",
      "half",
      "none",
    ),
  ).toEqual([
    [0, 0, 64, 48],
    [0, 0, 32, 24],
    [0, 0, 0, 0],
  ]);
});

test("a node is laid out in its place, so a fill child asked for alone has its real size", () => {
  const frame: T = [
    "frame",
    "f",
    { w: 300, h: 80, layout: "row" },
    [["rect", "a", { w: "fill", h: "fill" }]],
  ];
  expect(boxes([frame], "a", "a")).toEqual([[0, 0, 300, 80]]);
});
