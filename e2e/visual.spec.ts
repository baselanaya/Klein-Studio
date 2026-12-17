// What the editor looks like: where labels sit, and screenshots of the chrome in both themes.
import { expect, test } from "@playwright/test";
import { type Klein, ready, startKlein } from "./harness.ts";

let klein: Klein;
test.beforeEach(async () => {
  klein = await startKlein("fixtures/hello.klein", "fixtures/stills/card.klein");
});
test.afterEach(() => klein.stop());

test("an agent's label sits above the frame it changed, never on the artwork", async ({ page }) => {
  const agent = await klein.agent("claude-code");
  await page.goto(await agent.open("hello.klein"));
  await page.waitForFunction(ready);
  await agent.apply("hello.klein", "Add badge", [
    {
      op: "create",
      kind: "rect",
      name: "Badge",
      at: { parent: "n_home" },
      props: { w: 80, h: 40, fills: [{ kind: "solid", color: "#002FA7" }] },
    },
  ]);
  await page.waitForFunction(() => window.__klein.labels.length === 1);
  const { label, frame } = await page.evaluate(() => {
    const [label] = window.__klein.labels;
    return { label, frame: window.__klein.screenRect("n_home") };
  });
  if (!label || !frame) throw new Error("no label or no frame");
  expect(label.text).toContain("Add badge");
  expect(label.top).toBe("n_home");
  expect(label.y + label.h).toBeLessThanOrEqual(frame.y); // wholly above the frame's top edge
  expect(label.x).toBeGreaterThan(frame.x + 20); // after the frame's own name, not on it
});

// Screenshots of the chrome against baselines kept beside this file (e2e/visual.spec.ts-snapshots). The
// baselines are made where a GPU draws the canvas; CI draws it in software, so there the comparison is skipped.
for (const scheme of ["light", "dark"] as const)
  test(`the editor looks as it did, ${scheme}`, async ({ page }) => {
    test.skip(!!process.env.CI, "baselines are from a machine with a GPU");
    await page.emulateMedia({ colorScheme: scheme });
    const agent = await klein.agent("claude-code");
    await page.goto(await agent.open("card.klein"));
    await page.waitForFunction(ready);
    const look = { maxDiffPixelRatio: 0.02 };
    await page.getByRole("treeitem").first().press("ArrowRight");
    await page.getByRole("treeitem", { name: "Pro card" }).press("Space");
    await expect(page.getByRole("treeitem", { name: "Pro card" })).toHaveAttribute("aria-selected", "true");
    await page.waitForFunction(() => window.__klein.handles.length > 0);
    await page.mouse.move(700, 800); // off everything: no hover in the picture
    await expect(page).toHaveScreenshot(`editor-${scheme}.png`, look);
    await expect(page.getByRole("complementary", { name: "Layers" })).toHaveScreenshot(
      `layers-${scheme}.png`,
      look,
    );
    await expect(page.getByRole("complementary", { name: "Properties" })).toHaveScreenshot(
      `properties-${scheme}.png`,
      look,
    );
    await page
      .getByRole("button", { name: /^Fill.* colour$/ })
      .first()
      .click();
    const picker = page.getByRole("dialog");
    await expect(picker).toHaveCSS("opacity", "1");
    await expect(picker).toHaveScreenshot(`picker-${scheme}.png`, look);
  });
