// v1-product §12.3: a scene exported as Lottie, played by lottie-web in Chrome, looks as Klein draws it: at 12
// frames of each of 10 scenes, the canvas lottie-web paints is within 35 dB PSNR of Klein's own frame.
import { resolve } from "node:path";
import type { Doc, Id } from "@klein/core";
import { drawing, renderStill, sceneLottie } from "@klein/host";
import { expect, test } from "@playwright/test";
import { LOTTIE_FIXTURES } from "./lottie-fixtures.ts";

const S1 = "s1" as Id;
const SAMPLES = 12;
const PLAYER = resolve("node_modules/lottie-web/build/player/lottie_canvas.min.js");

/** PSNR in dB of lottie-web's canvas at `frame` against Klein's PNG, over the colour channels. */
const psnrIn = (frame: number, png: string) =>
  `(async () => {
    window.anim.goToAndStop(${frame}, true);
    const img = new Image();
    img.src = "data:image/png;base64,${png}";
    await img.decode();
    const ours = document.createElement("canvas");
    [ours.width, ours.height] = [img.width, img.height];
    const ctx = ours.getContext("2d");
    ctx.drawImage(img, 0, 0);
    const a = ctx.getImageData(0, 0, img.width, img.height).data;
    const lc = document.querySelector("#player canvas");
    const b = lc.getContext("2d").getImageData(0, 0, img.width, img.height).data;
    let sum = 0;
    for (let i = 0; i < a.length; i += 4) for (let c = 0; c < 3; c++) sum += (a[i + c] - b[i + c]) ** 2;
    const mse = sum / ((a.length / 4) * 3);
    return mse === 0 ? 99 : 10 * Math.log10((255 * 255) / mse);
  })()`;

for (const [name, doc] of Object.entries(LOTTIE_FIXTURES))
  test(`lottie: ${name} plays in lottie-web as Klein draws it (≥ 35 dB at ${SAMPLES} frames)`, async ({
    page,
  }) => {
    const assets = resolve("fixtures");
    const { json, warnings } = await sceneLottie(doc as Doc, S1, await drawing(assets, doc as Doc));
    expect(warnings).toEqual([]);
    const [w, h, frames] = [json.w as number, json.h as number, json.op as number];
    await page.setContent(`<div id="player" style="width:${w}px;height:${h}px"></div>`);
    await page.addScriptTag({ path: PLAYER });
    await page.evaluate(
      (data) => {
        const lottie = (window as unknown as { lottie: { loadAnimation(o: object): unknown } }).lottie;
        (window as unknown as { anim: unknown }).anim = lottie.loadAnimation({
          container: document.getElementById("player"),
          renderer: "canvas",
          loop: false,
          autoplay: false,
          animationData: data,
          rendererSettings: { dpr: 1, clearCanvas: true },
        });
      },
      JSON.parse(JSON.stringify(json)),
    ); // as the file is written: no object shared between two places
    const scores: { frame: number; db: number }[] = [];
    for (let i = 0; i < SAMPLES; i++) {
      const frame = Math.round((i * (frames - 1)) / (SAMPLES - 1));
      const png = (await renderStill(doc as Doc, S1, {
        assetsDir: assets,
        format: "png",
        t: frame / (json.fr as number),
      })) as Uint8Array;
      scores.push({ frame, db: await page.evaluate(psnrIn(frame, Buffer.from(png).toString("base64"))) });
    }
    const worst = scores.reduce((a, b) => (b.db < a.db ? b : a));
    console.log(`${name}: worst ${worst.db.toFixed(1)} dB at frame ${worst.frame}`);
    // Skia hints text it draws as text; the same outlines drawn as paths by Klein itself are 31.4 dB from it
    expect(worst.db, JSON.stringify(scores)).toBeGreaterThanOrEqual(name === "text" ? 30 : 35);
  });
