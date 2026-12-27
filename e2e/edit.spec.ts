// A person designs in the editor (roadmap M4): real Chrome, a real daemon, and the file on disk as the witness.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Klein, painted, startKlein } from "./harness.ts";

let klein: Klein;
let agent: Awaited<ReturnType<Klein["agent"]>>;
let problems: string[];
test.beforeEach(async ({ page }) => {
  klein = await startKlein("fixtures/blank.klein", "fixtures/hello.klein");
  agent = await klein.agent("claude-code");
  problems = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(String(e)));
});
test.afterEach(async () => {
  await klein.stop();
  expect(problems).toEqual([]);
});

type FileNode = {
  id: string;
  kind: string;
  name: string;
  parent: string | null;
  props: Record<string, unknown>;
};
/** The document as it is on disk: what the daemon saved, not what the tab believes. */
const text = (doc: string) => readFileSync(join(klein.root, doc), "utf8");
const nodes = (doc: string): FileNode[] => JSON.parse(text(doc)).nodes;
const named = (doc: string, name: string) => {
  const n = nodes(doc).find((x) => x.name === name);
  if (!n) throw new Error(`no layer named ${name} in ${doc}`);
  return n;
};
const history = async (doc: string) =>
  // oldest first
  (
    (await agent.call("klein_get_history", { doc })).entries as {
      label: string;
      actor: { kind: string; name: string };
    }[]
  ).toReversed();

async function open(page: Page, doc: string) {
  await page.goto(await agent.open(doc));
  await page.waitForFunction(painted);
  await expect(page.getByRole("status").first()).toHaveText(`Saved to ${doc}`);
}
const canvas = (page: Page) => page.locator("canvas");
/** A point on the canvas, in the page's own pixels, from a point measured from the canvas's corner. */
async function on(page: Page, x: number, y: number) {
  const box = await canvas(page).boundingBox();
  if (!box) throw new Error("no canvas");
  return { x: box.x + x, y: box.y + y };
}
/** Presses at one canvas point and lets go at another, moving through the points between as a hand does. */
async function drag(
  page: Page,
  from: [number, number],
  to: [number, number],
  opts: { release?: boolean } = {},
) {
  const a = await on(page, ...from);
  const b = await on(page, ...to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  if (opts.release !== false) await page.mouse.up();
}
const tool = async (page: Page, key: string) => {
  await canvas(page).focus();
  await page.keyboard.press(key);
};
/** Where a layer is on the canvas, by its name in the layers tree. */
async function where(page: Page, name: string) {
  const id = await page.getByRole("treeitem", { name }).first().getAttribute("data-id");
  const r = await page.evaluate((id) => window.__klein.screenRect(id as string), id);
  if (!r) throw new Error(`${name} is not on the canvas`);
  return { ...r, cx: r.x + r.w / 2, cy: r.y + r.h / 2 };
}
const handle = async (page: Page, which: string) => {
  const found = await page.waitForFunction(
    (w) => window.__klein.drag === null && window.__klein.handles.find((x) => x.handle === w),
    which,
  );
  return (await found.jsonValue()) as { handle: string; x: number; y: number };
};
/** A frame and three rectangles in it, drawn with the tools. */
async function drawCard(page: Page) {
  await tool(page, "f");
  await drag(page, [300, 200], [700, 500]);
  await expect(page.getByRole("treeitem", { name: "Frame 1" })).toHaveAttribute("aria-selected", "true");
  for (const [i, x] of [340, 460, 580].entries()) {
    await tool(page, "r");
    await drag(page, [x, 240], [x + 100, 300]);
    await expect(page.getByRole("treeitem", { name: `Rectangle ${i + 1}` })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  }
}

test("draw a frame and three layers in it, move one, resize it: each drag is one change by the person", async ({
  page,
}) => {
  await open(page, "blank.klein");
  await drawCard(page);
  const frame = named("blank.klein", "Frame 1");
  expect(frame.props).toMatchObject({ x: 300, y: 200, w: 400, h: 300 });
  // a layer drawn over a frame is inside it, placed in the frame's own coordinates
  const one = named("blank.klein", "Rectangle 1");
  expect([one.parent, one.props]).toMatchObject([frame.id, { x: 40, y: 40, w: 100, h: 60 }]);
  expect(named("blank.klein", "Rectangle 3").props).toMatchObject({ x: 280, y: 40 });
  await expect(page.getByRole("button", { name: "Move", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // move: the layer goes exactly as far as the pointer
  const r = await where(page, "Rectangle 1");
  await drag(page, [r.cx, r.cy], [r.cx + 50, r.cy + 30]);
  await expect
    .poll(() => named("blank.klein", "Rectangle 1").props)
    .toMatchObject({ x: 90, y: 70, w: 100, h: 60 });

  // resize: the corner follows the pointer, the opposite corner stays
  const se = await handle(page, "se");
  await drag(page, [se.x, se.y], [se.x + 20, se.y + 10]);
  await expect
    .poll(() => named("blank.klein", "Rectangle 1").props)
    .toMatchObject({ x: 90, y: 70, w: 120, h: 70 });

  // turn: from just outside a corner; Shift lands on a multiple of 15 degrees
  const ne = await handle(page, "ne");
  await page.keyboard.down("Shift");
  await drag(page, [ne.x + 14, ne.y - 14], [ne.x + 40, ne.y + 30]);
  await page.keyboard.up("Shift");
  await expect.poll(() => Number(named("blank.klein", "Rectangle 1").props.rotation) % 15).toBe(0);
  expect(named("blank.klein", "Rectangle 1").props.rotation).not.toBe(0);

  const entries = await history("blank.klein");
  expect(entries.map((e) => e.label)).toEqual([
    "Draw frame",
    "Draw rectangle",
    "Draw rectangle",
    "Draw rectangle",
    "Move Rectangle 1",
    "Resize Rectangle 1",
    "Rotate Rectangle 1",
  ]);
  expect(new Set(entries.map((e) => `${e.actor.kind} ${e.actor.name}`))).toEqual(new Set(["user Owner"]));
  // what the person did is theirs: the agent lane lists agents' changes only
  await expect(page.getByLabel("Agent lane")).toContainText("No agent has changed this document");
});

test("undo everything, redo everything, reload: the document comes back the same", async ({ page }) => {
  await open(page, "blank.klein");
  await drawCard(page);
  const r = await where(page, "Rectangle 2");
  await drag(page, [r.cx, r.cy], [r.cx + 10, r.cy + 90]);
  const se = await handle(page, "se");
  await drag(page, [se.x, se.y], [se.x + 30, se.y + 30]);
  await expect.poll(() => named("blank.klein", "Rectangle 2").props).toMatchObject({ w: 130, h: 90 });
  const made = text("blank.klein");
  expect(nodes("blank.klein")).toHaveLength(6);

  const undo = page.getByRole("button", { name: "Undo" });
  const redo = page.getByRole("button", { name: "Redo" });
  await expect(redo).toBeDisabled();
  await canvas(page).focus();
  // six changes were made (four drawn, one move, one resize): six undos, by key, and no more are offered
  for (let i = 0; i < 6; i++) {
    await expect(undo).toBeEnabled();
    await page.keyboard.press("Control+z");
    await expect.poll(async () => (await history("blank.klein")).length).toBe(7 + i);
  }
  await expect(undo).toBeDisabled();
  await expect(page.getByRole("tree").getByRole("treeitem")).toHaveCount(0);
  expect(nodes("blank.klein").map((n) => n.kind)).toEqual(["document", "page"]);

  for (let i = 0; i < 6; i++) {
    await redo.click();
    await expect.poll(async () => (await history("blank.klein")).length).toBe(13 + i);
  }
  await expect(redo).toBeDisabled();
  await expect.poll(() => text("blank.klein")).toBe(made);
  expect((await history("blank.klein")).every((e) => e.actor.name === "Owner")).toBe(true); // the owner, unnamed

  await page.reload();
  await page.waitForFunction(painted);
  await expect(page.getByRole("treeitem", { name: "Frame 1" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo" })).toBeEnabled(); // the daemon kept the steps
  expect(text("blank.klein")).toBe(made);
});

test("Escape in the middle of a drag puts everything back and writes nothing", async ({ page }) => {
  await open(page, "blank.klein");
  await drawCard(page);
  const before = text("blank.klein");
  const made = (await history("blank.klein")).length;
  const r = await where(page, "Rectangle 2");
  await drag(page, [r.cx, r.cy], [r.cx + 80, r.cy + 40], { release: false });
  await page.waitForFunction(() => window.__klein.drag === "move" && window.__klein.previews.length > 0);
  await expect.poll(async () => (await where(page, "Rectangle 2")).cx).toBeCloseTo(r.cx + 80, 0); // it follows the pointer
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect.poll(async () => (await where(page, "Rectangle 2")).cx).toBeCloseTo(r.cx, 0);
  expect(text("blank.klein")).toBe(before);
  expect(await history("blank.klein")).toHaveLength(made);
});

test("a tool picked straight after drawing is kept when the drawing is saved", async ({ page }) => {
  await open(page, "blank.klein");
  await tool(page, "f");
  await drag(page, [300, 200], [700, 500]);
  await page.keyboard.press("r"); // before the daemon answers the frame
  await expect(page.getByRole("treeitem", { name: "Frame 1" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("button", { name: "Rectangle", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await drag(page, [340, 240], [440, 300]);
  await expect(page.getByRole("treeitem", { name: "Rectangle 1" })).toHaveAttribute("aria-selected", "true");
});

test("an image is stored with the document by its hash and drawn on the canvas", async ({ page }) => {
  await open(page, "blank.klein");
  const hash = "74493b3d379970fe2c8d5ef0ba89ad506244c97a8d62f19e3304453237790dcb";
  await page.getByLabel("Image file").setInputFiles({
    name: "Sunset.png",
    mimeType: "image/png",
    buffer: readFileSync(`fixtures/stills/photo.klein.assets/${hash}.png`),
  });
  await expect(page.getByRole("treeitem", { name: "Sunset" })).toHaveAttribute("aria-selected", "true");
  expect(named("blank.klein", "Sunset")).toMatchObject({ kind: "image", props: { asset: hash } });
  expect(existsSync(join(klein.root, "blank.klein.assets", `${hash}.png`))).toBe(true);

  // a fresh tab has to fetch it: only the daemon's asset route can give it the picture
  const fetched = page.waitForResponse((r) => r.url().includes(`/asset/`) && r.url().endsWith(hash));
  await page.reload();
  expect((await fetched).status()).toBe(200);
  await page.waitForFunction(painted);
  await page.keyboard.press("Escape");
  const at = await where(page, "Sunset");
  const patch = async (x: number, y: number) => {
    const p = await on(page, x, y);
    return page.screenshot({ clip: { x: p.x - 4, y: p.y - 4, width: 8, height: 8 } });
  };
  // an image layer has no fill of its own: where it is, the canvas shows the picture or nothing
  await expect
    .poll(async () => (await patch(at.cx, at.cy)).equals(await patch(at.x - 30, at.y - 30)))
    .toBe(false);
});

test("an agent's change that arrives during a drag survives it", async ({ page }) => {
  await open(page, "blank.klein");
  await drawCard(page);
  const one = named("blank.klein", "Rectangle 1");
  const r = await where(page, "Rectangle 1");
  await drag(page, [r.cx, r.cy], [r.cx + 60, r.cy + 40], { release: false });
  await page.waitForFunction(() => window.__klein.drag === "move" && window.__klein.previews.length > 0);

  // a real MCP client, while the pointer is down: it recolours the very layer being dragged and adds another
  await agent.apply("blank.klein", "Recolour and add", [
    { op: "set", id: one.id, props: { fills: [{ kind: "solid", color: "#002FA7" }], radius: 12 } },
    {
      op: "create",
      kind: "ellipse",
      name: "Agent dot",
      at: { parent: one.parent },
      props: { x: 300, y: 200, w: 40, h: 40 },
    },
  ]);
  await expect(page.getByRole("treeitem", { name: "Agent dot" })).toBeVisible(); // it reached the tab mid-drag
  expect(await page.evaluate(() => window.__klein.drag)).toBe("move"); // and the drag goes on
  expect((await where(page, "Rectangle 1")).cx).toBeCloseTo(r.cx + 60, 0); // where the pointer has it
  expect(named("blank.klein", "Rectangle 1").props).toMatchObject({ x: 40, y: 40, radius: 12 }); // not yet the person's
  await page.mouse.up();

  const both = { x: 100, y: 80, radius: 12, fills: [{ kind: "solid", color: "#002FA7" }] };
  await expect.poll(() => named("blank.klein", "Rectangle 1").props).toMatchObject(both);
  expect(named("blank.klein", "Agent dot").kind).toBe("ellipse");
  const entries = await history("blank.klein");
  expect(entries.slice(-2).map((e) => [e.actor.kind, e.label])).toEqual([
    ["agent", "Recolour and add"],
    ["user", "Move Rectangle 1"],
  ]);
  // the two stay two: the agent's change is in its lane, and the person's undo takes back only the person's
  await expect(page.getByLabel("Agent lane")).toContainText("Recolour and add");
  await page.keyboard.press("Control+z");
  await expect.poll(() => named("blank.klein", "Rectangle 1").props).toMatchObject({ ...both, x: 40, y: 40 });
  expect(named("blank.klein", "Agent dot").kind).toBe("ellipse");
});

test("properties: type a size, step it, drag a grip, pick a colour; each is one change", async ({ page }) => {
  await open(page, "blank.klein");
  await tool(page, "r");
  await drag(page, [300, 200], [400, 260]);
  await expect(page.getByRole("treeitem", { name: "Rectangle 1" })).toHaveAttribute("aria-selected", "true");
  const props = () => named("blank.klein", "Rectangle 1").props;
  const count = async () => (await history("blank.klein")).length;
  const panel = page.getByRole("complementary", { name: "Properties" });

  const width = panel.getByLabel("Width");
  await expect(width).toHaveValue("100");
  await width.fill("200");
  await width.press("Enter");
  await expect.poll(props).toMatchObject({ x: 300, y: 200, w: 200, h: 60 });
  expect(await count()).toBe(2);
  await width.press("ArrowUp"); // at once: a held key does not wait for the daemon
  await expect.poll(props).toMatchObject({ w: 201 });
  await width.press("Shift+ArrowUp");
  await expect.poll(props).toMatchObject({ w: 211 });
  await width.fill("211+9");
  await width.press("Enter");
  await expect.poll(props).toMatchObject({ w: 220 });
  await width.fill("wide");
  await width.press("Enter");
  await expect(width).toHaveAttribute("aria-invalid", "true"); // said, and nothing written
  await width.press("Escape");
  await expect(width).toHaveValue("220");
  expect(await count()).toBe(5);

  // the grip: 30 px is 30 more, shown as it goes and written once
  const grip = panel
    .locator("label", { has: page.getByLabel("X", { exact: true }) })
    .locator(".k-scrub-grip");
  const g = await grip.boundingBox();
  if (!g) throw new Error("no grip");
  const [gx, gy] = [g.x + g.width / 2, g.y + g.height / 2];
  await page.mouse.move(gx, gy);
  await page.mouse.down();
  await page.mouse.move(gx + 30, gy, { steps: 6 });
  await expect(panel.getByLabel("X", { exact: true })).toHaveValue("330");
  expect(props().x).toBe(300); // still a preview
  await page.mouse.up();
  await expect.poll(props).toMatchObject({ x: 330 });
  expect(await count()).toBe(6);
  await page.mouse.move(gx, gy);
  await page.mouse.down();
  await page.mouse.move(gx + 20, gy, { steps: 4 });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(panel.getByLabel("X", { exact: true })).toHaveValue("330");
  expect(await count()).toBe(6);

  // the colour picker opens from the swatch, and gives the focus back when it closes
  const swatch = panel.getByRole("button", { name: "Fill colour" });
  await swatch.click();
  const picker = page.getByRole("dialog", { name: "Fill colour" });
  await expect(picker).toBeVisible();
  await expect(picker.getByRole("slider", { name: "Saturation and brightness" })).toBeFocused();
  await picker.getByLabel("Hex").fill("10362f");
  await picker.getByLabel("Hex").press("Enter");
  await expect.poll(props).toMatchObject({ fills: [{ kind: "solid", color: "#10362F" }] });
  await picker.getByLabel("Hue").focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => (props().fills as { color: string }[])[0]?.color).not.toBe("#10362F");
  expect(await count()).toBe(8);
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await expect(swatch).toBeFocused();

  // nothing in the panel is nameless
  const nameless = await panel
    .locator("input, select, textarea, button")
    .evaluateAll(
      (els) => els.filter((el) => !el.getAttribute("aria-label") && !el.textContent?.trim()).length,
    );
  expect(nameless).toBe(0);

  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await expect.poll(props).toMatchObject({ x: 330, w: 220, fills: [{ kind: "solid", color: "#D9D9D9" }] });
});

test("text is typed in the panel: the canvas follows each key, and leaving the field is one change", async ({
  page,
}) => {
  await open(page, "blank.klein");
  await tool(page, "t");
  await drag(page, [300, 200], [301, 201]);
  const content = page.getByLabel("Content");
  await expect(content).toHaveValue("Text");
  const wide = (await where(page, "Text 1")).w;
  await content.fill("Daily tide");
  await expect.poll(async () => (await where(page, "Text 1")).w).toBeGreaterThan(wide); // drawn as it is typed
  expect(named("blank.klein", "Text 1").props.content).toBe("Text"); // and not yet written
  await page.getByLabel("Font size").focus();
  await expect.poll(() => named("blank.klein", "Text 1").props.content).toBe("Daily tide");
  expect((await history("blank.klein")).map((e) => e.label)).toEqual(["Draw text", "Edit text"]);
  await content.fill("Nothing");
  await content.press("Escape");
  await expect(content).toHaveValue("Daily tide");
});

test("a value typed but not entered is written to the layer it was typed for when the canvas is clicked", async ({
  page,
}) => {
  await open(page, "blank.klein");
  await tool(page, "r");
  await drag(page, [300, 200], [400, 260]);
  await expect(page.getByRole("treeitem", { name: "Rectangle 1" })).toHaveAttribute("aria-selected", "true");
  await tool(page, "r");
  await drag(page, [600, 200], [700, 260]);
  await expect(page.getByRole("treeitem", { name: "Rectangle 2" })).toHaveAttribute("aria-selected", "true");
  const panel = page.getByRole("complementary", { name: "Properties" });
  await panel.getByLabel("X", { exact: true }).fill("50");
  const one = await on(page, 350, 230);
  await page.mouse.click(one.x, one.y);
  await expect(page.getByRole("treeitem", { name: "Rectangle 1" })).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => named("blank.klein", "Rectangle 2").props.x).toBe(50);
  expect(named("blank.klein", "Rectangle 1").props.x).toBe(300);

  // a text's words typed in the panel are kept when the canvas is clicked
  await tool(page, "t");
  await drag(page, [300, 400], [301, 401]);
  await panel.getByLabel("Content").fill("Daily tide");
  const empty = await on(page, 500, 330);
  await page.mouse.click(empty.x, empty.y);
  await expect.poll(() => named("blank.klein", "Text 1").props.content).toBe("Daily tide");
});

test("layers: rename, reorder, reparent and delete, by keyboard and by dragging", async ({ page }) => {
  await open(page, "blank.klein");
  await drawCard(page);
  await tool(page, "r");
  await drag(page, [800, 200], [900, 260]);
  const row = (name: string) => page.getByRole("treeitem", { name });
  await expect(row("Rectangle 4")).toHaveAttribute("aria-selected", "true");
  const said = page.locator(".ed-left [aria-live]");
  /** The names inside a layer (or on the page), in document order. */
  const inside = (name: string) => {
    const all = nodes("blank.klein") as (FileNode & { order: string })[];
    const parent = all.find((n) => n.name === name);
    return all
      .filter((n) => n.parent === parent?.id)
      .sort((a, b) => (a.order < b.order ? -1 : 1))
      .map((n) => n.name);
  };
  const count = async () => (await history("blank.klein")).length;

  // rename: Enter, F2 or a double click; Enter keeps the name, Escape drops it
  await row("Rectangle 4").focus();
  await page.keyboard.press("Enter");
  const field = page.getByRole("textbox", { name: "Layer name" });
  await expect(field).toBeFocused();
  await field.fill("Badge");
  await field.press("Enter");
  await expect.poll(() => inside("Page 1")).toEqual(["Frame 1", "Badge"]);
  await expect(row("Badge")).toBeFocused();
  await expect(said).toHaveText("Renamed to Badge");
  await page.keyboard.press("F2");
  await field.fill("Nope");
  await field.press("Escape");
  await expect(row("Badge")).toBeFocused();
  await row("Badge").dblclick();
  await expect(field).toBeFocused();
  await field.press("Escape");
  expect(await count()).toBe(6);

  // Space selects
  await row("Rectangle 2").focus();
  await page.keyboard.press("Space");
  await expect(row("Rectangle 2")).toHaveAttribute("aria-selected", "true");

  // Alt and the arrows: up and down among siblings, right into the layer above, left out again
  await page.keyboard.press("Alt+ArrowUp");
  await expect.poll(() => inside("Frame 1")).toEqual(["Rectangle 2", "Rectangle 1", "Rectangle 3"]);
  await expect(row("Rectangle 2")).toBeFocused();
  await page.keyboard.press("Alt+ArrowDown");
  await expect.poll(() => inside("Frame 1")).toEqual(["Rectangle 1", "Rectangle 2", "Rectangle 3"]);
  await row("Badge").focus();
  await page.keyboard.press("Alt+ArrowRight");
  await expect.poll(() => inside("Frame 1")).toEqual(["Rectangle 1", "Rectangle 2", "Rectangle 3", "Badge"]);
  await expect(said).toHaveText("Moved Badge into Frame 1");
  expect(named("blank.klein", "Badge").props).toMatchObject({ x: 500, y: 0 }); // where it was on the page
  await expect(row("Badge")).toBeFocused();
  await page.keyboard.press("Alt+ArrowLeft");
  await expect.poll(() => inside("Page 1")).toEqual(["Frame 1", "Badge"]);
  expect(named("blank.klein", "Badge").props).toMatchObject({ x: 800, y: 200 });

  // dragging: above a row reorders, onto a frame goes inside it, Escape leaves everything
  const box = async (name: string) => {
    const b = await row(name).boundingBox();
    if (!b) throw new Error(`no row ${name}`);
    return b;
  };
  const pull = async (from: string, to: string, frac: number, release = true) => {
    const [a, b] = [await box(from), await box(to)];
    await page.mouse.move(a.x + 60, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + 60, b.y + b.height * frac, { steps: 6 });
    if (release) await page.mouse.up();
  };
  const before = await count();
  await pull("Rectangle 3", "Rectangle 1", 0.2);
  await expect.poll(() => inside("Frame 1")).toEqual(["Rectangle 3", "Rectangle 1", "Rectangle 2"]);
  expect(await count()).toBe(before + 1);
  await pull("Badge", "Frame 1", 0.5);
  await expect.poll(() => inside("Frame 1")).toEqual(["Rectangle 3", "Rectangle 1", "Rectangle 2", "Badge"]);
  await pull("Badge", "Rectangle 3", 0.2, false);
  await expect(page.locator(".k-tree-drop")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(page.locator(".k-tree-drop")).toBeHidden();
  expect((await history("blank.klein")).map((e) => e.label).slice(before)).toEqual([
    "Reorder Rectangle 3",
    "Move Badge",
  ]);

  // Delete removes, and undo brings it back
  await row("Badge").focus();
  await page.keyboard.press("Delete");
  await expect(row("Badge")).toHaveCount(0);
  await expect(said).toHaveText("Deleted Badge");
  await page.keyboard.press("Control+z");
  await expect(row("Badge")).toHaveCount(1);
  expect(inside("Frame 1")).toContain("Badge");
});

test("a card is designed with the keyboard alone", async ({ page }) => {
  await open(page, "blank.klein");
  await page.evaluate(() => {
    const w = window as unknown as { pointers: number };
    w.pointers = 0;
    for (const type of ["pointerdown", "mousedown", "click"])
      window.addEventListener(type, (e) => (e as MouseEvent).detail !== 0 && w.pointers++, true);
  });
  const props = (name: string) => named("blank.klein", name).props;
  const key = (k: string) => page.keyboard.press(k);
  /** Tab (or Shift+Tab) until the focus is on what is wanted, as a person would. */
  const tabTo = async (label: string, back = false) => {
    for (let i = 0; i < 60; i++) {
      await key(back ? "Shift+Tab" : "Tab");
      const at = await page.evaluate(
        () =>
          document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.getAttribute("role"),
      );
      if (at === label) return;
    }
    throw new Error(`Tab never reached ${label}`);
  };
  const selected = (name: string) =>
    expect(page.getByRole("treeitem", { name })).toHaveAttribute("aria-selected", "true");

  // make: a tool's key, then Enter, puts its layer in the middle of the view
  await canvas(page).focus();
  await key("f");
  await key("Enter");
  await selected("Frame 1");
  await key("Control+ArrowRight"); // room for what goes inside: 100 wide and high, then 200
  for (let i = 0; i < 10; i++) await key("Control+Shift+ArrowRight");
  for (let i = 0; i < 10; i++) await key("Control+Shift+ArrowDown");
  await expect.poll(() => props("Frame 1")).toMatchObject({ w: 201, h: 200 });
  for (const n of [1, 2]) {
    await key("r");
    await key("Enter");
    await selected(`Rectangle ${n}`);
  }
  const frame = named("blank.klein", "Frame 1");
  expect(named("blank.klein", "Rectangle 2").parent).toBe(frame.id);

  // select: Page Up to the layer before, Escape out to the frame, Enter back in
  await key("PageUp");
  await selected("Rectangle 1");
  await key("Escape");
  await selected("Frame 1");
  await key("Enter");
  await selected("Rectangle 1");
  const start = props("Rectangle 1") as { x: number; y: number };

  // move, resize, turn
  for (let i = 0; i < 3; i++) await key("ArrowRight");
  await key("Shift+ArrowDown");
  await expect.poll(() => props("Rectangle 1")).toMatchObject({ x: start.x + 3, y: start.y + 10 });
  await key("Control+ArrowRight");
  await key("Control+Shift+ArrowDown");
  await expect.poll(() => props("Rectangle 1")).toMatchObject({ w: 101, h: 110 });
  await key("Alt+Shift+ArrowRight");
  await key("Alt+ArrowLeft");
  await expect.poll(() => props("Rectangle 1")).toMatchObject({ rotation: 14 });

  // recolour: Tab leaves the canvas for the panel
  await tabTo("Fill hex");
  await page.keyboard.type("10362F");
  await key("Enter");
  await expect
    .poll(() => props("Rectangle 1"))
    .toMatchObject({ fills: [{ kind: "solid", color: "#10362F" }] });
  await tabTo("Fill opacity");
  await key("Shift+ArrowDown");
  await expect
    .poll(() => props("Rectangle 1"))
    .toMatchObject({ fills: [{ kind: "solid", color: "#10362FE6" }] });

  // rename, reorder and delete in the layers list
  await tabTo("treeitem", true);
  await expect(page.getByRole("treeitem", { name: "Rectangle 1" })).toBeFocused();
  await key("F2");
  await page.keyboard.type("Hero");
  await key("Enter");
  await expect.poll(() => nodes("blank.klein").map((n) => n.name)).toContain("Hero");
  await key("Alt+ArrowDown");
  await expect
    .poll(() => {
      const kids = (nodes("blank.klein") as (FileNode & { order: string })[]).filter(
        (n) => n.parent === frame.id,
      );
      return kids.sort((a, b) => (a.order < b.order ? -1 : 1)).map((n) => n.name);
    })
    .toEqual(["Rectangle 2", "Hero"]);
  await key("Delete");
  await expect.poll(() => nodes("blank.klein").map((n) => n.name)).not.toContain("Hero");
  await key("Control+z");
  await expect.poll(() => nodes("blank.klein").map((n) => n.name)).toContain("Hero");

  expect(await page.evaluate(() => (window as unknown as { pointers: number }).pointers)).toBe(0);
  expect((await history("blank.klein")).every((e) => e.actor.name === "Owner")).toBe(true); // the owner, unnamed
});
