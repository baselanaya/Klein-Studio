// The M7 acceptance demo: an agent designs a phone screen, puts it on a procedural phone on a stage and asks
// Klein for two camera shots; the person looks at it in the editor, a colour change on the page shows on the
// phone at once, the camera move plays, and a still is painted by the daemon with the editor closed. A scripted
// pointer and keyboard in real Chrome. Scripted so it can be re-run: it starts its own daemon in a temp dir and
// stops everything it started (the daemon takes its headless Chrome with it).
//
//   npm run build && node scripts/demo-m7.ts     writes docs/demo/m7-*.png and docs/demo/m7-stage.webm
import { cpSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { painted, startKlein } from "../e2e/harness.ts";

const out = "docs/demo";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const solid = (color: string) => [{ kind: "solid", color }];
const text = (name: string, content: string, props: Record<string, unknown>) => ({
  op: "create",
  kind: "text",
  name,
  at: { parent: "$app" },
  props: { content, fills: solid("#1D1B18"), ...props },
});

const klein = await startKlein();
const videos = mkdtempSync(join(tmpdir(), "klein-demo-video-"));
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--use-angle=vulkan", "--ignore-gpu-blocklist", "--enable-gpu"],
});
try {
  const agent = await klein.agent("claude-code");
  const doc = "tide-tables.klein";
  await agent.call("klein_create_document", { doc, name: "Tide tables" });
  const hours = ["06:10", "12:24", "18:41", "00:55"];
  const made = (
    await agent.apply(doc, "Tide screen on a phone", [
      {
        op: "create",
        ref: "$app",
        kind: "frame",
        name: "Today",
        at: { parent: "p1" },
        props: { x: 0, y: 0, w: 390, h: 844, fills: solid("#F3EFE6"), clip: true },
      },
      text("Place", "Porthleven", { x: 28, y: 76, size: 17, weight: 600, fills: solid("#6B655B") }),
      text("Day", "Thursday, high water", { x: 28, y: 104, size: 30, weight: 700 }),
      text("Height", "4.8 m", { x: 24, y: 178, size: 96, weight: 700 }),
      text("When", "at 12:24, rising for 2 h 10 min", { x: 28, y: 300, size: 17, fills: solid("#4A453D") }),
      {
        op: "create",
        kind: "rect",
        name: "Rule",
        at: { parent: "$app" },
        props: { x: 28, y: 360, w: 334, h: 1, fills: solid("#D8D1C3") },
      },
      ...hours.flatMap((h, i) => [
        text(`Tide ${i + 1}`, i % 2 ? "Low" : "High", { x: 28, y: 392 + i * 64, size: 20, weight: 600 }),
        text(`Time ${i + 1}`, h, {
          x: 250,
          y: 392 + i * 64,
          size: 20,
          font: "Commit Mono",
          fills: solid("#4A453D"),
        }),
      ]),
      {
        op: "create",
        ref: "$button",
        kind: "rect",
        name: "Button",
        at: { parent: "$app" },
        props: { x: 28, y: 716, w: 334, h: 60, radius: 16, fills: solid("#1F3FBF") },
      },
      text("Button label", "Remind me before it turns", {
        x: 64,
        y: 734,
        size: 19,
        weight: 600,
        fills: solid("#FFFFFF"),
      }),
      {
        op: "create",
        ref: "$scene",
        kind: "scene",
        name: "On a phone",
        at: { parent: "doc" },
        props: { w: 1280, h: 720, duration: 5, fps: 60, background: "#0D0E11" },
      },
      { op: "create", ref: "$stage", kind: "stage", at: { parent: "$scene" }, props: { bloom: 0.15 } },
      {
        op: "create",
        ref: "$camera",
        kind: "camera",
        name: "Camera",
        at: { parent: "$stage" },
        props: { position: [0, 0, 60], fov: 30 },
      },
      {
        op: "create",
        ref: "$phone",
        kind: "device",
        name: "Phone",
        at: { parent: "$stage" },
        props: { model: "phone", screen: "$app", finish: "graphite" },
      },
    ])
  ).refs as Record<string, string>;
  const scene = made.$scene as string;
  // two shots from Klein's own framing, joined by two blocks: pose to pose
  const shot = async (view: string, fill: number) =>
    (await agent.call("klein_render_image", { doc, target: made.$phone, suggest_camera: fill })).cameras[
      view
    ];
  const [hero, front] = [await shot("hero-left", 0.72), await shot("front", 0.86)];
  const move = (prop: string, from: unknown, to: unknown, t0: number, t1: number) => ({
    op: "create",
    kind: "block",
    name: `Camera ${prop}`,
    at: { parent: scene },
    props: { target: made.$camera, prop, from, to, t0, t1, ease: { spring: { bounce: 0 } } },
  });
  await agent.apply(doc, "Two-shot camera move", [
    { op: "set", id: made.$camera, props: hero },
    move("position", hero.position, front.position, 1, 3.6),
    move("lookAt", hero.lookAt, front.lookAt, 1, 3.6),
  ]);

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
    dot.setAttribute("popover", "manual");
    document.body.append(dot);
    dot.showPopover();
    Object.assign(dot.style, { inset: "auto", padding: "0" });
    window.addEventListener(
      "pointermove",
      (e) => Object.assign(dot.style, { left: `${e.clientX}px`, top: `${e.clientY}px` }),
      true,
    );
  });
  const capture = (name: string) => page.screenshot({ path: `${out}/${name}.png` });
  const press = async (of: ReturnType<typeof page.locator>) => {
    const b = await of.boundingBox();
    if (!b) throw new Error("not on screen");
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 18 });
    await sleep(150);
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  };
  const timeline = page.getByRole("region", { name: "Timeline" });
  const ruler = timeline.getByRole("slider", { name: "Playhead" });

  await sleep(800);
  await capture("m7-1-page");
  await press(page.getByRole("navigation", { name: "Pages" }).getByRole("button", { name: /On a phone/ }));
  await page.waitForFunction(() => window.__klein.scene !== null && window.__klein.stage.renders > 0);
  await sleep(900);
  await capture("m7-2-stage");

  // the button changes colour on the page; the phone shows it at once, nothing exported
  await agent.apply(doc, "Button goes warm", [
    { op: "set", id: made.$button, props: { fills: solid("#C2412D") } },
  ]);
  await sleep(900);
  await capture("m7-3-recoloured");

  // the camera, selected: its poses and the panel
  await press(page.getByRole("treeitem", { name: "stage" }));
  await page.keyboard.press("ArrowRight");
  await press(page.getByRole("treeitem", { name: "Camera" }));
  await ruler.fill("120"); // 2 s: half-way between the shots
  await sleep(700);
  await capture("m7-4-camera");

  // the move, played
  await ruler.fill("0");
  await page.keyboard.press("Escape");
  await sleep(500);
  await press(timeline.getByRole("button", { name: "Play" }));
  await page.waitForFunction(() => !window.__klein.playing, undefined, { timeout: 20_000 });
  await sleep(600);
  await capture("m7-5-second-shot");
  await context.close(); // finishes the video
  const video = readdirSync(videos).find((f) => f.endsWith(".webm"));
  if (video) cpSync(join(videos, video), `${out}/m7-stage.webm`);

  // the editor is closed: the daemon's own headless Chrome paints the still
  const still = async (t: number, name: string) => {
    const r = await agent.raw("klein_render_image", { doc, target: scene, t, max_px: 1920 });
    if (r.isError) throw new Error(r.content[0]?.text);
    const image = r.content.find((c: { type: string }) => c.type === "image");
    writeFileSync(`${out}/${name}.png`, Buffer.from(image.data, "base64"));
  };
  await still(0, "m7-6-still-first-shot");
  await still(5, "m7-7-still-second-shot");
} finally {
  await browser.close();
  await klein.stop();
  rmSync(videos, { recursive: true, force: true });
}
