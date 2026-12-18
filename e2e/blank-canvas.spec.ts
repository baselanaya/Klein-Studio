// M10 fix 6 (eval bug 5): a GPU canvas that shows nothing is noticed, said, and replaced by the CPU's.
import { expect, type Page, test } from "@playwright/test";
import { type Klein, pixelAt, ready, startKlein } from "./harness.ts";

let klein: Klein;
test.beforeEach(async () => {
  klein = await startKlein("fixtures/hello.klein");
});
test.afterEach(() => klein.stop());

/** The canvas the person sees: the CPU's when it has been laid over the GPU's. */
const shown = (page: Page) => page.locator(".ed-canvas canvas").last();
const BLUE = "#2B50E0";
/** Home, filled blue so that what the canvas shows of it can be told from white and from the pasteboard. */
const open = async (page: Page) => {
  const agent = await klein.agent();
  await agent.apply("hello.klein", "Fill", [
    { op: "set", id: "n_home", props: { fills: [{ kind: "solid", color: BLUE }] } },
  ]);
  await page.goto(await agent.open("hello.klein"));
  await page.waitForFunction(ready);
};
/** The middle of the Home frame, on screen, is its fill and not white or the bare pasteboard. */
const drawsHome = async (page: Page) => {
  const r = await page.evaluate(() => window.__klein.screenRect("n_home"));
  if (!r) throw new Error("Home is not on screen");
  const px = await pixelAt(
    await shown(page).screenshot(),
    Math.round(r.x + r.w / 2),
    Math.round(r.y + r.h / 2),
  );
  const want = [1, 3, 5].map((i) => Number.parseInt(BLUE.slice(i, i + 2), 16));
  return want.every((v, i) => Math.abs(v - (px[i] as number)) <= 12);
};

test("a lost GPU context: the canvas says so and keeps drawing on the CPU", async ({ page }) => {
  await open(page);
  expect(await page.evaluate(() => window.__klein.gl)).toMatch(/^webgl: /);
  await page.evaluate(() => {
    const gl = document.querySelector<HTMLCanvasElement>(".ed-canvas canvas")?.getContext("webgl2");
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  });
  await expect.poll(() => page.evaluate(() => window.__klein.gl)).toBe("software");
  await expect(page.getByRole("alert")).toContainText("drawing on the CPU");
  expect(await page.evaluate(() => window.__klein.fallback)).toMatch(/took the GPU context away/);
  await expect.poll(() => drawsHome(page)).toBe(true);
  // the canvas still takes the pointer: a click on Home, below its text, selects it
  const r = await page.evaluate(() => window.__klein.screenRect("n_home"));
  await page
    .locator(".ed-canvas canvas")
    .first()
    .click({ position: { x: (r?.x ?? 0) + (r?.w ?? 0) / 2, y: (r?.y ?? 0) + (r?.h ?? 0) - 10 } });
  await expect(
    page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: "Home" }),
  ).toHaveAttribute("aria-selected", "true");
});

// M11 Task 13: the eval's white tabs were a context lost in Chrome's first second (its GPU process starting
// over); Chrome gives such a context back a moment later, and the canvas goes back to the GPU
test("a lost GPU context the browser gives back: drawing returns to the GPU", async ({ page }) => {
  await open(page);
  const canvases = await page.locator(".ed-canvas canvas").count();
  await page.evaluate(() => {
    const gl = document.querySelector<HTMLCanvasElement>(".ed-canvas canvas")?.getContext("webgl2");
    const lose = gl?.getExtension("WEBGL_lose_context");
    (window as unknown as { lose: unknown }).lose = lose;
    lose?.loseContext();
  });
  await expect.poll(() => page.evaluate(() => window.__klein.gl)).toBe("software");
  await page.evaluate(() => (window as unknown as { lose: WEBGL_lose_context }).lose.restoreContext());
  await expect.poll(() => page.evaluate(() => window.__klein.gl)).toMatch(/^webgl: /);
  expect(await page.evaluate(() => window.__klein.fallback)).toBeNull();
  await expect(page.getByRole("alert")).toContainText("The GPU is back");
  await expect(page.locator(".ed-canvas canvas")).toHaveCount(canvases);
  await expect.poll(() => drawsHome(page)).toBe(true);
});

test("first frames that never reach the screen (a shader that failed): the CPU draws instead", async ({
  page,
}) => {
  // what a broken driver does: every frame reads back white, whatever was drawn
  await page.addInitScript(() => {
    const read = WebGL2RenderingContext.prototype.readPixels;
    WebGL2RenderingContext.prototype.readPixels = function (
      this: WebGL2RenderingContext,
      ...args: unknown[]
    ) {
      (read as (...a: unknown[]) => void).apply(this, args);
      const out = args[6];
      if (out instanceof Uint8Array) out.fill(255);
    } as typeof read;
  });
  await open(page);
  expect(await page.evaluate(() => window.__klein.gl)).toBe("software");
  expect(await page.evaluate(() => window.__klein.fallback)).toMatch(/did not reach the screen/);
  await expect(page.getByRole("alert")).toContainText("drawing on the CPU");
  await expect.poll(() => drawsHome(page)).toBe(true);
});
