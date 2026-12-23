// M18: what an agent's client waits for and reads. One run prints one JSON line; about a minute.
//
//   npm run build && node scripts/bench-m18.ts [--src]
//
// - cold: a new `klein mcp` with no daemon running, 5 times, each in its own runtime directory: the time to
//   connect (the process starts and answers the handshake), tools/list, the first tool call (the daemon starts),
//   the first klein_apply and the first klein_render_image (CanvasKit and the fonts load), and their sum.
// - warm: each common tool 30 times on the landing template through the same client: p50, p95 and the slowest,
//   and the answer's size in tokens (bytes / 3, as the budgets count).
// - list: tools/list in tokens.
//
// The built CLI (packages/mcp/dist) is what a person installs, so it is what is timed; --src times the sources.
// Run it only on an otherwise idle machine: the numbers go into the plans' Deviations.
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { tokens } from "@klein/host";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const cli = resolve(process.argv.includes("--src") ? "packages/mcp/src/cli.ts" : "packages/mcp/dist/cli.mjs");
const round = (ms: number) => Math.round(ms * 10) / 10;
const stats = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const at = (q: number) => round(s[Math.min(s.length - 1, Math.floor(q * s.length))] as number);
  return { n: s.length, p50: at(0.5), p95: at(0.95), max: at(1) };
};
type Answer = {
  isError?: boolean;
  content: { type: string; text?: string }[];
  // biome-ignore lint/suspicious/noExplicitAny: tool answers are read freely
  structuredContent?: any;
};

/** A workspace with the landing template and a client on a daemon of its own. `stop` ends both. */
async function start() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "klein-bench18-")));
  const run = realpathSync(mkdtempSync(join(tmpdir(), "klein-bench18-run-")));
  cpSync("packages/host/templates/landing.klein", join(root, "landing.klein"));
  const began = performance.now();
  const client = new Client({ name: "bench", version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [cli, "mcp"],
      cwd: root,
      env: {
        ...(process.env as Record<string, string>),
        KLEIN_RUNTIME_DIR: run,
        KLEIN_STATE_DIR: join(run, "state"),
        KLEIN_CONFIG_DIR: join(run, "config"),
        KLEIN_BROWSER: "true",
        TMPDIR: run,
      },
    }),
  );
  const connect = performance.now() - began;
  const call = async (name: string, args: Record<string, unknown>) => {
    const t = performance.now();
    const r = (await client.callTool({ name, arguments: args })) as Answer;
    const ms = performance.now() - t;
    const text = r.content.find((c) => c.type === "text")?.text ?? "";
    if (r.isError) throw new Error(`${name}: ${text}`);
    return { ms, tokens: tokens(text), s: r.structuredContent };
  };
  const stop = async () => {
    await client.close();
    // the daemon would idle out on its own; the bench ends it so five of them do not pile up
    try {
      process.kill((JSON.parse(readFileSync(join(run, "daemon.json"), "utf8")) as { pid: number }).pid);
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
    rmSync(root, { recursive: true, force: true });
    rmSync(run, { recursive: true, force: true });
  };
  return { client, connect, call, stop };
}

const D = { doc: "landing.klein" };
const cold: Record<string, number[]> = {};
const add = (key: string, ms: number) => {
  cold[key] = [...(cold[key] ?? []), ms];
};
let listTokens = 0;
for (let i = 0; i < 5; i++) {
  const s = await start();
  try {
    add("connect", s.connect);
    let t = performance.now();
    const list = await s.client.listTools();
    add("tools_list", performance.now() - t);
    listTokens = tokens(JSON.stringify(list.tools));
    const outline = await s.call("klein_get_outline", D);
    add("first_call", outline.ms);
    const text = (await s.call("klein_find_nodes", { ...D, where: { kind: "text" }, limit: 1 })).s.matches[0]
      .id as string;
    const page = outline.s.nodes.find((n: { kind: string }) => n.kind === "page").id as string;
    add(
      "first_apply",
      (
        await s.call("klein_apply", {
          ...D,
          label: "Bench",
          ops: [{ op: "set", id: text, props: { opacity: 0.9 } }],
        })
      ).ms,
    );
    add("first_render", (await s.call("klein_render_image", { ...D, target: page })).ms);
    t = cold.connect?.at(-1) ?? 0;
    add(
      "to_first_image",
      t +
        (cold.tools_list?.at(-1) ?? 0) +
        outline.ms +
        (cold.first_apply?.at(-1) ?? 0) +
        (cold.first_render?.at(-1) ?? 0),
    );
  } finally {
    await s.stop();
  }
}

// the first call as an agent makes it: a model takes longer than 500 ms to write its first call
for (let i = 0; i < 5; i++) {
  const s = await start();
  try {
    await new Promise((r) => setTimeout(r, 500));
    add("first_call_after_500ms", (await s.call("klein_get_outline", D)).ms);
    const page = (await s.call("klein_find_nodes", { ...D, where: { kind: "page" }, limit: 1 })).s.matches[0]
      .id;
    add("first_render_after_500ms", (await s.call("klein_render_image", { ...D, target: page })).ms);
  } finally {
    await s.stop();
  }
}

const warm: Record<string, { ms: ReturnType<typeof stats>; tokens: number }> = {};
const s = await start();
try {
  const outline = (await s.call("klein_get_outline", D)).s;
  const kinds = (k: string) =>
    outline.nodes.filter((n: { kind: string }) => n.kind === k) as { id: string }[];
  const page = kinds("page")[0]?.id as string;
  const frame = kinds("frame")[0]?.id as string;
  const text = (await s.call("klein_find_nodes", { ...D, where: { kind: "text" }, limit: 1 })).s.matches[0]
    .id as string;
  await s.call("klein_render_image", { ...D, target: page });
  const cases: [string, string, (i: number) => Record<string, unknown>][] = [
    ["klein_list_documents", "klein_list_documents", () => ({})],
    ["klein_get_outline", "klein_get_outline", () => D],
    ["klein_get_nodes, 1 id", "klein_get_nodes", () => ({ ...D, ids: [frame] })],
    ["klein_get_nodes, resolved", "klein_get_nodes", () => ({ ...D, ids: [frame], resolved: true })],
    ["klein_find_nodes", "klein_find_nodes", () => ({ ...D, where: { kind: "text" } })],
    ["klein_get_schema, frame", "klein_get_schema", () => ({ kinds: ["frame"] })],
    [
      "klein_apply, one set",
      "klein_apply",
      (i) => ({
        ...D,
        label: "Bench",
        ops: [{ op: "set", id: text, props: { opacity: 0.5 + (i % 2) / 4 } }],
      }),
    ],
    [
      "klein_apply, dry run",
      "klein_apply",
      (i) => ({
        ...D,
        label: "Bench",
        dry_run: true,
        ops: [{ op: "set", id: text, props: { opacity: 0.4 + (i % 2) / 4 } }],
      }),
    ],
    [
      "klein_apply, set and render",
      "klein_apply",
      (i) => ({
        ...D,
        label: "Bench",
        ops: [{ op: "set", id: text, props: { opacity: 0.6 + (i % 2) / 4 } }],
        render: frame,
      }),
    ],
    ["klein_check", "klein_check", () => ({ ...D, target: page })],
    ["klein_render_image, page", "klein_render_image", () => ({ ...D, target: page })],
    ["klein_render_image, frame", "klein_render_image", () => ({ ...D, target: frame })],
    ["klein_get_history", "klein_get_history", () => D],
    ["klein_get_editor_state", "klein_get_editor_state", () => D],
  ];
  for (const [key, tool, args] of cases) {
    const ms: number[] = [];
    let size = 0;
    for (let i = 0; i < 33; i++) {
      const r = await s.call(tool, args(i));
      if (i >= 3) ms.push(r.ms);
      size = Math.max(size, r.tokens);
    }
    warm[key] = { ms: stats(ms), tokens: size };
  }
} finally {
  await s.stop();
}

// the answers an agent re-reads: the benchmark's commonest first schema call, the same call again, the history
const sizes: Record<string, number> = {};
const z = await start();
try {
  const first = { kinds: ["frame", "text"], topic: "ops" };
  sizes.schema_first = (await z.call("klein_get_schema", first)).tokens;
  sizes.schema_again = (await z.call("klein_get_schema", first)).tokens;
  sizes.schema_motion_topic = (await z.call("klein_get_schema", { topic: "motion" })).tokens;
  const text = (await z.call("klein_find_nodes", { ...D, where: { kind: "text" }, limit: 1 })).s.matches[0]
    .id;
  for (let i = 0; i < 50; i++)
    await z.call("klein_apply", {
      ...D,
      label: `Edit ${i}`,
      ops: [{ op: "set", id: text, props: { opacity: 0.5 + (i % 2) / 4 } }],
    });
  sizes.history_default = (await z.call("klein_get_history", D)).tokens;
} finally {
  await z.stop();
}

console.log(
  JSON.stringify({
    cli: process.argv.includes("--src") ? "src" : "dist",
    tools_list_tokens: listTokens,
    cold_ms: Object.fromEntries(
      Object.entries(cold).map(([k, v]) => [k, { ...stats(v), all: v.map(round) }]),
    ),
    warm,
    sizes,
  }),
);
