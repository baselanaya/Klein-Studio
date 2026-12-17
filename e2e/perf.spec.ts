// Pan and zoom on the 5,000-node document, measured in real Chrome (roadmap M3: 60 fps).
// The numbers are printed and written to test-results/perf.json on every run. They are held to the budget
// only where a GPU draws the canvas: CI has none, and software WebGL is not what a person's machine does.
import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { type Klein, ready, startKlein, stats } from "./harness.ts";

let klein: Klein;
test.beforeEach(async () => {
  klein = await startKlein("fixtures/grid-5000.klein");
});
test.afterEach(() => klein.stop());

test("pan and zoom on 5,000 nodes", async ({ page }) => {
  const agent = await klein.agent();
  const started = Date.now();
  await page.goto(await agent.open("grid-5000.klein"));
  await page.waitForFunction(ready, undefined, { timeout: 30_000 });
  const load = Date.now() - started;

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
  if (!process.env.CI) {
    // 60 fps: the usual frame is one refresh (16.7 ms) and no more than a few in 240 are missed
    for (const r of [fit.pan, fit.zoom, close.pan]) {
      expect(r.frame_ms.median).toBeLessThan(17.5);
      expect(r.frame_ms.p95).toBeLessThan(20);
    }
  }
});
