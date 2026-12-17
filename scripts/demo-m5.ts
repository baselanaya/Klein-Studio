// The M5 acceptance demo: a person types, snaps, lays out and reviews what an agent did (a scripted pointer and
// keyboard in real Chrome), and refuses a destructive change. Scripted so it can be re-run: it starts its own
// daemon in a temp dir and stops everything it started.
//
//   npm run build && node scripts/demo-m5.ts     writes docs/demo/m5-*.png and docs/demo/m5-review.webm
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
  const doc = "weekend-trip.klein";
  const { page: p1 } = await agent.call("klein_create_document", { doc, name: "Weekend trip" });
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
  const canvas = page.locator("canvas");
  const box = await canvas.boundingBox();
  if (!box) throw new Error("no canvas");
  const move = (x: number, y: number, steps = 18) => page.mouse.move(box.x + x, box.y + y, { steps });
  /** A drag across the canvas at a hand's pace. `during` runs with the pointer still down. */
  const drag = async (from: [number, number], to: [number, number], during?: () => Promise<unknown>) => {
    await move(...from);
    await page.mouse.down();
    await move(...to, 28);
    await sleep(300);
    await during?.();
    await page.mouse.up();
    await sleep(350);
  };
  const tool = async (key: string) => {
    await canvas.focus();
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
  const lane = page.getByLabel("Agent lane");
  const chip = (name: RegExp) => lane.getByRole("button", { name });

  // --- the agent builds a card beside the person's work, at its own pace -----------------------------------
  const agentWork = (async () => {
    await sleep(1800);
    const made = await agent.apply(doc, "Add packing card", [
      {
        op: "create",
        ref: "$f",
        kind: "frame",
        name: "Packing",
        at: { parent: p1 },
        props: {
          x: 520,
          y: 150,
          w: 320,
          h: "hug",
          layout: "column",
          gap: 12,
          padding: [22, 22, 22, 22],
          radius: 16,
          fills: solid("#FFFFFF"),
        },
      },
      {
        op: "create",
        kind: "text",
        name: "Heading",
        at: { parent: "$f" },
        props: { content: "Packing list", size: 20, weight: 700, fills: solid("#14161A") },
      },
    ]);
    await sleep(2400);
    await agent.apply(
      doc,
      "Add items",
      ["Rain jacket", "Trail map", "Water bottle"].map((content) => ({
        op: "create",
        kind: "text",
        name: content,
        at: { parent: made.refs.$f },
        props: { content, size: 15, fills: solid("#4A505C") },
      })),
    );
    await sleep(2400);
    await agent.apply(doc, "Restyle card", [
      { op: "set", id: made.refs.$f, props: { x: 540, radius: 28, fills: solid("#FFE9B8") } },
    ]);
    return made.refs.$f as string;
  })();

  // --- the person types on the canvas ---------------------------------------------------------------------
  await sleep(600);
  await tool("t");
  await click(90, 150);
  await page.keyboard.type("Weekend trip", { delay: 70 });
  await sleep(300);
  await shot("m5-1-typing");
  await page.keyboard.press("Escape");
  await field("Font size", "30");
  await page.getByLabel("Weight").selectOption("700");
  await field("Fill hex", "2F6F5E"); // reads on the light canvas and the dark one
  await sleep(300);

  // --- two blocks; the second is pulled level with the first: a guide shows where it lands ----------------
  await tool("r");
  await drag([90, 220], [250, 300]);
  await field("Corner radius", "14");
  await field("Fill hex", "2F6F5E");
  await tool("r");
  await drag([300, 240], [400, 296]);
  await field("Corner radius", "14");
  await field("Fill hex", "F2B84B");
  await drag([350, 268], [351, 251], () => shot("m5-2-snap"));

  // --- both selected: the command palette knows what can be done with them --------------------------------
  await click(170, 260);
  await click(350, 250, true);
  await page.keyboard.press("Control+k");
  await sleep(400);
  await page.keyboard.type("align", { delay: 80 });
  await sleep(500);
  await shot("m5-4-palette");
  await page.keyboard.press("Escape");
  await sleep(300);

  // --- wrapped in auto layout; the panel sets the gap -----------------------------------------------------
  await canvas.press("Shift+A");
  await sleep(500);
  await field("Gap", "20");
  await field("Padding left", "12");
  await sleep(300);
  await shot("m5-3-auto-layout");

  // --- review: the person moves the agent's card, then takes its restyle back -----------------------------
  const card = await agentWork;
  await sleep(700);
  const r = await page.evaluate((id) => window.__klein.screenRect(id), card);
  if (!r) throw new Error("no card");
  await click(r.x + 10, r.y - 10); // by its name
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("Shift+ArrowRight");
    await sleep(160);
  }
  await sleep(500);
  await chip(/Restyle card/).click();
  await sleep(500);
  await page.getByRole("menuitem", { name: /^Revert/ }).click();
  await sleep(900);
  await chip(/Restyle card/).click(); // what it kept, and why
  await move(700, 560); // off the chip, so its label reads
  await sleep(500);
  await shot("m5-5-reverted");
  await page.keyboard.press("Escape");
  await sleep(300);
  await chip(/Add packing card/).press("Enter"); // accepted
  await sleep(400);
  await chip(/Add items/).press("b"); // the document before it
  await sleep(900);
  await shot("m5-6-before");
  await chip(/Add items/).press("b");
  await sleep(500);

  // --- the agent asks to delete a page; the person says no ------------------------------------------------
  const made = await agent.apply(doc, "Add scratch page", [
    { op: "create", ref: "$p", kind: "page", name: "Scratch", at: { parent: "doc" } },
    { op: "create", kind: "rect", name: "Note", at: { parent: "$p" } },
  ]);
  const asked = agent.apply(doc, "Tidy up", [{ op: "delete", id: made.refs.$p }]).then(
    () => "applied",
    (e: Error) => e.message,
  );
  const prompt = page.getByRole("dialog", { name: /Allow/ });
  await prompt.waitFor();
  await sleep(900);
  await shot("m5-7-approval");
  const deny = await prompt.getByRole("button", { name: "Deny" }).boundingBox();
  if (deny) await page.mouse.move(deny.x + deny.width / 2, deny.y + deny.height / 2, { steps: 20 });
  await sleep(300);
  await prompt.getByRole("button", { name: "Deny" }).click();
  console.log(`the agent was told: ${(await asked).slice(0, 160)}`);
  await sleep(600);

  // --- dark, from the palette -----------------------------------------------------------------------------
  await page.keyboard.press("Control+k");
  await sleep(300);
  await page.keyboard.type("dark", { delay: 80 });
  await sleep(400);
  await page.keyboard.press("Enter");
  await sleep(900);
  await shot("m5-8-dark");
  await sleep(600);

  await context.close(); // finishes the video
  const video = readdirSync(videos).find((f) => f.endsWith(".webm"));
  if (video) cpSync(join(videos, video), `${out}/m5-review.webm`);
} finally {
  await browser.close();
  await klein.stop();
  rmSync(videos, { recursive: true, force: true });
}
