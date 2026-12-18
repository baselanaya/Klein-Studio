// The Klein skills (Agent Skills format): shipped in the package beside dist/ and src/, installed for Claude Code
// by `klein skill install`, and served over MCP by `klein mcp` (server.ts).
import { cpSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const SKILLS_DIR = fileURLToPath(new URL("../skills", import.meta.url));
export const SKILLS = ["klein-design", "klein-motion", "klein-review"] as const;

const same = (from: string, to: string): boolean =>
  readdirSync(from, { withFileTypes: true }).every((e) =>
    e.isDirectory()
      ? same(join(from, e.name), join(to, e.name))
      : existsSync(join(to, e.name)) &&
        readFileSync(join(from, e.name)).equals(readFileSync(join(to, e.name))),
  );

/**
 * Copies each skill into `<dir>/<name>`. A skill already there with other content is refused, and then nothing is
 * written, unless `force`. A file the installed copy has and ours does not is left alone.
 */
export function installSkills(
  dir: string,
  force: boolean,
): { path: string; state: "written" | "unchanged" }[] {
  const plan = SKILLS.map((name) => {
    const path = join(dir, name);
    const there = existsSync(path);
    return { name, path, there, unchanged: there && same(join(SKILLS_DIR, name), path) };
  });
  const differ = plan.filter((p) => p.there && !p.unchanged);
  if (differ.length && !force)
    throw new Error(
      `${differ.map((p) => p.path).join(", ")}: a different skill is already there; --force overwrites it`,
    );
  return plan.map((p) => {
    if (!p.unchanged) cpSync(join(SKILLS_DIR, p.name), p.path, { recursive: true });
    return { path: p.path, state: p.unchanged ? "unchanged" : "written" };
  });
}
