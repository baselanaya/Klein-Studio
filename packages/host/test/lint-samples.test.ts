import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Id, parse } from "@klein/core";
import { check } from "../src/index.ts";

test("run 3's launch scene: cards that are never on screen together do not overlap (eval friction 12)", async () => {
  const r = parse(JSON.parse(readFileSync("docs/evaluation/samples/run3-launch.klein", "utf8")));
  if (!r.ok) throw new Error("the sample does not parse");
  const issues = await check(r.doc, "n_uhhp33" as Id, mkdtempSync(join(tmpdir(), "klein-")));
  expect(issues.filter((i) => i.code === "overlap")).toEqual([]);
});
