// The stage (roadmap M7): a design frame on a 3D phone, a camera that moves, and stills of it from the daemon.
import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { type Klein, look, pixelAt, pixelsIn, ready, startKlein, stats } from "./harness.ts";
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
  // software GL compiles three's shaders slowly the first time
  await expect
    .poll(async () => near(await sceneMiddle(page), [0x2b, 0x50, 0xe0]), { timeout: 30_000 })
    .toBe(true);
  const before = await page.evaluate(() => window.__klein.stage.renders);
  await agent.apply(doc, "Button goes rose", [
    { op: "set", id: ids.$button, props: { fills: solid("#E0306A") } },
  ]);
  await page.waitForFunction((n) => window.__klein.stage.renders > n, before);
  await expect.poll(async () => near(await sceneMiddle(page), [0xe0, 0x30, 0x6a])).toBe(true);
});

test("a colour variable bound on the page reaches the phone's screen when its value changes", async ({
  page,
}) => {
  const agent = await klein.agent("claude-code");
  const ids = await stageScene(agent);
  const { $brand } = (
    await agent.apply(doc, "Brand colour as a variable", [
      {
        op: "create",
        ref: "$brand",
        kind: "variable",
        name: "Brand",
        at: { parent: "doc" },
        props: { value: "#2B50E0" },
      },
      { op: "set", id: ids.$button, props: { bind: { "fills[0].color": "$brand" } } },
    ])
  ).refs as { $brand: string };
  await showStage(page, agent);
  await expect
    .poll(async () => near(await sceneMiddle(page), [0x2b, 0x50, 0xe0]), { timeout: 30_000 })
    .toBe(true);
  const before = await page.evaluate(() => window.__klein.stage.renders);
  await agent.apply(doc, "Brand goes rose", [{ op: "set", id: $brand, props: { value: "#E0306A" } }]);
  await page.waitForFunction((n) => window.__klein.stage.renders > n, before);
  await expect.poll(async () => near(await sceneMiddle(page), [0xe0, 0x30, 0x6a])).toBe(true);
});

test("with the camera selected and Record on, two drags at two times are a two-shot camera move", async ({
  page,
}) => {
  test.setTimeout(120_000);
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
  await expect(page.getByRole("textbox", { name: /^Text of / })).toBeFocused();
  await page.keyboard.type("Fresh words");
  await page.mouse.click(canvas.x + home.x + home.w + 400, canvas.y + home.y + 300); // a click outside ends the typing
  const fresh = async () => {
    const texts = await agent.call("klein_find_nodes", { doc, where: { kind: "text" } });
    const ids = texts.matches.map((m: { id: string }) => m.id);
    return (await agent.call("klein_get_nodes", { doc, ids })).nodes.find(
      (n: { props: { content?: string } }) => n.props.content === "Fresh words",
    )?.props.fills;
  };
  // the typing is committed when the click ends it: wait for it to reach the daemon
  await expect.poll(fresh).toEqual([{ kind: "solid", color: "#F5F5F7" }]);
  // the font field is one line high, as the weight beside it
  const panel = page.getByRole("complementary", { name: "Properties" });
  const font = await panel.getByLabel("Font", { exact: true }).boundingBox();
  const weight = await panel.getByLabel("Weight").boundingBox();
  expect(font?.height).toBe(weight?.height);
  expect(
    await panel.getByLabel("Font", { exact: true }).evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
  ).toBe(true);
});

/** The PNG of klein_render_image, and its size. */
const still = async (agent: Agent, target: string, t = 0) => {
  const r = await agent.raw("klein_render_image", { doc, target, t, max_px: 640 });
  if (r.isError) throw new Error(r.content[0]?.text);
  const png = Buffer.from(r.content.find((c: { type: string }) => c.type === "image").data, "base64");
  return { png, width: r.structuredContent.width, height: r.structuredContent.height };
};
/** Headless browsers this test's daemon started: their profiles are klein-chrome-* folders in its run folder. */
const browsers = () =>
  execSync(`pgrep -f -- '--user-data-dir=${klein.run}/klein-chrome-' || true`, { encoding: "utf8" })
    .trim()
    .split("\n")
    .filter(Boolean).length;

test("klein_render_image of a stage works with the editor closed, hidden and visible; the same t is the same picture", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const before = browsers();
  const agent = await klein.agent("claude-code");
  const ids = await stageScene(agent);
  // no editor: the daemon's own headless Chrome paints it
  const a = await still(agent, ids.$scene);
  expect([a.width, a.height]).toEqual([640, 360]);
  expect(near(await pixelAt(a.png, 320, 180), [0x2b, 0x50, 0xe0])).toBe(true);
  expect(browsers()).toBeGreaterThan(before);
  expect((await still(agent, ids.$scene)).png.equals(a.png)).toBe(true);
  // another time is another picture
  await agent.apply(doc, "Camera move", [
    {
      op: "create",
      kind: "block",
      at: { parent: ids.$scene },
      props: { target: ids.$camera, prop: "position", from: [0, 0, 40], to: [-20, 6, 30], t0: 0, t1: 1 },
    },
  ]);
  const moved = await still(agent, ids.$scene, 1);
  expect(moved.png.equals(a.png)).toBe(false);
  expect((await still(agent, ids.$scene, 1)).png.equals(moved.png)).toBe(true);

  // the editor open but hidden (a tab behind another): browsers throttle hidden tabs, so it is not asked
  await showStage(page, agent);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(async () => (await agent.call("klein_get_editor_state", { doc })).visible).toBe(false);
  const hidden = await still(agent, ids.$scene);
  expect(hidden.png.equals(a.png)).toBe(true); // the same headless painter, the same picture

  // visible: the person's tab paints it, with the same content
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(async () => (await agent.call("klein_get_editor_state", { doc })).visible).toBe(true);
  const shown = await still(agent, ids.$scene);
  expect([shown.width, shown.height]).toEqual([640, 360]);
  expect(near(await pixelAt(shown.png, 320, 180), [0x2b, 0x50, 0xe0])).toBe(true);

  await klein.stop();
  await expect.poll(browsers).toBe(before); // the daemon took its browsers with it
});

test("a flat page on a laptop's screen is flat: no line where the floor would cut the lid", async () => {
  test.setTimeout(120_000);
  const agent = await klein.agent("claude-code");
  // the default floor (-10) and shadow: the laptop's base lies about 11 cm below the middle of its screen
  const { refs } = await agent.apply(doc, "A tall page on a laptop", [
    {
      op: "create",
      ref: "$page",
      kind: "frame",
      name: "Tall page",
      at: { parent: "p1" },
      props: { x: 600, y: 0, w: 1440, h: 4000, fills: solid("#E8E4DC") },
    },
    {
      op: "create",
      ref: "$scene",
      kind: "scene",
      name: "Laptop",
      at: { parent: "doc" },
      props: { w: 1280, h: 720, duration: 1, fps: 30, background: "#202020" },
    },
    { op: "create", ref: "$stage", kind: "stage", at: { parent: "$scene" }, props: { bloom: 0 } },
    {
      op: "create",
      kind: "camera",
      at: { parent: "$stage" },
      props: { position: [0, 0, 70], lookAt: [0, 0, 0], fov: 30 },
    },
    { op: "create", kind: "device", at: { parent: "$stage" }, props: { model: "laptop", screen: "$page" } },
  ]);
  const r = await agent.raw("klein_render_image", { doc, target: refs.$scene, t: 0, max_px: 1280 });
  const png = Buffer.from(r.content.find((c: { type: string }) => c.type === "image").data, "base64");
  // a strip down the middle of the screen (16:10, rows 192 to 540), from near its top to near its bottom edge
  const [x, y, w, h] = [560, 210, 160, 315];
  const px = await pixelsIn(png, x, y, w, h);
  const row = (i: number) => {
    let sum = 0;
    for (let j = 0; j < w; j++) sum += (px[(i * w + j) * 4] as number) + (px[(i * w + j) * 4 + 1] as number);
    return sum / (2 * w);
  };
  const rows = Array.from({ length: h }, (_, i) => row(i));
  const jumps = rows
    .slice(1, -1)
    .map((v, i) => Math.abs(v - ((rows[i] as number) + (rows[i + 2] as number)) / 2));
  expect(Math.max(...jumps)).toBeLessThan(1.5);
});

// The stage's pixels come from the GPU through three.js's shaders. Measured over ten runs on the reference machine
// they did not differ by a single pixel at threshold 0, so the stage is held to the editor's own tolerance
// (`look`, 5 pixels); a moved device, a changed material or a lost screen changes thousands.

test("the stage looks as it did: a phone from the hero angle, lit, with its shadow", async ({ page }) => {
  test.skip(!!process.env.CI, "baselines are from a machine with a GPU");
  const agent = await klein.agent("claude-code");
  const ids = await stageScene(agent);
  const hero = (await agent.call("klein_render_image", { doc, target: ids.$scene, suggest_camera: 0.7 }))
    .cameras["hero-left"];
  await agent.apply(doc, "Hero angle", [{ op: "set", id: ids.$camera, props: hero }]);
  // the person's visible tab paints it on the GPU: the whole scene, without the editor around it
  await showStage(page, agent);
  const { png } = await still(agent, ids.$scene);
  expect(png).toMatchSnapshot("stage-hero.png", look);
});

test("a two-shot camera move plays at 60 fps at 1080p", async ({ page }) => {
  test.setTimeout(120_000);
  const agent = await klein.agent("claude-code");
  const ids = await stageScene(agent);
  // 1080p, with the effects on: a little glow and a shallow depth of field
  const move = (t0: number, t1: number, from: number[], to: number[]) => ({
    op: "create",
    kind: "block",
    at: { parent: ids.$scene },
    props: { target: ids.$camera, prop: "position", from, to, t0, t1, ease: { spring: { bounce: 0 } } },
  });
  await agent.apply(doc, "Two-shot move", [
    { op: "set", id: ids.$scene, props: { w: 1920, h: 1080, duration: 5 } },
    { op: "set", id: ids.$stage, props: { bloom: 0.25 } },
    { op: "set", id: ids.$camera, props: { aperture: 0.3 } },
    move(0, 2.5, [-24, 8, 36], [0, 0, 40]),
    move(2.5, 5, [0, 0, 40], [20, 5, 28]),
  ]);
  await showStage(page, agent);
  await page.locator("canvas").first().press("0");
  await page.waitForFunction(() => window.__klein.stage.w === 1920 && window.__klein.settled);
  await page.getByRole("region", { name: "Timeline" }).getByRole("button", { name: "Play" }).click();
  await page.waitForFunction(() => !window.__klein.playing && window.__klein.t === 5, undefined, {
    timeout: 60_000,
  });
  const r = await page.evaluate(() => ({
    frames: [...window.__klein.frames],
    times: window.__klein.times.length,
    stage: window.__klein.stage,
    gl: window.__klein.gl,
  }));
  const frame = stats(r.frames);

  // Scrubbing (architecture §11: 60 fps at 1080p): the playhead dragged there and back across the ruler, the
  // pointer moved more often than the screen refreshes. Only frames in which the stage drew again are counted.
  // On CI, software GL draws each of those 1,200 moves slowly enough to outlast any timeout; it is a GPU budget
  const scrubbed = process.env.CI ? [] : await scrubTimeline(page);
  const scrub = stats(scrubbed);

  const report = {
    renderer: r.gl,
    gpu: !process.env.CI,
    scrub: {
      frames_measured: scrub.n,
      frame_ms: scrub,
      fps_median: Math.round(1000 / scrub.median),
      over_20ms: scrubbed.filter((f) => f > 20).length,
    },
    stage_px: [r.stage.w, r.stage.h],
    stage_renders: r.stage.renders,
    frames_measured: frame.n,
    scene_frames_shown: r.times, // of 301
    frame_ms: frame,
    fps_median: Math.round(1000 / frame.median),
    over_16_7ms: r.frames.filter((f) => f > 1000 / 60 + 0.5).length,
    over_20ms: r.frames.filter((f) => f > 20).length,
  };
  console.log(`perf (stage): ${JSON.stringify(report, null, 2)}`);
  mkdirSync("test-results", { recursive: true });
  writeFileSync("test-results/perf-stage.json", `${JSON.stringify(report, null, 2)}\n`);
  test.info().annotations.push({ type: "perf", description: JSON.stringify(report) });
  expect([r.stage.w, r.stage.h]).toEqual([1920, 1080]);
  if (!process.env.CI) {
    expect(scrub.n).toBeGreaterThanOrEqual(240);
    for (const f of [frame, scrub]) {
      expect(f.median).toBeLessThan(17.5);
      expect(f.p95).toBeLessThan(20);
    }
  }
});

/** Drags the playhead there and back across the ruler; the time between frames in which the stage drew again. */
async function scrubTimeline(page: Page): Promise<number[]> {
  const ruler = await page
    .getByRole("region", { name: "Timeline" })
    .getByRole("slider", { name: "Playhead" })
    .boundingBox();
  if (!ruler) throw new Error("no ruler");
  const y = ruler.y + ruler.height / 2;
  await page.mouse.move(ruler.x + ruler.width * 0.05, y);
  await page.mouse.down();
  await page.evaluate(() => {
    const rec = { frames: [] as number[], on: true };
    (window as unknown as { rec: typeof rec }).rec = rec;
    let last = 0;
    let seen = window.__klein.stage.renders;
    const tick = (now: number) => {
      if (last && window.__klein.stage.renders !== seen) rec.frames.push(now - last);
      seen = window.__klein.stage.renders;
      last = now;
      if (rec.on) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  for (let i = 0; i < 1200; i++)
    await page.mouse.move(ruler.x + ruler.width * (0.5 - 0.45 * Math.cos((i / 600) * Math.PI * 2)), y);
  const frames = await page.evaluate(() => {
    const rec = (window as unknown as { rec: { frames: number[]; on: boolean } }).rec;
    rec.on = false;
    return rec.frames;
  });
  await page.mouse.up();
  return frames;
}
