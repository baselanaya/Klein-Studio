// The editor's modal dialogs (the palette, settings, export, an agent's question, Present) own the keyboard while
// they are open: no key reaches the document behind them, and the focus comes back where it was.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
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
  await page.evaluate(async () => {
    const dialog = document.querySelector<HTMLDialogElement>("dialog.k-cmd");
    if (!dialog) throw new Error("no palette");
    const closed = new Promise((done) => dialog.addEventListener("close", done, { once: true }));
    dialog.close();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", code: "KeyK", ctrlKey: true }));
    // what is seen below is after the close event, which a dialog that heeds it would act on
    await closed;
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });
  await expect(palette).toBeVisible();
  await expect(palette.getByRole("combobox")).toBeFocused();
});

test("a command chosen just before the palette is asked for again runs, and what is typed then is kept", async ({
  page,
}) => {
  const palette = page.getByRole("dialog", { name: "Command palette" });
  const input = palette.getByRole("combobox");
  await page.locator("canvas").press("Control+k");
  await input.fill("rectangle tool");
  // as above, with the close that Enter makes: the palette asked for again and a search typed, all before it
  await page.evaluate(async () => {
    const dialog = document.querySelector<HTMLDialogElement>("dialog.k-cmd");
    const field = dialog?.querySelector("input");
    if (!dialog || !field) throw new Error("no palette");
    const closed = new Promise((done) => dialog.addEventListener("close", done, { once: true }));
    // React's updates run as microtasks, so here; the close event is a task, and waits for this one to end
    const settle = async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve();
    };
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await settle();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", code: "KeyK", ctrlKey: true }));
    await settle();
    // as typing does: React reads a field through the value setter it wraps
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, "ellipse tool");
    field.dispatchEvent(new Event("input", { bubbles: true }));
    // what is seen below is after the close event, which a palette that heeds it would act on
    await closed;
    await settle();
  });
  await expect(page.getByRole("button", { name: "Rectangle" })).toHaveAttribute("aria-pressed", "true");
  await expect(palette).toBeVisible();
  await expect(input).toHaveValue("ellipse tool");
  await expect(palette.getByRole("option", { name: /Ellipse tool/ })).toHaveCount(1);
});

test("? opens the shortcuts again even when it comes before the last close event", async ({ page }) => {
  const settings = page.getByRole("dialog", { name: "Settings" });
  await page.locator("canvas").press("?");
  await expect(settings).toBeVisible();
  // as the palette's above: closed and asked for again, both before its close event
  await page.evaluate(async () => {
    const dialog = document.querySelector<HTMLDialogElement>("dialog.st-dialog");
    if (!dialog) throw new Error("no settings");
    const closed = new Promise((done) => dialog.addEventListener("close", done, { once: true }));
    dialog.close();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "?", code: "Slash", shiftKey: true }));
    // what is seen below is after the close event, which a dialog that heeds it would act on
    await closed;
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });
  await expect(settings).toBeVisible();
  await expect(settings.getByRole("button", { name: "Undo: Ctrl+Z" })).toBeFocused();
});

/**
 * Closes `selector`'s dialog and asks for it again by clicking `ask`, both before its close event, then waits two
 * frames: Chrome fires that event in the next one, at the dialog the ask may already have replaced.
 */
const closeAndAskAgain = (page: Page, selector: string, ask: string) =>
  page.evaluate(
    async ({ selector, ask }) => {
      const dialog = document.querySelector<HTMLDialogElement>(selector);
      const button = document.querySelector<HTMLButtonElement>(ask);
      if (!dialog?.open || !button) throw new Error(`no open ${selector}, or no ${ask}`);
      dialog.close();
      button.click();
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    },
    { selector, ask },
  );

test("Present opens again when asked before its last close event", async ({ page }) => {
  await page.getByRole("treeitem", { name: "Home" }).click();
  await page.getByRole("button", { name: "Present" }).click();
  const present = page.getByRole("dialog", { name: "Present" });
  await expect(present).toBeVisible();
  await closeAndAskAgain(page, "dialog.present", "button[aria-label=Present]");
  await expect(present).toBeVisible();
});

test("Export opens again when asked before its last close event", async ({ page }) => {
  await agent.apply("hello.klein", "Film", [
    {
      op: "create",
      kind: "scene",
      name: "Film",
      at: { parent: "doc" },
      props: { w: 320, h: 180, duration: 1 },
    },
  ]);
  await page.getByRole("navigation", { name: "Pages" }).getByRole("button", { name: /Film/ }).click();
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const exporting = page.getByRole("dialog", { name: "Export video" });
  await expect(exporting).toBeVisible();
  await closeAndAskAgain(page, "dialog.ex-dialog", ".tl-head button[aria-haspopup=dialog]");
  await expect(exporting).toBeVisible();
});

/** How many undo and redo messages the tab has sent: counted as they are sent, so no wait is needed to see none. */
const sentTravels = (page: Page) =>
  page.evaluate(() => (window as unknown as { __travels: number }).__travels);
const countTravels = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as { __travels: number };
    w.__travels = 0;
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      if (typeof data === "string" && /"type":"(undo|redo)"/.test(data)) w.__travels++;
      return send.call(this, data);
    };
  });
const homeX = () =>
  (
    JSON.parse(readFileSync(join(klein.root, "hello.klein"), "utf8")).nodes as {
      id: string;
      props: { x?: number };
    }[]
  ).find((n) => n.id === "n_home")?.props.x;

test("undo and redo do not reach the document while a dialog is open, and do once it closes", async ({
  page,
}) => {
  await countTravels(page);
  await page.reload();
  await page.waitForFunction(painted);
  await page.getByRole("treeitem", { name: "Home" }).click();
  await page.locator("canvas").press("ArrowRight");
  await expect.poll(homeX).toBe(1);

  const canvas = page.locator("canvas");
  await canvas.press("Control+k");
  await page.getByRole("dialog", { name: "Command palette" }).getByRole("combobox").fill("settings");
  await page.keyboard.press("Enter");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings).toBeVisible();
  for (const key of ["Control+z", "Control+Shift+z", "Control+y"]) await page.keyboard.press(key);
  expect(await sentTravels(page)).toBe(0);
  await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();

  await page.getByRole("button", { name: "Present" }).click();
  const present = page.getByRole("dialog", { name: "Present" });
  await expect(present).toBeVisible();
  for (const key of ["Control+z", "Delete", "ArrowLeft"]) await page.keyboard.press(key);
  expect(await sentTravels(page)).toBe(0);
  await page.keyboard.press("Escape");
  await expect(present).toBeHidden();
  expect(homeX()).toBe(1);

  await canvas.press("Control+z");
  await expect.poll(homeX).toBeUndefined();
  expect(await sentTravels(page)).toBe(1);
});

test("Present keeps the focus inside while it is shown, and gives it back to the Present button", async ({
  page,
}) => {
  const button = page.getByRole("button", { name: "Present" });
  await page.getByRole("treeitem", { name: "Home" }).click();
  await button.click();
  const present = page.getByRole("dialog", { name: "Present" });
  await expect(present).toBeVisible();
  await expect(present.getByRole("button", { name: "Leave (Esc)" })).toBeFocused();
  // Tab and Shift+Tab go round what Present shows, never to the editor behind it. Past the last button the
  // focus may go to the browser's own controls (the body here), as from any modal dialog.
  for (const key of ["Tab", "Tab", "Tab", "Shift+Tab", "Shift+Tab", "Shift+Tab", "Shift+Tab"]) {
    await page.keyboard.press(key);
    const where = await page.evaluate(() =>
      document.activeElement === document.body ? "browser" : !!document.activeElement?.closest(".present"),
    );
    expect(where).not.toBe(false);
  }
  // the editor behind is inert: even a script cannot put the focus there
  const behind = await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>(".ed-canvas > canvas");
    el?.focus();
    return document.activeElement === el;
  });
  expect(behind).toBe(false);
  const violations = (await new AxeBuilder({ page }).include(".present").analyze()).violations;
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(present).toBeHidden();
  await expect(button).toBeFocused();

  // Leave closes it the same way
  await button.click();
  await present.getByRole("button", { name: "Leave (Esc)" }).click();
  await expect(present).toBeHidden();
  await expect(button).toBeFocused();
});
