import { cpSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import data from "../src/icons/lucide.json" with { type: "json" };
import { MAX_QUERY, scalePath, searchIcons } from "../src/icons.ts";
import { canvasKit } from "../src/still.ts";
import { type Ctx, callTool, type ToolResult } from "../src/tools.ts";
import { openWorkspace } from "../src/workspace.ts";
import { decodePng } from "./png.ts";

const icons = data.icons as unknown as Record<string, [string, string]>;

describe("the Lucide data", () => {
  test("every icon's outline reads, inside the 24 px box; shapes became paths exactly", async () => {
    const ck = await canvasKit();
    const bounds = (d: string) => {
      const p = ck.Path.MakeFromSVGString(d);
      if (!p) throw new Error(d);
      const b = [...p.computeTightBounds()].map((n) => Math.round(n * 100) / 100);
      p.delete();
      return b;
    };
    expect(Object.keys(icons).length).toBeGreaterThan(1500);
    for (const [name, [d]] of Object.entries(icons)) {
      const [l, t, r, b] = bounds(d) as number[];
      expect(Math.min(l as number, t as number), name).toBeGreaterThanOrEqual(0);
      expect(Math.max(r as number, b as number), name).toBeLessThanOrEqual(24);
    }
    expect(bounds(icons.circle?.[0] as string)).toEqual([2, 2, 22, 22]); // <circle r=10>
    expect(bounds(icons.square?.[0] as string)).toEqual([3, 3, 21, 21]); // <rect rx=2>
    // <path d="M18 6 6 18"/><path d="m6 6 12 12"/>: the second "m" stays absolute once joined
    expect(bounds(icons.x?.[0] as string)).toEqual([6, 6, 18, 18]);
  });
  test("scaling an outline by hand matches Skia's transform, arcs included", async () => {
    const ck = await canvasKit();
    const bounds = (d: string) => {
      const p = ck.Path.MakeFromSVGString(d);
      if (!p) throw new Error(d);
      const b = [...p.computeTightBounds()];
      p.delete();
      return b;
    };
    for (const [name, [d]] of Object.entries(icons)) {
      const want = bounds(d).map((n, i) => n * 2.5 + (i % 2 ? 7 : 0));
      const got = bounds(scalePath(d, 2.5, 0, 7));
      for (const [i, n] of got.entries()) expect(Math.abs(n - (want[i] as number)), name).toBeLessThan(0.01);
    }
  });
});

describe("search", () => {
  test("by name, then by tag; case and separators do not matter", () => {
    expect(searchIcons("search")[0]?.name).toBe("search");
    expect(searchIcons("Search")[0]?.name).toBe("search");
    expect(searchIcons("magnifier").map((i) => i.name)).toContain("search");
    expect(searchIcons("arrow right")[0]?.name).toBe("arrow-right");
    expect(searchIcons("arrow_right")[0]?.name).toBe("arrow-right");
    expect(searchIcons("home").map((i) => i.name)).toContain("house");
    expect(searchIcons("  ")).toEqual([]);
    expect(searchIcons("zzqx")).toEqual([]);
    expect(searchIcons("a", 5)).toHaveLength(5);
  });
  test("a huge query is cut to its first characters and answers fast", () => {
    const t = performance.now();
    expect(searchIcons(`search${"x".repeat(1_000_000)}`)).toEqual(
      searchIcons(`search${"x".repeat(MAX_QUERY)}`),
    );
    expect(performance.now() - t).toBeLessThan(500);
  });
});

describe("the icon op", () => {
  let root: string;
  let ctx: Ctx;
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "klein-icons-")));
    cpSync("fixtures/hello.klein", join(root, "hello.klein"));
    ctx = {
      actor: { kind: "agent", id: "a", name: "a" },
      roots: [root],
      workspace: openWorkspace({ journalDir: join(root, ".journal") }),
    };
  });
  afterEach(() => rmSync(root, { recursive: true }));
  const apply = (ops: unknown[], more = {}) =>
    callTool(ctx, "klein_apply", { doc: "hello.klein", label: "icon", ops, ...more });

  test("inserts one stroked path named after the icon, scaled to w and h; it renders", async () => {
    const red = [{ kind: "solid", color: "#FF0000" }];
    const r = await apply(
      [
        { op: "create", ref: "$box", kind: "frame", at: { parent: "p1" }, props: { w: 64, h: 64 } },
        {
          op: "icon",
          ref: "$i",
          name: "Search",
          at: { parent: "$box" },
          props: { w: 48, h: 48, strokes: red },
        },
        { op: "icon", name: "menu", at: { parent: "$box" } },
      ],
      { render: "$box" },
    );
    if ("problems" in r) throw new Error(JSON.stringify(r.problems));
    const { refs } = r.structured as { refs: Record<string, string> };
    const nodes = await callTool(ctx, "klein_get_nodes", { doc: "hello.klein", ids: [refs.$i] });
    if ("problems" in nodes) throw new Error(JSON.stringify(nodes.problems));
    const [node] = (
      nodes.structured as { nodes: { kind: string; name: string; props: Record<string, unknown> }[] }
    ).nodes;
    expect(node).toMatchObject({ kind: "path", name: "search" });
    expect(node?.props).toMatchObject({
      w: 48,
      h: 48,
      strokeWidth: 4,
      strokeCap: "round",
      strokeJoin: "round",
    });
    expect(node?.props.strokes).toEqual(red);
    const ck = await canvasKit();
    const p = ck.Path.MakeFromSVGString(node?.props.d as string);
    expect([...(p?.computeTightBounds() ?? [])].map(Math.round)).toEqual([6, 6, 42, 42]); // 3..21 doubled
    p?.delete();
    // the still shows red strokes on the frame's white
    const png = decodePng(Buffer.from((r as ToolResult).images?.[0]?.data ?? "", "base64"));
    let reds = 0;
    for (let i = 0; i < png.rgba.length; i += 4)
      if ((png.rgba[i] as number) > 200 && (png.rgba[i + 1] as number) < 80) reds++;
    expect(reds).toBeGreaterThan(50);
  });

  test("a name Lucide renamed draws the icon it is now, as Lucide's own alias says (M18 bench)", async () => {
    // the names agents sent in the M18 benchmark, and an older one; the drawings are Lucide 1.94's
    const renamed = {
      waves: "waves-horizontal",
      "person-standing": "person-arms-spread",
      "circle-alert": "circle-exclamation-point",
      "alert-circle": "circle-exclamation-point",
    };
    const r = await apply(
      Object.keys(renamed).map((name, i) => ({ op: "icon", ref: `$i${i}`, name, at: { parent: "n_home" } })),
    );
    if ("problems" in r) throw new Error(JSON.stringify(r.problems));
    const { refs } = r.structured as { refs: Record<string, string> };
    const read = await callTool(ctx, "klein_get_nodes", { doc: "hello.klein", ids: Object.values(refs) });
    if ("problems" in read) throw new Error(JSON.stringify(read.problems));
    const nodes = (read.structured as { nodes: { name: string; props: { d: string } }[] }).nodes;
    expect(nodes.map((n) => [n.name, n.props.d])).toEqual(
      Object.values(renamed).map((now) => [now, icons[now]?.[0]]),
    );
    expect(searchIcons("circle-alert")[0]?.name).toBe("circle-exclamation-point");
  });

  test("an unknown name is a problem that names the close icons; nothing is applied", async () => {
    const r = await apply([
      { op: "create", kind: "rect", at: { parent: "n_home" } },
      { op: "icon", name: "magnifier", at: { parent: "n_home" } },
    ]);
    expect("problems" in r && r.problems).toEqual([
      expect.objectContaining({
        op_index: 1,
        code: "bad-value",
        path: "name",
        message: expect.stringMatching(/search/),
      }),
    ]);
    const bad = await apply([{ op: "icon", name: "x", at: { parent: "n_home" }, size: 3 }]);
    expect("problems" in bad && bad.problems.map((p) => p.path)).toEqual(["size"]);
  });

  test("the search is a tool answer too, for clients that read no resources (M18 bench)", async () => {
    // the benchmark's client, as many chat clients, reads no resources, and the unknown name's answer named one
    const text = async (topic: unknown) => {
      const r = await callTool(ctx, "klein_get_schema", { topic });
      return "structured" in r ? (r.structured as { text?: string }).text : r;
    };
    const found = await text(["icons", "icons:magnifier"]);
    expect(found).toMatch(/^# Icons\n/);
    expect(found).toMatch(/\n\n# Icons for "magnifier"\n- search \(.*magnifier.*\)\n/);
    expect(await text("icons:Arrow Right")).toMatch(/^# Icons for "Arrow Right"\n- arrow-right /);
    expect(await text("icons:zzqx")).toBe('# Icons for "zzqx"\nNo icon has a name or tag like it.');
    expect((await text(`icons:${"a".repeat(1000)}`)) as string).toMatch(
      new RegExp(`^# Icons for "a{${MAX_QUERY}}"`),
    );
    const many = await callTool(ctx, "klein_get_schema", {
      topic: [...Array(9).keys()].map((i) => `icons:${i}`),
    });
    expect("problems" in many && many.problems[0]?.code).toBe("limit");
    const unknown = await apply([{ op: "icon", name: "waves-diagonal", at: { parent: "n_home" } }]);
    expect("problems" in unknown && unknown.problems[0]?.message).toMatch(
      /\(search: klein_get_schema \{"topic":"icons:<word>"\}\)$/,
    );
  });

  test("a huge name (200 kB, under the call cap) is refused before any search", async () => {
    for (const name of ["a ".repeat(100_000), "z".repeat(200_000)]) {
      const t = performance.now();
      const r = await apply([{ op: "icon", name, at: { parent: "n_home" } }]);
      expect(performance.now() - t).toBeLessThan(50);
      expect("problems" in r && r.problems[0]?.message).toMatch(/at most 64 characters/);
    }
    // words are capped too: 64 characters of one-letter words is 8 searches, not 32
    const t = performance.now();
    expect(
      "problems" in (await apply([{ op: "icon", name: "q ".repeat(32), at: { parent: "n_home" } }])),
    ).toBe(true);
    expect(performance.now() - t).toBeLessThan(200);
  });
});
