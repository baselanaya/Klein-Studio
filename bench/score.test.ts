import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { generate } from "@klein/codegen";
import { type Id, orderBetween, parse } from "@klein/core";
import { stillEnv } from "@klein/host";
import { aggregate, digest, type RunScore, readStream, scoreRun, shape, spacers, twoRoles } from "./score.ts";

// a spy that still runs: which assets folder the scorer reads leaves no other mark on its answer
vi.mock("@klein/host", async (importOriginal) => {
  const host = await importOriginal<typeof import("@klein/host")>();
  return { ...host, stillEnv: vi.fn(host.stillEnv) };
});

const samples = resolve("docs/evaluation/samples");
let tmp: string;
beforeEach(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), "klein-score-"))); // macOS: /var is a link to /private/var
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

type Use = { name: string; input?: Record<string, unknown>; error?: boolean; result?: unknown };
/** A stream.jsonl as `claude -p --output-format stream-json --verbose` writes it. */
const stream = (uses: Use[], result: Record<string, unknown> = { subtype: "success", is_error: false }) =>
  [
    { type: "system", subtype: "init", model: "claude-opus-5-5", tools: ["mcp__klein__klein_apply"] },
    ...uses.flatMap((u, i) => [
      {
        type: "assistant",
        message: { content: [{ type: "tool_use", id: `t${i}`, name: u.name, input: u.input ?? {} }] },
      },
      {
        type: "user",
        message: {
          content: [
            {
              type: "tool_result",
              tool_use_id: `t${i}`,
              is_error: u.error ?? false,
              content: [{ type: "text", text: JSON.stringify(u.result ?? {}) }],
            },
          ],
        },
      },
    ]),
    { type: "result", num_turns: uses.length + 1, total_cost_usd: 1.25, ...result },
  ]
    .map((e) => JSON.stringify(e))
    .join("\n");

const k = (name: string) => `mcp__klein__${name}`;
type N = { id: string; kind: string; name?: string; parent: string | null; props?: Record<string, unknown> };
const klein = (nodes: N[]) => {
  const all = [{ id: "doc", kind: "document", parent: null }, ...nodes];
  // `a${i}` stops being an order key at the eleventh node
  const orders: string[] = [];
  for (const _ of all) orders.push(orderBetween(orders.at(-1) ?? null, null));
  return JSON.stringify({
    format: "klein",
    version: 1,
    root: "doc",
    nodes: all.map((n, i) => ({ name: n.id, order: orders[i], props: {}, ...n })),
  });
};

/** A run folder: brief<N>-run<K> with its stream and the brief's .klein file. */
function run(brief: number, uses: Use[], file?: [string, string], result?: Record<string, unknown>) {
  const dir = join(tmp, `brief${brief}-run1`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "stream.jsonl"), stream(uses, result));
  writeFileSync(join(dir, "meta.json"), JSON.stringify({ brief, run: 1, exit: 0, wall_s: 9 }));
  if (file) writeFileSync(join(dir, file[0]), file[1]);
  return dir;
}
const crit = (r: RunScore, name: string) => r.criteria.find((c) => c.name.startsWith(name));

describe("readStream", () => {
  it("pairs every tool call with its result", () => {
    const s = readStream(stream([{ name: k("klein_apply"), error: true, result: "bad" }, { name: "Bash" }]));
    expect(s.model).toBe("claude-opus-5-5");
    expect(s.calls.map((c) => [c.name, c.isError])).toEqual([
      [k("klein_apply"), true],
      ["Bash", false],
    ]);
    expect(s.result?.total_cost_usd).toBe(1.25);
  });

  it("counts a response that calls three tools at once as one round", () => {
    const use = (msg: string, id: string) => ({
      type: "assistant",
      message: { id: msg, content: [{ type: "tool_use", id, name: k("klein_render_image"), input: {} }] },
    });
    const text = [use("m1", "t1"), use("m1", "t2"), use("m1", "t3"), use("m2", "t4")]
      .map((e) => JSON.stringify(e))
      .join("\n");
    expect(readStream(text)).toMatchObject({ rounds: 2 });
    expect(readStream(text).calls).toHaveLength(4);
  });
});

describe("every run", () => {
  it("fails when the agent calls a tool that is not Klein's", async () => {
    const r = await scoreRun(run(4, [{ name: "Bash", input: { command: "sleep 60" } }]));
    expect(r.pass).toBe(false);
    expect(r.non_klein).toEqual(["Bash"]);
    expect(crit(r, "sealed")?.detail).toContain("Bash");
  });

  it("counts cost, turns, calls by tool and refusals", async () => {
    const r = await scoreRun(
      run(4, [
        { name: k("klein_apply"), error: true },
        { name: k("klein_apply") },
        { name: k("klein_render_image") },
      ]),
    );
    expect(r).toMatchObject({ cost: 1.25, turns: 4, calls: 3, refusals: 1, wall_s: 9 });
    expect(r.by_tool).toEqual({ klein_apply: 2, klein_render_image: 1 });
  });

  it("fails a run with no result event", async () => {
    const dir = run(3, []);
    writeFileSync(join(dir, "stream.jsonl"), "");
    expect(crit(await scoreRun(dir), "finished")?.pass).toBe(false);
  });
});

describe("brief 1: landing page + export", () => {
  const page = "n_kafkhj";
  async function exported(drop?: string) {
    const doc = readFileSync(join(samples, "run1-landing.klein"), "utf8");
    const parsed = parse(JSON.parse(doc));
    if (!parsed.ok) throw new Error("sample does not parse");
    const sets = Array.from({ length: 31 }, (_, i) => ({
      op: "set",
      id: "n_x",
      props: { [`o:n_y${i}:content`]: "x" },
    }));
    const dir = run(
      1,
      [
        { name: k("klein_apply"), input: { ops: sets.slice(0, 20) } },
        { name: k("klein_apply"), input: { ops: sets.slice(20), dry_run: true } },
        { name: k("klein_export"), input: { node: page, format: "react", save_as: "landing" } },
      ],
      ["landing.klein", doc],
    );
    const out = join(dir, "klein-out", "landing");
    for (const f of generate(parsed.doc, page as Id, await stillEnv(tmp))) {
      if (f.path === drop) continue;
      mkdirSync(join(out, f.path, ".."), { recursive: true });
      writeFileSync(join(out, f.path), f.text);
    }
    return scoreRun(dir);
  }

  it("counts override sets that applied, and leaves boxes unmeasured without --boxes", async () => {
    const r = await exported();
    expect(crit(r, "override sets")).toMatchObject({ pass: true, detail: "20 of 20 sets" });
    // the eval's finding, fixed in M12: an override inside a nested instance passes through as a prop
    expect(crit(r, "every component")).toMatchObject({ pass: true });
    expect(crit(r, "boxes")).toMatchObject({ pass: null });
    expect(r.pass).not.toBe(true);
  });

  it("records whether icons came from the icon op (v1-product §6: not from ellipses)", async () => {
    const r = await exported();
    expect(crit(r, "icons from the icon op")).toMatchObject({ pass: false });
    expect(crit(r, "icons from the icon op")?.detail).toMatch(/^0 icon ops, 0 icon layers; \d+ ellipses/);
    const doc = readFileSync(join(samples, "run1-landing.klein"), "utf8");
    const icon = { op: "icon", name: "leaf", at: { parent: page } };
    const withIcon = await scoreRun(
      run(1, [{ name: k("klein_apply"), input: { ops: [icon, icon] } }], ["landing.klein", doc]),
    );
    expect(crit(withIcon, "icons from the icon op")).toMatchObject({ pass: true });
    expect(crit(withIcon, "icons from the icon op")?.detail).toMatch(/^2 icon ops/);
  });

  it("counts icons a script made, which reach the file but not the transcript", async () => {
    const file = (name: string) =>
      klein([
        { id: "p1", kind: "page", parent: "doc" },
        { id: "pg", kind: "frame", parent: "p1", props: { w: 1440, h: 900 } },
        { id: "ic", kind: "path", name, parent: "pg", props: { w: 24, h: 24, d: "M0 0L24 24" } },
      ]);
    const script = [{ name: k("klein_apply"), input: { ops: [{ op: "script", src: "emit(icon)" }] } }];
    const leaf = await scoreRun(run(1, script, ["landing.klein", file("leaf")]));
    expect(crit(leaf, "icons from the icon op")).toMatchObject({
      pass: true,
      detail: "0 icon ops, 1 icon layers; 0 ellipses of 48 px or less",
    });
    // a path named after something else is a drawing, not an icon
    const wave = await scoreRun(run(1, script, ["landing.klein", file("Backdrop wave")]));
    expect(crit(wave, "icons from the icon op")?.pass).toBe(false);
  });

  it("reads fonts and images from the folder the daemon keeps them in, <file>.assets", async () => {
    const r = await exported();
    expect(stillEnv).toHaveBeenLastCalledWith(
      join(r.dir, "landing.klein.assets"),
      expect.objectContaining({ root: "doc" }),
    );
  });

  it("names a component used on the page that has no file in the export", async () => {
    const r = await exported("components/Button.tsx");
    expect(crit(r, "every component")?.pass).toBe(false);
    expect(crit(r, "every component")?.detail).toContain("Button");
  });

  it("fails when nothing was exported", async () => {
    const r = await scoreRun(
      run(1, [], ["landing.klein", readFileSync(join(samples, "run1-landing.klein"), "utf8")]),
    );
    expect(crit(r, "every component")).toMatchObject({ pass: false, detail: "no code export" });
  });

  it("counts a set addressed <instance>/<node> as an override", async () => {
    const ops = Array.from({ length: 31 }, (_, i) => ({
      op: "set",
      id: `n_wnexs7/n_child${i}`,
      props: { content: "x" },
    }));
    const r = await scoreRun(
      run(
        1,
        [{ name: k("klein_apply"), input: { ops } }],
        ["landing.klein", readFileSync(join(samples, "run1-landing.klein"), "utf8")],
      ),
    );
    expect(crit(r, "override sets")).toMatchObject({ pass: false, detail: "31 of 31 sets" });
  });
});

describe("brief 2: five-screen flow", () => {
  it("finds the eval's hand-built card and 1 px spacers in run 2's file", async () => {
    const r = await scoreRun(
      run(2, [], ["app.klein", readFileSync(join(samples, "run2-app.klein"), "utf8")]),
    );
    expect(crit(r, "cards are instances")?.pass).toBe(false);
    expect(crit(r, "cards are instances")?.detail).toContain("Progress Card");
    expect(crit(r, "no spacer frames")?.pass).toBe(false);
  });

  it("a spacer is empty, unpainted and at most 2 px in one axis", () => {
    const parsed = parse(
      JSON.parse(
        klein([
          { id: "p1", kind: "page", parent: "doc" },
          { id: "col", kind: "frame", parent: "p1", props: { layout: "column", w: 390, h: 844 } },
          { id: "gap", kind: "frame", parent: "col", props: { w: 1, h: 8 } },
          {
            id: "rule",
            kind: "rect",
            parent: "col",
            props: { w: 300, h: 1, fills: [{ kind: "solid", color: "#DDDDDD" }] },
          },
          { id: "box", kind: "frame", parent: "col", props: { w: 40, h: 40 } },
        ]),
      ),
    );
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems));
    expect(spacers(parsed.doc).map((n) => n.id)).toEqual(["gap"]);
  });

  it("passes cards that are instances of a card component", async () => {
    const file = klein([
      { id: "p1", kind: "page", parent: "doc" },
      { id: "card", kind: "frame", name: "Card", parent: "p1", props: { component: true, w: 300, h: 100 } },
      { id: "title", kind: "text", parent: "card", props: { content: "Title" } },
      { id: "home", kind: "frame", name: "Home", parent: "p1", props: { w: 390, h: 844, layout: "column" } },
      { id: "c1", kind: "instance", name: "Streak Card", parent: "home", props: { component: "card" } },
      { id: "c2", kind: "instance", name: "Week Card", parent: "home", props: { component: "card" } },
      { id: "chart", kind: "rect", parent: "c2", props: { w: 200, h: 80 } },
    ]);
    const r = await scoreRun(run(2, [], ["app.klein", file]));
    expect(crit(r, "cards are instances")?.pass).toBe(true);
    expect(crit(r, "a card takes its content")).toMatchObject({ pass: true, detail: "Week Card" });
    expect(r.pass).toBe(true);
  });
});

describe("brief 2: only the screens' cards", () => {
  const library = [
    { id: "p1", kind: "page", parent: "doc" },
    { id: "card", kind: "frame", name: "Card", parent: "p1", props: { component: true, w: 350, h: 100 } },
    { id: "title", kind: "text", parent: "card", props: { content: "Title" } },
    // M18 run 3's library sheet: a section named after the card around the component, and a radius swatch
    { id: "sec", kind: "frame", name: "Card", parent: "p1", props: { w: "hug", h: "hug" } },
    { id: "swatch", kind: "frame", name: "radius-card", parent: "p1", props: { w: 92, h: 40 } },
    // M18 run 2's variant board, laying out card instances
    { id: "board", kind: "frame", name: "Card, tone", parent: "p1", props: { w: "hug", h: "hug" } },
    { id: "b1", kind: "instance", name: "Card", parent: "board", props: { component: "card" } },
    { id: "home", kind: "frame", name: "Home", parent: "p1", props: { w: 390, h: 844, layout: "column" } },
    { id: "list", kind: "frame", name: "Habit cards", parent: "home", props: { layout: "column" } },
    { id: "c1", kind: "instance", name: "Streak Card", parent: "list", props: { component: "card" } },
    { id: "c2", kind: "instance", name: "Week Card", parent: "list", props: { component: "card" } },
    { id: "chart", kind: "rect", parent: "c2", props: { w: 200, h: 80 } },
  ];

  it("passes a library whose sections, swatches and boards are named after cards", async () => {
    const r = await scoreRun(run(2, [], ["app.klein", klein(library)]));
    expect(crit(r, "cards are instances")).toMatchObject({
      pass: true,
      detail: "2 card instances, hand-built: none",
    });
    expect(crit(r, "a card takes its content")).toMatchObject({ pass: true, detail: "Week Card" });
  });

  it("fails a card built by hand on a screen, and card instances only off the screens", async () => {
    const hand = { id: "hb", kind: "frame", name: "Progress Card", parent: "home", props: { w: 350, h: 90 } };
    const r = await scoreRun(run(2, [], ["app.klein", klein([...library, hand])]));
    expect(crit(r, "cards are instances")).toMatchObject({
      pass: false,
      detail: "2 card instances, hand-built: Progress Card",
    });
    const offScreen = library.filter((n) => !["list", "c1", "c2", "chart"].includes(n.id));
    const none = await scoreRun(run(2, [], ["app.klein", klein(offScreen)]));
    expect(crit(none, "cards are instances")).toMatchObject({
      pass: false,
      detail: "0 card instances, hand-built: none",
    });
  });
});

describe("brief 3: launch video", () => {
  const file = (stage: boolean) =>
    klein([
      { id: "s1", kind: "scene", parent: "doc" },
      ...(stage ? [{ id: "st", kind: "stage", parent: "s1" }] : []),
    ]);
  const strip = { name: k("klein_render_image"), input: { target: "s1", frames: 8 } };

  it("passes a short run with a filmstrip of a scene with a stage", async () => {
    const r = await scoreRun(
      run(3, [strip, { name: k("klein_job"), input: { wait_seconds: 25 } }], ["launch.klein", file(true)]),
    );
    expect(r.pass).toBe(true);
  });

  it("fails 4 job calls, more than 40 calls, and a filmstrip without a stage", async () => {
    const jobs = Array.from({ length: 40 }, () => ({ name: k("klein_job") }));
    const r = await scoreRun(run(3, [strip, ...jobs], ["launch.klein", file(false)]));
    expect(r.criteria.filter((c) => c.pass === false).map((c) => c.name)).toEqual([
      "calls ≤ 40",
      "klein_job calls ≤ 3",
      "a filmstrip of a scene with a stage",
    ]);
  });
});

describe("brief 4: design-system sheet", () => {
  it("needs a component with two axes", async () => {
    const calls = [{ name: k("klein_get_nodes"), input: { ids: ["a"], resolved: true } }];
    const none = await scoreRun(run(4, calls, ["system.klein", klein([])]));
    expect(crit(none, "a variant set")).toMatchObject({ pass: false, detail: "none" });
    const set = klein([
      { id: "p1", kind: "page", parent: "doc" },
      {
        id: "btn",
        kind: "frame",
        name: "Button",
        parent: "p1",
        props: { component: true, axes: { style: ["a", "b"], size: ["m", "s"] } },
      },
    ]);
    const r = await scoreRun(run(4, calls, ["system.klein", set]));
    expect(crit(r, "a variant set")).toMatchObject({ pass: true, detail: "Button" });
  });

  // the brief: every colour and spacing in the components bound, then a still after the brand colour changes
  const sheet = (bound: boolean) =>
    klein([
      { id: "p1", kind: "page", parent: "doc" },
      { id: "brand", kind: "variable", parent: "doc", props: { value: "#0055FF" } },
      { id: "gap", kind: "variable", parent: "doc", props: { value: 8 } },
      {
        id: "btn",
        kind: "frame",
        parent: "p1",
        props: {
          component: true,
          fills: [{ kind: "solid", color: "#0055FF" }],
          padding: [8, 8, 0, 8],
          bind: bound ? { "fills[0].color": "brand", padding: "gap" } : { "fills[0].color": "brand" },
        },
      },
      {
        id: "label",
        kind: "text",
        parent: "btn",
        props: {
          fills: [{ kind: "solid", color: "#FFFFFF" }],
          bind: bound ? { "fills[0].color": "brand" } : {},
        },
      },
      // outside the components: not judged
      { id: "loose", kind: "rect", parent: "p1", props: { fills: [{ kind: "solid", color: "#123456" }] } },
    ]);
  const brand = {
    name: k("klein_apply"),
    input: { ops: [{ op: "set", id: "brand", props: { value: "#00AA88" } }] },
  };
  const still = { name: k("klein_render_image"), input: { target: "p1" } };

  it("reads the bindings in the file and wants a still after the brand change", async () => {
    const good = await scoreRun(run(4, [brand, still], ["system.klein", sheet(true)]));
    expect(crit(good, "components bound")).toMatchObject({ pass: true, detail: "5 of 5 bound" });
    const r = await scoreRun(run(4, [still, brand], ["system.klein", sheet(true)]));
    expect(crit(r, "a still after the brand change")).toMatchObject({ pass: false });
    expect(crit(good, "a still after the brand change")?.pass).toBe(true);
    const loose = await scoreRun(run(4, [brand, still], ["system.klein", sheet(false)]));
    expect(crit(loose, "components bound")?.detail).toBe(
      "unbound: btn padding[0], btn padding[1], btn padding[3], label fills[0]",
    );
  });
});

describe("brief 5: edit someone's file", () => {
  const file = (screenInScene: boolean) =>
    klein([
      { id: "p1", kind: "page", parent: "doc" },
      { id: "page", kind: "frame", parent: "p1", props: { w: 1440, h: 900 } },
      { id: "head", kind: "text", parent: "page", props: { content: "Calm" } },
      { id: "s1", kind: "scene", parent: "doc" },
      { id: "copy", kind: "frame", parent: "s1", props: { w: 1440, h: 900 } },
      { id: "chead", kind: "text", parent: "copy", props: { content: "Calm" } },
      { id: "st", kind: "stage", parent: "s1" },
      {
        id: "dv",
        kind: "device",
        parent: "st",
        props: { model: "laptop", screen: screenInScene ? "copy" : "page" },
      },
      {
        id: "b1",
        kind: "block",
        parent: "s1",
        props: { target: screenInScene ? "chead" : "head", prop: "opacity", to: 1 },
      },
    ]);

  it("passes a device that shows and animates the page itself", async () => {
    const r = await scoreRun(run(5, [], ["landing.klein", file(false)]));
    expect(crit(r, "the promo")).toMatchObject({ pass: true });
    expect(crit(r, "dark theme")).toMatchObject({ pass: false, detail: "mode set: false; 0 ops" });
  });

  it("counts the theme ops M18 added, mode and bind, and names the scripts whose ops it cannot see", async () => {
    const ops = [
      { op: "create", ref: "$t", kind: "variable", name: "on_accent", at: { parent: "doc" } },
      ...["text", "frame"].map((kind) => ({ op: "bind", within: "p1", from: "white", to: "$t", kind })),
      { op: "mode", name: "dark", values: { white: "#10242A" } },
      { op: "copy", id: "page", ref: "$d", at: { parent: "p1" } },
      { op: "set", id: "$d", props: { mode: "dark" } },
      { op: "script", code: "emit({ op: 'set', id: 'page', props: { bind: {} } })" },
    ];
    const dark = klein([
      { id: "p1", kind: "page", parent: "doc" },
      { id: "page", kind: "frame", parent: "p1", props: { w: 1440, h: 900, mode: "dark" } },
    ]);
    const r = await scoreRun(run(5, [{ name: k("klein_apply"), input: { ops } }], ["landing.klein", dark]));
    expect(crit(r, "dark theme")).toMatchObject({
      pass: true,
      detail: "mode set: true; 5 ops, and 1 script whose ops are not seen",
    });
  });

  it("leaves out a mode of numbers only, the mobile page's, with its values and the frame that picks it (M19)", async () => {
    // every M19 run gave the 390 px page a mode of spacing values: item 2 of the brief, not the dark theme
    const theme = [
      ...Array.from({ length: 17 }, (_, i) => ({
        op: "create",
        kind: "variable",
        name: `role_${i}`,
        at: { parent: "doc" },
        props: { value: "#FFFFFF" },
      })),
      { op: "mode", name: "dark", values: { white: "#10242A" } },
      { op: "set", id: "page", props: { mode: "dark" } },
    ];
    const mobile = [
      { op: "mode", name: "mobile", values: { page_margin: 20, space_xl: 64 } },
      { op: "set", id: "space_md", props: { values: { mobile: 16 } } },
      { op: "set", id: "m", props: { w: 390, mode: "mobile" } },
    ];
    const dark = klein([
      { id: "p1", kind: "page", parent: "doc" },
      { id: "page", kind: "frame", parent: "p1", props: { w: 1440, h: 900, mode: "dark" } },
    ]);
    const score = async (ops: unknown[]) =>
      crit(
        await scoreRun(run(5, [{ name: k("klein_apply"), input: { ops } }], ["landing.klein", dark])),
        "dark theme",
      );
    expect(await score([...theme, ...mobile])).toMatchObject({
      pass: true,
      detail: "mode set: true; 19 ops",
    });
    // a mode that gives any colour is the theme's
    const dusk = [
      { op: "mode", name: "dusk", values: { white: "#20343A", page_margin: 24 } },
      { op: "set", id: "m", props: { mode: "dusk" } },
    ];
    expect(await score([...theme, ...mobile, ...dusk])).toMatchObject({
      pass: true,
      detail: "mode set: true; 21 ops",
    });
    const more = Array.from({ length: 10 }, () => ({ op: "bind", from: "white", to: "card", kind: "fill" }));
    expect(await score([...theme, ...mobile, ...dusk, ...more])).toMatchObject({
      name: "dark theme through a mode in ≤ 30 ops",
      pass: false,
      detail: "mode set: true; 31 ops",
    });
  });

  it("gives 2 ops more for each variable of the page that colours both text and surfaces", () => {
    expect(twoRoles("docs/evaluation/samples/run1-landing.klein").sort()).toEqual([
      "ink",
      "mist",
      "sea",
      "sea_dark",
      "white",
    ]);
  });

  it("fails a device that shows a copy inside the scene", async () => {
    const r = await scoreRun(run(5, [], ["landing.klein", file(true)]));
    expect(crit(r, "the promo")).toMatchObject({
      pass: false,
      detail: "the device shows a copy inside the scene",
    });
  });
});

// the fixture MP4s are made and probed with ffmpeg: skipped where it is missing (CI installs it on Linux only)
const ffmpeg = !spawnSync("ffmpeg", ["-version"]).error && !spawnSync("ffprobe", ["-version"]).error;
describe.skipIf(!ffmpeg)("brief 6: a launch video with music on the real page", () => {
  const file = (fadeOut: number) =>
    klein([
      { id: "p1", kind: "page", parent: "doc" },
      { id: "page", kind: "frame", parent: "p1", props: { w: 1440, h: 900 } },
      { id: "head", kind: "text", parent: "page", props: { content: "Calm" } },
      { id: "s1", kind: "scene", parent: "doc" },
      { id: "st", kind: "stage", parent: "s1" },
      { id: "dv", kind: "device", parent: "st", props: { model: "laptop", screen: "page" } },
      { id: "b1", kind: "block", parent: "s1", props: { target: "dv/head", prop: "opacity", to: 1 } },
      { id: "au", kind: "audio", parent: "s1", props: { asset: "a".repeat(64), fadeOut } },
    ]);
  const uses: Use[] = [
    { name: k("klein_import_asset"), input: { path: "music.wav" }, result: { hash: "a".repeat(64) } },
    {
      name: k("klein_export"),
      input: { target: "s1", format: "mp4", save_as: "promo.mp4" },
      result: { job: "j1", path: "klein-out/promo.mp4" },
    },
    { name: k("klein_job"), input: { id: "j1", wait_seconds: 25 }, result: { state: "done" } },
  ];
  const mp4 = (dir: string, sound: boolean) => {
    mkdirSync(join(dir, "klein-out"), { recursive: true });
    const audio = sound ? ["-f", "lavfi", "-i", "sine=d=1"] : [];
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=s=64x64:d=1",
      ...audio,
      "-shortest",
      join(dir, "klein-out", "promo.mp4"),
    ]);
  };

  it("passes the real page on a device, the music faded out, and an MP4 with sound", async () => {
    const dir = run(6, uses, ["landing.klein", file(2)]);
    mp4(dir, true);
    const r = await scoreRun(dir);
    expect(r.criteria.slice(2).map((c) => [c.name, c.pass])).toEqual([
      ["the video animates the real page", true],
      ["the music imported and faded out", true],
      ["an MP4 with sound", true],
      ["klein_job calls ≤ 3", true],
    ]);
  });

  it("fails music with no fade-out and an MP4 with no sound", async () => {
    const dir = run(6, uses, ["landing.klein", file(0)]);
    mp4(dir, false);
    const r = await scoreRun(dir);
    expect(crit(r, "the music")).toMatchObject({ pass: false, detail: "0 audio with a fade-out" });
    expect(crit(r, "an MP4")).toMatchObject({ pass: false, detail: "video" });
  });
});

describe("brief 7: SVG logo and JSX hero, then HTML", () => {
  const site = klein([
    { id: "p1", kind: "page", parent: "doc" },
    { id: "n_page", kind: "frame", parent: "p1" },
  ]);
  const uses = (html: boolean): Use[] => [
    { name: k("klein_import_asset"), input: { doc: "site.klein", path: "logo.svg" }, result: { hash: "ab" } },
    { name: k("klein_apply"), input: { ops: [{ op: "markup", at: { parent: "n_page" }, svg: "ab" }] } },
    {
      name: k("klein_apply"),
      input: { ops: [{ op: "markup", at: { parent: "n_page" }, jsx: "<section/>" }] },
    },
    {
      name: k("klein_export"),
      input: { doc: "site.klein", target: "n_page", format: html ? "html" : "react", save_as: "site" },
      result: { path: "klein-out/site", files: ["index.html", "styles.css"] },
    },
  ];
  it("passes an imported and placed SVG, a JSX hero and an HTML page on disk", async () => {
    const dir = run(7, uses(true), ["site.klein", site]);
    mkdirSync(join(dir, "klein-out", "site"), { recursive: true });
    writeFileSync(join(dir, "klein-out", "site", "index.html"), "<!doctype html>");
    const r = await scoreRun(dir);
    expect(r.criteria.filter((c) => c.pass !== true)).toEqual([]);
    expect(r.pass).toBe(true);
  });
  it("fails without the SVG, the JSX or an HTML export", async () => {
    const r = await scoreRun(run(7, uses(false).slice(3), ["site.klein", site]));
    expect(crit(r, "the SVG logo")).toMatchObject({ pass: false, detail: "0 SVG imports, 0 markup svg ops" });
    expect(crit(r, "the hero from JSX")?.pass).toBe(false);
    expect(crit(r, "an HTML export")).toMatchObject({ pass: false, detail: "no html export" });
  });
});

describe("digest", () => {
  const holdsNothing = (id: string, n: number) => ({
    problems: [
      { op_index: n, code: "unknown-node", path: "id", message: `"Pricing card" holds nothing at "${id}"` },
    ],
  });

  it("groups one mistake made with different ids in two runs, and quotes each run's friction", async () => {
    const runs = await Promise.all(
      ["n_a/n_b", "n_c/n_d"].map((id, i) => {
        const dir = join(tmp, `brief7-run${i + 1}`);
        mkdirSync(dir);
        const refused = { name: k("klein_apply"), error: true, result: holdsNothing(id, i + 3) };
        const end = {
          subtype: "success",
          is_error: false,
          result: `OUTPUT\nsite.klein\nFRICTION\nrun ${i + 1}`,
        };
        writeFileSync(join(dir, "stream.jsonl"), stream([refused], end));
        return scoreRun(dir);
      }),
    );
    const md = digest(runs);
    expect(md).toContain("| 2 | 7.1, 7.2 | klein_apply unknown-node id: … holds nothing at … |");
    expect(md).toContain("- Brief 7: klein_apply 2");
    expect(md).toContain("### Brief 7, run 1\n\nFRICTION\nrun 1");
    expect(md).toContain("### Brief 7, run 2\n\nFRICTION\nrun 2");
  });

  it("names a refusal the client made before Klein saw the call", () => {
    const text =
      "<tool_use_error>InputValidationError: klein_apply was called with input that could not be parsed as JSON. You sent (first 200 of 6521 bytes)";
    expect(shape(text)).toMatch(
      /^client: InputValidationError: klein_apply was called with input that could not be parsed as JSON/,
    );
  });
});

describe("aggregate", () => {
  const score = (brief: number, run: number, pass: boolean, calls = 30, cost = 2) =>
    ({ brief, run, pass, calls, rounds: 10, cost }) as RunScore;
  it("a brief passes on 2 of 3 runs; a pass is judged on all five briefs' calls and cost", () => {
    const runs = [1, 2, 3, 4, 5].flatMap((b) => [
      score(b, 1, true),
      score(b, 2, b !== 1),
      score(b, 3, false, 40, 2.5),
    ]);
    const a = aggregate(runs);
    expect(a.briefs.map((b) => b.pass)).toEqual([false, true, true, true, true]);
    expect(a.passes).toEqual([
      { run: 1, briefs: 5, calls: 150, rounds: 50, cost: 10, pass: true },
      { run: 2, briefs: 5, calls: 150, rounds: 50, cost: 10, pass: true },
      { run: 3, briefs: 5, calls: 200, rounds: 50, cost: 12.5, pass: false },
    ]);
    expect(a.pass).toBe(false);
  });
  it("briefs 6 and 7 count as briefs but not toward a pass's calls and cost", () => {
    const runs = [1, 2, 3, 4, 5, 6, 7].map((b) => score(b, 1, true, b > 5 ? 100 : 30));
    const a = aggregate(runs);
    expect(a.passes).toEqual([{ run: 1, briefs: 5, calls: 150, rounds: 50, cost: 10, pass: true }]);
    expect(a.briefs).toHaveLength(7);
    expect(a.pass).toBe(true);
    expect(aggregate(runs.filter((r) => r.brief !== 3)).pass).toBe(false);
  });
});

describe("npm run bench", () => {
  it("scores brief 1's boxes, without which no run of it passes and neither can the benchmark", () => {
    const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));
    expect(scripts.bench).toMatch(/node bench\/score\.ts \S+ --boxes/);
  });
});

describe("runone.sh with a stub claude", () => {
  it("makes a sealed, fresh run folder outside the repository and scores it", async ({ skip }) => {
    skip(process.platform === "win32", "runone.sh and its stand-in claude are bash scripts");
    const bin = join(tmp, "bin");
    mkdirSync(bin);
    // the stub records its arguments and answers with a run that read the file and animated nothing
    const canned = stream([{ name: k("klein_get_outline"), input: { doc: "landing.klein" } }]);
    writeFileSync(join(tmp, "canned.jsonl"), canned);
    writeFileSync(
      join(bin, "claude"),
      `#!/usr/bin/env bash\nprintf '%s\\0' "$@" > args.txt\npwd > cwd.txt\ncat "${join(tmp, "canned.jsonl")}"\n`,
    );
    chmodSync(join(bin, "claude"), 0o755);
    const cli = join(tmp, "cli.mjs");
    writeFileSync(cli, "");
    const base = join(tmp, "bench");
    const out = execFileSync("bash", ["bench/runone.sh", "5", "2"], {
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, KLEIN_CLI: cli, KLEIN_BENCH_DIR: base },
      encoding: "utf8",
    });
    const dir = join(base, "brief5-run2");
    expect(out.trim()).toBe(dir);
    expect(readFileSync(join(dir, "cwd.txt"), "utf8").trim()).toBe(dir);
    expect(
      execFileSync("git", ["-C", dir, "rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim(),
    ).toBe(dir);
    expect(readFileSync(join(dir, "landing.klein"), "utf8")).toBe(
      readFileSync(join(samples, "run1-landing.klein"), "utf8"),
    );
    expect(JSON.parse(readFileSync(join(dir, "mcp.json"), "utf8"))).toEqual({
      mcpServers: {
        klein: {
          command: "node",
          args: [cli, "mcp"],
          env: {
            KLEIN_RUNTIME_DIR: join(dir, ".klein-run"),
            KLEIN_STATE_DIR: join(dir, ".klein-run", "state"),
            KLEIN_BROWSER: join(dir, ".klein-run", "browser.sh"),
          },
        },
      },
    });
    const args = readFileSync(join(dir, "args.txt"), "utf8").split("\0");
    expect(args[1]).toBe(readFileSync("bench/briefs/brief5.txt", "utf8").trimEnd());
    const flag = (f: string) => args[args.indexOf(f) + 1];
    expect(flag("--tools")).toBe("");
    expect(flag("--allowedTools")).toBe("mcp__klein__*");
    expect(flag("--disallowedTools")?.split(",")).toEqual(
      expect.arrayContaining(["Bash", "Read", "Write", "Agent"]),
    );
    expect(flag("--mcp-config")).toBe("mcp.json");
    for (const f of [
      "--strict-mcp-config",
      "--disable-slash-commands",
      "--no-session-persistence",
      "--verbose",
    ])
      expect(args).toContain(f);
    expect(flag("--max-turns")).toBe("80");
    expect(flag("--model")).toBe("claude-opus-5-6");
    expect(JSON.parse(readFileSync(join(dir, "meta.json"), "utf8"))).toMatchObject({
      brief: 5,
      run: 2,
      exit: 0,
    });

    const r = await scoreRun(dir);
    expect(r).toMatchObject({ brief: 5, run: 2, calls: 1, non_klein: [], pass: false });
    expect(crit(r, "the promo")?.detail).toBe("no device shows a frame");

    // refuses to reuse a run folder
    expect(() =>
      execFileSync("bash", ["bench/runone.sh", "5", "2"], {
        env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, KLEIN_CLI: cli, KLEIN_BENCH_DIR: base },
        stdio: "pipe",
      }),
    ).toThrow();
  });
});
