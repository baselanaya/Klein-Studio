/**
 * `klein doctor`: what this machine has of what Klein needs, one line per piece, each missing one with the fix.
 * The checks take their facts from `DoctorProbes`, so tests hand in a machine; `systemProbes` is this one.
 */
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FONT_FILES, fontUrl } from "@klein/render";
import { readDiscovery, runtimeDir } from "./daemon.ts";
import { findChrome, GPU, SOFTWARE } from "./headless.ts";

export type Check = { name: string; status: "ok" | "warn" | "fail"; detail: string; fix?: string };

export interface DoctorProbes {
  /** `process.versions.node`. */
  node: string;
  /** Whether the daemon's headless Chrome is asked for the GPU (`KLEIN_CHROME_GPU` is not "0"). */
  gpu: boolean;
  chrome(): string | undefined;
  /** Starts the browser once with the daemon's flags: its version and WebGL2 renderer (null: no context). */
  browser(binary: string, gpu: boolean): Promise<{ version: string; webgl2: string | null }>;
  encoder(): string | undefined;
  /** The FFmpeg encoders `klein-encode --probe` could open. */
  encoders(binary: string): Promise<string[]>;
  /** Bundled font files that are not there. */
  missingFonts(): string[];
  /** The runtime directory, checked as the daemon checks it, and the daemon it lists if any. */
  runtime(): Promise<{ dir: string; daemon?: { port: number; pid: number } }>;
  /** Opens and closes a loopback port, as the daemon does. */
  listen(): Promise<void>;
}

const MIN_NODE = [22, 18] as const; // package.json engines
/** How each H.264 encoder `--probe` can list is named to a person. */
const H264_BY: Record<string, string> = {
  h264_nvenc: "NVENC on the GPU",
  h264_videotoolbox: "VideoToolbox",
  h264_mf: "Media Foundation",
  libx264: "x264 in software (a local build)",
};
const SOFTWARE_GL = /swiftshader|llvmpipe|softpipe|software|microsoft basic render/i;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function doctor(p: DoctorProbes): Promise<Check[]> {
  const checks: Check[] = [];
  const [major = 0, minor = 0] = p.node.split(".").map(Number);
  checks.push(
    major > MIN_NODE[0] || (major === MIN_NODE[0] && minor >= MIN_NODE[1])
      ? { name: "node", status: "ok", detail: `v${p.node}` }
      : {
          name: "node",
          status: "fail",
          detail: `v${p.node} is too old`,
          fix: `install Node ${MIN_NODE.join(".")} or later (https://nodejs.org)`,
        },
  );

  const chrome = p.chrome();
  const flags = (p.gpu ? GPU : SOFTWARE).join(" ");
  if (!chrome)
    checks.push({
      name: "chrome",
      status: "fail",
      detail: "no Chrome or Chromium found; 3D stills and video export need one",
      fix: "install Google Chrome or Chromium, or set KLEIN_CHROME to the browser's path",
    });
  else {
    try {
      const b = await p.browser(chrome, p.gpu);
      checks.push({ name: "chrome", status: "ok", detail: `${chrome}, ${b.version}, flags ${flags}` });
      if (!b.webgl2)
        checks.push({
          name: "webgl2",
          status: "fail",
          detail: `no WebGL2 context with ${flags}: 3D stills and video frames cannot be painted`,
          fix: p.gpu
            ? "update the GPU driver, or set KLEIN_CHROME_GPU=0 to paint in software (slower)"
            : "update Chrome: its software WebGL (SwiftShader) did not start",
        });
      else if (p.gpu && SOFTWARE_GL.test(b.webgl2))
        checks.push({
          name: "webgl2",
          status: "warn",
          detail: `drawn in software (${b.webgl2}): 3D and video export will be slow`,
          fix: "install or update the GPU's driver (on Linux, one with desktop OpenGL: Klein asks Chrome for ANGLE on GL)",
        });
      else
        checks.push({
          name: "webgl2",
          status: "ok",
          detail: p.gpu ? b.webgl2 : `${b.webgl2} (software, as KLEIN_CHROME_GPU=0 asks)`,
        });
    } catch (e) {
      checks.push({
        name: "chrome",
        status: "fail",
        detail: `${chrome} could not be started (${message(e)})`,
        fix: "reinstall Chrome, or set KLEIN_CHROME to a browser that starts",
      });
    }
  }

  const encoder = p.encoder();
  if (!encoder)
    checks.push({
      name: "klein-encode",
      status: "warn",
      detail:
        "the video encoder sidecar was not found, so video export falls back to WebCodecs in the editor (Export, This browser: MP4 only); `klein export video` and the agents' video export need the sidecar",
      fix: "npm installs it with klein-studio on Linux x64 and macOS (@klein-studio/encode-<platform>; Windows uses WebCodecs in the editor); elsewhere build it with `cargo build --release -p klein-encode` (docs/adr/0004), or set KLEIN_ENCODE to its path",
    });
  else {
    checks.push({ name: "klein-encode", status: "ok", detail: encoder });
    try {
      const usable = await p.encoders(encoder);
      const list = usable.join(", ") || "none";
      const h264 = usable.find((e) => e.startsWith("h264_") || e === "libx264");
      if (h264) checks.push({ name: "encoder", status: "ok", detail: `${H264_BY[h264] ?? h264} (${list})` });
      else
        checks.push({
          name: "encoder",
          status: "warn",
          detail: `no H.264 encoder opens (${list}), so MP4 export falls back to WebCodecs in the editor (Export, This browser)`,
          fix: "with an NVIDIA GPU, install or update its driver for NVENC; the packaged encoder has no software H.264 (docs/release.md)",
        });
    } catch (e) {
      checks.push({
        name: "encoder",
        status: "fail",
        detail: `klein-encode --probe failed (${message(e)})`,
        fix: "install the FFmpeg libraries klein-encode was built against, or rebuild it",
      });
    }
  }

  const missing = p.missingFonts();
  checks.push(
    missing.length
      ? {
          name: "fonts",
          status: "fail",
          detail: `bundled fonts missing: ${missing.join(", ")}`,
          fix: "reinstall klein-studio (npm install -g klein-studio)",
        }
      : { name: "fonts", status: "ok", detail: `${FONT_FILES.length} bundled` },
  );

  try {
    const r = await p.runtime();
    const daemon = r.daemon ? `; a daemon listens on port ${r.daemon.port} (pid ${r.daemon.pid})` : "";
    checks.push({ name: "runtime dir", status: "ok", detail: `${r.dir}${daemon}` });
  } catch (e) {
    checks.push({
      name: "runtime dir",
      status: "fail",
      detail: message(e),
      fix: "remove it so Klein makes it again, or set KLEIN_RUNTIME_DIR to a private directory",
    });
  }
  try {
    await p.listen();
    checks.push({ name: "port", status: "ok", detail: "a loopback port opens on 127.0.0.1" });
  } catch (e) {
    checks.push({
      name: "port",
      status: "fail",
      detail: `no loopback port (${message(e)})`,
      fix: "allow local TCP on 127.0.0.1: a firewall or sandbox refuses it",
    });
  }
  return checks;
}

/** One line per check; exit code 1 if any failed (warnings pass). */
export function report(checks: readonly Check[]): { text: string; code: 0 | 1 } {
  const width = Math.max(...checks.map((c) => c.name.length));
  const text = checks
    .map((c) => {
      const mark = { ok: "ok  ", warn: "warn", fail: "FAIL" }[c.status];
      return `${mark}  ${c.name.padEnd(width)}  ${c.detail}${c.fix ? `. Fix: ${c.fix}` : ""}`;
    })
    .join("\n");
  return { text, code: checks.some((c) => c.status === "fail") ? 1 : 0 };
}

const run = (file: string, args: string[], timeout: number) =>
  new Promise<string>((done, fail) =>
    execFile(file, args, { timeout, windowsHide: true }, (e, stdout) => (e ? fail(e) : done(stdout))),
  );

/** Reports the browser's version and WebGL2 renderer into the DOM, which `--dump-dom` prints. */
const PROBE_PAGE = `data:text/html,<body><script>
const g = document.createElement("canvas").getContext("webgl2");
const i = g && g.getExtension("WEBGL_debug_renderer_info");
document.body.textContent = JSON.stringify({
  version: (navigator.userAgent.match(/Chrome\\/(\\d+)/) || [])[1],
  webgl2: g ? g.getParameter(i ? i.UNMASKED_RENDERER_WEBGL : g.RENDERER) : null,
});
</script>`;

/** This machine. `encoder` is the daemon's own lookup, which knows where the CLI keeps its build. */
export function systemProbes(encoder: () => string | undefined): DoctorProbes {
  return {
    node: process.versions.node,
    gpu: process.env.KLEIN_CHROME_GPU !== "0",
    chrome: () => findChrome(),
    async browser(binary, gpu) {
      const profile = mkdtempSync(join(tmpdir(), "klein-doctor-"));
      try {
        const out = await run(
          binary,
          [
            "--headless=new",
            "--dump-dom",
            `--user-data-dir=${profile}`,
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-extensions",
            ...(gpu ? GPU : SOFTWARE),
            PROBE_PAGE,
          ],
          30_000,
        );
        const json = out.match(/<body>(.*)<\/body>/s)?.[1];
        if (!json) throw new Error("it printed no page");
        const r = JSON.parse(
          json.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&"),
        ) as {
          version?: string;
          webgl2: string | null;
        };
        return { version: `Chrome ${r.version ?? "?"}`, webgl2: r.webgl2 };
      } finally {
        rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      }
    },
    encoder,
    async encoders(binary) {
      const r = JSON.parse(await run(binary, ["--probe"], 30_000)) as { encoders: string[] };
      return r.encoders;
    },
    missingFonts: () => FONT_FILES.map((f) => f.file).filter((f) => !existsSync(fileURLToPath(fontUrl(f)))),
    async runtime() {
      const dir = runtimeDir();
      const d = readDiscovery(dir); // makes the directory and refuses one that is not private, as the daemon does
      return d ? { dir, daemon: { port: d.port, pid: d.pid } } : { dir };
    },
    listen: () =>
      new Promise<void>((done, fail) => {
        const s = createServer();
        s.once("error", fail);
        s.listen(0, "127.0.0.1", () => s.close(() => done()));
      }),
  };
}
