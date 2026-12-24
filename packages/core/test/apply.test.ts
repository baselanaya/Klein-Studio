import { readFileSync } from "node:fs";
import { applyBatch, applyResolved, type Op, type ResolvedOp } from "../src/apply.ts";
import { parse, serialize } from "../src/codec.ts";
import { childrenOf } from "../src/index-derived.ts";
import type { Doc, Id, ProblemCode } from "../src/types.ts";
import { docOf } from "./env.ts";

const id = (s: string) => s as Id;
const mint = () => {
  let n = 0;
  return () => `t${++n}` as Id;
};
const base = (): Doc => {
  const r = parse(JSON.parse(readFileSync("fixtures/hello.klein", "utf8")));
  if (!r.ok) throw new Error("fixture does not parse");
  return r.doc;
};
const apply = (ops: Op[], doc = base()) => {
  const r = applyBatch(doc, ops, mint());
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  return r;
};
const problems = (ops: unknown[], doc = base()) => {
  const r = applyBatch(doc, ops as Op[], mint());
  return r.ok ? [] : r.problems.map((p) => [p.opIndex, p.code, p.path]);
};
const kids = (doc: Doc, parent: string) => childrenOf(doc, id(parent)).map((n) => n.id as string);

test("create with temp refs, later ops see earlier ones", () => {
  const r = apply([
    { op: "create", ref: "$card", kind: "frame", at: { parent: id("n_home") }, props: { layout: "column" } },
    { op: "create", kind: "text", at: { parent: "$card" }, props: { content: "Pro" } },
    { op: "set", id: "$card", props: { gap: 8 } },
  ]);
  const card = r.doc.nodes.get(r.refs.$card!)!;
  expect(card.props).toEqual({ layout: "column", gap: 8 });
  expect(card.parent).toBe("n_home");
  expect(card.name).toBe("frame"); // no name given: the kind
  expect(kids(r.doc, "n_home")).toEqual(["n_title", "n_card", card.id]); // default placement is last
  expect(r.changes.filter((c) => c.change === "created")).toHaveLength(2);
  expect(r.refs).toEqual({ $card: "t1" });
});

test("failure is atomic and lists every problem with its op index", () => {
  const d = base();
  const before = d.nodes;
  const r = applyBatch(
    d,
    [
      { op: "set", id: id("n_title"), props: { size: 20 } },
      { op: "set", id: "$missing", props: { x: 1 } },
      { op: "set", id: id("n_card"), props: { nope: 1, w: -1 } },
    ],
    mint(),
  );
  expect(r.ok).toBe(false);
  if (r.ok) return;
  expect(r.problems.map((p) => [p.opIndex, p.code, p.path])).toEqual([
    [1, "unknown-node", "id"],
    [2, "unknown-prop", "props.nope"],
    [2, "bad-value", "props.w"],
  ]);
  expect(d.nodes).toBe(before);
  expect(serialize(d)).toBe(serialize(base()));
});

test("duplicate ref, ref used before creation, cycle, bad parent kind", () => {
  const rect = (ref?: `$${string}`): Op => ({
    op: "create",
    ...(ref ? { ref } : {}),
    kind: "rect",
    at: { parent: id("n_home") },
  });
  const cases: [Op[], number, ProblemCode][] = [
    [[rect("$a"), rect("$a")], 1, "duplicate-ref"],
    [[{ op: "set", id: "$a", props: {} }, rect("$a")], 0, "unknown-node"],
    [
      [
        { op: "create", ref: "$f", kind: "frame", at: { parent: id("n_home") } },
        { op: "move", id: id("n_home"), at: { parent: "$f" } },
      ],
      1,
      "cycle",
    ],
    [[{ op: "move", id: id("n_home"), at: { parent: id("n_home") } }], 0, "cycle"],
    [[{ op: "create", kind: "rect", at: { parent: id("n_title") } }], 0, "bad-parent"],
    [[{ op: "move", id: id("n_home"), at: { parent: id("doc") } }], 0, "bad-parent"],
    [[{ op: "create", kind: "document", at: { parent: id("doc") } }], 0, "bad-parent"],
  ];
  for (const [ops, opIndex, code] of cases) {
    const d = base();
    const r = applyBatch(d, ops, mint());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems).toEqual([expect.objectContaining({ opIndex, code })]);
    expect(serialize(d)).toBe(serialize(base()));
  }
});

test("an op that depends on a failed create is skipped, not reported again", () => {
  expect(
    problems([
      { op: "create", ref: "$f", kind: "frame", at: { parent: "n_title" } },
      { op: "create", kind: "text", at: { parent: "$f" } },
      { op: "set", id: "$f", props: { gap: 1 } },
      { op: "move", id: "n_card", at: { parent: "$f" } },
      { op: "delete", id: "$f" },
    ]),
  ).toEqual([[0, "bad-parent", "at.parent"]]);
});

test("protected nodes, and a dollar sign in content is text", () => {
  expect(problems([{ op: "delete", id: "p1" }])).toEqual([[0, "protected", "id"]]);
  expect(problems([{ op: "delete", id: "doc" }])).toEqual([[0, "protected", "id"]]);
  expect(problems([{ op: "move", id: "doc", at: { parent: "p1" } }])).toEqual([[0, "protected", "id"]]);
  const two = apply([{ op: "create", kind: "page", at: { parent: id("doc") } }]);
  expect(applyBatch(two.doc, [{ op: "delete", id: id("p1") }], mint()).ok).toBe(true); // not the last page
  const r = apply([{ op: "set", id: id("n_title"), props: { content: "$12 per month" } }]);
  expect(r.doc.nodes.get(id("n_title"))!.props.content).toBe("$12 per month");
});

test("set null removes the key; resolved ops on missing nodes are no-ops", () => {
  const r = apply([{ op: "set", id: id("n_home"), props: { gap: null } }]);
  expect("gap" in r.doc.nodes.get(id("n_home"))!.props).toBe(false);
  expect(r.changes).toEqual([{ id: "n_home", change: "set", prop: "gap", before: 12, after: null }]);
  expect(
    apply([
      { op: "create", ref: "$r", kind: "rect", at: { parent: id("p1") }, props: { x: null, y: 2 } },
    ]).doc.nodes.get(id("t1"))!.props,
  ).toEqual({ y: 2 });
  const d = base();
  const gone: ResolvedOp[] = [
    { op: "set", id: id("gone"), prop: "x", value: 1 },
    { op: "move", id: id("gone"), parent: id("p1"), order: "a5" },
    { op: "move", id: id("n_card"), parent: id("gone"), order: "a5" },
    { op: "create", id: id("t9"), kind: "rect", name: "", parent: id("gone"), order: "a0", props: {} },
    { op: "move", id: id("n_home"), parent: id("n_home"), order: "a0" }, // a cycle is dropped
    { op: "delete", id: id("gone") },
  ];
  expect(applyResolved(d, gone)).toBe(d);
});

test("a set that changes nothing reports no change", () => {
  const r = apply([{ op: "set", id: id("n_home"), props: { gap: 12, x: null } }]);
  expect(r.changes).toEqual([]);
  expect(r.forward).toEqual([]);
});

test("bad values and malformed ops are problems, not exceptions", () => {
  expect(problems([{ op: "set", id: "n_card", props: { nope: null } }])).toEqual([
    [0, "unknown-prop", "props.nope"],
  ]);
  expect(problems([{ op: "set", id: "n_card", props: { opacity: 2 } }])).toEqual([
    [0, "bad-value", "props.opacity"],
  ]);
  expect(problems([{ op: "set", id: "n_card", props: { x: undefined } }])).toEqual([
    [0, "bad-value", "props.x"],
  ]);
  expect(problems([{ op: "create", ref: "card", kind: "rect", at: { parent: "p1" } }])).toEqual([
    [0, "bad-value", "ref"],
  ]);
  for (const op of [
    null,
    "delete",
    {},
    { op: "explode", id: "n_card" },
    { op: "set", id: "n_card" },
    { op: "set", id: 1, props: {} },
    { op: "create", kind: "blob", at: { parent: "p1" } },
    { op: "create", kind: "rect" },
    { op: "delete", id: "n_card", extra: 1 },
  ]) {
    const found = problems([op]);
    expect(found).toHaveLength(1);
    expect(found[0]!.slice(0, 2)).toEqual([0, "bad-value"]);
  }
});

test("prototype names never reach a prototype", () => {
  expect(problems([{ op: "set", id: "n_card", props: JSON.parse('{"__proto__":{"x":1}}') }])).toEqual([
    [0, "unknown-prop", "props.__proto__"],
  ]);
  expect(
    problems([{ op: "set", id: "n_card", props: { constructor: 1, toString: 2 } }]).map((p) => p[1]),
  ).toEqual(["unknown-prop", "unknown-prop"]);
  expect(
    problems([
      { op: "create", kind: "rect", at: { parent: "p1" }, props: JSON.parse('{"__proto__":{"x":1}}') },
    ]),
  ).toEqual([[0, "unknown-prop", "props.__proto__"]]);
  for (const name of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
    expect(problems([{ op: "set", id: name, props: {} }])).toEqual([[0, "unknown-node", "id"]]);
    expect(problems([{ op: "delete", id: `$${name}` }])).toHaveLength(1);
    expect(problems([{ op: "create", kind: "rect", at: { parent: name } }])).toEqual([
      [0, "unknown-node", "at.parent"],
    ]);
  }
  const r = apply([
    { op: "create", ref: "$constructor", kind: "rect", at: { parent: id("p1") } },
    { op: "set", id: "$constructor", props: { x: 1 } },
  ]);
  expect(Object.keys(r.refs)).toEqual(["$constructor"]);
  expect(({} as Record<string, unknown>).x).toBeUndefined();
});

test("placement: after and before", () => {
  const place = (at: object) =>
    kids(
      apply([{ op: "create", ref: "$x", kind: "rect", at: { parent: id("n_home"), ...at } }]).doc,
      "n_home",
    );
  expect(place({ before: "n_title" })).toEqual(["t1", "n_title", "n_card"]);
  expect(place({ after: "n_title" })).toEqual(["n_title", "t1", "n_card"]);
  expect(place({ after: "n_card" })).toEqual(["n_title", "n_card", "t1"]);
  expect(place({ after: null })).toEqual(["t1", "n_title", "n_card"]); // after nothing: first
  expect(place({ before: null })).toEqual(["n_title", "n_card", "t1"]); // before nothing: last
  expect(problems([{ op: "create", kind: "rect", at: { parent: "n_home", after: "p1" } }])).toEqual([
    [0, "bad-value", "at.after"],
  ]);
  expect(problems([{ op: "create", kind: "rect", at: { parent: "n_home", before: "nope" } }])).toEqual([
    [0, "unknown-node", "at.before"],
  ]);
});

test("placement between siblings whose order keys are equal", () => {
  const j = JSON.parse(readFileSync("fixtures/hello.klein", "utf8"));
  j.nodes[3].order = "a1"; // n_title ties with n_card and sorts after it by id
  const r = parse(j);
  if (!r.ok) throw new Error("parse failed");
  const after = apply(
    [{ op: "create", kind: "rect", at: { parent: id("n_home"), after: id("n_card") } }],
    r.doc,
  );
  expect(kids(after.doc, "n_home")).toEqual(["n_card", "n_title", "t1"]); // cannot split a tie: goes after both
  const before = apply(
    [{ op: "create", kind: "rect", at: { parent: id("n_home"), before: id("n_title") } }],
    r.doc,
  );
  expect(kids(before.doc, "n_home")).toEqual(["t1", "n_card", "n_title"]);
});

test("move reorders and reparents", () => {
  const r = apply([
    { op: "create", ref: "$f", kind: "frame", at: { parent: id("p1") } },
    { op: "move", id: id("n_card"), at: { parent: "$f" } },
    { op: "move", id: id("n_title"), at: { parent: "$f", before: id("n_card") } },
  ]);
  expect(kids(r.doc, "t1")).toEqual(["n_title", "n_card"]);
  expect(kids(r.doc, "n_home")).toEqual([]);
  expect(r.changes.map((c) => [c.id, c.change])).toEqual([
    ["t1", "created"],
    ["n_card", "moved"],
    ["n_title", "moved"],
  ]);
  expect(serialize(applyResolved(r.doc, r.inverse))).toBe(serialize(base()));
});

test("inverse restores the document byte for byte, including a deleted subtree", () => {
  const d = base();
  const r = apply([{ op: "delete", id: id("n_home") }], d);
  expect(r.doc.nodes.has(id("n_title"))).toBe(false);
  expect(r.changes.map((c) => [c.id, c.change])).toEqual([
    ["n_home", "deleted"],
    ["n_title", "deleted"],
    ["n_card", "deleted"],
  ]);
  expect(
    problems([
      { op: "delete", id: "n_home" },
      { op: "set", id: "n_title", props: { size: 1 } },
    ]),
  ).toEqual([[1, "unknown-node", "id"]]);
  expect(serialize(applyResolved(r.doc, r.inverse))).toBe(serialize(d));
});

test("inverse of a mixed batch restores the document", () => {
  const d = base();
  const r = apply(
    [
      { op: "set", id: id("n_home"), props: { gap: 4, x: 10 } },
      { op: "set", id: id("n_home"), props: { gap: 6 } },
      {
        op: "create",
        ref: "$f",
        kind: "frame",
        at: { parent: id("n_home"), after: null },
        props: { fills: [{ kind: "solid", color: "#112233" }] },
      },
      { op: "move", id: id("n_card"), at: { parent: "$f" } },
      { op: "set", id: id("n_title"), props: { content: "Bye" } },
      { op: "delete", id: id("n_title") },
    ],
    d,
  );
  expect(serialize(applyResolved(r.doc, r.inverse))).toBe(serialize(d));
  expect(serialize(applyResolved(d, r.forward))).toBe(serialize(r.doc));
});

test("resolved ops are idempotent", () => {
  const r = apply([
    { op: "set", id: id("n_card"), props: { x: 5 } },
    { op: "create", kind: "rect", at: { parent: id("p1") } },
    { op: "move", id: id("n_card"), at: { parent: id("p1") } },
    { op: "delete", id: id("n_title") },
  ]);
  expect(applyResolved(r.doc, r.forward)).toBe(r.doc);
});

test("copy duplicates a subtree with new ids and undoes cleanly", () => {
  const doc = base();
  const r = apply(
    [
      { op: "copy", id: id("n_home"), ref: "$twin", at: { parent: id("p1") } },
      { op: "set", id: "$twin", props: { x: 500 } },
    ],
    doc,
  );
  const twin = r.doc.nodes.get(r.refs.$twin!)!;
  expect(kids(r.doc, "p1")).toEqual(["n_home", twin.id]);
  expect(twin).toMatchObject({
    kind: "frame",
    name: "Home",
    props: { gap: 12, h: 844, layout: "column", w: 390, x: 500 },
  });
  const copies = childrenOf(r.doc, twin.id);
  expect(copies.map((n) => [n.kind, n.name, n.props])).toEqual(
    childrenOf(doc, id("n_home")).map((n) => [n.kind, n.name, n.props]),
  );
  expect(copies.every((n) => !doc.nodes.has(n.id))).toBe(true);
  expect(r.changes.filter((c) => c.change === "created")).toHaveLength(3);
  expect(serialize(applyResolved(r.doc, r.inverse))).toBe(serialize(doc));
});

test("copy names each node it made by the node it copies", () => {
  const r = apply([
    { op: "copy", id: id("n_home"), ref: "$twin", at: { parent: id("p1") } },
    { op: "copy", id: "$twin", ref: "$again", at: { parent: id("p1") } },
  ]);
  const twin = r.refs.$twin as Id;
  const byName = (parent: Id, name: string) => childrenOf(r.doc, parent).find((n) => n.name === name)?.id;
  expect(r.copied).toEqual({
    [twin]: "n_home",
    [byName(twin, "Title") as Id]: "n_title",
    [byName(twin, "Card") as Id]: "n_card",
    // a copy of a copy names the copy it was made from
    [r.refs.$again as Id]: twin,
    [byName(r.refs.$again as Id, "Title") as Id]: byName(twin, "Title"),
    [byName(r.refs.$again as Id, "Card") as Id]: byName(twin, "Card"),
  });
  expect(apply([{ op: "set", id: id("n_card"), props: { x: 1 } }]).copied).toEqual({});
});

test("copy into the source's own subtree copies a snapshot", () => {
  const r = apply([{ op: "copy", id: id("n_home"), at: { parent: id("n_home") } }]);
  expect(r.doc.nodes.size).toBe(base().nodes.size + 3);
  expect(kids(r.doc, "n_home")).toHaveLength(3);
});

test("copy problems", () => {
  expect(problems([{ op: "copy", id: "doc", at: { parent: "p1" } }])).toEqual([
    [0, "bad-parent", "at.parent"],
  ]);
  expect(problems([{ op: "copy", id: "p1", at: { parent: "n_home" } }])).toEqual([
    [0, "bad-parent", "at.parent"],
  ]);
  expect(problems([{ op: "copy", id: "nope", at: { parent: "p1" } }])).toEqual([[0, "unknown-node", "id"]]);
  expect(
    problems([
      { op: "copy", id: "n_card", ref: "$a", at: { parent: "p1" } },
      { op: "copy", id: "n_card", ref: "$a", at: { parent: "p1" } },
    ]),
  ).toEqual([[1, "duplicate-ref", "ref"]]);
});

describe("scenes and blocks", () => {
  const scene: Op[] = [
    {
      op: "create",
      ref: "$s",
      kind: "scene",
      name: "Launch",
      at: { parent: id("doc") },
      props: { duration: 2 },
    },
    { op: "create", ref: "$title", kind: "text", at: { parent: "$s" }, props: { content: "Hi" } },
  ];
  const block = (props: Record<string, unknown>): Op => ({
    op: "create",
    ref: "$b",
    kind: "block",
    at: { parent: "$s" },
    props: { target: "$title", prop: "opacity", from: 0, to: 1, t0: 0, t1: 0.5, ...props },
  });

  test("a block is created under its scene, and $ref in target becomes the id", () => {
    const r = apply([...scene, block({ ease: { spring: { bounce: 0.2 } } })]);
    const b = r.doc.nodes.get(r.refs.$b!)!;
    expect(b.parent).toBe(r.refs.$s);
    expect(b.props.target).toBe(r.refs.$title);
  });
  test("what a block may not be", () => {
    const bad = (props: Record<string, unknown>) => problems([...scene, block(props)]);
    expect(bad({ t1: 0 })).toEqual([[2, "bad-value", "props.t1"]]); // zero length
    expect(bad({ t0: 1, t1: 0.5 })).toEqual([[2, "bad-value", "props.t1"]]);
    expect(bad({ prop: "colour" })).toEqual([[2, "bad-value", "props.prop"]]);
    expect(bad({ to: "full" })).toEqual([[2, "bad-value", "props.to"]]);
    expect(bad({ from: 7 })).toEqual([[2, "bad-value", "props.from"]]);
    expect(bad({ target: "n_title" })).toEqual([[2, "bad-value", "props.target"]]); // a layer on a page
    expect(bad({ target: "$nobody" })).toEqual([[2, "unknown-node", "props.target"]]);
    expect(bad({ to: null })).toEqual([[2, "bad-value", "props"]]); // nothing to go to
    expect(bad({ ease: "bouncy" })[0]?.slice(0, 2)).toEqual([2, "bad-value"]);
    expect(bad({ ease: { spring: { bounce: 0.9 } } })[0]?.slice(0, 2)).toEqual([2, "bad-value"]);
    expect(bad({ prop: "fills", from: null, to: [{ kind: "solid", color: "red" }] })).toEqual([
      [2, "bad-value", "props.to[0].color"],
    ]);
  });
  test("a set that breaks a block is refused; one that keeps it whole is applied", () => {
    const made = apply([...scene, block({})]);
    const b = made.refs.$b!;
    expect(problems([{ op: "set", id: b, props: { t0: 0.5 } }], made.doc)).toEqual([
      [0, "bad-value", "props.t1"],
    ]);
    const r = apply([{ op: "set", id: b, props: { t0: 0.25, to: 0.5 } }], made.doc);
    expect(r.doc.nodes.get(b)?.props).toMatchObject({ t0: 0.25, to: 0.5 });
  });
  test("a block lives only in a scene, and a scene only in the document", () => {
    expect(problems([...scene, { ...block({}), at: { parent: id("p1") } } as Op])[0]).toEqual([
      2,
      "bad-parent",
      "at.parent",
    ]);
    expect(problems([{ op: "create", kind: "scene", at: { parent: id("p1") } }])).toEqual([
      [0, "bad-parent", "at.parent"],
    ]);
  });
  test("deleting a layer deletes the blocks that target it, and undoing brings both back", () => {
    const made = apply([
      ...scene,
      { op: "create", ref: "$box", kind: "frame", at: { parent: "$s" } },
      { op: "create", ref: "$in", kind: "rect", at: { parent: "$box" } },
      {
        op: "create",
        ref: "$b1",
        kind: "block",
        at: { parent: "$s" },
        props: { target: "$in", prop: "x", to: 9 },
      },
      block({}),
    ]);
    const r = apply([{ op: "delete", id: made.refs.$box! }], made.doc);
    expect(r.doc.nodes.has(made.refs.$b1!)).toBe(false);
    expect(r.doc.nodes.has(made.refs.$b!)).toBe(true); // the title's block stays
    expect(serialize(applyResolved(r.doc, r.inverse))).toBe(serialize(made.doc));
  });
  test("a copied scene's blocks point at the copies", () => {
    const made = apply([...scene, block({})]);
    const r = apply([{ op: "copy", id: made.refs.$s!, ref: "$twin", at: { parent: id("doc") } }], made.doc);
    const copies = childrenOf(r.doc, r.refs.$twin!);
    const text = copies.find((n) => n.kind === "text")!;
    expect(copies.find((n) => n.kind === "block")?.props.target).toBe(text.id);
    expect(text.id).not.toBe(made.refs.$title);
  });
  test("a block moved to another scene, away from its target, is refused", () => {
    const made = apply([
      ...scene,
      block({}),
      { op: "create", ref: "$other", kind: "scene", at: { parent: id("doc") } },
    ]);
    expect(
      problems([{ op: "move", id: made.refs.$b!, at: { parent: made.refs.$other! } }], made.doc),
    ).toEqual([[0, "bad-value", "props.target"]]);
  });
});

test("huge or non-finite numbers and control characters are refused on write (eval Part 2)", () => {
  const doc = docOf(["frame", "f"], ["text", "t", { content: "ok" }]);
  const codes = (ops: unknown[]) => {
    const r = applyBatch(doc, ops as Op[], () => "z1" as Id);
    return r.ok ? [] : r.problems.map((p) => [p.code, p.path]);
  };
  expect(codes([{ op: "set", id: "f", props: { x: 1e308 } }])).toEqual([["bad-value", "props.x"]]);
  expect(codes([{ op: "set", id: "f", props: { x: Number.POSITIVE_INFINITY } }])).toHaveLength(1);
  expect(codes([{ op: "set", id: "f", props: { padding: [0, 0, 0, -2e9] } }])).toEqual([
    ["bad-value", "props.padding[3]"],
  ]);
  expect(codes([{ op: "set", id: "t", props: { content: "a\u0000b" } }])).toEqual([
    ["bad-value", "props.content"],
  ]);
  expect(codes([{ op: "set", id: "t", name: "x\u001b[31m" }])).toEqual([["bad-value", "name"]]);
  expect(codes([{ op: "set", id: "t", props: { content: "line\n\ttab\r\n" }, name: "Fine" }])).toEqual([]);
  expect(codes([{ op: "set", id: "f", props: { x: -1e7 } }])).toEqual([]);
});

describe("lowered ops (M13)", () => {
  // a stand-in for the host's lower(): "pair" makes a frame holding a text, named by the op's ref
  const lower = (op: Record<string, unknown>, at: { ref: (n: string) => Id | undefined }) => {
    if (op.op !== "pair") return { problems: [{ path: "op", message: `no op ${String(op.op)}` }] };
    if (op.text === "") return { problems: [{ path: "text", message: "empty" }] };
    return {
      ops: [
        { op: "create", ref: (op.ref as `$${string}`) ?? "$_p", kind: "frame", at: op.at, props: {} },
        {
          op: "create",
          ref: "$_t",
          kind: "text",
          at: { parent: (op.ref as string) ?? "$_p" },
          props: { content: op.text },
        },
        ...(at.ref("$card") ? [{ op: "set", id: "$card", props: { gap: 4 } }] : []),
      ] as Op[],
    };
  };
  const run = (ops: unknown[]) => applyBatch(base(), ops as Op[], mint(), lower);

  test("runs in place, sees earlier refs, and its own $_ refs are not returned", () => {
    const r = run([
      { op: "create", ref: "$card", kind: "frame", at: { parent: "n_home" } },
      { op: "pair", ref: "$pair", text: "Hi", at: { parent: "$card" } },
      { op: "set", id: "$pair", props: { gap: 2 } },
    ]);
    if (!r.ok) throw new Error(JSON.stringify(r.problems));
    expect(Object.keys(r.refs).sort()).toEqual(["$card", "$pair"]);
    expect(r.doc.nodes.get(r.refs.$card!)?.props).toEqual({ gap: 4 });
    expect(r.doc.nodes.get(r.refs.$pair!)?.props).toEqual({ gap: 2 });
    expect(kids(r.doc, r.refs.$pair!)).toHaveLength(1);
  });

  test("a lowered op's problems carry its own op_index, and nothing applies", () => {
    const r = run([
      { op: "create", kind: "frame", at: { parent: "n_home" } },
      { op: "pair", text: "", at: { parent: "n_home" } },
      { op: "pair", text: "x", at: { parent: "nowhere" } },
    ]);
    expect(r.ok).toBe(false);
    if (!r.ok)
      expect(r.problems.map((p) => [p.opIndex, p.code, p.path])).toEqual([
        [1, "bad-value", "text"],
        [2, "unknown-node", "at.parent"],
      ]);
  });

  test("without lower, an unknown op is refused; a user ref may not start with $_", () => {
    expect(problems([{ op: "pair", at: { parent: "n_home" } }])[0]?.[1]).toBe("bad-value");
    expect(problems([{ op: "create", ref: "$_x", kind: "frame", at: { parent: "n_home" } }])).toEqual([
      [0, "bad-value", "ref"],
    ]);
  });
});
