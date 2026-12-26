// Motion (roadmap M6): a scene on the canvas, the timeline, recording, and an agent's staggered entrance.
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Klein, look, ready, startKlein } from "./harness.ts";

let klein: Klein;
test.beforeEach(async () => {
  klein = await startKlein("fixtures/hello.klein");
});
test.afterEach(() => klein.stop());

const doc = "hello.klein";
type Agent = Awaited<ReturnType<Klein["agent"]>>;
const white = [{ kind: "solid", color: "#FFFFFF" }];
const spring = { spring: { bounce: 0 } };
/** A title that fades and slides in with a spring over the first 0.6 s of a one-second scene. */
const launch = async (agent: Agent, duration = 1) =>
  (
    await agent.apply(doc, "Title fades and slides in", [
      {
        op: "create",
        ref: "$scene",
        kind: "scene",
        name: "Launch",
        at: { parent: "doc" },
        props: { w: 1280, h: 720, duration, fps: 60, background: "#14161A" },
      },
      {
        op: "create",
        ref: "$title",
        kind: "text",
        name: "Title",
        at: { parent: "$scene" },
        props: { content: "Tide is live", x: 120, y: 300, size: 96, weight: 700, fills: white },
      },
      {
        op: "create",
        ref: "$fade",
        kind: "block",
        name: "Fade",
        at: { parent: "$scene" },
        props: { target: "$title", prop: "opacity", from: 0, to: 1, t0: 0, t1: 0.6, ease: spring },
      },
      {
        op: "create",
        ref: "$slide",
        kind: "block",
        name: "Slide",
        at: { parent: "$scene" },
        props: { target: "$title", prop: "y", from: 380, to: 300, t0: 0, t1: 0.6, ease: spring },
      },
    ])
  ).refs as Record<"$scene" | "$title" | "$fade" | "$slide", string>;
const show = async (page: Page, agent: Agent) => {
  await page.goto(await agent.open(doc));
  await page.waitForFunction(ready);
  await page
    .getByRole("navigation", { name: "Pages" })
    .getByRole("button", { name: /Launch/ })
    .click();
  await page.waitForFunction(() => window.__klein.scene !== null && window.__klein.pictures.total > 0);
};
/** Where the title is drawn, in the scene's own units. */
const titleY = (page: Page, id: string) =>
  page.evaluate((id) => {
    const k = window.__klein;
    const r = k.screenRect(id);
    return r ? Math.round(r.y / k.view.zoom + k.view.y) : null;
  }, id);

test("a scene is listed beside the pages and shown as it is at the start", async ({ page }) => {
  const agent = await klein.agent("claude-code");
  const ids = await launch(agent);
  await show(page, agent);
  expect(await page.evaluate(() => window.__klein.scene)).toMatchObject({ w: 1280, h: 720, duration: 1 });
  expect(await page.evaluate(() => [window.__klein.t, window.__klein.playing])).toEqual([0, false]);
  expect(await titleY(page, ids.$title)).toBe(380); // where the slide starts
  // blocks are not layers
  await expect(page.getByRole("treeitem")).toHaveCount(1);
  await expect(page.getByRole("treeitem", { name: "Title" })).toBeVisible();
});

test("a comment about a moment is a pin on the timeline at its time; pressing it moves the playhead there", async ({
  page,
}) => {
  const agent = await klein.agent("claude-code");
  const ids = await launch(agent);
  await agent.apply(doc, "Notes", [
    {
      op: "create",
      kind: "comment",
      at: { parent: "doc" },
      props: { text: "Lands late", on: ids.$title, t: 0.5 },
    },
    {
      op: "create",
      kind: "comment",
      at: { parent: "doc" },
      props: { text: "Done", on: ids.$title, t: 0.2, resolved: true },
    },
    { op: "create", kind: "comment", at: { parent: "doc" }, props: { text: "No time", on: ids.$title } },
  ]);
  await show(page, agent);
  const pins = page.getByRole("button", { name: /^Comment at/ });
  await expect(pins).toHaveCount(1);
  await expect(pins).toHaveAccessibleName("Comment at 0.5 seconds: Lands late");
  expect((await new AxeBuilder({ page }).include(".tl-row--notes").analyze()).violations).toEqual([]);
  await pins.click();
  await page.waitForFunction(() => window.__klein.t === 0.5);
  expect(await titleY(page, ids.$title)).toBeLessThan(380);
});

for (const motion of ["no-preference", "reduce"] as const)
  test(`Space plays the scene to its end and stops there (prefers-reduced-motion: ${motion})`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: motion });
    const agent = await klein.agent("claude-code");
    const ids = await launch(agent);
    await show(page, agent);
    await page.locator("canvas").press("Space");
    await page.waitForFunction(() => window.__klein.playing && window.__klein.t > 0.1);
    const mid = await titleY(page, ids.$title);
    expect(mid).toBeLessThan(380); // it is on its way
    await page.waitForFunction(() => !window.__klein.playing);
    expect(await page.evaluate(() => window.__klein.t)).toBe(1);
    expect(await titleY(page, ids.$title)).toBe(300);
    // every instant shown was on the frame grid, and they only went forward
    const times = await page.evaluate(() => window.__klein.times);
    expect(times.length).toBeGreaterThan(10);
    for (const t of times) expect(Math.abs(t * 60 - Math.round(t * 60))).toBeLessThan(1e-6);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    // Space again starts over from the beginning
    await page.locator("canvas").press("Space");
    await page.waitForFunction(() => window.__klein.playing);
    await page.locator("canvas").press("Space");
    await page.waitForFunction(() => !window.__klein.playing);
    expect(await page.evaluate(() => window.__klein.t)).toBeLessThan(1);
  });

// --- the timeline sheet ---------------------------------------------------------------------------------
const block = async (agent: Agent, id: string) =>
  (await agent.call("klein_get_nodes", { doc, ids: [id] })).nodes[0].props as {
    t0: number;
    t1: number;
    ease: unknown;
  };
const now = (page: Page) => page.evaluate(() => window.__klein.t);
/** The canvas as pixels, once the frame for the time shown has been painted. */
const frame = async (page: Page) => {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  return page.locator("canvas").screenshot();
};

test("the timeline lists a row per layer and property, and scrubbing shows the same frame every time at the same t", async ({
  page,
}) => {
  const agent = await klein.agent("claude-code");
  await launch(agent);
  await show(page, agent);
  const timeline = page.getByRole("region", { name: "Timeline" });
  await expect(timeline.getByRole("listitem")).toHaveCount(2);
  await expect(timeline.getByRole("group", { name: "Title" }).getByRole("listitem")).toHaveCount(2);
  await expect(timeline.getByRole("listitem").nth(0)).toContainText("opacity");
  await expect(timeline.getByRole("listitem").nth(1)).toContainText("position y");
  await expect(timeline.getByRole("button", { name: /^Fade/ })).toBeVisible();

  // by keys: one frame a press, a second with Shift, the ends with Home and End
  const ruler = timeline.getByRole("slider", { name: "Playhead" });
  await ruler.focus();
  for (let i = 0; i < 15; i++) await page.keyboard.press("ArrowRight");
  expect(await now(page)).toBe(15 / 60);
  await expect(timeline.getByLabel("Time", { exact: true })).toHaveText("00:00.25");
  await expect(ruler).toHaveAttribute("aria-valuetext", "0.25 seconds, frame 15");
  const first = await frame(page);
  await page.keyboard.press("End");
  expect(await now(page)).toBe(1);
  const end = await frame(page);
  expect(end.equals(first)).toBe(false);
  await page.keyboard.press("Home");
  expect(await now(page)).toBe(0);
  await page.keyboard.press("Shift+ArrowRight");
  expect(await now(page)).toBe(1); // a second on, held at the end of a one-second scene

  // by pointer: the same instant again is the same picture, byte for byte
  const box = await ruler.boundingBox();
  if (!box) throw new Error("no ruler");
  for (let round = 0; round < 3; round++) {
    await page.mouse.click(box.x + box.width * 0.8, box.y + box.height / 2);
    expect(await now(page)).toBeGreaterThan(0.7);
    await page.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2, { steps: 4 });
    await page.mouse.up();
    await ruler.focus();
    // settle on the exact frame by keys: a pointer lands within a frame or two of it
    while ((await now(page)) > 15 / 60 + 1e-9) await page.keyboard.press("ArrowLeft");
    while ((await now(page)) < 15 / 60 - 1e-9) await page.keyboard.press("ArrowRight");
    expect(await now(page)).toBe(15 / 60);
    await page.mouse.move(700, 300);
    expect((await frame(page)).equals(first), `round ${round}`).toBe(true);
  }
});

test("a block on a layer inside an instance plays on the canvas, and its row is named after that layer", async ({
  page,
}) => {
  const agent = await klein.agent("claude-code");
  const { $card, $label } = (
    await agent.apply(doc, "A card", [
      {
        op: "create",
        ref: "$card",
        kind: "frame",
        name: "Card",
        at: { parent: "p1" },
        props: { w: 400, h: 200, component: true, fills: white },
      },
      {
        op: "create",
        ref: "$label",
        kind: "text",
        name: "Label",
        at: { parent: "$card" },
        props: { content: "Tide", x: 40, y: 60, size: 64, fills: [{ kind: "solid", color: "#14161A" }] },
      },
    ])
  ).refs as Record<"$card" | "$label", string>;
  const { $scene, $hero } = (
    await agent.apply(doc, "The card fades in", [
      {
        op: "create",
        ref: "$scene",
        kind: "scene",
        name: "Launch",
        at: { parent: "doc" },
        props: { w: 1280, h: 720, duration: 1, fps: 60, background: "#14161A" },
      },
      {
        op: "create",
        ref: "$hero",
        kind: "instance",
        name: "Hero",
        at: { parent: "$scene" },
        props: { component: $card },
      },
    ])
  ).refs as Record<"$scene" | "$hero", string>;
  await agent.apply(doc, "Label fades in", [
    {
      op: "create",
      kind: "block",
      name: "Label fade",
      at: { parent: $scene },
      props: { target: `${$hero}/${$label}`, prop: "opacity", from: 0, to: 1, t0: 0, t1: 0.5 },
    },
  ]);
  await show(page, agent);
  const timeline = page.getByRole("region", { name: "Timeline" });
  await expect(timeline.getByRole("group", { name: "Label" })).toBeVisible();
  const ruler = timeline.getByRole("slider", { name: "Playhead" });
  await ruler.focus();
  const start = await frame(page);
  await page.keyboard.press("End");
  expect((await frame(page)).equals(start)).toBe(false); // the label has come in
});

test("a block is moved by dragging its body and trimmed by dragging an end, one undo step each; keys do the same", async ({
  page,
}) => {
  const agent = await klein.agent("claude-code");
  const ids = await launch(agent);
  await show(page, agent);
  const timeline = page.getByRole("region", { name: "Timeline" });
  const fade = timeline.getByRole("button", { name: /^Fade/ });
  const track = await timeline.getByRole("listitem").nth(0).locator(".tl-track").boundingBox();
  let box = await fade.boundingBox();
  if (!box || !track) throw new Error("no block");
  expect(box.width / track.width).toBeCloseTo(0.6, 1); // 0.6 s of a second

  // the body: both ends move together
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + track.width * 0.2, box.y + box.height / 2, { steps: 5 });
  expect((await fade.boundingBox())?.x).toBeGreaterThan(box.x + track.width * 0.15); // it follows the pointer
  await page.mouse.up();
  await expect.poll(async () => (await block(agent, ids.$fade)).t0).toBeCloseTo(0.2, 1);
  const moved = await block(agent, ids.$fade);
  expect(moved.t1 - moved.t0).toBeCloseTo(0.6, 6);
  expect(Math.abs(moved.t0 * 60 - Math.round(moved.t0 * 60))).toBeLessThan(1e-6); // on a frame
  await page.locator("canvas").focus();
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await block(agent, ids.$fade)).t0).toBe(0);
  expect((await block(agent, ids.$fade)).t1).toBe(0.6);

  // the end: only t1
  const home = box.x;
  await expect.poll(async () => (await fade.boundingBox())?.x).toBeCloseTo(home, 0); // the undo is on screen
  box = await fade.boundingBox();
  if (!box) throw new Error("no block");
  await page.mouse.move(box.x + box.width - 3, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 3 - track.width * 0.1, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await block(agent, ids.$fade)).t1).toBeCloseTo(0.5, 1);
  expect((await block(agent, ids.$fade)).t0).toBe(0);

  // keys: Alt+arrows nudge a frame, ] trims the end to the playhead, arrows go from block to block, Delete removes
  await fade.focus();
  await page.keyboard.press("Alt+ArrowRight");
  await expect.poll(async () => (await block(agent, ids.$fade)).t0).toBeCloseTo(1 / 60, 6);
  await timeline.getByRole("slider", { name: "Playhead" }).fill("45"); // the slider counts frames
  await fade.focus();
  await page.keyboard.press("]");
  await expect.poll(async () => (await block(agent, ids.$fade)).t1).toBe(0.75);
  await page.keyboard.press("ArrowDown");
  await expect(timeline.getByRole("button", { name: /^Slide/ })).toBeFocused();
  await page.keyboard.press("Delete");
  await expect(timeline.getByRole("listitem")).toHaveCount(1);
  await expect(timeline.getByRole("status")).toContainText(/Deleted Slide/);
});

test("a block's properties: Enter opens them; start, end and ease are set there", async ({ page }) => {
  const agent = await klein.agent("claude-code");
  const ids = await launch(agent);
  await show(page, agent);
  const timeline = page.getByRole("region", { name: "Timeline" });
  await timeline.getByRole("button", { name: /^Fade/ }).press("Enter");
  const panel = page.getByRole("complementary", { name: "Properties" });
  await expect(panel).toContainText("Fade");
  await expect(panel).toContainText("Title");
  await panel.getByLabel("Ease").selectOption("Linear");
  await expect.poll(async () => (await block(agent, ids.$fade)).ease).toBe("linear");
  await panel.getByLabel("Ease").selectOption("Spring");
  await panel.getByLabel("Bounce").fill("0.3");
  await panel.getByLabel("Bounce").press("Enter");
  await expect.poll(async () => (await block(agent, ids.$fade)).ease).toEqual({ spring: { bounce: 0.3 } });
  await panel.getByLabel("End", { exact: true }).fill("0.9");
  await panel.getByLabel("End", { exact: true }).press("Enter");
  await expect.poll(async () => (await block(agent, ids.$fade)).t1).toBe(0.9);
  // an end before the start is held a frame after it
  await panel.getByLabel("End", { exact: true }).fill("0");
  await panel.getByLabel("End", { exact: true }).press("Enter");
  await expect.poll(async () => (await block(agent, ids.$fade)).t1).toBe(1 / 60);
  await panel.getByLabel("Ease").selectOption("Curve");
  await expect.poll(async () => (await block(agent, ids.$fade)).ease).toEqual({ cubic: [0.2, 0, 0, 1] });
});

test("transport: play and pause from the sheet, loop goes round, a new scene starts empty", async ({
  page,
}) => {
  const agent = await klein.agent("claude-code");
  await launch(agent, 0.5);
  await show(page, agent);
  const timeline = page.getByRole("region", { name: "Timeline" });
  await timeline.getByRole("button", { name: "Loop" }).click();
  await expect(timeline.getByRole("button", { name: "Loop" })).toHaveAttribute("aria-pressed", "true");
  await timeline.getByRole("button", { name: "Play" }).click();
  await page.waitForTimeout(900); // nearly twice round
  expect(await page.evaluate(() => window.__klein.playing)).toBe(true);
  await timeline.getByRole("button", { name: "Pause" }).click();
  expect(await page.evaluate(() => window.__klein.playing)).toBe(false);
  const paused = await now(page);
  await expect(timeline.getByLabel("Time", { exact: true })).toHaveText(
    `00:00.${paused.toFixed(2).slice(2)}`,
  );
  await timeline.getByRole("button", { name: "Go to start" }).click();
  expect(await now(page)).toBe(0);

  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "Command" }).fill("new scene");
  await page.getByRole("option", { name: /New scene/ }).click(); // not Enter: the list may not have narrowed yet
  await expect(
    page.getByRole("navigation", { name: "Pages" }).getByRole("button", { name: /Scene 2/ }),
  ).toHaveAttribute("aria-current", "page");
  await expect(timeline).toContainText("Nothing moves yet");
  await expect(page.getByRole("region", { name: "Timeline" })).toBeVisible();
  // a page has no timeline
  await page
    .getByRole("navigation", { name: "Pages" })
    .getByRole("button", { name: /Screens/ })
    .click();
  await expect(page.getByRole("region", { name: "Timeline" })).toBeHidden();
});

// --- recording and presets ------------------------------------------------------------------------------
const props = async (agent: Agent, id: string) =>
  (await agent.call("klein_get_nodes", { doc, ids: [id] })).nodes[0].props as Record<string, number>;
/** [left, width] of each block in the timeline, as fractions of the scene, row by row. */
const spans = (page: Page) =>
  page
    .locator(".tl-block")
    .evaluateAll((els) =>
      els.map((el) =>
        [(el as HTMLElement).style.left, (el as HTMLElement).style.width].map((v) => parseFloat(v) / 100),
      ),
    );

test("Record: a change at the playhead becomes a pose there, the rest value stays, and it is one undo step", async ({
  page,
}) => {
  const agent = await klein.agent("claude-code");
  const ids = await launch(agent);
  await show(page, agent);
  const timeline = page.getByRole("region", { name: "Timeline" });
  const panel = page.getByRole("complementary", { name: "Properties" });
  const record = timeline.getByRole("button", { name: "Record" });
  await expect(record).toHaveAttribute("aria-pressed", "false");
  await record.click();
  await expect(record).toHaveAttribute("aria-pressed", "true");
  await expect(timeline).toContainText("Changes become poses at the playhead");

  await timeline.getByRole("slider", { name: "Playhead" }).fill("45"); // 0.75 s
  await page.getByRole("treeitem", { name: "Title" }).click();
  await panel.getByLabel("X", { exact: true }).fill("300");
  await panel.getByLabel("X", { exact: true }).press("Enter");
  // a third row, with a block from the start to the playhead
  await expect(timeline.getByRole("listitem")).toHaveCount(3);
  await expect(timeline.getByRole("listitem").nth(2)).toContainText("position x");
  expect((await spans(page)).at(-1)).toEqual([0, 0.75]);
  expect((await props(agent, ids.$title)).x).toBe(120); // where it rests has not changed
  await expect(panel.getByLabel("X", { exact: true })).toHaveValue("300"); // the panel shows it as it is now
  // the scene agrees: at rest at the start, at the pose at the playhead
  const xAt = async (frame: number) => {
    await timeline.getByRole("slider", { name: "Playhead" }).fill(String(frame));
    return page.evaluate((id) => {
      const k = window.__klein;
      const r = k.screenRect(id);
      return r ? Math.round(r.x / k.view.zoom + k.view.x) : null;
    }, ids.$title);
  };
  expect(await xAt(0)).toBe(120);
  expect(await xAt(45)).toBe(300);

  // dragging on the canvas poses too: x moves its block's end, y gets a block after the slide
  const r = await page.evaluate((id) => window.__klein.screenRect(id), ids.$title);
  const canvas = await page.locator("canvas").boundingBox();
  if (!r || !canvas) throw new Error("no title");
  const from = { x: canvas.x + r.x + r.w / 2, y: canvas.y + r.y + r.h / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + 30, { steps: 5 });
  await page.mouse.up();
  await expect(timeline.getByRole("listitem").nth(1).locator(".tl-block")).toHaveCount(2);
  const title = await props(agent, ids.$title);
  expect([title.x, title.y]).toEqual([120, 300]);
  expect((await spans(page)).at(-1)).toEqual([0, 0.75]); // the same block, a new end value
  expect(await xAt(45)).toBeGreaterThan(300);
  // one step back takes the whole drag away
  await page.locator("canvas").focus();
  await page.keyboard.press("Control+z");
  await expect(timeline.getByRole("listitem").nth(1).locator(".tl-block")).toHaveCount(1);
  expect(await xAt(45)).toBe(300);

  // with Record off a change is to where the layer rests
  await record.click();
  await page.getByRole("treeitem", { name: "Title" }).click();
  await panel.getByLabel("Rotation", { exact: true }).fill("10");
  await panel.getByLabel("Rotation", { exact: true }).press("Enter");
  await expect.poll(async () => (await props(agent, ids.$title)).rotation).toBe(10);
  await expect(timeline.getByRole("listitem")).toHaveCount(3);
});

test("Stagger in: a frame's children, or a text's lines, come in one after another", async ({ page }) => {
  const agent = await klein.agent("claude-code");
  const ids = await launch(agent, 2);
  await agent.apply(doc, "A list and a verse", [
    {
      op: "create",
      ref: "$list",
      kind: "frame",
      name: "List",
      at: { parent: ids.$scene },
      props: { x: 120, y: 420, layout: "column", gap: 8, fills: [] },
    },
    ...["One", "Two", "Three", "Four", "Five"].map((content) => ({
      op: "create",
      kind: "text",
      name: content,
      at: { parent: "$list" },
      props: { content, size: 24, fills: white },
    })),
    {
      op: "create",
      kind: "text",
      name: "Verse",
      at: { parent: ids.$scene },
      props: { content: "Fast\nQuiet\nYours", x: 700, y: 420, size: 32, fills: white },
    },
  ]);
  await show(page, agent);
  const timeline = page.getByRole("region", { name: "Timeline" });
  const stagger = async () => {
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox", { name: "Command" }).fill("stagger");
    await page.getByRole("option", { name: /Stagger in/ }).click(); // not Enter: the list may not have narrowed yet
  };
  await timeline.getByRole("slider", { name: "Playhead" }).fill("30"); // from 0.5 s
  await page.getByRole("treeitem", { name: "List" }).click();
  await stagger();
  await expect(timeline.getByRole("listitem")).toHaveCount(12); // the title's two, and two for each of five
  const starts = (await spans(page)).map(([left]) => (left as number) * 2);
  // opacity and y of each item start together, each item 0.06 s (to the frame) after the one before
  const items = [0, 1, 2, 3, 4].map((i) => starts[2 + i * 2] as number);
  expect(items[0]).toBeCloseTo(0.5, 6);
  for (let i = 1; i < 5; i++) expect((items[i] as number) - (items[i - 1] as number)).toBeGreaterThan(0.04);
  expect(items[4]).toBeCloseTo(0.5 + 4 * 0.06, 1);

  // a text of three lines is split into three, and those staggered
  await page.getByRole("treeitem", { name: "Verse" }).click();
  await stagger();
  await expect(timeline.getByRole("listitem")).toHaveCount(18);
  await page.getByRole("treeitem", { name: "Verse" }).press("ArrowRight");
  for (const line of ["Fast", "Quiet", "Yours"])
    await expect(page.getByRole("treeitem", { name: line })).toBeVisible();
});

test("the timeline is accessible and looks as it did", async ({ page }) => {
  const agent = await klein.agent("claude-code");
  await launch(agent);
  await show(page, agent);
  const timeline = page.getByRole("region", { name: "Timeline" });
  await timeline.getByRole("slider", { name: "Playhead" }).fill("15");
  await timeline.getByRole("button", { name: /^Fade/ }).press("Enter");
  const found = await new AxeBuilder({ page }).include(".ed-timeline").analyze();
  expect(found.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  const panel = await new AxeBuilder({ page }).include(".ed-right").analyze();
  expect(panel.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  test.skip(!!process.env.CI, "baselines are from a machine with a GPU");
  await page.mouse.move(700, 300);
  await expect(timeline).toHaveScreenshot("timeline.png", look);
  await expect(page.getByRole("complementary", { name: "Properties" })).toHaveScreenshot(
    "block-properties.png",
    look,
  );
});

// --- an agent animates (roadmap M6, acceptance c) ----------------------------------------------------------
test("an agent staggers five list items in one batch and checks it with a filmstrip", async ({ page }) => {
  const agent = await klein.agent("claude-code");
  const PITCH = 88; // an item and the space under it: more than its height and its rise together
  const names = ["Plan", "Draw", "Move", "Review", "Ship"];
  const made = (
    await agent.apply(doc, "A launch list", [
      {
        op: "create",
        ref: "$scene",
        kind: "scene",
        name: "List",
        at: { parent: "doc" },
        props: { w: 1280, h: 720, duration: 1.2, fps: 60, background: "#14161A" },
      },
      {
        op: "create",
        ref: "$list",
        kind: "frame",
        name: "Steps",
        at: { parent: "$scene" },
        props: { x: 120, y: 120, layout: "column", gap: PITCH - 48, fills: [] },
      },
      ...names.map((content, i) => ({
        op: "create",
        ref: `$item${i}`,
        kind: "text",
        name: content,
        at: { parent: "$list" },
        props: { content, size: 40, lineHeight: 1.2, weight: 700, fills: white },
      })),
    ])
  ).refs as Record<string, string>;
  const before = (await agent.call("klein_get_history", { doc })).entries.length;

  // the entrance: ten blocks, one call
  const stagger = await agent.apply(
    doc,
    "Stagger the list in",
    names.flatMap((_, i) => {
      const at = { parent: made.$scene };
      const time = { t0: i * 0.1, t1: i * 0.1 + 0.4, ease: spring };
      return [
        {
          op: "create",
          kind: "block",
          name: "Fade in",
          at,
          props: { target: made[`$item${i}`], prop: "opacity", from: 0, to: 1, ...time },
        },
        {
          op: "create",
          kind: "block",
          name: "Rise",
          at,
          props: { target: made[`$item${i}`], prop: "y", from: 24, to: 0, ...time },
        },
      ];
    }),
  );
  expect(stagger.summary).toMatchObject({ created: 10, updated: 0, deleted: 0 });
  expect((await agent.call("klein_get_history", { doc })).entries).toHaveLength(before + 1); // one change

  // the check: six frames across the scene, as one picture
  const strip = await agent.raw("klein_render_image", { doc, target: made.$scene, frames: 6, columns: 6 });
  expect(strip.isError).toBeFalsy();
  expect(strip.structuredContent).toMatchObject({
    times: [0, 0.24, 0.48, 0.72, 0.96, 1.2],
    duration: 1.2,
    fps: 60,
  });
  const image = strip.content.find((c: { type: string }) => c.type === "image");
  expect(image.mimeType).toBe("image/png");

  // what the picture shows: how much of each item is drawn in each frame
  await page.goto(await agent.open(doc));
  await page.waitForFunction(ready);
  const ink = await page.evaluate(
    async ({ data, width, pitch }) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D;
      ctx.drawImage(bitmap, 0, 0);
      const w = (width - 24 - 5 * 12) / 6; // six frames on a sheet with a 12 edge and 12 gutters
      const k = w / 1280;
      return [0, 1, 2, 3, 4, 5].map((f) =>
        [0, 1, 2, 3, 4].map((i) => {
          // the band an item can be in: from its place to its place plus the rise
          const px = ctx.getImageData(
            Math.round(12 + f * (w + 12) + 120 * k),
            Math.round(12 + (120 + i * pitch) * k),
            Math.round(400 * k),
            Math.round((pitch - 8) * k),
          ).data;
          let sum = 0;
          for (let j = 0; j < px.length; j += 4) sum += Math.max(0, (px[j] as number) - 48); // lighter than the background
          return sum;
        }),
      );
    },
    { data: image.data as string, width: strip.structuredContent.width as number, pitch: PITCH },
  );
  const at = (frame: number, item: number) => (ink[frame] as number[])[item] as number;
  for (let i = 0; i < 5; i++) {
    expect(at(0, i), `item ${i} at the start`).toBe(0);
    expect(at(5, i), `item ${i} at the end`).toBeGreaterThan(1000);
    // it only ever comes in
    for (let f = 1; f < 6; f++) expect(at(f, i)).toBeGreaterThanOrEqual(at(f - 1, i) * 0.9);
  }
  // staggered: at 0.24 s the first is well in, the third has barely begun and the last two have not started
  expect(at(1, 0)).toBeGreaterThan(at(5, 0) * 0.5);
  expect(at(1, 2)).toBeLessThan(at(5, 2) * 0.2);
  expect([at(1, 3), at(1, 4)]).toEqual([0, 0]);
  expect(at(2, 4)).toBeLessThan(at(5, 4) * 0.5); // 0.48 s: the last began at 0.4
  console.log(`filmstrip ink by frame and item: ${JSON.stringify(ink)}`);

  // and the person sees the same thing: ten rows in the timeline, one chip in the lane
  await page.getByRole("navigation", { name: "Pages" }).getByRole("button", { name: /List/ }).click();
  await expect(page.getByRole("region", { name: "Timeline" }).getByRole("listitem")).toHaveCount(10);
  await expect(
    page.getByLabel("Agent lane").getByRole("button", { name: /Stagger the list in/ }),
  ).toBeVisible();
});
