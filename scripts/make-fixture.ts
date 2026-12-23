// Writes fixtures/grid-5000.klein: 50 frames of 100 layers each, the document the editor's pan and zoom
// are measured on (roadmap M3). With a count of frames and a path it writes a larger grid (M17 Task 7: 100 frames
// for the 10,000-node budget).
//
//   node scripts/make-fixture.ts [frames out.klein]
import { writeFileSync } from "node:fs";
import { emptyDoc, type Id, type Op, openSession, serialize, type TempRef } from "@klein/core";

const session = openSession(emptyDoc("Grid 5000"));
const actor = { kind: "user" as const, id: "user:make-fixture", name: "make-fixture" };
const solid = (color: string) => [{ kind: "solid", color }];
const INK = ["#14161AFF", "#002FA7FF", "#E0447CFF", "#6B7280FF", "#0F766EFF"];
const W = 640;
const H = 480;

const frames = Number(process.argv[2] ?? 50);
const out = process.argv[3] ?? "fixtures/grid-5000.klein";

for (let f = 0; f < frames; f++) {
  const frame = "$frame" as TempRef;
  const ops: Op[] = [
    {
      op: "create",
      ref: frame,
      kind: "frame",
      name: `Frame ${f + 1}`,
      at: { parent: "p1" as Id },
      props: {
        x: (f % 10) * (W + 80),
        y: Math.floor(f / 10) * (H + 96),
        w: W,
        h: H,
        fills: solid("#FFFFFFFF"),
        clip: true,
      },
    },
  ];
  // 100 layers: a 10 x 10 grid cycling through the kinds a real screen is made of
  for (let i = 0; i < 100; i++) {
    const x = 16 + (i % 10) * 61;
    const y = 16 + Math.floor(i / 10) * 45;
    const color = INK[(f + i) % INK.length] as string;
    const at = { parent: frame };
    if (i % 4 === 0)
      ops.push({
        op: "create",
        kind: "text",
        name: `Label ${i + 1}`,
        at,
        props: { x, y, content: `Item ${i + 1}`, size: 12, fills: solid(color) },
      });
    else if (i % 4 === 1)
      ops.push({
        op: "create",
        kind: "rect",
        name: `Card ${i + 1}`,
        at,
        props: { x, y, w: 52, h: 36, radius: 6, fills: solid(color) },
      });
    else if (i % 4 === 2)
      ops.push({
        op: "create",
        kind: "ellipse",
        name: `Dot ${i + 1}`,
        at,
        props: { x, y, w: 36, h: 36, fills: solid(color) },
      });
    else
      ops.push({
        op: "create",
        kind: "rect",
        name: `Outline ${i + 1}`,
        at,
        props: { x, y, w: 52, h: 36, radius: 4, fills: [], strokes: solid(color), strokeWidth: 1.5 },
      });
  }
  const result = session.apply({ actor, label: `Frame ${f + 1}`, ops });
  if (!result.ok) throw new Error(JSON.stringify(result.problems));
}
writeFileSync(out, serialize(session.doc));
console.log(`${out}: ${session.doc.nodes.size} nodes`);
