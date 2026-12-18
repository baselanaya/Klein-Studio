// M10 fixes 1 and 2: the filmstrip and apply's render show the 3D stage, as klein_render_image does.
import { expect, test } from "@playwright/test";
import { SHEET } from "../packages/render/src/index.ts";
import { type Klein, pixelAt, startKlein } from "./harness.ts";
import { stageScene } from "./stage-fixture.ts";

let klein: Klein;
test.beforeEach(async () => {
  klein = await startKlein("fixtures/hello.klein");
});
test.afterEach(() => klein.stop());

const doc = "hello.klein";
type Agent = Awaited<ReturnType<Klein["agent"]>>;
type Raw = {
  isError?: boolean;
  content: { type: string; text?: string; data?: string }[];
  structuredContent: Record<string, number>;
};

const imageOf = (r: Raw) => {
  if (r.isError) throw new Error(r.content[0]?.text);
  return Buffer.from(r.content.find((c) => c.type === "image")?.data ?? "", "base64");
};
/** RGBA of a w × h region of a PNG, decoded by CanvasKit through the harness. */
const region = async (png: Uint8Array, x: number, y: number, w: number, h: number) => {
  const out: number[] = [];
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) out.push(...(await pixelAt(png, x + i, y + j)).slice(0, 3));
  return out;
};
const psnr = (a: number[], b: number[]) => {
  let se = 0;
  for (let i = 0; i < a.length; i++) se += ((a[i] as number) - (b[i] as number)) ** 2;
  const mse = se / a.length;
  return mse === 0 ? Number.POSITIVE_INFINITY : 10 * Math.log10((255 * 255) / mse);
};
const BACKGROUND = [0x0e, 0x0f, 0x12];

/**
 * Each frame of the sheet against klein_render_image of the same t, on a 16 × 9 grid of samples. The cell's size
 * is worked out as renderFilmstrip does it, for a 1280 × 720 scene on a sheet of at most 1600 px.
 */
const matchesStills = async (agent: Agent, sheet: Buffer, scene: string, times: number[], cols: number) => {
  const rows = Math.ceil(times.length / cols);
  const across = (1600 - 2 * SHEET.pad - (cols - 1) * SHEET.gap) / (cols * 1280);
  const down = (1600 - 2 * SHEET.pad - (rows - 1) * SHEET.gap - rows * SHEET.label) / (rows * 720);
  const scale = Math.min(1, across, down);
  const fit = Math.min(Math.floor(1280 * scale) / 1280, Math.floor(720 * scale) / 720);
  const [w, h] = [Math.ceil(1280 * fit), Math.ceil(720 * fit)];
  for (const [i, t] of times.entries()) {
    const x = SHEET.pad + (i % cols) * (w + SHEET.gap);
    const y = SHEET.pad + Math.floor(i / cols) * (h + SHEET.label + SHEET.gap);
    const still = imageOf(await agent.raw("klein_render_image", { doc, target: scene, t, max_px: w }));
    const grid = async (png: Uint8Array, ox: number, oy: number) => {
      const out: number[] = [];
      for (let j = 0; j < 9; j++)
        for (let k = 0; k < 16; k++)
          out.push(
            ...(await region(
              png,
              ox + Math.floor(((k + 0.5) * w) / 16),
              oy + Math.floor(((j + 0.5) * h) / 9),
              1,
              1,
            )),
          );
      return out;
    };
    const cell = await grid(sheet, x, y);
    expect(psnr(cell, await grid(still, 0, 0)), `frame at ${t} s`).toBeGreaterThanOrEqual(40);
    // and it is not the bare background
    expect(cell.some((v, n) => Math.abs(v - (BACKGROUND[n % 3] as number)) > 12)).toBe(true);
  }
};

test("a filmstrip of a phone scene shows the stage in every frame, as klein_render_image does", async () => {
  test.setTimeout(120_000);
  const agent = await klein.agent("claude-code");
  const ids = await stageScene(agent);
  const times = [0, 1, 2];
  const sheet = imageOf(
    await agent.raw("klein_render_image", {
      doc,
      target: ids.$scene,
      frames: times,
      columns: 3,
      max_px: 1600,
    }),
  );
  await matchesStills(agent, sheet, ids.$scene, times, 3);
});

test("apply's render of a phone scene shows the stage, as klein_render_image does", async () => {
  test.setTimeout(120_000);
  const agent = await klein.agent("claude-code");
  const ids = await stageScene(agent);
  const applied = imageOf(
    await agent.raw("klein_apply", {
      doc,
      label: "Turn",
      ops: [{ op: "set", id: ids.$phone, props: { rotation: [0, 10, 0] } }],
      render: ids.$scene,
      max_px: 640,
    }),
  );
  const still = imageOf(
    await agent.raw("klein_render_image", { doc, target: ids.$scene, t: 0, max_px: 640 }),
  );
  const grid = async (png: Uint8Array) => {
    const out: number[] = [];
    for (let j = 0; j < 9; j++)
      for (let k = 0; k < 16; k++) out.push(...(await region(png, 20 + k * 40, 20 + j * 40, 1, 1)));
    return out;
  };
  expect(psnr(await grid(applied), await grid(still))).toBeGreaterThanOrEqual(40);
  expect((await pixelAt(applied, 320, 180)).slice(0, 3)).not.toEqual(BACKGROUND);
  // a stage node renders its scene
  const node = imageOf(await agent.raw("klein_render_image", { doc, target: ids.$stage, t: 0, max_px: 640 }));
  expect(psnr(await grid(node), await grid(still))).toBeGreaterThanOrEqual(40);
});
