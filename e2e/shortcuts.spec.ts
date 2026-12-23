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
