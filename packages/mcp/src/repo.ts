import { createRequire } from "node:module";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * A path in the Klein repository, when this file runs from it (packages/mcp/src or packages/mcp/dist). Installed
 * from npm, three folders up is the person's own project: a `target/release/klein-encode` a cloned repository
 * carries there must not be run, so there is no such path.
 */
export function inRepo(rel: string, here: string | URL = import.meta.url): string | undefined {
  if (fileURLToPath(here).split(sep).includes("node_modules")) return undefined;
  return fileURLToPath(new URL(`../../../${rel}`, here));
}

/**
 * The klein-encode of `@klein-studio/encode-<platform>-<arch>`, the optional dependency npm installs beside
 * klein-studio when its `os` and `cpu` match this machine; undefined when npm skipped it.
 */
export function encodePackage(
  here: string | URL = import.meta.url,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): string | undefined {
  try {
    const manifest = createRequire(here).resolve(`@klein-studio/encode-${platform}-${arch}/package.json`);
    return join(dirname(manifest), "bin", platform === "win32" ? "klein-encode.exe" : "klein-encode");
  } catch {
    return undefined;
  }
}
