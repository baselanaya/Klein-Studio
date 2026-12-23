// The canvas's keys and pointers when the window goes away and when a second pointer comes down: nothing stays
// held, and nothing is left half done.
import { readFileSync } from "node:fs";
import { join } from "node:path";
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
});
test.afterEach(async () => {
  await klein.stop();
  expect(problems).toEqual([]);
});

const open = async (page: Page) => {
  await page.goto(await agent.open("hello.klein"));
  await page.waitForFunction(painted);
  await expect(page.getByRole("status").first()).toHaveText("Saved to hello.klein");
};
const canvas = (page: Page) => page.locator(".ed-canvas > canvas");
/** A page point of the canvas, from a point measured from its corner. */
const on = async (page: Page, x: number, y: number) => {
  const box = await canvas(page).boundingBox();
  if (!box) throw new Error("no canvas");
  return { x: box.x + x, y: box.y + y };
};
/** The middle of a layer on screen, in page pixels. */
const middleOf = async (page: Page, id: string) => {
  const r = await page.evaluate((id) => window.__klein.screenRect(id), id);
  if (!r) throw new Error(`${id} is not on the canvas`);
  return on(page, r.x + r.w / 2, r.y + r.h / 2);
};
const homeX = () =>
  (
    JSON.parse(readFileSync(join(klein.root, "hello.klein"), "utf8")).nodes as {
      id: string;
      props: { x?: number };
    }[]
  ).find((n) => n.id === "n_home")?.props.x;
const drag = (page: Page) => page.evaluate(() => window.__klein.drag);

for (const leave of ["blur", "visibilitychange"] as const) {
  test(`Space held when the window loses the keyboard (${leave}) does not pan the next drag`, async ({
    page,
  }) => {
    await open(page);
    await canvas(page).focus();
    await page.keyboard.down(" ");
    // the key is let go somewhere else, so the canvas never hears its keyup
    await page.evaluate(
      (leave) => (leave === "blur" ? window : document).dispatchEvent(new Event(leave)),
      leave,
    );
    const a = await on(page, 40, 40);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(a.x + 60, a.y + 60, { steps: 4 });
    expect(await drag(page)).toBe("marquee");
    await page.mouse.up();
    await page.keyboard.up(" ");
  });
}

test("a drag in progress when the window loses the keyboard is put back, and nothing is written", async ({
  page,
}) => {
  await open(page);
  await page.getByRole("treeitem", { name: "Home" }).click();
  const a = await middleOf(page, "n_home");
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(a.x + 80, a.y, { steps: 6 });
  expect(await drag(page)).toBe("move");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  expect(await drag(page)).toBeNull();
  await page.mouse.move(a.x + 120, a.y, { steps: 2 });
  await page.mouse.up();
  // a change the person makes after it is the first one written
  await page.getByRole("treeitem", { name: "Home" }).click();
  await canvas(page).press("ArrowRight");
  await expect.poll(homeX).toBe(1);
});

test("a second pointer during a drag is ignored: the first drag goes on and ends as it would have", async ({
  page,
}) => {
  await open(page);
  const cdp = await page.context().newCDPSession(page);
  await page.getByRole("treeitem", { name: "Home" }).click();
  const a = await middleOf(page, "n_home");
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(a.x + 40, a.y, { steps: 4 });
  expect(await drag(page)).toBe("move");
  // a finger comes down on an empty part of the canvas, and lifts
  const b = await on(page, 30, 30);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: b.x, y: b.y }] });
  expect(await drag(page)).toBe("move");
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  expect(await drag(page)).toBe("move");
  await page.mouse.move(a.x + 50, a.y, { steps: 2 });
  await page.mouse.up();
  const zoom = await page.evaluate(() => window.__klein.view.zoom);
  await expect.poll(homeX).toBe(Math.round(50 / zoom));
});
