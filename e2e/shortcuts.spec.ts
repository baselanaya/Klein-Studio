// M16: a person's own keys. Rebound in Settings, kept in editor.json as differences, used after a reload; a key
// another command has, or one the editor needs to move around, is refused with a reason.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Klein, painted, startKlein } from "./harness.ts";

let klein: Klein;
let problems: string[];
test.beforeEach(async ({ page }) => {
  klein = await startKlein("fixtures/blank.klein");
  problems = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(String(e)));
  const agent = await klein.agent("claude-code");
  await page.goto(await agent.open("blank.klein"));
  await page.waitForFunction(painted);
});
test.afterEach(async () => {
  await klein.stop();
  expect(problems).toEqual([]);
});

const openSettings = async (page: Page) => {
  await page.locator("canvas").press("Control+k");
  await page.getByRole("dialog", { name: "Command palette" }).getByRole("combobox").fill("settings");
  await page.keyboard.press("Enter");
  return page.getByRole("dialog", { name: "Settings" });
};
const tool = (page: Page, name: string) =>
  page.getByRole("toolbar", { name: "Tools" }).getByRole("button", { name });

test("a rebound key is used after a reload, and the old one no longer does it", async ({ page }) => {
  const dialog = await openSettings(page);
  const said = dialog.locator("output.st-said");
  // reached and started from the keyboard
  const rect = dialog.getByRole("button", { name: "Rectangle tool: R" });
  await rect.focus();
  await page.keyboard.press("Enter");
  await expect(said).toHaveText("Press the new key for Rectangle tool, or Escape.");
  await expect(dialog.getByRole("button", { name: "Rectangle tool: Press a key" })).toBeFocused();
  // Escape gives up, and the dialog stays open
  await page.keyboard.press("Escape");
  await expect(said).toHaveText("Cancelled. Rectangle tool keeps R.");
  await expect(dialog).toBeVisible();

  await rect.click();
  await page.keyboard.press("j");
  await expect(said).toHaveText("Rectangle tool: J.");
  await expect(dialog.getByRole("button", { name: "Rectangle tool: J" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Reset Rectangle tool" })).toBeVisible();
  const violations = (await new AxeBuilder({ page }).include(".st-dialog").analyze()).violations;
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  const file = join(klein.run, "config", "editor.json");
  await expect
    .poll(() => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null))
    .toEqual({ keys: { "tool-rect": "J" } });

  await page.reload();
  await page.waitForFunction(painted);
  const canvas = page.locator("canvas");
  await canvas.press("j");
  await expect(tool(page, "Rectangle")).toHaveAttribute("aria-pressed", "true");
  await expect(tool(page, "Rectangle")).toHaveAttribute("aria-keyshortcuts", "J");
  await canvas.press("Escape");
  await expect(tool(page, "Move")).toHaveAttribute("aria-pressed", "true");
  await canvas.press("r");
  await expect(tool(page, "Move")).toHaveAttribute("aria-pressed", "true");
  // the palette shows the new key
  await canvas.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox").fill("rectangle");
  await expect(palette.getByRole("option", { name: /Rectangle tool/ }).locator("kbd")).toHaveText(["J"]);
  await page.keyboard.press("Escape");
  await expect(palette).toBeHidden();
  await expect(canvas).toBeFocused();

  // and Reset puts it back
  await openSettings(page);
  await dialog.getByRole("button", { name: "Reset Rectangle tool" }).click();
  await expect(dialog.getByRole("button", { name: "Rectangle tool: R" })).toBeVisible();
  await expect.poll(() => JSON.parse(readFileSync(file, "utf8"))).toEqual({ keys: {} });
});

test("a key another command has, or one for moving around, is refused with the reason", async ({ page }) => {
  const dialog = await openSettings(page);
  const said = dialog.locator("output.st-said");
  await dialog.getByRole("button", { name: "Ellipse tool: O" }).click();
  await page.keyboard.press("v");
  await expect(said).toHaveText("V is already Move tool's. Press another key, or Escape.");
  await page.keyboard.press("Enter");
  await expect(said).toHaveText("Enter moves around the editor. Press another key, or Escape.");
  await page.keyboard.press("Escape");
  await expect(dialog.getByRole("button", { name: "Ellipse tool: O" })).toBeVisible();
  // the daemon refuses it too, whoever asks
  const r = await page.evaluate(async () => {
    const res = await fetch("/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keys: { "tool-ellipse": "V" } }),
    });
    return { status: res.status, text: await res.text() };
  });
  expect(r.status).toBe(400);
  problems = problems.filter((p) => !p.includes("status of 400")); // asked for, above
  expect(r.text).toContain("V is both Move tool and Ellipse tool");
  expect(existsSync(join(klein.run, "config", "editor.json"))).toBe(false);
});

test("the palette keeps the focus on Tab, and finds pages, export, settings, zoom to selection and the shortcuts", async ({
  page,
}) => {
  const agent = await klein.agent("claude-code");
  const made = await agent.apply("blank.klein", "Pages", [
    { op: "create", ref: "$a", kind: "page", name: "Second", at: { parent: "doc" } },
    {
      op: "create",
      ref: "$box",
      kind: "rect",
      name: "Box",
      at: { parent: "$a" },
      props: { x: 4000, y: 3000, w: 40, h: 40 },
    },
    { op: "create", kind: "rect", name: "Other", at: { parent: "$a" }, props: { w: 40, h: 40 } },
    {
      op: "create",
      kind: "scene",
      name: "Film",
      at: { parent: "doc" },
      props: { w: 320, h: 180, duration: 1 },
    },
  ]);
  const canvas = page.locator("canvas").first();
  const palette = page.getByRole("dialog", { name: "Command palette" });
  const input = palette.getByRole("combobox");
  const options = () => palette.getByRole("option").allInnerTexts();
  const run = async (words: string) => {
    await canvas.press("Control+k");
    await input.fill(words);
    await page.keyboard.press("Enter");
    await expect(palette).toBeHidden();
  };
  await canvas.press("Control+k");
  // Tab and Shift+Tab stay in the input: the palette has one stop
  for (const key of ["Tab", "Tab", "Shift+Tab"]) {
    await page.keyboard.press(key);
    await expect(input).toBeFocused();
  }
  await input.fill("page");
  expect((await options()).map((t) => t.split("\n")[0])).toEqual(
    expect.arrayContaining(["Go to page Second", "Go to page Film"]),
  );
  expect(await options()).not.toContain("Go to page Page 1"); // the one shown is not somewhere to go
  for (const [words, found] of [
    ["export", "Export…"],
    ["settings", "Settings…"],
    ["help", "Keyboard shortcuts"],
    ["shortcuts", "Keyboard shortcuts"],
  ] as const) {
    await input.fill(words);
    expect((await options()).map((t) => t.split("\n")[0])).toContain(found);
  }
  await input.fill("keyboard shortcuts");
  await expect(palette.getByRole("option", { name: /Keyboard shortcuts/ }).locator("kbd")).toHaveText(["?"]);
  await page.keyboard.press("Escape");

  // a page by its name
  await run("go to page second");
  const pages = page.getByRole("navigation", { name: "Pages" });
  await expect(pages.getByRole("button", { name: /Second/ })).toHaveAttribute("aria-current", "page");
  // zoom to selection: nothing to zoom to until something is selected, then the view closes in on it
  await canvas.press("Control+k");
  await input.fill("zoom to selection");
  await expect(palette.getByRole("option")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("treeitem", { name: "Box" }).press("Space");
  await run("zoom to selection");
  const box = () =>
    page.evaluate((id) => {
      const r = window.__klein.screenRect(id);
      const c = document.querySelector("canvas")?.getBoundingClientRect();
      return r && c ? { w: r.w, cx: r.x + r.w / 2 - c.width / 2, cy: r.y + r.h / 2 - c.height / 2 } : null;
    }, String(made.refs.$box));
  await expect.poll(async () => (await box())?.w ?? 0).toBeGreaterThan(300);
  await page.waitForFunction(() => window.__klein.settled);
  expect(Math.abs((await box())?.cx ?? 99)).toBeLessThan(2);
  // its key does the same from the canvas
  await canvas.press("Shift+1");
  await expect.poll(async () => (await box())?.w ?? 999).toBeLessThan(100);
  await canvas.press("Shift+2");
  await expect.poll(async () => (await box())?.w ?? 0).toBeGreaterThan(300);
  // export: the document's scene is shown and its dialog opens
  await run("export");
  await expect(page.getByRole("dialog", { name: "Export video" })).toBeVisible();
  await expect(pages.getByRole("button", { name: /Film/ })).toHaveAttribute("aria-current", "page");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Export video" })).toBeHidden();
  // going to another page does not bring the dialog along
  await run("go to page second");
  await run("go to page film");
  await expect(page.getByRole("dialog", { name: "Export video" })).toBeHidden();
});

test("? opens the shortcuts list, from the canvas and from a panel, and not while typing", async ({
  page,
}) => {
  const dialog = page.getByRole("dialog", { name: "Settings" });
  const canvas = page.locator("canvas").first();
  await canvas.press("?");
  await expect(dialog).toBeVisible();
  // at the list: the focus is on its first key, and that key is in view
  const first = dialog.getByRole("button", { name: "Undo: Ctrl+Z" });
  await expect(first).toBeFocused();
  await expect(first).toBeInViewport();
  await expect(dialog.getByRole("button", { name: "Keyboard shortcuts: ?" })).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(canvas).toBeFocused();
  // from a panel's button
  await page.getByRole("button", { name: "Commands", exact: true }).focus();
  await page.keyboard.press("?");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  // from the palette
  await canvas.press("Control+k");
  await page
    .getByRole("dialog", { name: "Command palette" })
    .getByRole("combobox")
    .fill("keyboard shortcuts");
  await page.keyboard.press("Enter");
  await expect(first).toBeFocused();
  await page.keyboard.press("Escape");
  // in a field it is a character
  await canvas.press("Control+k");
  const input = page.getByRole("dialog", { name: "Command palette" }).getByRole("combobox");
  await input.press("?");
  await expect(input).toHaveValue("?");
  await expect(dialog).toBeHidden();
});
