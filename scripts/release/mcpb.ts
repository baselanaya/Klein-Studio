// The Claude Desktop bundle (.mcpb): klein-studio with its runtime dependencies, a manifest and an icon, packed and
// validated by the official CLI. Never published (docs/release.md says where the owner attaches it).
//   npm run build && node scripts/release/mcpb.ts      prints the bundle's path: target/mcpb/klein-studio-<v>.mcpb
// The GPL encoder is left out: the bundle is MIT. Video export needs klein-encode, which the person points the
// bundle's "Video encoder" setting at (KLEIN_ENCODE); without it the tools say to export in the editor (WebCodecs).
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { TOOLS } from "@klein/host";
import CanvasKitInit from "canvaskit-wasm";

/** The official CLI, pinned: 2.1.2 (2025-12-04), which writes and checks manifest_version 0.3. */
export const MCPB_CLI = "@anthropic-ai/mcpb@2.1.2";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const from = join(repo, "packages/mcp");
const cli = JSON.parse(readFileSync(join(from, "package.json"), "utf8")) as {
  version: string;
  description: string;
  keywords: string[];
  files: string[];
  dependencies: Record<string, string>;
};
const REPO = "https://github.com/baselanaya/Klein-Studio";
const out = join(repo, "target/mcpb");
const dir = join(out, "klein-studio");
const entry = "server/dist/cli.mjs";

const manifest = {
  manifest_version: "0.3",
  name: "klein-studio",
  display_name: "Klein Studio",
  version: cli.version,
  description: cli.description,
  long_description:
    "Klein Studio is a design and motion tool that agents drive. A design is a plain `.klein` file in a folder you choose; Claude reads, changes, lints and renders it through these tools, and you watch the same file live in the browser editor (`klein_open_in_editor`). Everything runs on your computer.\n\nVideo export from Claude needs `klein-encode`, which this bundle does not include (it is GPL). Set **Video encoder** to its path, or export video in the editor, which uses the browser's encoder (WebCodecs).",
  author: { name: "Klein contributors", url: REPO },
  repository: { type: "git", url: `${REPO}.git` },
  homepage: `${REPO}#readme`,
  documentation: `${REPO}/blob/main/docs/mcp.md`,
  support: `${REPO}/issues`,
  icon: "icon.png",
  server: {
    type: "node",
    entry_point: entry,
    mcp_config: {
      command: "node",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: MCPB fills these placeholders, not JavaScript
      args: [`\${__dirname}/${entry}`, "mcp", "--root", "${user_config.workspace}"],
      // biome-ignore lint/suspicious/noTemplateCurlyInString: as above
      env: { KLEIN_ENCODE: "${user_config.klein_encode}" },
    },
  },
  // the first sentence of each tool's description; the full text comes from tools/list
  tools: Object.entries(TOOLS).map(([name, t]) => ({
    name,
    description: t.description.split(/(?<=\.)\s/)[0] ?? t.title,
  })),
  tools_generated: false,
  prompts_generated: false,
  keywords: cli.keywords,
  license: "MIT",
  compatibility: { platforms: ["darwin", "win32", "linux"], runtimes: { node: ">=22.18" } },
  user_config: {
    workspace: {
      type: "directory",
      title: "Design folder",
      description:
        "The folder of .klein files Klein Studio may read and write. It touches nothing outside it.",
      required: true,
    },
    klein_encode: {
      type: "file",
      title: "Video encoder (optional)",
      description:
        "The klein-encode program, for video export from Claude. Leave empty to export video in the editor instead.",
      required: false,
      default: "",
    },
  },
};

/** `name` and what it needs at run time, copied from the workspace's node_modules into `to`. */
function copyDeps(names: string[], to: string, seen = new Set<string>()) {
  for (const name of names) {
    if (seen.has(name)) continue;
    seen.add(name);
    const src = join(repo, "node_modules", name);
    if (!existsSync(join(src, "package.json"))) throw new Error(`${name} is not installed: run npm ci`);
    cpSync(src, join(to, name), { recursive: true, dereference: true });
    const deps = (JSON.parse(readFileSync(join(src, "package.json"), "utf8")).dependencies ?? {}) as Record<
      string,
      string
    >;
    // a dependency nested in the package's own node_modules came with it
    copyDeps(
      Object.keys(deps).filter((d) => !existsSync(join(src, "node_modules", d))),
      to,
      seen,
    );
  }
}

/** The editor's favicon (Klein blue, a white card) at 512 px. */
async function icon(): Promise<Uint8Array> {
  // CommonJS: the default export is the module, whose `default` is the init function (as in host/src/still.ts)
  const ck = await CanvasKitInit.default();
  const surface = ck.MakeSurface(512, 512);
  if (!surface) throw new Error("CanvasKit made no surface");
  const paint = new ck.Paint();
  paint.setAntiAlias(true);
  const s = 512 / 16; // the favicon's viewBox is 16 by 16
  paint.setColor(ck.parseColorString("#002FA7"));
  surface.getCanvas().drawRRect(ck.RRectXY(ck.XYWHRect(0, 0, 16 * s, 16 * s), 3 * s, 3 * s), paint);
  paint.setColor(ck.WHITE);
  surface.getCanvas().drawRRect(ck.RRectXY(ck.XYWHRect(5.5 * s, 4 * s, 5 * s, 8 * s), s, s), paint);
  const png = surface.makeImageSnapshot().encodeToBytes();
  if (!png) throw new Error("CanvasKit encoded no PNG");
  return png;
}

/** Every file under `d`, relative to it. */
const files = (d: string, rel = ""): string[] =>
  readdirSync(join(d, rel)).flatMap((f) =>
    statSync(join(d, rel, f)).isDirectory() ? files(d, join(rel, f)) : [join(rel, f)],
  );

for (const f of ["dist/cli.mjs", "editor/index.html"])
  if (!existsSync(join(from, f))) throw new Error(`packages/mcp/${f} is missing: run npm run build first`);
rmSync(out, { recursive: true, force: true });
mkdirSync(join(dir, "server/node_modules"), { recursive: true });
for (const f of [...cli.files, "README.md", "LICENSE"])
  cpSync(join(from, f), join(dir, "server", f), { recursive: true });
writeFileSync(
  join(dir, "server/package.json"),
  `${JSON.stringify({ name: "klein-studio", version: cli.version, type: "module", license: "MIT", dependencies: cli.dependencies }, null, 2)}\n`,
);
copyDeps(Object.keys(cli.dependencies), join(dir, "server/node_modules"));
writeFileSync(join(dir, "icon.png"), await icon());
writeFileSync(join(dir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
const gpl = files(dir).filter((f) => /klein-encode|encode-(linux|darwin|win32)/.test(f));
if (gpl.length) throw new Error(`the bundle must not carry the GPL encoder: ${gpl.join(", ")}`);

// in an empty folder, so npx resolves the CLI from the registry and not from this workspace
const tmp = mkdtempSync(join(tmpdir(), "klein-mcpb-"));
const bundle = join(out, `klein-studio-${cli.version}.mcpb`);
const mcpb = (...args: string[]) =>
  execFileSync("npx", ["--yes", MCPB_CLI, ...args], {
    cwd: tmp,
    stdio: ["ignore", "inherit", "inherit"],
    shell: process.platform === "win32",
  });
try {
  mcpb("validate", join(dir, "manifest.json"));
  mcpb("pack", dir, bundle);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
console.log(bundle);
