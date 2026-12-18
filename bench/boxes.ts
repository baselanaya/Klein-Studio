// Brief 1's box check for bench/score.ts --boxes: the frame's React export built with Vite + Tailwind, every element's
// box in Chrome against Klein's layout. The logic of docs/evaluation/scripts/boxes.ts.txt; needs Google Chrome.
import { readFileSync } from "node:fs";
import { generate } from "@klein/codegen";
import { evaluate, type Id, parse } from "@klein/core";
import { stillEnv } from "@klein/host";
import { chromium } from "@playwright/test";
import { serveApp } from "../e2e/codegen-app.ts";

export async function measureBoxes(file: string, node: Id) {
  const parsed = parse(JSON.parse(readFileSync(file, "utf8")));
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems).slice(0, 500));
  const doc = parsed.doc;
  const env = await stillEnv(file.replace(/\.klein$/, ".assets"));
  const files = generate(doc, node, env, { trace: true });
  const root = files.find((f) => f.path === "index.ts")?.text ?? "";
  const exported = /export \{ ([A-Za-z0-9_]+) \} from "\.\/(?!components)/.exec(root)?.[1] ?? "Settings";
  // serveApp imports { Settings } from ./src: alias the exported page to that name (in memory only)
  const app = await serveApp(
    files.map((f) =>
      f.path === "index.ts" && exported !== "Settings"
        ? {
            ...f,
            text: `${f.text}\nexport { ${exported} as Settings };\nimport { ${exported} } from "./${exported}";\n`,
          }
        : f,
    ),
  );
  const b = await chromium.launch({ channel: "chrome" });
  try {
    const layers = evaluate(doc, node, 0, env).layers;
    const page = await b.newPage({
      viewport: { width: Math.ceil(layers[0]?.rect.w ?? 1440) + 40, height: 1000 },
    });
    await page.goto(app.url);
    await page.locator("[data-klein]").first().waitFor({ timeout: 30_000 });
    await page.evaluate(() => document.fonts.ready);
    const boxes: Record<string, { x: number; y: number; w: number; h: number }> = await page.evaluate(() => {
      const all = [...document.querySelectorAll<HTMLElement>("[data-klein]")];
      const o = all[0]?.getBoundingClientRect() ?? new DOMRect();
      return Object.fromEntries(
        all.map((el) => {
          const r = el.getBoundingClientRect();
          return [el.dataset.klein, { x: r.x - o.x, y: r.y - o.y, w: r.width, h: r.height }];
        }),
      );
    });
    // a layer missing from the page counts as off
    const delta = (l: (typeof layers)[number]) => {
      const bb = boxes[l.addr];
      return bb
        ? Math.max(
            Math.abs(bb.x - l.rect.x),
            Math.abs(bb.y - l.rect.y),
            Math.abs(bb.w - l.rect.w),
            Math.abs(bb.h - l.rect.h),
          )
        : Number.POSITIVE_INFINITY;
    };
    const off = layers
      .filter((l) => delta(l) > 1)
      .map((l) => ({ addr: l.addr, klein: l.rect, chrome: boxes[l.addr] ?? null }));
    return { layers: layers.length, within_1px: layers.length - off.length, off };
  } finally {
    await b.close();
    await app.close();
  }
}
