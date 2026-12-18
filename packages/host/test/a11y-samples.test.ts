// M12: the contrast check on the eval's samples, with the real fonts, against the list checked by hand.
import { readFileSync } from "node:fs";
import { lint, parse } from "@klein/core";
import { stillEnv } from "../src/still.ts";

test("on the eval's four samples, exactly the contrast issues checked by hand (docs/evaluation/contrast-m12.md)", async () => {
  const env = await stillEnv("/nonexistent");
  const listed = [
    ...readFileSync("docs/evaluation/contrast-m12.md", "utf8").matchAll(/^\| (run\S+) \| `([^`]+)` /gm),
  ].map((m) => `${m[1]} ${m[2]}`);
  const found: string[] = [];
  for (const f of ["run1-landing", "run2-app", "run3-launch", "run4-system"]) {
    const r = parse(JSON.parse(readFileSync(`docs/evaluation/samples/${f}.klein`, "utf8")));
    if (!r.ok) throw new Error(f);
    for (const page of r.doc.nodes.values())
      if (page.kind === "page")
        for (const i of lint(r.doc, page.id, env)) if (i.code === "contrast") found.push(`${f} ${i.id}`);
  }
  expect(found).toEqual(listed);
  expect(listed).toHaveLength(30);
}, 60_000);
