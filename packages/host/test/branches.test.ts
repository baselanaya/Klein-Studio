import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, type Id, MAX_BRANCHES, type Op, serialize } from "@klein/core";
import { branchesDir } from "../src/branches.ts";
import { Refused } from "../src/sandbox.ts";
import { openWorkspace, type Workspace } from "../src/workspace.ts";

const me: Actor = { kind: "agent", id: "a1" };
const set = (node: string, props: Record<string, unknown>): Op => ({ op: "set", id: node as Id, props });
const tx = (ops: Op[]) => ({ actor: me, label: "t", ops });

let root: string;
let journalDir: string;
let file: string;
let ws: Workspace;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "klein-branches-")));
  journalDir = join(root, "journal");
  file = join(root, "hello.klein");
  cpSync("fixtures/hello.klein", file);
  ws = openWorkspace({ journalDir });
});
afterEach(() => rmSync(root, { recursive: true }));

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof Refused) return e.code;
    throw e;
  }
  return "allowed";
};
const lines = (name: string) =>
  readFileSync(join(branchesDir(journalDir, file), `${name}.jsonl`), "utf8")
    .split("\n")
    .filter(Boolean);

test("a branch forks main, takes its own transactions one line each, and leaves main and its file alone", () => {
  const main = ws.use(file).session;
  main.apply(tx([set("n_card", { x: 1 })]));
  const text = readFileSync(file, "utf8");
  expect(ws.branches(file).create("dark")).toMatchObject({ name: "dark", fork: 1, rev: 1 });
  const dark = ws.branches(file).session("dark");
  expect(dark.apply(tx([set("n_card", { x: 2 })]))).toMatchObject({ ok: true, rev: 2 });
  expect(lines("dark")).toHaveLength(2);
  dark.apply(tx([set("n_title", { size: 30 })]));
  expect(lines("dark")).toHaveLength(3); // one more transaction is one more line
  expect(readFileSync(file, "utf8")).toBe(text);
  expect(main.doc.nodes.get("n_card" as Id)?.props).toEqual({ x: 1 });
  expect(ws.branches(file).list()).toMatchObject([{ name: "dark", fork: 1, rev: 3 }]);
});

test("a branch whose last line a crash cut short keeps its whole transactions", () => {
  ws.branches(file).create("dark");
  const dark = ws.branches(file).session("dark");
  dark.apply(tx([set("n_card", { x: 2 })]));
  dark.apply(tx([set("n_card", { x: 3 })]));
  const path = join(branchesDir(journalDir, file), "dark.jsonl");
  writeFileSync(path, `${readFileSync(path, "utf8")}{"rev":3,"actor":{"ki`);
  const again = openWorkspace({ journalDir });
  again.use(file);
  expect(again.branches(file).list()).toMatchObject([{ name: "dark", rev: 2 }]);
  expect(
    again
      .branches(file)
      .session("dark")
      .doc.nodes.get("n_card" as Id)?.props.x,
  ).toBe(3);
});

test("a branch survives a restart: its document, its revisions and its undo", () => {
  ws.use(file).session.apply(tx([set("n_card", { x: 1 })]));
  ws.branches(file).create("dark");
  const dark = ws.branches(file).session("dark");
  dark.apply(tx([set("n_card", { x: 2 })]));
  dark.apply(tx([{ op: "create", kind: "rect", at: { parent: "n_home" as Id } }]));
  const before = serialize(dark.doc);
  ws.use(file).session.apply(tx([set("n_title", { size: 9 })])); // main goes on meanwhile

  const again = openWorkspace({ journalDir });
  again.use(file);
  expect(again.branches(file).list()).toMatchObject([{ name: "dark", fork: 1, rev: 3 }]);
  expect(again.branches(file).list()[0]?.id).toMatch(/^[0-9a-f]{32}$/);
  expect(again.branches(file).list()[0]?.id).toBe(ws.branches(file).list()[0]?.id); // kept in the header
  const back = again.branches(file).session("dark");
  expect(serialize(back.doc)).toBe(before);
  expect(back.undo(me)).toMatchObject({ ok: true, rev: 4, skipped: [] });
  expect(lines("dark")).toHaveLength(4);
});

test("a merge into main is one transaction there, saved and undone like any other", () => {
  const main = ws.use(file).session;
  ws.branches(file).create("dark");
  const dark = ws.branches(file).session("dark");
  dark.apply(tx([set("n_card", { x: 2 })]));
  dark.apply(tx([{ op: "delete", id: "n_title" as Id }]));
  const before = readFileSync(file, "utf8");
  const r = ws.branches(file).merge("dark", me);
  expect(r).toMatchObject({ ok: true, applied: true, rev: 1, conflicts: [] });
  expect(readFileSync(file, "utf8")).toBe(serialize(dark.doc));
  expect(main.history().at(-1)?.label).toBe("Merge dark");
  main.undo(me);
  expect(readFileSync(file, "utf8")).toBe(before);
});

test("the branch and merge ops; a merge on a branch goes into that branch", () => {
  const b = ws.branches(file);
  ws.use(file);
  expect(b.run({ op: "branch", name: "one" }, me)).toMatchObject({ name: "one", fork: 0, rev: 0 });
  b.run({ op: "branch", name: "two" }, me);
  b.session("one").apply(tx([set("n_card", { x: 1 })]));
  b.session("one").apply(tx([set("n_card", { y: 1 })]));
  b.session("two").apply(tx([set("n_card", { x: 5 })]));
  // cherry-pick one's second transaction into two
  expect(b.run({ op: "merge", branch: "one", pick: [2] }, me, "two")).toMatchObject({
    ok: true,
    conflicts: [],
  });
  expect(b.session("two").doc.nodes.get("n_card" as Id)?.props).toEqual({ x: 5, y: 1 });
  // the whole of one into two: x was changed on both
  const r = b.run({ op: "merge", branch: "one", prefer: "theirs" }, me, "two");
  expect(r).toMatchObject({
    ok: true,
    conflicts: [{ id: "n_card", cell: "p/x", ours: 5, theirs: 1, kept: "theirs" }],
  });
  expect(ws.use(file).session.rev).toBe(0); // main untouched
  expect(code(() => b.run({ op: "branch", name: "three" }, me, "two"))).toBe("bad-value");
});

test("names, the number of branches, and removing one", () => {
  const b = ws.branches(file);
  ws.use(file);
  expect(code(() => b.create("Dark"))).toBe("bad-value");
  expect(code(() => b.create("../x"))).toBe("bad-value");
  expect(code(() => b.session("../x"))).toBe("bad-value");
  expect(code(() => b.session("nope"))).toBe("not-found");
  for (let i = 0; i < MAX_BRANCHES; i++) b.create(`b${i}`);
  expect(code(() => b.create("b0"))).toBe("exists");
  expect(code(() => b.create("more"))).toBe("limit");
  b.remove("b0");
  expect(b.list()).toHaveLength(MAX_BRANCHES - 1);
  expect(code(() => b.session("b0"))).toBe("not-found");
  expect(code(() => b.remove("b0"))).toBe("not-found");
  expect(b.create("more")).toMatchObject({ name: "more" });
});

test("a branch whose fork main no longer remembers is refused, and its file is kept", () => {
  ws.use(file);
  ws.branches(file).create("dark");
  ws.branches(file)
    .session("dark")
    .apply(tx([set("n_card", { x: 2 })]));
  // the file changes while no daemon watches: main starts a new epoch, with no history before it
  writeFileSync(file, readFileSync(file, "utf8").replace('"Card"', '"Card 2"'));
  const again = openWorkspace({ journalDir });
  again.use(file);
  expect(code(() => again.branches(file).session("dark"))).toBe("stale-rev");
  expect(lines("dark")).toHaveLength(2);
  // who made its work is read from the file, so removing it need not open it
  expect(again.branches(file).actors("dark")).toEqual([me]);
});
