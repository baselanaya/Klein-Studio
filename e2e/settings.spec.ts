// M16: the person's accent and canvas backdrop apply at once, are kept in editor.json and survive a reload.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { accents, backdrops } from "@klein/tokens";
import { expect, type Page, test } from "@playwright/test";
import { type Klein, painted, pixelAt, startKlein } from "./harness.ts";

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

const variable = (page: Page, name: string) =>
  page.evaluate(
    (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim().toUpperCase(),
    name,
  );
/** The pasteboard as the canvas painted it: a pixel near its top left corner, away from the tools. */
const pasteboard = async (page: Page) => {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const [r, g, b] = await pixelAt(await page.locator("canvas").screenshot(), 200, 8);
  return `#${[r, g, b].map((v) => (v ?? 0).toString(16).padStart(2, "0").toUpperCase()).join("")}`;
};

// The palette, not the View menu: opening that menu already logs a CSP report (Radix's scroll lock adds a <style>).
const openSettings = async (page: Page) => {
  await page.locator("canvas").press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox").fill("settings");
  await page.keyboard.press("Enter");
};

test("the default is ultramarine on the dark pasteboard, overrides nothing and writes no file", async ({
  page,
}) => {
  expect(await variable(page, "--k-user-mark")).toBe(accents.ultramarine[400]);
  expect(await variable(page, "--k-surface-canvas")).toBe(backdrops.dark);
  expect(await page.evaluate(() => document.documentElement.getAttribute("style"))).toBeNull();
  expect(await pasteboard(page)).toBe(backdrops.dark);
  expect(existsSync(join(klein.run, "config", "editor.json"))).toBe(false);
});

test("an accent and a backdrop apply at once and survive a reload", async ({ page }) => {
  await openSettings(page);
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await expect(dialog).toBeVisible();
  const violations = (await new AxeBuilder({ page }).include(".st-dialog").analyze()).violations;
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);

  await dialog.getByRole("radio", { name: "Teal" }).click();
  await dialog.getByRole("radio", { name: "Grey" }).click();
  expect(await variable(page, "--k-user-mark")).toBe(accents.teal[400]);
  expect(await variable(page, "--k-focus-ring")).toBe(accents.teal[400]);
  expect(await variable(page, "--k-surface-canvas")).toBe(backdrops.grey);
  // rose (agents) and gold (time) do not move
  expect(await variable(page, "--k-agent-mark")).toBe("#E0447C");
  expect(await variable(page, "--k-time-mark")).toBe("#C9A227");
  await expect(dialog.getByRole("radio", { name: "Teal" })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect(await pasteboard(page)).toBe(backdrops.grey);
  const file = join(klein.run, "config", "editor.json");
  await expect
    .poll(() => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null))
    .toEqual({ accent: "teal", backdrop: "grey" });

  await page.reload();
  await page.waitForFunction(painted);
  expect(await variable(page, "--k-user-mark")).toBe(accents.teal[400]);
  expect(await variable(page, "--k-surface-canvas")).toBe(backdrops.grey);
  expect(await pasteboard(page)).toBe(backdrops.grey);

  // the panel shows what is saved
  await openSettings(page);
  await expect(dialog.getByRole("radio", { name: "Teal" })).toHaveAttribute("aria-checked", "true");
  await expect(dialog.getByRole("radio", { name: "Grey" })).toHaveAttribute("aria-checked", "true");
});

test("the owner's name is kept when the dialog closes, and their changes carry it from then on", async ({
  page,
}) => {
  await openSettings(page);
  const dialog = page.getByRole("dialog", { name: "Settings" });
  const name = dialog.getByRole("textbox", { name: "Your name" });
  await expect(name).toHaveValue("Owner");
  await name.fill("Sam Lee");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  const file = join(klein.run, "config", "editor.json");
  await expect
    .poll(() => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null))
    .toEqual({ name: "Sam Lee" });

  const canvas = page.locator("canvas");
  const box = await canvas.boundingBox();
  if (!box) throw new Error("no canvas");
  await canvas.focus();
  await page.keyboard.press("r");
  await page.mouse.move(box.x + 300, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + 400, box.y + 260, { steps: 8 });
  await page.mouse.up();
  const agent = await klein.agent("claude-code");
  await expect
    .poll(async () => (await agent.call("klein_get_history", { doc: "blank.klein" })).entries)
    .toMatchObject([{ actor: { kind: "user", name: "Sam Lee" } }]);
});
