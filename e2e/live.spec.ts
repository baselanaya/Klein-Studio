import { expect, type Page, test } from "@playwright/test";
import { type Klein, ready, startKlein, stats } from "./harness.ts";

let klein: Klein;
let problems: string[];
test.beforeEach(async ({ page }) => {
  klein = await startKlein("fixtures/hello.klein");
  problems = [];
  // a Content-Security-Policy violation, a failed request or a thrown error fails the test that caused it
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(String(e)));
});
test.afterEach(async () => {
  await klein.stop();
  expect(problems).toEqual([]);
});

const rect = (name: string, x: number, y: number, more = {}) => ({
  op: "create",
  kind: "rect",
  name,
  at: { parent: "n_home" },
  props: { x, y, w: 80, h: 40, radius: 8, fills: [{ kind: "solid", color: "#002FA7FF" }], ...more },
});
async function show(page: Page, agent: Awaited<ReturnType<Klein["agent"]>>, doc = "hello.klein") {
  await page.goto(await agent.open(doc));
  await page.waitForFunction(ready);
}

test("the editor shows the document: top bar, layers as a tree, canvas, an empty lane", async ({ page }) => {
  const agent = await klein.agent();
  await show(page, agent);
  await expect(page).toHaveURL(/\/\?doc=[0-9a-f]{16}$/); // the one-time code is gone from the address bar
  await expect(page).toHaveTitle("hello.klein · Klein");
  await expect(page.getByRole("status")).toHaveText("Saved to hello.klein");
  const tree = page.getByRole("tree", { name: "Layers" });
  const home = tree.getByRole("treeitem", { name: "Home" });
  await expect(home).toHaveAttribute("aria-level", "1");
  await expect(home).toHaveAttribute("aria-expanded", "false");
  await expect(
    page.getByRole("toolbar", { name: "Tools" }).getByRole("button", { name: "Move", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("Agent lane")).toContainText("No agent has changed this document");
  expect(await page.evaluate(() => window.__klein.gl)).toMatch(/^webgl: /);
});

test("an agent's edits appear within 100 ms, one chip per transaction, and a chip shows what it touched", async ({
  page,
}) => {
  const agent = await klein.agent("claude-code");
  await show(page, agent);
  const lane = page.getByLabel("Agent lane");
  const made = await agent.apply("hello.klein", "Add badge", [rect("Badge", 24, 300)]);
  const badge = Object.values(made.refs ?? {})[0] ?? made.created?.[0];
  await expect(lane.getByRole("button", { name: /Add badge/ })).toBeVisible();
  await expect(lane).toContainText("Claude Code");
  await expect(lane).toContainText("1 change");
  await expect(page.locator(".ed-top")).toContainText("working");

  // twenty more transactions: each one gets its chip, and each is on screen within the budget
  for (let i = 0; i < 20; i++)
    await agent.apply("hello.klein", `Move ${i + 1}`, [{ op: "set", id: "n_card", props: { x: 20 + i } }]);
  await expect(lane.getByRole("listitem")).toHaveCount(21);
  await page.waitForFunction(() => window.__klein.latencies.length >= 21);
  const latency = stats(await page.evaluate(() => window.__klein.latencies));
  console.log(
    `edit to screen, ms (daemon commit to painted frame, ${latency.n} edits): ${JSON.stringify(latency)}`,
  );
  test.info().annotations.push({ type: "latency-ms", description: JSON.stringify(latency) });
  // the budget is 100 ms on a person's machine; CI's two shared cores draw in software, so there it only has to be sane
  expect(latency.p95).toBeLessThan(process.env.CI ? 2000 : 100);

  // once the edits have faded, pointing at a chip brings back what that transaction touched
  await page.waitForFunction(() => window.__klein.highlighted.length === 0);
  await lane.getByRole("button", { name: /Add badge/ }).hover();
  await page.waitForFunction(() => window.__klein.highlighted.length === 1);
  const ids = await page.evaluate(() => window.__klein.highlighted);
  if (typeof badge === "string") expect(ids).toEqual([badge]);
  await page.mouse.move(700, 450);
  await page.waitForFunction(() => window.__klein.highlighted.length === 0);
  // the keyboard reaches it too
  await lane.getByRole("button", { name: /Add badge/ }).focus();
  await page.waitForFunction(() => window.__klein.highlighted.length === 1);
  // and the layer it changed is marked in the tree
  await page.getByRole("treeitem", { name: /Home/ }).press("ArrowRight");
  await expect(page.getByRole("treeitem", { name: /Badge.*changed by Claude Code/i })).toBeVisible();
});

test("each agent has its own tint and monogram", async ({ page }) => {
  const claude = await klein.agent("claude-code");
  const codex = await klein.agent("codex");
  await show(page, claude);
  await claude.apply("hello.klein", "Add badge", [rect("Badge", 24, 300)]);
  await codex.apply("hello.klein", "Add tag", [rect("Tag", 124, 300)]);
  const lane = page.getByLabel("Agent lane");
  await expect(lane).toContainText("2 agents");
  await expect(lane.locator(".k-agent-mono")).toHaveText(["CC", "CO"]);
  const tint = (name: RegExp) =>
    lane.getByRole("button", { name }).evaluate((el) => getComputedStyle(el).getPropertyValue("--tint-mark"));
  const [a, b] = [await tint(/Add badge/), await tint(/Add tag/)];
  expect(a).toMatch(/^#/);
  expect(b).toMatch(/^#/);
  expect(a).not.toBe(b);
});

test("the agent can ask what the person is looking at", async ({ page }) => {
  const agent = await klein.agent();
  expect(await agent.call("klein_get_editor_state", { doc: "hello.klein" })).toEqual({ attached: false });
  await show(page, agent);
  const at = await page.evaluate(() => window.__klein.screenRect("n_card"));
  const box = await page.locator("canvas").boundingBox();
  if (!at || !box) throw new Error("the card is not on screen");
  await page.mouse.click(box.x + at.x + at.w / 2, box.y + at.y + at.h / 2);
  await expect(page.getByRole("treeitem", { name: "Card" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByLabel("Properties")).toContainText("Card");
  await expect
    .poll(async () => (await agent.call("klein_get_editor_state", { doc: "hello.klein" })).selection)
    .toEqual([{ id: "n_card", name: "Card", kind: "rect" }]);
  const state = await agent.call("klein_get_editor_state", { doc: "hello.klein" });
  expect(state).toMatchObject({ attached: true, visible: true, page: "p1" });
  expect(state.viewport).toHaveLength(4);
  // a second request to open it does not start a second tab
  expect(await agent.call("klein_open_in_editor", { doc: "hello.klein" })).toEqual({
    opened: false,
    attached: true,
  });
});

test("everything works from the keyboard", async ({ page }) => {
  const agent = await klein.agent();
  await show(page, agent);
  const item = (name: string) => page.getByRole("treeitem", { name });
  await item("Home").focus();
  await page.keyboard.press("ArrowRight"); // opens Home
  await expect(item("Home")).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("ArrowDown");
  await expect(item("Title")).toBeFocused();
  await page.keyboard.press("End");
  await expect(item("Card")).toBeFocused();
  await page.keyboard.press("Space"); // Enter renames
  await expect(item("Card")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowLeft"); // to the parent
  await expect(item("Home")).toBeFocused();
  await page.keyboard.press("ArrowLeft"); // closes it
  await expect(item("Home")).toHaveAttribute("aria-expanded", "false");
  // the tree is one tab stop: Tab leaves it for the tools
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Move", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("button", { name: "Frame" })).toBeFocused();
  await page.keyboard.press("End");
  await expect(page.getByRole("button", { name: "Hand" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Hand" })).toHaveAttribute("aria-pressed", "true");
  // the canvas: plus zooms in, Shift+1 fits
  await page.locator("canvas").focus();
  const zoom = () => page.evaluate(() => window.__klein.view.zoom);
  const before = await zoom();
  await page.keyboard.press("+");
  expect(await zoom()).toBeCloseTo(before * 1.25, 5);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+Digit1");
  await expect.poll(zoom).toBeCloseTo(before, 2);
});

test("with reduced motion an agent's edit is shown and then removed, without the fade", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const agent = await klein.agent();
  await show(page, agent);
  // timed in the page, frame by frame: the test's own round trips to the browser are not in the number
  const held = page.evaluate(
    () =>
      new Promise<number>((done) => {
        let shown = 0;
        const look = (now: number) => {
          const on = window.__klein.highlighted.length > 0;
          if (on && !shown) shown = now;
          if (!on && shown) return done(now - shown);
          requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      }),
  );
  await agent.apply("hello.klein", "Add badge", [rect("Badge", 24, 300)]);
  // the hold is 600 ms and the fade would add 900; CI's software frames come late, but not 900 ms late
  expect(await held).toBeLessThan(process.env.CI ? 1300 : 1000);
  await expect(page.getByLabel("Agent lane").getByRole("button", { name: /Add badge/ })).toBeVisible();
});

test("when the file goes away the editor says so and keeps the last picture", async ({ page }) => {
  const { rmSync } = await import("node:fs");
  const { join } = await import("node:path");
  const agent = await klein.agent();
  await show(page, agent);
  rmSync(join(klein.root, "hello.klein"));
  await expect(page.getByRole("alert")).toContainText("the file does not exist any more");
  expect(await page.evaluate(() => window.__klein.pictures.total)).toBeGreaterThan(0);
});

test("a message that changes nothing on the page records no picture again", async ({ page }) => {
  const agent = await klein.agent();
  await show(page, agent);
  const recorded = () => page.evaluate(() => window.__klein.recorded);
  const before = await recorded();
  expect(before).toBeGreaterThan(0);
  // a fork and a commit on that branch: the main tab hears of both and its page is the same
  await agent.apply("hello.klein", "Fork a", [{ op: "branch", name: "a" }]);
  await agent.apply("hello.klein#a", "Move the card", [{ op: "set", id: "n_card", props: { w: 120 } }]);
  await agent.apply("hello.klein", "Fork b", [{ op: "branch", name: "b" }]);
  // the messages arrive in order: once the second fork is shown, the ones before it have been handled
  await expect(page.getByRole("button", { name: /^Branches/ })).toHaveText("2");
  expect(await recorded()).toBe(before);
  // an edit on the page records only what it reached
  await agent.apply("hello.klein", "Add badge", [rect("Badge", 24, 300)]);
  await expect.poll(recorded).toBe(before + 1);
});
