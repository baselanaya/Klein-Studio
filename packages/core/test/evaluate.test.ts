import { evaluate } from "../src/evaluate.ts";
import type { ResolvedLayer } from "../src/scene.ts";
import type { Id } from "../src/types.ts";
import { docOf, fakeEnv, HASH, type T } from "./env.ts";

const scene = (top: T[], target: string) => evaluate(docOf(...top), target as Id, 0, fakeEnv);
const layer = (top: T[], target: string, id: string) =>
  scene(top, target).layers.find((l) => l.source === id)!;
const round = (ns: readonly number[]) => ns.map((n) => Math.round(n * 1000) / 1000 + 0);
const rectOf = (l: ResolvedLayer) => round([l.rect.x, l.rect.y, l.rect.w, l.rect.h]);
const identity = [1, 0, 0, 1, 0, 0];

test("layers come in paint order; a group draws nothing itself; a design target sits at the origin", () => {
  const tree: T[] = [
    [
      "frame",
      "f",
      { x: 300, y: 200, rotation: 30, w: 200, h: 100 },
      [
        ["rect", "a", { x: 10, y: 10, w: 20, h: 20 }],
        ["group", "g", { x: 50, y: 50 }, [["ellipse", "b", { w: 10, h: 10 }]]],
        ["line", "l", { y: 90, w: 200 }],
      ],
    ],
  ];
  const s = scene(tree, "f");
  expect(s.layers.map((l) => [l.source, l.kind])).toEqual([
    ["f", "rect"],
    ["a", "rect"],
    ["b", "ellipse"],
    ["l", "line"],
  ]);
  expect(s).toMatchObject({ size: { w: 200, h: 100 }, background: "#00000000", stage: null, duration: 0 });
  expect(s.layers[0]!.transform).toEqual(identity);
  expect(rectOf(s.layers[2]!)).toEqual([50, 50, 10, 10]);
  expect(s.layers[3]!.size).toEqual({ w: 200, h: 0 });
  expect(s.layers[0]!.addr).toBe("f");
});

test("a child of a rotated frame carries the composed transform", () => {
  // Frame 100 x 40 at (100, 100), turned 90 degrees clockwise about its centre (150, 120).
  // Its corner (0, 0) is (-50, -20) from the centre, which turns to (20, -50): world (170, 70).
  // The frame then covers x 130..170, y 70..170; the page scene starts there, so everything shifts by (-130, -70).
  const tree: T[] = [
    ["frame", "f", { x: 100, y: 100, w: 100, h: 40, rotation: 90 }, [["rect", "a", { w: 10, h: 10 }]]],
  ];
  const s = scene(tree, "p1");
  expect(s.size).toEqual({ w: 40, h: 100 });
  const a = s.layers[1]!;
  expect(round(a.transform)).toEqual([0, 1, -1, 0, 40, 0]);
  expect(rectOf(a)).toEqual([30, 0, 10, 10]);
  expect(rectOf(s.layers[0]!)).toEqual([0, 0, 40, 100]);
});

test("a page scene is the bounds of what is on it", () => {
  const s = scene(
    [
      ["rect", "a", { x: -20, y: 10, w: 30, h: 30 }],
      ["rect", "b", { x: 50, y: 0, w: 10, h: 10 }],
    ],
    "p1",
  );
  expect(s.size).toEqual({ w: 80, h: 40 });
  expect(s.layers.map(rectOf)).toEqual([
    [0, 10, 30, 30],
    [70, 0, 10, 10],
  ]);
  expect(scene([], "p1")).toMatchObject({ size: { w: 0, h: 0 }, layers: [] });
});

test("clip and opacity pass down the tree", () => {
  const tree: T[] = [
    [
      "frame",
      "f",
      { w: 100, h: 100, clip: true, radius: 8, opacity: 0.5 },
      [["frame", "g", { x: 10, y: 10, w: 50, h: 50, clip: true }, [["rect", "r", { opacity: 0.5 }]]]],
    ],
  ];
  const s = scene(tree, "f");
  const [f, g, r] = s.layers;
  expect(f!.clips).toEqual([]);
  expect(g!.clips).toEqual([{ transform: identity, w: 100, h: 100, radius: 8 }]);
  expect(r!.clips).toEqual([
    { transform: identity, w: 100, h: 100, radius: 8 },
    { transform: [1, 0, 0, 1, 10, 10], w: 50, h: 50, radius: 0 },
  ]);
  expect([f!.opacity, g!.opacity, r!.opacity]).toEqual([0.5, 0.5, 0.25]);
});

test("style is resolved: colours in one form, an image is a rect filled with its asset", () => {
  const fill = {
    kind: "linear",
    from: [0, 0],
    to: [1, 0],
    stops: [
      { at: 0, color: "#ff0000" },
      { at: 1, color: "#00ff0080" },
    ],
  };
  const tree: T[] = [
    [
      "rect",
      "r",
      {
        fills: [fill],
        strokes: [{ kind: "solid", color: "#abcdef" }],
        strokeWidth: 2,
        radius: 4,
        blur: 3,
        shadows: [{ x: 0, y: 2, blur: 4, color: "#00000040" }],
      },
    ],
    ["image", "i", { asset: HASH, fit: "contain", fills: [{ kind: "solid", color: "#ffffff" }] }],
  ];
  expect(layer(tree, "r", "r").style).toEqual({
    fills: [
      {
        ...fill,
        stops: [
          { at: 0, color: "#FF0000FF" },
          { at: 1, color: "#00FF0080" },
        ],
      },
    ],
    strokes: [{ kind: "solid", color: "#ABCDEFFF" }],
    strokeWidth: 2,
    radius: 4,
    blur: 3,
    shadows: [{ x: 0, y: 2, blur: 4, color: "#00000040" }],
  });
  const image = layer(tree, "i", "i");
  expect(image.kind).toBe("rect");
  expect(image.style.fills).toEqual([
    { kind: "solid", color: "#FFFFFFFF" },
    { kind: "image", asset: HASH, fit: "contain" },
  ]);
});

test("text carries its lines at its final width; a path carries its data", () => {
  const tree: T[] = [
    ["text", "t", { content: "aaaa bbbb cccc", w: 80, align: "right" }],
    ["path", "p", { d: "M0 0L10 10" }],
  ];
  const t = layer(tree, "t", "t");
  expect(t.size).toEqual({ w: 80, h: 42 });
  expect(t.text).toMatchObject({ content: "aaaa bbbb cccc", size: 16, weight: 400, font: "Hanken Grotesk" });
  expect(t.text!.lines.map((l) => [l.text, l.x, l.w])).toEqual([
    ["aaaa bbbb", 8, 72],
    ["cccc", 48, 32],
  ]);
  expect(t.style.fills).toEqual([{ kind: "solid", color: "#000000FF" }]);
  expect(layer(tree, "p", "p").path).toBe("M0 0L10 10");
});

test("what cannot be evaluated throws", () => {
  expect(() => scene([], "nope")).toThrow(/"nope"/);
  expect(() => scene([], "doc")).toThrow(/"doc"/);
  expect(() => scene([["rect", "r", { visible: false }]], "r")).toThrow(/hidden/);
});

test("in place, a node on a page keeps its position and rotation there", () => {
  const tree: T[] = [
    ["frame", "f", { x: 300, y: 200, w: 200, h: 100 }, [["rect", "a", { x: 10, y: 10, w: 20, h: 20 }]]],
    ["rect", "r", { x: 100, y: 100, w: 100, h: 40, rotation: 90 }],
    ["rect", "o", { w: 10, h: 10 }],
  ];
  const at = (id: string, child = id) =>
    evaluate(docOf(...tree), id as Id, 0, fakeEnv, { inPlace: true }).layers.find((l) => l.source === child)!;
  expect(rectOf(at("f"))).toEqual([300, 200, 200, 100]);
  expect(rectOf(at("f", "a"))).toEqual([310, 210, 20, 20]);
  expect(rectOf(at("r"))).toEqual([130, 70, 40, 100]); // turned about its centre (150, 120)
  expect(at("o")).toEqual(layer(tree, "o", "o")); // at the origin and unrotated: the same as the plain result
  expect(evaluate(docOf(...tree), "f" as Id, 0, fakeEnv, { inPlace: true }).size).toEqual({ w: 200, h: 100 });
});
