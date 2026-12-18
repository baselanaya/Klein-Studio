// Designing by hand is comfortable (roadmap M5): snapping and guides, alignment, copies, the command palette.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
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

const labels = async () =>
  ((await agent.call("klein_get_history", { doc })).entries as { label: string }[])
    .map((e) => e.label)
    .toReversed();
const three = () =>
  agent.apply(doc, "Three boxes", [
    rect("Alpha", 100, 100, 50, 50),
    rect("Bravo", 200, 130, 50, 50),
    rect("Charlie", 400, 110, 50, 50),
  ]);
const axe = async (page: Page, include: string) =>
  (await new AxeBuilder({ page }).include(include).analyze()).violations.map(
    (v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).join("; ")})`,
  );

test("align, distribute, wrap in auto layout and duplicate: each is one change", async ({ page }) => {
  await three();
  await expect(page.getByRole("treeitem", { name: "Charlie" })).toBeVisible();
  const panel = page.getByRole("complementary", { name: "Properties" });
  await page.locator("canvas").press("Control+a");
  await panel.getByRole("button", { name: "Align top" }).click();
  await expect.poll(() => ["Alpha", "Bravo", "Charlie"].map((n) => props(n).y)).toEqual([100, 100, 100]);
  await panel.getByRole("button", { name: "Distribute horizontally" }).click();
  await expect.poll(() => props("Bravo").x).toBe(250); // 100 between each
  expect(props("Alpha").x).toBe(100);
  expect(props("Charlie").x).toBe(400);

  await page.locator("canvas").press("Shift+A");
  await expect
    .poll(() => nodes().find((n) => n.kind === "frame")?.props)
    .toMatchObject({
      x: 100,
      y: 100,
      w: "hug",
      h: "hug",
      layout: "row",
      gap: 100,
    });
  const frame = nodes().find((n) => n.kind === "frame");
  expect(
    nodes()
      .filter((n) => n.parent === frame?.id)
      .map((n) => n.name),
  ).toEqual(["Alpha", "Bravo", "Charlie"]);
  await expect(page.getByRole("treeitem", { name: "Frame 1" })).toHaveAttribute("aria-selected", "true");

  await page.locator("canvas").press("Control+d");
  await expect.poll(() => nodes().filter((n) => n.kind === "frame").length).toBe(2);
  expect(nodes().filter((n) => n.name === "Bravo").length).toBe(2);
  expect(await labels()).toEqual([
    "Three boxes",
    "Align top",
    "Distribute horizontally",
    "Add auto layout",
    "Duplicate Frame 1",
  ]);
});

test("auto layout in the panel: direction, gap, padding, alignment; a layer is fixed, hugs or fills", async ({
  page,
}) => {
  await agent.apply(doc, "A frame", [
    {
      op: "create",
      ref: "$f",
      kind: "frame",
      name: "Row",
      at: { parent: "p1" },
      props: { x: 100, y: 100, w: 300, h: 200 },
    },
    rect("Alpha", 0, 0, 50, 50, "$f"),
    rect("Bravo", 100, 0, 50, 50, "$f"),
  ]);
  const panel = page.getByRole("complementary", { name: "Properties" });
  await page.getByRole("treeitem", { name: "Row" }).press("Space");
  const frame = () => nodes().find((n) => n.name === "Row")?.props ?? {};

  await panel.getByRole("radiogroup", { name: "Layout" }).getByRole("radio", { name: "Column" }).click();
  await expect.poll(frame).toMatchObject({ layout: "column" });
  await panel.getByLabel("Gap", { exact: true }).fill("16");
  await panel.getByLabel("Gap", { exact: true }).press("Enter");
  // padding is two fields, one per axis, until one side is asked for
  await panel.getByLabel("Padding horizontal").fill("8");
  await panel.getByLabel("Padding horizontal").press("Enter");
  await expect.poll(frame).toMatchObject({ padding: [0, 8, 0, 8] });
  await panel.getByRole("button", { name: "Padding per side" }).click();
  await panel.getByLabel("Padding right").fill("0");
  await panel.getByLabel("Padding right").press("Enter");
  await panel.getByLabel("Padding left").fill("24");
  await panel.getByLabel("Padding left").press("Enter");
  await expect.poll(frame).toMatchObject({ gap: 16, padding: [0, 0, 0, 24] });
  await panel
    .getByRole("radiogroup", { name: "Align children" })
    .getByRole("radio", { name: "Center" })
    .click();
  await panel
    .getByRole("radiogroup", { name: "Distribute children" })
    .getByRole("radio", { name: "Between" })
    .click();
  await expect.poll(frame).toMatchObject({ crossAlign: "center", mainAlign: "space-between" });

  // the frame hugs what is in it: 50 wide and 24 of padding
  await panel.getByLabel("Horizontal sizing").selectOption("hug");
  await expect.poll(frame).toMatchObject({ w: "hug" });
  await expect(panel.getByLabel("Width", { exact: true })).toHaveValue("74");
  await panel.getByLabel("Horizontal sizing").selectOption("fixed");
  await expect.poll(frame).toMatchObject({ w: 74 }); // fixed where it stood
  expect(await axe(page, ".ed-right")).toEqual([]);

  // a layer in it fills the width that is left
  await page.getByRole("treeitem", { name: "Row" }).press("ArrowRight");
  await page.getByRole("treeitem", { name: "Alpha" }).press("Space");
  await panel.getByLabel("Horizontal sizing").selectOption("fill");
  await expect.poll(() => props("Alpha").w).toBe("fill");
  expect(await axe(page, ".ed-right")).toEqual([]);
});

test("copy, cut and paste go through the system clipboard, children and all", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await agent.apply(doc, "A frame", [
    {
      op: "create",
      ref: "$f",
      kind: "frame",
      name: "Row",
      at: { parent: "p1" },
      props: { x: 100, y: 100, w: 300, h: 200 },
    },
    rect("Alpha", 10, 10, 50, 50, "$f"),
  ]);
  await page.getByRole("treeitem", { name: "Row" }).press("Space");
  const canvas = page.locator("canvas");
  await canvas.press("Control+c");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('"klein":"clip"');
  await canvas.press("Escape"); // nothing selected: the copy goes on the page
  await canvas.press("Control+v");
  await expect.poll(() => nodes().filter((n) => n.name === "Row").length).toBe(2);
  expect(nodes().filter((n) => n.name === "Alpha").length).toBe(2);
  // what was pasted is selected; cut takes it away again and keeps it on the clipboard
  await expect(page.getByRole("treeitem", { selected: true })).toHaveText(/Row/);
  await canvas.press("Control+x");
  await expect.poll(() => nodes().filter((n) => n.name === "Row").length).toBe(1);
  await canvas.press("Control+v");
  await expect.poll(() => nodes().filter((n) => n.name === "Row").length).toBe(2);
  expect(await labels()).toEqual(["A frame", "Paste Row", "Cut Row", "Paste Row"]);

  // words from anywhere else become a text layer
  await page.evaluate(() => navigator.clipboard.writeText("Account settings"));
  await canvas.press("Escape");
  await canvas.press("Control+v");
  await expect.poll(() => nodes().find((n) => n.kind === "text")?.props.content).toBe("Account settings");
});

test("the command palette runs what the keyboard and the panels do", async ({ page }) => {
  await three();
  await expect(page.getByRole("treeitem", { name: "Charlie" })).toBeVisible();
  const canvas = page.locator("canvas");
  await canvas.press("Control+a");
  await canvas.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  const input = palette.getByRole("combobox");
  await expect(input).toBeFocused();
  await expect(palette).toHaveCSS("opacity", "1"); // it has faded in
  expect(await axe(page, "dialog")).toEqual([]);

  await input.fill("ali le");
  const options = palette.getByRole("option");
  await expect(options).toHaveText([/Align left/]);
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(palette).toBeHidden();
  await expect.poll(() => ["Alpha", "Bravo", "Charlie"].map((n) => props(n).x)).toEqual([100, 100, 100]);
  await expect(canvas).toBeFocused(); // back where the person was

  // arrows move through the list; a tool is a command too
  await canvas.press("Control+k");
  await input.fill("tool");
  await page.keyboard.press("ArrowDown");
  const active = await input.getAttribute("aria-activedescendant");
  await expect(palette.locator(`#${active}`)).toHaveAttribute("aria-selected", "true");
  await expect(palette.locator(`#${active}`)).toContainText("Frame");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("toolbar").getByRole("button", { name: /Frame/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // nothing found says so; Escape closes and changes nothing
  await canvas.press("Control+k");
  await input.fill("zzzz");
  await expect(palette.getByRole("status")).toHaveText("No command matches “zzzz”");
  await expect(palette).toHaveCSS("opacity", "1"); // it has faded in
  expect(await axe(page, "dialog")).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(palette).toBeHidden();
  expect(await labels()).toEqual(["Three boxes", "Align left"]);

  // Enter that arrives before the list has narrowed (here: while the input event is still on its way to React)
  // runs the match for what the input says, not the first command, Undo
  await canvas.press("Control+k");
  await expect(input).toBeFocused();
  await input.evaluate((el: HTMLInputElement) => {
    el.addEventListener(
      "input",
      () => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })),
      { once: true },
    );
    el.value = "ali to";
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await expect(palette).toBeHidden();
  await expect.poll(labels).toEqual(["Three boxes", "Align left", "Align top"]);
});

test("a frame's name can be pressed where it lies in the turn zone of the selected frame beside it", async ({
  page,
}) => {
  const frame = (name: string, x: number) => ({
    op: "create",
    kind: "frame",
    name,
    at: { parent: "p1" },
    props: { x, y: 0, w: 300, h: 300, fills: [{ kind: "solid", color: "#FFFFFF" }] },
  });
  await agent.apply(doc, "Two frames", [frame("Alpha", 0), frame("Bravo", 320)]);
  await expect(page.getByRole("treeitem", { name: "Bravo" })).toBeVisible();
  // four screen pixels apart, as two frames are when the page is zoomed far out
  const zoom = (await at(page, "Alpha")).zoom;
  const bravo = nodes().find((n) => n.name === "Bravo")?.id;
  await agent.apply(doc, "Closer", [{ op: "set", id: bravo, props: { x: 300 + 4 / zoom } }]);
  const corner = async (name: string) => {
    const id = await page.getByRole("treeitem", { name }).getAttribute("data-id");
    const box = await page.locator("canvas").boundingBox();
    const r = await page.evaluate((id) => window.__klein.screenRect(id as string), id);
    if (!box || !r) throw new Error(`${name} is not on the canvas`);
    return { x: box.x + r.x + 8, y: box.y + r.y - 10 }; // on its name, above its top left corner
  };
  await expect
    .poll(async () => (await corner("Bravo")).x - (await corner("Alpha")).x)
    .toBeCloseTo((300 + 4 / zoom) * (await at(page, "Alpha")).zoom, 0);
  const a = await corner("Alpha");
  await page.mouse.click(a.x, a.y);
  await expect(page.getByRole("treeitem", { name: "Alpha" })).toHaveAttribute("aria-selected", "true");
  await page.waitForFunction(() => window.__klein.handles.length > 0);

  const b = await corner("Bravo"); // 12 px from Alpha's top right corner: inside its turn zone
  await page.mouse.move(b.x, b.y);
  await page.mouse.down();
  expect(await page.evaluate(() => window.__klein.drag)).toBe("move");
  await page.mouse.up();
  await expect(page.getByRole("treeitem", { name: "Bravo" })).toHaveAttribute("aria-selected", "true");
  expect(await labels()).toEqual(["Two frames", "Closer"]); // nothing was turned
});

test("dragging a layer row to the edge of a long list scrolls the list", async ({ page }) => {
  await agent.apply(
    doc,
    "Forty rows",
    Array.from({ length: 40 }, (_, i) => rect(`Row ${String(i + 1).padStart(2, "0")}`, 0, i * 30, 100, 20)),
  );
  const tree = page.getByRole("tree", { name: "Layers" });
  await expect(tree.getByRole("treeitem")).toHaveCount(40);
  const box = await tree.boundingBox();
  const first = await tree.getByRole("treeitem").first().boundingBox();
  if (!box || !first) throw new Error("no tree");
  expect(await tree.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  await page.mouse.move(first.x + 40, first.y + 10);
  await page.mouse.down();
  await page.mouse.move(first.x + 40, first.y + 60, { steps: 4 });
  await page.mouse.move(first.x + 40, box.y + box.height - 6, { steps: 6 });
  // held still at the bottom edge, the list keeps coming
  await expect.poll(() => tree.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
  await page.mouse.move(first.x + 40, box.y + box.height - 60, { steps: 3 });
  const held = await tree.evaluate((el) => el.scrollTop);
  await page.waitForTimeout(150);
  expect(await tree.evaluate((el) => el.scrollTop)).toBe(held); // away from the edge it stops
  await page.keyboard.press("Escape");
  await page.mouse.up();
});
