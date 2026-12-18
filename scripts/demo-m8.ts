// The M8 acceptance demo: an agent puts the M7 tide-table screen on a phone with a two-shot camera move and an
// M6 title card that springs in over it; the person opens the export dialog, exports 1080p60 on this computer
// (the daemon's headless Chrome paints, klein-encode encodes with NVENC or x264) and watches the gold progress.
// Scripted so it can be re-run: its own daemon in a temp dir, and everything it started is stopped.
//
//   npm run build && cargo build --release && node scripts/demo-m8.ts
//   writes docs/demo/m8-*.png and docs/demo/m8-export.mp4
import { copyFileSync } from "node:fs";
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
const spring = (bounce = 0) => ({ spring: { bounce } });

const klein = await startKlein();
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

  // the M6 title card, over the stage: it fades and springs up as the camera starts to move
  const card = (name: string, content: string, y: number, size: number, weight: number, color: string) => ({
    op: "create",
    ref: `$${name}`,
    kind: "text",
    name,
    at: { parent: scene },
    props: { content, x: 72, y, size, weight, fills: solid(color), opacity: 0 },
  });
  const rise = (target: string, from: number, to: number, t0: number) => [
    {
      op: "create",
      kind: "block",
      name: "Fade in",
      at: { parent: scene },
      props: { target, prop: "opacity", from: 0, to: 1, t0, t1: t0 + 0.7, ease: spring() },
    },
    {
      op: "create",
      kind: "block",
      name: "Rise",
      at: { parent: scene },
      props: { target, prop: "y", from, to, t0, t1: t0 + 0.7, ease: spring(0.3) },
    },
  ];
  await agent.apply(doc, "Title card over the phone", [
    card("Title", "Tide tables", 520, 64, 700, "#F4F4F5"),
    card("Subtitle", "Know when the water turns.", 610, 24, 400, "#B3B7BF"),
    ...rise("$Title", 560, 520, 0.4),
    ...rise("$Subtitle", 650, 610, 0.55),
  ]);

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await page.goto(await agent.open(doc));
  await page.waitForFunction(painted);
  await page
    .getByRole("navigation", { name: "Pages" })
    .getByRole("button", { name: /On a phone/ })
    .click();
  await page.waitForFunction(() => window.__klein.scene !== null && window.__klein.stage.renders > 0);
  const ruler = page.getByRole("region", { name: "Timeline" }).getByRole("slider", { name: "Playhead" });
  await ruler.fill("150"); // 2.5 s: the title is in, the camera on its way
  await sleep(900);
  await page.getByRole("button", { name: "Export" }).click();
  const dialog = page.getByRole("dialog", { name: "Export video" });
  await dialog.getByLabel("Size").selectOption({ label: "1920 × 1080" });
  await dialog.getByLabel("Save as").fill("tide-tables.mp4");
  await sleep(400);
  await page.screenshot({ path: `${out}/m8-1-export-dialog.png` });
  await dialog.getByRole("button", { name: "Export", exact: true }).click();
  await page.waitForFunction(() => Number(document.querySelector("progress")?.value) > 150, undefined, {
    timeout: 60_000,
  });
  await page.screenshot({ path: `${out}/m8-2-progress.png` });
  await dialog.getByRole("status").filter({ hasText: "Saved" }).waitFor({ timeout: 120_000 });
  await sleep(300);
  await page.screenshot({ path: `${out}/m8-3-done.png` });
  console.log(await dialog.innerText());
  copyFileSync(`${klein.root}/klein-out/tide-tables.mp4`, `${out}/m8-export.mp4`);
} finally {
  await browser.close();
  await klein.stop();
}
