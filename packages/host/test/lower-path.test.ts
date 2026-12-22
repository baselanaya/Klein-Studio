import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Id } from "@klein/core";
import { type Ctx, callTool } from "../src/tools.ts";
import { openWorkspace } from "../src/workspace.ts";

let root: string;
let ctx: Ctx;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "klein-paths-")));
  cpSync("fixtures/hello.klein", join(root, "hello.klein"));
  mkdirSync(join(root, ".git"));
  ctx = {
    actor: { kind: "agent", id: "a" },
    roots: [root],
    workspace: openWorkspace({ journalDir: join(root, ".git/j") }),
  };
});
afterEach(() => rmSync(root, { recursive: true }));

const doc = "hello.klein";
const board = (shapes: Record<string, unknown>[]) => [
  {
    op: "create",
    ref: "$b",
    kind: "frame",
    at: { parent: "n_home" },
    props: { w: 100, h: 100, absolute: true },
  },
  ...shapes.map(({ kind = "rect", ...props }, i) => ({
    op: "create",
    ref: `$s${i}`,
    kind,
    at: { parent: "$b" },
    props,
  })),
];
const apply = async (ops: unknown[]) => {
  const r = await callTool(ctx, "klein_apply", { doc, label: "t", ops });
  if ("problems" in r) return { problems: r.problems.map((p) => [p.op_index, p.path, p.message]) };
  return r.structured as { refs: Record<string, string>; warnings?: string[] };
};
const node = (id: string) => ctx.workspace.use(join(root, doc)).session.doc.nodes.get(id as Id);

test("boolean: two shapes become one path in the top one's place, with the first one's look; the shapes go", async () => {
  const fill = [{ kind: "solid", color: "#FF0000" }];
  const r = await apply([
    ...board([
      { x: 0, y: 0, w: 20, h: 20, fills: fill },
      { kind: "ellipse", x: 10, y: 10, w: 20, h: 20 },
    ]),
    { op: "boolean", ref: "$u", ids: ["$s0", "$s1"], operation: "union" },
  ]);
  if ("problems" in r) throw new Error(JSON.stringify(r.problems));
  const u = node(r.refs.$u as string);
  expect(u).toMatchObject({ kind: "path", name: "rect", props: { x: 0, y: 0, w: 30, h: 30, fills: fill } });
  expect(node(r.refs.$s0 as string)).toBeUndefined();
  expect(node(r.refs.$s1 as string)).toBeUndefined();
});

test("two booleans with no ref of their own in one call both apply", async () => {
  const r = await apply([
    ...board([
      { x: 0, y: 0, w: 20, h: 20 },
      { x: 10, y: 0, w: 20, h: 20 },
      { x: 50, y: 0, w: 20, h: 20 },
      { x: 60, y: 0, w: 20, h: 20 },
    ]),
    { op: "boolean", ids: ["$s0", "$s1"], operation: "union" },
    { op: "boolean", ids: ["$s2", "$s3"], operation: "union" },
  ]);
  if ("problems" in r) throw new Error(JSON.stringify(r.problems));
  const kids = [...ctx.workspace.use(join(root, doc)).session.doc.nodes.values()].filter(
    (n) => n.parent === r.refs.$b,
  );
  expect(kids.map((n) => n.kind)).toEqual(["path", "path"]);
});

test("outline and flatten; problems name the op and leave nothing applied", async () => {
  const stroke = [{ kind: "solid", color: "#00FF00" }];
  const r = await apply([
    ...board([
      {
        x: 10,
        y: 10,
        w: 20,
        h: 20,
        strokes: stroke,
        strokeWidth: 4,
        fills: [{ kind: "solid", color: "#000000" }],
      },
    ]),
    { op: "outline", ref: "$o", id: "$s0" },
    { op: "flatten", ref: "$f", id: "$s0" },
  ]);
  if ("problems" in r) throw new Error(JSON.stringify(r.problems));
  expect(node(r.refs.$o as string)).toMatchObject({
    kind: "path",
    props: { fills: stroke, strokes: [], x: 8, y: 8, w: 24, h: 24 },
  });
  expect(node(r.refs.$f as string)).toMatchObject({ kind: "path", props: { x: 10, y: 10, w: 20, h: 20 } });

  const before = node("n_home");
  const bad = await apply([
    ...board([
      { x: 0, y: 0, w: 10, h: 10 },
      { x: 50, y: 50, w: 10, h: 10 },
    ]),
    { op: "boolean", ids: ["$s0", "$s1"], operation: "intersect" },
    { op: "boolean", ids: ["$s0"], operation: "union" },
    { op: "boolean", ids: ["$s0", "n_title"], operation: "nope" },
    { op: "outline", id: "$s0" },
    { op: "flatten", id: "$b" },
  ]);
  expect("problems" in bad && bad.problems.map(([i, path]) => [i, path])).toEqual([
    [3, "op"],
    [4, "ids"],
    [5, "operation"],
    [6, "id"],
    [7, "id"],
  ]);
  expect(node("n_home")).toBe(before);
});
