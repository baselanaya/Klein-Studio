// The six Figma fixtures (scripts/make-figma-fixtures.ts) as Klein documents: each passes lint, renders, and lays
// out as Figma's own boxes say. The visual check is the layout boxes: no Figma runs here, and the fixtures' boxes
// come from their generator's own auto layout, not from Klein's, so the comparison is between two layouts.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { childrenOf, type Doc, evaluate, type Id } from "@klein/core";
import { fromFigma } from "../src/figma/from-figma.ts";
import { importFromJson } from "../src/figma/import.ts";
import type { FigmaFile, FigmaNode } from "../src/figma/rest.ts";
import { check, renderStill, stillEnv } from "../src/still.ts";

const FIXTURES = new URL("../../../fixtures/figma/", import.meta.url);
const read = (name: string) =>
  JSON.parse(readFileSync(new URL(`${name}.json`, FIXTURES), "utf8")) as FigmaFile;
const NAMES = ["landing", "components", "typography", "vectors", "images", "variables"] as const;

/** What each fixture cannot bring over, as the import says it. */
const WARNINGS: Record<(typeof NAMES)[number], string[]> = {
  landing: ['font "Inter" is not bundled: Hanken Grotesk is drawn instead (16)'],
  components: [
    'font "Inter" is not bundled: Hanken Grotesk is drawn instead (13)',
    "component set frames: their variants become one component's variants, drawn as the default",
  ],
  typography: [
    'font "Inter" is not bundled: Hanken Grotesk is drawn instead (3)',
    "text case: written into the characters",
    'font "Roboto Mono" is not bundled: Hanken Grotesk is drawn instead',
  ],
  vectors: ["boolean operations: flattened into paths (2)"],
  images: ["tiled image fills: drawn to cover"],
  variables: [
    "boolean variables (Klein's variables hold colours, numbers and strings)",
    'font "Inter" is not bundled: Hanken Grotesk is drawn instead (4)',
  ],
};

/** Where renders go when KLEIN_FIGMA_RENDERS names a folder, for a person to look at. */
const RENDERS = process.env.KLEIN_FIGMA_RENDERS;

function* nodes(n: FigmaNode): Generator<FigmaNode> {
  yield n;
  for (const c of n.children ?? []) yield* nodes(c);
}

describe.each(NAMES)("fixture %s", (name) => {
  const file = read(name);
  const dir = mkdtempSync(join(tmpdir(), `klein-figma-${name}-`));
  const assetsDir = join(dir, `${name}.klein.assets`);
  const { doc, warnings } = importFromJson(file, { assetsDir });

  test("imports with exactly the warnings it should", () => {
    expect(warnings).toEqual(WARNINGS[name]);
  });

  test("klein_check finds nothing on any page", async () => {
    for (const page of [...doc.nodes.values()].filter((n) => n.kind === "page"))
      expect(await check(doc, page.id, assetsDir)).toEqual([]);
  });

  test("each top-level layer renders", async () => {
    for (const page of [...doc.nodes.values()].filter((n) => n.kind === "page"))
      for (const top of childrenOf(doc, page.id)) {
        const png = await renderStill(doc, top.id, { assetsDir, format: "png", scale: 1 });
        expect(png.length).toBeGreaterThan(200);
        if (RENDERS) {
          mkdirSync(RENDERS, { recursive: true });
          writeFileSync(join(RENDERS, `${name}-${top.name.replace(/\W+/g, "_")}.png`), png);
        }
      }
  });

  test("every layer is where Figma's boxes put it, within 1 px", async () => {
    const { ids } = fromFigma(file, {
      images: new Map(Object.keys(file.images ?? {}).map((k) => [k, "0".repeat(64)])),
    });
    const env = await stillEnv(assetsDir, doc as Doc);
    let compared = 0;
    for (const page of file.document?.children ?? [])
      for (const top of page.children ?? []) {
        // a component set is not drawn: its default variant is, where it sits inside the set
        const tops = top.type === "COMPONENT_SET" ? (top.children ?? []).slice(0, 1) : [top];
        for (const t of tops) {
          const kid = ids.get(t.id) as Id | undefined;
          if (!kid) continue;
          const at = t.absoluteBoundingBox as NonNullable<FigmaNode["absoluteBoundingBox"]>;
          const layers = new Map(evaluate(doc, kid, 0, env).layers.map((l) => [l.addr, l.rect]));
          for (const n of nodes(t)) {
            if (n.id.startsWith("I") || n.isMask || n.type === "GROUP") continue; // instance copies, masks, groups draw nothing of their own
            const rect = layers.get(ids.get(n.id) ?? "");
            const bb = n.absoluteBoundingBox;
            if (!rect || !bb) continue;
            for (const [k, want] of [
              ["x", bb.x - at.x],
              ["y", bb.y - at.y],
              ["w", bb.width],
              ["h", bb.height],
            ] as const)
              expect(Math.abs(rect[k] - want), `${n.name}.${k}`).toBeLessThanOrEqual(1);
            compared++;
          }
        }
      }
    expect(compared).toBeGreaterThanOrEqual(4);
  });
});
