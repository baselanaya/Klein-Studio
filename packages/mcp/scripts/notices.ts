// The licences of the npm packages bundled into the published package: the CLI bundle inlines what the workspace
// packages import (ws and fontkit among them), and the editor's bundle inlines what the editor imports. Written to
// dist/THIRD_PARTY_NOTICES.md by `npm run build`, so it ships with dist/.
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
// shortcut: lists every production dependency of these, which may name a package the bundler shook out entirely;
// read the bundler's module graph if an exact list is ever needed
const BUNDLED_FROM = [
  "packages/core",
  "packages/render",
  "packages/host",
  "packages/codegen",
  "packages/tokens",
  "apps/editor",
];

type Pkg = { name: string; version: string; license?: string; dependencies?: Record<string, string> };

/** The folder of package `name` as Node would find it from `from`, or undefined. */
function find(name: string, from: string): string | undefined {
  for (let dir = from; ; dir = dirname(dir)) {
    const at = join(dir, "node_modules", name);
    if (existsSync(join(at, "package.json"))) return realpathSync(at);
    if (dirname(dir) === dir) return;
  }
}

export function notices(): string {
  const seen = new Map<string, { pkg: Pkg; dir: string }>();
  const visit = (deps: Record<string, string> | undefined, from: string) => {
    for (const name of Object.keys(deps ?? {})) {
      if (name.startsWith("@klein/")) continue;
      const dir = find(name, from);
      if (!dir) throw new Error(`${name} is not installed: run npm ci`);
      const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Pkg;
      const id = `${pkg.name}@${pkg.version}`;
      if (seen.has(id)) continue;
      seen.set(id, { pkg, dir });
      visit(pkg.dependencies, dir);
    }
  };
  for (const p of BUNDLED_FROM) {
    const dir = join(repo, p);
    visit((JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Pkg).dependencies, dir);
  }
  const parts = [...seen.values()]
    .sort((a, b) => a.pkg.name.localeCompare(b.pkg.name))
    .map(({ pkg, dir }) => {
      const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)(\.|$)/i.test(f));
      const text = file
        ? readFileSync(join(dir, file), "utf8").trim()
        : `No licence file is in the package. Its licence: ${pkg.license ?? "not stated"}.`;
      return `## ${pkg.name} ${pkg.version}\n\nLicence: ${pkg.license ?? "not stated"}\n\n\`\`\`\n${text}\n\`\`\`\n`;
    });
  return `# Third-party notices\n\nKlein Studio bundles these npm packages, under their own licences.\n\n${parts.join("\n")}`;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  writeFileSync(join(repo, "packages/mcp/dist/THIRD_PARTY_NOTICES.md"), notices());
