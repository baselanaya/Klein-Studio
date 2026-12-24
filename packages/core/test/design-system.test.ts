import * as fc from "fast-check";
import { evaluate } from "../src/evaluate.ts";
import { layersOf, orphansOf, resolveDoc, variantOf } from "../src/resolve.ts";
import type { Doc, Id, Kind, Node } from "../src/types.ts";
import { docOf, fakeEnv, type T } from "./env.ts";

const solid = (color: string) => [{ kind: "solid", color }];
/** Adds nodes under any parent: [kind, id, parent, props]. */
const plus = (doc: Doc, ...more: [Kind, string, string, Record<string, unknown>][]): Doc => {
  const nodes = new Map(doc.nodes);
  let i = 0;
  for (const [kind, id, parent, props] of more)
    nodes.set(
      id as Id,
      { id: id as Id, kind, name: id, parent: parent as Id, order: `z${i++}`, props } as Node,
    );
  return { ...doc, nodes };
};
const r = (doc: Doc, id: string) => resolveDoc(doc).nodes.get(id as Id)?.props ?? {};
const fill = (p: Record<string, unknown>) => (p.fills as { color: string }[] | undefined)?.[0]?.color;

/** A button component with a label, two axes and three variant layers. */
const button = (...more: T[]) =>
  docOf(
    [
      "frame",
      "btn",
      {
        component: true,
        w: 120,
        h: 40,
        layout: "row",
        fills: solid("#5B7CFF"),
        radius: 8,
        axes: { style: ["primary", "ghost"], size: ["md", "sm"] },
        variants: {
          "style=ghost": { fills: [], "o:label:fills": solid("#5B7CFF") },
          "size=sm": { h: 32, "o:label:size": 12 },
          "style=ghost,size=sm": { radius: 4 },
        },
      },
      [["text", "label", { content: "Go", fills: solid("#FFFFFF"), size: 16 }]],
    ],
    ...more,
  );

describe("variants", () => {
  test("an instance lays its variant's layers over the base, then its own props", () => {
    const doc = button(
      ["instance", "a", { component: "btn", y: 100 }],
      ["instance", "b", { component: "btn", y: 200, variant: { style: "ghost" } }],
      ["instance", "c", { component: "btn", y: 300, variant: { style: "ghost", size: "sm" } }],
      ["instance", "d", { component: "btn", y: 400, variant: { size: "sm" }, radius: 20 }],
    );
    expect([fill(r(doc, "a")), r(doc, "a").h, r(doc, "a").radius]).toEqual(["#5B7CFF", 40, 8]);
    expect([r(doc, "b").fills, fill(r(doc, "b/label"))]).toEqual([[], "#5B7CFF"]);
    expect([r(doc, "c").h, r(doc, "c").radius, r(doc, "c/label").size]).toEqual([32, 4, 12]);
    expect([r(doc, "d").h, r(doc, "d").radius, fill(r(doc, "d"))]).toEqual([32, 20, "#5B7CFF"]);
  });
  test("changing the base reaches every variant that does not set that prop", () => {
    let doc = button(
      ["instance", "b", { component: "btn", variant: { style: "ghost" } }],
      ["instance", "c", { component: "btn", variant: { size: "sm" } }],
    );
    const btn = doc.nodes.get("btn" as Id) as Node;
    doc = { ...doc, nodes: new Map(doc.nodes).set(btn.id, { ...btn, props: { ...btn.props, w: 200 } }) };
    const label = doc.nodes.get("label" as Id) as Node;
    doc = {
      ...doc,
      nodes: new Map(doc.nodes).set(label.id, { ...label, props: { ...label.props, content: "Buy" } }),
    };
    expect([r(doc, "b").w, r(doc, "c").w, r(doc, "b/label").content, r(doc, "c/label").content]).toEqual([
      200,
      200,
      "Buy",
      "Buy",
    ]);
  });
  test("an unknown axis value falls back to the first and is an orphan", () => {
    const doc = button(["instance", "a", { component: "btn", variant: { style: "loud" } }]);
    expect(fill(r(doc, "a"))).toBe("#5B7CFF");
    expect(orphansOf(doc).map((o) => o.id)).toEqual(["a"]);
  });
  test("layering is base, single axes in axis order, then combinations (property)", () => {
    const axes = { a: ["a0", "a1"], b: ["b0", "b1"] };
    const layer = fc.dictionary(fc.constantFrom("w", "h", "radius", "gap"), fc.integer({ min: 0, max: 99 }), {
      maxKeys: 3,
    });
    fc.assert(
      fc.property(
        fc.record({ "a=a1": layer, "b=b1": layer, "a=a1,b=b1": layer }, { requiredKeys: [] }),
        fc.constantFrom("a0", "a1"),
        fc.constantFrom("b0", "b1"),
        layer,
        layer,
        (variants, a, b, base, own) => {
          const doc = docOf(
            ["frame", "c", { component: true, ...base, axes, variants }],
            ["instance", "i", { component: "c", variant: { a, b }, ...own }],
          );
          const comp = doc.nodes.get("c" as Id) as Node;
          const expected: Record<string, unknown> = { ...base };
          for (const l of layersOf(comp, variantOf(comp, { a, b }))) Object.assign(expected, l);
          Object.assign(expected, own);
          const got = r(doc, "i");
          for (const [k, v] of Object.entries(expected)) expect(got[k]).toEqual(v);
          if (a === "a1" && b === "b1")
            expect(layersOf(comp, { a, b })).toHaveLength(Object.keys(variants).length);
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe("component properties", () => {
  const card = (...more: T[]) =>
    docOf(
      [
        "frame",
        "card",
        {
          component: true,
          layout: "column",
          properties: {
            title: { type: "text", node: "t" },
            showIcon: { type: "boolean", node: "ic" },
            icon: { type: "swap", node: "ic" },
          },
        },
        [
          ["text", "t", { content: "Title" }],
          ["instance", "ic", { component: "star", w: 16, h: 16 }],
        ],
      ],
      ["frame", "star", { component: true, w: 16, h: 16, fills: solid("#FFCC00") }],
      ["frame", "moon", { component: true, w: 16, h: 16, fills: solid("#333366") }],
      ...more,
    );
  test("text, boolean and swap values become the overrides they name", () => {
    const doc = card([
      "instance",
      "k",
      { component: "card", properties: { title: "Plans", showIcon: false, icon: "moon" } },
    ]);
    expect(r(doc, "k/t").content).toBe("Plans");
    expect(r(doc, "k/ic").visible).toBe(false);
    expect(fill(r(doc, "k/ic"))).toBe("#333366");
    const plain = card(["instance", "k", { component: "card" }]);
    expect([r(plain, "k/t").content, fill(r(plain, "k/ic"))]).toEqual(["Title", "#FFCC00"]);
  });
  test("a swap to something that is not a component is ignored and reported", () => {
    const doc = card(["instance", "k", { component: "card", properties: { icon: "t" } }]);
    expect(fill(r(doc, "k/ic"))).toBe("#FFCC00");
    expect(orphansOf(doc).some((o) => o.id === "k")).toBe(true);
  });
  test("a swap into the component being expanded draws nothing inside and does not hang", () => {
    const doc = card(["instance", "k", { component: "card", properties: { icon: "card" } }]);
    expect(() => evaluate(doc, "p1" as Id, 0, fakeEnv)).not.toThrow();
  });
});

describe("slots", () => {
  const withCard = (...more: T[]) =>
    docOf(
      [
        "frame",
        "card",
        { component: true, layout: "column", w: 200, h: "hug", gap: 4 },
        [
          ["text", "title", { content: "Card" }],
          [
            "frame",
            "body",
            { slot: true, layout: "column", w: "fill", h: "hug" },
            [["text", "ph", { content: "Placeholder" }]],
          ],
          ["frame", "foot", { slot: true, layout: "row", h: "hug" }],
        ],
      ],
      ...more,
    );
  test("an instance's children go into its first slot, replacing the placeholder; inSlot picks another", () => {
    const doc = withCard([
      "instance",
      "k",
      { component: "card", y: 100 },
      [
        ["rect", "chart", { w: 180, h: 60 }],
        ["text", "note", { content: "Due", inSlot: "foot" }],
      ],
    ]);
    const d = resolveDoc(doc);
    expect(d.nodes.get("chart" as Id)?.parent).toBe("k/body");
    expect(d.nodes.get("note" as Id)?.parent).toBe("k/foot");
    expect([...d.nodes.keys()].some((id) => id === "k/ph")).toBe(false);
    const layers = evaluate(doc, "p1" as Id, 0, fakeEnv).layers.map((l) => l.addr);
    expect(layers).toEqual(expect.arrayContaining(["k", "k/title", "k/body", "chart", "k/foot", "note"]));
    expect(layers).not.toContain("k/ph");
  });
  test("an instance without children keeps the placeholder; a slot child that is an instance is expanded there", () => {
    const doc = withCard(
      ["instance", "k", { component: "card" }],
      ["frame", "pill", { component: true, w: 40, h: 20 }],
      ["instance", "k2", { component: "card" }, [["instance", "p", { component: "pill" }]]],
    );
    const d = resolveDoc(doc);
    expect(d.nodes.get("k/ph" as Id)?.parent).toBe("k/body");
    expect(d.nodes.get("p" as Id)).toMatchObject({ kind: "frame", parent: "k2/body" });
  });
  test("an override of the placeholder an instance's children replace is not reported gone", () => {
    const doc = withCard([
      "instance",
      "k",
      { component: "card", "o:ph:fills": solid("#BCD3C3"), "o:gone:fills": solid("#000000") },
      [["rect", "chart", { w: 180, h: 60 }]],
    ]);
    expect(orphansOf(doc).map((o) => o.message)).toEqual([expect.stringContaining('"gone"')]);
  });
});

describe("collections, modes, aliases and strings", () => {
  const themed = (frameMode?: string) =>
    plus(
      docOf(
        [
          "frame",
          "light",
          { w: 100, h: 100, fills: solid("#000000"), bind: { "fills[0].color": "bg" } },
          [["text", "t1", { content: "x", bind: { content: "cta", "fills[0].color": "fg" } }]],
        ],
        [
          "frame",
          "dark",
          {
            w: 100,
            h: 100,
            ...(frameMode ? { mode: frameMode } : {}),
            fills: solid("#000000"),
            bind: { "fills[0].color": "bg" },
          },
          [["text", "t2", { content: "x", bind: { content: "cta", "fills[0].color": "fg" } }]],
        ],
      ),
      ["collection", "theme", "doc", { modes: ["light", "dark"] }],
      ["variable", "white", "theme", { value: "#FFFFFF", values: { dark: "#0A0A0A" } }],
      ["variable", "bg", "theme", { value: { alias: "white" } }],
      ["variable", "fg", "theme", { value: "#111111", values: { dark: "#EEEEEE" } }],
      ["variable", "cta", "doc", { value: "Start free", values: { dark: "Start free tonight" } }],
    );
  test("a frame's mode picks each variable's value in its subtree, through aliases; strings bind to content", () => {
    const doc = themed("dark");
    expect([fill(r(doc, "light")), fill(r(doc, "t1")), r(doc, "t1").content]).toEqual([
      "#FFFFFF",
      "#111111",
      "Start free",
    ]);
    expect([fill(r(doc, "dark")), fill(r(doc, "t2")), r(doc, "t2").content]).toEqual([
      "#0A0A0A",
      "#EEEEEE",
      "Start free tonight",
    ]);
  });
  test("a mode a collection lacks takes its first mode", () => {
    const doc = themed("sepia");
    expect(fill(r(doc, "dark"))).toBe("#FFFFFF");
  });
  test("an alias loop draws the plain value and is reported", () => {
    const doc = plus(
      docOf(["rect", "x", { fills: solid("#123456"), bind: { "fills[0].color": "a" } }]),
      ["variable", "a", "doc", { value: { alias: "b" } }],
      ["variable", "b", "doc", { value: { alias: "a" } }],
    );
    expect(fill(r(doc, "x"))).toBe("#123456");
    expect(orphansOf(doc).map((o) => o.id)).toEqual(["x"]);
  });
  test("an instance's mode reaches the component's nodes it shows", () => {
    const doc = plus(
      docOf(
        ["frame", "c", { component: true, fills: solid("#000000"), bind: { "fills[0].color": "fg" } }],
        ["instance", "i", { component: "c", mode: "dark" }],
      ),
      ["collection", "theme", "doc", { modes: ["light", "dark"] }],
      ["variable", "fg", "theme", { value: "#111111", values: { dark: "#EEEEEE" } }],
    );
    expect([fill(r(doc, "c")), fill(r(doc, "i"))]).toEqual(["#111111", "#EEEEEE"]);
  });
});

describe("more bindable properties", () => {
  const bound = (props: Record<string, unknown>, bind: Record<string, string>, value: unknown) =>
    r(plus(docOf(["rect", "x", { ...props, bind }]), ["variable", "v", "doc", { value }]), "x");
  test("opacity", () => expect(bound({ opacity: 1 }, { opacity: "v" }, 0.4).opacity).toBe(0.4));
  test("stroke width", () => expect(bound({}, { strokeWidth: "v" }, 3).strokeWidth).toBe(3));
  test("shadow colour", () =>
    expect(
      (
        bound(
          { shadows: [{ x: 0, y: 2, blur: 4, color: "#000000" }] },
          { "shadows[0].color": "v" },
          "#FF000080",
        ).shadows as { color: string }[]
      )[0]?.color,
    ).toBe("#FF000080"));
  test("gradient stops", () => {
    const fills = [
      {
        kind: "linear",
        from: [0, 0],
        to: [1, 0],
        stops: [
          { at: 0, color: "#000000" },
          { at: 1, color: "#FFFFFF" },
        ],
      },
    ];
    const got = bound({ fills }, { "fills[0].stops[1].color": "v" }, "#5B7CFF").fills as {
      stops: { color: string }[];
    }[];
    expect(got[0]?.stops.map((s) => s.color)).toEqual(["#000000", "#5B7CFF"]);
  });
  test("a number never lands on a colour, nor a colour on a number", () => {
    expect(bound({ opacity: 1 }, { opacity: "v" }, "#FFFFFF").opacity).toBe(1);
    expect(fill(bound({ fills: solid("#000000") }, { "fills[0].color": "v" }, 3))).toBe("#000000");
  });
});

describe("text and effect styles", () => {
  test("a style's values win over the node's own, and changing the style restyles every user", () => {
    const make = (size: number) =>
      plus(
        docOf(
          ["text", "a", { content: "A", size: 12, textStyle: "h1" }],
          ["text", "b", { content: "B", textStyle: "h1", weight: 300 }],
          ["rect", "c", { effectStyle: "lift", shadows: [] }],
        ),
        ["style", "h1", "doc", { size, weight: 700, letterSpacing: -0.5 }],
        ["style", "lift", "doc", { shadows: [{ x: 0, y: 4, blur: 12, color: "#00000040" }] }],
      );
    expect([r(make(32), "a").size, r(make(32), "b").weight, r(make(32), "a").letterSpacing]).toEqual([
      32, 700, -0.5,
    ]);
    expect([r(make(40), "a").size, r(make(40), "b").size]).toEqual([40, 40]);
    expect((r(make(32), "c").shadows as unknown[]).length).toBe(1);
  });
  test("a style bound to a variable passes the binding on; a gone style is reported", () => {
    const doc = plus(
      docOf(
        ["text", "a", { content: "A", textStyle: "h1" }],
        ["text", "z", { content: "Z", textStyle: "gone" }],
      ),
      ["style", "h1", "doc", { size: 20, bind: { size: "big" } }],
      ["variable", "big", "doc", { value: 48 }],
    );
    expect(r(doc, "a").size).toBe(48);
    expect(orphansOf(doc).map((o) => o.id)).toEqual(["z"]);
  });
});
