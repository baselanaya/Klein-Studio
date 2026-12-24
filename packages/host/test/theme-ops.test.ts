// M18 Task 11: a theme in a few ops. `mode` gives many variables their value in a mode; `bind` makes the
// colours a subtree already shows follow the variables that hold them.
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveDoc } from "@klein/core";
import { type Ctx, callTool, type ToolProblem } from "../src/tools.ts";
import { openWorkspace } from "../src/workspace.ts";

let root: string;
let state: string;
let ctx: Ctx;
const doc = "landing.klein";
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "klein-theme-")));
  state = realpathSync(mkdtempSync(join(tmpdir(), "klein-theme-state-")));
  cpSync("fixtures/tidewell-landing.klein", join(root, doc));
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
const refused = async (ops: unknown[]): Promise<ToolProblem> => {
  const r = await callTool(ctx, "klein_apply", { doc, label: "Try", ops });
  if (!("problems" in r)) throw new Error("was not refused");
  return r.problems[0] as ToolProblem;
};
const apply = (ops: unknown[]) => call("klein_apply", { doc, label: "Theme", ops });
const fill = async (id: string) =>
  (await call("klein_get_nodes", { doc, ids: [id], resolved: true })).nodes[0].props.fills[0].color as string;

const DARK = {
  "color/ink": "#F2F7F6",
  "color/body": "#C3D2D6",
  "color/muted": "#9FB3B9",
  "color/tide": "#5CC5BD",
  "color/tide-soft": "#17403D",
  "color/foam": "#12292F",
  "color/sand": "#0B1A1F",
  "color/surface": "#10242A",
  "color/line": "#24424A",
  "color/coral": "#E58A6E",
  "color/sun": "#F2C46D",
  "color/night": "#06141A",
  "color/night-text": "#A9BEC4",
};
const PAGE = "n_nmo7wd"; // the landing frame
const WORDMARK = "n_5riu36"; // a text bound to color/ink

test("a dark copy of the landing page: one call of three ops, one read to check, one revert to undo", async () => {
  const before = (await call("klein_get_outline", { doc })).rev as number;
  const made = await apply([
    { op: "mode", name: "dark", values: DARK },
    { op: "copy", id: PAGE, ref: "$dark", at: { parent: "p1" } },
    { op: "set", id: "$dark", props: { mode: "dark", x: 1600 } },
  ]);
  // the light page is as it was; the copy's wordmark, bound as the original is, shows the dark ink
  expect(await fill(WORDMARK)).toBe("#0E2A33");
  const copy = (
    await call("klein_find_nodes", { doc, where: { name: "wordmark", within: made.refs.$dark }, limit: 1 })
  ).matches[0].id as string;
  expect(copy).not.toBe(WORDMARK);
  expect(await fill(copy)).toBe("#F2F7F6");
  const undone = await call("klein_revert", { doc, steps: 1 });
  expect(undone.reverted).toHaveLength(1);
  expect((await call("klein_find_nodes", { doc, where: { name: "wordmark" } })).total).toBe(
    (await call("klein_find_nodes", { doc, where: { name: "wordmark", within: PAGE } })).total,
  );
  expect(undone.rev).toBeGreaterThan(before);
});

test("mode in a collection: the mode is made once, a variable is named by id, $ref or name", async () => {
  const made = await apply([
    { op: "create", ref: "$c", kind: "collection", name: "Brand", at: { parent: "doc" } },
    {
      op: "create",
      ref: "$bg",
      kind: "variable",
      name: "bg",
      at: { parent: "$c" },
      props: { value: "#FFFFFF" },
    },
    { op: "create", ref: "$gap", kind: "variable", name: "gap", at: { parent: "$c" }, props: { value: 8 } },
    { op: "mode", collection: "$c", name: "dark", values: { $bg: "#000000", gap: 12 } },
  ]);
  const { $c, $bg, $gap } = made.refs as Record<string, string>;
  const read = async () => (await call("klein_get_nodes", { doc, ids: [$c, $bg, $gap] })).nodes;
  let [c, bg, gap] = await read();
  expect(c.props.modes).toEqual(["Default", "dark"]);
  expect([bg.props.values, gap.props.values]).toEqual([{ dark: "#000000" }, { dark: 12 }]);
  // again: the mode is not listed twice, and a value given before stays
  await apply([{ op: "mode", collection: $c, name: "dark", values: { [$gap as string]: 16 } }]);
  await apply([{ op: "mode", collection: $c, name: "dim", values: { bg: "#111111" } }]);
  [c, bg, gap] = await read();
  expect(c.props.modes).toEqual(["Default", "dark", "dim"]);
  expect(bg.props.values).toEqual({ dark: "#000000", dim: "#111111" });
  expect(gap.props.values).toEqual({ dark: 16 });
});

test("mode refuses what it cannot mean, and says what the variable holds", async () => {
  const made = await apply([
    { op: "create", ref: "$c", kind: "collection", name: "Brand", at: { parent: "doc" } },
    {
      op: "create",
      ref: "$bg",
      kind: "variable",
      name: "bg",
      at: { parent: "$c" },
      props: { value: "#FFFFFF" },
    },
  ]);
  const { $c } = made.refs as Record<string, string>;
  const mode = (more: object) => refused([{ op: "mode", collection: $c, name: "dark", values: {}, ...more }]);
  expect(await mode({ values: { nope: "#000000" } })).toMatchObject({
    path: "values.nope",
    message: expect.stringContaining('has no variable "nope" (it has: bg)'),
  });
  // a variable of the document, not of this collection
  expect((await mode({ values: { n_eub4bk: "#000000" } })).message).toContain("is in another collection");
  expect((await mode({ values: { bg: 4 } })).message).toContain(
    '"bg" holds a colour ("#FFFFFF"); 4 is a number',
  );
  expect((await mode({ values: { bg: [1] } })).message).toContain("a value is a colour, a number");
  expect((await mode({ values: {} })).path).toBe("values");
  expect((await mode({ name: "not a mode" })).path).toBe("name");
  expect((await mode({ collection: PAGE })).message).toContain("is a frame, not a collection");
  expect((await mode({ colour: "x" })).message).toContain('mode has no field "colour"');
  const many = Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`v${i}`, 1]));
  expect((await mode({ values: many })).message).toContain("at most 200");
});

test("bind: the plain colours of a subtree follow the variables that hold them, in one op", async () => {
  const made = await apply([
    {
      op: "create",
      ref: "$f",
      kind: "frame",
      name: "Card",
      at: { parent: "p1" },
      props: { fills: [{ kind: "solid", color: "#ffffff" }] },
    },
    {
      op: "create",
      ref: "$t",
      kind: "text",
      name: "Title",
      at: { parent: "$f" },
      props: { content: "Hi", fills: [{ kind: "solid", color: "#0E2A33FF" }] },
    },
    {
      op: "create",
      ref: "$r",
      kind: "rect",
      name: "Rule",
      at: { parent: "$f" },
      props: {
        w: 10,
        h: 1,
        fills: [{ kind: "solid", color: "#123456" }],
        strokes: [{ kind: "solid", color: "#DCE7E4" }],
      },
    },
    // bound already: left as it is
    {
      op: "create",
      ref: "$k",
      kind: "rect",
      name: "Kept",
      at: { parent: "$f" },
      props: {
        w: 1,
        h: 1,
        fills: [{ kind: "solid", color: "#FFFFFF" }],
        bind: { "fills[0].color": "n_eub4bk" },
      },
    },
    { op: "bind", within: "$f" },
  ]);
  const { $f, $t, $r, $k } = made.refs as Record<string, string>;
  const [f, t, r, k] = (await call("klein_get_nodes", { doc, ids: [$f, $t, $r, $k] })).nodes;
  const id = async (name: string) =>
    (await call("klein_find_nodes", { doc, where: { kind: "variable", name }, limit: 1 })).matches[0].id;
  expect(f.props.bind).toEqual({ "fills[0].color": await id("color/surface") });
  expect(t.props.bind).toEqual({ "fills[0].color": "n_eub4bk" }); // #0E2A33FF is #0E2A33
  expect(r.props.bind).toEqual({ "strokes[0].color": await id("color/line") }); // #123456 is no variable's
  expect(k.props.bind).toEqual({ "fills[0].color": "n_eub4bk" });
  // nothing left to bind: said, not a silent success
  expect((await refused([{ op: "bind", within: $f }])).message).toContain("no plain colour");
  expect((await refused([{ op: "bind", within: "nope" }])).path).toBe("within");
});

test("bind leaves a colour two variables hold, and says which", async () => {
  const r = await apply([
    {
      op: "create",
      kind: "variable",
      name: "color/paper",
      at: { parent: "doc" },
      props: { value: "#ffffff" },
    },
    {
      op: "create",
      ref: "$f",
      kind: "frame",
      name: "Card",
      at: { parent: "p1" },
      props: { fills: [{ kind: "solid", color: "#FFFFFF" }], strokes: [{ kind: "solid", color: "#DCE7E4" }] },
    },
    { op: "bind", within: "$f" },
  ]);
  expect(r.warnings).toEqual([expect.stringMatching(/#FFFFFF \(color\/surface, color\/paper\)/)]);
  const [f] = (await call("klein_get_nodes", { doc, ids: [r.refs.$f] })).nodes;
  expect(Object.keys(f.props.bind)).toEqual(["strokes[0].color"]);
});

describe("a variable two roles share is split in one op (M18 bench)", () => {
  // brief 5's page names its variables by colour, and six play two roles: white is the cards' fill and the text on
  // the buttons, so no one dark value fits it. The agents moved each binding with a set of its own: 40 to 58 theme
  // ops in one call, where the benchmark asks for at most 20
  const bench = "bench.klein";
  const WHITE = "n_7x6dce";
  beforeEach(() => cpSync("docs/evaluation/samples/run1-landing.klein", join(root, bench)));
  const run = (ops: unknown[]) => call("klein_apply", { doc: bench, label: "Theme", ops });
  /** Where a variable is bound: own bindings by kind, "o:" in an instance, "@" in a variant; by property. */
  const uses = (variable: string) => {
    const out: Record<string, number> = {};
    const file = ctx.workspace.use(join(root, bench)).session.doc;
    const count = (where: string, bind: unknown) => {
      for (const [path, v] of Object.entries((bind ?? {}) as Record<string, unknown>))
        if (v === variable)
          out[`${where}${path.split("[")[0]}`] = (out[`${where}${path.split("[")[0]}`] ?? 0) + 1;
    };
    const kindAt = (addr: string) => file.nodes.get(addr.split("/").pop() as never)?.kind;
    const layer = (where: string, props: Record<string, unknown>, own: string) => {
      count(`${where}${own}:`, props.bind);
      for (const [k, v] of Object.entries(props)) {
        const m = /^o:(.*):bind$/.exec(k);
        if (m) count(`${where}o:${kindAt(m[1] as string)}:`, v);
      }
    };
    for (const n of file.nodes.values()) {
      layer("", n.props, n.kind);
      for (const v of Object.values((n.props.variants ?? {}) as Record<string, Record<string, unknown>>))
        layer("@", v, n.kind);
    }
    return out;
  };

  test("its text layers, in components, over them in instances and in variants, follow the new variable", async () => {
    await run([
      { op: "set", id: "n_bxy26l", props: { axes: { state: ["default", "hover"] } } },
      { op: "set", id: "n_bxy26l@state=hover/n_y4hhqz", props: { bind: { "fills[0].color": WHITE } } },
    ]);
    const before = uses(WHITE);
    const made = await run([
      {
        op: "create",
        ref: "$text",
        kind: "variable",
        name: "on_accent",
        at: { parent: "doc" },
        props: { value: "#FFFFFF" },
      },
      { op: "bind", within: "p1", from: "white", to: "$text", kind: "text" },
    ]);
    const text = Object.fromEntries(Object.entries(before).filter(([k]) => /(^|:)text:/.test(k)));
    expect(text).toEqual({ "text:fills": 4, "o:text:fills": 7, "@o:text:fills": 1 });
    expect(uses(made.refs.$text)).toEqual(text);
    expect(uses(WHITE)).toEqual(Object.fromEntries(Object.entries(before).filter(([k]) => !(k in text))));

    // then the dark copy is the three ops it is on a page whose variables have one role each
    const dark = await run([
      { op: "mode", name: "dark", values: { white: "#10242A", on_accent: "#FFFFFF" } },
      { op: "copy", id: "n_kafkhj", ref: "$dark", at: { parent: "p1" } },
      { op: "set", id: "$dark", props: { mode: "dark", x: 3200 } },
    ]);
    const within = dark.refs.$dark as string;
    const find = async (name: string) =>
      (await call("klein_find_nodes", { doc: bench, where: { name, within }, limit: 1 })).matches[0]
        .id as string;
    const drawn = async (id: string) =>
      (await call("klein_get_nodes", { doc: bench, ids: [id], resolved: true })).nodes[0].props.fills[0]
        .color;
    expect(await drawn(`${await find("Primary CTA")}/n_y4hhqz`)).toBe("#FFFFFF"); // the button's label
    expect(await drawn(await find("App Window"))).toBe("#10242A"); // a surface
    expect(await drawn("n_du4wr3")).toBe("#FFFFFF"); // the light page's
  });

  test("what it cannot mean is refused, and says why", async () => {
    const problem = async (op: Record<string, unknown>) => {
      const r = await callTool(ctx, "klein_apply", {
        doc: bench,
        label: "Try",
        ops: [{ op: "bind", within: "p1", ...op }],
      });
      if (!("problems" in r)) throw new Error("was not refused");
      return [r.problems[0]?.path, r.problems[0]?.message];
    };
    expect(await problem({ from: "white" })).toEqual(["to", expect.stringMatching(/to is the variable/)]);
    expect(await problem({ from: "snow", to: "white" })).toEqual([
      "from",
      expect.stringMatching(/^the document has no variable "snow" \(it has: ink, /),
    ]);
    expect(await problem({ from: "white", to: "space_md" })).toEqual([
      "to",
      expect.stringMatching(/"white" holds a colour; "space_md" holds a number/),
    ]);
    expect(await problem({ from: "white", to: "white" })).toEqual([
      "to",
      expect.stringMatching(/same variable/),
    ]);
    expect(await problem({ from: "white", to: "ink", kind: "txt" })).toEqual([
      "kind",
      expect.stringMatching(/"txt" is not a kind/),
    ]);
    expect(await problem({ from: "white", to: "ink", collection: "n_x" })).toEqual([
      "collection",
      expect.stringMatching(/it has: within, from, to, kind/),
    ]);
    expect(await problem({ from: "ink_soft", to: "ink", kind: "rect" })).toEqual([
      "within",
      'no layer of kind rect in "Page 1" is bound to "ink_soft"',
    ]);
  });
});

test("an apply that changes a variable or a component says how many untouched nodes follow, and how to read them (M18 Task 12)", async () => {
  // what follows is what shows something else, as drawn; an instance's layers are named by the instance
  const drawn = () => resolveDoc(ctx.workspace.use(join(root, doc)).session.doc).nodes;
  const before = drawn();
  const r = await apply([{ op: "set", id: "n_eub4bk", props: { value: "#112233" } }]);
  expect(r.summary.updated).toBe(1);
  const followers = new Set(
    [...drawn().values()]
      .filter(
        (n) => n.kind !== "variable" && JSON.stringify(n.props) !== JSON.stringify(before.get(n.id)?.props),
      )
      .map((n) => n.id.split("/")[0]),
  );
  const ink = followers.size;
  expect(ink).toBeGreaterThan(3);
  const said = (r.warnings as string[]).find((w) => w.includes("resolved: true")) ?? "";
  expect(Number(said.split(" ")[0])).toBe(ink);
  // M19: it names the first ten, so the read they ask for needs no lookup
  const named = JSON.parse(said.slice(said.lastIndexOf(": ") + 2)) as string[];
  expect(named).toHaveLength(Math.min(ink, 10));
  expect(named.filter((id) => !followers.has(id))).toEqual([]);
  expect(said.includes("(the first 10)")).toBe(ink > 10);
  const read = await call("klein_get_nodes", { doc, ids: named, resolved: true });
  expect(read.nodes).toHaveLength(named.length);
  expect(await fill(WORDMARK)).toBe("#112233");
  // once per connection and document: the next such change does not say it again
  expect(
    (await apply([{ op: "set", id: "n_eub4bk", props: { value: "#112244" } }])).warnings,
  ).toBeUndefined();
  // a change nothing follows says nothing
  const plain = await apply([{ op: "set", id: WORDMARK, props: { content: "Tidewell!" } }]);
  expect(plain.warnings).toBeUndefined();
});

test("what follows a changed variable is counted through its aliases and into instances, as drawn (M19 bench)", async () => {
  // brief 4's sheets bind components to role variables that alias the brand: changing the brand was said to
  // move 2 nodes, its swatch and label, while every button, input and card followed it
  const at = (parent: string) => ({ at: { parent } });
  const solid = { fills: [{ kind: "solid", color: "#000000" }] };
  const made = await apply([
    {
      op: "create",
      ref: "$brand",
      kind: "variable",
      name: "t/brand",
      ...at("doc"),
      props: { value: "#2A4BC4" },
    },
    {
      op: "create",
      ref: "$action",
      kind: "variable",
      name: "t/action",
      ...at("doc"),
      props: { value: { alias: "$brand" } },
    },
    {
      op: "create",
      ref: "$button",
      kind: "frame",
      name: "T Button",
      ...at("p1"),
      props: {
        ...solid,
        w: 100,
        h: 40,
        x: 0,
        y: 5000,
        component: true,
        bind: { "fills[0].color": "$action" },
        axes: { tone: ["solid", "plain"] },
        variants: { "tone=plain": { bind: { "fills[0].color": null }, fills: [] } },
      },
    },
    {
      op: "create",
      ref: "$i1",
      kind: "instance",
      ...at("p1"),
      props: { component: "$button", x: 0, y: 5100 },
    },
    {
      op: "create",
      ref: "$plain",
      kind: "instance",
      ...at("p1"),
      props: { component: "$button", variant: { tone: "plain" }, x: 200, y: 5100 },
    },
    {
      op: "create",
      ref: "$card",
      kind: "frame",
      name: "T Card",
      ...at("p1"),
      props: { w: 200, h: 100, x: 0, y: 5200, component: true },
    },
    { op: "create", ref: "$i2", kind: "instance", ...at("$card"), props: { component: "$button" } },
    { op: "create", ref: "$i3", kind: "instance", ...at("p1"), props: { component: "$card", x: 0, y: 5400 } },
  ]);
  const { $brand, $button, $i1, $i2, $i3 } = made.refs as Record<
    "$brand" | "$button" | "$i1" | "$i2" | "$i3",
    string
  >;
  const r = await apply([{ op: "set", id: $brand, props: { value: "#C42A4B" } }]);
  const said = ((r.warnings ?? []) as string[]).find((w) => w.includes("resolved: true")) ?? "";
  expect(said.split(" ")[0]).toBe("4");
  const named = JSON.parse(said.slice(said.lastIndexOf(": ") + 2)) as string[];
  expect(new Set(named)).toEqual(new Set([$button, $i1, $i2, $i3]));
  // each shows the new brand where it binds it, and the plain variant, which binds nothing, is not named
  expect(await fill($i1)).toBe("#C42A4B");
  expect(await fill(`${$i3}/${$i2}`)).toBe("#C42A4B");
});

test("an alias followed as far as it is drawn: 16 hops, where the resolver stops", async () => {
  const chain = Array.from({ length: 18 }, (_, i) => ({
    op: "create",
    ref: `$v${i}`,
    kind: "variable",
    name: `t/v${i}`,
    at: { parent: "doc" },
    props: { value: i === 0 ? "#111111" : { alias: `$v${i - 1}` } },
  }));
  const rect = (hops: number) => ({
    op: "create",
    ref: `$r${hops}`,
    kind: "rect",
    at: { parent: "p1" },
    props: {
      w: 10,
      h: 10,
      y: 6000,
      fills: [{ kind: "solid", color: "#EEEEEE" }],
      bind: { "fills[0].color": `$v${hops}` },
    },
  });
  const made = await apply([...chain, rect(16), rect(17)]);
  const { $v0, $r16, $r17 } = made.refs as Record<"$v0" | "$r16" | "$r17", string>;
  const r = await apply([{ op: "set", id: $v0, props: { value: "#222222" } }]);
  const said = ((r.warnings ?? []) as string[]).find((w) => w.includes("resolved: true")) ?? "";
  expect(said.split(" ")[0]).toBe("1");
  expect(JSON.parse(said.slice(said.lastIndexOf(": ") + 2))).toEqual([$r16]);
  expect(await fill($r16)).toBe("#222222");
  expect(await fill($r17)).toBe("#EEEEEE");
});
