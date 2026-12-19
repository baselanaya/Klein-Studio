// The pen tool and point editing (roadmap M13, v1 §6): a path drawn with clicks and a drag, then a handle bent.
// The file on disk is the witness.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Klein, painted, startKlein } from "./harness.ts";

let klein: Klein;
let problems: string[];
test.beforeEach(async ({ page }) => {
  klein = await startKlein("fixtures/blank.klein");
  problems = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(String(e)));
});
test.afterEach(async () => {
  await klein.stop();
  expect(problems).toEqual([]);
});

type FileNode = { id: string; kind: string; name: string; props: Record<string, unknown> };
const paths = (): FileNode[] =>
  (JSON.parse(readFileSync(join(klein.root, "blank.klein"), "utf8")).nodes as FileNode[]).filter(
    (n) => n.kind === "path",
  );
/** A canvas point (from the canvas's corner) in the page's pixels. */
async function on(page: Page, x: number, y: number) {
  const box = await page.locator("canvas").boundingBox();
  if (!box) throw new Error("no canvas");
  return { x: box.x + x, y: box.y + y };
}
/** The numbers of a path's d, moved to page coordinates by its x and y. */
const absolute = (n: FileNode) => {
  const nums =
    String(n.props.d)
      .match(/-?[\d.]+/g)
      ?.map(Number) ?? [];
  const all = nums.map((v, i) => v + Number(i % 2 ? n.props.y : n.props.x));
  return Object.assign((i: number) => all[i] ?? Number.NaN, { all });
};

test("the pen draws corners with clicks and a smooth point with a drag; a handle bends the curve", async ({
  page,
}) => {
  const agent = await klein.agent("claude-code");
  await page.goto(await agent.open("blank.klein"));
  await page.waitForFunction(painted);
  await page.locator("canvas").focus();
  await page.keyboard.press("p");
  await expect(page.getByRole("button", { name: "Pen", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  const zoom = await page.evaluate(() => window.__klein.view.zoom);
  for (const [x, y] of [
    [200, 200],
    [400, 200],
  ] as const) {
    const at = await on(page, x, y);
    await page.mouse.click(at.x, at.y);
  }
  // the third anchor is dragged out: its handles go 60 px each way
  const third = await on(page, 400, 400);
  await page.mouse.move(third.x, third.y);
  await page.mouse.down();
  await page.mouse.move(third.x + 60, third.y, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.press("Enter");

  await expect.poll(() => paths().length).toBe(1);
  const drawn = paths()[0] as FileNode;
  expect(drawn.name).toBe("Path 1");
  // M, a line to the corner, and a curve whose last handle is the mirror of the drag
  expect(String(drawn.props.d)).toMatch(/^M[-\d. ]+L[-\d. ]+C[-\d. ]+$/);
  const a = absolute(drawn);
  const k = 1 / zoom;
  expect(a(0)).toBeCloseTo(a(2) - 200 * k, 0); // the first anchor 200 px left of the second
  expect(a(6)).toBeCloseTo(a(8) - 60 * k, 0); // in handle: 60 px left of the third anchor
  expect(a(7)).toBeCloseTo(a(9), 0);
  await expect(page.getByRole("button", { name: "Move", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // Enter on the selected path shows its points; its third anchor's in handle is dragged 40 px down
  await page.locator("canvas").focus();
  await page.keyboard.press("Enter");
  const handle = await page.waitForFunction(() =>
    window.__klein.points.find((p) => p.part === "in" && p.i === 2),
  );
  const h = (await handle.jsonValue()) as { x: number; y: number };
  const from = await on(page, h.x, h.y);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, from.y + 40, { steps: 6 });
  await page.mouse.up();

  await expect.poll(() => String(paths()[0]?.props.d)).not.toBe(drawn.props.d);
  const b = absolute(paths()[0] as FileNode);
  expect(b(6)).toBeCloseTo(a(6), 0);
  expect(b(7)).toBeCloseTo(a(7) + 40 * k, 0); // the handle went down
  expect(b.all.slice(8)).toEqual(a.all.slice(8).map((v) => expect.closeTo(v, 1))); // its anchor stayed
  const history = (await agent.call("klein_get_history", { doc: "blank.klein" })).entries as {
    label: string;
  }[];
  expect(history.map((e) => e.label).slice(0, 2)).toEqual(["Edit path", "Draw path"]);
});
