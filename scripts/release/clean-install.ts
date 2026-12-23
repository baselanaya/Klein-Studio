// The packages as a stranger gets them: packs klein-studio and @klein-studio/core (scripts/release/npm.ts),
// installs each into an empty folder and runs them there. Needs `npm run build` first, and the npm registry for
// the packages' own dependencies. Any tarball given as an argument (an encoder package) is installed too, and
// doctor must then find its klein-encode.
//   node scripts/release/clean-install.ts [encoder.tgz]
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const windows = process.platform === "win32";
const version = (
  JSON.parse(readFileSync(join(repo, "packages/mcp/package.json"), "utf8")) as { version: string }
).version;
const encoders = process.argv.slice(2).map((t) => resolve(t));

const packed = (what: string) =>
  execFileSync(process.execPath, [join(repo, "scripts/release/npm.ts"), what], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();

function check(ok: unknown, what: string): void {
  if (!ok) throw new Error(`clean install: ${what}`);
  console.log(`ok  ${what}`);
}

const base = realpathSync(mkdtempSync(join(tmpdir(), "klein-clean-")));
const app = join(base, "app");
const run = join(base, "run");
mkdirSync(app);
mkdirSync(run);
// the person's own Klein state is never touched, and no KLEIN_ENCODE stands in for the package's
const { KLEIN_ENCODE: _ignored, ...inherited } = process.env;
const env: NodeJS.ProcessEnv = {
  ...inherited,
  KLEIN_RUNTIME_DIR: join(run, "runtime"),
  KLEIN_STATE_DIR: join(run, "state"),
  KLEIN_CONFIG_DIR: join(run, "config"),
  KLEIN_IDLE_MS: "60000",
};

/** A command in `cwd`, through npx as a person would type it; its exit code and output. */
function sh(cwd: string, command: string, args: string[], shell = windows) {
  // shell on Windows: npx is npx.cmd there, which Node runs only through a shell
  const r = spawnSync(command, args, { cwd, env, encoding: "utf8", shell, timeout: 180_000 });
  if (r.error) throw r.error;
  return { code: r.status, out: r.stdout, err: r.stderr };
}
const klein = (...args: string[]) => sh(app, "npx", ["--no-install", "klein", ...args]);

try {
  const tarballs = [packed("klein-studio"), packed("core")];
  console.log(`packed ${tarballs.join(", ")}`);
  writeFileSync(
    join(app, "package.json"),
    '{ "name": "clean-install", "private": true, "type": "module" }\n',
  );
  const installed = sh(app, "npm", [
    "install",
    "--no-audit",
    "--no-fund",
    tarballs[0] as string,
    ...encoders,
  ]);
  check(
    installed.code === 0,
    `npm install klein-studio-${version}.tgz${installed.code ? `\n${installed.out}${installed.err}` : ""}`,
  );

  const v = klein("--version");
  check(
    v.code === 0 && v.out.trim() === version,
    `npx klein --version prints ${version} (got ${v.out.trim()})`,
  );

  const d = klein("doctor");
  console.log(d.out.trimEnd());
  // a machine with no Chrome fails doctor (exit 1); a crash would be another code or a stack trace
  check((d.code === 0 || d.code === 1) && !/\n\s+at /.test(d.err), "klein doctor runs to the end");
  const sidecar = d.out.split("\n").find((l) => /^\S+\s+klein-encode\s/.test(l)) ?? "";
  if (encoders.length)
    check(
      /^ok/.test(sidecar) && sidecar.includes("encode-"),
      "klein doctor finds the encoder package's klein-encode",
    );
  else
    check(
      /^warn/.test(sidecar) && sidecar.includes("WebCodecs"),
      "klein doctor says video falls back to WebCodecs",
    );

  check(
    klein("new", "blank.klein").code === 0 && existsSync(join(app, "blank.klein")),
    "klein new blank.klein",
  );
  check(klein("check", "blank.klein").code === 0, "klein check blank.klein");
  cpSync(join(app, "node_modules/klein-studio/templates/social-square.klein"), join(app, "card.klein"));
  const c = klein("check", "card.klein");
  check(
    c.code === 0,
    `klein check card.klein (the social-square template)${c.code ? `\n${c.out}${c.err}` : ""}`,
  );
  const nodes = (
    JSON.parse(readFileSync(join(app, "card.klein"), "utf8")) as {
      nodes: { id: string; kind: string; parent: string | null }[];
    }
  ).nodes;
  const pages = new Set(nodes.filter((n) => n.kind === "page").map((n) => n.id));
  const frame = nodes.find((n) => n.kind === "frame" && n.parent !== null && pages.has(n.parent));
  check(frame, "the template has a frame on a page");
  const r = klein("render", "card.klein", "--node", frame?.id ?? "", "-o", "card.png");
  const png = existsSync(join(app, "card.png")) ? readFileSync(join(app, "card.png")) : Buffer.alloc(0);
  check(
    r.code === 0 && png.subarray(1, 4).toString() === "PNG",
    `klein render card.klein --node ${frame?.id} -o card.png`,
  );

  // klein open: the daemon starts and serves the editor bundle. A script stands in for the browser and records
  // the one-time URL, which this test then follows as the browser would.
  const opened = join(run, "opened-url");
  if (windows) {
    // shortcut: Node will not spawn a .cmd stand-in, so on Windows the "browser" is node itself, which records
    // nothing; this checks the daemon starts and says it opened a browser. Follow the URL here too once a
    // stand-in exists that Windows can spawn (a small .exe)
    env.KLEIN_BROWSER = process.execPath;
  } else {
    writeFileSync(join(run, "browser.sh"), `#!/bin/sh\nprintf %s "$1" > "${opened}"\n`, { mode: 0o700 });
    env.KLEIN_BROWSER = join(run, "browser.sh");
  }
  try {
    const o = klein("open", "card.klein");
    check(
      o.code === 0 && /Opened card\.klein/.test(o.out),
      `klein open card.klein${o.code ? `\n${o.out}${o.err}` : ""}`,
    );
    if (!windows) {
      for (let i = 0; i < 100 && !existsSync(opened); i++) await new Promise((r) => setTimeout(r, 50));
      const url = new URL(readFileSync(opened, "utf8"));
      const signIn = await fetch(url, { redirect: "manual" });
      const cookie = signIn.headers.get("set-cookie")?.split(";")[0] ?? "";
      const location = signIn.headers.get("location") ?? "";
      check(signIn.status === 303 && cookie, "the editor's one-time URL signs the browser in");
      const page = await fetch(new URL(location, url), { headers: { cookie } });
      const html = await page.text();
      const script = html.match(/<script type="module"[^>]*src="([^"]+)"/)?.[1] ?? "";
      const js = await fetch(new URL(script, url), { headers: { cookie } });
      check(
        page.status === 200 && html.includes("<title>Klein</title>") && js.ok,
        "the daemon serves the editor bundle",
      );
    }
  } finally {
    const daemon = join(env.KLEIN_RUNTIME_DIR as string, "daemon.json");
    if (existsSync(daemon)) process.kill((JSON.parse(readFileSync(daemon, "utf8")) as { pid: number }).pid);
  }

  // @klein-studio/core as a library: the README's example, compiled with TypeScript in a fresh project and run
  const lib = join(base, "lib");
  mkdirSync(lib);
  const ts = (
    JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) as {
      devDependencies: Record<string, string>;
    }
  ).devDependencies.typescript as string;
  writeFileSync(join(lib, "package.json"), '{ "name": "core-example", "private": true, "type": "module" }\n');
  const example = readFileSync(join(repo, "packages/core/README.md"), "utf8").match(
    /```ts\n([\s\S]*?)```/,
  )?.[1];
  check(example, "packages/core/README.md has a TypeScript example");
  writeFileSync(join(lib, "example.ts"), example ?? "");
  writeFileSync(
    join(lib, "tsconfig.json"),
    `${JSON.stringify({ compilerOptions: { target: "ES2023", module: "NodeNext", strict: true, outDir: "out" }, files: ["example.ts"] })}\n`,
  );
  const li = sh(lib, "npm", [
    "install",
    "--no-audit",
    "--no-fund",
    tarballs[1] as string,
    `typescript@${ts}`,
  ]);
  check(
    li.code === 0,
    `npm install klein-studio-core-${version}.tgz typescript@${ts}${li.code ? `\n${li.out}${li.err}` : ""}`,
  );
  const tsc = sh(lib, "npx", ["--no-install", "tsc", "-p", "."]);
  check(
    tsc.code === 0,
    `the example compiles against the package's types${tsc.code ? `\n${tsc.out}${tsc.err}` : ""}`,
  );
  const ran = sh(lib, process.execPath, ["out/example.js"], false);
  check(ran.code === 0 && /^\d+ nodes$/m.test(ran.out), `the example runs: ${ran.out.trim()}`);
  console.log("clean install: all passed");
} finally {
  rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
