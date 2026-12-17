// The stage (roadmap M7): a design frame on a 3D phone, a camera that moves, and stills of it from the daemon.
import { expect, type Page, test } from "@playwright/test";
import { type Klein, pixelAt, ready, startKlein } from "./harness.ts";
import { solid, stageScene } from "./stage-fixture.ts";

let klein: Klein;
test.beforeEach(async () => {
  klein = await startKlein("fixtures/hello.klein");
});
test.afterEach(() => klein.stop());

const doc = "hello.klein";
type Agent = Awaited<ReturnType<Klein["agent"]>>;

const showStage = async (page: Page, agent: Agent) => {
  await page.goto(await agent.open(doc));
  await page.waitForFunction(ready);
  await page.getByRole("navigation", { name: "Pages" }).getByRole("button", { name: /Stage/ }).click();
  await page.waitForFunction(() => window.__klein.scene !== null && window.__klein.stage.renders > 0);
};
/** The colour on screen at the middle of the scene shown. */
const sceneMiddle = async (page: Page) => {
  const canvas = page.locator("canvas").first();
  const at = await page.evaluate(() => {
    const k = window.__klein;
    const s = k.scene as { w: number; h: number };
    return { x: (s.w / 2 - k.view.x) * k.view.zoom, y: (s.h / 2 - k.view.y) * k.view.zoom };
  });
  return pixelAt(await canvas.screenshot(), Math.round(at.x), Math.round(at.y));
};
const near = (a: number[], b: number[], within = 12) =>
  a.slice(0, 3).every((v, i) => Math.abs(v - (b[i] as number)) <= within);

test("editing the button's colour on the page changes the phone's screen, with no export", async ({
  page,
}) => {
  const agent = await klein.agent("claude-code");
  const ids = await stageScene(agent);
  await showStage(page, agent);
  await expect.poll(async () => near(await sceneMiddle(page), [0x2b, 0x50, 0xe0])).toBe(true);
  const before = await page.evaluate(() => window.__klein.stage.renders);
  await agent.apply(doc, "Button goes rose", [
    { op: "set", id: ids.$button, props: { fills: solid("#E0306A") } },
  ]);
  await page.waitForFunction((n) => window.__klein.stage.renders > n, before);
  await expect.poll(async () => near(await sceneMiddle(page), [0xe0, 0x30, 0x6a])).toBe(true);
});

test("with the camera selected and Record on, two drags at two times are a two-shot camera move", async ({
  page,
}) => {
  const agent = await klein.agent("claude-code");
  const ids = await stageScene(agent);
  await showStage(page, agent);
  const timeline = page.getByRole("region", { name: "Timeline" });
  await timeline.getByRole("button", { name: "Record" }).click();
  await page.getByRole("treeitem", { name: "stage" }).press("ArrowRight");
  await page.getByRole("treeitem", { name: "Camera" }).click();
  await expect(page.getByRole("complementary", { name: "Properties" })).toContainText("Camera");
  const canvas = await page.locator("canvas").first().boundingBox();
  if (!canvas) throw new Error("no canvas");
  const middle = await page.evaluate(() => {
    const k = window.__klein;
    const s = k.scene as { w: number; h: number };
    return { x: (s.w / 2 - k.view.x) * k.view.zoom, y: (s.h / 2 - k.view.y) * k.view.zoom };
  });
  const drag = async (dx: number) => {
    await page.mouse.move(canvas.x + middle.x, canvas.y + middle.y);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++)
      await page.mouse.move(canvas.x + middle.x + (dx * i) / 10, canvas.y + middle.y);
    await page.mouse.up();
  };
  await timeline.getByRole("slider", { name: "Playhead" }).fill("30"); // 0.5 s
  await drag(100);
  await timeline.getByRole("slider", { name: "Playhead" }).fill("90"); // 1.5 s
  await drag(-200);
  const blocks = async () =>
    (await agent.call("klein_get_outline", { doc, root: ids.$scene, depth: 1 })).nodes.filter(
      (n: { kind: string }) => n.kind === "block",
    ).length;
  await expect.poll(blocks).toBe(2);
  // the camera is somewhere else at each shot, and the screen shows it
  const at = async (frame: number) => {
    await timeline.getByRole("slider", { name: "Playhead" }).fill(String(frame));
    await page.waitForFunction((t) => Math.abs(window.__klein.t - t) < 1e-6, frame / 60);
    return page.locator("canvas").first().screenshot();
  };
  const [a, b] = [await at(30), await at(90)];
  expect(Buffer.compare(a, b)).not.toBe(0);
});

test("new text is readable on the dark pasteboard, and the font field keeps its name on one line", async ({
  page,
}) => {
  const agent = await klein.agent("claude-code");
  await page.goto(await agent.open(doc));
  await page.waitForFunction(ready);
  await page.locator("canvas").first().press("t");
  const canvas = await page.locator("canvas").first().boundingBox();
  if (!canvas) throw new Error("no canvas");
  const home = await page.evaluate(() => window.__klein.screenRect("n_home"));
  if (!home) throw new Error("no frame");
  await page.mouse.click(canvas.x + home.x + home.w + 60, canvas.y + home.y + 40); // on the pasteboard, beside the frame
  await page.keyboard.type("Fresh words");
  await page.mouse.click(canvas.x + home.x + home.w + 400, canvas.y + home.y + 300); // a click outside ends the typing
  const texts = await agent.call("klein_find_nodes", { doc, where: { kind: "text" } });
  const ids = texts.matches.map((m: { id: string }) => m.id);
  const node = (await agent.call("klein_get_nodes", { doc, ids })).nodes.find(
    (n: { props: { content?: string } }) => n.props.content === "Fresh words",
  );
  expect(node.props.fills).toEqual([{ kind: "solid", color: "#F5F5F7" }]);
  // the font field is one line high, as the weight beside it
  const panel = page.getByRole("complementary", { name: "Properties" });
  const font = await panel.getByLabel("Font", { exact: true }).boundingBox();
  const weight = await panel.getByLabel("Weight").boundingBox();
  expect(font?.height).toBe(weight?.height);
  expect(
    await panel.getByLabel("Font", { exact: true }).evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
  ).toBe(true);
});
