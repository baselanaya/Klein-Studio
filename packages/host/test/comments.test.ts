import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Actor } from "@klein/core";
import { type Ctx, callTool } from "../src/tools.ts";
import { openWorkspace } from "../src/workspace.ts";

let root: string;
let reviewer: Ctx;
let fixer: Ctx;
const actor = (name: string): Actor => ({ kind: "agent", id: `agent:${name}:1`, name });
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "klein-comments-")));
  cpSync("fixtures/hello.klein", join(root, "hello.klein"));
  mkdirSync(join(root, ".git"));
  const workspace = openWorkspace({ journalDir: join(root, ".git/j") });
  reviewer = { actor: actor("reviewer"), roots: [root], workspace };
  fixer = { actor: actor("fixer"), roots: [root], workspace };
});
afterEach(() => rmSync(root, { recursive: true }));

const doc = "hello.klein";
async function call(as: Ctx, name: string, args: Record<string, unknown>) {
  const r = await callTool(as, name, { doc, ...args });
  if ("problems" in r) throw new Error(`${name}: ${JSON.stringify(r.problems)}`);
  // biome-ignore lint/suspicious/noExplicitAny: tests read the answers freely
  return r.structured as any;
}
const open = { kind: "comment", prop: { name: "resolved", equals: false } };

test("one agent leaves a comment on a node; another finds it, fixes the node and resolves it", async () => {
  await call(reviewer, "klein_apply", {
    label: "Ask for a red card",
    ops: [
      {
        op: "create",
        kind: "comment",
        at: { parent: "doc" },
        props: { text: "The card should be red", on: "n_card" },
      },
    ],
  });

  const outline = await call(fixer, "klein_get_outline", {});
  expect(outline.comments).toBe(1);
  expect(outline.nodes.map((n: { kind: string }) => n.kind)).not.toContain("comment");

  const found = await call(fixer, "klein_find_nodes", { where: open });
  expect(found.matches).toHaveLength(1);
  const id = found.matches[0].id;
  expect((await call(fixer, "klein_find_nodes", { where: { text: "should be red" } })).matches).toHaveLength(
    1,
  );
  const [comment] = (await call(fixer, "klein_get_nodes", { ids: [id] })).nodes;
  expect(comment.props).toEqual({ text: "The card should be red", on: "n_card", author: "reviewer" });

  await call(fixer, "klein_apply", {
    label: "Make the card red",
    ops: [
      { op: "set", id: comment.props.on, props: { fills: [{ kind: "solid", color: "#FF0000" }] } },
      { op: "set", id, props: { resolved: true } },
    ],
  });
  expect((await call(fixer, "klein_find_nodes", { where: open })).matches).toEqual([]);
  expect((await call(fixer, "klein_get_outline", {})).comments).toBeUndefined();
  const [resolved] = (await call(reviewer, "klein_get_nodes", { ids: [id] })).nodes;
  expect(resolved.props).toMatchObject({ resolved: true, author: "reviewer" });

  // in the file, in the lane, and undone like any write
  expect(readFileSync(join(root, doc), "utf8")).toContain('"kind":"comment"');
  const { entries } = await call(reviewer, "klein_get_history", {});
  expect(entries.map((e: { label: string; actor: { name: string } }) => [e.label, e.actor.name])).toEqual([
    ["Make the card red", "fixer"],
    ["Ask for a red card", "reviewer"],
  ]);
  await call(fixer, "klein_revert", { steps: 1 });
  expect((await call(reviewer, "klein_find_nodes", { where: open })).matches).toHaveLength(1);
});

test("an agent cannot sign a comment as someone else", async () => {
  const r = await callTool(reviewer, "klein_apply", {
    doc,
    label: "Forge",
    ops: [
      {
        op: "create",
        kind: "comment",
        at: { parent: "doc" },
        props: { text: "ok", on: "n_card", author: "You" },
      },
    ],
  });
  expect("problems" in r && r.problems.map((p) => [p.code, p.path])).toEqual([["protected", "props.author"]]);
});

test("exports and code leave comments out", async () => {
  const before = await call(fixer, "klein_export", { target: "n_home", format: "html", save_as: "before" });
  await call(reviewer, "klein_apply", {
    label: "Note",
    ops: [
      {
        op: "create",
        kind: "comment",
        at: { parent: "doc" },
        props: { text: "<b>secret</b>", on: "n_home" },
      },
    ],
  });
  const after = await call(fixer, "klein_export", { target: "n_home", format: "html", save_as: "after" });
  expect(after.files).toEqual(before.files);
  for (const f of readdirSync(join(root, "klein-out/after")))
    expect(readFileSync(join(root, "klein-out/after", f), "utf8")).toBe(
      readFileSync(join(root, "klein-out/before", f), "utf8"),
    );
  const check = await call(fixer, "klein_check", { target: "n_home" });
  expect(JSON.stringify(check)).not.toContain("secret");
});
