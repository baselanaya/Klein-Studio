// What the editor looks like: where labels sit, and screenshots of the chrome in both themes.
import { expect, test } from "@playwright/test";
import { type Klein, ready, startKlein } from "./harness.ts";

let klein: Klein;
test.beforeEach(async () => {
  klein = await startKlein("fixtures/hello.klein");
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
