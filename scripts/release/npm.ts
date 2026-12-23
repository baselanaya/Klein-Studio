// The npm packages, staged in target/npm/<package>/ and packed there as tarballs; never published (docs/release.md).
//   node scripts/release/npm.ts klein-studio   after `npm run build`
//   node scripts/release/npm.ts core           builds packages/core to JavaScript with its types
//   node scripts/release/npm.ts encode         after scripts/release/build-encode.sh, for this machine's platform
// Each prints the tarball's path. A staged copy, not the workspace folder, is packed: the published manifests
// name packages the workspace cannot install (the encoder packages are not on npm until they are published, and
// `npm ci` refuses a lock that lacks them), and @klein/core is published as @klein-studio/core.
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const out = join(repo, "target/npm");
const read = (rel: string) => JSON.parse(readFileSync(join(repo, rel), "utf8")) as Record<string, unknown>;
const cli = read("packages/mcp/package.json");
const version = cli.version as string;
const REPO_URL = "git+https://github.com/baselanaya/Klein-Studio.git";
const common = {
  version,
  homepage: cli.homepage,
  bugs: cli.bugs,
  publishConfig: cli.publishConfig,
};
/** The platforms an encoder package is built for: `${process.platform}-${process.arch}`. */
// shortcut: no win32-x64 yet, its build does not compile (release.yml, the encode job); Windows uses WebCodecs
export const PLATFORMS = ["linux-x64", "darwin-arm64", "darwin-x64"] as const;

/** A fresh staging folder for `name`, with the manifest written. */
function stage(name: string, manifest: Record<string, unknown>): string {
  const dir = join(out, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return dir;
}

/** `npm pack` in `dir`; the tarball's path. */
function pack(dir: string): string {
  // shell on Windows: npm is npm.cmd there, which Node runs only through a shell
  const name = execFileSync("npm", ["pack", "--pack-destination", out], {
    cwd: dir,
    encoding: "utf8",
    shell: process.platform === "win32",
    stdio: ["ignore", "pipe", "inherit"],
  })
    .trim()
    .split("\n")
    .at(-1);
  if (!name) throw new Error(`npm pack printed no file name in ${dir}`);
  return join(out, name);
}

function kleinStudio(): string {
  const from = join(repo, "packages/mcp");
  for (const f of ["dist/cli.mjs", "dist/THIRD_PARTY_NOTICES.md", "editor/index.html", "LICENSE"])
    if (!existsSync(join(from, f))) throw new Error(`packages/mcp/${f} is missing: run npm run build first`);
  const { scripts: _scripts, devDependencies: _dev, ...manifest } = cli;
  const dir = stage("klein-studio", {
    ...manifest,
    optionalDependencies: Object.fromEntries(PLATFORMS.map((p) => [`@klein-studio/encode-${p}`, version])),
  });
  for (const f of [...(cli.files as string[]), "README.md", "LICENSE"])
    cpSync(join(from, f), join(dir, f), { recursive: true });
  return pack(dir);
}

async function core(): Promise<string> {
  const src = read("packages/core/package.json");
  const dir = stage("core", {
    name: "@klein-studio/core",
    description:
      "Klein Studio's document model: parse, validate, edit and lay out .klein files in Node or the browser, with types.",
    keywords: ["klein-studio", "design", "document-model", "layout", "motion"],
    ...common,
    license: "MIT",
    repository: { type: "git", url: REPO_URL, directory: "packages/core" },
    type: "module",
    exports: { ".": { types: "./dist/index.d.ts", default: "./dist/index.js" } },
    types: "./dist/index.d.ts",
    files: ["dist"],
    sideEffects: false,
    dependencies: src.dependencies,
  });
  const { build } = await import("tsdown");
  await build({
    config: false,
    cwd: join(repo, "packages/core"),
    entry: ["src/index.ts"],
    format: "esm",
    platform: "neutral",
    dts: true,
    outDir: join(dir, "dist"),
    logLevel: "warn",
  });
  cpSync(join(repo, "packages/core/README.md"), join(dir, "README.md"));
  cpSync(join(repo, "LICENSE"), join(dir, "LICENSE"));
  return pack(dir);
}

function encode(): string {
  const platform = `${process.platform}-${process.arch}`;
  if (!(PLATFORMS as readonly string[]).includes(platform))
    throw new Error(`no encoder package for ${platform}`);
  const built = join(process.env.CARGO_TARGET_DIR ?? join(repo, "target"), "release");
  const exe = process.platform === "win32" ? "klein-encode.exe" : "klein-encode";
  for (const f of [exe, "klein-encode.sources", "COPYING.LGPLv2.1"])
    if (!existsSync(join(built, f)))
      throw new Error(`${join(built, f)} is missing: run scripts/release/build-encode.sh`);
  const name = `encode-${platform}`;
  const encoders =
    process.platform === "darwin"
      ? "VideoToolbox"
      : process.platform === "win32"
        ? "NVENC and Media Foundation"
        : "NVENC";
  const dir = stage(name, {
    name: `@klein-studio/${name}`,
    description: `klein-encode, Klein Studio's video encoder, for ${platform}: FFmpeg (LGPL) linked in, encoding H.264 and HEVC with ${encoders}. Installed by klein-studio.`,
    ...common,
    license: "LGPL-2.1-or-later",
    repository: { type: "git", url: REPO_URL, directory: "crates/klein-encode" },
    os: [process.platform],
    cpu: [process.arch],
    ...(process.platform === "linux" ? { libc: ["glibc"] } : {}),
    files: ["bin", "SOURCES.md", "LICENSE", "COPYING.LGPLv2.1"],
    preferUnplugged: true,
  });
  mkdirSync(join(dir, "bin"));
  cpSync(join(built, exe), join(dir, "bin", exe));
  chmodSync(join(dir, "bin", exe), 0o755);
  cpSync(join(built, "COPYING.LGPLv2.1"), join(dir, "COPYING.LGPLv2.1"));
  cpSync(join(repo, "LICENSE"), join(dir, "LICENSE"));
  const sources = readFileSync(join(built, "klein-encode.sources"), "utf8");
  writeFileSync(
    join(dir, "SOURCES.md"),
    `# Sources\n\nbin/${exe} is klein-encode (MIT, LICENSE) statically linked with FFmpeg, which is under the GNU\nLGPL version 2.1 or later (COPYING.LGPLv2.1). FFmpeg is built with no GPL or nonfree part and no x264. The\ncomplete source of both is the following, each at the commit given, with FFmpeg's configure line:\n\n\`\`\`\n${sources.trim()}\n\`\`\`\n\nscripts/release/build-encode.sh in the Klein Studio repository builds it from those. To link klein-encode with a\nchanged FFmpeg, as the LGPL allows, install that FFmpeg's static libraries into a prefix and run\n\`PKG_CONFIG_PATH=<prefix>/lib/pkgconfig cargo build --release -p klein-encode --features static\`.\n`,
  );
  writeFileSync(
    join(dir, "README.md"),
    `# @klein-studio/${name}\n\nThe video encoder sidecar of [Klein Studio](https://github.com/baselanaya/Klein-Studio) for ${platform}.\nYou do not install it yourself: \`klein-studio\` lists it as an optional dependency, and npm installs the one\nfor your machine. Licence: LGPL-2.1-or-later (FFmpeg), see SOURCES.md.\n`,
  );
  return pack(dir);
}

const what = process.argv[2];
const made =
  what === "klein-studio"
    ? kleinStudio()
    : what === "core"
      ? await core()
      : what === "encode"
        ? encode()
        : undefined;
if (!made) {
  console.error("usage: node scripts/release/npm.ts klein-studio|core|encode");
  process.exit(2);
}
console.log(made);
