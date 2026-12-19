import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { applyResolved, type Id, parse } from "@klein/core";
import { renderDiff, renderStill } from "../src/index.ts";

// Byte for byte, no tolerance: see "Golden stills across platforms" in docs/plans/m1-evaluate-stills.md.
// To accept a deliberate change: UPDATE_GOLDENS=1 npx vitest run packages/host/test/golden.test.ts, then look at
// every PNG that changed before committing it.
const dir = "fixtures/stills";
const still = async (name: string) => {
  const file = `${dir}/${name}.klein`;
  const r = parse(JSON.parse(readFileSync(file, "utf8")));
  if (!r.ok) throw new Error(`${file} does not parse`);
  return (await renderStill(r.doc, "main" as Id, {
    assetsDir: `${file}.assets`,
    format: "png",
  })) as Uint8Array;
};

test.each(["card", "shapes", "gradients", "photo", "type", "blend"])(
  "%s.klein matches its golden still",
  async (name) => {
    const golden = `${dir}/${name}.png`;
    const actual = `${dir}/${name}.actual.png`;
    const png = Buffer.from(await still(name));
    expect(png.equals(Buffer.from(await still(name))), "two renders in a row differ").toBe(true);
    if (process.env.UPDATE_GOLDENS) writeFileSync(golden, png);
    const same = existsSync(golden) && png.equals(readFileSync(golden));
    if (same) rmSync(actual, { force: true });
    else writeFileSync(actual, png); // left beside the golden to look at; CI uploads it
    expect(same, `${golden} differs from this render; compare it with ${actual}`).toBe(true);
  },
);

test("a colour change is one changed box, and the comparison matches its golden", async () => {
  const file = `${dir}/card.klein`;
  const r = parse(JSON.parse(readFileSync(file, "utf8")));
  if (!r.ok) throw new Error(`${file} does not parse`);
  const recoloured = applyResolved(r.doc, [
    { op: "set", id: "pro_cta" as Id, prop: "fills", value: [{ kind: "solid", color: "#C2410C" }] },
  ]);
  const diff = await renderDiff(r.doc, recoloured, "main" as Id, { assetsDir: `${file}.assets` });
  expect(diff.boxes).toHaveLength(1);
  const golden = `${dir}/card.diff.png`;
  const actual = `${dir}/card.diff.actual.png`;
  const png = Buffer.from(diff.png);
  if (process.env.UPDATE_GOLDENS) writeFileSync(golden, png);
  const same = existsSync(golden) && png.equals(readFileSync(golden));
  if (same) rmSync(actual, { force: true });
  else writeFileSync(actual, png);
  expect(same, `${golden} differs from this render; compare it with ${actual}`).toBe(true);
});
