// M16: the side panels and the timeline resize and fold, from the pointer and the keyboard; the layout is kept in
// editor.json and survives a reload; the Design, Motion and Review presets apply from the palette and Settings.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { CANVAS_MIN, presets } from "@klein/tokens";
import { expect, type Page, test } from "@playwright/test";
import { type Klein, ready, startKlein } from "./harness.ts";

let klein: Klein;
let problems: string[];
const doc = "hello.klein";
test.beforeEach(async ({ page }) => {
  klein = await startKlein(`fixtures/${doc}`);
  problems = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(String(e)));
  const agent = await klein.agent("claude-code");
  // a scene, so the timeline is there to resize
  await agent.apply(doc, "A scene", [
    {
      op: "create",
      kind: "scene",
      name: "Launch",
      at: { parent: "doc" },
      props: { w: 640, h: 360, duration: 1, fps: 30 },
    },
  ]);
  await page.goto(await agent.open(doc));
  await page.waitForFunction(ready);
});
test.afterEach(async () => {
  await klein.stop();
  expect(problems).toEqual([]);
});

const layers = (page: Page) => page.getByRole("complementary", { name: "Layers" });
const properties = (page: Page) => page.getByRole("complementary", { name: "Properties" });
const EDGES = { Layers: "Left", Properties: "Right", Timeline: "Bottom" };
const split = (page: Page, name: keyof typeof EDGES) =>
  page.getByRole("separator", { name: `${EDGES[name]} panel edge` });
const width = async (page: Page, name: "Layers" | "Properties") =>
  (await page.getByRole("complementary", { name }).boundingBox())?.width;
const timelineHeight = async (page: Page) =>
  (await page.getByRole("region", { name: "Timeline" }).boundingBox())?.height;
const saved = () => {
  const file = join(klein.run, "config", "editor.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).layout : undefined;
};
const toScene = (page: Page) =>
  page
    .getByRole("navigation", { name: "Pages" })
    .getByRole("button", { name: /Launch/ })
    .click();
const palette = async (page: Page, command: string) => {
  await page.locator("canvas").press("Control+k");
  await page.getByRole("dialog", { name: "Command palette" }).getByRole("combobox").fill(command);
  await page.keyboard.press("Enter");
};

test("the default is the Design layout, and nothing is written until the person changes it", async ({
  page,
}) => {
  expect(await width(page, "Layers")).toBe(presets.design.left.size);
  expect(await width(page, "Properties")).toBe(presets.design.right.size);
  await expect(split(page, "Layers")).toHaveAttribute("aria-valuenow", "248");
  expect(saved()).toBeUndefined();
});

test("a dragged panel and a folded one survive a reload; axe finds nothing", async ({ page }) => {
  const edge = await split(page, "Layers").boundingBox();
  if (!edge) throw new Error("no layers edge");
  const x = edge.x + edge.width / 2;
  const y = edge.y + 200;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(x + i * 10, y);
  expect(await width(page, "Layers")).toBe(348); // drawn as it goes
  expect(saved()).toBeUndefined(); // kept once, when the pointer lets go
  await page.mouse.up();
  // the properties fold from their edge, with the keyboard
  await split(page, "Properties").focus();
  await page.keyboard.press("Enter");
  await expect(properties(page)).toBeHidden();
  await expect(split(page, "Properties")).toHaveAttribute("aria-valuenow", "0");
  await expect(split(page, "Properties")).toHaveAttribute("aria-valuetext", "Properties folded away");
  await expect.poll(saved).toEqual({
    ...presets.design,
    left: { size: 348, collapsed: false },
    right: { size: 264, collapsed: true },
  });
  expect(
    (await new AxeBuilder({ page }).analyze()).violations.map(
      (v) => `${v.id}: ${v.help} ${v.nodes.map((n) => n.target.join(" ")).join("; ")}`,
    ),
  ).toEqual([]);

  await page.reload();
  await page.waitForFunction(ready);
  expect(await width(page, "Layers")).toBe(348);
  await expect(properties(page)).toBeHidden();
  // and back: a double click on the folded edge opens the properties as they were
  await split(page, "Properties").dblclick();
  await expect(properties(page)).toBeVisible();
  expect(await width(page, "Properties")).toBe(264);
});

test("the keyboard resizes a splitter within its limits", async ({ page }) => {
  await toScene(page);
  const tl = split(page, "Timeline");
  await expect(tl).toHaveAttribute("aria-orientation", "horizontal");
  await tl.focus();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  expect(await timelineHeight(page)).toBe(208 + 32);
  await page.keyboard.press("Shift+ArrowDown");
  expect(await timelineHeight(page)).toBe(208 + 32 - 64);
  await page.keyboard.press("Home");
  await expect(tl).toHaveAttribute("aria-valuenow", "120");
  await page.keyboard.press("End");
  await expect(tl).toHaveAttribute("aria-valuenow", "640");
  expect(await timelineHeight(page)).toBe(640);
  // in a shorter window the canvas keeps its least height
  await page.setViewportSize({ width: 1440, height: 700 });
  await expect.poll(() => timelineHeight(page)).toBe(700 - 80 - CANVAS_MIN.h);
  await page.keyboard.press("Enter");
  expect(await timelineHeight(page)).toBe(37); // the head stays, with play and the time
  await expect(
    page.getByRole("region", { name: "Timeline" }).getByRole("button", { name: /Play/ }),
  ).toBeVisible();

  const left = split(page, "Layers");
  await left.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(left).toHaveAttribute("aria-valuenow", "232");
  for (let i = 0; i < 10; i++) await page.keyboard.press("Shift+ArrowLeft");
  await expect(left).toHaveAttribute("aria-valuenow", "180");
  // the right one grows towards the canvas
  const right = split(page, "Properties");
  await right.focus();
  await page.keyboard.press("ArrowLeft");
  expect(await width(page, "Properties")).toBe(280);
});

test("a preset applies from the palette and from Settings, which shows the one in use", async ({ page }) => {
  await toScene(page);
  await palette(page, "Layout: Motion");
  await expect.poll(() => width(page, "Layers")).toBe(presets.motion.left.size);
  await expect.poll(() => timelineHeight(page)).toBe(presets.motion.timeline.size);

  await palette(page, "settings");
  const dialog = page.getByRole("dialog", { name: "Settings" });
  const group = dialog.getByRole("radiogroup", { name: "Layout" });
  await expect(group.getByRole("radio", { name: "Motion" })).toHaveAttribute("aria-checked", "true");
  await group.getByRole("radio", { name: "Review" }).click();
  await page.keyboard.press("Escape");
  await expect(layers(page)).toBeHidden();
  await expect.poll(() => width(page, "Properties")).toBe(presets.review.right.size);
  await expect.poll(() => timelineHeight(page)).toBe(37);
  await expect.poll(saved).toEqual(presets.review);
  await page.reload();
  await page.waitForFunction(ready);
  await expect(layers(page)).toBeHidden();
});

test("a narrow window keeps the canvas, and the panels come back when it widens", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  await expect.poll(async () => (await page.locator(".ed-canvas").boundingBox())?.width).toBe(CANVAS_MIN.w);
  // the properties give way to their least, then the layers
  expect(await width(page, "Properties")).toBe(240);
  expect(await width(page, "Layers")).toBe(800 - 240 - CANVAS_MIN.w);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect.poll(() => width(page, "Properties")).toBe(264);
  expect(saved()).toBeUndefined(); // a window's size changes nothing that is kept
});
