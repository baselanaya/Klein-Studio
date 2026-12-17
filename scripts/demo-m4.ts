// The M4 acceptance demo: a person designs a small card by hand (a scripted pointer and keyboard in real
// Chrome) while an agent builds a frame beside it over MCP. Scripted so it can be re-run: it starts its own
// daemon in a temp dir and stops everything it started.
//
//   npm run build && node scripts/demo-m4.ts     writes docs/demo/m4-*.png and docs/demo/m4-editing.webm
import { cpSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { painted, startKlein } from "../e2e/harness.ts";

const out = "docs/demo";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const solid = (color: string) => [{ kind: "solid", color }];

const klein = await startKlein();
const videos = mkdtempSync(join(tmpdir(), "klein-demo-video-"));
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"],
});
try {
  const agent = await klein.agent("claude-code");
  const doc = "tide-card.klein";
  const { page: p1 } = await agent.call("klein_create_document", { doc, name: "Tide card" });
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
    dot.setAttribute("popover", "manual"); // the top layer, so it shows over the colour picker too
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
  const box = await page.locator("canvas").boundingBox();
  if (!box) throw new Error("no canvas");
  const move = (x: number, y: number, steps = 18) => page.mouse.move(box.x + x, box.y + y, { steps });
  /** A drag across the canvas at a hand's pace. `during` runs with the pointer still down. */
  const drag = async (from: [number, number], to: [number, number], during?: () => Promise<unknown>) => {
    await move(...from);
    await page.mouse.down();
    await move(...to, 28);
    await sleep(250);
    await during?.();
    await page.mouse.up();
    await sleep(350);
  };
  const tool = async (key: string) => {
    await page.locator("canvas").focus();
    await page.keyboard.press(key);
    await sleep(250);
  };
  const field = async (label: string, value: string) => {
    const f = page.getByRole("complementary", { name: "Properties" }).getByLabel(label, { exact: true });
    await f.click();
    await f.pressSequentially(value, { delay: 45 });
    await f.press("Enter");
    await sleep(300);
  };
  const click = async (x: number, y: number, shift = false) => {
    await move(x, y);
    if (shift) await page.keyboard.down("Shift");
    await page.mouse.down();
    await page.mouse.up();
    if (shift) await page.keyboard.up("Shift");
    await sleep(300);
  };

  // --- the agent, elsewhere on the page, at its own pace --------------------------------------------------
  const agentWork = (async () => {
    await sleep(2500);
    const made = await agent.apply(doc, "Add forecast panel", [
      {
        op: "create",
        ref: "$f",
        kind: "frame",
        name: "Forecast",
        at: { parent: p1 },
        props: {
          x: 500,
          y: 150,
          w: 340,
          h: "hug",
          layout: "column",
          gap: 10,
          padding: [20, 20, 20, 20],
          radius: 24,
          fills: solid("#FFFFFF"),
        },
      },
      {
        op: "create",
        kind: "text",
        name: "Heading",
        at: { parent: "$f" },
        props: { content: "This week", size: 20, weight: 700, fills: solid("#14161A") },
      },
    ]);
    const f = made.refs.$f;
    const days: [string, string, string][] = [
      ["Mon", "06:42", "#EAF4EF"],
      ["Tue", "07:31", "#EAF4EF"],
      ["Wed", "08:19", "#EAF4EF"],
      ["Thu", "09:06", "#FDF1D6"],
    ];
    for (const [day, time, tint] of days) {
      await sleep(2600);
      await agent.apply(doc, `Add ${day}`, [
        {
          op: "create",
          ref: "$row",
          kind: "frame",
          name: day,
          at: { parent: f },
          props: {
            w: "fill",
            h: "hug",
            layout: "row",
            mainAlign: "space-between",
            crossAlign: "center",
            padding: [12, 14, 12, 14],
            radius: 12,
            fills: solid(tint),
          },
        },
        {
          op: "create",
          kind: "text",
          name: "Day",
          at: { parent: "$row" },
          props: { content: day, size: 14, weight: 600, fills: solid("#10362F") },
        },
        {
          op: "create",
          kind: "text",
          name: "High tide",
          at: { parent: "$row" },
          props: { content: `High ${time}`, size: 14, fills: solid("#3B5B50") },
        },
      ]);
    }
    await sleep(2600);
    await agent.apply(doc, "Soften the panel", [
      { op: "set", id: f, props: { shadows: [{ x: 0, y: 12, blur: 32, color: "#10362F26" }] } },
    ]);
  })();

  // --- the person: a card, by hand ------------------------------------------------------------------------
  await sleep(600);
  await tool("f");
  await drag([70, 150], [410, 590], () => shot("m4-1-draw-frame"));
  await field("Corner radius", "28");
  await field("Fill hex", "10362F");

  await tool("r"); // the sun band
  await drag([94, 174], [386, 330]);
  await field("Corner radius", "18");
  await field("Fill hex", "F2B84B");

  await tool("t");
  await click(94, 356);
  const content = page.getByLabel("Content");
  await content.click();
  await content.press("Control+a");
  await content.pressSequentially("Daily tide", { delay: 55 });
  await field("Font size", "30");
  await page.getByLabel("Weight").selectOption("700");
  await field("Fill hex", "EAF4EF");

  await tool("t");
  await click(94, 404);
  await content.click();
  await content.press("Control+a");
  await content.pressSequentially("High 06:42  ·  Low 12:55", { delay: 35 });
  await field("Fill hex", "9DBDB1");

  await tool("o"); // a moon
  await drag([318, 500], [378, 560]);
  await field("Fill hex", "EAF4EF");

  await tool("r"); // a tag, to be turned
  await drag([94, 510], [214, 546]);
  await field("Corner radius", "18");
  await field("Fill hex", "F2B84B");

  // several at once: the band, then Shift and the moon
  await click(240, 250);
  await click(348, 530, true);
  await sleep(300);
  await shot("m4-2-multi-select");
  await page.keyboard.press("Escape");

  // turn the tag from just outside its corner; Shift lands on 15 degrees
  await click(154, 528);
  const ne = await page.evaluate(() => window.__klein.handles.find((h) => h.handle === "ne"));
  if (!ne) throw new Error("no handle");
  await page.keyboard.down("Shift");
  await drag([ne.x + 13, ne.y - 13], [ne.x + 4, ne.y - 62], () => shot("m4-3-rotate"));
  await page.keyboard.up("Shift");

  // the band's colour, in the picker
  await click(240, 250);
  await page.getByRole("button", { name: "Fill colour" }).click();
  const area = await page.getByRole("slider", { name: "Saturation and brightness" }).boundingBox();
  if (!area) throw new Error("no picker");
  await sleep(500);
  await page.mouse.move(area.x + area.width * 0.72, area.y + area.height * 0.05, { steps: 12 });
  await page.mouse.down();
  await page.mouse.move(area.x + area.width * 0.6, area.y + area.height * 0.12, { steps: 20 });
  await sleep(300);
  await shot("m4-4-picker");
  await page.mouse.up();
  await sleep(400);
  await page.keyboard.press("Escape");
  await sleep(300);

  // the layers list: the moon goes under the band's row
  const rowBox = async (name: string) => {
    const b = await page.getByRole("treeitem", { name }).first().boundingBox();
    if (!b) throw new Error(`no row ${name}`);
    return b;
  };
  const [from, to] = [await rowBox("Ellipse 1"), await rowBox("Text")];
  await page.mouse.move(from.x + 90, from.y + 14, { steps: 14 });
  await page.mouse.down();
  await page.mouse.move(to.x + 90, to.y + 5, { steps: 22 });
  await sleep(350);
  await shot("m4-5-layers-drag");
  await page.mouse.up();
  await sleep(500);

  await agentWork;
  await sleep(900);
  // dark, pinned from the View menu, with the card selected
  await click(240, 250);
  await page.keyboard.press("Escape"); // out to the card's frame
  await page.getByRole("button", { name: /^View/ }).click();
  await page.getByRole("menuitemradio", { name: "Dark" }).click();
  await sleep(700);
  await shot("m4-6-dark");
  await sleep(600);

  await context.close(); // finishes the video
  const video = readdirSync(videos).find((f) => f.endsWith(".webm"));
  if (video) cpSync(join(videos, video), `${out}/m4-editing.webm`);
} finally {
  await browser.close();
  await klein.stop();
  rmSync(videos, { recursive: true, force: true });
}
