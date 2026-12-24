import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { childrenOf, type Id, type Op, staggerOps, tracksOf } from "@klein/core";
import { renderStill } from "../src/still.ts";
import { type Ctx, callTool } from "../src/tools.ts";
import { openWorkspace } from "../src/workspace.ts";
import { decodePng } from "./png.ts";

let root: string;
let ctx: Ctx;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "klein-stagger-")));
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
const apply = async (...ops: unknown[]) => {
  const r = await callTool(ctx, "klein_apply", { doc, label: "t", ops });
  if ("problems" in r) return { problems: r.problems.map((p) => [p.op_index, p.path, p.message] as const) };
  return r.structured as { refs: Record<string, Id>; warnings?: string[]; problems?: undefined };
};
const made = async (...ops: unknown[]) => {
  const r = await apply(...ops);
  if (r.problems) throw new Error(JSON.stringify(r.problems));
  return r;
};
const open = () => ctx.workspace.use(join(root, doc)).session.doc;
const scene = {
  op: "create",
  ref: "$s",
  kind: "scene",
  at: { parent: "doc" },
  props: { w: 640, h: 360, duration: 6, fps: 50 },
};
const rect = (ref: string, y: number, parent = "$list") => ({
  op: "create",
  ref,
  kind: "rect",
  at: { parent },
  props: { y, w: 40, h: 20 },
});
const list = { op: "create", ref: "$list", kind: "frame", at: { parent: "$s" }, props: { w: 200, h: 200 } };
const text = (props: Record<string, unknown>) => ({
  op: "create",
  ref: "$t",
  kind: "text",
  name: "Title",
  at: { parent: "$s" },
  props: { x: 40, y: 30, size: 40, ...props },
});
/** Every block of the scene, without its id. */
const blocks = (s: Id) =>
  childrenOf(open(), s)
    .filter((n) => n.kind === "block")
    .map((n) => [n.name, n.props]);

test("one op writes the blocks the editor's Stagger command writes, for children made in the same call", async () => {
  const { refs } = await made(scene, list, rect("$a", 0), rect("$b", 30), {
    op: "stagger",
    children_of: "$list",
    start: 0.2,
  });
  const { $s, $a, $b } = refs as { $s: Id; $a: Id; $b: Id };
  const same = staggerOps(open(), $s, [$a, $b], 0.2) as Extract<Op, { op: "create" }>[];
  expect(blocks($s)).toEqual(same.map((o) => [o.name, o.props]));
  expect(tracksOf(open(), $s).map((t) => [t.target, t.prop, t.blocks[0]?.props.t0])).toEqual([
    [$a, "opacity", 0.2],
    [$a, "y", 0.2],
    [$b, "opacity", 0.26],
    [$b, "y", 0.26],
  ]);
  expect(Object.keys(refs).sort()).toEqual(["$a", "$b", "$list", "$s"]);
});

test("targets, one property and its timing; without to, each layer ends where it is", async () => {
  const { refs } = await made(scene, list, rect("$a", 5), rect("$b", 35), {
    op: "stagger",
    targets: ["$b", "$a"],
    prop: "y",
    from: 100,
    step: 0.5,
    length: 1,
    ease: "linear",
  });
  expect(blocks(refs.$s as Id).map(([, p]) => p)).toEqual([
    { target: refs.$b, prop: "y", from: 100, to: 35, t0: 0, t1: 1, ease: "linear" },
    { target: refs.$a, prop: "y", from: 100, to: 5, t0: 0.5, t1: 1.5, ease: "linear" },
  ]);
});

const RUNS = [
  { start: 0, end: 4, weight: 700, color: "#C02040" },
  { start: 9, end: 16, color: "#2050E0" },
];
describe("a split text looks as it did, once it has come in", () => {
  const cases: [string, "line" | "character", Record<string, unknown>][] = [
    ["wrapped lines", "line", { content: "Fast quiet tools that stay yours", w: 300 }],
    ["centred lines", "line", { content: "Fast\nand quiet\nyours", w: 420, align: "center" }],
    ["lines with runs", "line", { content: "Fast and quiet\ntools", runs: RUNS }],
    ["letters", "character", { content: "AVATAR To We" }],
    ["wrapped, right-aligned letters", "character", { content: "Fast quiet tools", w: 200, align: "right" }],
    [
      "letters with runs and spacing",
      "character",
      { content: "Fast and quiet", runs: RUNS, letterSpacing: 3 },
    ],
  ];
  test.each(cases)("%s", async (_, by, props) => {
    const { refs } = await made(scene, text(props));
    const s = refs.$s as Id;
    const shot = async () =>
      decodePng(
        (await renderStill(open(), s, { assetsDir: join(root, "a"), format: "png", t: 6 })) as Uint8Array,
      );
    const before = await shot();
    const r = await made({ op: "stagger", ref: "$parts", children_of: refs.$t, by });
    const parts = childrenOf(open(), r.refs.$parts as Id);
    const words = String(props.content).replace(/\s/g, "");
    expect(
      parts
        .map((p) => p.props.content)
        .join("")
        .replace(/\s/g, ""),
    ).toBe(words);
    if (by === "character") expect(parts).toHaveLength(words.length);
    else expect(parts.length).toBeGreaterThan(1);
    expect(blocks(s)).toHaveLength(parts.length * 2);
    const after = await shot();
    // a letter drawn by itself may round its place in the pixel grid another way: faint edges, not another picture
    let [ink, off] = [0, 0];
    for (let i = 0; i < before.rgba.length; i += 4) {
      const [a, b] = [before.rgba.subarray(i, i + 3), after.rgba.subarray(i, i + 3)];
      if (Math.min(...a) < 128) ink++;
      if (a.some((v, c) => Math.abs(v - (b[c] as number)) > 64)) off++;
    }
    expect(ink).toBeGreaterThan(1500);
    expect(off / ink, `${off} of ${ink} inked pixels differ`).toBeLessThan(0.03);
  });
});

test("what belongs to the whole text goes on the frame in its place, so the fade does not lose it", async () => {
  const { refs } = await made(scene, text({ content: "Fast\nQuiet", opacity: 0.5, rotation: 10 }));
  const r = await made({ op: "stagger", ref: "$parts", children_of: refs.$t });
  const doc = open();
  expect(doc.nodes.has(refs.$t as Id)).toBe(false);
  expect(doc.nodes.get(r.refs.$parts as Id)).toMatchObject({
    name: "Title",
    props: { x: 40, y: 30, opacity: 0.5, rotation: 10, layout: "column" },
  });
  for (const part of childrenOf(doc, r.refs.$parts as Id)) {
    expect(part.props).not.toHaveProperty("opacity");
    expect(part.props).not.toHaveProperty("rotation");
  }
});

test("a text that was already animated says that its own blocks went", async () => {
  const { refs } = await made(scene, text({ content: "Fast\nQuiet" }), {
    op: "stagger",
    targets: ["$t"],
  });
  const r = await made({ op: "stagger", children_of: refs.$t });
  expect(r.warnings).toEqual([expect.stringContaining("was animated")]);
  expect(blocks(refs.$s as Id)).toHaveLength(4);
});

test("two texts can be split in one call", async () => {
  const { refs } = await made(
    scene,
    text({ content: "Fast\nQuiet" }),
    { ...text({ content: "Yours\nOnly" }), ref: "$u" },
    { op: "stagger", children_of: "$t" },
    { op: "stagger", children_of: "$u", start: 1 },
  );
  expect(blocks(refs.$s as Id)).toHaveLength(8);
});

test("what is wrong names its field and op, and nothing is applied", async () => {
  const { refs } = await made(scene, list, rect("$a", 0), text({ content: "x".repeat(201) }));
  const [a, t, l] = [refs.$a, refs.$t, refs.$list];
  const before = open();
  const paths = async (op: Record<string, unknown>) =>
    (await apply({ op: "set", id: a, props: { x: 9 } }, { op: "stagger", ...op })).problems?.map(
      ([i, path]) => [i, path],
    );
  expect(await paths({})).toEqual([[1, "targets"]]);
  expect(await paths({ targets: [a], children_of: l })).toEqual([[1, "targets"]]);
  expect(await paths({ targets: [a, a] })).toEqual([[1, "targets[1]"]]);
  expect(await paths({ targets: ["missing"] })).toEqual([[1, "targets[0]"]]);
  expect(await paths({ targets: ["n_card"] })).toEqual([[1, "targets"]]); // on a page, not in a scene
  expect(await paths({ targets: [a], step: -1 })).toEqual([[1, "step"]]);
  expect(await paths({ targets: [a], by: "line" })).toEqual([[1, "by"]]);
  expect(await paths({ targets: [a], from: 0 })).toEqual([[1, "prop"]]);
  expect(await paths({ targets: [a], delay: 1 })).toEqual([[1, "delay"]]);
  expect(await paths({ children_of: t, by: "character" })).toEqual([[1, "by"]]); // 201 letters
  expect((await paths({ targets: [a], prop: "nope", to: 1 }))?.[0]?.[0]).toBe(1);
  expect(open()).toBe(before);
});

test("layers on a page a device in a scene shows are staggered in that scene, each rising to its own y", async () => {
  const { refs } = await made(
    scene,
    { op: "create", ref: "$st", kind: "stage", at: { parent: "$s" } },
    { op: "create", ref: "$dv", kind: "device", at: { parent: "$st" }, props: { screen: "n_home" } },
    { op: "set", id: "n_card", props: { y: 60 } },
    { op: "stagger", targets: ["n_title", "n_card"], start: 1 },
  );
  expect(
    blocks(refs.$s as Id).map(([name, p]) => {
      const { target, prop, from, to } = p as Record<string, unknown>;
      return [name, target, prop, from, to];
    }),
  ).toEqual([
    ["Fade in", "n_title", "opacity", 0, 1],
    ["Rise", "n_title", "y", 24, 0],
    ["Fade in", "n_card", "opacity", 0, 1],
    ["Rise", "n_card", "y", 84, 60],
  ]);
  // children_of the page frame too; a text there is not split
  const kids = await made({ op: "stagger", children_of: "n_home", start: 3 });
  expect(kids.problems).toBeUndefined();
  expect((await apply({ op: "stagger", children_of: "n_title", by: "line" })).problems?.[0]?.[1]).toBe("by");
});

test("layers inside an instance a device shows are staggered by address, as blocks take them (M18 bench)", async () => {
  // brief 5 showed a live instance of the page in the laptop: its stagger of the hero was refused, so the agents
  // wrote 12 blocks by hand
  const { refs } = await made(
    { op: "set", id: "n_home", props: { component: true } },
    { op: "create", ref: "$screen", kind: "frame", at: { parent: "p1" }, props: { w: 390, h: 844 } },
    {
      op: "create",
      ref: "$live",
      kind: "instance",
      at: { parent: "$screen" },
      props: { component: "n_home", "o:n_card:y": 60 },
    },
    scene,
    { op: "create", ref: "$st", kind: "stage", at: { parent: "$s" } },
    { op: "create", ref: "$dv", kind: "device", at: { parent: "$st" }, props: { screen: "$screen" } },
  );
  const live = refs.$live as Id;
  const r = await apply({ op: "stagger", targets: [`${live}/n_title`, `${live}/n_card`], start: 1 });
  expect(r.problems).toBeUndefined();
  expect(
    blocks(refs.$s as Id).map(([name, p]) => {
      const { target, prop, from, to } = p as Record<string, unknown>;
      return [name, target, prop, from, to];
    }),
  ).toEqual([
    ["Fade in", `${live}/n_title`, "opacity", 0, 1],
    ["Rise", `${live}/n_title`, "y", 24, 0],
    // the card rises to its y in this instance, not the component's
    ["Fade in", `${live}/n_card`, "opacity", 0, 1],
    ["Rise", `${live}/n_card`, "y", 84, 60],
  ]);
  // an address the instance does not show says so, with the hint for a missing node, not one about types
  const gone = await callTool(ctx, "klein_apply", {
    doc,
    label: "t",
    ops: [{ op: "stagger", targets: [`${live}/n_gone`] }],
  });
  expect("problems" in gone && gone.problems[0]).toMatchObject({
    path: "targets[0]",
    message: `node "${live}/n_gone" does not exist`,
    hint: expect.stringContaining("klein_get_outline"),
  });
});
