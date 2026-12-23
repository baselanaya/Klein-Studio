// M17 Task 7: the architecture §11 budgets no test or earlier bench measures. One run prints one JSON line.
//
//   node scripts/bench-m17.ts
//
// - batch: core's `session.apply` of 200 creates on the 5,052-node grid (target under 20 ms), the same batches
//   one after another as the grid grows, and one as a `klein_apply` through a real MCP client, for reference
//   (that adds the daemon, lint and the pipe).
// - evaluate: core's `evaluate` of perf.spec's 300-layer scene at each of its 361 instants (under 4 ms a frame).
// - still: `klein_render_image` of a page through a real MCP client (under 300 ms).
// - reads: the largest default answer of each read tool on the templates and on bench-m10's 49,898-node board,
//   in tokens as bytes / 3 (default under 2,000, cap 20,000).
//
// Run it only on an otherwise idle machine: the numbers go into the plans' Deviations.
import { cpSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  emptyDoc,
  evaluate,
  type Id,
  type Op,
  openSession,
  parse,
  serialize,
  type TempRef,
} from "@klein/core";
import { stillEnv, TOPICS, tokens } from "@klein/host";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const load = (file: string) => {
  const r = parse(JSON.parse(readFileSync(file, "utf8")));
  if (!r.ok) throw new Error(`${file}: ${JSON.stringify(r.problems)}`);
  return openSession(r.doc);
};
const actor = { kind: "user" as const, id: "user:bench", name: "bench" };
const solid = (color: string) => [{ kind: "solid", color }];
const stats = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const at = (q: number) =>
    Math.round((s[Math.min(s.length - 1, Math.floor(q * s.length))] as number) * 100) / 100;
  return { n: s.length, p50: at(0.5), p95: at(0.95), max: at(1) };
};
async function timed(f: () => unknown) {
  const began = performance.now();
  await f();
  return performance.now() - began;
}
const rects = (parent: string, n: number, seed: number): Op[] =>
  Array.from({ length: n }, (_, i) => ({
    op: "create",
    kind: "rect",
    name: `Bench ${seed}.${i}`,
    at: { parent: parent as Id },
    props: { x: (i % 20) * 30, y: Math.floor(i / 20) * 30, w: 24, h: 24, fills: solid("#5B7CFFFF") },
  }));

// --- batch, in core: each on the grid as it is (5,052 nodes), as the time grows with the document; and the
// same 20 batches one after another, to 9,052 nodes, for that growth
const grid = load("fixtures/grid-5000.klein").doc;
const frame = [...grid.nodes.values()].find((n) => n.kind === "frame")?.id as string;
const coreBatch: number[] = [];
const growing: number[] = [];
const session = openSession(grid);
for (let r = 0; r < 25; r++) {
  const ops = rects(frame, 200, r);
  const once = openSession(grid);
  coreBatch.push(
    await timed(() => {
      const res = once.apply({ actor, label: `Batch ${r}`, ops });
      if (!res.ok) throw new Error(JSON.stringify(res.problems));
    }),
  );
  if (r >= 5) growing.push(await timed(() => session.apply({ actor, label: `Batch ${r}`, ops })));
}

// --- evaluate, in core: perf.spec's "playing a scene of 300 layers", 12 cards of 25 layers
const scenic = load("fixtures/hello.klein");
const made = scenic.apply({
  actor,
  label: "Scene",
  ops: [
    {
      op: "create",
      ref: "$scene" as TempRef,
      kind: "scene",
      name: "Launch",
      at: { parent: "doc" as Id },
      props: { w: 1920, h: 1080, duration: 6, fps: 60, background: "#14161AFF" },
    },
  ],
});
if (!made.ok) throw new Error(JSON.stringify(made.problems));
const scene = made.refs.$scene as Id;
for (let c = 0; c < 12; c++) {
  const at = { parent: "$card" as TempRef };
  const y = 60 + Math.floor(c / 4) * 330;
  const block = (prop: string, from: number, to: number, t0: number, t1: number, ease: unknown) => ({
    op: "create" as const,
    kind: "block",
    at: { parent: scene },
    props: { target: "$card", prop, from, to, t0, t1, ease },
  });
  const r = scenic.apply({
    actor,
    label: `Card ${c + 1}`,
    ops: [
      {
        op: "create",
        ref: "$card" as TempRef,
        kind: "frame",
        name: `Card ${c + 1}`,
        at: { parent: scene },
        props: {
          x: 60 + (c % 4) * 460,
          y,
          w: 420,
          h: 290,
          radius: 16,
          fills: solid("#22252BFF"),
          clip: true,
        },
      },
      {
        op: "create",
        kind: "text",
        at,
        props: { content: `Card ${c + 1}`, x: 24, y: 20, size: 28, weight: 700, fills: solid("#FFFFFFFF") },
      },
      {
        op: "create",
        kind: "text",
        at,
        props: { content: "Sixty frames a second", x: 24, y: 60, size: 16, fills: solid("#9AA1ADFF") },
      },
      ...Array.from({ length: 22 }, (_, i) => ({
        op: "create" as const,
        kind: i % 3 ? "rect" : "ellipse",
        at,
        props: {
          x: 24 + (i % 11) * 34,
          y: 110 + Math.floor(i / 11) * 80,
          w: 26,
          h: 60,
          fills: solid(["#C9A227FF", "#5B7CFFFF", "#E0447CFF"][i % 3] as string),
        },
      })),
      block("opacity", 0, 1, c * 0.1, c * 0.1 + 2.5, { spring: { bounce: 0 } }),
      block("y", y + 120, y, c * 0.1, c * 0.1 + 2.5, { spring: { bounce: 0.3 } }),
      block("rotation", 0, 4, 2.5, 6, "linear"),
    ] as Op[],
  });
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
}
const env = await stillEnv(tmpdir(), scenic.doc);
const layers = evaluate(scenic.doc, scene, 3, env).layers.length;
const frames: number[] = [];
for (let pass = 0; pass < 2; pass++)
  for (let i = 0; i <= 360; i++) {
    const ms = await timed(() => evaluate(scenic.doc, scene, i / 60, env));
    if (pass) frames.push(ms); // the first pass shapes the text once, as the editor has before it plays
  }

// --- through MCP: a temp root with the templates and the 49,898-node board
const root = realpathSync(mkdtempSync(join(tmpdir(), "klein-bench17-")));
const run = mkdtempSync(join(tmpdir(), "klein-bench17-run-"));
const templates = "packages/host/templates";
const names = readdirSync(templates).filter((f) => f.endsWith(".klein"));
for (const f of names) cpSync(join(templates, f), join(root, f));
cpSync("fixtures/grid-5000.klein", join(root, "grid-5000.klein"));
const board = openSession(emptyDoc("Board"));
{
  // bench-m10's board: a 12,000 px frame of cards of five layers, to 49,898 nodes
  const page = [...board.doc.nodes.values()].find((n) => n.kind === "page")?.id as Id;
  const b = board.apply({
    actor,
    label: "Board",
    ops: [
      {
        op: "create",
        ref: "$b" as TempRef,
        kind: "frame",
        name: "Board",
        at: { parent: page },
        props: { w: 12000, h: 12000 },
      },
    ],
  });
  if (!b.ok) throw new Error(JSON.stringify(b.problems));
  const id = b.refs.$b as Id;
  for (let i = 0; board.doc.nodes.size + 5 <= 49_900; i += 100) {
    const ops: Op[] = [];
    for (let k = i; k < i + 100 && board.doc.nodes.size + ops.length + 5 <= 49_900; k++) {
      const r = `$c${k}` as TempRef;
      const at = { parent: r };
      ops.push(
        {
          op: "create",
          ref: r,
          kind: "frame",
          name: `Card ${k}`,
          at: { parent: id },
          props: {
            x: (k % 100) * 118,
            y: Math.floor(k / 100) * 70,
            w: 110,
            h: 62,
            radius: 8,
            fills: solid("#FFFFFFFF"),
          },
        },
        { op: "create", kind: "ellipse", at, props: { x: 8, y: 8, w: 20, h: 20, fills: solid("#5B7CFFFF") } },
        {
          op: "create",
          kind: "text",
          at,
          props: { x: 34, y: 8, content: `Item ${k}`, size: 12, weight: 600 },
        },
        { op: "create", kind: "text", at, props: { x: 8, y: 34, content: "Lorem status", size: 10 } },
        {
          op: "create",
          kind: "rect",
          at,
          props: { x: 8, y: 52, w: 94, h: 4, radius: 2, fills: solid("#E0447CFF") },
        },
      );
    }
    const r = board.apply({ actor, label: "Cards", ops });
    if (!r.ok) throw new Error(JSON.stringify(r.problems));
  }
}
writeFileSync(join(root, "board.klein"), serialize(board.doc));

const env2 = {
  ...(process.env as Record<string, string>),
  KLEIN_RUNTIME_DIR: run,
  KLEIN_STATE_DIR: join(run, "state"),
  KLEIN_CONFIG_DIR: join(run, "config"),
  KLEIN_BROWSER: "true",
  TMPDIR: run,
};
const client = new Client({ name: "bench", version: "1" });
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [resolve("packages/mcp/src/cli.ts"), "mcp"],
    cwd: root,
    env: env2,
  }),
);
// biome-ignore lint/suspicious/noExplicitAny: tool answers are read freely
const call = async (name: string, args: Record<string, unknown>): Promise<{ text: string; s: any }> => {
  // biome-ignore lint/suspicious/noExplicitAny: as above
  const r = (await client.callTool({ name, arguments: args })) as any;
  if (r.isError) throw new Error(`${name}: ${r.content.at(-1)?.text}`);
  return {
    text: r.content.find((c: { type: string }) => c.type === "text")?.text ?? "",
    s: r.structuredContent,
  };
};
try {
  // the batch as one klein_apply
  const outline = (await call("klein_get_outline", { doc: "grid-5000.klein" })).s;
  const target = outline.nodes.find((n: { kind: string }) => n.kind === "frame").id as string;
  const mcpBatch: number[] = [];
  for (let r = 0; r < 15; r++)
    mcpBatch.push(
      await timed(() =>
        call("klein_apply", { doc: "grid-5000.klein", label: `Batch ${r}`, ops: rects(target, 200, r) }),
      ),
    );

  // 2D stills: the landing template's page, at the default scale
  const landing = (await call("klein_get_outline", { doc: "landing.klein" })).s;
  const page = landing.nodes.find((n: { kind: string }) => n.kind === "page").id as string;
  await call("klein_render_image", { doc: "landing.klein", target: page }); // CanvasKit and the fonts load once
  const still: number[] = [];
  for (let i = 0; i < 15; i++)
    still.push(await timed(() => call("klein_render_image", { doc: "landing.klein", target: page })));
  const gridFrame: number[] = [];
  for (let i = 0; i < 15; i++)
    gridFrame.push(await timed(() => call("klein_render_image", { doc: "grid-5000.klein", target })));

  // reads: each read tool with only its required arguments. A refusal is kept with the size it names.
  const reads: Record<string, { tokens: number; doc: string }> = {};
  const refused: string[] = [];
  const read = async (doc: string, tool: string, args: Record<string, unknown>, key = tool) => {
    const r = (await client.callTool({
      name: tool,
      arguments: doc === "-" ? args : { doc, ...args },
    })) as { isError?: boolean; content: { type: string; text?: string }[] };
    const text = r.content.find((c) => c.type === "text")?.text ?? "";
    if (r.isError) refused.push(`${key} on ${doc}: ${JSON.parse(text).problems[0].message}`);
    else if (tokens(text) > (reads[key]?.tokens ?? -1)) reads[key] = { tokens: tokens(text), doc };
  };
  for (const doc of [...names, "board.klein"]) {
    const o = await call("klein_get_outline", { doc });
    const top = o.s.nodes.filter((n: { kind: string }) => n.kind !== "document" && n.kind !== "page");
    const firstPage = o.s.nodes.find((n: { kind: string }) => n.kind === "page").id as string;
    await read(doc, "klein_get_outline", {});
    await read(doc, "klein_get_nodes", { ids: [top[0].id] }, "klein_get_nodes, 1 id");
    await read(
      doc,
      "klein_get_nodes",
      { ids: top.slice(0, 50).map((n: { id: string }) => n.id) },
      "klein_get_nodes, 50 ids",
    );
    await read(doc, "klein_find_nodes", { where: {} });
    await read(doc, "klein_check", { target: firstPage });
    await read(doc, "klein_render_image", { target: firstPage }); // the text beside the image
    await read(doc, "klein_get_history", {});
    await read(doc, "klein_get_editor_state", {});
  }
  // the schema needs kinds, a topic or fonts: each topic, the fonts, and its description's example
  for (const topic of Object.keys(TOPICS))
    await read("-", "klein_get_schema", { topic }, `klein_get_schema ${topic}`);
  await read("-", "klein_get_schema", { fonts: true }, "klein_get_schema fonts");
  for (const kind of ["frame", "text", "scene", "stage"])
    await read("-", "klein_get_schema", { kinds: [kind] }, `klein_get_schema ${kind}`);
  await read("-", "klein_get_schema", { kinds: ["frame", "text"] }, "klein_get_schema frame+text");
  reads.klein_list_documents = { tokens: tokens((await call("klein_list_documents", {})).text), doc: "-" };

  console.log(
    JSON.stringify({
      batch200_core_ms: stats(coreBatch.slice(5)),
      batch200_core_growing_ms: growing.map((ms) => Math.round(ms * 10) / 10),
      batch200_klein_apply_ms: stats(mcpBatch.slice(3)),
      evaluate_300: { layers, ms: stats(frames) },
      still_landing_ms: stats(still),
      still_grid_frame_ms: stats(gridFrame),
      board_nodes: board.doc.nodes.size,
      reads,
      refused,
    }),
  );
} finally {
  await client.close();
  try {
    const { pid } = JSON.parse(readFileSync(join(run, "daemon.json"), "utf8"));
    process.kill(pid, "SIGTERM");
  } catch {
    // no daemon, or it has gone
  }
  rmSync(root, { recursive: true, force: true });
  rmSync(run, { recursive: true, force: true });
}
