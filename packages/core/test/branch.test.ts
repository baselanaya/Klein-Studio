import type { Op } from "../src/apply.ts";
import { MAX_BRANCH_TXS, mergeBranch, openBranch, readBranchOp } from "../src/branch.ts";
import { serialize } from "../src/codec.ts";
import { type Logged, loggedOf, openSession } from "../src/session.ts";
import type { Id } from "../src/types.ts";
import { base, bot, me, props, tx } from "./intents.ts";

const id = (s: string) => s as Id;
const set = (node: string, p: Record<string, unknown>): Op => ({ op: "set", id: id(node), props: p });
const rect = (ref: `$${string}`, parent: string): Op => ({
  op: "create",
  ref,
  kind: "rect",
  at: { parent: id(parent) },
});

/** Main at revision 0 and a branch forked there, whose transactions are logged as the host logs them. */
function fork() {
  const main = openSession(base(), {
    mint: (() => {
      let n = 0;
      return () => `m${++n}` as Id;
    })(),
  });
  const log: Logged[] = [];
  let n = 0;
  const branch = openBranch(main.doc, main.rev, [], { mint: () => `b${++n}` as Id });
  branch.subscribe((e) => log.push(loggedOf(e)));
  return { main, branch, log, from: { session: branch, fork: main.rev } };
}

test("a branch is its fork plus its own transactions, and opens again from them", () => {
  const { main, branch, log } = fork();
  branch.apply(tx(bot, [set("n_card", { x: 5 })]));
  branch.apply(tx(bot, [rect("$r", "n_home")]));
  expect(branch.rev).toBe(2);
  expect(props(main, "n_card")).toEqual({});
  const again = openBranch(main.doc, 0, log);
  expect(serialize(again.doc)).toBe(serialize(branch.doc));
  const forked = again.at(0);
  expect(forked && serialize(forked)).toBe(serialize(main.doc));
  expect(again.undo(bot)).toMatchObject({ ok: true, skipped: [] }); // the undo stack came back too
  expect(again.doc.nodes.has(id("b1"))).toBe(false);
});

test("merging with no change on main gives the branch's document, and undo takes it back", () => {
  const { main, branch, from } = fork();
  branch.apply(tx(bot, [set("n_card", { x: 5 }), { op: "delete", id: id("n_title") }]));
  branch.apply(tx(bot, [rect("$r", "n_home"), { op: "move", id: id("n_card"), at: { parent: id("p1") } }]));
  const before = serialize(main.doc);
  const r = mergeBranch(main, me, from, { name: "idea" });
  expect(r).toMatchObject({ ok: true, applied: true, rev: 1, conflicts: [] });
  expect(serialize(main.doc)).toBe(serialize(branch.doc));
  expect(main.history().at(-1)?.label).toBe("Merge idea");
  expect(main.undo(me)).toMatchObject({ ok: true, skipped: [] });
  expect(serialize(main.doc)).toBe(before);
});

test("a cell changed on both sides is a conflict; prefer settles it", () => {
  for (const prefer of [undefined, "ours", "theirs"] as const) {
    const { main, branch, from } = fork();
    branch.apply(tx(bot, [set("n_card", { x: 5, y: 1 })]));
    main.apply(tx(me, [set("n_card", { x: 9 }), set("n_title", { size: 20 })]));
    const r = mergeBranch(main, me, from, { name: "idea", ...(prefer ? { prefer } : {}) });
    expect(r.ok).toBe(true);
    expect(r.conflicts).toEqual([
      { id: "n_card", cell: "p/x", ours: 9, theirs: 5, kept: prefer === "theirs" ? "theirs" : "ours" },
    ]);
    // the cells only one side changed come from that side
    expect(props(main, "n_card")).toEqual({ x: prefer === "theirs" ? 5 : 9, y: 1 });
    expect(props(main, "n_title")).toEqual({ content: "Hello", size: 20 });
  }
});

test("the same value on both sides is no conflict", () => {
  const { main, branch, from } = fork();
  branch.apply(tx(bot, [set("n_card", { x: 5 })]));
  main.apply(tx(me, [set("n_card", { x: 5 })]));
  const r = mergeBranch(main, me, from, { name: "idea" });
  expect(r).toMatchObject({ ok: true, applied: false, conflicts: [] });
});

test("deleted on one side and changed on the other is a conflict", () => {
  const theirsDeleted = fork();
  theirsDeleted.branch.apply(tx(bot, [{ op: "delete", id: id("n_card") }]));
  theirsDeleted.main.apply(tx(me, [set("n_card", { x: 3 })]));
  const a = mergeBranch(theirsDeleted.main, me, theirsDeleted.from, { name: "idea" });
  expect(a.conflicts).toMatchObject([{ id: "n_card", cell: "node", theirs: "deleted", kept: "ours" }]);
  expect(props(theirsDeleted.main, "n_card")).toEqual({ x: 3 });

  const oursDeleted = fork();
  oursDeleted.branch.apply(tx(bot, [set("n_card", { x: 3 })]));
  oursDeleted.main.apply(tx(me, [{ op: "delete", id: id("n_card") }]));
  const b = mergeBranch(oursDeleted.main, me, oursDeleted.from, { name: "idea", prefer: "theirs" });
  expect(b.conflicts).toMatchObject([{ id: "n_card", cell: "node", ours: "deleted", kept: "theirs" }]);
  expect(props(oursDeleted.main, "n_card")).toEqual({ x: 3 }); // brought back as the branch has it

  // brought back whole: what it held comes back as the branch has it
  const whole = fork();
  whole.branch.apply(tx(bot, [{ op: "set", id: id("n_home"), name: "Start" }]));
  whole.main.apply(tx(me, [{ op: "delete", id: id("n_home") }]));
  const w = mergeBranch(whole.main, me, whole.from, { name: "idea", prefer: "theirs" });
  expect(w.conflicts).toMatchObject([{ id: "n_home", cell: "node", kept: "theirs" }]);
  expect(serialize(whole.main.doc)).toBe(serialize(whole.branch.doc));

  // a node added inside one the other side deleted cannot be placed, whatever is preferred
  const inside = fork();
  inside.branch.apply(tx(bot, [rect("$r", "n_home")]));
  inside.main.apply(tx(me, [{ op: "delete", id: id("n_home") }]));
  const c = mergeBranch(inside.main, me, inside.from, { name: "idea", prefer: "theirs" });
  expect(c.conflicts).toMatchObject([{ id: "b1", cell: "node", kept: "ours" }]);
  expect(c.conflicts[0]?.reason).toMatch(/parent/);
});

test("a node one side added inside one the other deleted keeps the deletion from happening", () => {
  const { main, branch, from } = fork();
  branch.apply(tx(bot, [{ op: "delete", id: id("n_home") }]));
  main.apply(tx(me, [rect("$r", "n_home")]));
  const r = mergeBranch(main, me, from, { name: "idea" });
  expect(r.conflicts).toMatchObject([{ id: "n_home", cell: "node", ours: "changed", theirs: "deleted" }]);
  expect(main.doc.nodes.has(id("m1"))).toBe(true);
  expect(main.doc.nodes.has(id("n_title"))).toBe(true); // what it holds stays with it
});

test("moves that cross make no cycle: the second is a conflict", () => {
  const { main } = fork();
  main.apply(tx(me, [{ op: "create", ref: "$f", kind: "frame", at: { parent: id("p1") } }]));
  const b = openBranch(main.doc, main.rev, []);
  b.apply(tx(bot, [{ op: "move", id: id("n_home"), at: { parent: id("m1") } }]));
  main.apply(tx(me, [{ op: "move", id: id("m1"), at: { parent: id("n_home") } }]));
  const r = mergeBranch(main, me, { session: b, fork: 1 }, { name: "idea", prefer: "theirs" });
  expect(r.ok).toBe(true);
  expect(r.conflicts).toMatchObject([{ id: "n_home", cell: "place", kept: "ours" }]);
  expect(r.conflicts[0]?.reason).toMatch(/inside itself/);
  expect(main.doc.nodes.get(id("m1"))?.parent).toBe("n_home");
});

test("cherry-picking 2 of 5 transactions applies exactly their cells; undo restores the target", () => {
  const { main, branch, from } = fork();
  for (const [i, prop] of ["x", "y", "w", "h", "opacity"].entries())
    branch.apply(tx(bot, [set("n_card", { [prop]: (i + 1) / 10 })]));
  const before = serialize(main.doc);
  const r = mergeBranch(main, me, from, { name: "idea", pick: [4, 2] });
  expect(r).toMatchObject({ ok: true, applied: true, conflicts: [] });
  expect(props(main, "n_card")).toEqual({ y: 0.2, h: 0.4 });
  expect(main.history().at(-1)?.label).toBe("Cherry-pick 2, 4 from idea");
  expect(main.undo(me)).toMatchObject({ ok: true, skipped: [] });
  expect(serialize(main.doc)).toBe(before);
});

test("a cherry-pick takes a transaction's cells, not the branch's state before it", () => {
  const { main, branch, from } = fork();
  branch.apply(tx(bot, [set("n_card", { x: 1 })]));
  branch.apply(tx(bot, [set("n_card", { y: 2 })]));
  branch.apply(tx(bot, [rect("$r", "n_home")]));
  const r = mergeBranch(main, me, from, { name: "idea", pick: [2, 3] });
  expect(r).toMatchObject({ ok: true, conflicts: [] });
  expect(props(main, "n_card")).toEqual({ y: 2 });
  expect(main.doc.nodes.get(id("b1"))).toMatchObject({ kind: "rect", parent: "n_home" });
  // picking one the branch does not have
  expect(mergeBranch(main, me, from, { name: "idea", pick: [4] })).toMatchObject({
    ok: false,
    problems: [{ code: "bad-value", path: "pick" }],
  });
});

test("merging a branch into itself, or an unchanged branch, changes nothing", () => {
  const { main, branch, from } = fork();
  main.apply(tx(me, [set("n_card", { x: 1 })]));
  expect(mergeBranch(main, me, from, { name: "idea" })).toMatchObject({
    ok: true,
    applied: false,
    conflicts: [],
  });
  branch.apply(tx(bot, [set("n_card", { x: 2 })]));
  const before = serialize(branch.doc);
  expect(mergeBranch(branch, bot, from, { name: "idea" })).toMatchObject({ ok: true, applied: false });
  expect(serialize(branch.doc)).toBe(before);
});

test("the last page is never merged away", () => {
  const { main } = fork();
  main.apply(tx(me, [{ op: "create", ref: "$p", kind: "page", at: { parent: id("doc") } }]));
  const b = openBranch(main.doc, main.rev, []);
  b.apply(tx(bot, [{ op: "delete", id: id("p1") }]));
  main.apply(tx(me, [{ op: "delete", id: id("m1") }]));
  const r = mergeBranch(main, me, { session: b, fork: 1 }, { name: "idea", prefer: "theirs" });
  expect(r.ok).toBe(true);
  expect(r.conflicts).toMatchObject([{ id: "p1", cell: "node", kept: "ours" }]);
  expect(main.doc.nodes.has(id("p1"))).toBe(true);
});

test("a branch holds at most MAX_BRANCH_TXS transactions", () => {
  const b = openBranch(base(), 3, []);
  for (let i = 0; i < MAX_BRANCH_TXS; i++) expect(b.apply(tx(bot, [])).ok).toBe(true);
  expect(b.apply(tx(bot, []))).toMatchObject({ ok: false, problems: [{ code: "limit" }] });
  expect(b.undo(bot)).toMatchObject({ ok: false, problems: [{ code: "limit" }] });
  expect(b.apply(tx(bot, [set("n_card", { x: 1 })]), { dryRun: true }).ok).toBe(true);
  expect(b.rev).toBe(3 + MAX_BRANCH_TXS);
});

test("the branch and merge ops are read strictly", () => {
  expect(readBranchOp({ op: "branch", name: "dark-mode" })).toEqual({
    ok: true,
    op: { op: "branch", name: "dark-mode" },
  });
  expect(readBranchOp({ op: "merge", branch: "a", pick: [2], prefer: "theirs" }).ok).toBe(true);
  expect(readBranchOp({ op: "branch", name: "a", remove: true }).ok).toBe(true);
  for (const bad of [
    { op: "branch", name: "a", remove: false },
    { op: "branch", name: "Dark" },
    { op: "branch", name: "-a" },
    { op: "branch", name: "a".repeat(33) },
    { op: "branch", name: "a", extra: 1 },
    { op: "merge", branch: "a", prefer: "mine" },
    { op: "merge", branch: "a", pick: [0] },
    { op: "merge", branch: "a", pick: [] },
  ])
    expect(readBranchOp(bad).ok).toBe(false);
});
