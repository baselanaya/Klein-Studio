import * as fc from "fast-check";
import { evaluate } from "../src/evaluate.ts";
import { MAX_EXPORT_SECONDS } from "../src/limits.ts";
import { lint } from "../src/lint.ts";
import type { Id } from "../src/types.ts";
import { docOf, fakeEnv, HASH, sceneOf, type T } from "./env.ts";

const issues = (top: T[], target = "f") =>
  lint(docOf(...top), target as Id, fakeEnv).map((i) => [i.id, i.code]);
const frame = (props: Record<string, unknown>, children: T[]): T => [
  "frame",
  "f",
  { w: 390, h: 200, ...props },
  children,
];

test("a text node that overflows its parent frame is reported", () => {
  // 60 characters at 8 px: 480 wide in a 390 frame with 16 padding
  const long: T = ["text", "t", { content: "x".repeat(60) }];
  const r = lint(docOf(frame({ layout: "column", padding: [16, 16, 16, 16] }, [long])), "f" as Id, fakeEnv);
  expect(r).toHaveLength(1);
  expect(r[0]).toMatchObject({ id: "t", code: "overflow", rect: { x: 16, y: 16, w: 480, h: 21 } });
  expect(r[0]!.message).toMatch(/106px.*"f"/); // 16 + 480 - 390
  expect(issues([frame({ layout: "column" }, [["text", "t", { content: "fits" }]])])).toEqual([]);
});

test("overflow is measured against the nearest frame, through groups, and only inside the target", () => {
  const tree = [frame({}, [["group", "g", { x: 380 }, [["rect", "r", { w: 20, h: 20 }]]]])];
  expect(issues(tree)).toEqual([["r", "overflow"]]);
  expect(issues(tree, "r")).toEqual([]);
  expect(issues([["rect", "r", { x: -50 }]], "p1")).toEqual([]); // a page has no edges
});

test("clipped text: a box lower than its lines, or a line wider than its box", () => {
  const content = "aaaa bbbb cccc";
  expect(issues([frame({}, [["text", "t", { content, w: 80, h: 21 }]])])).toEqual([["t", "clipped-text"]]);
  expect(issues([frame({}, [["text", "t", { content, w: 80, h: 42 }]])])).toEqual([]);
  expect(issues([frame({}, [["text", "t", { content: "unbreakable", w: 40 }]])])).toEqual([
    ["t", "clipped-text"],
  ]);
});

test("overlap among many texts names the first one each sits on, as a check of every pair would (M10 fix 8)", () => {
  const SLACK = 0.5;
  fc.assert(
    fc.property(
      fc.array(
        fc.record({
          x: fc.integer({ min: -50, max: 3000 }),
          y: fc.integer({ min: -50, max: 3000 }),
          w: fc.integer({ min: 0, max: 600 }),
          h: fc.integer({ min: 0, max: 300 }),
          // now and then one that covers more than 64 cells of the lint's grid
          big: fc.oneof({ arbitrary: fc.constant(false), weight: 7 }, fc.constant(true)),
        }),
        { maxLength: 60 },
      ),
      (boxes) => {
        const top: T[] = [
          [
            "frame",
            "f",
            { w: 4000, h: 4000 },
            boxes.map(
              ({ big, ...b }, i): T => [
                "text",
                `t${i}`,
                { content: "x", ...b, ...(big ? { w: 2600, h: 2600 } : {}), size: 10 },
              ],
            ),
          ],
        ];
        const doc = docOf(...top);
        const texts = evaluate(doc, "f" as Id, 0, fakeEnv).layers.filter((l) => l.text);
        const want: string[] = [];
        texts.forEach((l, i) => {
          const under = texts
            .slice(0, i)
            .find(
              (o) =>
                Math.min(o.rect.x + o.rect.w, l.rect.x + l.rect.w) - Math.max(o.rect.x, l.rect.x) > SLACK &&
                Math.min(o.rect.y + o.rect.h, l.rect.y + l.rect.h) - Math.max(o.rect.y, l.rect.y) > SLACK,
            );
          if (under) want.push(`${l.addr} overlaps the text "${under.addr}"`);
        });
        const got = lint(doc, "f" as Id, fakeEnv)
          .filter((i) => i.code === "overlap")
          .map((i) => `${i.id} ${i.message}`);
        expect(got).toEqual(want);
      },
    ),
  );
});

test("overlap: two texts on top of each other", () => {
  const two = (y: number): T[] => [
    frame({}, [
      ["text", "a", { content: "Title" }],
      ["text", "b", { content: "Subtitle", y }],
      ["rect", "behind", { w: 200, h: 100 }],
    ]),
  ];
  expect(issues(two(10))).toEqual([["b", "overlap"]]);
  expect(issues(two(21))).toEqual([]);
});

test("missing font and missing asset", () => {
  const tree = [
    frame({}, [
      ["text", "t", { content: "x", font: "Comic Sans" }],
      ["image", "gone", { asset: "cd".repeat(32), y: 30 }],
      ["image", "here", { asset: HASH, y: 30 }],
      ["rect", "r", { y: 30, fills: [{ kind: "image", asset: "ef".repeat(32), fit: "cover" }] }],
    ]),
  ];
  expect(issues(tree)).toEqual([
    ["t", "missing-font"],
    ["gone", "missing-asset"],
    ["r", "missing-asset"],
  ]);
});

describe("scenes: time-aware, and the export limit", () => {
  const fade = (id: string, target: string, from: number, to: number, t0: number, t1: number): T => [
    "block",
    id,
    { target, prop: "opacity", from, to, t0, t1 },
  ];
  const twoCards = (secondIn: number) =>
    sceneOf(
      { w: 400, h: 200, duration: 4 },
      ["text", "a", { content: "Title", x: 10, y: 10 }],
      ["text", "b", { content: "Closing", x: 10, y: 14, opacity: 0 }],
      fade("outA", "a", 1, 0, 1.5, 2),
      fade("inB", "b", 0, 1, secondIn, secondIn + 0.5),
    );
  const sceneIssues = (doc: ReturnType<typeof sceneOf>) =>
    lint(doc, "s1" as Id, fakeEnv).map((i) => [i.id, i.code]);

  test("texts that are never visible at the same time do not overlap", () => {
    expect(sceneIssues(twoCards(2))).toEqual([]);
  });
  test("texts visible at the same time, at some moment, do", () => {
    expect(sceneIssues(twoCards(1))).toEqual([["b", "overlap"]]);
  });
  test("a scene longer than a video may be reports export-limit; one at the limit does not", () => {
    const long = (duration: number) => sceneOf({ w: 400, h: 200, duration });
    expect(sceneIssues(long(MAX_EXPORT_SECONDS + 1))).toEqual([["s1", "export-limit"]]);
    expect(sceneIssues(long(MAX_EXPORT_SECONDS))).toEqual([]);
  });
});

test("spacer: an empty, unpainted frame in an auto layout is advisory, shown without asking", () => {
  const solid = [{ kind: "solid", color: "#000000" }];
  const top = frame({ layout: "column" }, [
    ["frame", "gap1", { w: 1, h: 8 }],
    ["text", "t", { content: "Hi" }],
    ["frame", "line", { w: 100, h: 1, fills: solid }], // a divider is painted
    ["frame", "free", { w: 8, h: 8, absolute: true }],
    ["frame", "row", { layout: "row" }, [["frame", "push", { w: "fill", h: 1 }]]],
    ["rect", "r", { w: 10, h: 10 }],
  ]);
  const found = lint(docOf(top), "f" as Id, fakeEnv).filter((i) => i.code === "spacer");
  expect(found.map((i) => [i.id, i.advisory])).toEqual([
    ["gap1", true],
    ["push", true],
  ]);
  // not in a frame without auto layout
  expect(issues([frame({}, [["frame", "e", { w: 1, h: 8 }]])])).toEqual([]);
});
