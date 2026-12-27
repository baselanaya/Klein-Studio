/**
 * A picture of an exported page as a browser shows it: a short-lived headless Chrome opens it, waits for its load
 * motion, and takes the whole page. It talks over `--remote-debugging-pipe` (no port) and resolves no host names.
 * The page is not opened from disk: it is served at a made-up https origin, every request answered by Klein from
 * the export's folder alone (a regular file, no link, inside it) and every other refused, under a CSP that allows
 * nothing else. So a page put in klein-out by hand cannot draw a file from elsewhere into the picture.
 */
import { spawn } from "node:child_process";
import { lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, relative, sep } from "node:path";
import type { Readable, Writable } from "node:stream";
import { findChrome, SOFTWARE } from "./headless.ts";

const ORIGIN = "https://export.klein.invalid";
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};
const CSP =
  "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; " +
  "script-src 'self'; frame-src 'none'; object-src 'none'; connect-src 'none'; base-uri 'none'";

/** The bytes of `path` in `dir`, or undefined: a regular file, reached through no link, inside the folder. */
function served(dir: string, path: string): Uint8Array | undefined {
  try {
    // a malformed escape throws here, and is refused like any other request
    const file = join(dir, ...decodeURIComponent(path).split("/").filter(Boolean));
    const rel = relative(dir, file);
    if (!rel || rel.startsWith("..") || rel.split(sep).includes("..")) return;
    // every step below the folder is a real folder or the file itself, never a link
    let at = dir;
    for (const part of rel.split(sep)) {
      at = join(at, part);
      if (lstatSync(at).isSymbolicLink()) return;
    }
    if (!lstatSync(file).isFile()) return;
    return new Uint8Array(readFileSync(file));
  } catch {
    return;
  }
}

/** `dir` holds index.html; the picture is `width` CSS pixels wide, shrunk to `fit`. */
export async function lookHtml(
  dir: string,
  opts: { width: number; wait: number; fit?: { edge: number; patches: number }; binary?: string },
): Promise<Uint8Array> {
  const root = realpathSync(dir);
  const binary = opts.binary ?? findChrome();
  if (!binary) throw new Error("looking at an export needs Chrome or Chromium; set KLEIN_CHROME to its path");
  const profile = mkdtempSync(join(tmpdir(), "klein-look-"));
  const child = spawn(
    binary,
    [
      "--headless=new",
      "--remote-debugging-pipe",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--disable-extensions",
      "--disable-background-networking",
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--hide-scrollbars",
      "--mute-audio",
      ...SOFTWARE,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] },
  );
  const exited = new Promise<void>((done) => {
    child.once("exit", () => done());
    child.once("error", () => done());
  });
  const out = child.stdio[3] as Writable;
  const back = child.stdio[4] as Readable;
  let id = 0;
  let buffer = "";
  const waiting = new Map<number, { done: (r: Record<string, unknown>) => void; fail: (e: Error) => void }>();
  const send = (method: string, params: object = {}, sessionId?: string) =>
    new Promise<Record<string, unknown>>((done, fail) => {
      const n = ++id;
      waiting.set(n, { done, fail });
      out.write(`${JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
    });
  // each request the page makes: the export's own file from its folder, or refused
  const answer = (sessionId: string, p: { requestId: string; request: { url: string } }) => {
    let url: URL | undefined;
    try {
      url = new URL(p.request.url);
    } catch {}
    const bytes = url?.origin === ORIGIN ? served(root, url.pathname) : undefined;
    if (!bytes)
      return void send(
        "Fetch.failRequest",
        { requestId: p.requestId, errorReason: "BlockedByClient" },
        sessionId,
      ).catch(() => {});
    void send(
      "Fetch.fulfillRequest",
      {
        requestId: p.requestId,
        responseCode: 200,
        responseHeaders: [
          {
            name: "Content-Type",
            value: TYPES[extname(url?.pathname ?? "").toLowerCase()] ?? "application/octet-stream",
          },
          { name: "Content-Security-Policy", value: CSP },
        ],
        body: Buffer.from(bytes).toString("base64"),
      },
      sessionId,
    ).catch(() => {});
  };
  back.on("data", (chunk: Buffer) => {
    buffer += chunk.toString("utf8");
    for (let end = buffer.indexOf("\0"); end >= 0; end = buffer.indexOf("\0")) {
      const text = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      let message: {
        id?: number;
        method?: string;
        params?: { requestId: string; request: { url: string } };
        sessionId?: string;
        result?: object;
        error?: { message: string };
      };
      try {
        message = JSON.parse(text);
      } catch {
        continue;
      }
      if (message.method === "Fetch.requestPaused" && message.params && message.sessionId) {
        answer(message.sessionId, message.params);
        continue;
      }
      const w = message.id === undefined ? undefined : waiting.get(message.id);
      if (!w) continue;
      waiting.delete(message.id as number);
      if (message.error) w.fail(new Error(message.error.message));
      else w.done((message.result ?? {}) as Record<string, unknown>);
    }
  });
  back.on("error", () => {});
  out.on("error", () => {});
  const gone = new Promise<never>((_, fail) => {
    child.once("error", (e) => fail(new Error(`${binary} could not be started: ${e.message}`)));
    child.once("exit", () => fail(new Error("the browser closed before the picture was taken")));
  });
  gone.catch(() => {});
  const timer = setTimeout(() => child.kill("SIGKILL"), 30_000);
  try {
    return await Promise.race([
      gone,
      (async () => {
        const { targetId } = (await send("Target.createTarget", { url: "about:blank" })) as {
          targetId: string;
        };
        const { sessionId } = (await send("Target.attachToTarget", { targetId, flatten: true })) as {
          sessionId: string;
        };
        const page = (method: string, params: object = {}) => send(method, params, sessionId);
        await page("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
        await page("Emulation.setDeviceMetricsOverride", {
          width: opts.width,
          height: 800,
          deviceScaleFactor: 1,
          mobile: false,
        });
        await page("Page.enable");
        await page("Page.navigate", { url: `${ORIGIN}/index.html` });
        // the load motion plays out first: a picture mid-fade shows the page half there
        await new Promise((r) => setTimeout(r, opts.wait));
        const metrics = (await page("Page.getLayoutMetrics")) as { cssContentSize: { height: number } };
        const height = Math.min(16_384, Math.ceil(metrics.cssContentSize.height));
        // shrunk to what the reader keeps: its longest side, and its 28 px patches
        const fit = opts.fit ?? { edge: Number.POSITIVE_INFINITY, patches: Number.POSITIVE_INFINITY };
        const scale = Math.min(
          1,
          fit.edge / Math.max(opts.width, height),
          Math.sqrt((fit.patches * 784) / (opts.width * height)),
        );
        const shot = (await page("Page.captureScreenshot", {
          format: "png",
          captureBeyondViewport: true,
          clip: { x: 0, y: 0, width: opts.width, height, scale },
        })) as { data: string };
        return new Uint8Array(Buffer.from(shot.data, "base64"));
      })(),
    ]);
  } finally {
    clearTimeout(timer);
    child.kill("SIGTERM");
    const late = setTimeout(() => child.kill("SIGKILL"), 2000);
    await exited;
    clearTimeout(late);
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {}
  }
}
