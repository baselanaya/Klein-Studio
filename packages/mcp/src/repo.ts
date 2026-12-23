import { sep } from "node:path";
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
