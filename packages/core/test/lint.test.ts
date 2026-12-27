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

describe("overflow is judged on what is drawn (M19: clipped orbits were errors)", () => {
  test("a layer placed by hand that a clipping frame cuts is not reported", () => {
    const ring: T = ["ellipse", "ring", { absolute: true, x: 300, y: -50, w: 200, h: 200 }];
    expect(issues([frame({ layout: "column", clip: true }, [ring])])).toEqual([]);
    expect(issues([frame({ clip: true }, [["rect", "r", { x: 300, w: 200 }]])])).toEqual([]);
  });
  test("a placed layer outside a frame that does not clip is, by the part a higher clip leaves", () => {
    expect(issues([frame({}, [["rect", "r", { x: 300, w: 200 }]])])).toEqual([["r", "overflow"]]);
    const inner: T = ["frame", "inner", { w: 100, h: 100 }, [["rect", "r", { x: 50, w: 400, h: 10 }]]];
    const r = lint(docOf(frame({ clip: true }, [inner])), "f" as Id, fakeEnv);
    expect(r.map((i) => [i.id, i.code])).toEqual([["r", "overflow"]]);
    expect(r[0]?.message).toMatch(/^reaches 290px/); // to the card's edge at 390, not to 450
  });
  test("on a page, what an auto layout pushes out of a clip is lost content, even all of it", () => {
    const row = frame({ layout: "row", clip: true }, [
      ["rect", "a", { w: 400 }],
      ["rect", "b", { w: 100 }],
    ]);
    expect(issues([row])).toEqual([
      ["a", "overflow"],
      ["b", "overflow"],
    ]);
  });
  test("content an auto layout places that does not fit is, cut by the frame's clip or not", () => {
    const long: T = ["text", "t", { content: "x".repeat(60) }];
    expect(issues([frame({ layout: "column", padding: [16, 16, 16, 16], clip: true }, [long])])).toEqual([
      ["t", "overflow"],
    ]);
  });
});

test("intended: a code a node lists in intended is not reported on it, and only that code", () => {
  const badge = (intended?: string[]): T[] => [
    frame({}, [["rect", "badge", { x: 380, w: 20, h: 20, ...(intended ? { intended } : {}) }]]),
  ];
  expect(issues(badge())).toEqual([["badge", "overflow"]]);
  expect(issues(badge(["overflow"]))).toEqual([]);
  expect(issues(badge(["overlap"]))).toEqual([["badge", "overflow"]]);
});

test("intended inside an instance: on the component's layer for all, or an override for one", () => {
  const page = (dot: Record<string, unknown>, own: Record<string, unknown> = {}): T[] => [
    ["frame", "Badge", { component: true, w: 40, h: 40 }, [["rect", "dot", { x: 30, w: 20, h: 20, ...dot }]]],
    ["instance", "b1", { component: "Badge", y: 100, ...own }],
  ];
  expect(issues(page({}), "p1")).toEqual([
    ["dot", "overflow"],
    ["b1/dot", "overflow"],
  ]);
  expect(issues(page({ intended: ["overflow"] }), "p1")).toEqual([]);
  expect(issues(page({}, { "o:dot:intended": ["overflow"] }), "p1")).toEqual([["dot", "overflow"]]);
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
  test("an entrance caught mid-way is not an overflow; a layer that comes to rest outside its frame is", () => {
    const card = (to: number) =>
      sceneOf(
        { w: 400, h: 200, duration: 2 },
        ["frame", "card", { w: 200, h: "hug", layout: "column" }, [["text", "t", { content: "Title" }]]],
        ["block", "up", { target: "t", prop: "y", from: 24, to, t0: 0.2, t1: 0.8 }],
        fade("in", "t", 0, 1, 0.2, 0.8),
      );
    expect(sceneIssues(card(0))).toEqual([]);
    expect(sceneIssues(card(30))).toEqual([["t", "overflow"]]);
  });
  test("in a scene, what a clip hides whole is not judged until a block opens it", () => {
    const card = (from: number) =>
      sceneOf(
        { w: 400, h: 200, duration: 2 },
        [
          "frame",
          "card",
          { w: 200, h: 100, layout: "column", clip: true },
          [["text", "t", { content: "Closing" }]],
        ],
        ["block", "open", { target: "card", prop: "w", from, to: 200, t0: 1, t1: 1.5 }],
      );
    expect(sceneIssues(card(0))).toEqual([]);
    expect(sceneIssues(card(20))).toEqual([["t", "overflow"]]); // 20 px open: the text shows, cut
  });
  test("a text an opaque layer painted over it hides does not overlap the text above that layer", () => {
    const wiped = (fill: string) =>
      sceneOf(
        { w: 400, h: 200, duration: 2 },
        ["text", "a", { content: "Feature", x: 10, y: 10 }],
        ["rect", "wipe", { w: 400, h: 200, fills: [{ kind: "solid", color: fill }] }],
        ["text", "b", { content: "Closing", x: 10, y: 14 }],
      );
    expect(sceneIssues(wiped("#FFE04A"))).toEqual([]);
    expect(sceneIssues(wiped("#FFE04A80"))).toEqual([["b", "overlap"]]); // a see-through wipe hides nothing
  });
  test("a text a clip cuts away whole is not seen: a highlight swiped open over a word (M19 brief 3)", () => {
    const solid = (color: string) => [{ kind: "solid", color }];
    const swipe = (clip: boolean) =>
      sceneOf(
        { w: 600, h: 200, duration: 3, background: "#2A3BD6" },
        ["text", "word", { content: "mark", x: 20, y: 20, size: 40, fills: solid("#FFFFFF") }],
        [
          "frame",
          "hl",
          { x: 10, y: 20, w: 120, h: 52, clip, fills: solid("#FFE04A") },
          [["text", "ink", { content: "mark", x: 10, size: 40, fills: solid("#12173A") }]],
        ],
        ["block", "open", { target: "hl", prop: "w", from: 0, to: 120, t0: 1, t1: 1.5 }],
      );
    expect(sceneIssues(swipe(true))).toEqual([]);
    // unclipped, the ink shows on the blue before the swipe: outside its frame, over the word, too dark
    expect(sceneIssues(swipe(false))).toEqual([
      ["ink", "overflow"],
      ["ink", "overlap"],
      ["ink", "contrast"],
    ]);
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

test("spacer: an empty frame with an auto layout of its own is a cell or a container, not a spacer (M19)", () => {
  const rota = frame({ layout: "row" }, [
    ["frame", "d1", { w: "fill", h: "fill", layout: "row" }, [["text", "shift", { content: "Early" }]]],
    ["frame", "d2", { w: "fill", h: "fill", layout: "row" }], // an empty day keeps its column
    ["frame", "next", { w: "fill", h: "hug", layout: "column" }], // filled by the next call
    ["frame", "pad", { w: "fill", h: 1 }],
  ]);
  const found = lint(docOf(rota), "f" as Id, fakeEnv).filter((i) => i.code === "spacer");
  expect(found.map((i) => i.id)).toEqual(["pad"]);
});

test("a centred column whose left-aligned texts start at three places is named; a start-aligned one is not", () => {
  const text = (id: string, w: number): T => ["text", id, { content: "Words", w }];
  const column = (crossAlign: string) =>
    docOf([
      "frame",
      "f",
      { w: 1000, h: 400, layout: "column", crossAlign },
      [text("a", 800), text("b", 600), text("c", 400)],
    ]);
  const ragged = (d: ReturnType<typeof docOf>) =>
    lint(d, "f" as Id, fakeEnv, { advisory: true }).filter((i) => i.code === "ragged-edge");
  expect(ragged(column("center")).map((i) => i.message)).toEqual([
    expect.stringMatching(/start at 3 places \(100px, 200px, 300px\)/),
  ]);
  expect(ragged(column("start"))).toEqual([]);
  // not asked for advisories: not reported
  expect(lint(column("center"), "f" as Id, fakeEnv).some((i) => i.code === "ragged-edge")).toBe(false);
});
