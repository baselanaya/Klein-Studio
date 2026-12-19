// SVG import (M13 Task 3): each fixture in fixtures/svg/ imported as Klein layers and drawn by Klein, against
// Chrome drawing the same file at the same size. Pixels, not boxes: the import is about how it looks.
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Doc, emptyDoc, type Id, type Op, openSession } from "@klein/core";
import { FONT_FILES, fontUrl } from "@klein/render";
import { expect, test } from "@playwright/test";
import { renderStill } from "../packages/host/src/index.ts";
import { lowerFor } from "../packages/host/src/lower.ts";
import "../packages/host/src/lower-markup.ts";
import { canvasKit } from "../packages/host/src/still.ts";

const DIR = "fixtures/svg";
const assetsDir = join(mkdtempSync(join(tmpdir(), "klein-svg-e2e-")), "doc.klein.assets");

/**
 * The share of pixels that look different: both pictures over white, softened by a 3 x 3 box blur (so an edge
 * anti-aliased a little differently, or moved by under a pixel, does not count), then a pixel counts when a
 * channel differs by more than 32 of 255 (an eighth: a visible change of colour, not of rounding).
 */
function difference(a: Uint8Array, b: Uint8Array, w: number, h: number): number {
  const flat = (px: Uint8Array) => {
    const out = new Float32Array(w * h * 3);
    for (let i = 0; i < w * h; i++) {
      const al = (px[i * 4 + 3] as number) / 255;
      for (let c = 0; c < 3; c++) out[i * 3 + c] = (px[i * 4 + c] as number) * al + 255 * (1 - al);
    }
    return out;
  };
  const blur = (px: Float32Array) => {
    const out = new Float32Array(px.length);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        for (let c = 0; c < 3; c++) {
          let sum = 0;
          let n = 0;
          for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) {
              const [xx, yy] = [x + dx, y + dy];
              if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
              sum += px[(yy * w + xx) * 3 + c] as number;
              n++;
            }
          out[(y * w + x) * 3 + c] = sum / n;
        }
    return out;
  };
  const [fa, fb] = [blur(flat(a)), blur(flat(b))];
  let differ = 0;
  for (let i = 0; i < w * h; i++) {
    let d = 0;
    for (let c = 0; c < 3; c++)
      d = Math.max(d, Math.abs((fa[i * 3 + c] as number) - (fb[i * 3 + c] as number)));
    if (d > 32) differ++;
  }
  return differ / (w * h);
}

async function pixels(png: Uint8Array) {
  const ck = await canvasKit();
  const image = ck.MakeImageFromEncoded(png);
  if (!image) throw new Error("not a PNG");
  const [w, h] = [image.width(), image.height()];
  const data = image.readPixels(0, 0, {
    width: w,
    height: h,
    colorType: ck.ColorType.RGBA_8888,
    alphaType: ck.AlphaType.Unpremul,
    colorSpace: ck.ColorSpace.SRGB,
  }) as Uint8Array;
  image.delete();
  return { w, h, data };
}

async function kleinStill(svg: string) {
  const { lower, warnings } = await lowerFor(assetsDir);
  const s = openSession(emptyDoc("svg"));
  const ops = [{ op: "markup", ref: "$svg", at: { parent: "p1" }, svg }] as unknown as Op[];
  const r = s.apply({ actor: { kind: "agent", id: "e2e" }, label: "import", ops }, { lower });
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  const png = await renderStill(s.doc as Doc, r.refs.$svg as Id, { assetsDir, format: "png" });
  return { png: png as Uint8Array, warnings };
}

const fontFaces = FONT_FILES.map(
  ({ family, file }) =>
    `@font-face{font-family:"${family}";src:url(data:font/${file.endsWith(".otf") ? "otf" : "ttf"};base64,${readFileSync(fontUrl(file)).toString("base64")})}`,
).join("");

/**
 * The most a fixture may differ, by kind. Measured on the 20 fixtures (the log line per fixture): shapes, clips
 * and gradients at most 0.2 % (a <use> drawn at 0.7 scale), text at most 0.43 % (the two engines place glyphs a
 * fraction of a pixel apart). Each limit is about five times the worst seen: room for another GPU or Chrome, while a
 * wrong colour, a lost gradient or a shape a few pixels off (each over 1 % on these sizes) fails.
 */
const LIMIT = { shapes: 0.01, text: 0.02 };
const scores: string[] = [];

for (const file of readdirSync(DIR)
  .filter((f) => f.endsWith(".svg"))
  .sort())
  test(`${file}: Klein's still of the imported layers looks like Chrome's`, async ({ page }) => {
    const svg = readFileSync(join(DIR, file), "utf8");
    const klein = await kleinStill(svg);
    await page.setContent(`<style>${fontFaces} body{margin:0} svg{display:block}</style>${svg}`);
    await page.evaluate(() => document.fonts.ready);
    const chrome = await page.locator("svg").first().screenshot({ omitBackground: true });
    const [a, b] = await Promise.all([pixels(klein.png), pixels(new Uint8Array(chrome))]);
    expect([a.w, a.h]).toEqual([b.w, b.h]);
    const score = difference(a.data, b.data, a.w, a.h);
    // the measure sees the picture at all: Chrome's differs from an empty one
    expect(difference(new Uint8Array(b.data.length), b.data, b.w, b.h)).toBeGreaterThan(0.02);
    const limit = file.startsWith("text-") ? LIMIT.text : LIMIT.shapes;
    const line = `${file}: ${(score * 100).toFixed(2)} % of pixels differ (limit ${limit * 100} %)${klein.warnings.length ? `; warnings: ${klein.warnings.join("; ")}` : ""}`;
    scores.push(line);
    console.log(`svg import ${line}`);
    expect(score, line).toBeLessThanOrEqual(limit);
  });

test.afterAll(() => {
  if (scores.length) console.log(`svg import scores\n${scores.join("\n")}`);
});
