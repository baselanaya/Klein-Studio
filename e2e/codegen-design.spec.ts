// M12 in Chrome: an exported button's states are CSS states, and an exported responsive page at a breakpoint's
// width has that breakpoint's boxes (within 2 px).
import { resolve } from "node:path";
import { type CodeFile, generate } from "@klein/codegen";
import { type Doc, evaluate, type Id } from "@klein/core";
import { stillEnv } from "@klein/host";
import { expect, test } from "@playwright/test";
import { docOf } from "../packages/core/test/env.ts";
import { serveApp } from "./codegen-app.ts";

let server: Awaited<ReturnType<typeof serveApp>> | undefined;
test.afterEach(async () => server?.close());

/** Serves the files with the exported screen `name` mounted (serveApp mounts one called Settings). */
const serve = (files: CodeFile[], name: string) =>
  serveApp(
    files.map((f) =>
      f.path === "index.ts"
        ? { ...f, text: `${f.text}export { ${name} as Settings } from "./${name}";\n` }
        : f,
    ),
  );
const solid = (color: string) => [{ kind: "solid", color }];

test("an exported button changes on hover and press, and a disabled one is disabled", async ({ page }) => {
  const doc = docOf([
    "frame",
    "screen",
    { w: 400, h: 200, layout: "row", gap: 16, padding: [20, 20, 20, 20], fills: solid("#16171B") },
    [
      [
        "frame",
        "button",
        {
          component: true,
          layout: "row",
          padding: [10, 16, 10, 16],
          radius: 8,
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
      ["instance", "off", { component: "button", variant: { state: "disabled" } }],
    ],
  ]);
  const env = await stillEnv(resolve("fixtures"));
  server = await serve(generate(doc, "screen" as Id, env), "Screen");
  await page.goto(server.url);
  const buttons = page.locator("button");
  await expect(buttons).toHaveCount(2);
  const bg = () => buttons.first().evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await bg()).toBe("rgb(51, 88, 240)");
  await buttons.first().hover();
  await expect.poll(bg).toBe("rgb(85, 119, 255)");
  await page.mouse.down();
  await expect.poll(bg).toBe("rgb(26, 61, 200)");
  await page.mouse.up();
  await expect(buttons.nth(1)).toBeDisabled();
  expect(await buttons.nth(1).evaluate((el) => getComputedStyle(el).opacity)).toBe("0.4");
});

test("an exported responsive page at 390 px has the 390 breakpoint's boxes, within 2 px", async ({
  page,
}) => {
  const text = (id: string, content: string, props: Record<string, unknown> = {}) =>
    ["text", id, { content, w: "fill", fills: solid("#ECEEF1"), ...props }] as never;
  const card = (id: string) =>
    [
      "frame",
      id,
      {
        w: "fill",
        h: "hug",
        layout: "column",
        gap: 8,
        padding: [16, 16, 16, 16],
        radius: 12,
        fills: solid("#282A30"),
      },
      [
        text(`${id}t`, "Plan your week", { size: 20, weight: 700 }),
        text(`${id}b`, "Keep the team in rhythm across time zones."),
      ],
    ] as never;
  const doc: Doc = docOf(
    [
      "frame",
      "landing",
      {
        component: true,
        w: 1200,
        h: "hug",
        layout: "column",
        gap: 32,
        padding: [64, 80, 64, 80],
        fills: solid("#1E2024"),
        axes: { width: ["1200", "390"] },
        variants: {
          "width=390": {
            w: 390,
            gap: 20,
            padding: [32, 16, 32, 16],
            "o:hero:size": 32,
            "o:cards:layout": "column",
          },
        },
      },
      [
        text("hero", "Find your tide", { size: 56, weight: 700 }),
        [
          "frame",
          "cards",
          { w: "fill", h: "hug", layout: "row", gap: 16 },
          [card("c1"), card("c2"), card("c3")],
        ],
      ],
    ],
    ["instance", "mobile", { component: "landing", variant: { width: "390" }, x: 1300 }],
  );
  const env = await stillEnv(resolve("fixtures"));
  server = await serve(generate(doc, "landing" as Id, env, { trace: true }), "Landing");
  await page.setViewportSize({ width: 390, height: 1200 });
  await page.goto(server.url);
  await page.locator("[data-klein]").first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  const browser: Record<string, { x: number; y: number; w: number; h: number }> = await page.evaluate(() => {
    const all = [...document.querySelectorAll<HTMLElement>("[data-klein]")];
    const origin = all[0]?.getBoundingClientRect() ?? new DOMRect();
    return Object.fromEntries(
      all.map((el) => {
        const r = el.getBoundingClientRect();
        return [el.dataset.klein, { x: r.x - origin.x, y: r.y - origin.y, w: r.width, h: r.height }];
      }),
    );
  });
  // the 390 breakpoint as Klein draws it: the instance's layers, by the source node each shows
  const layers = evaluate(doc, "mobile" as Id, 0, env).layers;
  expect(layers.length).toBeGreaterThan(5);
  for (const l of layers) {
    const id = l.addr === "mobile" ? "landing" : l.addr.slice("mobile/".length);
    const b = browser[id];
    expect(b, id).toBeDefined();
    const d =
      b &&
      Math.max(
        Math.abs(b.x - l.rect.x),
        Math.abs(b.y - l.rect.y),
        Math.abs(b.w - l.rect.w),
        Math.abs(b.h - l.rect.h),
      );
    expect(d, `${id}: Klein ${JSON.stringify(l.rect)}, Chrome ${JSON.stringify(b)}`).toBeLessThanOrEqual(2);
  }
});
