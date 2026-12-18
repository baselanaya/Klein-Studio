// Security review of M12 (limits through swaps and slots, __proto__ in records, malformed axes): each case was a
// way for a crafted file or batch to pass the limits or crash resolve.
import * as fc from "fast-check";
import { emptyDoc, parse, serialize } from "../src/codec.ts";
import { limitProblem, MAX_DEPTH, MAX_NODES } from "../src/limits.ts";
import { orderBetween } from "../src/order.ts";
import { resolveDoc } from "../src/resolve.ts";
import { validateProps } from "../src/schema.ts";
import type { Doc, Id, Kind, Node } from "../src/types.ts";

type Row = [string, Kind, string, Record<string, unknown>];
const build = (list: Row[]): Doc => {
  const doc = emptyDoc("x");
  const nodes = new Map(doc.nodes);
  let order: string | null = null;
  for (const [i, kind, parent, props] of list) {
    order = orderBetween(order, null);
    nodes.set(i as Id, { id: i as Id, kind, name: i, parent: parent as Id, order, props });
  }
  return { ...doc, nodes };
};
/** `n` frames, each inside the one before, under `parent`; the last is `${prefix}${n}`. */
const chain = (prefix: string, parent: string, n: number, last: Record<string, unknown> = {}): Row[] =>
  Array.from({ length: n }, (_, i) => [
    `${prefix}${i + 1}`,
    "frame",
    i ? `${prefix}${i}` : parent,
    i === n - 1 ? last : {},
  ]);
/** The deepest level in a resolved document (the document node is level 1). */
const depthOf = (doc: Doc) => {
  const memo = new Map<Id, number>();
  const level = (id: Id): number => {
    const known = memo.get(id);
    if (known) return known;
    const n = doc.nodes.get(id) as Node;
    const l = n.parent ? level(n.parent) + 1 : 1;
    memo.set(id, l);
    return l;
  };
  return Math.max(...[...doc.nodes.keys()].map(level));
};
const refused = (doc: Doc) => !parse(JSON.parse(serialize(doc))).ok;

describe("the expanded depth counts swaps and slots", () => {
  test("a swapped-in component sits at the depth of the instance it replaces", () => {
    // c: 30 levels down to an instance of tiny, swappable; deep: 40 levels. Swapped: about 2 + 1 + 30 + 40 levels.
    const doc = build([
      ["tiny", "frame", "p1", { component: true }],
      ["deep", "frame", "p1", { component: true }],
      ...chain("d", "deep", 40),
      ["c", "frame", "p1", { component: true, properties: { icon: { type: "swap", node: "slot" } } }],
      ...chain("k", "c", 30),
      ["slot", "instance", "k30", { component: "tiny" }],
      ["i", "instance", "p1", { component: "c", properties: { icon: "deep" } }],
    ]);
    expect(limitProblem(doc.nodes)).toMatch(/levels deep/);
    expect(refused(doc)).toBe(true);
  });
  test("slot content sits at the depth of its slot", () => {
    // the slot is 40 levels inside c; the instance's own children go 30 levels below it
    const doc = build([
      ["c", "frame", "p1", { component: true }],
      ...chain("k", "c", 40, { slot: true }),
      ["i", "instance", "p1", { component: "c" }],
      ...chain("s", "i", 30),
    ]);
    expect(limitProblem(doc.nodes)).toMatch(/levels deep/);
    expect(refused(doc)).toBe(true);
  });
  test("no accepted document resolves past the limits (property)", () => {
    const shape = fc.record({
      comps: fc.array(
        fc.record({
          depth: fc.integer({ min: 3, max: 35 }),
          slot: fc.boolean(),
          inner: fc.nat(4),
          swap: fc.nat(4),
        }),
        { minLength: 1, maxLength: 4 },
      ),
      uses: fc.array(
        fc.record({ comp: fc.nat(4), kids: fc.integer({ min: 0, max: 40 }), swap: fc.option(fc.nat(4)) }),
        {
          minLength: 1,
          maxLength: 4,
        },
      ),
    });
    let accepted = 0;
    fc.assert(
      fc.property(shape, ({ comps, uses }) => {
        const rows: Row[] = [];
        const name = (i: number) => `c${i % comps.length}`;
        comps.forEach((c, i) => {
          rows.push([
            `c${i}`,
            "frame",
            "p1",
            { component: true, properties: { s: { type: "swap", node: `n${i}` } } },
          ]);
          rows.push(...chain(`c${i}f`, `c${i}`, c.depth, c.slot ? { slot: true } : {}));
          // a nested instance of a later component (no cycles), swappable for any component
          if (c.inner % comps.length > i)
            rows.push([
              `n${i}`,
              "instance",
              `c${i}f${c.depth}`,
              { component: name(c.inner), properties: {} },
            ]);
        });
        uses.forEach((u, j) => {
          rows.push([
            `u${j}`,
            "instance",
            "p1",
            { component: name(u.comp), ...(u.swap === null ? {} : { properties: { s: name(u.swap) } }) },
          ]);
          if (u.kids) rows.push(...chain(`u${j}k`, `u${j}`, u.kids));
        });
        const doc = build(rows);
        if (limitProblem(doc.nodes)) return;
        accepted++;
        const out = resolveDoc(doc);
        expect(depthOf(out)).toBeLessThanOrEqual(MAX_DEPTH);
        expect(out.nodes.size).toBeLessThanOrEqual(MAX_NODES);
      }),
      { numRuns: 600 },
    );
    expect(accepted).toBeGreaterThan(40); // the property is about accepted documents: enough must be
  });
});

describe("__proto__ and malformed records", () => {
  const proto = (json: string) => JSON.parse(json) as unknown;
  test("every record-typed prop refuses a __proto__ key", () => {
    const cases: [Kind, string][] = [
      ["frame", '{"axes":{"__proto__":["a"]}}'],
      ["frame", '{"properties":{"__proto__":{"type":"text","node":"t"}}}'],
      ["frame", '{"variants":{"__proto__":{}}}'],
      ["frame", '{"variants":{"size=sm":{"__proto__":{"x":1}}}}'],
      ["instance", '{"variant":{"__proto__":"a"}}'],
      ["instance", '{"properties":{"__proto__":"a"}}'],
      ["variable", '{"values":{"__proto__":"#000000"}}'],
      ["text", '{"runs":[{"start":0,"end":1,"__proto__":{}}]}'],
      ["rect", '{"bind":{"__proto__":"v1"}}'],
    ];
    for (const [kind, json] of cases) {
      const r = validateProps(kind, proto(json));
      expect(r.ok, json).toBe(false);
      if (!r.ok)
        expect(
          r.issues.some((i) => i.path.includes("__proto__")),
          json,
        ).toBe(true);
    }
  });
  test("a file with one is refused when it is read", () => {
    const text = serialize(build([["c", "frame", "p1", { component: true }]])).replace(
      '"component":true',
      '"component":true,"axes":{"__proto__":["a"]}',
    );
    expect(parse(JSON.parse(text)).ok).toBe(false);
  });
  test("resolve survives malformed axes, variants and properties in a Doc built some other way", () => {
    const doc = build([
      [
        "c",
        "frame",
        "p1",
        {
          component: true,
          axes: proto('{"__proto__":["a"],"size":"sm","tone":[3]}'),
          variants: { "size=sm": 5, "tone=3": null },
          properties: { p: null, q: { type: "text" } },
        },
      ],
      [
        "i",
        "instance",
        "p1",
        { component: "c", variant: proto('{"__proto__":"x","size":"sm"}'), properties: { p: "x", q: "y" } },
      ],
    ]);
    expect(() => resolveDoc(doc)).not.toThrow();
  });
});

test("a swap written through a variant layer is counted when it is written", async () => {
  const { applyBatch } = await import("../src/apply.ts");
  const doc = build([
    ["tiny", "frame", "p1", { component: true }],
    ["deep", "frame", "p1", { component: true }],
    ...chain("d", "deep", 40),
    [
      "c",
      "frame",
      "p1",
      { component: true, axes: { tone: ["a", "b"] }, properties: { icon: { type: "swap", node: "slot" } } },
    ],
    ...chain("k", "c", 30),
    ["slot", "instance", "k30", { component: "tiny" }],
    ["i", "instance", "p1", { component: "c", variant: { tone: "b" } }],
  ]);
  let n = 0;
  const r = applyBatch(
    doc,
    [{ op: "set", id: "c@tone=b" as Id, props: { properties: { icon: "deep" } } }],
    () => `t${++n}` as Id,
  );
  expect(r.ok ? [] : r.problems.map((p) => p.code)).toEqual(["limit"]);
});

test("a component's axes multiply to at most MAX_VARIANTS combinations", async () => {
  const { MAX_VARIANTS } = await import("../src/schema.ts");
  const axesOf = (n: number, per: number) =>
    Object.fromEntries(
      Array.from({ length: n }, (_, i) => [`a${i}`, Array.from({ length: per }, (_, j) => `v${j}`)]),
    );
  expect(MAX_VARIANTS).toBe(256);
  expect(validateProps("frame", { component: true, axes: axesOf(4, 4) }).ok).toBe(true); // 256
  expect(validateProps("frame", { component: true, axes: axesOf(8, 32) }).ok).toBe(false);
  expect(validateProps("frame", { component: true, axes: axesOf(3, 7) }).ok).toBe(false); // 343
});
