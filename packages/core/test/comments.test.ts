import type { Op } from "../src/apply.ts";
import { evaluate } from "../src/evaluate.ts";
import { lint } from "../src/lint.ts";
import { CHILD_KINDS, DEFAULTS, validateProps } from "../src/schema.ts";
import { openSession } from "../src/session.ts";
import type { Actor, Id } from "../src/types.ts";
import { fakeEnv as env } from "./env.ts";
import { base, me, tx } from "./intents.ts";

const ana: Actor = { kind: "agent", id: "agent:ana:1", name: "ana" };
const note = (props: Record<string, unknown>): Op =>
  ({ op: "create", ref: "$c", kind: "comment", at: { parent: "doc" as Id }, props }) as Op;

test("a comment is a document's child with text, the node it is on, resolved and author", () => {
  expect(CHILD_KINDS.document).toContain("comment");
  expect(CHILD_KINDS.page).not.toContain("comment");
  expect(CHILD_KINDS.comment).toEqual([]);
  expect(DEFAULTS.comment).toEqual({ text: "", resolved: false });
  expect(
    validateProps("comment", { text: "Too tight", on: "n_card", resolved: true, author: "ana" }).ok,
  ).toBe(true);
  expect(validateProps("comment", { x: 4 }).ok).toBe(false);
});

test("a comment may name the moment it is about, in scene seconds", () => {
  expect(validateProps("comment", { text: "Late", on: "n_card", t: 3.2 }).ok).toBe(true);
  expect(validateProps("comment", { text: "Late", on: "n_card", t: -1 }).ok).toBe(false);
  expect(validateProps("comment", { text: "Late", on: "n_card", t: "3s" }).ok).toBe(false);
});

test("the author is whoever wrote the comment, never what the op says", () => {
  const s = openSession(base());
  const r = s.apply(tx(ana, [note({ text: "Too tight", on: "n_card" })]));
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  const id = r.refs.$c as Id;
  expect(s.doc.nodes.get(id)?.props).toEqual({ text: "Too tight", on: "n_card", author: "ana" });

  const forged = s.apply(tx(ana, [note({ text: "x", on: "n_card", author: "You" })]));
  expect(forged).toMatchObject({ ok: false, problems: [{ code: "protected", path: "props.author" }] });
  const changed = s.apply(tx(me, [{ op: "set", id, props: { author: "ana" } }]));
  expect(changed).toMatchObject({ ok: false, problems: [{ code: "protected", path: "props.author" }] });
  const erased = s.apply(tx(me, [{ op: "set", id, props: { author: null } }]));
  expect(erased).toMatchObject({ ok: false, problems: [{ code: "protected", path: "props.author" }] });
  // someone else resolving it leaves its author alone
  expect(s.apply(tx(me, [{ op: "set", id, props: { resolved: true } }])).ok).toBe(true);
  expect(s.doc.nodes.get(id)?.props.author).toBe("ana");
  // a copy is the copier's
  const copy = s.apply(tx(me, [{ op: "copy", id, ref: "$k", at: { parent: "doc" as Id } }]));
  if (!copy.ok) throw new Error(JSON.stringify(copy.problems));
  expect(s.doc.nodes.get(copy.refs.$k as Id)?.props.author).toBe("u1");
});

test("a comment is on a node that exists, by id or a $ref made in the same call", () => {
  const s = openSession(base());
  expect(s.apply(tx(ana, [note({ text: "?", on: "n_gone" })]))).toMatchObject({
    ok: false,
    problems: [{ code: "bad-value", path: "props.on" }],
  });
  expect(s.apply(tx(ana, [note({ text: "?" })]))).toMatchObject({
    ok: false,
    problems: [{ path: "props.on" }],
  });
  const made = s.apply(
    tx(ana, [
      { op: "create", ref: "$r", kind: "rect", at: { parent: "n_home" as Id } },
      note({ text: "New", on: "$r" }),
    ]),
  );
  if (!made.ok) throw new Error(JSON.stringify(made.problems));
  expect(s.doc.nodes.get(made.refs.$c as Id)?.props.on).toBe(made.refs.$r);
});

test("deleting a node takes its comments with it, and undo brings them back", () => {
  const s = openSession(base());
  const r = s.apply(tx(ana, [note({ text: "Inside", on: "n_card" })]));
  if (!r.ok) throw new Error("not made");
  const id = r.refs.$c as Id;
  expect(s.apply(tx(me, [{ op: "delete", id: "n_home" as Id }])).ok).toBe(true);
  expect(s.doc.nodes.has(id)).toBe(false);
  s.undo(me);
  expect(s.doc.nodes.get(id)?.props.on).toBe("n_card");
});

test("comments draw nothing and lint nothing", () => {
  const s = openSession(base());
  const before = evaluate(s.doc, "p1" as Id, 0, env).layers.length;
  const r = s.apply(tx(ana, [note({ text: "Look", on: "n_card" })]));
  if (!r.ok) throw new Error("not made");
  expect(evaluate(s.doc, "p1" as Id, 0, env).layers.length).toBe(before);
  expect(lint(s.doc, "p1" as Id, env)).toEqual(lint(base(), "p1" as Id, env));
  expect(() => evaluate(s.doc, r.refs.$c as Id, 0, env)).toThrow(/not a page/);
});
