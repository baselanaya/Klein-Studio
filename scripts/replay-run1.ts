// v1-product §13.2: the eval's run 1 landing page rebuilt as an agent session (one transaction per node, each
// after what it sits in and what it refers to), then its replay film exported and timed. The acceptance is < 60 s.
// node scripts/replay-run1.ts [seconds-per-step] [copy the film here]
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Ctx, callTool, createJobs, findEncoder, openWorkspace } from "../packages/host/src/index.ts";

type N = {
  id: string;
  kind: string;
  name: string;
  parent: string | null;
  order: string;
  props: Record<string, unknown>;
};
const sample = JSON.parse(readFileSync("docs/evaluation/samples/run1-landing.klein", "utf8")) as {
  nodes: N[];
};
const root = realpathSync(mkdtempSync(join(tmpdir(), "klein-replay-")));
mkdirSync(join(root, ".git"));
const encoder = findEncoder(process.env, [resolve("target/release/klein-encode")]);
if (!encoder) throw new Error("build klein-encode first: cargo build --release");
const ctx: Ctx = {
  actor: { kind: "agent", id: "run1", name: "Claude" },
  roots: [root],
  workspace: openWorkspace({ journalDir: join(root, ".journal") }),
  video: { jobs: createJobs(), encoder },
};
const doc = "run1.klein";
async function call(name: string, args: Record<string, unknown>) {
  const r = await callTool(ctx, name, args);
  if ("problems" in r) throw new Error(`${name}: ${JSON.stringify(r.problems)}`);
  return r.structured as {
    nodes: { id: string; kind: string }[];
    refs: Record<string, string>;
    job: string;
    state: string;
    frames: number;
    error?: string;
  };
}

const byId = new Map(sample.nodes.map((n) => [n.id, n]));
const refsOf = (v: unknown, out: Set<string>): Set<string> => {
  if (typeof v === "string" && byId.has(v)) out.add(v);
  else if (v && typeof v === "object") for (const x of Object.values(v)) refsOf(x, out);
  return out;
};
const order: N[] = [];
const seen = new Set<string>();
const visit = (n: N) => {
  if (seen.has(n.id)) return;
  seen.add(n.id);
  for (const d of [n.parent, ...refsOf(n.props, new Set())]) if (d && byId.has(d)) visit(byId.get(d) as N);
  order.push(n);
};
for (const n of [...sample.nodes].sort((a, b) => (a.order < b.order ? -1 : 1))) visit(n);

await call("klein_create_document", { doc });
const outline = await call("klein_get_outline", { doc, depth: 1 });
const ids = new Map<string, string>([["doc", outline.nodes[0]?.id as string]]);
const swap = (v: unknown): unknown =>
  typeof v === "string"
    ? (ids.get(v) ?? v)
    : Array.isArray(v)
      ? v.map(swap)
      : v && typeof v === "object"
        ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swap(x)]))
        : v;
const firstPage = outline.nodes.find((n) => n.kind === "page")?.id;
let landing = "";
for (const n of order) {
  if (n.kind === "document") continue;
  if (n.kind === "page" && firstPage && !ids.has(n.id)) {
    ids.set(n.id, firstPage);
    continue;
  }
  const r = await call("klein_apply", {
    doc,
    label: `${n.kind === "variable" ? "Token" : "Add"} ${n.name}`,
    ops: [
      {
        op: "create",
        ref: "$n",
        kind: n.kind,
        name: n.name,
        at: { parent: ids.get(n.parent as string) },
        props: swap(n.props),
      },
    ],
  });
  ids.set(n.id, r.refs.$n as string);
  if (n.name === "Tidewell Landing") landing = r.refs.$n as string;
}
const began = performance.now();
const job = await call("klein_export", {
  doc,
  target: landing,
  format: "replay",
  save_as: "run1.mp4",
  t: Number(process.argv[2] ?? 1),
});
for (;;) {
  const j = await call("klein_job", { id: job.job, wait_seconds: 25 });
  if (j.state !== "running" && j.state !== "queued") {
    console.log(
      `${order.length - 2} transactions, ${j.frames} frames: ${j.state} in ${((performance.now() - began) / 1000).toFixed(1)} s ${j.error ?? ""}`,
    );
    break;
  }
}
if (process.argv[3]) copyFileSync(join(root, "klein-out", "run1.mp4"), process.argv[3]);
rmSync(root, { recursive: true, force: true });
