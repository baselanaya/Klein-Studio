/**
 * The daemon's own headless Chrome, for 3D stills when no visible tab of the document can paint them
 * (architecture §9). It loads the editor's bundle from the daemon in render mode and talks to the daemon as a
 * tab does; nothing drives it from outside. Started on demand, stopped when idle and when the daemon stops.
 *
 * `--remote-debugging-pipe` opens no port: the pipe is two file descriptors only this process holds. When the
 * daemon dies, however it dies, the pipe closes and Chrome exits, so no headless browser outlives the daemon. It
 * carries one message: the sign-in URL, which holds a one-time code, so that it is never in the arguments any
 * local user can read.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { accessSync, constants, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import type { Readable, Writable } from "node:stream";

/** `KLEIN_CHROME`, else Chrome or Chromium where their installers put them, else on PATH. */
export function findChrome(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  if (env.KLEIN_CHROME) return env.KLEIN_CHROME;
  const names =
    platform === "darwin"
      ? [
          "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
          "/Applications/Chromium.app/Contents/MacOS/Chromium",
        ]
      : platform === "win32"
        ? // the installer does not put Chrome on PATH: per machine, then per user
          [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA]
            .filter((d): d is string => !!d)
            .map((d) => join(d, "Google", "Chrome", "Application", "chrome.exe"))
            .concat("chrome.exe")
        : ["google-chrome-stable", "google-chrome", "chromium", "chromium-browser"];
  for (const name of names) {
    const candidates = isAbsolute(name)
      ? [name]
      : (env.PATH ?? "").split(delimiter).map((d) => join(d, name));
    for (const c of candidates)
      try {
        accessSync(c, constants.X_OK);
        return c;
      } catch {
        // not here
      }
  }
  return undefined;
}

/**
 * WebGL on the GPU. On Linux through ANGLE on desktop GL: ANGLE on Vulkan loses the context after the first frame
 * headless. Elsewhere ANGLE's own default (D3D11 on Windows, Metal on macOS).
 */
export const GPU = [
  ...(process.platform === "linux" ? ["--use-angle=gl"] : []),
  "--ignore-gpu-blocklist",
  "--enable-gpu",
];
export const SOFTWARE = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"];

export interface Headless {
  /** Starts the browser on `url()` unless it is already running. Rejects with a plain message if it cannot. */
  ensure(url: () => string): Promise<void>;
  /** Holds off the idle stop: call on every use. */
  touch(): void;
  stop(): Promise<void>;
  readonly pid: number | undefined;
  readonly profile: string | undefined;
}

export function headlessChrome(opts: {
  binary?: string | undefined;
  idleMs?: number;
  gpu?: boolean;
}): Headless {
  let child: ChildProcess | undefined;
  let profile: string | undefined;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let starting: Promise<void> | undefined;

  const clean = () => {
    // Chrome's helpers may still be writing as the browser goes: retry, and never throw for a temp folder
    try {
      if (profile) rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {
      // left in the temp folder for the system to clear
    }
    profile = undefined;
    child = undefined;
  };
  const touch = () => {
    clearTimeout(idle);
    idle = setTimeout(() => void stop(), opts.idleMs ?? 120_000);
    idle.unref();
  };
  const stop = async () => {
    clearTimeout(idle);
    const c = child;
    if (!c || c.exitCode !== null) return clean();
    const gone = new Promise<void>((done) => c.once("exit", () => done()));
    c.kill("SIGTERM");
    const late = setTimeout(() => c.kill("SIGKILL"), 2000);
    await gone;
    clearTimeout(late);
    clean();
  };
  const start = (url: string) =>
    new Promise<void>((done, fail) => {
      const binary = opts.binary ?? findChrome();
      const refuse = (why: string) =>
        fail(
          new Error(
            `3D needs Chrome or Chromium to paint it, and ${why}. Install Chrome, or set KLEIN_CHROME to the browser's path.`,
          ),
        );
      if (!binary) return refuse("none was found");
      profile = mkdtempSync(join(tmpdir(), "klein-chrome-"));
      const made = spawn(
        binary,
        [
          "--headless=new",
          "--remote-debugging-pipe",
          `--user-data-dir=${profile}`,
          "--no-first-run",
          "--no-default-browser-check",
          "--disable-extensions",
          "--disable-sync",
          "--disable-background-networking",
          "--disable-component-update",
          "--disable-default-apps",
          "--mute-audio",
          "--window-size=1280,800",
          ...(opts.gpu === false ? SOFTWARE : GPU),
          "about:blank",
        ],
        { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] },
      );
      made.once("error", (e) => {
        clean();
        refuse(`${binary} could not be started (${(e as NodeJS.ErrnoException).code ?? e.message})`);
      });
      made.once("spawn", () => {
        child = made;
        // a new tab on the URL; what Chrome answers is read and dropped, so that its end of the pipe never fills
        // a browser that goes ends the pipe with an error: that is its exit, seen above, not the daemon's
        (made.stdio[4] as Readable).on("error", () => {}).resume();
        (made.stdio[3] as Writable)
          .on("error", () => {})
          .write(`${JSON.stringify({ id: 1, method: "Target.createTarget", params: { url } })}\0`);
        made.once("exit", () => {
          if (child === made) clean();
        });
        done();
      });
    });

  return {
    async ensure(url) {
      touch();
      if (child && child.exitCode === null) return;
      starting ??= start(url()).finally(() => {
        starting = undefined;
      });
      return starting;
    },
    touch,
    stop,
    get pid() {
      return child?.pid;
    },
    get profile() {
      return profile;
    },
  };
}
