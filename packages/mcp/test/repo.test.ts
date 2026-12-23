import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { encodePackage, inRepo } from "../src/repo.ts";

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

test("the encoder package for this platform is found from the installed CLI, and only that platform's", () => {
  const app = mkdtempSync(join(tmpdir(), "klein-encode-pkg-"));
  try {
    const pkg = join(app, "node_modules/@klein-studio/encode-linux-x64");
    mkdirSync(pkg, { recursive: true });
    writeFileSync(join(pkg, "package.json"), '{"name":"@klein-studio/encode-linux-x64","version":"1.0.0"}');
    const cli = pathToFileURL(join(app, "node_modules/klein-studio/dist/cli.mjs"));
    expect(encodePackage(cli, "linux", "x64")).toBe(join(realpathSync(pkg), "bin/klein-encode"));
    expect(encodePackage(cli, "darwin", "arm64")).toBeUndefined();
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
});
