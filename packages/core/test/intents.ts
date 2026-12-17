import { readFileSync } from "node:fs";
import * as fc from "fast-check";
import type { Op } from "../src/apply.ts";
import { parse } from "../src/codec.ts";
import { childrenOf } from "../src/index-derived.ts";
import { CHILD_KINDS } from "../src/schema.ts";
import type { Session, Transaction } from "../src/session.ts";
import type { Actor, Doc, Id, Kind } from "../src/types.ts";

export const me: Actor = { kind: "user", id: "u1" };
export const bot: Actor = { kind: "agent", id: "a1" };
export const actors = [me, bot] as const;

export const base = (): Doc => {
  const r = parse(JSON.parse(readFileSync("fixtures/hello.klein", "utf8")));
  if (!r.ok) throw new Error("fixture does not parse");
  return r.doc;
};
export const tx = (actor: Actor, ops: Op[], key?: string): Transaction => ({
  actor,
  label: "t",
  ops,
  ...(key ? { key } : {}),
});
export const props = (s: Session, id: string) => s.doc.nodes.get(id as Id)?.props;

/** Ops cannot be generated up front, because valid ids depend on the document so far; intents are resolved late. */
export type Intent = {
  kind: "set" | "create" | "move" | "delete" | "bad";
  a: number;
  b: number;
  v: number;
  actor: 0 | 1;
};
export const arbIntent: fc.Arbitrary<Intent> = fc.record({
  kind: fc.constantFrom("set", "create", "move", "delete", "bad"),
  a: fc.nat(),
  b: fc.nat(),
  v: fc.nat(1000),
  actor: fc.constantFrom(0, 1),
});

const pick = <T>(list: readonly T[], n: number): T | undefined => list[n % list.length];

/** Turns an intent into ops against the document as it is now. Most are valid; some fail on purpose or by chance. */
export function toOps(doc: Doc, it: Intent): Op[] {
  const all = [...doc.nodes.values()];
  const drawn = all.filter((n) => n.kind !== "document" && n.kind !== "page");
  const accepting = (kind: Kind) => all.filter((n) => CHILD_KINDS[n.kind].includes(kind));
  const a = pick(all, it.a)!;
  const { v } = it;
  if (it.kind === "set") {
    const values = [
      { x: v },
      { x: null },
      { y: v, opacity: (v % 11) / 10 },
      { fills: [{ kind: "solid", color: v % 2 ? "#ff0000" : "#00FF0080" }] },
    ];
    return [{ op: "set", id: (pick(drawn, it.a) ?? a).id, props: pick(values, v)! }];
  }
  if (it.kind === "create") {
    const kind = pick(["frame", "rect", "text", "page"] as const, v)!;
    const parent = pick(accepting(kind), it.a)!;
    const sibling = pick(childrenOf(doc, parent.id), it.b);
    const where = [
      {},
      { after: null },
      sibling ? { before: sibling.id } : {},
      sibling ? { after: sibling.id } : {},
    ];
    const create: Op = { op: "create", ref: "$n", kind, at: { parent: parent.id, ...pick(where, it.b)! } };
    return kind !== "page" && v % 3 === 0 ? [create, { op: "set", id: "$n", props: { x: v } }] : [create];
  }
  if (it.kind === "move") {
    const node = pick(drawn, it.a) ?? a;
    const parent = pick(accepting(node.kind), it.b) ?? a; // may be the node itself or inside it: a cycle
    return [{ op: "move", id: node.id, at: { parent: parent.id, ...(v % 2 ? { after: null } : {}) } }];
  }
  if (it.kind === "delete") return [{ op: "delete", id: a.id }]; // fails on the document and the last page
  return [
    { op: "set", id: (pick(drawn, it.a) ?? a).id, props: drawn.length ? { x: v } : {} },
    { op: "set", id: "$nope", props: { x: 1 } },
  ];
}
