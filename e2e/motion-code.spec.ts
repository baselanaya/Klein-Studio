// v1-product §13.3: a scene's motion exported as code plays as Klein plays it. Each fixture, for each target, is
// paused and seeked to 30 times; every animated element's box is within 1 px and its opacity within 0.01 of
// Klein's evaluate at the same time (its colour too, within 3 of 255).
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { generate, generateHtml } from "@klein/codegen";
import { type Doc, evaluate, type Id } from "@klein/core";
import { stillEnv } from "@klein/host";
import { expect, type Page, test } from "@playwright/test";
import { MOTION_FIXTURES } from "../packages/codegen/test/motion-fixtures.ts";
import { serveApp } from "./codegen-app.ts";

const S1 = "s1" as Id;
const SAMPLES = 30;
type Seen = Record<string, { x: number; y: number; w: number; h: number; opacity: number; color: string }>;

/** Seeks with `seek(t)` in the page, then reads every traced element against the scene's own box. */
async function sample(page: Page, doc: Doc, seek: (t: number) => Promise<void>) {
  const env = await stillEnv(resolve("fixtures"));
  const seconds = (doc.nodes.get(S1)?.props.duration as number) ?? 2;
  const worst = { box: 0, opacity: 0, color: 0, at: "" };
  for (let i = 0; i < SAMPLES; i++) {
    const t = (i * seconds) / (SAMPLES - 1);
    await seek(t);
    const seen: Seen = await page.evaluate((root) => {
      const origin =
        document.querySelector(`[data-klein="${root}"]`)?.getBoundingClientRect() ?? new DOMRect();
      return Object.fromEntries(
        [...document.querySelectorAll<HTMLElement>("[data-klein]")]
          .filter((el) => el.dataset.klein !== root)
          .map((el) => {
            const r = el.getBoundingClientRect();
            const s = getComputedStyle(el);
            return [
              el.dataset.klein,
              {
                x: r.x - origin.x,
                y: r.y - origin.y,
                w: r.width,
                h: r.height,
                opacity: +s.opacity,
                color: s.backgroundColor,
              },
            ];
          }),
      );
    }, S1);
    const layers = evaluate(doc, S1, t, env).layers.filter((l) => l.addr !== S1);
    expect(Object.keys(seen).sort()).toEqual(layers.map((l) => l.addr).sort());
    for (const l of layers) {
      const b = seen[l.addr] as Seen[string];
      const box = Math.max(...(["x", "y", "w", "h"] as const).map((k) => Math.abs(b[k] - l.rect[k])));
      const fill = l.style.fills[0];
      const hex = fill?.kind === "solid" ? fill.color : undefined; // #RRGGBBAA
      const want = hex ? [1, 3, 5].map((k) => Number.parseInt(hex.slice(k, k + 2), 16)) : [];
      const got = b.color.match(/[\d.]+/g)?.map(Number) ?? [];
      const color = Math.max(0, ...want.map((c, k) => Math.abs(c - (got[k] ?? -999))));
      const opacity = Math.abs(b.opacity - l.opacity);
      if (box > worst.box || opacity > worst.opacity || color > worst.color)
        worst.at = `${l.addr} at ${t.toFixed(3)} s: klein ${JSON.stringify({ ...l.rect, o: l.opacity })} page ${JSON.stringify(b)}`;
      worst.box = Math.max(worst.box, box);
      worst.opacity = Math.max(worst.opacity, opacity);
      worst.color = Math.max(worst.color, color);
    }
  }
  expect(worst.box, worst.at).toBeLessThanOrEqual(1);
  expect(worst.opacity, worst.at).toBeLessThanOrEqual(0.01);
  expect(worst.color, worst.at).toBeLessThanOrEqual(3);
  return worst;
}

/** Web Animations, as css and waapi both play: pause every one and set its time. */
const seekAnimations = (page: Page) => async (t: number) =>
  page.evaluate((ms) => {
    for (const a of document.getAnimations()) {
      a.pause();
      a.currentTime = ms;
    }
  }, t * 1000);

for (const motion of ["css", "waapi"] as const)
  for (const [name, doc] of Object.entries(MOTION_FIXTURES))
    test(`html, motion ${motion}: ${name} plays as Klein plays it`, async ({ page }) => {
      const env = await stillEnv(resolve("fixtures"));
      const dir = mkdtempSync(join(tmpdir(), "klein-motion-"));
      try {
        for (const f of generateHtml(doc, S1, env, { motion })) writeFileSync(join(dir, f.path), f.text);
        await page.goto(pathToFileURL(join(dir, "index.html")).href);
        await expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBeGreaterThan(0);
        await sample(page, doc, seekAnimations(page));
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

test("react, motion framer-motion: the five scenes play as Klein plays them, and the code type-checks", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const env = await stillEnv(resolve("fixtures"));
  for (const [name, doc] of Object.entries(MOTION_FIXTURES)) {
    const files = generate(doc, S1, env, { motion: "framer-motion" });
    const server = await serveApp(
      files,
      "<Motion onReady={(c) => { (window as any).controls = c; }}><S1 /></Motion>",
      {},
      `import { S1 } from "./src";\nimport { Motion } from "./src/Motion";`,
    );
    try {
      if (name === "move") {
        const app = server.dir;
        // the compiler options of Vite's react-ts template
        const compilerOptions = {
          target: "ES2022",
          lib: ["ES2022", "DOM", "DOM.Iterable"],
          module: "ESNext",
          moduleResolution: "bundler",
          jsx: "react-jsx",
          strict: true,
          noUnusedLocals: true,
          noUnusedParameters: true,
          skipLibCheck: true,
          noEmit: true,
        };
        writeFileSync(join(app, "tsconfig.json"), JSON.stringify({ compilerOptions, include: ["src"] }));
        execFileSync(resolve("node_modules/.bin/tsc"), ["-p", "."], { cwd: app, stdio: "inherit" });
      }
      await page.goto(server.url);
      await page.waitForFunction(() => (window as unknown as { controls?: unknown[] }).controls?.length);
      const seek = async (t: number) => {
        await page.evaluate((s) => {
          for (const c of (window as unknown as { controls: { pause(): void; time: number }[] }).controls) {
            c.pause();
            c.time = s;
          }
        }, t);
        // Framer Motion writes styles on its next frame
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      };
      await test.step(name, () => sample(page, doc, seek).then(() => undefined));
    } finally {
      await server.close();
    }
  }
});

for (const motion of ["css", "waapi"] as const)
  test(`react, motion ${motion}: move plays as Klein plays it`, async ({ page }) => {
    const env = await stillEnv(resolve("fixtures"));
    const doc = MOTION_FIXTURES.move as Doc;
    const wrap = motion === "waapi" ? ["<Motion>", "</Motion>"] : ["", ""];
    const server = await serveApp(
      generate(doc, S1, env, { motion }),
      `${wrap[0]}<S1 />${wrap[1]}`,
      {},
      `import { S1 } from "./src";${motion === "waapi" ? `\nimport { Motion } from "./src/Motion";` : ""}`,
    );
    try {
      await page.goto(server.url);
      await expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBeGreaterThan(0);
      await sample(page, doc, seekAnimations(page));
    } finally {
      await server.close();
    }
  });
