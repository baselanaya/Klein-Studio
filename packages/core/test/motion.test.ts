import { applyBatch } from "../src/apply.ts";
import { blockName, ease, mix, type Span, sampleScene, tracksOf, valueAt } from "../src/motion.ts";
import type { Id } from "../src/types.ts";
import { sceneOf } from "./env.ts";

const lin = (t0: number, t1: number, to: unknown, from?: unknown): Span => ({
  t0,
  t1,
  to,
  ease: "linear",
  ...(from === undefined ? {} : { from }),
});

describe("the sampler, rule by rule (architecture §4.5)", () => {
  test("rule 1: before the first block the value is its from, or the rest value", () => {
    expect(valueAt([lin(1, 2, 10, 4)], 0, 0.5)).toBe(4);
    expect(valueAt([lin(1, 2, 10)], 7, 0.5)).toBe(7);
    expect(valueAt([], 7, 3)).toBe(7);
  });
  test("rule 2: inside a block the value is interpolated from its start", () => {
    expect(valueAt([lin(1, 2, 10, 4)], 0, 1.5)).toBe(7);
    expect(valueAt([lin(1, 2, 10)], 0, 1.25)).toBe(2.5); // no from: starts at the rest value
    expect(valueAt([lin(1, 2, 10, 4)], 0, 1)).toBe(4);
  });
  test("rule 3: after t1 the value holds at to", () => {
    expect(valueAt([lin(1, 2, 10, 4)], 0, 2)).toBe(10);
    expect(valueAt([lin(1, 2, 10, 4)], 0, 99)).toBe(10);
  });
  test("rule 3: a later-starting block takes over at its t0, with no blending", () => {
    const spans = [lin(0, 2, 100, 0), lin(1, 3, 0, 500)];
    expect(valueAt(spans, 0, 0.99)).toBeCloseTo(49.5);
    expect(valueAt(spans, 0, 1)).toBe(500); // its own from, at once
    expect(valueAt(spans, 0, 2)).toBe(250);
    expect(valueAt(spans, 0, 3)).toBe(0);
  });
  test("rule 2: a block without from starts from what the earlier blocks give at its t0", () => {
    const spans = [lin(0, 2, 100, 0), lin(1, 2, 0)];
    expect(valueAt(spans, 0, 1)).toBe(50);
    expect(valueAt(spans, 0, 1.5)).toBe(25);
    expect(valueAt(spans, 0, 2)).toBe(0);
    // three deep: each start is the one before, cut short
    expect(valueAt([lin(0, 4, 40, 0), lin(1, 3, 0), lin(2, 3, 100)], 0, 2.5)).toBe(52.5);
  });
  test("blocks that start together: the later in order wins", () => {
    expect(valueAt([lin(0, 1, 10, 0), lin(0, 1, 20, 0)], 0, 0.5)).toBe(10);
  });
});

describe("interpolation", () => {
  test("numbers and vectors linearly", () => {
    expect(mix(2, 4, 0.25)).toBe(2.5);
    expect(mix([0, 10, 0, 0], [8, 10, 4, 0], 0.5)).toEqual([4, 10, 2, 0]);
  });
  test("colours in linear light", () => {
    const c = (a: string, b: string, e: number) =>
      (mix({ color: a }, { color: b }, e) as { color: string }).color;
    expect(c("#000000", "#FFFFFF", 0.5)).toBe("#BCBCBCFF");
    expect(c("#FF000000", "#FF0000FF", 0.5)).toBe("#FF000080");
    expect(c("#102030", "#405060", 0)).toBe("#102030FF");
    expect(c("#000000", "#FFFFFF", 1.4)).toBe("#FFFFFFFF"); // an overshoot stays a colour
    expect(mix("#000000", "#FFFFFF", 0.5)).toBe("#FFFFFF"); // a text that reads like a colour is words
  });
  test("paint lists of equal length and kinds, stop by stop", () => {
    const a = [{ kind: "solid", color: "#000000" }];
    const b = [{ kind: "solid", color: "#FFFFFF" }];
    expect(mix(a, b, 0.5)).toEqual([{ kind: "solid", color: "#BCBCBCFF" }]);
    const g = (c: string, at: number) => ({
      kind: "linear",
      from: [0, 0],
      to: [1, 1],
      stops: [
        { at: 0, color: "#000000" },
        { at, color: c },
      ],
    });
    expect(mix([g("#000000", 0.5)], [g("#FFFFFF", 1)], 0.5)).toEqual([
      {
        ...g("#BCBCBCFF", 0.75),
        stops: [
          { at: 0, color: "#000000FF" },
          { at: 0.75, color: "#BCBCBCFF" },
        ],
      },
    ]);
  });
  test("anything else switches: strings, booleans, unequal lists, different kinds", () => {
    expect(mix("left", "right", 0.1)).toBe("right");
    expect(mix(true, false, 0.1)).toBe(false);
    expect(mix([1, 2], [1, 2, 3], 0.5)).toEqual([1, 2, 3]);
    const solid = [{ kind: "solid", color: "#000000" }];
    const image = [{ kind: "image", asset: "ab".repeat(32), fit: "cover" }];
    expect(mix(solid, image, 0.5)).toBe(image);
    expect(mix(100, "hug", 0.5)).toBe("hug");
  });
});

describe("easing", () => {
  test("linear", () => {
    expect(ease("linear", 0.3)).toBe(0.3);
  });
  test("cubic", () => {
    expect(ease({ cubic: [0.42, 0, 0.58, 1] }, 0.5)).toBeCloseTo(0.5, 5);
    expect(ease({ cubic: [0, 0, 0.2, 1] }, 0.25)).toBeGreaterThan(0.5); // ease out is ahead early
    expect(ease({ cubic: [0.3, 0.2, 0.3, 0.2] }, 0)).toBe(0);
    expect(ease({ cubic: [0.3, 0.2, 0.3, 0.2] }, 1)).toBe(1);
  });
  test("the spring at fixed points: critically damped (bounce 0)", () => {
    const e = { spring: { bounce: 0 } };
    // s(u) = 1 - (1 + 9.23u) e^(-9.23u), divided by s(1)
    expect(ease(e, 0)).toBe(0);
    expect(ease(e, 0.1)).toBeCloseTo(0.2361804, 6);
    expect(ease(e, 0.25)).toBeCloseTo(0.6715452, 6);
    expect(ease(e, 0.5)).toBeCloseTo(0.9453475, 6);
    expect(ease(e, 1)).toBe(1);
  });
  test("the spring at fixed points: underdamped (bounce 0.5)", () => {
    const e = { spring: { bounce: 0.5 } };
    // zw = 6.908, wd = 13.816 * sqrt(0.75) = 11.96500
    expect(ease(e, 0)).toBe(0);
    expect(ease(e, 0.1)).toBeCloseTo(0.5477143, 6);
    expect(ease(e, 0.25)).toBeCloseTo(1.1610129, 6); // past the target
    expect(ease(e, 0.5)).toBeCloseTo(0.975692, 6);
    expect(ease(e, 1)).toBe(1);
  });
  test("the spring's envelope has fallen to 0.1% by u = 1", () => {
    for (const bounce of [0, 0.2, 0.5, 0.8])
      expect(Math.abs(ease({ spring: { bounce } }, 0.999) - 1)).toBeLessThan(0.002);
  });
});

describe("a scene's tracks and its document at a time", () => {
  const block = (id: string, props: Record<string, unknown>) =>
    ["block", id, { target: "title", ease: "linear", ...props }] as [
      "block",
      string,
      Record<string, unknown>,
    ];
  const doc = sceneOf(
    { w: 400, h: 300, duration: 2 },
    ["text", "title", { content: "Hi", y: 40, opacity: 1 }],
    ["frame", "list", { layout: "column", w: 100, h: 100 }, [["rect", "row", { w: 10, h: 10 }]]],
    block("b2", { prop: "opacity", from: 0, to: 1, t0: 0, t1: 1 }),
    block("b1", { prop: "y", to: 0, t0: 0, t1: 1 }),
    block("b3", { prop: "y", to: 24, from: 0, t0: 0, t1: 1, target: "row" }),
  );
  const s1 = "s1" as Id;
  const at = (d: typeof doc, t: number, id: string) => sampleScene(d, s1, t).doc.nodes.get(id as Id)?.props;

  test("tracks are one per target and property, blocks by t0 then order", () => {
    expect(tracksOf(doc, s1).map((t) => [t.target, t.prop, t.blocks.map((b) => b.id)])).toEqual([
      ["title", "opacity", ["b2"]],
      ["title", "y", ["b1"]],
      ["row", "y", ["b3"]],
    ]);
  });
  test("animated properties take their value at t; the rest of the node is untouched", () => {
    expect(at(doc, 0.5, "title")).toEqual({ content: "Hi", y: 20, opacity: 0.5 });
    expect(at(doc, 0, "title")).toEqual({ content: "Hi", y: 40, opacity: 0 });
    expect(at(doc, 5, "title")).toEqual({ content: "Hi", y: 0, opacity: 1 });
  });
  test("the sampled document holds the scene's layers and no blocks", () => {
    const d = sampleScene(doc, s1, 0.5).doc;
    expect([...d.nodes.keys()].sort()).toEqual(["list", "row", "s1", "title"]);
  });
  test("an auto-layout child's x and y are reported as a shift from rest", () => {
    expect(sampleScene(doc, s1, 0.5).shift.get("row" as Id)).toEqual({ x: 0, y: 12 });
    expect(sampleScene(doc, s1, 0.5).shift.has("title" as Id)).toBe(false);
  });
  test("an overshoot is clamped to what the property allows", () => {
    const bouncy = sceneOf(
      { duration: 2 },
      ["rect", "title", { w: 10 }],
      block("b1", { prop: "opacity", from: 0, to: 1, t0: 0, t1: 1, ease: { spring: { bounce: 0.5 } } }),
      block("b2", { prop: "w", from: 10, to: 0, t0: 0, t1: 1, ease: { spring: { bounce: 0.5 } } }),
      block("b3", { prop: "x", from: 0, to: 100, t0: 0, t1: 1, ease: { spring: { bounce: 0.5 } } }),
    );
    const p = at(bouncy, 0.25, "title") as { opacity: number; w: number; x: number };
    expect(p.opacity).toBe(1);
    expect(p.w).toBe(0);
    expect(p.x).toBeCloseTo(116.1013, 3); // a position may overshoot: that is the bounce
  });
  test("blocks a file smuggled in are ignored: bad target, bad property, bad value, no length", () => {
    const bad = sceneOf(
      {},
      ["rect", "title", { opacity: 0.5 }],
      block("b1", { prop: "opacity", to: 1, t0: 0, t1: 1, target: "nowhere" }),
      block("b2", { prop: "colour", to: 1, t0: 0, t1: 1 }),
      block("b3", { prop: "opacity", to: "full", t0: 0, t1: 1 }),
      block("b4", { prop: "opacity", to: 1, t0: 1, t1: 1 }),
      block("b5", { prop: "opacity", to: 1, t0: 0, t1: 1, target: "p1" }),
      block("b6", { prop: "fills", to: [{ kind: "solid", color: {} }], t0: 0, t1: 1 }),
      block("b7", { prop: "opacity", t0: 0, t1: 1 }),
    );
    expect(tracksOf(bad, s1)).toEqual([]);
    expect(at(bad, 0.5, "title")).toEqual({ opacity: 0.5 });
  });
});

describe("a block's default name says what it does", () => {
  test.each([
    [{ prop: "opacity", from: 0, to: 1 }, "Fade in"],
    [{ prop: "opacity", to: 0 }, "Fade out"],
    [{ prop: "opacity", to: 0.5, from: 1 }, "Fade out"],
    [{ prop: "x", to: 10 }, "Move"],
    [{ prop: "y", to: 0, from: 24 }, "Move"],
    [{ prop: "w", to: 10 }, "Resize"],
    [{ prop: "rotation", to: 90 }, "Turn"],
    [{ prop: "fills", to: [] }, "Colour"],
    [{ prop: "position", to: [0, 0, 0] }, "Camera move"],
    [{ prop: "fov", to: 20 }, "Zoom"],
    [{ prop: "gap", to: 4 }, "Animate gap"],
  ])("%o is %s", (props, name) => {
    expect(blockName(props)).toBe(name);
  });
  test("a block created without a name gets one", () => {
    const doc = sceneOf({}, ["rect", "r"]);
    const r = applyBatch(
      doc,
      [
        {
          op: "create",
          kind: "block",
          at: { parent: "s1" as Id },
          props: { target: "r", prop: "opacity", to: 1, from: 0 },
        },
      ],
      () => "b1" as Id,
    );
    if (!r.ok) throw new Error(JSON.stringify(r.problems));
    expect(r.doc.nodes.get("b1" as Id)?.name).toBe("Fade in");
  });
});
