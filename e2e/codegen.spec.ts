// The exported code, built by Vite with Tailwind like an app would build it, in Chrome: every element's box is
// where Klein puts its layer, within a pixel (milestone 9). Boxes, not pixels: the browser draws text its own way.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { generate } from "@klein/codegen";
import { evaluate, type Id, parse } from "@klein/core";
import { stillEnv } from "@klein/host";
import { expect, test } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { build, type PreviewServer, preview } from "vite";

// under node_modules, so react resolves from it and no source scanner picks it up
const app = resolve("node_modules/.cache/klein-codegen-e2e");
const SCREEN = "n_6lxnp4" as Id;
let server: PreviewServer;

const load = (file: string) => {
  const parsed = parse(JSON.parse(readFileSync(file, "utf8")));
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems));
  return parsed.doc;
};

async function serve(file: string) {
  const doc = load(file);
  const env = await stillEnv(resolve("fixtures"));
  rmSync(app, { recursive: true, force: true });
  for (const f of generate(doc, SCREEN, env, { trace: true })) {
    mkdirSync(join(app, "src", f.path, ".."), { recursive: true });
    writeFileSync(join(app, "src", f.path), f.text);
  }
  mkdirSync(join(app, "public"), { recursive: true });
  cpSync("packages/render/fonts", join(app, "public/fonts"), { recursive: true });
  writeFileSync(
    join(app, "app.css"),
    `@import "./src/theme.css";
@source "./src";
@font-face { font-family: "Hanken Grotesk"; src: url("/fonts/HankenGrotesk.ttf"); font-weight: 100 900; }
@font-face { font-family: "Commit Mono"; src: url("/fonts/CommitMono-400.otf"); font-weight: 400; }
@font-face { font-family: "Commit Mono"; src: url("/fonts/CommitMono-700.otf"); font-weight: 700; }
body { margin: 0; }
`,
  );
  writeFileSync(
    join(app, "main.tsx"),
    `import { createRoot } from "react-dom/client";
import "./app.css";
import { Settings } from "./src";
createRoot(document.getElementById("root")!).render(<Settings />);
`,
  );
  writeFileSync(
    join(app, "index.html"),
    `<!doctype html><div id="root"></div><script type="module" src="/main.tsx"></script>`,
  );
  const config = { root: app, logLevel: "silent" as const, plugins: [react(), tailwindcss()] };
  await build(config);
  server = await preview({ ...config, preview: { port: 0, host: "127.0.0.1" } });
  return { doc, env, url: server.resolvedUrls?.local[0] as string };
}

test.afterEach(async () => {
  await server?.close();
  rmSync(app, { recursive: true, force: true });
});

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
