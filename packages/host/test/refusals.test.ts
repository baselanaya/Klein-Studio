// M18 Task 2: the refusals the M17 benchmark's agents met, by shape. Each is either no longer refused, or
// refused with a hint that names the next thing to do.
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Ctx, callTool, type ToolProblem } from "../src/tools.ts";
import { openWorkspace } from "../src/workspace.ts";

let root: string;
let state: string;
let ctx: Ctx;
const doc = "landing.klein";
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "klein-refusals-")));
  state = realpathSync(mkdtempSync(join(tmpdir(), "klein-refusals-state-")));
  cpSync("packages/host/templates/landing.klein", join(root, doc));
  mkdirSync(join(root, ".git"));
  ctx = {
    actor: { kind: "agent", id: "a", name: "a" },
    roots: [root],
    workspace: openWorkspace({ journalDir: join(state, "journal") }),
  };
});
afterEach(() => {
  rmSync(root, { recursive: true });
  rmSync(state, { recursive: true });
});

// biome-ignore lint/suspicious/noExplicitAny: tests read the answers freely
const call = async (name: string, args: Record<string, unknown>): Promise<any> => {
  const r = await callTool(ctx, name, args);
  if ("problems" in r) throw new Error(`${name}: ${JSON.stringify(r.problems)}`);
  return r.structured;
};
const refused = async (name: string, args: Record<string, unknown>): Promise<ToolProblem[]> => {
  const r = await callTool(ctx, name, args);
  if (!("problems" in r)) throw new Error(`${name} was not refused`);
  return r.problems;
};
const apply = (ops: unknown[]) => ({ doc, label: "Try", ops });
const first = async (where: Record<string, unknown>) =>
  (await call("klein_find_nodes", { doc, where, limit: 1 })).matches[0].id as string;

test("text that starts with $ is text, in a content and in an instance's property", async () => {
  const frame = await first({ kind: "frame" });
  const made = await call(
    "klein_apply",
    apply([
      {
        op: "create",
        ref: "$card",
        kind: "frame",
        name: "Price",
        at: { parent: frame },
        props: { component: true },
      },
      {
        op: "create",
        ref: "$label",
        kind: "text",
        at: { parent: "$card" },
        props: { content: "$9 a month" },
      },
      { op: "set", id: "$card", props: { properties: { price: { type: "text", node: "$label" } } } },
      {
        op: "create",
        ref: "$use",
        kind: "instance",
        at: { parent: frame },
        props: { component: "$card", properties: { price: "$0" } },
      },
    ]),
  );
  const read = await call("klein_get_nodes", { doc, ids: [made.refs.$use, made.refs.$label] });
  expect(read.nodes[0].props.properties).toEqual({ price: "$0" });
  expect(read.nodes[1].props.content).toBe("$9 a month");
});

test("a property value that names a ref of the batch is still that node", async () => {
  const frame = await first({ kind: "frame" });
  const part = (ref: string) => ({
    op: "create",
    ref,
    kind: "frame",
    at: { parent: frame },
    props: { component: true },
  });
  const made = await call(
    "klein_apply",
    apply([
      part("$a"),
      part("$b"),
      part("$card"),
      { op: "create", ref: "$slot", kind: "instance", at: { parent: "$card" }, props: { component: "$a" } },
      { op: "set", id: "$card", props: { properties: { glyph: { type: "swap", node: "$slot" } } } },
      {
        op: "create",
        ref: "$use",
        kind: "instance",
        at: { parent: frame },
        props: { component: "$card", properties: { glyph: "$b" } },
      },
    ]),
  );
  const read = await call("klein_get_nodes", { doc, ids: [made.refs.$use] });
  expect(read.nodes[0].props.properties).toEqual({ glyph: made.refs.$b });
});

test("a $ref nobody made, where a node is named, says what a ref is", async () => {
  const [p] = await refused("klein_apply", apply([{ op: "set", id: "$nobody", props: { opacity: 1 } }]));
  expect(p).toMatchObject({ code: "unknown-node", op_index: 0 });
  expect(p?.hint).toMatch(/earlier in this call/);
});

test("a script beside other ops: send it alone", async () => {
  const frame = await first({ kind: "frame" });
  const [p] = await refused(
    "klein_apply",
    apply([
      { op: "script", id: frame, src: "return []" },
      { op: "set", id: frame, props: { opacity: 1 } },
    ]),
  );
  expect(p?.message).toMatch(/a call of its own/);
  expect(p?.hint).toMatch(/alone in one klein_apply/);
});

test("a stagger with prop and no to, on layers with no value of their own, is one problem that asks for to", async () => {
  const root = (await call("klein_get_outline", { doc, depth: 0 })).nodes[0].id as string;
  const rect = (ref: string) => ({
    op: "create",
    ref,
    kind: "rect",
    at: { parent: "$s" },
    props: { w: 8, h: 8 },
  });
  const problems = await refused(
    "klein_apply",
    apply([
      {
        op: "create",
        ref: "$s",
        kind: "scene",
        at: { parent: root },
        props: { w: 400, h: 300, duration: 2 },
      },
      rect("$a"),
      rect("$b"),
      rect("$c"),
      { op: "stagger", targets: ["$a", "$b", "$c"], prop: "scale", from: 0.8 },
    ]),
  );
  expect(problems, JSON.stringify(problems)).toHaveLength(1);
  expect(problems[0]).toMatchObject({ op_index: 4, path: "to" });
  expect(problems[0]?.message).toMatch(/give to/);
});

test("an unknown icon: the hint names the icon search, not $ref", async () => {
  const frame = await first({ kind: "frame" });
  const [p] = await refused("klein_apply", apply([{ op: "icon", name: "waves", at: { parent: frame } }]));
  expect(p?.message).toMatch(/no Lucide icon "waves"; close: /);
  expect(p?.hint).toMatch(/klein:\/\/icons\?q=/);
  expect(p?.hint).not.toMatch(/\$ref/);
});

test("a cursor from a call with other arguments: call again without it", async () => {
  // a cursor is a place in the list its call made; with a smaller depth the list is shorter than the place
  const [p] = await refused("klein_get_outline", { doc, depth: 1, cursor: "9999" });
  expect(p?.path).toBe("cursor");
  expect(p?.hint).toMatch(/no cursor/);
});

test("a variant that sets variant: the hint says where variant goes", async () => {
  const frame = await first({ kind: "frame" });
  const made = await call(
    "klein_apply",
    apply([
      {
        op: "create",
        ref: "$c",
        kind: "frame",
        at: { parent: frame },
        props: { component: true, axes: { size: ["s", "l"] } },
      },
    ]),
  );
  const [p] = await refused(
    "klein_apply",
    apply([{ op: "set", id: `${made.refs.$c}@size=l`, props: { variant: { size: "l" } } }]),
  );
  expect(p?.message).toMatch(/a variant cannot set variant/);
  expect(p?.hint).toMatch(/on the instance/);
});

test("one problem said by many ops is one entry with a count", async () => {
  const frame = await first({ kind: "frame" });
  const ops = Array.from({ length: 40 }, () => ({
    op: "create",
    kind: "rect",
    at: { parent: frame },
    props: { nope: 1 },
  }));
  const problems = await refused("klein_apply", apply(ops));
  expect(problems.length).toBeLessThan(40);
  expect(JSON.stringify(problems).length).toBeLessThan(40 * 120);
});

test("a script's ref: null means no ref", async () => {
  const frame = await first({ kind: "frame" });
  const src = `return [{ op: "create", ref: null, kind: "rect", at: { parent: snapshot.id }, props: { w: 4, h: 4 } }]`;
  const r = await call("klein_apply", apply([{ op: "script", id: frame, src }]));
  expect(r.summary.created).toBe(1);
});

test("an argument the schema refuses: the hint says what that argument takes", async () => {
  const frame = await first({ kind: "frame" });
  const [p] = await refused("klein_apply", {
    ...apply([{ op: "set", id: frame, props: { opacity: 1 } }]),
    render: { target: frame },
  });
  expect(p).toMatchObject({ code: "bad-value", path: "render" });
  expect(p?.hint).toMatch(/^render: Id or \$ref/);
  const [q] = await refused("klein_apply", { ...apply([{ op: "delete", id: frame }]), labell: "x" });
  expect(q?.hint).toMatch(/klein_apply takes: doc, label, ops/);
});
