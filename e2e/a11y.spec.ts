// The editor's chrome against axe-core's rules (roadmap M4: the layers tree passes axe-core), in both themes.
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Klein, ready, startKlein } from "./harness.ts";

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

for (const scheme of ["light", "dark"] as const)
  test(`no accessibility violations, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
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
