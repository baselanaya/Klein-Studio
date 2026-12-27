/**
 * A picture of an exported page as a browser shows it: a short-lived headless Chrome opens the file, waits for its
 * load motion, and takes the whole page. It talks over `--remote-debugging-pipe` (no port), resolves no host names
 * (an export needs none: its fonts and scripts sit beside it), and goes when the picture is taken.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { pathToFileURL } from "node:url";
import { findChrome, SOFTWARE } from "./headless.ts";

export async function lookHtml(
  file: string,
  opts: { width: number; wait: number; fit?: { edge: number; patches: number }; binary?: string },
): Promise<Uint8Array> {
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
  const out = child.stdio[3] as Writable;
  const back = child.stdio[4] as Readable;
  let id = 0;
  let buffer = "";
  const waiting = new Map<number, { done: (r: Record<string, unknown>) => void; fail: (e: Error) => void }>();
  back.on("data", (chunk: Buffer) => {
    buffer += chunk.toString("utf8");
    for (let end = buffer.indexOf("\0"); end >= 0; end = buffer.indexOf("\0")) {
      const message = JSON.parse(buffer.slice(0, end)) as {
        id?: number;
        result?: object;
        error?: { message: string };
      };
      buffer = buffer.slice(end + 1);
      const w = message.id === undefined ? undefined : waiting.get(message.id);
      if (!w) continue;
      waiting.delete(message.id as number);
      if (message.error) w.fail(new Error(message.error.message));
      else w.done((message.result ?? {}) as Record<string, unknown>);
    }
  });
  back.on("error", () => {});
  out.on("error", () => {});
  const send = (method: string, params: object = {}, sessionId?: string) =>
    new Promise<Record<string, unknown>>((done, fail) => {
      const n = ++id;
      waiting.set(n, { done, fail });
      out.write(`${JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
    });
  const gone = new Promise<never>((_, fail) => {
    child.once("error", (e) => fail(new Error(`${binary} could not be started: ${e.message}`)));
    child.once("exit", () => fail(new Error("the browser closed before the picture was taken")));
  });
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
        await page("Emulation.setDeviceMetricsOverride", {
          width: opts.width,
          height: 800,
          deviceScaleFactor: 1,
          mobile: false,
        });
        await page("Page.enable");
        await page("Page.navigate", { url: pathToFileURL(file).href });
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
    gone.catch(() => {});
    child.kill("SIGTERM");
    await new Promise((r) => (child.exitCode === null ? child.once("exit", r) : r(null)));
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {}
  }
}
