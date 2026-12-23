// What a person sees of an agent at work: its cursor, what it makes building in, and their own view left alone.
import { expect, type Page, test } from "@playwright/test";
import { type Klein, ready, startKlein } from "./harness.ts";

let klein: Klein;
let problems: string[];
test.beforeEach(async ({ page }) => {
  klein = await startKlein("fixtures/hello.klein");
  problems = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(String(e)));
});
test.afterEach(async () => {
  await klein.stop();
  expect(problems).toEqual([]);
});

const DOC = "hello.klein";
const solid = (color: string) => [{ kind: "solid", color }];
/** A card with a line of text in it, as one transaction's ops: three layers, placed by hand. */
const card = (name: string, y: number) => [
  {
    op: "create",
    ref: "$c",
    kind: "frame",
    name,
    at: { parent: "p1" },
    props: { x: 480, y, w: 300, h: 160, radius: 16, fills: solid("#14113AFF") },
  },
  {
    op: "create",
    kind: "text",
    name: "Title",
    at: { parent: "$c" },
    props: { x: 24, y: 24, content: "Tonight", size: 28, fills: solid("#F5F1E8FF") },
  },
  {
    op: "create",
    ref: "$b",
    kind: "rect",
    name: "Button",
    at: { parent: "$c" },
    props: { x: 24, y: 96, w: 120, h: 40, radius: 20, fills: solid("#5B3FD0FF") },
  },
];
async function show(page: Page, agent: Awaited<ReturnType<Klein["agent"]>>) {
  await page.goto(await agent.open(DOC));
  await page.waitForFunction(ready);
}
/**
 * Watches the canvas frame by frame, in the page, until `frames` frames have passed with nothing building in
 * after something did (or, where nothing ever does, for `frames` frames). The test's own round trips to the
 * browser are too slow to see a build-in that lasts half a second.
 */
const watch = (page: Page, frames = 30) =>
  page.evaluate(
    (frames) =>
      new Promise<{ built: number; most: number; firstSeen: boolean; views: string[] }>((done) => {
        const from = window.__klein.assembled;
        const layers = window.__klein.layers;
        const views = new Set<string>();
        let most = 0;
        let quiet = 0;
        let firstSeen = false;
        let began = false;
        const fill = window.__klein.fill("n_card");
        const look = () => {
          const k = window.__klein;
          // the first frame in which something new is on the page at all: is it already whole?
          if (!began && k.layers > layers) {
            began = true;
            firstSeen = k.building === 0;
          }
          most = Math.max(most, k.building);
          views.add(JSON.stringify(k.view));
          quiet = k.building === 0 && k.highlighted.length === 0 && (most > 0 || began) ? quiet + 1 : 0;
          if (!began && most === 0 && k.fill("n_card") !== fill) began = true; // a change, not a new layer
          if (quiet >= frames) return done({ built: k.assembled - from, most, firstSeen, views: [...views] });
          requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      }),
    frames,
  );
const canvasShot = async (page: Page) => {
  await page.mouse.move(700, 800); // off everything: no hover in the picture
  await page.waitForFunction(() => window.__klein.settled);
  return page.locator("canvas").first().screenshot();
};

test("what an agent makes builds in part by part, then is exactly the picture a fresh tab draws", async ({
  page,
}) => {
  const agent = await klein.agent();
  await show(page, agent);
  const seen = watch(page);
  await agent.apply(DOC, "Add card", card("Card", 0));
  const { built, most } = await seen;
  expect(most).toBe(1); // one top-level layer was building in
  expect(built).toBeGreaterThan(3); // and its parts were drawn part of the way, over several frames
  expect(await page.evaluate(() => window.__klein.building)).toBe(0);
  // the cursor is an element over the canvas: out of the picture, the canvas is compared with a fresh load
  await page.locator(".ed-cursors").evaluate((el: HTMLElement) => {
    el.hidden = true;
  });
  const settled = await canvasShot(page);
  await page.reload();
  await page.waitForFunction(ready);
  expect(await page.evaluate(() => window.__klein.assembled)).toBe(0); // nothing builds in on a load
  expect((await canvasShot(page)).equals(settled)).toBe(true);
});

test("what an agent changes is wiped over, and ends as the change", async ({ page }) => {
  const agent = await klein.agent();
  await show(page, agent);
  const seen = watch(page);
  await agent.apply(DOC, "Colour the card", [
    { op: "set", id: "n_card", props: { fills: solid("#FFB54AFF") } },
  ]);
  expect((await seen).most).toBe(1);
  expect(await page.evaluate(() => window.__klein.fill("n_card"))).toBe("#FFB54AFF");
});

test("with reduced motion the whole change is there in its first frame, and the cursor still says who and what", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const agent = await klein.agent();
  await show(page, agent);
  const seen = watch(page, 10);
  const made = await agent.apply(DOC, "Add card", card("Card", 0));
  expect(await seen).toMatchObject({ built: 0, most: 0, firstSeen: true });
  const [cursor] = await page.evaluate(() => window.__klein.cursors);
  expect(cursor).toMatchObject({ name: "Claude Code", said: "applied changes", shown: true, busy: false });
  // it is where the last thing made ends, not gliding there
  const button = await page.evaluate((id) => window.__klein.screenRect(id), String(made.refs.$b));
  if (!button || !cursor) throw new Error("no button or no cursor");
  expect(cursor.x).toBeCloseTo(button.x + button.w, 0);
  expect(cursor.y).toBeCloseTo(button.y + button.h, 0);
});

test("the person's view is never moved once they have moved it, and their own edits build nothing in", async ({
  page,
}) => {
  const agent = await klein.agent();
  await show(page, agent);
  // untouched, the view follows the agent's work: a card far from the first frame is brought into sight
  const before = await page.evaluate(() => window.__klein.view);
  await agent.apply(DOC, "Add card", card("Far", 3000));
  await expect.poll(() => page.evaluate(() => window.__klein.view.zoom)).toBeLessThan(before.zoom);
  await page.waitForFunction(() => window.__klein.building === 0 && window.__klein.settled);
  // the person pans: from here on the view is theirs
  await page.locator("canvas").first().focus();
  await page.keyboard.press("ArrowRight");
  const mine = await page.evaluate(() => JSON.stringify(window.__klein.view));
  const seen = watch(page);
  await agent.apply(DOC, "Add card", card("Farther", 9000)); // out of sight, and it stays there
  await agent.apply(DOC, "Add card", card("Between", 1500));
  const { views, built } = await seen;
  expect(views).toEqual([mine]);
  expect(built).toBeGreaterThan(0); // what is in sight built in all the same
  // the person's own change is simply there
  const drawn = await page.evaluate(() => window.__klein.assembled);
  await page.getByRole("treeitem", { name: "Home" }).press("ArrowRight");
  await page.getByRole("treeitem", { name: "Card", exact: true }).press("Space");
  await page.locator("canvas").first().press("Shift+ArrowDown");
  await expect.poll(() => page.evaluate(() => window.__klein.screenRect("n_card")?.y)).toBeGreaterThan(0);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => [window.__klein.assembled, window.__klein.building])).toEqual([drawn, 0]);
  // and by taking the canvas they have waved the agent's resting cursor aside
  expect((await page.evaluate(() => window.__klein.cursors)).map((c) => c.shown)).toEqual([false]);
  await expect(page.locator(".ed-cursor.is-shown")).toHaveCount(0);
});

test("each agent's cursor is in its own tint and says what it is doing; the top bar says the same in words", async ({
  page,
}) => {
  const claude = await klein.agent("claude-code");
  const codex = await klein.agent("codex");
  await show(page, claude);
  // an agent that has only read so far is already there
  await claude.call("klein_get_outline", { doc: DOC });
  const first = page.locator(".ed-cursor.is-shown");
  await expect(first).toHaveText("Claude Coderead the outline");
  await expect(page.locator(".ed-top")).toContainText("Claude Code");
  await expect(page.locator(".ed-top")).toContainText("read the outline");
  await expect(page.locator(".ed-cursors")).toHaveAttribute("aria-hidden", "true");
  await codex.apply(DOC, "Add card", card("Card", 0));
  await expect(page.locator(".ed-cursor.is-shown")).toHaveCount(2);
  const tints = await page
    .locator(".ed-cursor svg")
    .evaluateAll((list) => list.map((el) => getComputedStyle(el).fill));
  expect(new Set(tints).size).toBe(2);
  // a screen reader hears that agents are at work, once
  await expect(page.locator(".ed-top [aria-live]").last()).toHaveText(/working on this document/);
  // an agent that leaves takes its cursor with it
  await klein.leave(codex);
  await expect(page.locator(".ed-cursor")).toHaveCount(1);
});

test("stepping through the lane while looking back replays each step", async ({ page }) => {
  const agent = await klein.agent();
  await show(page, agent);
  await agent.apply(DOC, "Add card", card("Card", 0));
  await agent.apply(DOC, "Add second card", card("Second", 200));
  await page.waitForFunction(() => window.__klein.building === 0);
  const lane = page.getByLabel("Agent lane");
  const banner = page.locator(".ed-peek");
  await lane.getByRole("button", { name: /Add second card/ }).press("b");
  await expect(banner).toContainText("before “Add second card”");
  await page.keyboard.press("ArrowLeft");
  await expect(banner).toContainText("before “Add card”");
  await expect(lane.getByRole("button", { name: /Add card/ })).toBeFocused();
  // forward again: the first card arrives as it did, then the second, and then it is now
  const drawn = await page.evaluate(() => window.__klein.assembled);
  await page.keyboard.press("ArrowRight");
  await expect(banner).toContainText("before “Add second card”");
  await expect.poll(() => page.evaluate(() => window.__klein.assembled)).toBeGreaterThan(drawn);
  await page.keyboard.press("ArrowRight");
  await expect(banner).toBeHidden();
  await page.waitForFunction(() => window.__klein.building === 0);
  expect(await page.evaluate(() => window.__klein.layers)).toBe(9); // the three it began with and two cards of three
});
