// Markup import inverts codegen: a screen exported to React (instances drawn as their layers) and imported back
// with the markup op lays out where it was. Boxes, matched by layer, within 1 px.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { generate } from "@klein/codegen";
import { type Doc, type Env, evaluate, type Id, openSession, parse } from "@klein/core";
import "../src/lower-markup.ts";
import { lowerFor } from "../src/lower.ts";
import { stillEnv } from "../src/still.ts";

const load = (file: string): Doc => {
  const r = parse(JSON.parse(readFileSync(file, "utf8")));
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  return r.doc;
};

/** The share of the screen's layers whose imported box is within 1 px of the original, and the worst ones. */
async function roundTrip(file: string, target: Id) {
  const doc = load(file);
  const env: Env = await stillEnv(resolve("fixtures"));
  const files = generate(doc, target, env, { expand: true, trace: true });
  const screen = files.find((f) => f.path.endsWith(".tsx") && !f.path.includes("/"))?.text as string;
  // each element names its layer, so the imported layers can be matched with the original ones
  const jsx = screen.replaceAll("data-klein=", "data-name=");
  let page = doc.nodes.get(target)?.parent as Id;
  while (doc.nodes.get(page)?.kind !== "page") page = doc.nodes.get(page)?.parent as Id;
  const { lower, warnings } = await lowerFor(resolve("fixtures"));
  const session = openSession(doc);
  const r = session.apply(
    {
      actor: { kind: "agent", id: "t", name: "t" },
      label: "import",
      ops: [{ op: "markup", ref: "$r", at: { parent: page }, jsx } as never],
    },
    { lower },
  );
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  const root = r.refs.$r as Id;
  const before = evaluate(doc, target, 0, env).layers;
  const after = new Map(
    evaluate(session.doc, root, 0, env).layers.map((l) => [
      session.doc.nodes.get(l.addr as Id)?.name,
      l.rect,
    ]),
  );
  const off = before
    .map((l) => {
      const b = after.get(l.addr);
      const d = b
        ? Math.max(
            Math.abs(b.x - l.rect.x),
            Math.abs(b.y - l.rect.y),
            Math.abs(b.w - l.rect.w),
            Math.abs(b.h - l.rect.h),
          )
        : Number.POSITIVE_INFINITY;
      return { addr: l.addr, d, before: l.rect, after: b };
    })
    .filter((x) => x.d > 1);
  return { share: 1 - off.length / before.length, total: before.length, off, warnings };
}

for (const [file, target] of [
  ["docs/evaluation/samples/run2-app.klein", "n_eogfmi"], // brief 2's home screen
  ["fixtures/settings.klein", "n_6lxnp4"], // M9's fixture
  ["fixtures/settings-system.klein", "n_6lxnp4"],
] as const)
  test(`${file}: exported to React and imported back, ≥ 95 % of boxes within 1 px`, async () => {
    const r = await roundTrip(file, target as Id);
    console.log(
      `round trip ${file}: ${r.total - r.off.length} of ${r.total} within 1 px`,
      r.off.slice(0, 8),
      r.warnings,
    );
    expect(r.share).toBeGreaterThanOrEqual(0.95);
  }, 60_000);
