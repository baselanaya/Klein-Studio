// Starts a Klein of the test's own: a daemon in a temp runtime dir, documents in a temp workspace, and MCP
// clients that play the agent. Nothing here touches the person's real daemon, browser or files, and `stop`
// ends exactly the processes this started.
import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const cli = resolve("packages/mcp/src/cli.ts");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// biome-ignore lint/suspicious/noExplicitAny: tool answers are read freely
type Answer = any;

export type Klein = Awaited<ReturnType<typeof startKlein>>;

/**
 * How far a screenshot may drift from its baseline: 5 pixels, whatever its size. Measured on the GPU machine the
 * baselines come from: five runs of every baseline differed by 0 pixels; one select's chevron turned upside down
 * differs by 11 (22 with the two in the panel). A ratio cannot say this for both a 1440 × 900 page and a 220 × 135
 * menu: the old 0.02 let 25,920 pixels of the page change, and 11 pixels are 0.0000085 of it.
 */
export const look = { maxDiffPixels: 5 };

export async function startKlein(...fixtures: string[]) {
  const run = mkdtempSync(join(tmpdir(), "klein-e2e-run-"));
  const root = realpathSync(mkdtempSync(join(tmpdir(), "klein-e2e-root-")));
  for (const f of fixtures) cpSync(f, join(root, basename(f)));
  const opened = join(run, "opened-url");
  // stands in for the person's browser: it records the URL, and the test opens it in its own Chrome. Written
  // aside and renamed, so the file never exists empty: `>` creates it before printf fills it, and a test that saw
  // it then navigated to "" ("Cannot navigate to invalid URL").
  writeFileSync(
    join(run, "browser.sh"),
    `#!/bin/sh\nprintf %s "$1" > "${opened}.part" && mv "${opened}.part" "${opened}"\n`,
    { mode: 0o700 },
  );
  const env = {
    ...(process.env as Record<string, string>),
    KLEIN_RUNTIME_DIR: run,
    KLEIN_STATE_DIR: join(run, "state"), // the journal, history and branches: never the person's own
    KLEIN_BROWSER: join(run, "browser.sh"),
    KLEIN_IDLE_MS: "120000",
    KLEIN_CONFIG_DIR: join(run, "config"), // the person's editor.json: the defaults, unless a test picks something
    TMPDIR: run, // the daemon's browser profiles go here, so a test can count its own browsers and no others
  };
  const clients: Client[] = [];

  /** An agent: a real MCP client talking to `klein mcp` over stdio. Its name picks its monogram. */
  async function agent(name = "claude-code") {
    const client = new Client({ name, version: "1" });
    await client.connect(
      new StdioClientTransport({ command: process.execPath, args: [cli, "mcp"], cwd: root, env }),
    );
    clients.push(client);
    const call = async (tool: string, args: Record<string, unknown>): Promise<Answer> => {
      const r = (await client.callTool({ name: tool, arguments: args })) as Answer;
      if (r.isError) throw new Error(`${tool}: ${r.content[0]?.text}`);
      return r.structuredContent;
    };
    return {
      client,
      call,
      /** The whole answer, for a tool whose result is more than its structured part (an image). */
      raw: (tool: string, args: Record<string, unknown>): Promise<Answer> =>
        client.callTool({ name: tool, arguments: args }),
      apply: (doc: string, label: string, ops: unknown[]) => call("klein_apply", { doc, label, ops }),
      /** Asks Klein to show the document; returns the one-time URL the browser would have been given. */
      async open(doc: string): Promise<string> {
        rmSync(opened, { force: true });
        await call("klein_open_in_editor", { doc });
        for (let i = 0; i < 100 && !existsSync(opened); i++) await sleep(50);
        return readFileSync(opened, "utf8");
      },
    };
  }

  return {
    root,
    run,
    /** What a command of this Klein's runs with (`klein share`, say): its daemon, never the person's. */
    env,
    agent,
    /** An agent goes away: its connection to the daemon closes. */
    async leave(a: { client: Client }) {
      clients.splice(clients.indexOf(a.client), 1);
      await a.client.close();
    },
    async stop() {
      await Promise.all(clients.map((c) => c.close().catch(() => {})));
      // the daemon this harness's clients started: its pid is in the temp runtime dir's discovery file
      try {
        const { pid } = JSON.parse(readFileSync(join(run, "daemon.json"), "utf8"));
        process.kill(pid, "SIGTERM");
        for (let i = 0; i < 50; i++) {
          process.kill(pid, 0); // throws once it has gone
          await sleep(50);
        }
        process.kill(pid, "SIGKILL");
      } catch {
        // no daemon, or it has exited
      }
      rmSync(run, { recursive: true, force: true });
      rmSync(root, { recursive: true, force: true });
    },
  };
}

/** True once the canvas has drawn the document. A function, not a string: the page's policy forbids eval. */
export const ready = () =>
  window.__klein && window.__klein.pictures.total > 0 && window.__klein.paints.length > 0;
/** The same for a document with nothing on it yet. */
export const painted = () => window.__klein && window.__klein.paints.length > 0;
declare global {
  interface Window {
    __klein: Probe;
  }
}
/** What `window.__klein` is: see Probe in apps/editor/src/canvas.ts. */
export type Probe = {
  gl: string;
  fallback: string | null;
  paints: number[];
  latencies: number[];
  pictures: { total: number; drawn: number };
  recorded: number;
  layers: number;
  highlighted: string[];
  building: number;
  assembled: number;
  cursors: { name: string; said: string; shown: boolean; busy: boolean; x: number; y: number }[];
  peers: { id: string; name: string; shown: boolean; x: number; y: number; outlined: string[] }[];
  labels: { text: string; x: number; y: number; w: number; h: number; top: string }[];
  handles: { handle: string; x: number; y: number }[];
  drag: string | null;
  points: { part: "anchor" | "in" | "out"; c: number; i: number; x: number; y: number }[];
  previews: number[];
  settled: boolean;
  caret: { x: number; y: number; h: number } | null;
  guides: { axis: "x" | "y"; at: number }[];
  distances: number[];
  scene: { w: number; h: number; duration: number; fps: number } | null;
  t: number;
  playing: boolean;
  times: number[];
  frames: number[];
  stage: { renders: number; w: number; h: number };
  view: { x: number; y: number; zoom: number };
  screenRect(id: string): { x: number; y: number; w: number; h: number } | undefined;
  fill(addr: string): string | null;
};
let kit: Promise<import("canvaskit-wasm").CanvasKit> | undefined;
/** The RGBA of one pixel of a PNG (a screenshot), decoded by CanvasKit as the stills are. */
export const pixelAt = async (png: Uint8Array, x: number, y: number): Promise<number[]> => [
  ...(await pixelsIn(png, x, y, 1, 1)),
];

/** The RGBA rows, top first, of a w × h part of a PNG whose top left is (x, y). */
export async function pixelsIn(
  png: Uint8Array,
  x: number,
  y: number,
  w: number,
  h: number,
): Promise<Uint8Array> {
  // CommonJS: here its default export is the init function itself
  kit ??= import("canvaskit-wasm").then((m) =>
    (m.default as unknown as () => Promise<import("canvaskit-wasm").CanvasKit>)(),
  );
  const ck = await kit;
  const image = ck.MakeImageFromEncoded(png);
  if (!image) throw new Error("not an image");
  const info = {
    width: w,
    height: h,
    colorType: ck.ColorType.RGBA_8888,
    alphaType: ck.AlphaType.Unpremul,
    colorSpace: ck.ColorSpace.SRGB,
  };
  const px = (image.readPixels(x, y, info) as Uint8Array | null) ?? new Uint8Array();
  image.delete();
  return px;
}

export const stats = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? Number.NaN;
  const round = (v: number) => Math.round(v * 10) / 10;
  return {
    n: sorted.length,
    median: round(at(0.5)),
    p95: round(at(0.95)),
    max: round(sorted.at(-1) ?? Number.NaN),
  };
};
