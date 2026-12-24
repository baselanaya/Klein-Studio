import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Actor } from "@klein/core";
import { z } from "zod";
import type { Verdict } from "../src/editor.ts";
import { PERSONAS, type Persona } from "../src/personas.ts";
import { type Ctx, callTool, TOOLS } from "../src/tools.ts";
import { openWorkspace, type WatchEvent } from "../src/workspace.ts";

let root: string;
let a: Ctx;
let b: Ctx;
const actor = (name: string): Actor => ({ kind: "agent", id: `agent:${name}:1`, name });
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "klein-branch-tools-")));
  cpSync("fixtures/hello.klein", join(root, "hello.klein"));
  mkdirSync(join(root, ".git"));
  const workspace = openWorkspace({ journalDir: join(root, ".git/j") });
  a = { actor: actor("a"), roots: [root], workspace };
  b = { actor: actor("b"), roots: [root], workspace };
});
afterEach(() => rmSync(root, { recursive: true }));

// biome-ignore lint/suspicious/noExplicitAny: tests read the answers freely
type Answer = any;
/** The answer, held to the tool's output schema; or the problem codes. */
async function call(as: Ctx, name: string, args: Record<string, unknown>): Promise<Answer> {
  const r = await callTool(as, name, args);
  if ("problems" in r) return r.problems.map((p) => p.code);
  const checked = z.strictObject((TOOLS[name] as (typeof TOOLS)[string]).output).safeParse(r.structured);
  if (!checked.success) throw new Error(`${name} output: ${checked.error.message}`);
  return { ...r.structured, image: r.images?.[0] };
}
const apply = (as: Ctx, doc: string, ops: unknown[], extra = {}) =>
  call(as, "klein_apply", { doc, label: "x", ops, ...extra });
const set = (id: string, props: Record<string, unknown>) => ({ op: "set", id, props });
const disk = () => readFileSync(join(root, "hello.klein"), "utf8");
const nodes = async (as: Ctx, doc: string) =>
  (await call(as, "klein_get_nodes", { doc, ids: ["n_card"] })).nodes[0].props;

test("doc#name reads, applies, renders and reverts a branch; main and its file stay as they were", async () => {
  const file = disk();
  expect(await apply(a, "hello.klein", [{ op: "branch", name: "dark" }])).toMatchObject({
    applied: true,
    changes: [{ id: "dark", change: "branched" }],
  });
  const made = await apply(a, "hello.klein#dark", [
    set("n_card", { w: 77, h: 20, fills: [{ kind: "solid", color: "#FF0000" }] }),
  ]);
  expect(made).toMatchObject({ applied: true });
  expect(await nodes(a, "hello.klein#dark")).toMatchObject({ w: 77 });
  expect((await nodes(a, "hello.klein")).w).toBeUndefined();
  expect(disk()).toBe(file);
  const history = await call(a, "klein_get_history", { doc: "hello.klein#dark" });
  expect(history.entries.map((e: Answer) => e.label)).toEqual(["x"]);
  expect((await call(a, "klein_get_history", { doc: "hello.klein" })).entries).toEqual([]);
  // the branch's picture against main's: the card changed
  const seen = await call(a, "klein_render_image", {
    doc: "hello.klein#dark",
    target: "n_home",
    compare_to: "hello.klein",
  });
  expect(seen.changed.length).toBeGreaterThan(0);
  const back = await call(a, "klein_render_image", {
    doc: "hello.klein",
    target: "n_home",
    compare_to: "branch:dark",
  });
  expect(back.changed).toEqual(seen.changed);
  expect(
    await call(a, "klein_render_image", { doc: "hello.klein", target: "n_home", compare_to: "branch:nope" }),
  ).toEqual(["not-found"]);
  expect(await call(a, "klein_revert", { doc: "hello.klein#dark", steps: 1 })).toMatchObject({
    reverted: [{ label: "Undo: x" }],
  });
  expect((await nodes(a, "hello.klein#dark")).w).toBeUndefined();
  expect(disk()).toBe(file);
  // listed with its document
  const listed = await call(a, "klein_list_documents", {});
  expect(listed.documents[0]).toMatchObject({ doc: "hello.klein", branches: ["dark"] });
});

test("names and placement: unknown and bad names, a branch from a branch, a branch op among others", async () => {
  expect(await call(a, "klein_get_outline", { doc: "hello.klein#nope" })).toEqual(["not-found"]);
  expect(await call(a, "klein_get_outline", { doc: "hello.klein#Bad" })).toEqual(["bad-value"]);
  expect(await apply(a, "hello.klein", [{ op: "branch", name: "a" }])).toMatchObject({ applied: true });
  expect(await apply(a, "hello.klein", [{ op: "branch", name: "a" }])).toEqual(["exists"]);
  expect(await apply(a, "hello.klein#a", [{ op: "branch", name: "b" }])).toEqual(["bad-value"]);
  expect(await apply(a, "hello.klein", [{ op: "branch", name: "b" }, set("n_card", { w: 1 })])).toEqual([
    "bad-value",
  ]);
  expect(await apply(a, "hello.klein", [{ op: "merge", branch: "a", prefer: "mine" }])).toEqual([
    "bad-value",
  ]);
  expect(await apply(a, "hello.klein", [{ op: "branch", name: "a", remove: true }])).toMatchObject({
    changes: [{ id: "a", change: "removed" }],
  });
  expect(await call(a, "klein_get_outline", { doc: "hello.klein#a" })).toEqual(["not-found"]);
});

test("merge: conflicts come back in the result, prefer settles them, and the merge is one revert", async () => {
  await apply(a, "hello.klein", [{ op: "branch", name: "v2" }]);
  await apply(a, "hello.klein#v2", [set("n_card", { w: 120, h: 40 })]);
  await apply(b, "hello.klein", [set("n_card", { w: 90 })]);
  const merged = await apply(b, "hello.klein", [{ op: "merge", branch: "v2" }]);
  expect(merged).toMatchObject({
    applied: true,
    conflicts: [{ id: "n_card", cell: "p/w", ours: 90, theirs: 120, kept: "ours" }],
  });
  expect(await nodes(b, "hello.klein")).toMatchObject({ w: 90, h: 40 });
  expect(JSON.parse(disk()).nodes.find((n: Answer) => n.id === "n_card").props).toMatchObject({ h: 40 });
  expect(await call(b, "klein_revert", { doc: "hello.klein", steps: 1 })).toMatchObject({
    reverted: [{ label: "Undo: Merge v2" }],
  });
  expect(await nodes(b, "hello.klein")).toEqual({ w: 90 });
  const dry = await apply(b, "hello.klein", [{ op: "merge", branch: "v2", prefer: "theirs" }], {
    dry_run: true,
  });
  expect(dry).toMatchObject({ applied: false, conflicts: [{ kept: "theirs" }] });
  expect(await nodes(b, "hello.klein")).toEqual({ w: 90 });
  // cherry-picking a revision the branch does not have
  expect(await apply(b, "hello.klein", [{ op: "merge", branch: "v2", pick: [99] }])).toEqual(["bad-value"]);
});

test("personas, leases and scripts apply on a branch as on main", async () => {
  const reviewer = { ...a, persona: PERSONAS.reviewer as Persona };
  await apply(a, "hello.klein", [{ op: "branch", name: "r" }]);
  expect(await apply(reviewer, "hello.klein#r", [set("n_card", { w: 5 })])).toEqual(["not-allowed"]);
  await apply(a, "hello.klein#r", [set("n_card", { w: 5 })]);
  // a reviewer's merge would change a rect
  expect(await apply(reviewer, "hello.klein", [{ op: "merge", branch: "r" }])).toEqual(["not-allowed"]);
  expect(await apply(reviewer, "hello.klein", [{ op: "branch", name: "r", remove: true }])).toEqual([
    "not-allowed",
  ]);
  // leases are per document and branch: a frame held on main does not hold the branch's
  expect(await apply(b, "hello.klein", [{ op: "claim", id: "n_home" }])).toMatchObject({ applied: true });
  expect(await apply(a, "hello.klein#r", [set("n_card", { w: 6 })])).toMatchObject({ applied: true });
  expect(await apply(a, "hello.klein", [set("n_card", { w: 6 })])).toEqual(["locked"]);
  expect(await apply(a, "hello.klein", [{ op: "merge", branch: "r" }])).toEqual(["locked"]);
  expect(await apply(b, "hello.klein#r", [{ op: "claim", id: "n_home" }])).toMatchObject({ applied: true });
  expect(await apply(a, "hello.klein#r", [set("n_card", { w: 7 })])).toEqual(["locked"]);
  expect(await call(a, "klein_revert", { doc: "hello.klein#r", steps: 1 })).toEqual(["locked"]);
  // a script runs on the branch's document
  const src = 'emit({ op: "create", kind: "rect", name: "S", at: { parent: snapshot.id } })';
  expect(await apply(b, "hello.klein#r", [{ op: "script", id: "n_home", src }])).toMatchObject({
    summary: { created: 1 },
  });
  const outline = async (doc: string) =>
    (await call(b, "klein_get_outline", { doc, depth: 3 })).nodes.map((n: Answer) => n.name);
  expect(await outline("hello.klein#r")).toContain("S");
  expect(await outline("hello.klein")).not.toContain("S");
});

test("a branch's commits, its making and its removal are told to the workspace's watchers", async () => {
  const told: WatchEvent[] = [];
  a.workspace.watch((e) => told.push(e));
  await apply(a, "hello.klein", [{ op: "branch", name: "w" }]);
  await apply(a, "hello.klein#w", [set("n_card", { w: 3 })]);
  await apply(a, "hello.klein", [{ op: "branch", name: "w", remove: true }]);
  expect(told.filter((e) => "branch" in e)).toEqual([
    { path: join(root, "hello.klein"), branch: "w" },
    { path: join(root, "hello.klein"), branch: "w" },
    { path: join(root, "hello.klein"), branch: "w" },
  ]);
});

test("removing a branch with work in it is a destructive change: leases, approvals and staleness hold", async () => {
  const strict = (policy: "deny" | "ask") => ({
    ...(PERSONAS.full as Persona),
    approvals: { ...(PERSONAS.full as Persona).approvals, delete: policy },
  });
  const remove = (as: Ctx) => apply(as, "hello.klein", [{ op: "branch", name: "v", remove: true }]);
  await apply(a, "hello.klein", [{ op: "branch", name: "v" }]);
  // an empty branch holds no work: nothing to ask about
  expect(await remove({ ...a, persona: strict("deny") })).toMatchObject({ applied: true });
  await apply(a, "hello.klein", [{ op: "branch", name: "v" }]);
  // only its own work: no one else's is lost, and it could undo each change without asking
  await apply(a, "hello.klein#v", [set("n_card", { w: 4 })]);
  expect(await remove({ ...a, persona: strict("deny") })).toMatchObject({ applied: true });
  await apply(a, "hello.klein", [{ op: "branch", name: "v" }]);
  await apply(b, "hello.klein#v", [set("n_card", { w: 5 })]);
  expect(await remove({ ...a, persona: strict("deny") })).toEqual(["not-allowed"]);
  // asked at the editor: refused, or still waiting
  const asking = (verdict: Verdict, meanwhile = async () => {}): Ctx => ({
    ...a,
    persona: strict("ask"),
    editor: {
      show: async () => ({ opened: false, attached: true }),
      state: () => undefined,
      approve: async (_real, ask) => {
        expect(ask.lines).toEqual(["Delete branch v and its 1 change"]);
        await meanwhile();
        return verdict;
      },
    },
  });
  expect(await remove(asking("denied"))).toEqual(["approval-denied"]);
  expect(await remove(asking("pending"))).toEqual(["approval-pending"]);
  // the branch moved on while the person decided: what they allowed is not what would go
  const moved = asking("allowed", async () => {
    await apply(b, "hello.klein#v", [set("n_card", { w: 6 })]);
  });
  expect(await remove(moved)).toEqual(["approval-stale"]);
  // another connection's lease on the branch holds it; one's own does not, and goes with the branch
  expect(await apply(b, "hello.klein#v", [{ op: "claim", id: "n_home" }])).toMatchObject({ applied: true });
  expect(await remove(a)).toEqual(["locked"]);
  expect(await call(a, "klein_get_outline", { doc: "hello.klein#v" })).not.toEqual(["not-found"]);
  expect(await remove(b)).toMatchObject({ applied: true, changes: [{ change: "removed" }] });
  expect(a.workspace.leases.has(join(root, "hello.klein#v"))).toBe(false);
});

test("removing a branch that holds only the caller's own work asks nobody (M18 bench)", async () => {
  // brief 4 branched to draw a before still and changed one variable there. Removing its own branch asked the
  // person; its client, run with nobody at it, closed the question, and the answer said the person refused
  const asks: Ctx = { ...a, client: {} };
  const remove = () => apply(asks, "hello.klein", [{ op: "branch", name: "before", remove: true }]);
  await apply(a, "hello.klein", [{ op: "branch", name: "before" }]);
  await apply(a, "hello.klein#before", [set("n_card", { w: 5 })]);
  await call(a, "klein_revert", { doc: "hello.klein#before", steps: 1 });
  expect(await remove()).toMatchObject({ applied: true, changes: [{ change: "removed" }] });
  // a change of someone else's on it is asked about, as before
  await apply(a, "hello.klein", [{ op: "branch", name: "before" }]);
  await apply(a, "hello.klein#before", [set("n_card", { w: 5 })]);
  await apply(b, "hello.klein#before", [set("n_title", { content: "Hi" })]);
  expect(await remove()).toEqual(["approval-pending"]);
});

test("a merge that deletes a page asks as any delete of a page does", async () => {
  await apply(a, "hello.klein", [{ op: "create", kind: "page", name: "Spare", at: { parent: "doc" } }]);
  await apply(a, "hello.klein", [{ op: "branch", name: "trim" }]);
  const spare = (await call(a, "klein_get_outline", { doc: "hello.klein", depth: 1 })).nodes.find(
    (n: Answer) => n.name === "Spare",
  ).id;
  await apply(a, "hello.klein#trim", [{ op: "delete", id: spare }]);
  const deny = {
    ...b,
    persona: {
      ...(PERSONAS.full as Persona),
      approvals: { ...(PERSONAS.full as Persona).approvals, delete: "deny" },
    },
  } as Ctx;
  expect(await apply(deny, "hello.klein", [{ op: "merge", branch: "trim" }])).toEqual(["not-allowed"]);
  expect(await apply(b, "hello.klein", [{ op: "merge", branch: "trim" }])).toMatchObject({
    summary: { deleted: 1 },
  });
});

test("a yes to removing one branch is no yes for another made again under its name, fork and rev", async () => {
  // an editor that keeps the person's answers by key, as the editor server does for a late answer
  const yes = new Set<string>();
  const asked: string[] = [];
  const person: Ctx = {
    ...a,
    editor: {
      show: async () => ({ opened: false, attached: true }),
      state: () => undefined,
      approve: async (_real, ask) => {
        asked.push(ask.key);
        return yes.has(ask.key) ? "allowed" : "pending";
      },
    },
  };
  const make = async () => {
    await apply(a, "hello.klein", [{ op: "branch", name: "v" }]);
    await apply(b, "hello.klein#v", [set("n_card", { w: 5 })]);
  };
  const remove = () => apply(person, "hello.klein", [{ op: "branch", name: "v", remove: true }]);
  await make();
  expect(await remove()).toEqual(["approval-pending"]);
  yes.add(asked.at(-1) as string);
  expect(await remove()).toMatchObject({ applied: true });
  await make();
  expect(await remove()).toEqual(["approval-pending"]);
  expect(new Set(asked).size).toBe(2);
});
