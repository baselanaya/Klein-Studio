import { readFileSync } from "node:fs";
import { applyBatch, type Op } from "../src/apply.ts";
import { parse } from "../src/codec.ts";
import { detachOps } from "../src/components.ts";
import { evaluate } from "../src/evaluate.ts";
import { resolveDoc } from "../src/resolve.ts";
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
  test("an address may name nodes made earlier in the same call by their $refs, as a variant's does", () => {
    const r = ok([
      { op: "create", ref: "$btn", kind: "frame", at: { parent: "p1" }, props: { component: true } },
      { op: "create", ref: "$label", kind: "text", at: { parent: "$btn" }, props: { content: "Go" } },
      { op: "create", ref: "$a1", kind: "instance", at: { parent: "card" }, props: { component: "$btn" } },
      { op: "create", ref: "$e1", kind: "instance", at: { parent: "p1" }, props: { component: "card" } },
      { op: "set", id: "$e1/$a1/$label", props: { content: "Open pass" } },
    ]);
    const addr = `${r.refs.$e1}/${r.refs.$a1}/${r.refs.$label}` as Id;
    expect(resolveDoc(r.doc).nodes.get(addr)?.props.content).toBe("Open pass");
  });
  test("null takes away an override of a layer since deleted; a value there is still refused", () => {
    const r = ok([
      { op: "set", id: "i1/title", props: { content: "Bye" } },
      { op: "delete", id: "title" },
    ]);
    const cleared = ok([{ op: "set", id: "i1/title", props: { content: null } }], r.doc);
    expect(cleared.doc.nodes.get("i1" as Id)?.props).not.toHaveProperty("o:title:content");
    expect(problems([{ op: "set", id: "i1/title", props: { content: "x" } }], r.doc)).toEqual([
      [0, "unknown-node"],
    ]);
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
  test("one apply creates 36 variables and binds them by $ref and by name:", () => {
    const ops: unknown[] = [];
    for (let i = 0; i < 36; i++)
      ops.push({
        op: "create",
        ref: `$v${i}`,
        kind: "variable",
        name: `tone/${i}`,
        at: { parent: "doc" },
        props: { value: i },
      });
    for (let i = 0; i < 36; i++)
      ops.push({
        op: "create",
        ref: `$f${i}`,
        kind: "frame",
        at: { parent: "p1" },
        props: { bind: { radius: i % 2 ? `$v${i}` : `name:tone/${i}` } },
      });
    const r = ok(ops);
    for (let i = 0; i < 36; i++)
      expect(r.doc.nodes.get(r.refs[`$f${i}`] as Id)?.props.bind).toEqual({ radius: r.refs[`$v${i}`] });
  });
  test("name: finds a variable by its name; a missing or shared name is refused", () => {
    const doc = ok([
      {
        op: "create",
        ref: "$v",
        kind: "variable",
        name: "space",
        at: { parent: "doc" },
        props: { value: 4 },
      },
      { op: "create", kind: "variable", name: "twin", at: { parent: "doc" }, props: { value: 1 } },
      { op: "create", kind: "variable", name: "twin", at: { parent: "doc" }, props: { value: 2 } },
    ]);
    const bindTo = (id: string, v: unknown) => [{ op: "set", id, props: { bind: { radius: v } } }];
    expect(ok(bindTo("plain", "name:space"), doc.doc).doc.nodes.get("plain" as Id)?.props.bind).toEqual({
      radius: doc.refs.$v,
    });
    expect(problems(bindTo("plain", "name:card"), doc.doc)).toEqual([[0, "unknown-variable"]]);
    expect(problems(bindTo("plain", "name:twin"), doc.doc)).toEqual([[0, "unknown-variable"]]);
    expect(problems(bindTo("i1/title", "name:nope"), doc.doc)).toEqual([[0, "unknown-variable"]]);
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
    // a set through an instance after the cycle is made: a problem, not a throw (audit C5)
    expect(
      problems([
        { op: "create", kind: "instance", at: { parent: "card" }, props: { component: "card" } },
        { op: "set", id: "i1/title", props: { content: "Bye" } },
      ]),
    ).toEqual([[0, "cycle"]]);
  });
  test("sets through instances see what the ops before them in the batch made, moved and took away", () => {
    expect(
      problems([
        { op: "set", id: "i1/title", props: { content: "a" } },
        { op: "create", kind: "text", at: { parent: "card" }, props: { content: "b" } },
        { op: "set", id: "i1/t1", props: { content: "c" } }, // t1: the id the test mints first
        { op: "delete", id: "title" },
        { op: "set", id: "i1/title", props: { content: "d" } },
      ]),
    ).toEqual([[4, "unknown-node"]]);
    expect(
      problems([
        { op: "set", id: "i1/title", props: { content: "a" } },
        { op: "set", id: "card", props: { component: false } },
        { op: "set", id: "i1/title", props: { content: "b" } },
      ]).map(([i]) => i),
    ).toContain(2);
  });
  test("a copied component's property and variant act on the copy's own layers", () => {
    const made = ok([
      {
        op: "set",
        id: "card",
        props: { axes: { size: ["md", "sm"] }, properties: { label: { type: "text", node: "title" } } },
      },
      { op: "set", id: "card@size=sm/title", props: { size: 12 } },
      { op: "copy", id: "card", ref: "$copy", at: { parent: "p1" } },
    ]);
    const r = ok(
      [
        {
          op: "create",
          ref: "$i",
          kind: "instance",
          at: { parent: "p1" },
          props: { component: made.refs.$copy, variant: { size: "sm" }, properties: { label: "Save" } },
        },
      ],
      made.doc,
    );
    const shown = [...resolveDoc(r.doc).nodes.values()].filter((n) => n.parent === r.refs.$i);
    expect(shown.map((n) => [n.props.content, n.props.size])).toEqual([["Save", 12]]);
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

test("200 sets through an instance on 5,000 nodes resolve the document once, not 200 times (audit P1)", () => {
  const r = parse(JSON.parse(readFileSync("fixtures/grid-5000.klein", "utf8")));
  if (!r.ok) throw new Error("the fixture does not parse");
  const made = ok(
    [
      { op: "set", id: "n_lyk6wg", props: { component: true } },
      { op: "create", kind: "instance", ref: "$i", at: { parent: "p1" }, props: { component: "n_lyk6wg" } },
    ],
    r.doc,
  );
  const inst = made.refs.$i as Id;
  const sets = Array.from({ length: 200 }, (_, n) => ({
    op: "set",
    id: `${inst}/n_iwcqiu`,
    props: { content: `Item ${n}` },
  }));
  ok(sets, made.doc); // warm
  const start = performance.now();
  ok(sets, made.doc);
  // 452 ms before the fix, about 2 ms for 200 plain sets; the margin is for a loaded CI machine
  expect(performance.now() - start).toBeLessThan(150);
});
