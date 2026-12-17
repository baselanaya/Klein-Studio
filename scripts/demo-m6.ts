// The M6 acceptance demo: an agent makes a title fade and slide in with a spring; a person scrubs it, plays it,
// retimes a block, records a pose; the agent staggers a list in one batch and checks it with a filmstrip; then
// it all plays. A scripted pointer and keyboard in real Chrome. Scripted so it can be re-run: it starts its own
// daemon in a temp dir and stops everything it started.
//
//   npm run build && node scripts/demo-m6.ts     writes docs/demo/m6-*.png and docs/demo/m6-motion.webm
import { cpSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { painted, startKlein } from "../e2e/harness.ts";

const out = "docs/demo";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const solid = (color: string) => [{ kind: "solid", color }];
const spring = (bounce = 0) => ({ spring: { bounce } });

const klein = await startKlein();
const videos = mkdtempSync(join(tmpdir(), "klein-demo-video-"));
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"],
});
try {
  const agent = await klein.agent("claude-code");
  const doc = "launch-film.klein";
  await agent.call("klein_create_document", { doc, name: "Launch film" });
  const FEATURES = ["Offline maps", "Shared lists", "Trail weather", "Photo journal", "Quiet mode"];
  const made = (
    await agent.apply(doc, "Title fades and slides in", [
      {
        op: "create",
        ref: "$scene",
        kind: "scene",
        name: "Launch",
        at: { parent: "doc" },
        props: { w: 1280, h: 720, duration: 3, fps: 60, background: "#14161A" },
      },
      {
        op: "create",
        ref: "$title",
        kind: "text",
        name: "Title",
        at: { parent: "$scene" },
        props: { content: "Field Notes 2", x: 96, y: 96, size: 88, weight: 700, fills: solid("#FFFFFF") },
      },
      {
        op: "create",
        ref: "$sub",
        kind: "text",
        name: "Subtitle",
        at: { parent: "$scene" },
        props: {
          content: "Every trail, even without a signal",
          x: 100,
          y: 212,
          size: 28,
          fills: solid("#C9A227"),
        },
      },
      {
        op: "create",
        ref: "$list",
        kind: "frame",
        name: "Features",
        at: { parent: "$scene" },
        props: { x: 100, y: 320, layout: "column", gap: 18, fills: [] },
      },
      ...FEATURES.map((content, i) => ({
        op: "create",
        ref: `$item${i}`,
        kind: "text",
        name: content,
        at: { parent: "$list" },
        props: { content, size: 34, weight: 500, fills: solid("#E7E8EA") },
      })),
      {
        op: "create",
        kind: "block",
        name: "Fade",
        at: { parent: "$scene" },
        props: { target: "$title", prop: "opacity", from: 0, to: 1, t0: 0, t1: 0.7, ease: spring() },
      },
      {
        op: "create",
        kind: "block",
        name: "Slide",
        at: { parent: "$scene" },
        props: { target: "$title", prop: "y", from: 176, to: 96, t0: 0, t1: 0.7, ease: spring(0.35) },
      },
    ])
  ).refs as Record<string, string>;

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    recordVideo: { dir: videos, size: { width: 1440, height: 900 } },
  });
  const page = await context.newPage();
  await page.goto(await agent.open(doc));
  await page.waitForFunction(painted);
  // a video does not record the pointer: draw one that follows it
  await page.evaluate(() => {
    const dot = document.createElement("div");
    Object.assign(dot.style, {
      position: "fixed",
      zIndex: "2147483647",
      width: "14px",
      height: "14px",
      margin: "-7px 0 0 -7px",
      borderRadius: "50%",
      border: "2px solid #fff",
      background: "rgb(20 22 26 / 0.75)",
      boxShadow: "0 1px 4px rgb(0 0 0 / 0.4)",
      pointerEvents: "none",
      left: "-99px",
      top: "-99px",
    });
    dot.setAttribute("popover", "manual"); // the top layer, so it shows over menus
    document.body.append(dot);
    dot.showPopover();
    Object.assign(dot.style, { inset: "auto", padding: "0" });
    window.addEventListener(
      "pointermove",
      (e) => Object.assign(dot.style, { left: `${e.clientX}px`, top: `${e.clientY}px` }),
      true,
    );
  });
  const shot = (name: string) => page.screenshot({ path: `${out}/${name}.png` });
  const timeline = page.getByRole("region", { name: "Timeline" });
  const ruler = timeline.getByRole("slider", { name: "Playhead" });
  const middle = async (of: ReturnType<typeof page.locator>) => {
    const b = await of.boundingBox();
    if (!b) throw new Error("not on screen");
    return { ...b, cx: b.x + b.width / 2, cy: b.y + b.height / 2 };
  };
  /** Moves the pointer to something and presses it, at a hand's pace. */
  const press = async (of: ReturnType<typeof page.locator>) => {
    const b = await middle(of);
    await page.mouse.move(b.cx, b.cy, { steps: 18 });
    await sleep(150);
    await page.mouse.down();
    await page.mouse.up();
    await sleep(350);
  };
  /** Where a time is on the ruler. */
  const at = async (t: number) => {
    const b = await middle(ruler);
    return { x: b.x + 5.5 + ((b.width - 11) * t) / 3, y: b.cy };
  };
  const scrub = async (from: number, to: number, steps = 40) => {
    const a = await at(from);
    const b = await at(to);
    await page.mouse.move(a.x, a.y, { steps: 14 });
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps });
    await sleep(250);
    await page.mouse.up();
    await sleep(300);
  };
  const play = async () => {
    await press(timeline.getByRole("button", { name: "Play" }));
    await page.waitForFunction(() => window.__klein.playing);
  };
  const played = () => page.waitForFunction(() => !window.__klein.playing, undefined, { timeout: 20_000 });

  // --- the scene, beside the pages -------------------------------------------------------------------------
  await press(page.getByRole("navigation", { name: "Pages" }).getByRole("button", { name: /Launch/ }));
  await page.waitForFunction(() => window.__klein.scene !== null && window.__klein.pictures.total > 0);
  await sleep(700);

  // --- scrub: the same frame every time at the same t ------------------------------------------------------
  await scrub(0, 0.9, 60);
  await scrub(0.9, 0.25, 50);
  await shot("m6-1-scrub");
  await scrub(0.25, 0.6, 30);
  await scrub(0.6, 0.25, 30);
  await sleep(300);

  // --- play it ---------------------------------------------------------------------------------------------
  await press(timeline.getByRole("button", { name: "Go to start" }));
  await play();
  await page.waitForFunction(() => window.__klein.t >= 0.3);
  await shot("m6-2-playing");
  await played();
  await sleep(500);

  // --- retime a block: drag its body, then its end; then its properties ------------------------------------
  const slide = timeline.getByRole("button", { name: /^Slide/ });
  let b = await middle(slide);
  await page.mouse.move(b.cx, b.cy, { steps: 18 });
  await page.mouse.down();
  await page.mouse.move(b.cx + 70, b.cy, { steps: 24 });
  await sleep(350);
  await shot("m6-3-block-drag");
  await page.mouse.up();
  await sleep(400);
  b = await middle(slide);
  await page.mouse.move(b.x + b.width - 3, b.cy, { steps: 14 });
  await page.mouse.down();
  await page.mouse.move(b.x + b.width + 60, b.cy, { steps: 20 });
  await page.mouse.up();
  await sleep(400);
  await press(slide);
  const panel = page.getByRole("complementary", { name: "Properties" });
  const bounce = panel.getByLabel("Bounce");
  await bounce.click();
  await bounce.pressSequentially("0.5", { delay: 60 });
  await bounce.press("Enter");
  await sleep(500);
  await shot("m6-4-block-properties");
  await press(timeline.getByRole("button", { name: "Go to start" }));
  await play();
  await played();
  await sleep(400);

  // --- record: a pose at the playhead ----------------------------------------------------------------------
  await press(timeline.getByRole("button", { name: "Record" }));
  await scrub(3, 1.5, 40);
  const canvas = await middle(page.locator("canvas"));
  const sub = await page.evaluate((id) => window.__klein.screenRect(id), made.$sub as string);
  if (!sub) throw new Error("no subtitle");
  const zoom = await page.evaluate(() => window.__klein.view.zoom);
  await page.mouse.move(canvas.x + sub.x + sub.w / 2, canvas.y + sub.y + sub.h / 2, { steps: 20 });
  await page.mouse.down();
  await page.mouse.move(canvas.x + sub.x + sub.w / 2 + 420 * zoom, canvas.y + sub.y + sub.h / 2, {
    steps: 30,
  });
  await sleep(300);
  await page.mouse.up();
  await sleep(500);
  await shot("m6-5-record");
  await press(timeline.getByRole("button", { name: "Record" }));
  await scrub(1.5, 0.2, 50);
  await scrub(0.2, 1.5, 50);
  await sleep(300);

  // --- the agent staggers the list in, in one batch, and checks its work with a filmstrip ------------------
  await agent.apply(
    doc,
    "Stagger the features in",
    FEATURES.flatMap((_, i) => {
      const where = { parent: made.$scene };
      const time = { t0: 0.8 + i * 0.12, t1: 0.8 + i * 0.12 + 0.6, ease: spring(0.2) };
      const target = made[`$item${i}`];
      return [
        {
          op: "create",
          kind: "block",
          name: "Fade in",
          at: where,
          props: { target, prop: "opacity", from: 0, to: 1, ...time },
        },
        {
          op: "create",
          kind: "block",
          name: "Rise",
          at: where,
          props: { target, prop: "y", from: 28, to: 0, ...time },
        },
      ];
    }),
  );
  await sleep(1400);
  await shot("m6-6-agent-stagger");
  const strip = await agent.raw("klein_render_filmstrip", { doc, scene: made.$scene, frames: 8, columns: 4 });
  const image = strip.content.find((c: { type: string }) => c.type === "image");
  writeFileSync(`${out}/m6-7-filmstrip.png`, Buffer.from(image.data, "base64"));
  console.log(`the agent's filmstrip: ${JSON.stringify(strip.structuredContent)}`);

  // --- and it plays ----------------------------------------------------------------------------------------
  await page.locator("canvas").click({ position: { x: 20, y: 20 } }); // nothing selected: the scene alone
  await press(timeline.getByRole("button", { name: "Go to start" }));
  await play();
  await page.waitForFunction(() => window.__klein.t >= 1.2);
  await shot("m6-8-playing-stagger");
  await played();
  await sleep(600);
  await press(timeline.getByRole("button", { name: "Loop" }));
  await play();
  await sleep(4200); // once round and into the second pass
  await press(timeline.getByRole("button", { name: "Pause" }));
  await sleep(400);

  // --- dark, from the palette ------------------------------------------------------------------------------
  await page.keyboard.press("Control+k");
  await sleep(300);
  await page.keyboard.type("dark", { delay: 80 });
  await sleep(400);
  await page.keyboard.press("Enter");
  await sleep(600);
  await scrub(1.5, 1.2, 20);
  await sleep(500);
  await shot("m6-9-dark");
  await sleep(600);

  await context.close(); // finishes the video
  const video = readdirSync(videos).find((f) => f.endsWith(".webm"));
  if (video) cpSync(join(videos, video), `${out}/m6-motion.webm`);
} finally {
  await browser.close();
  await klein.stop();
  rmSync(videos, { recursive: true, force: true });
}
