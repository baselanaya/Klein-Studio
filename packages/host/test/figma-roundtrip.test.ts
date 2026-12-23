// Klein → Figma's file shape → Klein keeps the structure: the same tree of kinds and names, the same props
// (component ids renamed by place), on each fixture.
import { readFileSync } from "node:fs";
import { childrenOf, type Doc, type Id, serialize } from "@klein/core";
import { fromFigma } from "../src/figma/from-figma.ts";
import type { FigmaFile } from "../src/figma/rest.ts";
import { toFigma } from "../src/figma/to-figma.ts";

const HASH = "a".repeat(64);
const sorted = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(sorted)
    : typeof v === "object" && v !== null
      ? Object.fromEntries(
          Object.entries(v)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, x]) => [k, sorted(x)]),
        )
      : v;

/** Each node as "<place> <kind> <name> <props>", with ids written as the place of the node they name. */
function shape(doc: Doc): string[] {
  const place = new Map<string, string>();
  const rows: [string, Id][] = [];
  const walk = (id: Id, at: string) => {
    for (const [i, n] of childrenOf(doc, id).entries()) {
      place.set(n.id, `${at}/${i}`);
      rows.push([`${at}/${i}`, n.id]);
      walk(n.id, `${at}/${i}`);
    }
  };
  walk(doc.root, "");
  const named = (s: string) =>
    s
      .replace(/"([a-z][a-z0-9_]{0,31})"/g, (m, id) => (place.has(id) ? `"#${place.get(id)}"` : m))
      .replace(
        /o:([a-z0-9_/]+):/g,
        (_, p: string) =>
          `o:${p
            .split("/")
            .map((x) => place.get(x) ?? x)
            .join("|")}:`,
      );
  return rows.map(([at, id]) => {
    const n = doc.nodes.get(id);
    return `${at} ${n?.kind} ${n?.name} ${named(JSON.stringify(sorted(n?.props)))}`;
  });
}

test.each(["landing", "components", "typography", "vectors", "images", "variables"])("%s", (name) => {
  const file = JSON.parse(
    readFileSync(new URL(`../../../fixtures/figma/${name}.json`, import.meta.url), "utf8"),
  ) as FigmaFile;
  const first = fromFigma(file, {
    images: new Map(Object.keys(file.images ?? {}).map((k) => [k, HASH])),
  }).doc;
  const there = toFigma(JSON.parse(serialize(first)));
  const back = fromFigma(there.file, { images: new Map([[HASH, HASH]]) });
  expect(shape(back.doc)).toEqual(shape(first));
  // what is said on the way back is only what Klein's own model says of component sets
  expect(back.warnings.filter((w) => !w.startsWith("component set frames"))).toEqual([]);
});
