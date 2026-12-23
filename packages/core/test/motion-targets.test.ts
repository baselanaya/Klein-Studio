import { readFileSync } from "node:fs";
import { applyBatch, type Op } from "../src/apply.ts";
import { parse } from "../src/codec.ts";
import { evaluate } from "../src/evaluate.ts";
import type { Doc, Id } from "../src/types.ts";
import { fakeEnv } from "./env.ts";

const id = (s: string) => s as Id;
let n = 0;
const mint = () => `m${++n}` as Id;
const hello = (): Doc => {
  const r = parse(JSON.parse(readFileSync("fixtures/hello.klein", "utf8")));
  if (!r.ok) throw new Error("fixture does not parse");
  return r.doc;
};
const apply = (ops: Op[], doc: Doc) => {
  const r = applyBatch(doc, ops, mint);
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  return r;
};
const codes = (ops: Op[], doc: Doc) => {
  const r = applyBatch(doc, ops, mint);
  return r.ok ? [] : r.problems.map((p) => [p.code, p.path]);
};
const block = (scene: Id, props: Record<string, unknown>): Op => ({
  op: "create",
  kind: "block",
  at: { parent: scene },
  props: { t0: 0, t1: 1, ease: "linear", ...props },
});

/** A component with a square in it, and a scene with an instance of it. */
function withInstance() {
  const r = apply(
    [
      {
        op: "create",
        ref: "$comp",
        kind: "frame",
        at: { parent: id("p1") },
        props: { component: true, w: 100, h: 100 },
      },
      {
        op: "create",
        ref: "$square",
        kind: "rect",
        at: { parent: "$comp" as Id },
        props: { x: 0, y: 0, w: 10, h: 10 },
      },
      { op: "create", ref: "$scene", kind: "scene", at: { parent: id("doc") } },
    ],
    hello(),
  );
  const [comp, square, scene] = ["$comp", "$square", "$scene"].map((k) => r.refs[k as `$${string}`] as Id);
  const made = apply(
    [
      {
        op: "create",
        ref: "$card",
        kind: "instance",
        at: { parent: scene as Id },
        props: { component: comp },
      },
      block(scene as Id, { target: `$card/${square}`, prop: "x", from: 0, to: 50 }),
    ],
    r.doc,
  );
  const card = made.refs.$card as Id;
  return { doc: made.doc, scene: scene as Id, square: square as Id, card, addr: `${card}/${square}` };
}
const xOf = (doc: Doc, scene: Id, addr: string, t: number) =>
  evaluate(doc, scene, t, fakeEnv).layers.find((l) => l.addr === addr)?.transform[4];

test("a block may move a layer inside an instance, by its NodeAddr, named through the instance's $ref", () => {
  const { doc, scene, addr } = withInstance();
  const at0 = xOf(doc, scene, addr, 0) as number;
  expect(xOf(doc, scene, addr, 0.5)).toBeCloseTo(at0 + 25);
  expect(xOf(doc, scene, addr, 1)).toBeCloseTo(at0 + 50);
});

test("an address that shows nothing, or an instance outside the scene, is refused", () => {
  const { doc, scene, card, square } = withInstance();
  expect(codes([block(scene, { target: `${card}/nothing`, prop: "x", from: 0, to: 5 })], doc)).toEqual([
    ["bad-value", "props.target"],
  ]);
  const other = apply([{ op: "create", ref: "$s2", kind: "scene", at: { parent: id("doc") } }], doc);
  const s2 = other.refs.$s2 as Id;
  expect(codes([block(s2, { target: `${card}/${square}`, prop: "x", from: 0, to: 5 })], other.doc)).toEqual([
    ["bad-value", "props.target"],
  ]);
});

test("a copied scene's block moves the layer in the copied instance; deleting either end deletes the block", () => {
  const { doc, scene, card, square } = withInstance();
  const copied = apply([{ op: "copy", id: scene, ref: "$s2", at: { parent: id("doc") } }], doc);
  const s2 = copied.refs.$s2 as Id;
  const blocks = [...copied.doc.nodes.values()].filter((b) => b.kind === "block" && b.parent === s2);
  const twin = [...copied.doc.nodes.values()].find((x) => x.kind === "instance" && x.parent === s2);
  expect(blocks.map((b) => b.props.target)).toEqual([`${twin?.id}/${square}`]);
  const blocksIn = (d: Doc) => [...d.nodes.values()].filter((b) => b.kind === "block").length;
  expect(blocksIn(apply([{ op: "delete", id: card }], doc).doc)).toBe(0);
  expect(blocksIn(apply([{ op: "delete", id: square }], doc).doc)).toBe(0);
});

/** A scene whose phone shows the page's frame n_home. */
function withPhone() {
  const r = apply(
    [
      { op: "create", ref: "$scene", kind: "scene", at: { parent: id("doc") } },
      { op: "create", ref: "$stage", kind: "stage", at: { parent: "$scene" as Id } },
      { op: "create", kind: "camera", at: { parent: "$stage" as Id }, props: { position: [0, 0, 50] } },
      {
        op: "create",
        ref: "$phone",
        kind: "device",
        at: { parent: "$stage" as Id },
        props: { model: "laptop", screen: "n_home" },
      },
    ],
    hello(),
  );
  return { doc: r.doc, scene: r.refs.$scene as Id, phone: r.refs.$phone as Id };
}

test("a block may animate a layer on a frame the scene's device shows; the page itself is left as it is", () => {
  const { doc, scene } = withPhone();
  const moved = apply([block(scene, { target: "n_card", prop: "opacity", from: 1, to: 0 })], doc).doc;
  const card = (t: number) =>
    evaluate(moved, scene, t, fakeEnv).stage?.devices[0]?.screen?.layers.find((l) => l.source === "n_card");
  expect(card(0)?.opacity).toBe(1);
  expect(card(0.5)?.opacity).toBeCloseTo(0.5);
  expect(moved.nodes.get(id("n_card"))?.props.opacity).toBeUndefined();
  expect(evaluate(moved, id("n_home"), 0.5, fakeEnv).layers.find((l) => l.source === "n_card")?.opacity).toBe(
    1,
  );
});

test("a layer on a page no device of the scene shows is refused", () => {
  const { doc, scene } = withPhone();
  const other = apply(
    [{ op: "create", ref: "$f", kind: "frame", at: { parent: id("p1") }, props: { w: 10, h: 10 } }],
    doc,
  );
  expect(
    codes([block(scene, { target: other.refs.$f as Id, prop: "opacity", from: 1, to: 0 })], other.doc),
  ).toEqual([["bad-value", "props.target"]]);
});

test("a device's scroll moves down its frame over time; a block on it must say where it starts", () => {
  const { doc, scene, phone } = withPhone();
  expect(codes([block(scene, { target: phone, prop: "scroll", to: 400 })], doc)).toEqual([
    ["bad-value", "props.from"],
  ]);
  const moved = apply([block(scene, { target: phone, prop: "scroll", from: 0, to: 400 })], doc).doc;
  const scroll = (t: number) => evaluate(moved, scene, t, fakeEnv).stage?.devices[0]?.scroll;
  expect([scroll(0), scroll(0.5), scroll(1)]).toEqual([0, 200, 400]);
  expect(evaluate(doc, scene, 0, fakeEnv).stage?.devices[0]).not.toHaveProperty("scroll");
});

test("a block into an instance in a batch that makes a component hold itself is a problem, not a throw", () => {
  const { doc, scene, card, square } = withInstance();
  const comp = doc.nodes.get(card)?.props.component as Id;
  const ops: Op[] = [
    { op: "create", kind: "instance", at: { parent: comp }, props: { component: comp } },
    block(scene, { target: `${card}/${square}`, prop: "y", from: 0, to: 5 }),
    { op: "set", id: id("nothing"), props: { x: 1 } }, // another problem: the end check for a cycle is skipped
  ];
  expect(codes(ops, doc)).toContainEqual(["unknown-node", "id"]);
});
