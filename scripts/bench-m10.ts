// M10 fix 8: how agent calls grow with the document. Builds the eval's board of cards (docs/evaluation/scripts/
// scale.ts.txt, without the daemon and the browser) and times klein_apply and klein_check in-process at each size.
//
//   node scripts/bench-m10.ts [sizes, default 1000,10000,49900] [out.json] [--brand]
//
// --brand gives the document brand rules the cards keep (M16 Task 5), so each apply also runs brand lint.
//
// Run it only on an otherwise idle machine: the numbers go into the plans' Deviations. Targets (M10 plan, Task 9,
// at 10,000 nodes): a one-`set` apply ≤ 100 ms p50 and ≤ 250 ms p95, a 500-op batch ≤ 1 s, klein_check ≤ 2 s.
// M11 Task 1 holds the one-`set` apply to the same at 49,898 nodes (the last size of the default run).
// Agent edit to tab paint needs the editor in a browser: that is docs/evaluation/scripts/scale.ts.txt.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Ctx, callTool, openWorkspace } from "../packages/host/src/index.ts";

const brand = process.argv.includes("--brand");
const [sizeArg, out] = process.argv.slice(2).filter((a) => a !== "--brand");
const sizes = (sizeArg ?? "1000,10000,49900").split(",").map(Number);
const root = realpathSync(mkdtempSync(join(tmpdir(), "klein-bench-")));
const journal = realpathSync(mkdtempSync(join(tmpdir(), "klein-bench-journal-")));
mkdirSync(join(root, ".git"));
const ctx: Ctx = {
  actor: { kind: "agent", id: "bench", name: "bench" },
  roots: [root],
  workspace: openWorkspace({ journalDir: journal }),
};
const doc = "bench.klein";

async function call(name: string, args: Record<string, unknown>) {
  const r = await callTool(ctx, name, args);
  if ("problems" in r) throw new Error(`${name}: ${JSON.stringify(r.problems)}`);
  return r.structured as Record<string, unknown>;
}
async function timed(f: () => Promise<unknown>) {
  const began = performance.now();
  await f();
  return performance.now() - began;
}
const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return Math.round((s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] as number) * 10) / 10;
};
const card = (i: number, board: string) => {
  const x = (i % 100) * 118;
  const y = Math.floor(i / 100) * 70;
  const r = `$c${i}`;
  const solid = (color: string) => [{ kind: "solid", color }];
  return [
    {
      op: "create",
      ref: r,
      kind: "frame",
      name: `Card ${i}`,
      at: { parent: board },
      props: { x, y, w: 110, h: 62, radius: 8, fills: solid("#FFFFFF") },
    },
    {
      op: "create",
      kind: "ellipse",
      at: { parent: r },
      props: { x: 8, y: 8, w: 20, h: 20, fills: solid("#5B7CFF") },
    },
    {
      op: "create",
      kind: "text",
      at: { parent: r },
      props: { x: 34, y: 8, content: `Item ${i}`, size: 12, weight: 600 },
    },
    {
      op: "create",
      kind: "text",
      at: { parent: r },
      props: { x: 8, y: 34, content: "Lorem status", size: 10 },
    },
    {
      op: "create",
      kind: "rect",
      at: { parent: r },
      props: { x: 8, y: 52, w: 94, h: 4, radius: 2, fills: solid("#E0447C") },
    },
  ];
};

const results: Record<string, unknown>[] = [];
try {
  const { page } = (await call("klein_create_document", { doc })) as { page: string };
  if (brand)
    await call("klein_apply", {
      doc,
      label: "Brand rules",
      ops: [
        {
          op: "set",
          id: "doc",
          props: {
            brand: {
              palette: ["#FFFFFF", "#F4F4F6", "#5B7CFF", "#E0447C", "#000000"],
              sizes: [10, 12],
              weights: [400, 600],
              grid: 2,
              contrast: "AA",
            },
          },
        },
      ],
    });
  const made = await call("klein_apply", {
    doc,
    label: "Board",
    ops: [
      {
        op: "create",
        ref: "$b",
        kind: "frame",
        name: "Board",
        at: { parent: page },
        props: { w: 12000, h: 12000, fills: [{ kind: "solid", color: "#F4F4F6" }] },
      },
    ],
  });
  const board = (made.refs as Record<string, string>).$b as string;
  let nodes = 3;
  let cards = 0;
  for (const size of sizes) {
    const batches: number[] = [];
    while (nodes + 5 <= size) {
      const ops: unknown[] = [];
      while (ops.length + 5 <= 500 && nodes + ops.length + 5 <= size) ops.push(...card(cards++, board));
      batches.push(await timed(() => call("klein_apply", { doc, label: "Cards", ops })));
      nodes += ops.length;
    }
    const sets: number[] = [];
    for (let i = 0; i < 20; i++)
      sets.push(
        await timed(() =>
          call("klein_apply", {
            doc,
            label: "Move",
            ops: [{ op: "set", id: board, props: { x: i } }],
          }),
        ),
      );
    const checks: number[] = [];
    for (let i = 0; i < 5; i++) checks.push(await timed(() => call("klein_check", { doc, target: board })));
    const row = {
      nodes,
      batch500_p50: pct(batches.slice(-10), 50),
      set_p50: pct(sets, 50),
      set_p95: pct(sets, 95),
      check_p50: pct(checks, 50),
    };
    results.push(row);
    console.log(JSON.stringify(row));
  }
  if (out) writeFileSync(out, JSON.stringify(results, null, 2));
} finally {
  rmSync(root, { recursive: true, force: true });
  rmSync(journal, { recursive: true, force: true });
}
