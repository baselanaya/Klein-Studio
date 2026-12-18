import * as fc from "fast-check";
import type { Op } from "../src/apply.ts";
import { evaluate } from "../src/evaluate.ts";
import type { Env } from "../src/scene.ts";
import { CHILD_KINDS } from "../src/schema.ts";
import { openSession } from "../src/session.ts";
import type { Actor, Doc, Id, Node } from "../src/types.ts";
import { docOf, fakeEnv } from "./env.ts";

// M11 Task 1: evaluate reuses the layers of subtrees a transaction did not change. Whatever the transactions, the
// memoised result must be the one a fresh evaluate gives.

const me: Actor = { kind: "user", id: "u1" };
const solid = (color: string) => [{ kind: "solid", color }];

const start = (): Doc => {
  const doc = docOf(
    [
      "frame",
      "board",
      { w: 600, h: 400, clip: true, fills: solid("#FFFFFF") },
      [
        [
          "frame",
          "row",
          { x: 10, y: 10, w: "hug", h: "hug", layout: "row", gap: 4, padding: [2, 2, 2, 2] },
          [
            ["text", "t1", { content: "one two", size: 12 }],
            ["rect", "r1", { w: 20, h: "fill", fills: solid("#FF0000") }],
            ["text", "t2", { content: "three", size: 16, bind: { size: "vn" } }],
          ],
        ],
        [
          "frame",
          "card",
          { x: 100, y: 120, w: 160, h: 90, radius: 8, opacity: 0.8, bind: { "fills[0].color": "vc" } },
          [
            ["rect", "r2", { x: 8, y: 8, w: 40, h: 40, fills: solid("#00FF00"), bind: { radius: "vn" } }],
            ["ellipse", "e1", { x: 60, y: 8, w: 20, h: 20, fills: solid("#0000FF") }],
            ["text", "t3", { x: 8, y: 60, w: 140, content: "a longer line that wraps", size: 10 }],
          ],
        ],
        ["instance", "i1", { component: "comp", x: 300, y: 20 }],
        ["instance", "i2", { component: "comp", x: 300, y: 200, "o:k0:opacity": 0.5 }],
        ["group", "g1", {}, [["rect", "r3", { x: 400, y: 300, w: 30, h: 30, rotation: 15 }]]],
        [
          // a subtree whose inner boxes follow a size its parent decides
          "frame",
          "col",
          { x: 20, y: 250, w: 200, h: "hug", layout: "column" },
          [
            [
              "frame",
              "panel",
              { w: "fill", h: 40, layout: "row" },
              [
                ["rect", "r5", { w: "fill", h: 10 }],
                ["text", "t4", { content: "fits", size: 10 }],
              ],
            ],
          ],
        ],
      ],
    ],
    [
      "frame",
      "comp",
      { component: true, x: 700, w: 120, h: 80, layout: "column", gap: 6, fills: solid("#EEEEEE") },
      [
        ["rect", "k0", { w: "fill", h: 20, fills: solid("#123456"), bind: { "fills[0].color": "vc" } }],
        ["text", "k1", { content: "label", size: 12 }],
      ],
    ],
    [
      "frame",
      "tilted",
      { x: 900, y: 50, w: 100, h: 100, rotation: 30, opacity: 0.5 },
      [["rect", "r4", { w: 50, h: 50 }]],
    ],
  );
  const nodes = new Map(doc.nodes);
  const variable = (id: string, value: unknown): Node => ({
    id: id as Id,
    kind: "variable",
    name: id,
    parent: doc.root,
    order: `z${id}`,
    props: { value },
  });
  nodes.set("vc" as Id, variable("vc", "#AA00AA"));
  nodes.set("vn" as Id, variable("vn", 14));
  return { ...doc, nodes };
};

type Step = { kind: number; a: number; b: number; v: number };
const step: fc.Arbitrary<Step> = fc.record({ kind: fc.nat(9), a: fc.nat(), b: fc.nat(), v: fc.nat(400) });
const pick = <T>(list: readonly T[], n: number): T | undefined => list[n % list.length];

/** Ops for one step against the document as it is now; some fail, which is fine. */
function opsOf(doc: Doc, s: Step): Op[] {
  const all = [...doc.nodes.values()];
  const drawn = all.filter((n) => !["document", "page", "variable"].includes(n.kind));
  const node = pick(drawn, s.a);
  const { v } = s;
  if (!node) return [];
  const sets: Record<string, unknown>[] = [
    { x: v % 300 },
    { y: v % 200, opacity: (v % 10) / 10 },
    { w: v % 3 ? v % 250 : "hug" },
    { h: v % 3 ? v % 150 : "fill" },
    { rotation: v % 4 ? 0 : 45 },
    { visible: v % 2 === 0 },
    { clip: v % 2 === 0 },
    { layout: pick(["none", "row", "column"], v) },
    { gap: v % 30 },
    { content: pick(["", "Hi", "one two three four"], v) },
    { fills: solid(v % 2 ? "#00AAFF" : "#FFAA0080") },
    { "o:k0:opacity": (v % 10) / 10 },
    { "o:k1:content": pick(["x", "yy zz"], v) },
  ];
  switch (s.kind) {
    case 0:
    case 1:
      return [{ op: "set", id: node.id, props: pick(sets, s.b) as Record<string, unknown> }];
    case 2: {
      const variable = pick(["vc", "vn"], s.b) as string;
      return [
        {
          op: "set",
          id: variable as Id,
          props: {
            value: variable === "vc" ? `#${(v * 40000).toString(16).padStart(6, "0").slice(0, 6)}` : v % 40,
          },
        },
      ];
    }
    case 3: {
      const kind = pick(["rect", "text", "frame"] as const, v) as "rect" | "text" | "frame";
      const parents = all.filter((n) => CHILD_KINDS[n.kind].includes(kind) && n.kind !== "page");
      const parent = pick(parents, s.b);
      if (!parent) return [];
      return [
        { op: "create", ref: "$n", kind, at: { parent: parent.id } },
        {
          op: "set",
          id: "$n",
          props: kind === "text" ? { content: "new", x: v % 50 } : { w: 10 + (v % 40), h: 12, x: v % 50 },
        },
      ];
    }
    case 4: {
      const parents = all.filter((n) => CHILD_KINDS[n.kind].includes(node.kind));
      const parent = pick(parents, s.b);
      return parent ? [{ op: "move", id: node.id, at: { parent: parent.id } }] : [];
    }
    case 5:
      return [{ op: "delete", id: node.id }];
    default:
      return [{ op: "set", id: node.id, props: pick(sets, s.b) as Record<string, unknown> }];
  }
}

/** A measurer evaluate has not seen, so nothing is reused. */
const fresh = (): Env => ({
  text: { families: fakeEnv.text.families, measure: fakeEnv.text.measure },
  assets: fakeEnv.assets,
});
const result = (doc: Doc, target: Id, env: Env, inPlace: boolean) => {
  try {
    return evaluate(doc, target, 0, env, { inPlace });
  } catch (e) {
    return (e as Error).message;
  }
};

test("after any transactions, reverts and undos, the memoised evaluate equals a fresh one", () => {
  fc.assert(
    fc.property(fc.array(fc.tuple(step, fc.nat(19)), { minLength: 1, maxLength: 25 }), (steps) => {
      const session = openSession(start());
      const env: Env = { ...fakeEnv }; // its own memo, shared by every step of this run
      for (const [s, how] of steps) {
        if (how === 0) session.undo(me);
        else if (how === 1) session.redo(me);
        else if (how === 2 && session.rev > 0) session.revert(me, 1 + (s.a % session.rev));
        else session.apply({ actor: me, label: "t", ops: opsOf(session.doc, s) });
        const doc = session.doc;
        // in a different order each step: what one target's layout leaves, another's reuses
        const all = ["p1", "board", "card", "comp", "i1", "t1", "panel"].filter((id) =>
          doc.nodes.has(id as Id),
        );
        const targets = [...all.slice(s.v % all.length), ...all.slice(0, s.v % all.length)];
        for (const target of targets as Id[])
          for (const inPlace of [false, true])
            expect(result(doc, target, env, inPlace)).toStrictEqual(result(doc, target, fresh(), inPlace));
      }
    }),
    { numRuns: 120 },
  );
}, 120_000);

test("an unchanged frame its parent gives a new size is laid out again inside", () => {
  const env: Env = { ...fakeEnv };
  const session = openSession(start());
  evaluate(session.doc, "board" as Id, 0, env);
  session.apply({ actor: me, label: "t", ops: [{ op: "set", id: "col" as Id, props: { w: 120 } }] });
  const r5 = (e: Env) => evaluate(session.doc, "board" as Id, 0, e).layers.find((l) => l.addr === "r5")?.size;
  expect(r5(env)).toStrictEqual(r5(fresh()));
});

test("a hidden frame evaluated by itself is still not drawn on its page", () => {
  const env: Env = { ...fakeEnv };
  const session = openSession(start());
  session.apply({ actor: me, label: "t", ops: [{ op: "set", id: "comp" as Id, props: { visible: false } }] });
  // as its own top, layout gives the frame a box, hidden or not; the page must not draw it from there
  expect(result(session.doc, "comp" as Id, env, false)).toBe(
    result(session.doc, "comp" as Id, fresh(), false),
  );
  session.apply({ actor: me, label: "t", ops: [{ op: "set", id: "r1" as Id, props: { x: 5 } }] });
  expect(result(session.doc, "p1" as Id, env, false)).toStrictEqual(
    result(session.doc, "p1" as Id, fresh(), false),
  );
});
