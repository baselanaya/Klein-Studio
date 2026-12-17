// Motion (roadmap M6): a scene on the canvas, the timeline, recording, and an agent's staggered entrance.
import { expect, type Page, test } from "@playwright/test";
import { type Klein, ready, startKlein } from "./harness.ts";

let klein: Klein;
test.beforeEach(async () => {
  klein = await startKlein("fixtures/hello.klein");
});
test.afterEach(() => klein.stop());

const doc = "hello.klein";
type Agent = Awaited<ReturnType<Klein["agent"]>>;
const white = [{ kind: "solid", color: "#FFFFFF" }];
const spring = { spring: { bounce: 0 } };
/** A title that fades and slides in with a spring over the first 0.6 s of a one-second scene. */
const launch = async (agent: Agent, duration = 1) =>
  (
    await agent.apply(doc, "Title fades and slides in", [
      {
        op: "create",
        ref: "$scene",
        kind: "scene",
        name: "Launch",
        at: { parent: "doc" },
        props: { w: 1280, h: 720, duration, fps: 60, background: "#14161A" },
      },
      {
        op: "create",
        ref: "$title",
        kind: "text",
        name: "Title",
        at: { parent: "$scene" },
        props: { content: "Tide is live", x: 120, y: 300, size: 96, weight: 700, fills: white },
      },
      {
        op: "create",
        ref: "$fade",
        kind: "block",
        name: "Fade",
        at: { parent: "$scene" },
        props: { target: "$title", prop: "opacity", from: 0, to: 1, t0: 0, t1: 0.6, ease: spring },
      },
      {
        op: "create",
        ref: "$slide",
        kind: "block",
        name: "Slide",
        at: { parent: "$scene" },
        props: { target: "$title", prop: "y", from: 380, to: 300, t0: 0, t1: 0.6, ease: spring },
      },
    ])
  ).refs as Record<"$scene" | "$title" | "$fade" | "$slide", string>;
const show = async (page: Page, agent: Agent) => {
  await page.goto(await agent.open(doc));
  await page.waitForFunction(ready);
  await page
    .getByRole("navigation", { name: "Pages" })
    .getByRole("button", { name: /Launch/ })
    .click();
  await page.waitForFunction(() => window.__klein.scene !== null && window.__klein.pictures.total > 0);
};
/** Where the title is drawn, in the scene's own units. */
const titleY = (page: Page, id: string) =>
  page.evaluate((id) => {
    const k = window.__klein;
    const r = k.screenRect(id);
    return r ? Math.round(r.y / k.view.zoom + k.view.y) : null;
  }, id);

test("a scene is listed beside the pages and shown as it is at the start", async ({ page }) => {
  const agent = await klein.agent("claude-code");
  const ids = await launch(agent);
  await show(page, agent);
  expect(await page.evaluate(() => window.__klein.scene)).toMatchObject({ w: 1280, h: 720, duration: 1 });
  expect(await page.evaluate(() => [window.__klein.t, window.__klein.playing])).toEqual([0, false]);
  expect(await titleY(page, ids.$title)).toBe(380); // where the slide starts
  // blocks are not layers
  await expect(page.getByRole("treeitem")).toHaveCount(1);
  await expect(page.getByRole("treeitem", { name: "Title" })).toBeVisible();
});

for (const motion of ["no-preference", "reduce"] as const)
  test(`Space plays the scene to its end and stops there (prefers-reduced-motion: ${motion})`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: motion });
    const agent = await klein.agent("claude-code");
    const ids = await launch(agent);
    await show(page, agent);
    await page.locator("canvas").press("Space");
    await page.waitForFunction(() => window.__klein.playing && window.__klein.t > 0.1);
    const mid = await titleY(page, ids.$title);
    expect(mid).toBeLessThan(380); // it is on its way
    await page.waitForFunction(() => !window.__klein.playing);
    expect(await page.evaluate(() => window.__klein.t)).toBe(1);
    expect(await titleY(page, ids.$title)).toBe(300);
    // every instant shown was on the frame grid, and they only went forward
    const times = await page.evaluate(() => window.__klein.times);
    expect(times.length).toBeGreaterThan(10);
    for (const t of times) expect(Math.abs(t * 60 - Math.round(t * 60))).toBeLessThan(1e-6);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    // Space again starts over from the beginning
    await page.locator("canvas").press("Space");
    await page.waitForFunction(() => window.__klein.playing);
    await page.locator("canvas").press("Space");
    await page.waitForFunction(() => !window.__klein.playing);
    expect(await page.evaluate(() => window.__klein.t)).toBeLessThan(1);
  });
