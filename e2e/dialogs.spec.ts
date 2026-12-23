// The editor's modal dialogs (the palette, settings, export, an agent's question, Present) own the keyboard while
// they are open: no key reaches the document behind them, and the focus comes back where it was.
import { expect, test } from "@playwright/test";
import { type Klein, painted, startKlein } from "./harness.ts";

let klein: Klein;
let agent: Awaited<ReturnType<Klein["agent"]>>;
let problems: string[];
test.beforeEach(async ({ page }) => {
  klein = await startKlein("fixtures/hello.klein");
  problems = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(String(e)));
  agent = await klein.agent("claude-code");
  await page.goto(await agent.open("hello.klein"));
  await page.waitForFunction(painted);
  await expect(page.getByRole("status").first()).toHaveText("Saved to hello.klein");
});
test.afterEach(async () => {
  await klein.stop();
  expect(problems).toEqual([]);
});

test("Ctrl+K opens the palette again even when it comes before the last close event", async ({ page }) => {
  const canvas = page.locator("canvas");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await canvas.press("Control+k");
  await expect(palette).toBeVisible();
  // Escape closes the dialog at once, but its close event is a task of its own, and Chrome runs input first: the
  // next Ctrl+K can be handled before it. Both in one task here, so that order is certain.
  await page.evaluate(() => {
    document.querySelector<HTMLDialogElement>("dialog.k-cmd")?.close();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", code: "KeyK", ctrlKey: true }));
  });
  await expect(palette).toBeVisible();
  await expect(palette.getByRole("combobox")).toBeFocused();
});
