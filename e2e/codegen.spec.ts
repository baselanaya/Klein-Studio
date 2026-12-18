// The exported code, built by Vite with Tailwind like an app would build it, in Chrome: every element's box is
// where Klein puts its layer, within a pixel (milestone 9). Boxes, not pixels: the browser draws text its own way.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { generate } from "@klein/codegen";
import { evaluate, type Id, parse } from "@klein/core";
import { stillEnv } from "@klein/host";
import { expect, test } from "@playwright/test";
import { serveApp } from "./codegen-app.ts";

const SCREEN = "n_6lxnp4" as Id;
let server: Awaited<ReturnType<typeof serveApp>> | undefined;

const load = (file: string) => {
  const parsed = parse(JSON.parse(readFileSync(file, "utf8")));
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems));
  return parsed.doc;
};

async function serve(file: string) {
  const doc = load(file);
  const env = await stillEnv(resolve("fixtures"));
  server = await serveApp(generate(doc, SCREEN, env, { trace: true }));
  return { doc, env, url: server.url };
}

test.afterEach(async () => server?.close());

for (const fixture of ["fixtures/settings.klein", "fixtures/settings-system.klein"])
  test(`${fixture}: each exported element's box is within 1 px of Klein's`, async ({ page }) => {
    const { doc, env, url } = await serve(fixture);
    await page.goto(url);
    await page.locator("[data-klein]").first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    const browser: Record<string, { x: number; y: number; w: number; h: number }> = await page.evaluate(
      () => {
        const all = [...document.querySelectorAll<HTMLElement>("[data-klein]")];
        const origin = all[0]?.getBoundingClientRect() ?? new DOMRect();
        return Object.fromEntries(
          all.map((el) => {
            const r = el.getBoundingClientRect();
            return [el.dataset.klein, { x: r.x - origin.x, y: r.y - origin.y, w: r.width, h: r.height }];
          }),
        );
      },
    );
    const layers = evaluate(doc, SCREEN, 0, env).layers;
    expect(Object.keys(browser).sort()).toEqual(layers.map((l) => l.addr).sort());
    const deltas = layers.map((l) => {
      const b = browser[l.addr] as (typeof browser)[string];
      const d = Math.max(
        Math.abs(b.x - l.rect.x),
        Math.abs(b.y - l.rect.y),
        Math.abs(b.w - l.rect.w),
        Math.abs(b.h - l.rect.h),
      );
      return { addr: l.addr, d, klein: l.rect, browser: b };
    });
    const worst = deltas.reduce((a, b) => (b.d > a.d ? b : a));
    const mean = deltas.reduce((s, x) => s + x.d, 0) / deltas.length;
    console.log(
      `codegen boxes ${fixture}: ${deltas.length} elements, max delta ${worst.d.toFixed(3)} px (${worst.addr}), mean ${mean.toFixed(3)} px`,
    );
    for (const x of deltas)
      expect(
        x.d,
        `${x.addr}: Klein ${JSON.stringify(x.klein)}, browser ${JSON.stringify(x.browser)}`,
      ).toBeLessThanOrEqual(1);
  });
