import { applyBatch, type Op } from "../src/apply.ts";
import { emptyDoc, parse, serialize } from "../src/codec.ts";
import { evaluate } from "../src/evaluate.ts";
import { MAX_DEPTH, MAX_NODES } from "../src/limits.ts";
import { orderBetween } from "../src/order.ts";
import { openSession } from "../src/session.ts";
import type { Doc, Id, Node } from "../src/types.ts";
import { fakeEnv } from "./env.ts";
import { bot, me, tx } from "./intents.ts";

const id = (s: string) => s as Id;
/** A document whose deepest node is `depth` levels down (the document node is level 1, the page level 2). */
const chain = (depth: number): Doc => {
  const doc = emptyDoc("deep");
  const nodes = new Map(doc.nodes);
  let parent = id("p1");
  for (let i = 3; i <= depth; i++) {
    const n: Node = { id: id(`f${i}`), kind: "frame", name: "f", parent, order: "a0", props: {} };
    nodes.set(n.id, n);
    parent = n.id;
  }
  return { ...doc, nodes };
};
const mint = () => {
  let n = 0;
  return () => `t${++n}` as Id;
};
const codes = (doc: Doc, ops: Op[]) => {
  const r = applyBatch(doc, ops, mint());
  return r.ok ? [] : r.problems.map((p) => [p.opIndex, p.code]);
};
const reparse = (doc: Doc) => parse(JSON.parse(serialize(doc)));

test("parse refuses a document deeper than the limit", () => {
  expect(reparse(chain(MAX_DEPTH)).ok).toBe(true);
  const r = reparse(chain(MAX_DEPTH + 1));
  expect(r.ok ? [] : r.problems.map((p) => p.code)).toEqual(["limit"]);
});

test("parse refuses too many nodes before looking at any", () => {
  const nodes = Array.from({ length: MAX_NODES + 1 }, () => "not a node");
  const r = parse({ format: "klein", version: 1, root: "doc", nodes });
  expect(r.ok ? [] : r.problems.map((p) => p.code)).toEqual(["limit"]);
});

test("parse refuses a chain of 24,000 components, each holding an instance of the next, without a stack overflow", () => {
  const doc = emptyDoc("chain");
  const nodes = new Map(doc.nodes);
  for (let i = 0; i < 24_000; i++) {
    nodes.set(id(`c${i}`), {
      id: id(`c${i}`),
      kind: "frame",
      name: "c",
      parent: id("p1"),
      order: "a0",
      props: { component: true },
    });
    if (i > 0)
      nodes.set(id(`i${i}`), {
        id: id(`i${i}`),
        kind: "instance",
        name: "i",
        parent: id(`c${i - 1}`),
        order: "a0",
        props: { component: `c${i}` },
      });
  }
  const r = reparse({ ...doc, nodes });
  expect(r.ok ? [] : r.problems.map((p) => p.code)).toEqual(["limit"]);
});

test("a batch that would pass the depth limit fails whole", () => {
  const doc = chain(MAX_DEPTH);
  const deepest = id(`f${MAX_DEPTH}`);
  expect(codes(doc, [{ op: "create", kind: "rect", at: { parent: deepest } }])).toEqual([[0, "limit"]]);
  expect(codes(doc, [{ op: "copy", id: id("f10"), at: { parent: id("f20") } }])).toEqual([[0, "limit"]]);
  expect(codes(doc, [{ op: "move", id: id("f60"), at: { parent: id("f10") } }])).toEqual([]);
  const two = applyBatch(
    doc,
    [
      { op: "create", ref: "$a", kind: "frame", at: { parent: id("p1") } },
      { op: "create", kind: "frame", at: { parent: "$a" } },
      { op: "move", id: id("f3"), at: { parent: "$a" } },
    ],
    mint(),
  );
  expect(two.ok ? [] : two.problems.map((p) => [p.opIndex, p.code])).toEqual([[2, "limit"]]);
});

test("a batch that would pass the node limit fails whole", () => {
  const doc = emptyDoc("many");
  const nodes = new Map(doc.nodes);
  for (let i = nodes.size; i < MAX_NODES; i++) {
    const n: Node = { id: id(`r${i}`), kind: "rect", name: "r", parent: id("p1"), order: "a0", props: {} };
    nodes.set(n.id, n);
  }
  const full = { ...doc, nodes };
  expect(codes(full, [{ op: "create", kind: "rect", at: { parent: id("p1"), after: null } }])).toEqual([
    [0, "limit"],
  ]);
});

test("a batch of copies that doubles a subtree each time fails at the op that would pass the limit", () => {
  const doc = chain(3); // document, page, one frame: 3 nodes
  const ops: Op[] = Array.from({ length: 40 }, () => ({
    op: "copy",
    id: id("f3"),
    at: { parent: id("f3") },
  }));
  const started = performance.now();
  // f3's subtree is 2^k nodes after k copies into itself, so copy 16 (index 15) would make 2 + 2^16 nodes;
  // unchecked, forty of them would be 2^40
  // every op from there on is refused too, since nothing of a failed batch is kept
  expect(codes(doc, ops)).toEqual(Array.from({ length: 25 }, (_, i) => [15 + i, "limit"]));
  expect(performance.now() - started).toBeLessThan(5000);
  expect(doc.nodes.size).toBe(3);
  expect(codes(doc, ops.slice(0, 15))).toEqual([]);
});

test("set with a name renames, and undo is compare-and-restore", () => {
  const s = openSession(emptyDoc("d"));
  const name = () => s.doc.nodes.get(id("p1"))?.name;
  const r = s.apply(tx(me, [{ op: "set", id: id("p1"), name: "Screens" }]));
  expect(r).toMatchObject({
    ok: true,
    changes: [{ id: "p1", change: "renamed", before: "Page 1", after: "Screens" }],
  });
  expect(name()).toBe("Screens");
  expect(reparse(s.doc)).toMatchObject({ ok: true });
  expect(s.undo(me)).toMatchObject({ skipped: [] });
  expect(name()).toBe("Page 1");
  s.redo(me);
  s.apply(tx(bot, [{ op: "set", id: id("p1"), name: "Bot's" }]));
  expect(s.undo(me)).toMatchObject({ skipped: [{ id: "p1", reason: "it has been renamed since" }] });
  expect(name()).toBe("Bot's");
});

test("set needs a name or props; names are at most 200 characters", () => {
  const doc = emptyDoc("d");
  expect(codes(doc, [{ op: "set", id: id("p1") }])).toEqual([[0, "bad-value"]]);
  expect(codes(doc, [{ op: "set", id: id("p1"), name: "x".repeat(201) }])).toEqual([[0, "bad-value"]]);
  expect(
    codes(doc, [{ op: "create", kind: "frame", name: "x".repeat(201), at: { parent: id("p1") } }]),
  ).toEqual([[0, "bad-value"]]);
  const both = applyBatch(
    doc,
    [
      { op: "create", ref: "$f", kind: "frame", at: { parent: id("p1") } },
      { op: "set", id: "$f", name: "Card", props: { w: 10 } },
    ],
    mint(),
  );
  expect(both.ok && both.doc.nodes.get(id("t1"))).toMatchObject({ name: "Card", props: { w: 10 } });
});

describe("instances count toward the limits as the nodes they expand to", () => {
  /** `levels` components, each holding `fan` instances of the one before: fan^levels nodes once expanded. */
  const laughs = (levels: number, fan: number): Doc => {
    const doc = emptyDoc("laughs");
    const nodes = new Map(doc.nodes);
    let order: string | null = null;
    const add = (n: Omit<Node, "name" | "order">) => {
      order = orderBetween(order, null);
      nodes.set(n.id, { ...n, name: n.id, order });
    };
    add({ id: id("c0"), kind: "frame", parent: id("p1"), props: { component: true } });
    add({ id: id("c0r"), kind: "rect", parent: id("c0"), props: {} });
    for (let l = 1; l <= levels; l++) {
      add({ id: id(`c${l}`), kind: "frame", parent: id("p1"), props: { component: true } });
      for (let k = 0; k < fan; k++)
        add({
          id: id(`c${l}i${k}`),
          kind: "instance",
          parent: id(`c${l}`),
          props: { component: `c${l - 1}` },
        });
    }
    return { ...doc, nodes };
  };
  test("an exponential nesting is refused quickly, by parse, by apply, and by evaluate", () => {
    const doc = laughs(10, 10);
    const text = serialize(doc);
    const t0 = performance.now();
    const parsed = parse(JSON.parse(text));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.problems[0]).toMatchObject({ code: "limit" });
    expect(
      codes(laughs(9, 10), [
        { op: "create", kind: "instance", at: { parent: id("p1") }, props: { component: "c9" } },
      ]),
    ).toEqual([[-1, "limit"]]);
    expect(() => evaluate(doc, id("p1"), 0, fakeEnv)).toThrow(/at most 50000 nodes/);
    const took = performance.now() - t0;
    console.log(`refused 10^10 expanded nodes in ${took.toFixed(1)} ms`);
    expect(took).toBeLessThan(100); // 10^10 nodes if it were expanded
  });
  test("a chain of components deeper than the depth limit is refused", () => {
    const doc = laughs(MAX_DEPTH, 1);
    const parsed = reparse(doc);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.problems[0]?.message).toMatch(/levels deep/);
    expect(() => evaluate(doc, id("p1"), 0, fakeEnv)).toThrow(/levels deep/);
  });
  test("a document near the limit once expanded still opens and draws", () => {
    const doc = emptyDoc("near");
    const nodes = new Map(doc.nodes);
    let order: string | null = null;
    const add = (n: Omit<Node, "name" | "order">) => {
      order = orderBetween(order, null);
      nodes.set(n.id, { ...n, name: n.id, order });
    };
    add({ id: id("c"), kind: "frame", parent: id("p1"), props: { component: true, w: 10, h: 10 } });
    for (let k = 0; k < 99; k++)
      add({ id: id(`r${k}`), kind: "rect", parent: id("c"), props: { w: 1, h: 1 } });
    for (let k = 0; k < 480; k++)
      add({ id: id(`i${k}`), kind: "instance", parent: id("p1"), props: { component: "c", x: k * 12 } });
    const near: Doc = { ...doc, nodes };
    expect(reparse(near).ok).toBe(true); // 581 nodes, 48,100 once expanded
    expect(evaluate(near, id("p1"), 0, fakeEnv).layers.length).toBe(48_100);
  });
});

describe("the expanded-size count cannot be fooled", () => {
  const build = (list: [string, Node["kind"], string, Record<string, unknown>][]): Doc => {
    const doc = emptyDoc("x");
    const nodes = new Map(doc.nodes);
    let order: string | null = null;
    for (const [i, kind, parent, props] of list) {
      order = orderBetween(order, null);
      nodes.set(id(i), { id: id(i), kind, name: i, parent: id(parent), order, props });
    }
    return { ...doc, nodes };
  };
  const fan = (owner: string, of: string, n: number) =>
    Array.from({ length: n }, (_, k): [string, Node["kind"], string, Record<string, unknown>] => [
      `${owner}x${k}`,
      "instance",
      owner,
      { component: of },
    ]);
  test("a component cycle is refused, so a size counted inside it is never reused elsewhere", () => {
    // a ring a -> b -> a, with b also fanning out into big: counted while a was open, b would look small
    const doc = build([
      ["big", "frame", "p1", { component: true }],
      ["bigr", "rect", "big", {}],
      ["a", "frame", "p1", { component: true }],
      ["b", "frame", "p1", { component: true }],
      ["ab", "instance", "a", { component: "b" }],
      ["ba", "instance", "b", { component: "a" }],
      ...fan("b", "big", 300),
      ...fan("p1", "b", 300),
    ]);
    const parsed = reparse(doc);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.problems[0]?.message).toMatch(/cannot show itself/);
  });
  test("an override cannot swap a nested instance for a bigger component", () => {
    const doc = build([
      ["tiny", "frame", "p1", { component: true }],
      ["big", "frame", "p1", { component: true }],
      ...fan("big", "tiny", 400),
      ["row", "frame", "p1", { component: true }],
      ["slot", "instance", "row", { component: "tiny" }],
      ...fan("p1", "row", 200).map(
        ([i, k, p, props]): [string, Node["kind"], string, Record<string, unknown>] => [
          i,
          k,
          p,
          { ...props, "o:slot:component": "big" },
        ],
      ),
    ]);
    expect(reparse(doc).ok).toBe(false);
    const clean = build([
      ["tiny", "frame", "p1", { component: true }],
      ["big", "frame", "p1", { component: true }],
      ["row", "frame", "p1", { component: true }],
      ["slot", "instance", "row", { component: "tiny" }],
      ["r1", "instance", "p1", { component: "row" }],
    ]);
    expect(codes(clean, [{ op: "set", id: "r1/slot" as Id, props: { component: "big" } }])).toEqual([
      [0, "bad-value"],
    ]);
    // and a Doc built with one anyway draws the instance's own component
    const forced = build([
      ["tiny", "frame", "p1", { component: true, w: 5, h: 5 }],
      ["big", "frame", "p1", { component: true, w: 5, h: 5 }],
      ["bigr", "rect", "big", {}],
      ["row", "frame", "p1", { component: true }],
      ["slot", "instance", "row", { component: "tiny" }],
      ["r1", "instance", "p1", { component: "row", "o:slot:component": "big" }],
    ]);
    expect(evaluate(forced, id("p1"), 0, fakeEnv).layers.some((l) => l.addr === "r1/slot/bigr")).toBe(false);
  });
});
