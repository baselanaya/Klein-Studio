import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Actor } from "@klein/core";
import { type Ctx, callTool } from "../src/tools.ts";
import { openWorkspace } from "../src/workspace.ts";

let root: string;
let a: Ctx;
let b: Ctx;
const actor = (name: string): Actor => ({ kind: "agent", id: `agent:${name}:1`, name });
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "klein-leases-")));
  cpSync("fixtures/hello.klein", join(root, "hello.klein"));
  mkdirSync(join(root, ".git"));
  const workspace = openWorkspace({ journalDir: join(root, ".git/j") });
  a = { actor: actor("a"), roots: [root], workspace };
  b = { actor: actor("b"), roots: [root], workspace };
});
afterEach(() => rmSync(root, { recursive: true }));

const apply = async (as: Ctx, ops: unknown[], extra = {}) => {
  const r = await callTool(as, "klein_apply", { doc: "hello.klein", label: "x", ops, ...extra });
  return "problems" in r ? r.problems.map((p) => p.code) : r.structured;
};
const frame = (ref: string, parent: string) => ({ op: "create", ref, kind: "frame", at: { parent } });

test("a claim is on an existing frame, in a call of its own", async () => {
  expect(await apply(a, [{ op: "claim", id: "n_card" }])).toEqual(["bad-value"]);
  expect(await apply(a, [{ op: "claim", id: "nope" }])).toEqual(["unknown-node"]);
  expect(await apply(a, [{ op: "claim" }])).toEqual(["bad-value"]);
  expect(await apply(a, [{ op: "claim", id: "n_home" }, frame("$f", "p1")])).toEqual(["bad-value"]);
});

test("a claim inside or around another connection's claim is refused; one's own nest", async () => {
  const made = (await apply(a, [frame("$outer", "p1"), frame("$inner", "$outer")])) as {
    refs: Record<string, string>;
  };
  const { $outer, $inner } = made.refs;
  expect(await apply(a, [{ op: "claim", id: $inner }])).toMatchObject({ applied: true });
  expect(await apply(b, [{ op: "claim", id: $outer }])).toEqual(["locked"]);
  expect(await apply(a, [{ op: "claim", id: $outer }])).toMatchObject({ applied: true });
  expect(await apply(b, [{ op: "release", id: $outer }])).toEqual(["locked"]);
  // a dry run checks and holds nothing
  expect(await apply(b, [{ op: "claim", id: "n_home" }], { dry_run: true })).toMatchObject({
    applied: false,
  });
  expect(await apply(a, [{ op: "set", id: "n_home", props: { gap: 4 } }])).toMatchObject({ applied: true });
  // releasing what nobody holds changes nothing
  expect(await apply(b, [{ op: "release", id: "n_home" }])).toMatchObject({ applied: true });
});

test("undo by steps is refused while another connection holds a lease on the document", async () => {
  expect(await apply(b, [{ op: "set", id: "n_card", props: { x: 5 } }])).toMatchObject({ applied: true });
  expect(await apply(a, [{ op: "claim", id: "n_home" }])).toMatchObject({ applied: true });
  const undo = await callTool(b, "klein_revert", { doc: "hello.klein", steps: 1 });
  expect("problems" in undo && undo.problems.map((p) => p.code)).toEqual(["locked"]);
  expect(await apply(a, [{ op: "release", id: "n_home" }])).toMatchObject({ applied: true });
  expect(await callTool(b, "klein_revert", { doc: "hello.klein", steps: 1 })).toMatchObject({
    structured: { reverted: [{ label: "Undo: x" }] },
  });
});
