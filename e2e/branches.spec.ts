// Explorations (M15, v1-product §13.1): agents work three branches, the person compares them side by side in the
// editor, merges one with a conflict shown, and takes the merge back in one undo.
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { type Klein, ready, startKlein } from "./harness.ts";

let klein: Klein;
test.beforeEach(async () => {
  klein = await startKlein("fixtures/hello.klein");
});
test.afterEach(() => klein.stop());

const doc = "hello.klein";
const fill = (color: string) => [{ kind: "solid", color }];

test("three branches side by side; merging one shows its conflict; one undo takes the merge back", async ({
  page,
}) => {
  const agent = await klein.agent("claude-code");
  const colors = { red: "#E5484D", green: "#30A46C", blue: "#0090FF" };
  for (const [name, color] of Object.entries(colors)) {
    await agent.apply(doc, `Fork ${name}`, [{ op: "branch", name }]);
    await agent.apply(`${doc}#${name}`, `Paint the card ${name}`, [
      { op: "set", id: "n_card", props: { w: 200, h: 120, fills: fill(color) } },
    ]);
  }
  // main changes the card's width after the forks: a cell both sides changed
  await agent.apply(doc, "Widen the card", [{ op: "set", id: "n_card", props: { w: 300 } }]);
  await page.goto(await agent.open(doc));
  await page.waitForFunction(ready);

  await page.getByRole("button", { name: /^Branches/ }).click();
  for (const name of Object.keys(colors)) await page.getByRole("menuitemcheckbox", { name }).click();
  await page.keyboard.press("Escape");
  const compare = page.getByRole("region", { name: "Branches side by side" });
  for (const name of Object.keys(colors)) {
    const column = compare.getByRole("region", { name: `Branch ${name}` });
    await expect(column.getByRole("img", { name: `The page on branch ${name}` })).toBeVisible();
    await expect(column).toContainText("1 change");
  }
  // each picture is its branch's: the card's colour is in it
  const has = async (name: string, rgb: [number, number, number]) =>
    page.evaluate(
      async ({ alt, rgb }) => {
        const img = [...document.images].find((i) => i.alt === alt) as HTMLImageElement;
        await img.decode();
        const c = new OffscreenCanvas(img.naturalWidth, img.naturalHeight);
        const g = c.getContext("2d") as OffscreenCanvasRenderingContext2D;
        g.drawImage(img, 0, 0);
        const d = g.getImageData(0, 0, c.width, c.height).data;
        for (let i = 0; i < d.length; i += 4)
          if (
            Math.abs((d[i] ?? 0) - rgb[0]) +
              Math.abs((d[i + 1] ?? 0) - rgb[1]) +
              Math.abs((d[i + 2] ?? 0) - rgb[2]) <
            12
          )
            return true;
        return false;
      },
      { alt: `The page on branch ${name}`, rgb },
    );
  expect(await has("red", [0xe5, 0x48, 0x4d])).toBe(true);
  expect(await has("red", [0x30, 0xa4, 0x6c])).toBe(false);
  expect(await has("green", [0x30, 0xa4, 0x6c])).toBe(true);
  expect(await has("blue", [0x00, 0x90, 0xff])).toBe(true);
  expect(
    (await new AxeBuilder({ page }).include(".ed-branches").analyze()).violations.map((v) => v.id),
  ).toEqual([]);

  const card = async () => (await agent.call("klein_get_nodes", { doc, ids: ["n_card"] })).nodes[0].props;
  const green = compare.getByRole("region", { name: "Branch green" });
  await green.getByRole("button", { name: "Merge" }).click();
  await expect(green).toContainText("1 conflict, kept as main has them");
  await expect(green).toContainText(/main 300, green 200/);
  await expect(page.getByRole("alert")).toContainText("Merged “green” into main");
  // over the pictures, not under them
  await expect(page.getByRole("alert")).toBeVisible();
  const at = await page.getByRole("alert").boundingBox();
  if (!at) throw new Error("no notice");
  expect(
    await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest(".ed-notice") !== null, {
      x: at.x + at.width / 2,
      y: at.y + at.height / 2,
    }),
  ).toBe(true);
  await expect.poll(async () => (await card()).fills).toEqual(fill(colors.green));
  expect((await card()).w).toBe(300);
  // the other branches are as they were
  const red = await agent.call("klein_get_nodes", { doc: `${doc}#red`, ids: ["n_card"] });
  expect(red.nodes[0].props.fills).toEqual(fill(colors.red));

  // one undo takes the whole merge back
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await card()).fills).toBeUndefined();
  expect((await card()).w).toBe(300);
  const history = await agent.call("klein_get_history", { doc });
  expect(history.entries.slice(0, 2).map((e: { label: string }) => e.label)).toEqual([
    "Undo: Merge green",
    "Merge green",
  ]);
});
