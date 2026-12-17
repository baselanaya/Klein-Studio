import { applyBatch, type Op } from "../src/apply.ts";
import { emptyDoc, parse, serialize } from "../src/codec.ts";
import { MAX_DEPTH, MAX_NODES } from "../src/limits.ts";
import { openSession } from "../src/session.ts";
import type { Doc, Id, Node } from "../src/types.ts";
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

test("a batch that would pass the depth limit fails whole", () => {
  const doc = chain(MAX_DEPTH);
  const deepest = id(`f${MAX_DEPTH}`);
  expect(codes(doc, [{ op: "create", kind: "rect", at: { parent: deepest } }])).toEqual([[-1, "limit"]]);
  expect(codes(doc, [{ op: "copy", id: id("f10"), at: { parent: id("f20") } }])).toEqual([[-1, "limit"]]);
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
  expect(two.ok ? [] : two.problems.map((p) => p.code)).toEqual(["limit"]);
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
    [-1, "limit"],
  ]);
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
