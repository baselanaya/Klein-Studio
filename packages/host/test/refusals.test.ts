// M18 Task 2: the refusals the M17 benchmark's agents met, by shape. Each is either no longer refused, or
// refused with a hint that names the next thing to do.
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PROPS } from "@klein/core";
import { type Ctx, callTool, schemaOf, type ToolProblem } from "../src/tools.ts";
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

test("a second script in one call is one problem at it, whose hint says how to send it (M19)", async () => {
  const frame = await first({ kind: "frame" });
  const script = { op: "script", id: frame, src: "return []" };
  const problems = await refused(
    "klein_apply",
    apply([script, { op: "set", id: frame, props: { opacity: 1 } }, script]),
  );
  expect(problems).toMatchObject([
    { op_index: 2, code: "bad-value", message: "a call holds at most one script" },
  ]);
  expect(problems[0]?.hint).toMatch(/one script on a node that holds both/);
});

test("a block that ends where it starts: the hint says how to make a jump (M18 bench)", async () => {
  // brief 3 wanted a cut at one moment, t0 = t1, and was told about property types
  const [p] = await refused(
    "klein_apply",
    apply([
      { op: "create", ref: "$s", kind: "scene", at: { parent: "doc" }, props: { duration: 8, fps: 50 } },
      { op: "create", ref: "$r", kind: "rect", at: { parent: "$s" } },
      {
        op: "create",
        kind: "block",
        at: { parent: "$s" },
        props: { target: "$r", prop: "opacity", from: 1, to: 0, t0: 6.8, t1: 6.8 },
      },
    ]),
  );
  expect(p?.message).toMatch(/t1 must be more than t0/);
  expect(p?.hint).toMatch(/one frame after it starts/);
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
  const [p] = await refused(
    "klein_apply",
    apply([{ op: "icon", name: "waves-diagonal", at: { parent: frame } }]),
  );
  expect(p?.message).toMatch(/no Lucide icon "waves-diagonal"; close: /);
  // through a tool: the benchmark's client, as many, reads no resources
  expect(p?.hint).toMatch(/klein_get_schema \{"topic":"icons:<word>"\}/);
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

// M18 Task 4: the answers an agent reads again on every later turn
test("klein_get_schema: each property's type is one line, and the notes come once per connection", async () => {
  const first = await call("klein_get_schema", { kinds: ["frame", "text"], topic: "ops" });
  const frame = first.kinds[0].props;
  expect(frame.x).toBe("number");
  expect(frame.opacity).toBe("number 0..1");
  expect(frame.w).toBe('number >=0 | "hug" | "fill"');
  expect(frame.layout).toBe('"none" | "row" | "column"');
  expect(frame.padding).toBe("[number >=0, number >=0, number >=0, number >=0]");
  expect(frame.effectStyle).toBe("id");
  // a long definition is named once, and every name used is there
  expect(first.defs[frame.fills]).toMatch(/^\(\{ kind: "solid", color: colour \} \| /);
  for (const type of Object.values({ ...frame, ...first.kinds[1].props }) as string[])
    for (const [name] of type.matchAll(/\bd\d+\b/g)) expect(Object.keys(first.defs)).toContain(name);
  // every property the kind has is listed
  expect(Object.keys(frame).sort()).toEqual(Object.keys(PROPS.frame.shape).sort());
  expect(first.notes.length).toBeGreaterThan(5);
  const again = await call("klein_get_schema", { kinds: ["rect"] });
  expect(again.notes).toEqual([
    "The notes of your earlier klein_get_schema calls still hold; klein://docs has them all.",
  ]);
  // another connection is told them
  const other = { ...ctx, actor: { kind: "agent" as const, id: "b", name: "b" } };
  const theirs = await callTool(other, "klein_get_schema", { kinds: ["rect"] });
  expect("problems" in theirs ? [] : (theirs.structured.notes as string[]).length).toBeGreaterThan(5);
});

test("klein_get_schema: every kind's shorthand is under 70 % of its JSON Schema", async () => {
  for (const kind of Object.keys(PROPS)) {
    const r = await call("klein_get_schema", { kinds: [kind] });
    const before = schemaOf([kind]);
    const size = (x: { kinds: unknown; defs: unknown }) => JSON.stringify([x.kinds, x.defs]).length;
    if (size(before) > 600) expect(size(r) / size(before), kind).toBeLessThan(0.7);
    expect(JSON.stringify(r), kind).not.toMatch(/\bany\b.*\bany\b.*\bany\b.*\bany\b/);
  }
});

test("klein_get_schema: a name that is not a kind is answered with where it lives", async () => {
  const r = await call("klein_get_schema", { kinds: ["component", "icon"] });
  expect(r.kinds).toEqual([]);
  expect(r.notes.join("\n")).toMatch(/component is not a kind: a component is a frame with component: true/);
  expect(r.notes.join("\n")).toMatch(/icon is not a kind/);
  const mixed = await call("klein_get_schema", { kinds: ["rect", "nonsense"] });
  expect(mixed.notes[0]).toMatch(/^No such kind: nonsense/);
  const [p] = await refused("klein_get_schema", { kinds: ["nonsense"] });
  expect(p?.message).toMatch(/no such kind: nonsense/);
});

test("klein_apply lists an issue once per connection and counts it after; a first klein_check lists it", async () => {
  const frame = await first({ kind: "frame" });
  const made = await call(
    "klein_apply",
    apply([
      {
        op: "create",
        ref: "$box",
        kind: "frame",
        name: "Box",
        at: { parent: frame },
        props: { w: 40, h: 40, layout: "none" }, // a clip would hide the overflow (M19)
      },
      {
        op: "create",
        ref: "$big",
        kind: "rect",
        name: "Big",
        at: { parent: "$box" },
        props: { w: 400, h: 400 },
      },
    ]),
  );
  const mine = (r: { issues: { id: string }[] }) =>
    r.issues.filter((i) => Object.values(made.refs).includes(i.id));
  expect(mine(made).length).toBeGreaterThan(0);
  const given = made.issues.length;
  const next = await call("klein_apply", apply([{ op: "set", id: made.refs.$box, props: { opacity: 0.9 } }]));
  expect(mine(next)).toEqual([]);
  expect(next.issues_repeated).toBeGreaterThanOrEqual(given);
  const page = await first({ kind: "page" });
  const checked = await call("klein_check", { doc, target: page });
  expect(JSON.stringify(checked)).toContain(made.refs.$big);
});

test("klein_get_history answers with the 20 newest by default, in under 800 tokens", async () => {
  const text = await first({ kind: "text" });
  for (let i = 0; i < 30; i++)
    await call("klein_apply", {
      doc,
      label: `Edit number ${i}`,
      ops: [{ op: "set", id: text, props: { opacity: 0.5 + (i % 2) / 4 } }],
    });
  const r = await call("klein_get_history", { doc });
  expect(r.entries ?? r.transactions ?? r.history).toHaveLength(20);
  expect(r.has_more).toBe(true);
  expect(Buffer.byteLength(JSON.stringify(r)) / 3).toBeLessThan(800);
  expect((await call("klein_get_history", { doc, limit: 50 })).total).toBe(30);
});

// M19: the M18 benchmark's component refusals, briefs 1, 2 and 4
const solid = (color: string) => [{ kind: "solid", color }];
test("a variant shows a nested instance in another of its variants and reaches inside it, in one call (brief 1)", async () => {
  const frame = await first({ kind: "frame" });
  const made = await call(
    "klein_apply",
    apply([
      {
        op: "create",
        ref: "$btn",
        kind: "frame",
        at: { parent: frame },
        props: { component: true, fills: solid("#0F5753"), axes: { kind: ["primary", "inverse"] } },
      },
      { op: "set", id: "$btn@kind=inverse", props: { fills: solid("#FFFFFF") } },
      { op: "create", ref: "$line", kind: "frame", at: { parent: frame }, props: { component: true } },
      {
        op: "create",
        ref: "$dot",
        kind: "ellipse",
        at: { parent: "$line" },
        props: { w: 8, h: 8, fills: solid("#BFDFD9") },
      },
      {
        op: "create",
        ref: "$card",
        kind: "frame",
        name: "Pricing card",
        at: { parent: frame },
        props: { component: true, axes: { tone: ["default", "featured"] } },
      },
      { op: "create", ref: "$cta", kind: "instance", at: { parent: "$card" }, props: { component: "$btn" } },
      { op: "create", ref: "$l1", kind: "instance", at: { parent: "$card" }, props: { component: "$line" } },
      { op: "set", id: "$card@tone=featured/$cta", props: { variant: { kind: "inverse" } } },
      { op: "set", id: "$card@tone=featured/$l1/$dot", props: { fills: solid("#FFFFFF") } },
      {
        op: "create",
        ref: "$best",
        kind: "instance",
        at: { parent: frame },
        props: { component: "$card", variant: { tone: "featured" } },
      },
    ]),
  );
  const { $best, $cta, $l1, $dot } = made.refs;
  const read = await call("klein_get_nodes", {
    doc,
    ids: [`${$best}/${$cta}`, `${$best}/${$l1}/${$dot}`],
    resolved: true,
    props: ["fills"],
  });
  expect(read.nodes.map((n: { props: { fills: { color: string }[] } }) => n.props.fills[0]?.color)).toEqual([
    "#FFFFFF",
    "#FFFFFF",
  ]);
});

test("a variant's address that holds nothing: the hint gives the @ form that works, through a nested instance too", async () => {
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
    apply([{ op: "set", id: `${made.refs.$c}@size=l/${frame}`, props: { w: 4 } }]),
  );
  expect(p?.message).toMatch(/holds nothing at/);
  expect(p?.hint).toMatch(/<component id>@<axis>=<value>\/<instance id>\/<layer id>/);
  expect(p?.hint).not.toMatch(/#/);
});

test("a frame's layer addressed through the frame: the hint says to set it by its own id", async () => {
  const frame = await first({ kind: "frame" });
  const [p] = await refused("klein_apply", apply([{ op: "set", id: `${frame}/x`, props: { w: 4 } }]));
  expect(p?.message).toMatch(/is a frame, not an instance/);
  expect(p?.hint).toMatch(/by its own id/);
});
