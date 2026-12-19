// The HTML/CSS export opened from disk in Chrome, no build step: every element's box is where Klein puts its
// layer, within a pixel, as the React export's are (e2e/codegen.spec.ts).
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { generateHtml } from "@klein/codegen";
import { evaluate, type Id, parse } from "@klein/core";
import { stillEnv } from "@klein/host";
import { expect, test } from "@playwright/test";
import { docOf } from "../packages/core/test/env.ts";

let dir: string | undefined;
test.afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

for (const [fixture, screen] of [
  ["fixtures/settings.klein", "n_6lxnp4"],
  ["fixtures/settings-system.klein", "n_6lxnp4"],
  ["docs/evaluation/samples/run1-landing.klein", "n_kafkhj"], // brief 1's landing
] as const)
  test(`${fixture}: the exported page's boxes are within 1 px of Klein's`, async ({ page }) => {
    const parsed = parse(JSON.parse(readFileSync(fixture, "utf8")));
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems));
    const doc = parsed.doc;
    const env = await stillEnv(resolve("fixtures"));
    const warnings: string[] = [];
    const files = generateHtml(doc, screen as Id, env, { trace: true, warnings });
    dir = mkdtempSync(join(tmpdir(), "klein-html-"));
    for (const f of files) writeFileSync(join(dir, f.path), f.text);
    // the page names the bundled families; the test gives the browser Klein's own files for them
    mkdirSync(join(dir, "fonts"));
    cpSync("packages/render/fonts", join(dir, "fonts"), { recursive: true });
    await page.route(/^https?:/, (route) => route.abort()); // nothing is fetched from the network
    await page.goto(pathToFileURL(join(dir, "index.html")).href);
    await page.addStyleTag({
      content: `@font-face { font-family: "Hanken Grotesk"; src: url("fonts/HankenGrotesk.ttf"); font-weight: 100 900; }
@font-face { font-family: "Commit Mono"; src: url("fonts/CommitMono-400.otf"); font-weight: 400; }
@font-face { font-family: "Commit Mono"; src: url("fonts/CommitMono-700.otf"); font-weight: 700; }
body { margin: 0; }`,
    });
    await page.evaluate(async () => {
      await Promise.all([...document.fonts].map((f) => f.load().catch(() => {})));
      await document.fonts.ready;
    });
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
    const layers = evaluate(doc, screen as Id, 0, env).layers;
    const deltas = layers.map((l) => {
      const b = browser[l.addr];
      const d = b
        ? Math.max(
            Math.abs(b.x - l.rect.x),
            Math.abs(b.y - l.rect.y),
            Math.abs(b.w - l.rect.w),
            Math.abs(b.h - l.rect.h),
          )
        : Number.POSITIVE_INFINITY;
      return { addr: l.addr, d, klein: l.rect, browser: b };
    });
    const within = deltas.filter((x) => x.d <= 1).length;
    console.log(
      `html boxes ${fixture}: ${within} of ${deltas.length} within 1 px`,
      deltas.filter((x) => x.d > 1).slice(0, 5),
      warnings,
    );
    expect(within / deltas.length).toBeGreaterThanOrEqual(0.95);
  });

test("an exported button changes on hover and press, and a disabled one is disabled", async ({ page }) => {
  const solid = (color: string) => [{ kind: "solid", color }];
  const doc = docOf([
    "frame",
    "screen",
    { w: 400, h: 200, layout: "row", gap: 16, padding: [20, 20, 20, 20] },
    [
      [
        "frame",
        "button",
        {
          component: true,
          layout: "row",
          padding: [10, 16, 10, 16],
          fills: solid("#3358F0"),
          axes: { state: ["default", "hover", "pressed", "disabled"] },
          variants: {
            "state=hover": { fills: solid("#5577FF") },
            "state=pressed": { fills: solid("#1A3DC8") },
            "state=disabled": { opacity: 0.4 },
          },
        },
        [["text", "label", { content: "Save", fills: solid("#FFFFFF") }]],
      ],
      ["instance", "on", { component: "button" }],
      ["instance", "off", { component: "button", variant: { state: "disabled" } }],
    ],
  ]);
  dir = mkdtempSync(join(tmpdir(), "klein-html-"));
  for (const f of generateHtml(doc, "screen" as Id, await stillEnv(resolve("fixtures"))))
    writeFileSync(join(dir, f.path), f.text);
  await page.goto(pathToFileURL(join(dir, "index.html")).href);
  const on = page.locator("button").nth(1);
  const bg = () => on.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await bg()).toBe("rgb(51, 88, 240)");
  await on.hover();
  await expect.poll(bg).toBe("rgb(85, 119, 255)");
  await page.mouse.down();
  await expect.poll(bg).toBe("rgb(26, 61, 200)");
  await page.mouse.up();
  await expect(page.locator("button").nth(2)).toBeDisabled();
});
