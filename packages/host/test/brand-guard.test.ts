// M16 brand guard (v1-product.md §13.4): rules on the root, brand-* issues in an apply's answer, the lane's count,
// and a persona that denies them.
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { PERSONAS, type Persona, personaOf } from "../src/personas.ts";
import { type Ctx, callTool, TOOLS } from "../src/tools.ts";
import { openWorkspace } from "../src/workspace.ts";

let root: string;
let outside: string;
let ctx: Ctx;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "klein-brand-")));
  outside = realpathSync(mkdtempSync(join(tmpdir(), "klein-brand-journal-")));
  ctx = {
    actor: { kind: "agent", id: "a", name: "a" },
    roots: [root],
    workspace: openWorkspace({ journalDir: outside }),
  };
});
afterEach(() => {
  rmSync(root, { recursive: true });
  rmSync(outside, { recursive: true });
});

async function call(name: string, args: Record<string, unknown>, as = ctx) {
  const r = await callTool(as, name, args);
  if ("problems" in r) return { problems: r.problems };
  const checked = z.strictObject((TOOLS[name] as (typeof TOOLS)[string]).output).safeParse(r.structured);
  if (!checked.success) throw new Error(`${name} output: ${checked.error.message}`);
  // biome-ignore lint/suspicious/noExplicitAny: tests read the answers freely
  return r.structured as any;
}
async function ok(name: string, args: Record<string, unknown>, as = ctx) {
  const r = await call(name, args, as);
  if (r.problems) throw new Error(`${name}: ${JSON.stringify(r.problems)}`);
  return r;
}
const doc = "brand.klein";
const solid = (color: string) => [{ kind: "solid", color }];
const RULES = { palette: ["#FFFFFF", "#1F6F6B", "#0F2A33"], grid: 8, sizes: [16, 24], weights: [400, 700] };
const denying = (): Ctx => ({
  ...ctx,
  persona: {
    ...(PERSONAS.full as Persona),
    name: "careful",
    approvals: { delete: "ask", restore: "ask", brand: "deny" },
  },
});
const history = () => ctx.workspace.use(join(root, doc)).session.history();

async function setUp() {
  const { page } = await ok("klein_create_document", { doc });
  await ok("klein_apply", { doc, label: "Rules", ops: [{ op: "set", id: "doc", props: { brand: RULES } }] });
  const made = await ok("klein_apply", {
    doc,
    label: "Screen",
    ops: [
      {
        op: "create",
        ref: "$s",
        kind: "frame",
        name: "Screen",
        at: { parent: page },
        props: { w: 320, h: 480, fills: solid("#FFFFFF") },
      },
    ],
  });
  return made.refs.$s as string;
}
const brandCodes = (issues: { code: string }[]) =>
  issues.map((i) => i.code).filter((c) => c.startsWith("brand-"));

test("an apply that adds an off-palette colour gets brand-colour in its answer, and the lane's entry counts it", async () => {
  const screen = await setUp();
  expect(history().at(-1)?.brand).toBeUndefined();
  const r = await ok("klein_apply", {
    doc,
    label: "Add a red chip",
    ops: [
      {
        op: "create",
        ref: "$chip",
        kind: "rect",
        name: "Chip",
        at: { parent: screen },
        props: { x: 8, y: 8, w: 64, h: 32, fills: solid("#E0447C") },
      },
    ],
  });
  expect(brandCodes(r.issues)).toEqual(["brand-colour"]);
  expect(r.issues[0]).toMatchObject({
    code: "brand-colour",
    name: "Chip",
    hint: expect.stringContaining("palette"),
  });
  expect(history().at(-1)?.brand).toBe(1);
  // an edit that leaves the issue as it was adds none: counted as said before (M18), not counted in the lane again
  const chip = r.refs.$chip;
  const renamed = await ok("klein_apply", {
    doc,
    label: "Rename",
    ops: [{ op: "set", id: chip, name: "Red chip" }],
  });
  expect(brandCodes(renamed.issues)).toEqual([]);
  expect(renamed.issues_repeated).toBe(1);
  expect(history().at(-1)?.brand).toBeUndefined();
  // klein_check reports every code with its hint
  const checked = await ok("klein_check", { doc, target: screen });
  expect(brandCodes(checked.issues)).toEqual(["brand-colour"]);
});

test("with brand: deny the apply is refused with the issues listed, and the document is unchanged", async () => {
  const screen = await setUp();
  const file = readFileSync(join(root, doc), "utf8");
  const rev = history().at(-1)?.rev;
  const ops = [
    {
      op: "create",
      kind: "text",
      name: "Title",
      at: { parent: screen },
      props: { x: 3, y: 8, content: "Hello", size: 15, fills: solid("#E0447C") },
    },
  ];
  for (const dry_run of [true, false]) {
    const r = await call("klein_apply", { doc, label: "Add a title", ops, dry_run }, denying());
    expect(r.problems.map((p: { code: string }) => p.code)).toEqual([
      "not-allowed",
      "not-allowed",
      "not-allowed",
    ]);
    expect(r.problems.map((p: { message: string }) => p.message.match(/(brand-\w+):/)?.[1])).toEqual([
      "brand-colour",
      "brand-type",
      "brand-grid",
    ]);
    expect(r.problems[0].message).toMatch(
      /^persona careful may not add brand issues; nothing was applied\. brand-colour: #E0447C/,
    );
  }
  expect(history().at(-1)?.rev).toBe(rev);
  expect(readFileSync(join(root, doc), "utf8")).toBe(file);
  // the same on brand goes ahead
  const fixed = ops.map((o) => ({ ...o, props: { ...o.props, x: 8, size: 16, fills: solid("#0F2A33") } }));
  const r = await ok("klein_apply", { doc, label: "Add a title", ops: fixed }, denying());
  expect(brandCodes(r.issues)).toEqual([]);
});

test("deny refuses only what an apply adds: an issue already there does not stop fixing another", async () => {
  const screen = await setUp();
  const r = await ok("klein_apply", {
    doc,
    label: "Off twice",
    ops: [
      {
        op: "create",
        ref: "$r",
        kind: "rect",
        at: { parent: screen },
        props: { x: 5, y: 8, w: 16, h: 16, fills: solid("#E0447C") },
      },
    ],
  });
  expect(history().at(-1)?.brand).toBe(2);
  const fix = await ok(
    "klein_apply",
    { doc, label: "Fix the colour", ops: [{ op: "set", id: r.refs.$r, props: { fills: solid("#1F6F6B") } }] },
    denying(),
  );
  // the grid issue is still there: this connection was given it by the apply before
  expect(brandCodes(fix.issues)).toEqual([]);
  expect(fix.issues_repeated).toBe(1);
});

test("brand rules are checked as they are set, and come with a kit", async () => {
  await ok("klein_create_document", { doc });
  const bad = async (brand: unknown) =>
    (await call("klein_apply", { doc, label: "Rules", ops: [{ op: "set", id: "doc", props: { brand } }] }))
      .problems?.[0]?.code;
  expect(await bad({ grid: -8 })).toBe("bad-value");
  expect(await bad({ palette: ["red"] })).toBe("bad-value");
  expect(await bad({ palette: Array.from({ length: 65 }, () => "#FFFFFF") })).toBe("bad-value");
  expect(await bad({ contrast: "AAAA" })).toBe("bad-value");
  expect(await bad({ shades: 3 })).toBe("bad-value");
  await ok("klein_apply", { doc, label: "Rules", ops: [{ op: "set", id: "doc", props: { brand: RULES } }] });
  await ok("klein_create_document", { doc: "copy.klein", from: doc });
  const copied = await ok("klein_get_nodes", { doc: "copy.klein", ids: ["doc"] });
  expect(copied.nodes[0].props.brand).toEqual(RULES);
});

test("a workspace file can make brand issues deny, and cannot make a denying persona allow them", () => {
  writeFileSync(
    join(root, "klein.agents.json"),
    JSON.stringify({
      personas: { designer: { approvals: { brand: "deny" } }, reviewer: { approvals: { brand: "auto" } } },
    }),
  );
  expect(personaOf(root, "full").approvals.brand).toBe("auto");
  expect(personaOf(root, "designer").approvals.brand).toBe("deny");
  expect(personaOf(root, "reviewer").approvals.brand).toBe("deny");
});

const offChip = (parent: string) => ({
  op: "create",
  kind: "rect",
  at: { parent },
  props: { x: 8, y: 8, w: 16, h: 16, fills: solid("#E0447C") },
});
const problemsOf = (r: { problems?: { code: string; message: string }[] }) =>
  (r.problems ?? []).map((p) => `${p.code}: ${p.message}`);

test("with brand: deny the rules are the person's: a transaction or a merge that changes them is refused", async () => {
  const screen = await setUp();
  for (const brand of [{}, { ...RULES, palette: [...RULES.palette, "#E0447C"] }]) {
    const r = await call(
      "klein_apply",
      { doc, label: "Loosen", ops: [{ op: "set", id: "doc", props: { brand } }, offChip(screen)] },
      denying(),
    );
    expect(problemsOf(r)).toEqual([expect.stringMatching(/^not-allowed: .*brand rules/)]);
  }
  await ok("klein_apply", { doc, label: "Branch", ops: [{ op: "branch", name: "loose" }] });
  await ok("klein_apply", {
    doc: `${doc}#loose`,
    label: "Loosen",
    ops: [{ op: "set", id: "doc", props: { brand: {} } }, offChip(screen)],
  });
  const m = await call(
    "klein_apply",
    { doc, label: "Merge", ops: [{ op: "merge", branch: "loose" }] },
    denying(),
  );
  expect(problemsOf(m)).toEqual([expect.stringMatching(/^not-allowed: .*brand rules/)]);
  const root = await ok("klein_get_nodes", { doc, ids: ["doc"] });
  expect(root.nodes[0].props.brand).toEqual(RULES);
});

test("with brand: deny a variable or a style that changes other screens is checked on every screen", async () => {
  const screen = await setUp();
  const made = await ok("klein_apply", {
    doc,
    label: "Tokens",
    ops: [
      { op: "create", ref: "$col", kind: "collection", name: "Colours", at: { parent: "doc" } },
      {
        op: "create",
        ref: "$sea",
        kind: "variable",
        name: "sea",
        at: { parent: "$col" },
        props: { value: "#1F6F6B" },
      },
      {
        op: "create",
        ref: "$body",
        kind: "style",
        name: "Body",
        at: { parent: "doc" },
        props: { size: 16, weight: 400 },
      },
      {
        op: "create",
        kind: "rect",
        at: { parent: screen },
        props: { x: 8, y: 8, w: 16, h: 16, fills: solid("#000000"), bind: { "fills[0].color": "$sea" } },
      },
      {
        op: "create",
        kind: "text",
        at: { parent: screen },
        props: { x: 8, y: 32, w: 160, h: 40, content: "Hi", textStyle: "$body", fills: solid("#0F2A33") },
      },
    ],
  });
  expect(brandCodes(made.issues)).toEqual([]);
  const sea = await call(
    "klein_apply",
    { doc, label: "Pink sea", ops: [{ op: "set", id: made.refs.$sea, props: { value: "#E0447C" } }] },
    denying(),
  );
  expect(problemsOf(sea)).toEqual([expect.stringMatching(/^not-allowed: .*brand-colour: #E0447C/)]);
  const body = await call(
    "klein_apply",
    { doc, label: "Smaller body", ops: [{ op: "set", id: made.refs.$body, props: { size: 15 } }] },
    denying(),
  );
  expect(problemsOf(body)).toEqual([expect.stringMatching(/^not-allowed: .*brand-type: size 15px/)]);
});

test("rules set while the person decides on a delete are read: the apply is stale, not checked against none", async () => {
  const { page } = await ok("klein_create_document", { doc });
  const spare = (
    await ok("klein_apply", {
      doc,
      label: "Spare",
      ops: [{ op: "create", ref: "$p", kind: "page", name: "Spare", at: { parent: "doc" } }],
    })
  ).refs.$p;
  const asking: Ctx = {
    ...denying(),
    editor: {
      show: async () => ({ opened: false, attached: true }),
      state: () => undefined,
      approve: async () => {
        await ok("klein_apply", {
          doc,
          label: "Rules",
          ops: [{ op: "set", id: "doc", props: { brand: RULES } }],
        });
        return "allowed";
      },
    },
  };
  const r = await call(
    "klein_apply",
    { doc, label: "Trim", ops: [{ op: "delete", id: spare }, offChip(page)] },
    asking,
  );
  expect(r.problems?.map((p: { code: string }) => p.code)).toEqual(["approval-stale"]);
});

test("with brand: deny contrast is checked on a screen of any size", async () => {
  const screen = await setUp();
  await ok("klein_apply", {
    doc,
    label: "AA",
    ops: [{ op: "set", id: "doc", props: { brand: { ...RULES, contrast: "AA" } } }],
  });
  for (let i = 0; i < 10; i++)
    await ok("klein_apply", {
      doc,
      label: "Dots",
      ops: Array.from({ length: 500 }, () => ({
        op: "create",
        kind: "rect",
        at: { parent: screen },
        props: { x: 8, y: 400, w: 8, h: 8, fills: solid("#1F6F6B") },
      })),
    });
  const r = await call(
    "klein_apply",
    {
      doc,
      label: "White on white",
      ops: [
        {
          op: "create",
          kind: "text",
          at: { parent: screen },
          props: { x: 8, y: 8, w: 160, h: 40, content: "Hello", size: 16, fills: solid("#FFFFFF") },
        },
      ],
    },
    denying(),
  );
  expect(problemsOf(r)).toEqual([expect.stringMatching(/^not-allowed: .*brand-contrast/)]);
});

test("with brand: deny klein_revert holds too: no restore loosens the rules, no undo or restore adds an issue", async () => {
  const screen = await setUp();
  const ruled = history().find((e) => e.label === "Rules")?.rev ?? 0;
  const loose = await call("klein_revert", { doc, to_rev: ruled - 1 }, denying());
  expect(problemsOf(loose)).toEqual([expect.stringMatching(/^not-allowed: .*brand rules/)]);
  const chip = (await ok("klein_apply", { doc, label: "Red", ops: [{ ...offChip(screen), ref: "$c" }] })).refs
    .$c;
  const red = history().at(-1)?.rev ?? 0;
  await ok(
    "klein_apply",
    { doc, label: "Fix", ops: [{ op: "set", id: chip, props: { fills: solid("#1F6F6B") } }] },
    denying(),
  );
  const rev = history().at(-1)?.rev;
  const undo = await call("klein_revert", { doc, steps: 1 }, denying());
  expect(problemsOf(undo)).toEqual([expect.stringMatching(/^not-allowed: .*brand-colour: #E0447C/)]);
  const back = await call("klein_revert", { doc, to_rev: red }, denying());
  expect(problemsOf(back)).toEqual([expect.stringMatching(/^not-allowed: .*brand-colour: #E0447C/)]);
  expect(history().at(-1)?.rev).toBe(rev);
  // the refused undo is still there to take back once it is allowed
  expect(
    await ok("klein_revert", { doc, steps: 1 }, { ...denying(), persona: PERSONAS.full as Persona }),
  ).toMatchObject({
    reverted: [{ label: "Undo: Fix" }],
  });
});
