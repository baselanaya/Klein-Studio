import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { inRepo } from "../src/repo.ts";

test("a repository path exists from the sources and the built bundle, never from an installed package", () => {
  const from = (file: string) => pathToFileURL(resolve(file));
  const target = resolve("/work/klein/target/release/klein-encode");
  expect(inRepo("target/release/klein-encode", from("/work/klein/packages/mcp/src/cli.ts"))).toBe(target);
  expect(inRepo("target/release/klein-encode", from("/work/klein/packages/mcp/dist/cli.mjs"))).toBe(target);
  // installed: three folders up from dist/ is the person's project, and a binary there is not Klein's to run
  expect(
    inRepo("target/release/klein-encode", from("/work/app/node_modules/klein-studio/dist/cli.mjs")),
  ).toBeUndefined();
});
