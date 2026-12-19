import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, parse } from "@klein/core";
import { type Ctx, callTool } from "../src/tools.ts";
import { openWorkspace } from "../src/workspace.ts";

let root: string;
let outside: string;
let ctx: Ctx;
const actor: Actor = { kind: "agent", id: "a", name: "a" };
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "klein-markup-")));
  outside = realpathSync(mkdtempSync(join(tmpdir(), "klein-outside-")));
  cpSync("fixtures/hello.klein", join(root, "hello.klein"));
  mkdirSync(join(root, ".git"));
  ctx = { actor, roots: [root], workspace: openWorkspace({ journalDir: join(outside, "journal") }) };
});
afterEach(() => {
  rmSync(root, { recursive: true });
  rmSync(outside, { recursive: true });
});
const saved = () => {
  const r = parse(JSON.parse(readFileSync(join(root, "hello.klein"), "utf8")));
  if (!r.ok) throw new Error("bad file");
  return r.doc;
};
// biome-ignore lint/suspicious/noExplicitAny: tests read the answers freely
const apply = async (ops: unknown[]): Promise<any> => {
  const r = await callTool(ctx, "klein_apply", { doc: "hello.klein", label: "markup", ops });
  return "problems" in r ? r : r.structured;
};

test("a markup op adds the layers under at, the root as its ref, with warnings for what it left out", async () => {
  const r = await apply([
    {
      op: "markup",
      ref: "$card",
      at: { parent: "n_home" },
      jsx: `<div className="flex flex-col gap-2 p-4 bg-white rounded-lg wobble" onClick={go}>
        <h2 className="text-lg font-semibold">Title</h2>
        <p className="text-sm">Body with <strong>bold</strong> words</p>
      </div>`,
    },
    { op: "set", id: "$card", name: "Card" },
  ]);
  expect(r.problems).toBeUndefined();
  expect(Object.keys(r.refs)).toEqual(["$card"]); // the lowering's own refs are not returned
  expect(r.warnings).toEqual([
    "onClick is code or raw markup; it is left out",
    'the class "wobble" is not one Klein knows; skipped',
  ]);
  const doc = saved();
  const card = doc.nodes.get(r.refs.$card);
  expect(card).toMatchObject({ name: "Card", kind: "frame", parent: "n_home" });
  expect(card?.props).toMatchObject({ layout: "column", gap: 8, padding: [16, 16, 16, 16], radius: 8 });
  const kids = [...doc.nodes.values()].filter((n) => n.parent === card?.id);
  expect(kids.map((k) => k.props.content)).toEqual(["Title", "Body with bold words"]);
  expect(kids[1]?.props.runs).toEqual([{ start: 10, end: 14, weight: 700 }]);
});

test("a markup op that cannot be read applies nothing and its problem has its op_index", async () => {
  const r = await apply([
    { op: "create", kind: "rect", name: "before", at: { parent: "n_home" } },
    { op: "markup", at: { parent: "n_home" }, html: '<!DOCTYPE x [<!ENTITY a "b">]><p>&a;</p>' },
  ]);
  expect(r.problems).toEqual([
    expect.objectContaining({
      op_index: 1,
      path: "html",
      message: "a DOCTYPE with declarations or entities is refused",
    }),
  ]);
  expect([...saved().nodes.values()].some((n) => n.name === "before")).toBe(false);
});

test("two markup ops in one call make layers of their own", async () => {
  const r = await apply([
    { op: "markup", ref: "$a", at: { parent: "n_home" }, jsx: '<div className="flex"><span>a</span></div>' },
    {
      op: "markup",
      ref: "$b",
      at: { parent: "n_home" },
      html: '<div style="display:flex"><span>b</span></div>',
    },
  ]);
  expect(r.problems).toBeUndefined();
  const doc = saved();
  const texts = (id: string) =>
    [...doc.nodes.values()].filter((n) => n.parent === id).map((n) => n.props.content);
  expect(texts(r.refs.$a)).toEqual(["a"]);
  expect(texts(r.refs.$b)).toEqual(["b"]);
});
