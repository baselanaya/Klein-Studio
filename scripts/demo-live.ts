// The README's live demo: a real Claude Opus 5.5 session designs in Klein while the editor is open, filmed in real
// time. It starts its own daemon in a temp dir, opens the editor in Chrome, runs headless Claude Code sealed to
// Klein's MCP tools (as bench/runone.sh does) against that daemon, then plays the scene the agent made.
//
//   npm run build && node scripts/demo-live.ts        a paid run: up to $2.50
//   node scripts/demo-live.ts --dry                    a scripted stand-in for the model, to test the filming
//
// Writes docs/demo/live/klein-live.mp4, poster.png and transcript.md; the raw take, stream.jsonl and the .klein
// file go to $KLEIN_DEMO_DIR (default: a new temp dir), so a take can be judged before it replaces the committed one.
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { createWriteStream, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { join, resolve } from "node:path";
import { parse } from "@klein/core";
import { chromium } from "@playwright/test";
import { painted, startKlein } from "../e2e/harness.ts";

const dry = process.argv.includes("--dry");
const work = process.env.KLEIN_DEMO_DIR ?? mkdtempSync(join(tmpdir(), "klein-live-"));
// a dry take never replaces the committed film: it goes beside the raw take
const out = dry ? work : "docs/demo/live";
mkdirSync(work, { recursive: true });
mkdirSync(out, { recursive: true });
const cli = resolve("packages/mcp/src/cli.ts");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const FPS = 30;
const DOC = "orvane.klein";

const BRIEF = `orvane.klein in this folder is an empty document. It is open in Klein Studio's editor and a person is watching the canvas while you work, so build it in steady visible steps: about 12 to 16 klein_apply calls of moderate size, never one giant call. Start with the tokens and the page frame with its background, then fill it in, one part per call: the nav, the headline and copy, the buttons, the sky illustration, the phone, its screen, the features. Make each component the first time you need it.

Design the landing page of a fictional product, "Orvane", a stargazing app that tells you what is in tonight's sky and when the clouds will part. Make something a professional designer would admire:
1. Tokens first: colour variables for a rich night palette (deep indigo to violet, one warm amber accent, star white, muted text) and number variables for radii and spacing; bind fields to them.
2. One frame "Orvane Landing", 1440 wide, on the page, auto layout throughout. A nav bar. A hero with a bold display headline and a clear type scale (display, headline, body, caption), sub-copy, and two buttons from one Button component with primary and secondary variants. Beside the copy, a phone mockup built from shapes showing the app's "Tonight" screen (a sky chart with constellation lines, a cloud-break forecast, a short list of what is visible), set against a night-sky illustration made of vector shapes: a large planet or moon with a gradient, a horizon of hills, stars.
3. Under the hero, a feature section: three cards from one Feature Card component, each with a Lucide icon, a title, real-feeling copy and a number.
4. Look at your work: render stills, judge spacing, alignment, hierarchy and contrast as a designer would, and fix what looks wrong. Run klein_check before you finish.
5. Last, a 5 second scene, 1440 x 900, in which the hero animates in: the sky first, then the headline lines staggered, then the buttons and the phone rising into place. Make the hero a component and put an instance of it in the scene, animating its parts by address; do not draw it again. Check the motion with a filmstrip. Do not export a video.

Work only through the Klein Studio MCP tools (no shell or file tools exist). Keep all content fictional: no real people, brands, products, companies, app stores or phone platforms. Be efficient: about 40 tool calls in all. End with a short note: what you made, and what you are still unhappy with.`;

const klein = await startKlein();
execFileSync(process.execPath, [cli, "new", DOC, "--name", "Orvane"], { cwd: klein.root });
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--use-angle=vulkan", "--ignore-gpu-blocklist", "--enable-gpu"],
});
let model: ChildProcess | undefined;
try {
  const opener = await klein.agent("klein-demo"); // only asks for the editor URL: it makes no transaction
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.goto(await opener.open(DOC));
  await page.waitForFunction(painted);
  console.log(`renderer: ${await page.evaluate(() => window.__klein.gl)}`);

  // The page's screencast, written at a constant 30 fps: each frame repeats until the next arrives, so the
  // video's clock is the wall clock and nothing is sped up or dropped.
  const raw = join(work, "raw.mp4");
  const ff = spawn(
    "ffmpeg",
    ["-v", "error", "-y", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", `${FPS}`, "-i", "-"].concat([
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-crf",
      "12",
      "-pix_fmt",
      "yuv420p",
      raw,
    ]),
    { stdio: ["pipe", "inherit", "inherit"] },
  );
  const cdp = await context.newCDPSession(page);
  let last: Buffer | null = null;
  cdp.on("Page.screencastFrame", ({ data, sessionId }) => {
    last = Buffer.from(data, "base64");
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: 1920, maxHeight: 1080 });
  let t0 = 0;
  let written = 0;
  const tick = setInterval(() => {
    if (!last) return;
    t0 ||= performance.now();
    const due = Math.floor(((performance.now() - t0) * FPS) / 1000) + 1;
    for (; written < due; written++) ff.stdin?.write(last);
  }, 5);
  await sleep(2000); // the empty canvas, a beat before the agent starts

  const stream = join(work, "stream.jsonl");
  const started = Date.now();
  if (dry) await scripted(klein);
  else await runModel(stream);
  const wall = Math.round((Date.now() - started) / 1000);
  await sleep(3000); // the last edits fade; the canvas has followed the agent the whole time
  writeFileSync(join(work, DOC), readFileSync(join(klein.root, DOC)));

  // the finale: the scene the agent made, played in the editor
  const parsed = parse(JSON.parse(readFileSync(join(klein.root, DOC), "utf8")));
  if (!parsed.ok) throw new Error(`the agent left ${DOC} invalid: ${JSON.stringify(parsed.problems)}`);
  const file = parsed.doc;
  const scene = [...file.nodes.values()].find((n) => n.kind === "scene");
  // a finale that fails still leaves the take: the session is the part that cannot be filmed again
  if (scene) await finale(scene.name).catch((e) => console.log(`finale skipped: ${e.message}`));
  async function finale(name: string) {
    await page
      .getByRole("navigation", { name: "Pages" })
      .getByRole("button", { name: `${name} scene`, exact: true })
      .click();
    await page.waitForFunction(() => window.__klein.scene !== null && window.__klein.pictures.total > 0);
    await sleep(1200);
    await page.getByRole("region", { name: "Timeline" }).getByRole("button", { name: "Play" }).click();
    await page.waitForFunction(() => window.__klein.playing);
    await page.mouse.move(1500, 500); // off the button: its tooltip would sit on the ruler
    await page.waitForFunction(() => !window.__klein.playing, undefined, { timeout: 60_000 });
    await sleep(3000);
  }
  clearInterval(tick);
  await cdp.send("Page.stopScreencast");
  ff.stdin?.end();
  await new Promise((r) => ff.on("close", r));
  console.log(`raw take: ${raw} (${(written / FPS).toFixed(1)} s), session ${wall} s`);

  // the repo's copy: the same frames, uncut, re-encoded small (the canvas is mostly flat, so it compresses well),
  // in TV range: the screencast's JPEGs are full range, which players misread
  execFileSync(
    "ffmpeg",
    ["-v", "error", "-y", "-i", raw, "-vf", "scale=in_range=full:out_range=tv", "-c:v", "libx264"].concat([
      "-preset",
      "slow",
      "-crf",
      "26",
      "-pix_fmt",
      "yuv420p",
      "-r",
      `${FPS}`,
      "-movflags",
      "+faststart",
      `${out}/klein-live.mp4`,
    ]),
  );
  // the page frame the brief asks for: the first frame on the page that is not a component
  const top = [...file.nodes.values()].find(
    (n) => n.kind === "frame" && n.parent === "p1" && !n.props.component,
  );
  if (top)
    execFileSync(process.execPath, [cli, "render", DOC, "--node", top.id, "-o", resolve(out, "poster.png")], {
      cwd: klein.root,
    });
  if (!dry)
    writeFileSync(`${out}/transcript.md`, transcript(readFileSync(stream, "utf8"), [klein.root, klein.run]));
  console.log(`work dir: ${work}`);
} finally {
  model?.kill("SIGTERM");
  await browser.close();
  await klein.stop();
}

/** Headless Claude Code with only Klein's tools, as bench/runone.sh runs it, on the daemon the editor shows. */
async function runModel(stream: string) {
  const mcp = join(klein.run, "mcp.json");
  const env = {
    KLEIN_RUNTIME_DIR: klein.run,
    KLEIN_STATE_DIR: join(klein.run, "state"),
    KLEIN_BROWSER: join(klein.run, "browser.sh"),
    KLEIN_IDLE_MS: "120000",
    KLEIN_CONFIG_DIR: join(klein.run, "config"),
    TMPDIR: klein.run,
  };
  writeFileSync(
    mcp,
    JSON.stringify({ mcpServers: { klein: { command: process.execPath, args: [cli, "mcp"], env } } }),
  );
  const builtins = [
    "Agent,Task,Bash,BashOutput,KillShell,Monitor,TaskOutput,TaskStop,Read,Write,Edit,MultiEdit,Glob,Grep,LS",
    "NotebookEdit,NotebookRead,WebFetch,WebSearch,TodoWrite,Skill,SlashCommand,ToolSearch,AskUserQuestion",
    "EnterPlanMode,ExitPlanMode,EnterWorktree,ExitWorktree,LSP,SendMessage,ListMcpResourcesTool",
    "ReadMcpResourceTool,CronCreate,CronDelete,CronList,Workflow",
  ].join(",");
  model = spawn(
    "claude",
    ["-p", BRIEF, "--model", "claude-opus-5-5", "--mcp-config", mcp, "--strict-mcp-config", "--tools", ""]
      .concat([
        "--allowedTools",
        "mcp__klein__*",
        "--disallowedTools",
        builtins,
        "--setting-sources",
        "project",
      ])
      .concat(["--disable-slash-commands", "--no-session-persistence", "--max-turns", "80"])
      .concat(["--max-budget-usd", process.env.KLEIN_DEMO_BUDGET ?? "2.5", "--output-format", "stream-json"])
      .concat(["--verbose"]),
    { cwd: klein.root, stdio: ["ignore", "pipe", "inherit"] },
  );
  const log = createWriteStream(stream);
  let rest = "";
  model.stdout?.on("data", (chunk: Buffer) => {
    log.write(chunk);
    const lines = (rest + chunk.toString()).split("\n");
    rest = lines.pop() ?? "";
    for (const line of lines) {
      const e = JSON.parse(line) as Event;
      for (const c of e.message?.content ?? []) if (c.type === "tool_use") console.log(`  ${c.name}`);
      if (e.type === "result")
        console.log(`  result: $${e.total_cost_usd} in ${e.duration_ms} ms, ${e.num_turns} turns`);
    }
  });
  await new Promise((r) => model?.on("close", r));
  await new Promise((r) => log.end(r));
}

/**
 * A stand-in for the model, for testing the filming: a short session shaped like a real one, on the same daemon.
 * It reads, goes quiet as a model does while it writes a call, builds in sections, looks at a still and fixes a colour.
 */
async function scripted(k: typeof klein) {
  const agent = await k.agent("claude-code");
  const solid = (color: string) => [{ kind: "solid", color }];
  const text = (
    name: string,
    content: string,
    x: number,
    y: number,
    size: number,
    color: string,
    weight = 400,
  ) => ({
    op: "create",
    kind: "text",
    name,
    at: { parent: "$f" },
    props: { content, x, y, size, weight, fills: solid(color) },
  });
  await agent.call("klein_get_schema", { kinds: ["frame", "text"] });
  await sleep(5000);
  const hero = await agent.apply(DOC, "Page frame and hero copy", [
    {
      op: "create",
      ref: "$f",
      kind: "frame",
      name: "Orvane Landing",
      at: { parent: "p1" },
      props: { x: 0, y: 0, w: 1440, h: 900, fills: solid("#14113AFF") },
    },
    text("Logo", "Orvane", 120, 56, 28, "#F5F1E8FF", 700),
    text("Nav", "Tonight    Forecast    Atlas", 560, 62, 18, "#A7A3CCFF"),
    text("Headline", "Know what is up", 120, 280, 96, "#F5F1E8FF", 700),
    text("Headline 2", "before you look up.", 120, 390, 96, "#FFB54AFF", 700),
    text("Copy", "Tonight, the sky opens at 22:40 where you stand.", 120, 530, 24, "#A7A3CCFF"),
    {
      op: "create",
      ref: "$b",
      kind: "rect",
      name: "Button",
      at: { parent: "$f" },
      props: { x: 120, y: 610, w: 220, h: 60, radius: 30, fills: solid("#5B3FD0FF") },
    },
    text("Button label", "Get Orvane free", 152, 628, 20, "#F5F1E8FF", 600),
    {
      op: "create",
      kind: "ellipse",
      name: "Planet",
      at: { parent: "$f" },
      props: { x: 900, y: 220, w: 420, h: 420, fills: solid("#5B3FD0FF") },
    },
  ]);
  await sleep(1500);
  await agent.call("klein_get_outline", { doc: DOC });
  await sleep(6000);
  const star = (i: number) => ({
    op: "create",
    kind: "ellipse",
    name: `Star ${i + 1}`,
    at: { parent: hero.refs.$f },
    // a fixed scatter: the same sky on every take
    props: {
      x: 40 + ((i * 617) % 1360),
      y: 30 + ((i * 271) % 780),
      w: 2 + (i % 3),
      h: 2 + (i % 3),
      fills: solid("#F5F1E8CC"),
    },
  });
  await agent.apply(
    DOC,
    "Scatter stars across the sky",
    Array.from({ length: 120 }, (_, i) => star(i)),
  );
  await sleep(4000);
  const card = (i: number) => [
    {
      op: "create",
      ref: `$c${i}`,
      kind: "frame",
      name: `Feature ${i + 1}`,
      at: { parent: "$s" },
      props: { x: 120 + i * 416, y: 80, w: 368, h: 240, radius: 24, fills: solid("#1A1844FF") },
    },
    {
      op: "create",
      kind: "text",
      name: "Title",
      at: { parent: `$c${i}` },
      props: {
        content: ["Tonight", "Cloud breaks", "Sky atlas"][i],
        x: 32,
        y: 32,
        size: 28,
        weight: 700,
        fills: solid("#F5F1E8FF"),
      },
    },
    {
      op: "create",
      kind: "text",
      name: "Body",
      at: { parent: `$c${i}` },
      props: {
        content: [
          "What is overhead, by the hour.",
          "The minute the clouds part.",
          "Every constellation, named.",
        ][i],
        x: 32,
        y: 84,
        size: 18,
        fills: solid("#A7A3CCFF"),
      },
    },
    {
      op: "create",
      kind: "text",
      name: "Number",
      at: { parent: `$c${i}` },
      props: {
        content: ["22:40", "8/10", "88"][i],
        x: 32,
        y: 152,
        size: 48,
        weight: 700,
        fills: solid("#FFB54AFF"),
      },
    },
  ];
  await agent.apply(DOC, "Feature section with three cards", [
    {
      op: "create",
      ref: "$s",
      kind: "frame",
      name: "Features",
      at: { parent: "p1" },
      props: { x: 0, y: 960, w: 1440, h: 400, fills: solid("#0B0A24FF") },
    },
    ...[0, 1, 2].flatMap(card),
  ]);
  await sleep(1500);
  await agent.raw("klein_render_image", { doc: DOC, target: hero.refs.$f });
  await sleep(5000);
  await agent.apply(DOC, "Warm the button to the amber accent", [
    { op: "set", id: hero.refs.$b, props: { fills: solid("#FFB54AFF") } },
  ]);
  await sleep(1500);
  await agent.call("klein_check", { doc: DOC, target: hero.refs.$f });
  await sleep(2000);
  await agent.apply(DOC, "Add scene", [
    {
      op: "create",
      ref: "$s",
      kind: "scene",
      name: "Hero intro",
      at: { parent: "doc" },
      props: { w: 1440, h: 900, duration: 2, fps: 30, background: "#14113A" },
    },
    {
      op: "create",
      ref: "$i",
      kind: "instance",
      name: "Hero",
      at: { parent: "$s" },
      props: { component: hero.refs.$f },
    },
    { op: "set", id: hero.refs.$f, props: { component: true } },
    {
      op: "create",
      kind: "block",
      at: { parent: "$s" },
      props: {
        target: "$i",
        prop: "opacity",
        from: 0,
        to: 1,
        t0: 0,
        t1: 1.5,
        ease: { spring: { bounce: 0 } },
      },
    },
  ]);
  await sleep(2000);
}

type Content = {
  type: string;
  text?: string;
  name?: string;
  input?: unknown;
  content?: unknown;
  is_error?: boolean;
};
type Event = {
  type: string;
  message?: { content?: Content[] };
  total_cost_usd?: number;
  duration_ms?: number;
  num_turns?: number;
};

/** The session as markdown: the brief, each tool call with its result shortened, the agent's notes; no images or local paths. */
function transcript(jsonl: string, dirs: string[]): string {
  const clip = (s: string, n: number) =>
    s.length > n ? `${s.slice(0, n)} … (${s.length - n} more characters)` : s;
  const body: string[] = [];
  let calls = 0;
  let result: Event | undefined;
  for (const line of jsonl.split("\n").filter(Boolean)) {
    const e = JSON.parse(line) as Event;
    if (e.type === "result") result = e;
    for (const c of e.message?.content ?? []) {
      if (e.type === "assistant" && c.type === "text" && c.text?.trim())
        body.push(`\n**Agent:** ${c.text.trim()}\n`);
      if (e.type === "assistant" && c.type === "tool_use")
        body.push(
          `${++calls}. \`${c.name?.replace("mcp__klein__", "")}\` \`${clip(JSON.stringify(c.input), 400)}\``,
        );
      if (e.type === "user" && c.type === "tool_result") {
        const parts = Array.isArray(c.content)
          ? (c.content as Content[])
          : [{ type: "text", text: String(c.content) }];
        const text = parts.map((p) => (p.type === "text" ? p.text : "")).join(" ");
        const images = parts.filter((p) => p.type === "image").length;
        body.push(
          `   - ${c.is_error ? "refused" : "result"}: ${clip(text, 300)}${images ? ` [${images} image]` : ""}`,
        );
      }
    }
  }
  const cost = result?.total_cost_usd ?? 0;
  const minutes = ((result?.duration_ms ?? 0) / 60000).toFixed(1);
  let md = [
    "# Live demo transcript",
    "",
    `Claude Opus 5.5 made the design in \`klein-live.mp4\` in one session, using only the Klein Studio MCP tools, while the editor was open. ${calls} tool calls, ${result?.num_turns ?? 0} turns, $${cost.toFixed(2)}, ${minutes} minutes. Tool inputs and results are shortened; images the tools returned are left out. The brief:`,
    "",
    ...BRIEF.split("\n").map((l) => `> ${l}`.trimEnd()),
    "",
    ...body,
    "",
  ].join("\n");
  for (const d of dirs) md = md.replaceAll(`${d}/`, "").replaceAll(d, ".");
  md = md.replaceAll(homedir(), "~").replaceAll(tmpdir(), "<tmp>");
  if (md.includes(userInfo().username)) throw new Error("the transcript still names this machine's user");
  return md;
}
