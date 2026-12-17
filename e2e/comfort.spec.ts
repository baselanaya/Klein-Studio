// Designing by hand is comfortable (roadmap M5): snapping and guides, alignment, copies, the command palette.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Klein, painted, startKlein } from "./harness.ts";

let klein: Klein;
let agent: Awaited<ReturnType<Klein["agent"]>>;
let problems: string[];
const doc = "blank.klein";
test.beforeEach(async ({ page }) => {
  klein = await startKlein("fixtures/blank.klein");
  agent = await klein.agent("claude-code");
  problems = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(String(e)));
  await page.goto(await agent.open(doc));
  await page.waitForFunction(painted);
});
test.afterEach(async () => {
  await klein.stop();
  expect(problems).toEqual([]);
});

type FileNode = { id: string; name: string; kind: string; parent: string; props: Record<string, unknown> };
const nodes = (): FileNode[] => JSON.parse(readFileSync(join(klein.root, doc), "utf8")).nodes;
const props = (name: string) => {
  const n = nodes().find((x) => x.name === name);
  if (!n) throw new Error(`no layer named ${name}`);
  return n.props as Record<string, number>;
};
const rect = (name: string, x: number, y: number, w: number, h: number, parent = "p1") => ({
  op: "create",
  kind: "rect",
  name,
  at: { parent },
  props: { x, y, w, h },
});
/** The middle of a layer in the page's pixels, and the zoom. */
async function at(page: Page, name: string) {
  const id = await page.getByRole("treeitem", { name }).getAttribute("data-id");
  const box = await page.locator("canvas").boundingBox();
  const r = await page.evaluate((id) => window.__klein.screenRect(id as string), id);
  const zoom = await page.evaluate(() => window.__klein.view.zoom);
  if (!box || !r) throw new Error(`${name} is not on the canvas`);
  return { x: box.x + r.x + r.w / 2, y: box.y + r.y + r.h / 2, zoom };
}
/** Presses on a layer and moves by a distance in page units, without letting go. */
async function pull(page: Page, name: string, dx: number, dy: number) {
  const a = await at(page, name);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(a.x + dx * a.zoom, a.y + dy * a.zoom, { steps: 6 });
  await page.waitForFunction(() => window.__klein.drag === "move" && window.__klein.previews.length > 0);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}
const probe = (page: Page) =>
  page.evaluate(() => ({ guides: window.__klein.guides, distances: window.__klein.distances }));

test("a moved layer snaps to its neighbour's edge and shows the guide; Ctrl moves it freely; Alt reads the gaps", async ({
  page,
}) => {
  await agent.apply(doc, "Two boxes", [rect("Alpha", 100, 100, 100, 100), rect("Bravo", 300, 110, 80, 80)]);
  await expect(page.getByRole("treeitem", { name: "Bravo" })).toBeVisible();

  // B's top would be at 103: three from A's top
  await pull(page, "Bravo", 20, -7);
  expect((await probe(page)).guides).toEqual([{ axis: "y", at: 100 }]);
  await page.mouse.up();
  await expect.poll(() => props("Bravo").y).toBe(100);
  expect(props("Bravo").x).toBe(320);
  await expect.poll(async () => (await probe(page)).guides).toEqual([]); // the guides go with the drag

  // Alt reads out the gaps around the selection: A ends at 200, B begins at 320
  expect((await probe(page)).distances).toEqual([]);
  await page.keyboard.down("Alt");
  await expect.poll(async () => (await probe(page)).distances).toEqual([120]);
  await page.keyboard.up("Alt");
  await expect.poll(async () => (await probe(page)).distances).toEqual([]);

  // with Ctrl held nothing pulls: four down stays four down
  await page.keyboard.down("Control");
  await pull(page, "Bravo", 0, 4);
  expect((await probe(page)).guides).toEqual([]);
  await page.mouse.up();
  await page.keyboard.up("Control");
  await expect.poll(() => props("Bravo").y).toBe(104);
});
