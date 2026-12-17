import * as fc from "fast-check";
import { evaluate } from "../src/evaluate.ts";
import { layout } from "../src/layout.ts";
import { propsOf } from "../src/schema.ts";
import type { Id } from "../src/types.ts";
import { docOf, fakeEnv, sceneOf, type T } from "./env.ts";

type Shape = { kind: T[0]; props: Record<string, unknown>; children: Shape[] };
const dim = fc.oneof(fc.nat(300), fc.constantFrom("hug", "fill"));
const at = { x: fc.nat(200), y: fc.nat(200), visible: fc.boolean() };
const leaf: fc.Arbitrary<Shape> = fc.oneof(
  fc.record({
    kind: fc.constant("rect" as const),
    props: fc.record({ ...at, w: dim, h: dim }),
    children: fc.constant<Shape[]>([]),
  }),
  fc.record({
    kind: fc.constant("text" as const),
    props: fc.record({
      ...at,
      w: dim,
      h: dim,
      content: fc.constantFrom("", "Hi", "one two three four five"),
      size: fc.integer({ min: 8, max: 40 }),
    }),
    children: fc.constant<Shape[]>([]),
  }),
);
const tree: fc.Arbitrary<Shape> = fc.letrec<{ node: Shape }>((tie) => ({
  node: fc.oneof(
    { depthSize: "small", maxDepth: 4 },
    leaf,
    fc.record({
      kind: fc.constant("frame" as const),
      props: fc.record({
        ...at,
        w: dim,
        h: dim,
        layout: fc.constantFrom("none", "row", "column"),
        gap: fc.nat(20),
        padding: fc.tuple(fc.nat(20), fc.nat(20), fc.nat(20), fc.nat(20)),
        mainAlign: fc.constantFrom("start", "center", "end", "space-between"),
        crossAlign: fc.constantFrom("start", "center", "end"),
        rotation: fc.constantFrom(0, 30),
      }),
      children: fc.array(tie("node"), { maxLength: 4 }),
    }),
    fc.record({
      kind: fc.constant("group" as const),
      props: fc.record(at),
      children: fc.array(tie("node"), { maxLength: 3 }),
    }),
  ),
})).node;

const toDoc = (shapes: Shape[]) => {
  let n = 0;
  const named = (s: Shape): T => [s.kind, `n${n++}`, s.props, s.children.map(named)];
  return docOf(...shapes.map(named));
};
const page = "p1" as Id;

test("evaluate is deterministic and, with no blocks, does not depend on time", () => {
  fc.assert(
    fc.property(fc.array(tree, { maxLength: 3 }), (shapes) => {
      const doc = toDoc(shapes);
      const a = evaluate(doc, page, 0, fakeEnv);
      expect(evaluate(doc, page, 0, fakeEnv)).toEqual(a);
      expect({ ...evaluate(doc, page, 7.5, fakeEnv), t: 0 }).toEqual(a);
    }),
  );
});

test("whatever hugs contains its children on the axes it hugs", () => {
  fc.assert(
    fc.property(fc.array(tree, { maxLength: 3 }), (shapes) => {
      const doc = toDoc(shapes);
      const boxes = layout(doc, page, fakeEnv);
      for (const [id, box] of boxes) {
        const node = doc.nodes.get(id)!;
        const parent = doc.nodes.get(node.parent!)!;
        const outer = boxes.get(parent.id);
        if (!outer || parent.kind === "page") continue;
        const p = propsOf(parent);
        const hugs = (v: unknown) => parent.kind === "group" || v === "hug";
        if (hugs(p.w)) expect([box.x >= 0, box.x + box.w <= outer.w + 0.01], `${id} x`).toEqual([true, true]);
        if (hugs(p.h)) expect([box.y >= 0, box.y + box.h <= outer.h + 0.01], `${id} y`).toEqual([true, true]);
      }
    }),
  );
});

test("a scene: the same t gives the same frame whatever was asked in between; with no blocks t does not matter", () => {
  const time = fc.double({ min: 0, max: 3, noNaN: true });
  const motion = fc.array(
    fc.record({
      prop: fc.constantFrom("x", "y", "opacity", "rotation"),
      to: fc.double({ min: 0, max: 1, noNaN: true }),
      t0: fc.nat(8),
      len: fc.integer({ min: 1, max: 8 }),
      bounce: fc.double({ min: 0, max: 0.8, noNaN: true }),
    }),
    { maxLength: 6 },
  );
  fc.assert(
    fc.property(fc.array(tree, { maxLength: 3 }), motion, time, time, (shapes, moves, t, other) => {
      let n = 0;
      const named = (s: Shape): T => [s.kind, `n${n++}`, s.props, s.children.map(named)];
      const layers = shapes.map(named);
      const blocks: T[] = moves.map((m, i) => [
        "block",
        `b${i}`,
        {
          target: `n${i % Math.max(1, n)}`,
          prop: m.prop,
          to: m.to,
          t0: m.t0 / 4,
          t1: (m.t0 + m.len) / 4,
          ease: { spring: { bounce: m.bounce } },
        },
      ]);
      const scene = "s1" as Id;
      const moving = sceneOf({}, ...layers, ...(n ? blocks : []));
      const a = evaluate(moving, scene, t, fakeEnv);
      evaluate(moving, scene, other, fakeEnv);
      expect(evaluate(moving, scene, t, fakeEnv)).toEqual(a);
      expect(evaluate(structuredClone(moving), scene, t, fakeEnv)).toEqual(a);
      const still = sceneOf({}, ...layers);
      expect({ ...evaluate(still, scene, other, fakeEnv), t }).toEqual(evaluate(still, scene, t, fakeEnv));
    }),
  );
});
