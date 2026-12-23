import { type Actor, emptyDoc, type Id, type Op, openSession, serialize } from "@klein/core";

const actor: Actor = { kind: "agent", id: "board", name: "board" };

/**
 * A .klein file of `n` labels under 12 px (each one advisory `small-text`, at `size(k)` px) in a frame "Board",
 * and 3 labels named "Odd 0" to "Odd 2" in a font that is not bundled (3 `missing-font` errors).
 */
export function smallTextBoard(n: number, size: (k: number) => number = () => 10): string {
  const s = openSession(emptyDoc("Board"));
  const page = [...s.doc.nodes.values()].find((x) => x.kind === "page")?.id as Id;
  const b = s.apply({
    actor,
    label: "Board",
    ops: [
      { op: "create", kind: "frame", name: "Board", at: { parent: page }, props: { w: 12_000, h: 2_100 } },
    ],
  });
  if (!b.ok) throw new Error(JSON.stringify(b.problems));
  const parent = [...s.doc.nodes.values()].find((x) => x.name === "Board" && x.kind === "frame")?.id as Id;
  const ops: Op[] = [];
  for (let k = 0; k < n; k++)
    ops.push({
      op: "create",
      kind: "text",
      at: { parent },
      props: { x: (k % 100) * 120, y: Math.floor(k / 100) * 20, content: `Item ${k}`, size: size(k) },
    });
  for (let k = 0; k < 3; k++)
    ops.push({
      op: "create",
      kind: "text",
      name: `Odd ${k}`,
      at: { parent },
      props: { x: k * 200, y: 2_040, content: "Odd", font: "Nope" },
    });
  for (let i = 0; i < ops.length; i += 500) {
    const r = s.apply({ actor, label: "Labels", ops: ops.slice(i, i + 500) });
    if (!r.ok) throw new Error(JSON.stringify(r.problems));
  }
  return serialize(s.doc);
}
