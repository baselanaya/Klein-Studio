// The editor's chrome against axe-core's rules (roadmap M4: the layers tree passes axe-core).
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Klein, painted, ready, startKlein } from "./harness.ts";

let klein: Klein;
test.beforeEach(async () => {
  klein = await startKlein("fixtures/hello.klein");
});
test.afterEach(() => klein.stop());

/** What axe found, short enough to read in a failure. */
const found = async (page: Page, include?: string) => {
  const axe = new AxeBuilder({ page });
  const r = await (include ? axe.include(include) : axe).analyze();
  return r.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).join("; ")})`);
};

test("no accessibility violations", async ({ page }) => {
  const agent = await klein.agent("claude-code");
  await page.goto(await agent.open("hello.klein"));
  await page.waitForFunction(ready);
  // an agent has been here, so its marks are in the tree and its chip in the lane
  await agent.apply("hello.klein", "Round the card", [{ op: "set", id: "n_card", props: { radius: 8 } }]);
  await expect(page.getByLabel("Agent lane")).toContainText("Round the card");

  // the layers tree: a row open with its children, one selected, one being renamed
  const tree = '[role="tree"]';
  await page.getByRole("treeitem", { name: "Home" }).press("ArrowRight");
  await page.getByRole("treeitem", { name: "Card" }).press("Space");
  await expect(page.getByRole("treeitem", { name: "Card" })).toHaveAttribute("aria-selected", "true");
  expect(await found(page, tree)).toEqual([]);
  await page.getByRole("treeitem", { name: "Title" }).press("F2");
  await expect(page.getByRole("textbox", { name: "Layer name" })).toBeFocused();
  expect(await found(page, tree)).toEqual([]);
  await page.keyboard.press("Escape");

  // the whole editor with a shape selected, with text selected, and with the colour picker open
  expect(await found(page)).toEqual([]);
  await page.getByRole("treeitem", { name: "Title" }).press("Space");
  await expect(page.getByLabel("Content")).toBeVisible();
  expect(await found(page)).toEqual([]);
  await page.getByRole("button", { name: "Fill colour" }).click();
  await expect(page.getByRole("dialog", { name: "Fill colour" })).toHaveCSS("opacity", "1"); // it has faded in
  expect(await found(page)).toEqual([]);
});

test("a tooltip names a tool and its key, and no browser tooltip is left", async ({ page }) => {
  const agent = await klein.agent("claude-code");
  await page.goto(await agent.open("hello.klein"));
  await page.waitForFunction(ready);
  // the shortcut is for the eye: the button's own name and aria-keyshortcuts say it to a screen reader
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await expect(undo).toHaveAttribute("aria-keyshortcuts", "Control+Z");
  await page.getByRole("button", { name: "Commands", exact: true }).hover();
  const hint = page.locator("#tip-commands");
  await expect(hint).toBeVisible();
  await expect(hint).toHaveText("CommandsCtrlK");
  expect(await found(page)).toEqual([]);
  // it hangs under its button, not in the middle of the window
  const [b, h] = [
    await page.getByRole("button", { name: "Commands", exact: true }).boundingBox(),
    await hint.boundingBox(),
  ];
  if (!b || !h) throw new Error("no tooltip");
  expect(h.y).toBeGreaterThanOrEqual(b.y + b.height);
  expect(Math.abs(h.x + h.width / 2 - (b.x + b.width / 2))).toBeLessThan(40);
  await page.keyboard.press("Escape");
  await expect(hint).toBeHidden();
  expect(await page.locator("[title]").count()).toBe(0);
});

test("the ten audited states have no violations, and opening a menu or a scene logs nothing", async ({
  page,
}) => {
  await klein.stop();
  klein = await startKlein("fixtures/blank.klein", "packages/host/templates/launch-kit.klein");
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(String(e)));
  const agent = await klein.agent("claude-code");
  const states: Record<string, string[]> = {};
  const palette = page.getByRole("dialog", { name: "Command palette" });

  await page.goto(await agent.open("blank.klein"));
  await page.waitForFunction(painted);
  states["blank idle"] = await found(page);
  await page.locator("canvas").first().press("Control+k");
  await expect(palette).toHaveCSS("opacity", "1"); // it has faded in: a colour half way is not its colour
  states["palette open"] = await found(page);
  await page.keyboard.press("Escape");

  await page.goto(await agent.open("launch-kit.klein"));
  await page.waitForFunction(ready);
  states["template idle"] = await found(page);
  await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem").first().press("Space");
  states["node selected"] = await found(page);
  await page.locator("canvas").first().press("Control+k");
  await palette.getByRole("combobox").fill("settings");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Settings" })).toHaveCSS("opacity", "1");
  states["settings open"] = await found(page);
  await page.keyboard.press("Escape");
  const first = await page
    .getByRole("tree", { name: "Layers" })
    .getByRole("treeitem")
    .first()
    .getAttribute("data-id");
  await agent.apply("launch-kit.klein", "Dim it", [{ op: "set", id: first, props: { opacity: 0.9 } }]);
  await expect(page.locator(".ed-cursor.is-shown")).toHaveCount(1);
  states["agents present"] = await found(page);
  await page
    .getByRole("navigation", { name: "Pages" })
    .getByRole("button", { name: /scene/ })
    .first()
    .click();
  await page.waitForFunction(() => window.__klein.scene !== null && window.__klein.settled);
  states["timeline on a scene"] = await found(page);
  await page.getByRole("button", { name: "Export" }).click();
  await expect(page.getByRole("dialog", { name: "Export video" })).toHaveCSS("opacity", "1");
  states["export dialog"] = await found(page);
  await page.keyboard.press("Escape");
  await page.getByRole("navigation", { name: "Pages" }).getByRole("button").first().click();
  await page.waitForFunction(() => window.__klein.scene === null && window.__klein.settled);
  await page.getByRole("button", { name: "Present" }).click();
  await expect(page.getByRole("dialog", { name: "Present" })).toHaveCSS("opacity", "1");
  states.present = await found(page);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /View, zoom/ }).click();
  await expect(page.getByRole("menu")).toHaveCSS("opacity", "1");
  // the menu is in the top bar's landmark, and set no style the page's policy blocks (problems, below)
  expect(await page.getByRole("menu").evaluate((el) => !!el.closest("header"))).toBe(true);
  states["view menu"] = await found(page);
  await page.keyboard.press("Escape");

  expect(Object.keys(states)).toHaveLength(10);
  expect(Object.fromEntries(Object.entries(states).filter(([, v]) => v.length))).toEqual({});
  expect(problems).toEqual([]);
});

test("the Pages list is one tab stop with arrow keys; Escape there or in the layers goes to the canvas", async ({
  page,
}) => {
  const agent = await klein.agent("claude-code");
  await page.goto(await agent.open("hello.klein"));
  await page.waitForFunction(ready);
  await agent.apply("hello.klein", "More pages", [
    { op: "create", ref: "$a", kind: "page", name: "Second", at: { parent: "doc" } },
    { op: "create", kind: "rect", name: "Box", at: { parent: "$a" }, props: { w: 40, h: 40 } },
    {
      op: "create",
      kind: "scene",
      name: "Film",
      at: { parent: "doc" },
      props: { w: 320, h: 180, duration: 1 },
    },
  ]);
  const pages = page.getByRole("navigation", { name: "Pages" });
  // a name and its count or kind are two things to a screen reader
  await expect(pages.getByRole("button")).toHaveCount(3);
  expect(
    await pages.getByRole("button").evaluateAll((list) => list.map((b) => [b.textContent, b.tabIndex])),
  ).toEqual([
    ["Screens, 1 layer", 0],
    ["Second, 1 layer", -1],
    ["Film, scene", -1],
  ]);
  await expect(pages.getByRole("button", { name: /^Screens\s*, 1 layer$/ })).toHaveAttribute(
    "aria-current",
    "page",
  );
  // one stop: Tab from the page shown leaves the list for the layers tree
  const canvas = page.locator("canvas").first();
  await pages.getByRole("button", { name: /Screens/ }).focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("treeitem", { name: "Home" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(pages.getByRole("button", { name: /Screens/ })).toBeFocused();
  // the arrows move, Home and End go to the ends, Enter shows the page
  await page.keyboard.press("ArrowDown");
  await expect(pages.getByRole("button", { name: /Second/ })).toBeFocused();
  await page.keyboard.press("End");
  await expect(pages.getByRole("button", { name: /Film/ })).toBeFocused();
  await page.keyboard.press("ArrowDown"); // stays on the last
  await expect(pages.getByRole("button", { name: /Film/ })).toBeFocused();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(pages.getByRole("button", { name: /Second/ })).toHaveAttribute("aria-current", "page");
  await expect(pages.getByRole("button", { name: /Second/ })).toHaveAttribute("tabindex", "0");
  await expect(page.getByRole("treeitem", { name: "Box" })).toBeVisible();
  expect(await found(page, ".ed-left")).toEqual([]);
  // Escape goes back to the canvas, from the pages and from the layers
  await pages.getByRole("button", { name: /Second/ }).focus();
  await page.keyboard.press("Escape");
  await expect(canvas).toBeFocused();
  await page.getByRole("treeitem", { name: "Box" }).focus();
  await page.keyboard.press("Escape");
  await expect(canvas).toBeFocused();
  // but in a rename it only gives the rename up
  await page.getByRole("treeitem", { name: "Box" }).press("F2");
  await page.keyboard.press("Escape");
  await expect(canvas).not.toBeFocused();
  await expect(page.getByRole("treeitem", { name: "Box" })).toBeVisible();
});

test("a number the inspector cannot read says what it takes beside the field, and Escape restores it", async ({
  page,
}) => {
  const agent = await klein.agent("claude-code");
  await page.goto(await agent.open("hello.klein"));
  await page.waitForFunction(ready);
  await page.getByRole("treeitem", { name: "Home" }).press("Space");
  const width = page.getByRole("textbox", { name: "Width", exact: true });
  await expect(width).toHaveValue("390");
  await width.fill("wide");
  await width.press("Enter");
  // the entry stays, marked, and the reason is the field's error message, heard at once
  await expect(width).toHaveValue("wide");
  await expect(width).toHaveAttribute("aria-invalid", "true");
  const why = page.getByRole("alert").filter({ hasText: "A number, or a sum like 100+50" });
  await expect(why).toBeVisible();
  expect(await width.getAttribute("aria-errormessage")).toBe(await why.getAttribute("id"));
  const [field, note] = [await width.boundingBox(), await why.boundingBox()];
  if (!field || !note) throw new Error("no field or no note");
  expect(note.y).toBeGreaterThanOrEqual(field.y + field.height);
  expect(note.y - (field.y + field.height)).toBeLessThan(12);
  expect(await found(page, ".ed-right")).toEqual([]);
  // Escape puts back what the layer has, and the message goes
  await width.press("Escape");
  await expect(width).toHaveValue("390");
  await expect(width).not.toHaveAttribute("aria-invalid", "true");
  await expect(why).toHaveCount(0);
  await expect(width).toBeFocused();
  // a sum is read
  await width.fill("100+50");
  await width.press("Enter");
  await expect(width).toHaveValue("150");
  await expect(why).toHaveCount(0);
});

test("the min and max fields say what they are when pointed at or focused", async ({ page }) => {
  const agent = await klein.agent("claude-code");
  await page.goto(await agent.open("hello.klein"));
  await page.waitForFunction(ready);
  // the limits are for a size that follows something: the card fills its frame
  await agent.apply("hello.klein", "Fill", [{ op: "set", id: "n_card", props: { w: "fill", h: 80 } }]);
  await page.getByRole("treeitem", { name: "Home" }).press("ArrowRight");
  await page.getByRole("treeitem", { name: "Card" }).press("Space");
  for (const name of ["Min width", "Max width", "Min height", "Max height"]) {
    const field = page.getByRole("textbox", { name, exact: true });
    const hint = field.locator("xpath=..").locator(".k-scrub-note");
    await expect(hint).toBeHidden();
    await field.hover();
    await expect(hint).toBeVisible();
    await expect(hint).toHaveText(name);
    await page.mouse.move(0, 0);
    await expect(hint).toBeHidden();
    await field.focus();
    await expect(hint).toBeVisible();
    await field.blur();
  }
  expect(await page.locator("[title]").count()).toBe(0);
});
