// Pan and zoom on the 5,000-node document, measured in real Chrome (roadmap M3: 60 fps).
// The numbers are printed and written to test-results/perf.json on every run. They are held to the budget
// only where a GPU draws the canvas: CI has none, and software WebGL is not what a person's machine does.
import { mkdirSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { expect, test } from "@playwright/test";
import { type Klein, ready, startKlein, stats } from "./harness.ts";

// Another grid in its place, for the 10,000-node budget (at least 30 fps): `node scripts/make-fixture.ts 100 <file>`.
// Its numbers are reported; only the 5,000-node grid is held to 60 fps.
const fixture = process.env.KLEIN_PERF_FIXTURE ?? "fixtures/grid-5000.klein";
const file = basename(fixture);
let klein: Klein;
test.beforeEach(async () => {
  klein = await startKlein(fixture);
});
test.afterEach(() => klein.stop());

test("pan and zoom on 5,000 nodes", async ({ page }) => {
  const agent = await klein.agent();
  const started = Date.now();
  await page.goto(await agent.open(file));
  await page.waitForFunction(ready, undefined, { timeout: 30_000 });
  const load = Date.now() - started;
  // A person cannot begin to pan in the tenth of a second after the page appears; a script can, and then it
  // measures the editor before it has kept the pixels it pans with. Begin where a person begins.
  await page.waitForFunction(() => window.__klein.settled);

  /** Drives the canvas with one wheel event per frame, as a trackpad does, and times every frame. */
  const drive = (kind: "pan" | "zoom" | "zoomed-in pan") =>
    page.evaluate(async (kind) => {
      const canvas = document.querySelector("canvas") as HTMLCanvasElement;
      const box = canvas.getBoundingClientRect();
      const wheel = (init: WheelEventInit) =>
        canvas.dispatchEvent(
          new WheelEvent("wheel", {
            bubbles: true,
            cancelable: true,
            clientX: box.left + box.width / 2,
            clientY: box.top + box.height / 2,
            ...init,
          }),
        );
      const frames: number[] = [];
      const drawn: number[] = [];
      const before = window.__klein.paints.length;
      window.__klein.paints.length = 0;
      let last = 0;
      await new Promise<void>((done) => {
        let i = 0;
        const tick = (now: number) => {
          if (last) frames.push(now - last);
          last = now;
          drawn.push(window.__klein.pictures.drawn);
          if (i >= 240) return done();
          const phase = Math.sin((i / 240) * Math.PI * 4); // there and back, twice
          if (kind === "zoom") wheel({ deltaY: phase * 12, ctrlKey: true });
          else wheel({ deltaX: phase * 40, deltaY: Math.cos((i / 240) * Math.PI * 4) * 24 });
          i++;
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      void before;
      return { frames, paints: [...window.__klein.paints], drawn };
    }, kind);

  const probe = await page.evaluate(() => ({
    gl: window.__klein.gl,
    pictures: window.__klein.pictures.total,
    layers: window.__klein.layers,
  }));
  const run = async (kind: Parameters<typeof drive>[0]) => {
    const r = await drive(kind);
    const frame = stats(r.frames);
    return {
      frame_ms: frame,
      fps_median: Math.round(1000 / frame.median),
      over_20ms: r.frames.filter((f) => f > 20).length,
      // which frames were late, and how late: a cluster at the start is warming up, a scatter is load
      late: r.frames.flatMap((f, i) => (f > 20 ? `${i}:${Math.round(f)}` : [])).join(" "),
      paint_ms: stats(r.paints),
      pictures_drawn: { min: Math.min(...r.drawn), max: Math.max(...r.drawn), of: probe.pictures },
    };
  };
  const fit = { pan: await run("pan"), zoom: await run("zoom") };
  // zoomed in, most of the page is off screen: culling should show in the count of pictures drawn
  await page.locator("canvas").focus();
  for (let i = 0; i < 8; i++) await page.keyboard.press("+");
  const close = { pan: await run("zoomed-in pan") };

  const report = {
    renderer: probe.gl,
    gpu: !process.env.CI,
    viewport: page.viewportSize(),
    layers: probe.layers,
    load_ms: load,
    whole_page: fit,
    zoomed_in: close,
  };
  console.log(`perf: ${JSON.stringify(report, null, 2)}`);
  mkdirSync("test-results", { recursive: true });
  writeFileSync("test-results/perf.json", `${JSON.stringify(report, null, 2)}\n`);
  test.info().annotations.push({ type: "perf", description: JSON.stringify(report) });

  expect(probe.layers).toBeGreaterThanOrEqual(5000);
  expect(close.pan.pictures_drawn.max).toBeLessThan(probe.pictures); // culling
  if (!process.env.CI && !process.env.KLEIN_PERF_FIXTURE) {
    // 60 fps: the usual frame is one refresh (16.7 ms) and no more than a few in 240 are missed
    for (const r of [fit.pan, fit.zoom, close.pan]) {
      expect(r.frame_ms.median).toBeLessThan(17.5);
      expect(r.frame_ms.p95).toBeLessThan(20);
    }
  }
});

// Dragging on the same document (roadmap M4: a drag holds above 55 fps). The pointer is the real one, moved
// more often than the screen refreshes; each frame previews the drag (a dry run of its ops, an evaluate, one picture recorded again)
// and paints. A frame over 18.2 ms is a frame below 55 fps.
test("dragging on 5,000 nodes", async ({ page }) => {
  // CI draws in software and holds no number to a budget, but the drag still has to reach 240 previewed frames
  // there: 40 to 53 s on the runs that passed, over the usual 60 s on two that did not. Time is not what CI checks.
  if (process.env.CI) test.setTimeout(180_000);
  const agent = await klein.agent();
  await page.goto(await agent.open("grid-5000.klein"));
  await page.waitForFunction(ready, undefined, { timeout: 30_000 });
  const box = await page.locator("canvas").boundingBox();
  if (!box) throw new Error("no canvas");
  const ids = await page.evaluate(() => {
    const row = document.querySelector<HTMLElement>('[role="treeitem"]');
    return { frame: row?.dataset.id as string };
  });
  const frame = await page.evaluate((id) => window.__klein.screenRect(id), ids.frame);
  if (!frame) throw new Error("no frame");

  /**
   * Presses at a canvas point and moves in a slow circle, more often than the screen refreshes, until 240
   * frames have each previewed the drag. Only those frames are counted: an idle frame would flatter the numbers.
   */
  const drive = async (x: number, y: number, mode: string) => {
    await page.mouse.move(box.x + x, box.y + y);
    await page.mouse.down();
    await page.mouse.move(box.x + x + 6, box.y + y + 6, { steps: 2 });
    const got = await page.evaluate(() => window.__klein.drag);
    if (got !== mode) throw new Error(`pressing at ${x}, ${y} began "${got}", not "${mode}"`);
    await page.evaluate(() => {
      const rec = { frames: [] as number[], on: true };
      (window as unknown as { rec: typeof rec }).rec = rec;
      window.__klein.paints.length = 0;
      window.__klein.previews.length = 0;
      let last = 0;
      let seen = 0;
      const tick = (now: number) => {
        // the frame that just ended previewed the drag if the count of previews moved during it
        if (last && window.__klein.previews.length !== seen) rec.frames.push(now - last);
        seen = window.__klein.previews.length;
        last = now;
        if (rec.on) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    const counted = () =>
      page.evaluate(() => (window as unknown as { rec: { frames: number[] } }).rec.frames.length);
    for (let i = 0; i % 50 !== 49 || (await counted()) < 240; i++) {
      if (i > 20_000) throw new Error("the drag never reached 240 previewed frames");
      const a = (i / 600) * Math.PI * 4;
      await page.mouse.move(box.x + x + 6 + Math.sin(a) * 60, box.y + y + 6 + (1 - Math.cos(a)) * 40);
    }
    const r = await page.evaluate(() => {
      const rec = (window as unknown as { rec: { frames: number[]; on: boolean } }).rec;
      rec.on = false;
      const n = rec.frames.length;
      return {
        frames: rec.frames,
        previews: window.__klein.previews.slice(-n),
        paints: window.__klein.paints.slice(-n),
      };
    });
    await page.mouse.up();
    await page.waitForFunction(() => window.__klein.drag === null);
    const frames = stats(r.frames);
    return {
      frames: r.frames.length,
      frame_ms: frames,
      fps_median: Math.round(1000 / frames.median),
      over_18_2ms: r.frames.filter((f) => f > 18.2).length,
      previews: r.previews.length,
      preview_ms: stats(r.previews),
      paint_ms: stats(r.paints),
    };
  };

  // one layer inside a frame: pressing on it selects it and the drag moves it
  const layer = await drive(frame.x + frame.w * 0.13, frame.y + frame.h * 0.1, "move");
  // a whole top-level frame with its hundred layers, by its name
  await page.keyboard.press("Escape"); // out to the frame, then to nothing: its handles are not in the way
  await page.keyboard.press("Escape");
  const whole = await drive(frame.x + 6, frame.y - 6, "move");
  const report = {
    renderer: await page.evaluate(() => window.__klein.gl),
    gpu: !process.env.CI,
    layer,
    frame: whole,
  };
  console.log(`perf (drag): ${JSON.stringify(report, null, 2)}`);
  mkdirSync("test-results", { recursive: true });
  writeFileSync("test-results/perf-drag.json", `${JSON.stringify(report, null, 2)}\n`);
  test.info().annotations.push({ type: "perf", description: JSON.stringify(report) });

  expect((await agent.call("klein_get_history", { doc: "grid-5000.klein" })).entries).toHaveLength(2); // two drags, two changes
  for (const r of [layer, whole]) {
    expect(r.frames).toBeGreaterThanOrEqual(240);
    if (!process.env.CI) {
      expect(r.frame_ms.median).toBeLessThan(18.2);
      expect(r.over_18_2ms).toBeLessThanOrEqual(r.frames * 0.05);
    }
  }
});

// Playback (roadmap M6: a scene plays at 60 fps). A 6 s scene of 12 cards, 300 layers in all; every card fades
// and rises, so every frame samples the scene, evaluates the twelve cards again and records their pictures.
test("playing a scene of 300 layers", async ({ page }) => {
  await klein.stop();
  klein = await startKlein("fixtures/hello.klein");
  const agent = await klein.agent();
  const doc = "hello.klein";
  const solid = (color: string) => [{ kind: "solid", color }];
  const scene = (
    await agent.apply(doc, "A scene", [
      {
        op: "create",
        ref: "$scene",
        kind: "scene",
        name: "Launch",
        at: { parent: "doc" },
        props: { w: 1920, h: 1080, duration: 6, fps: 60, background: "#14161A" },
      },
    ])
  ).refs.$scene as string;
  for (let c = 0; c < 12; c++) {
    const at = { parent: "$card" };
    await agent.apply(doc, `Card ${c + 1}`, [
      {
        op: "create",
        ref: "$card",
        kind: "frame",
        name: `Card ${c + 1}`,
        at: { parent: scene },
        props: {
          x: 60 + (c % 4) * 460,
          y: 60 + Math.floor(c / 4) * 330,
          w: 420,
          h: 290,
          radius: 16,
          fills: solid("#22252B"),
          clip: true,
        },
      },
      // 24 layers inside: a heading, a line of text and 22 bars
      {
        op: "create",
        kind: "text",
        name: "Heading",
        at,
        props: { content: `Card ${c + 1}`, x: 24, y: 20, size: 28, weight: 700, fills: solid("#FFFFFF") },
      },
      {
        op: "create",
        kind: "text",
        name: "Line",
        at,
        props: { content: "Sixty frames a second", x: 24, y: 60, size: 16, fills: solid("#9AA1AD") },
      },
      ...Array.from({ length: 22 }, (_, i) => ({
        op: "create",
        kind: i % 3 ? "rect" : "ellipse",
        name: `Bar ${i + 1}`,
        at,
        props: {
          x: 24 + (i % 11) * 34,
          y: 110 + Math.floor(i / 11) * 80,
          w: 26,
          h: 60,
          radius: i % 3 ? 6 : undefined,
          fills: solid(["#C9A227", "#5B7CFF", "#E0447C"][i % 3] as string),
        },
      })),
      // the whole card comes in and, later, leaves; all twelve are moving for most of the scene
      {
        op: "create",
        kind: "block",
        name: "Fade in",
        at: { parent: scene },
        props: {
          target: "$card",
          prop: "opacity",
          from: 0,
          to: 1,
          t0: c * 0.1,
          t1: c * 0.1 + 2.5,
          ease: { spring: { bounce: 0 } },
        },
      },
      {
        op: "create",
        kind: "block",
        name: "Rise",
        at: { parent: scene },
        props: {
          target: "$card",
          prop: "y",
          from: 60 + Math.floor(c / 4) * 330 + 120,
          to: 60 + Math.floor(c / 4) * 330,
          t0: c * 0.1,
          t1: c * 0.1 + 2.5,
          ease: { spring: { bounce: 0.3 } },
        },
      },
      {
        op: "create",
        kind: "block",
        name: "Turn",
        at: { parent: scene },
        props: { target: "$card", prop: "rotation", from: 0, to: 4, t0: 2.5, t1: 6, ease: "linear" },
      },
    ]);
  }
  await page.goto(await agent.open(doc));
  await page.waitForFunction(ready);
  await page
    .getByRole("navigation", { name: "Pages" })
    .getByRole("button", { name: /Launch/ })
    .click();
  await page.waitForFunction(() => window.__klein.scene !== null && window.__klein.settled);
  const layers = await page.evaluate(() => window.__klein.layers);

  await page.getByRole("region", { name: "Timeline" }).getByRole("button", { name: "Play" }).click();
  await page.waitForFunction(() => !window.__klein.playing && window.__klein.t === 6, undefined, {
    timeout: 20_000,
  });
  const r = await page.evaluate(() => ({
    frames: [...window.__klein.frames],
    times: window.__klein.times.length,
    paints: window.__klein.paints.slice(-360),
    gl: window.__klein.gl,
  }));
  const frame = stats(r.frames);
  const report = {
    renderer: r.gl,
    gpu: !process.env.CI,
    viewport: page.viewportSize(),
    layers,
    moving_layers: 12 * 25,
    frames_measured: frame.n,
    scene_frames_shown: r.times, // of 361: the instants on the scene's grid that were drawn
    frame_ms: frame,
    fps_median: Math.round(1000 / frame.median),
    over_20ms: r.frames.filter((f) => f > 20).length,
    late: r.frames.flatMap((f, i) => (f > 20 ? `${i}:${Math.round(f)}` : [])).join(" "), // frame index: ms
    paint_ms: stats(r.paints),
  };
  console.log(`perf (playback): ${JSON.stringify(report, null, 2)}`);
  mkdirSync("test-results", { recursive: true });
  writeFileSync("test-results/perf-playback.json", `${JSON.stringify(report, null, 2)}\n`);
  test.info().annotations.push({ type: "perf", description: JSON.stringify(report) });

  expect(layers).toBeGreaterThanOrEqual(300);
  if (!process.env.CI) {
    expect(frame.median).toBeLessThan(17.5);
    expect(frame.p95).toBeLessThan(20);
  }
});
