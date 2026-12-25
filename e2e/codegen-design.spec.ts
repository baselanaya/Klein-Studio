// M12 in Chrome: an exported button's states are CSS states, an exported responsive page at a breakpoint's
// width has that breakpoint's boxes (within 2 px), and an exported page paints the pixels Klein paints.
import { resolve } from "node:path";
import { type CodeFile, generate } from "@klein/codegen";
import { type Doc, evaluate, type Id } from "@klein/core";
import { renderStill, stillEnv } from "@klein/host";
import { expect, test } from "@playwright/test";
import { docOf } from "../packages/core/test/env.ts";
import { serveApp } from "./codegen-app.ts";
import { pngRgb } from "./video.ts";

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

test("an exported responsive page swaps its nav for the narrow one, and shows each instance where Klein does", async ({
  page,
}) => {
  const text = (id: string, content: string, props: Record<string, unknown> = {}) =>
    ["text", id, { content, fills: solid("#ECEEF1"), ...props }] as never;
  const doc: Doc = docOf(
    [
      "frame",
      "nav",
      {
        component: true,
        w: 1200,
        h: 64,
        layout: "row",
        gap: 24,
        padding: [20, 32, 20, 32],
        fills: solid("#1E2024"),
        axes: { width: ["1200", "390"] },
        variants: {
          "width=390": {
            w: 390,
            padding: [20, 16, 20, 16],
            "o:links:visible": false,
            "o:menu:visible": true,
          },
        },
      },
      [
        ["frame", "holder", { slot: true, layout: "row", w: 40, h: 24 }],
        text("links", "Features Pricing Docs"),
        text("menu", "Menu", { visible: false }),
      ],
    ],
    [
      "frame",
      "chip",
      { component: true, layout: "row", padding: [4, 10, 4, 10], radius: 12, fills: solid("#3358F0") },
      [text("chipt", "New")],
    ],
    [
      "frame",
      "landing",
      {
        component: true,
        w: 1200,
        h: "hug",
        layout: "column",
        gap: 16,
        fills: solid("#16171B"),
        axes: { width: ["1200", "390"] },
        variants: {
          "width=390": {
            w: 390,
            "o:bar:variant": { width: "390" },
            "o:promo:visible": true,
            "o:wide:visible": false,
          },
        },
      },
      [
        [
          "instance",
          "bar",
          { component: "nav" },
          [
            [
              "path",
              "logo",
              {
                w: 40,
                h: 24,
                d: "M0 0 L40 0 L40 24 L0 24 Z",
                fills: [
                  {
                    kind: "linear",
                    from: [0, 0],
                    to: [1, 0],
                    stops: [
                      { at: 0, color: "#FF0000" },
                      { at: 1, color: "#00FF00" },
                    ],
                  },
                ],
              },
            ],
          ],
        ],
        ["instance", "promo", { component: "chip", visible: false }],
        ["instance", "wide", { component: "chip" }],
      ],
    ],
    ["instance", "mobile", { component: "landing", variant: { width: "390" }, x: 1300 }],
  );
  const env = await stillEnv(resolve("fixtures"));
  server = await serve(generate(doc, "landing" as Id, env, { trace: true }), "Landing");
  for (const [width, at] of [
    [1200, "landing"],
    [390, "mobile"],
  ] as const) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(server.url);
    await page.locator("[data-klein]").first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    // the elements shown: a hidden call of the other variant has no boxes
    const shown: Record<string, { x: number; y: number; w: number; h: number }> = await page.evaluate(() => {
      const all = [...document.querySelectorAll<HTMLElement>("[data-klein]")].filter(
        (el) => el.getClientRects().length > 0,
      );
      const origin = all[0]?.getBoundingClientRect() ?? new DOMRect();
      return Object.fromEntries(
        all.map((el) => {
          const r = el.getBoundingClientRect();
          return [el.dataset.klein, { x: r.x - origin.x, y: r.y - origin.y, w: r.width, h: r.height }];
        }),
      );
    });
    const layers = evaluate(doc, at as Id, 0, env).layers;
    const mark = (addr: string) => (addr === at ? "landing" : addr.replace(/^mobile\//, ""));
    expect(Object.keys(shown).sort(), `${width} px`).toEqual(layers.map((l) => mark(l.addr)).sort());
    for (const l of layers) {
      const b = shown[mark(l.addr)];
      const d =
        b &&
        Math.max(
          Math.abs(b.x - l.rect.x),
          Math.abs(b.y - l.rect.y),
          Math.abs(b.w - l.rect.w),
          Math.abs(b.h - l.rect.h),
        );
      expect(
        d,
        `${width} px, ${l.addr}: Klein ${JSON.stringify(l.rect)}, Chrome ${JSON.stringify(b)}`,
      ).toBeLessThanOrEqual(2);
    }
    // each breakpoint's copy of the nav draws the logo with a gradient of its own, so the one shown paints it
    const logo = await page.evaluate(() => {
      const el = [...document.querySelectorAll<HTMLElement>('[data-klein="logo"]')].find(
        (e) => e.getClientRects().length > 0,
      );
      const r = el?.getBoundingClientRect();
      return r && { x: Math.round(r.x), y: Math.round(r.y + r.height / 2), w: Math.round(r.width) };
    });
    if (!logo) throw new Error(`no logo shown at ${width} px`);
    const png = pngRgb(await page.screenshot());
    const tone = (x: number) => {
      const [r = 0, g = 0, b = 0] = [0, 1, 2].map((k) => png[(logo.y * width + x) * 3 + k] as number);
      return r > 200 && g < 60 && b < 60
        ? "red"
        : g > 200 && r < 60 && b < 60
          ? "green"
          : `rgb ${r} ${g} ${b}`;
    };
    expect([tone(logo.x + 2), tone(logo.x + logo.w - 3)], `${width} px, the logo's ends`).toEqual([
      "red",
      "green",
    ]);
  }
});

test("an exported page paints every fill and stroke Klein paints, gradients included", async ({ page }) => {
  const lin = (a: string, b: string) => ({
    kind: "linear",
    from: [0, 0],
    to: [1, 1],
    stops: [
      { at: 0, color: a },
      { at: 1, color: b },
    ],
  });
  const radial = { ...lin("#FF00FF", "#00AAAA"), kind: "radial", center: [0.5, 0.5], radius: 0.5 };
  const d = "M4 4 L76 4 L76 76 L4 76 Z";
  const [W, H] = [1300, 150];
  const doc = docOf([
    "frame",
    "f",
    { w: W, h: H, layout: "row", gap: 20, padding: [20, 20, 20, 20], fills: solid("#FFFFFF") },
    [
      ["path", "two", { w: 80, h: 80, d, fills: [...solid("#FF0000"), ...solid("#0000FF80")] }],
      [
        "path",
        "mix",
        {
          w: 80,
          h: 80,
          d,
          fills: [lin("#FF0000", "#00FF00"), ...solid("#0000FF60")],
          strokes: [lin("#000000", "#FFFFFF")],
          strokeWidth: 6,
        },
      ],
      ["path", "edge", { w: 80, h: 80, d, strokes: [radial], strokeWidth: 8 }],
      [
        "path",
        "edges",
        { w: 80, h: 80, d, strokes: [...solid("#FF0000"), ...solid("#0000FF80")], strokeWidth: 8 },
      ],
      [
        "path",
        "layers",
        {
          w: 80,
          h: 80,
          d,
          fills: [...solid("#FF0000"), ...solid("#0000FF80")],
          strokes: solid("#00000080"),
          strokeWidth: 8,
        },
      ],
      [
        "line",
        "ln",
        { w: 80, h: 0, strokes: [lin("#FF0000", "#0000FF")], strokeWidth: 6, strokeCap: "round" },
      ],
      [
        "frame",
        "card",
        {
          w: 120,
          h: 80,
          radius: 16,
          layout: "row",
          padding: [10, 10, 10, 10],
          fills: solid("#EEEEEE"),
          strokes: [lin("#FF0000", "#0000FF")],
          strokeWidth: 6,
        },
        [["rect", "dot", { w: 20, h: 20, fills: solid("#333333") }]],
      ],
      [
        "rect",
        "duo",
        {
          w: 80,
          h: 80,
          fills: solid("#FFEE00"),
          strokes: [...solid("#FF0000"), ...solid("#0000FF80")],
          strokeWidth: 8,
        },
      ],
      [
        "ellipse",
        "oval",
        {
          w: 80,
          h: 60,
          fills: solid("#FFEE00"),
          strokes: [radial, ...solid("#0000FF40")],
          strokeWidth: 8,
          strokeDash: [10, 6],
        },
      ],
      [
        "rect",
        "sides",
        {
          w: 80,
          h: 80,
          fills: solid("#DDDDDD"),
          strokes: [lin("#00AA00", "#0000AA"), ...solid("#FF000060")],
          strokeWidth: 4,
          strokeWidths: [2, 8, 4, 0],
        },
      ],
      // what a frame holds covers its stroke, as in Klein
      [
        "frame",
        "wrap",
        {
          w: 80,
          h: 80,
          layout: "column",
          fills: solid("#EEEEEE"),
          strokes: [lin("#FF0000", "#0000FF")],
          strokeWidth: 10,
        },
        [["rect", "full", { w: "fill", h: 40, fills: solid("#333333") }]],
      ],
      // what it holds blends with what is behind it, as in Klein
      [
        "frame",
        "under",
        { w: 80, h: 80, layout: "row", padding: [10, 10, 10, 10], fills: solid("#FF0000") },
        [
          [
            "frame",
            "ring",
            {
              w: 60,
              h: 60,
              layout: "row",
              padding: [10, 10, 10, 10],
              strokes: [lin("#000000", "#FFFFFF")],
              strokeWidth: 4,
            },
            [["rect", "mul", { w: 40, h: 40, fills: solid("#0000FF"), blend: "multiply" }]],
          ],
        ],
      ],
    ],
  ]);
  const env = await stillEnv(resolve("fixtures"));
  const klein = pngRgb(
    Buffer.from(
      (await renderStill(doc, "f" as Id, { assetsDir: resolve("fixtures"), format: "png" })) as Uint8Array,
    ),
  );
  server = await serve(generate(doc, "f" as Id, env, { trace: true }), "F");
  await page.setViewportSize({ width: W, height: H });
  await page.goto(server.url);
  await page.locator("[data-klein]").first().waitFor();
  const code = pngRgb(await page.screenshot());
  // a pixel with its neighbours: a paint drawn wrong covers an area, where Chrome and Klein smooth an edge apart
  const near = (img: Buffer, x: number, y: number, k: number) => {
    let sum = 0;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++)
        sum += img[
          (Math.min(H - 1, Math.max(0, y + dy)) * W + Math.min(W - 1, Math.max(0, x + dx))) * 3 + k
        ] as number;
    return sum / 9;
  };
  const boxes = await page
    .locator("[data-klein]")
    .evaluateAll((all) =>
      all.map((el) => ({ id: (el as HTMLElement).dataset.klein, ...el.getBoundingClientRect().toJSON() })),
    );
  const wrong = boxes.map((b) => {
    let n = 0;
    for (let y = Math.max(0, Math.floor(b.y) - 8); y < Math.min(H, Math.ceil(b.bottom) + 8); y++)
      for (let x = Math.max(0, Math.floor(b.x) - 8); x < Math.min(W, Math.ceil(b.right) + 8); x++)
        if ([0, 1, 2].some((k) => Math.abs(near(klein, x, y, k) - near(code, x, y, k)) > 32)) n++;
    return `${b.id}: ${n}`;
  });
  expect(wrong, "pixels each box paints otherwise than Klein").toEqual(boxes.map((b) => `${b.id}: 0`));
});

test("each layout primitive, exported, has Klein's boxes within 1 px", async ({ page }) => {
  const rect = (id: string, props: Record<string, unknown> = {}) =>
    ["rect", id, { w: 40, h: 30, fills: solid("#3358F0"), ...props }] as never;
  const label = (id: string, content: string, props: Record<string, unknown> = {}) =>
    ["text", id, { content, fills: solid("#ECEEF1"), ...props }] as never;
  const doc: Doc = docOf([
    "frame",
    "screen",
    { w: 500, h: "hug", layout: "column", gap: 16, padding: [16, 16, 16, 16], fills: solid("#16171B") },
    [
      [
        "frame",
        "abs",
        { w: "fill", h: 60, layout: "row", gap: 8 },
        [rect("a1"), rect("pin", { absolute: true, x: 200, y: 10 }), rect("a2")],
      ],
      [
        "frame",
        "wrap",
        { w: 200, h: "hug", layout: "row", wrap: true, gap: 8 },
        [rect("w1"), rect("w2"), rect("w3"), rect("w4"), rect("w5")],
      ],
      [
        "frame",
        "minmax",
        { w: "fill", h: "hug", layout: "row", gap: 8 },
        [rect("m1", { w: "fill", maxW: 120 }), rect("m2", { w: 20, minW: 60 })],
      ],
      ["frame", "neg", { w: "hug", h: "hug", layout: "row", gap: -12 }, [rect("n1"), rect("n2"), rect("n3")]],
      [
        "frame",
        "base",
        { w: "hug", h: "hug", layout: "row", gap: 8, crossAlign: "baseline" },
        [label("big", "Big", { size: 32 }), label("small", "small", { size: 14 })],
      ],
      [
        "frame",
        "free",
        { w: 300, h: 100 },
        [
          rect("br", { x: 250, y: 60, constraints: { h: "right", v: "bottom" } }),
          rect("mid", { x: 130, y: 35, constraints: { h: "center", v: "center" } }),
        ],
      ],
      rect("sides", { w: 100, strokes: solid("#FFFFFF"), strokeWidths: [0, 0, 3, 0] }),
      label("spaced", "Letter spacing", { letterSpacing: 2 }),
      // placed absolutely and holding layers of their own (M18 brief 1 run 2): a frame, frames side by side in a
      // frame without auto layout, an instance of a component without it
      ["frame", "deco", { absolute: true, x: 300, y: 40, w: 120, h: 50 }, [rect("art", { x: 10, y: 5 })]],
      [
        "frame",
        "pair",
        { w: 300, h: 100 },
        [
          ["frame", "one", { x: 0, y: 0, w: 100, h: 50 }, [rect("o1")]],
          ["frame", "two", { x: 150, y: 40, w: 100, h: 50 }, [rect("o2")]],
        ],
      ],
      ["frame", "icon", { component: true, w: 24, h: 24 }, [rect("glyph", { x: 4, y: 4, w: 16, h: 16 })]],
      ["instance", "placed", { component: "icon", absolute: true, x: 420, y: 10 }],
      // fill on the height of a column that hugs it: as tall as its content, as Klein lays it out
      [
        "frame",
        "hugcol",
        { w: 200, h: "hug", layout: "column" },
        [label("grows", "Grows to its text", { w: "fill", h: "fill" })],
      ],
      // M17 brief 1 run 3: cards stretched across a row that hugs, each a column whose text fills it
      [
        "frame",
        "cards",
        { w: "fill", h: "hug", layout: "row", gap: 8 },
        [
          "Our Monday used to be six back-to-back calls, and now the team notices by Wednesday.",
          "Short.",
        ].map((quote, i) => [
          "frame",
          `card${i}`,
          { w: "fill", h: "fill", layout: "column", gap: 12, padding: [16, 16, 16, 16] },
          [label(`quote${i}`, quote, { w: "fill", h: "fill" }), label(`who${i}`, "Ines Calder")],
        ]),
      ],
    ],
  ]);
  const env = await stillEnv(resolve("fixtures"));
  server = await serve(generate(doc, "screen" as Id, env, { trace: true }), "Screen");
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
  // every layer that is off, so one run shows each primitive that breaks
  const off = evaluate(doc, "screen" as Id, 0, env).layers.flatMap((l) => {
    const b = browser[l.addr];
    const d =
      b &&
      Math.max(
        Math.abs(b.x - l.rect.x),
        Math.abs(b.y - l.rect.y),
        Math.abs(b.w - l.rect.w),
        Math.abs(b.h - l.rect.h),
      );
    return d !== undefined && d <= 1
      ? []
      : [`${l.addr}: Klein ${JSON.stringify(l.rect)}, Chrome ${JSON.stringify(b)}`];
  });
  expect(off).toEqual([]);
});
