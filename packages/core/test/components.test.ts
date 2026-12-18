import { applyBatch, type Op } from "../src/apply.ts";
import { detachOps } from "../src/components.ts";
import { evaluate } from "../src/evaluate.ts";
import type { Doc, Id } from "../src/types.ts";
import { docOf, fakeEnv } from "./env.ts";

const solid = (color: string) => [{ kind: "solid", color }];
const mint = () => {
  let n = 0;
  return () => `t${++n}` as Id;
};
const base = () =>
  docOf(
    [
      "frame",
      "card",
      { component: true, w: 200, h: 40, layout: "row" },
      [["text", "title", { content: "Hello" }]],
    ],
    ["frame", "plain", { w: 10, h: 10 }],
    ["instance", "i1", { component: "card", y: 100 }],
  );
const apply = (ops: unknown[], doc: Doc = base()) => applyBatch(doc, ops as Op[], mint());
const ok = (ops: unknown[], doc: Doc = base()) => {
  const r = apply(ops, doc);
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  return r;
};
const problems = (ops: unknown[], doc: Doc = base()) => {
  const r = apply(ops, doc);
  return r.ok ? [] : r.problems.map((p) => [p.opIndex, p.code]);
};

describe("overrides by NodeAddr", () => {
  test("a set on instance/source writes the override on the instance; null takes it away", () => {
    const r = ok([{ op: "set", id: "i1/title", props: { content: "Bye", size: 20 } }]);
    expect(r.doc.nodes.get("i1" as Id)?.props).toMatchObject({
      "o:title:content": "Bye",
      "o:title:size": 20,
    });
    expect(r.changes.map((c) => c.id)).toEqual(["i1", "i1"]);
    const reset = ok([{ op: "set", id: "i1/title", props: { content: null } }], r.doc);
    expect(reset.doc.nodes.get("i1" as Id)?.props).not.toHaveProperty("o:title:content");
  });
  test("it is checked against the kind of the node it reaches", () => {
    expect(problems([{ op: "set", id: "i1/title", props: { size: -1 } }])).toEqual([[0, "bad-value"]]);
    expect(problems([{ op: "set", id: "i1/title", props: { layout: "row" } }])).toEqual([
      [0, "unknown-prop"],
    ]);
    expect(problems([{ op: "set", id: "i1/nope", props: { x: 1 } }])).toEqual([[0, "unknown-node"]]);
    expect(problems([{ op: "set", id: "plain/x", props: { x: 1 } }])).toEqual([[0, "bad-value"]]);
    expect(problems([{ op: "set", id: "i1/title", name: "T" }])).toEqual([[0, "bad-value"]]);
  });
});

describe("components", () => {
  test("an instance names a component, which may be made in the same batch", () => {
    const r = ok([
      { op: "create", ref: "$c", kind: "frame", at: { parent: "p1" }, props: { component: true } },
      { op: "create", ref: "$i", kind: "instance", at: { parent: "p1" }, props: { component: "$c" } },
    ]);
    expect(r.doc.nodes.get(r.refs.$i as Id)?.props.component).toBe(r.refs.$c);
    expect(
      problems([{ op: "create", kind: "instance", at: { parent: "p1" }, props: { component: "plain" } }]),
    ).toEqual([[0, "bad-value"]]);
    expect(problems([{ op: "create", kind: "instance", at: { parent: "p1" } }])).toEqual([[0, "bad-value"]]);
  });
  test("a binding may name a variable made in the same batch", () => {
    const r = ok([
      { op: "create", ref: "$v", kind: "variable", at: { parent: "doc" }, props: { value: "#5B7CFF" } },
      { op: "set", id: "plain", props: { fills: solid("#000000"), bind: { "fills[0].color": "$v" } } },
    ]);
    expect(r.doc.nodes.get("plain" as Id)?.props.bind).toEqual({ "fills[0].color": r.refs.$v });
  });
  test("a binding to a variable that does not exist is refused, not left as an orphan", () => {
    const doc = ok([
      { op: "create", ref: "$v", kind: "variable", at: { parent: "doc" }, props: { value: 4 } },
    ]).doc;
    const bindTo = (id: string, v: unknown) => [{ op: "set", id, props: { bind: { radius: v } } }];
    expect(problems(bindTo("plain", "nope"), doc)).toEqual([[0, "unknown-variable"]]);
    expect(problems(bindTo("plain", "card"), doc)).toEqual([[0, "unknown-variable"]]);
    expect(problems(bindTo("i1/title", "nope"), doc)).toEqual([[0, "unknown-variable"]]);
    expect(problems(bindTo("plain", null), doc)).toEqual([]);
  });
  test("overriding a binding on a node inside an instance merges with the overrides before it", () => {
    const r = ok([
      { op: "create", ref: "$a", kind: "variable", at: { parent: "doc" }, props: { value: "#5B7CFF" } },
      { op: "create", ref: "$b", kind: "variable", at: { parent: "doc" }, props: { value: 4 } },
      { op: "set", id: "i1/title", props: { bind: { "fills[0].color": "$a" } } },
      { op: "set", id: "i1/title", props: { bind: { size: "$b" } } },
    ]);
    expect(r.doc.nodes.get("i1" as Id)?.props["o:title:bind"]).toEqual({
      "fills[0].color": r.refs.$a,
      size: r.refs.$b,
    });
    const later = ok([{ op: "set", id: "i1/title", props: { bind: { size: null } } }], r.doc);
    expect(later.doc.nodes.get("i1" as Id)?.props["o:title:bind"]).toEqual({
      "fills[0].color": r.refs.$a,
      size: null,
    });
  });
  test("a component may not hold an instance of itself, directly or through another", () => {
    expect(
      problems([{ op: "create", kind: "instance", at: { parent: "card" }, props: { component: "card" } }]),
    ).toEqual([[0, "cycle"]]);
    expect(
      problems([
        { op: "set", id: "plain", props: { component: true } },
        { op: "create", kind: "instance", at: { parent: "plain" }, props: { component: "card" } },
        { op: "create", kind: "instance", at: { parent: "card" }, props: { component: "plain" } },
      ]),
    ).toEqual([[2, "cycle"]]);
    expect(problems([{ op: "move", id: "i1", at: { parent: "card" } }])).toEqual([[0, "cycle"]]);
  });
  test("detach leaves a frame tree in the instance's place that draws the same", () => {
    const doc = ok([{ op: "set", id: "i1/title", props: { content: "Bye" } }]).doc;
    const before = evaluate(doc, "p1" as Id, 0, fakeEnv).layers.filter((l) => l.addr.startsWith("i1"));
    const after = ok(detachOps(doc, "i1" as Id), doc).doc;
    expect([...after.nodes.values()].some((n) => n.kind === "instance")).toBe(false);
    const drawn = evaluate(after, "p1" as Id, 0, fakeEnv).layers.slice(-before.length);
    expect(drawn.map((l) => [l.rect, l.text?.content])).toEqual(before.map((l) => [l.rect, l.text?.content]));
    expect(drawn.every((l) => !l.addr.includes("/"))).toBe(true);
  });
});
