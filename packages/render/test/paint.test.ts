import { readFileSync } from "node:fs";
import type { Paint, ResolvedLayer, ResolvedScene, TextRun } from "@klein/core";
import { ck, pixel, pngSize, renderer } from "./ck.ts";

const r = renderer();
const run = (over: Partial<TextRun> = {}): TextRun => ({
  content: "Hello",
  font: "Hanken Grotesk",
  size: 16,
  weight: 400,
  align: "left",
  lineHeight: 1.3,
  ...over,
});
const red: Paint = { kind: "solid", color: "#FF0000FF" };
const layer = (
  over: Partial<Omit<ResolvedLayer, "style">> & { style?: Partial<ResolvedLayer["style"]> } = {},
): ResolvedLayer => ({
  addr: "a" as ResolvedLayer["addr"],
  source: "a" as ResolvedLayer["source"],
  kind: "rect",
  transform: [1, 0, 0, 1, 0, 0],
  size: { w: 10, h: 10 },
  rect: { x: 0, y: 0, w: 10, h: 10 },
  clips: [],
  opacity: 1,
  ...over,
  style: { fills: [red], strokes: [], strokeWidth: 1, radius: 0, shadows: [], blur: 0, ...over.style },
});
const scene = (layers: ResolvedLayer[], w = 10, h = 10): ResolvedScene => ({
  size: { w, h },
  t: 0,
  duration: 0,
  fps: 0,
  background: "#00000000",
  stage: null,
  layers,
});

test("measures with the bundled fonts: weight and family change the width", () => {
  const regular = r.text.measure(run(), null);
  expect(regular.lines).toHaveLength(1);
  expect(regular.lines[0]).toMatchObject({ text: "Hello", x: 0 });
  expect(regular.w).toBeGreaterThan(20);
  expect(regular.h).toBeCloseTo(16 * 1.3, 0);
  expect(regular.lines[0]!.baseline).toBeGreaterThan(10);
  expect(r.text.measure(run({ weight: 900 }), null).w).toBeGreaterThan(regular.w);
  expect(r.text.measure(run({ weight: 100 }), null).w).toBeLessThan(regular.w);
  const mono = r.text.measure(run({ font: "Commit Mono", content: "iiiii" }), null);
  expect(mono.w).toBeCloseTo(r.text.measure(run({ font: "Commit Mono", content: "WWWWW" }), null).w, 3);
  expect(r.text.families).toEqual(["Hanken Grotesk", "Commit Mono"]);
});

test("wraps at a width, keeps every character, and aligns", () => {
  const content = "The quick brown fox jumps over the lazy dog, héllo wörld ✓ done";
  const m = r.text.measure(run({ content }), 120);
  expect(m.lines.length).toBeGreaterThan(3);
  expect(Math.max(...m.lines.map((l) => l.w))).toBeLessThanOrEqual(120);
  expect(m.lines.map((l) => l.text).join(" ")).toBe(content);
  expect(m.h).toBe(m.lines.length * 21); // Skia gives each line a whole number of pixels: round(16 x 1.3)
  const right = r.text.measure(run({ content, align: "right" }), 120);
  expect(right.lines[0]!.x + right.lines[0]!.w).toBeCloseTo(120, 0);
  // a hug width, rounded up, lays out as the same single line
  const natural = r.text.measure(run({ content }), null);
  expect(natural.lines).toHaveLength(1);
  expect(r.text.measure(run({ content }), Math.ceil(natural.w)).lines).toHaveLength(1);
});

test("a stage's pixels go under the layers; a screen comes out as raw RGBA at the size asked", () => {
  // a 10 × 10 blue picture under a red rect that covers the left half
  const blue = new Uint8Array(10 * 10 * 4).map((_, i) => [0, 0, 255, 255][i % 4] as number);
  const png = r.toPng(scene([layer({ size: { w: 5, h: 10 }, rect: { x: 0, y: 0, w: 5, h: 10 } })]), 1, blue);
  expect(pixel(png, 2, 5)).toEqual([255, 0, 0, 255]);
  expect(pixel(png, 8, 5)).toEqual([0, 0, 255, 255]);
  const rgba = r.toRgba(scene([layer()]), 20, 20);
  expect(rgba.length).toBe(20 * 20 * 4);
  expect([...rgba.slice(0, 4)]).toEqual([255, 0, 0, 255]);
});

test("an unknown family is drawn in the default one; empty text and newlines measure", () => {
  expect(r.text.measure(run({ font: "Comic Sans" }), null)).toEqual(r.text.measure(run(), null));
  expect(r.text.measure(run({ content: "" }), null)).toMatchObject({ w: 0 });
  expect(r.text.measure(run({ content: "a\nb" }), null).lines.map((l) => l.text)).toEqual(["a", "b"]);
});

test("a rect renders to a PNG of the scene's size, times the scale, the same bytes every time", () => {
  const s = scene([layer()]);
  const png = r.toPng(s, 1);
  expect([...png.slice(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  expect(pngSize(png)).toEqual([10, 10]);
  expect(pixel(png, 5, 5)).toEqual([255, 0, 0, 255]);
  expect(pngSize(r.toPng(s, 2))).toEqual([20, 20]);
  expect(Buffer.from(r.toPng(s, 1)).equals(Buffer.from(png))).toBe(true);
  expect(() => r.toPng(scene([], 0, 0), 1)).toThrow(/nothing to draw/);
});

test("transform, clip, opacity, ellipse, stroke and gradient land where they should", () => {
  const moved = r.toPng(scene([layer({ transform: [1, 0, 0, 1, 10, 0] })], 20, 10), 1);
  expect([pixel(moved, 5, 5)[3], pixel(moved, 15, 5)[3]]).toEqual([0, 255]);
  const clipped = r.toPng(
    scene([layer({ clips: [{ transform: [1, 0, 0, 1, 0, 0], w: 5, h: 10, radius: 0 }] })]),
    1,
  );
  expect([pixel(clipped, 2, 5)[3], pixel(clipped, 8, 5)[3]]).toEqual([255, 0]);
  const faded = r.toPng(scene([layer({ opacity: 0.5 })]), 1);
  expect(pixel(faded, 5, 5)[3]).toBeGreaterThan(120);
  expect(pixel(faded, 5, 5)[3]).toBeLessThan(135);
  const ellipse = r.toPng(scene([layer({ kind: "ellipse" })]), 1);
  expect([pixel(ellipse, 0, 0)[3], pixel(ellipse, 5, 5)[3]]).toEqual([0, 255]);
  const stroked = r.toPng(
    scene([
      layer({
        style: { fills: [], strokes: [{ kind: "solid", color: "#0000FFFF" }], strokeWidth: 2 },
        transform: [1, 0, 0, 1, 2, 2],
        size: { w: 6, h: 6 },
      }),
    ]),
    1,
  );
  expect([pixel(stroked, 5, 5)[3], pixel(stroked, 2, 5)]).toEqual([0, [0, 0, 255, 255]]);
  const stops = [
    { at: 0, color: "#FF0000FF" },
    { at: 1, color: "#0000FFFF" },
  ];
  const linear = r.toPng(
    scene([layer({ style: { fills: [{ kind: "linear", from: [0, 0], to: [1, 0], stops }] } })]),
    1,
  );
  expect(pixel(linear, 0, 5)[0]).toBeGreaterThan(200);
  expect(pixel(linear, 9, 5)[2]).toBeGreaterThan(200);
  const path = r.toPng(scene([layer({ kind: "path", path: "M0 0 L10 0 L0 10 Z" })]), 1);
  expect([pixel(path, 2, 2)[3], pixel(path, 8, 8)[3]]).toEqual([255, 0]);
});

test("text and an image fill draw; a missing image draws nothing", () => {
  const text = layer({
    kind: "text",
    size: { w: 60, h: 21 },
    style: { fills: [{ kind: "solid", color: "#000000FF" }] },
    text: { ...run(), lines: [] },
  });
  const png = r.toPng(scene([text], 60, 21), 1);
  let ink = 0;
  for (let x = 0; x < 60; x++) for (let y = 0; y < 21; y++) if (pixel(png, x, y)[3]! > 128) ink++;
  expect(ink).toBeGreaterThan(40);
  const picture = r.toPng(scene([layer()]), 1); // a red 10 x 10 PNG, used as the image
  const withImage = renderer((hash) => (hash === "h" ? picture : null));
  const filled = (asset: string) =>
    withImage.toPng(
      scene(
        [layer({ size: { w: 20, h: 10 }, style: { fills: [{ kind: "image", asset, fit: "contain" }] } })],
        20,
        10,
      ),
      1,
    );
  expect([pixel(filled("h"), 10, 5), pixel(filled("h"), 2, 5)[3]]).toEqual([[255, 0, 0, 255], 0]); // contained: bars at the sides
  expect(pixel(filled("gone"), 10, 5)[3]).toBe(0);
});

test("a recorded picture and a direct draw give the same pixels as a still", () => {
  const blue: Paint = { kind: "solid", color: "#0000FFFF" };
  const layers = [
    layer({
      size: { w: 40, h: 30 },
      style: { radius: 6, shadows: [{ x: 0, y: 2, blur: 4, color: "#00000080" }] },
    }),
    layer({ kind: "ellipse", transform: [1, 0, 0, 1, 20, 10], style: { fills: [blue] }, opacity: 0.5 }),
    layer({
      kind: "text",
      transform: [1, 0, 0, 1, 2, 2],
      size: { w: 60, h: 21 },
      text: { ...run(), lines: [] },
      style: { fills: [blue] },
    }),
  ];
  const still = r.toPng(scene(layers, 64, 40), 2);
  const paint = (draw: (canvas: import("canvaskit-wasm").Canvas) => void) => {
    const surface = ck.MakeSurface(128, 80)!;
    const canvas = surface.getCanvas();
    canvas.clear(ck.TRANSPARENT);
    canvas.scale(2, 2);
    draw(canvas);
    const image = surface.makeImageSnapshot();
    const png = image.encodeToBytes()!.slice();
    image.delete();
    surface.delete();
    return png;
  };
  expect(Buffer.from(paint((canvas) => r.draw(canvas, layers))).equals(Buffer.from(still))).toBe(true);
  const picture = r.record(layers, { x: 0, y: 0, w: 64, h: 40 });
  const replayed = paint((canvas) => canvas.drawPicture(picture));
  picture.delete();
  // a replay is allowed to round differently, but not to look different
  const pixels = (png: Uint8Array) => {
    const image = ck.MakeImageFromEncoded(png)!;
    const info = { ...image.getImageInfo(), colorSpace: ck.ColorSpace.SRGB };
    const data = image.readPixels(0, 0, info) as Uint8Array;
    image.delete();
    return data;
  };
  const [a, b] = [pixels(replayed), pixels(still)];
  let worst = 0;
  let differing = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i]! - b[i]!);
    if (d) differing++;
    worst = Math.max(worst, d);
  }
  console.log(
    `picture replay against still: ${differing} of ${a.length} channel values differ, by at most ${worst}`,
  );
  // 4 of 255: a recorded picture folds a faded layer's bounded offscreen into one translucent draw
  expect(worst).toBeLessThanOrEqual(4);
});

test("a video frame is the still's pixels as RGBA, stage under, at an even size with background in the spare column", () => {
  const blue = new Uint8Array(20 * 20 * 4).map((_, i) => [0, 0, 255, 255][i % 4] as number);
  const s = {
    ...scene([layer({ size: { w: 5, h: 10 }, rect: { x: 0, y: 0, w: 5, h: 10 } })]),
    background: "#00FF00FF",
  };
  const frame = r.toFrame(s, 20, 20, blue);
  const png = r.toPng(s, 2, blue);
  expect(frame.length).toBe(20 * 20 * 4);
  for (const [x, y] of [
    [3, 3],
    [15, 15],
    [9, 0],
    [10, 19],
  ] as const)
    expect([...frame.slice((y * 20 + x) * 4, (y * 20 + x) * 4 + 4)], `${x},${y}`).toEqual(pixel(png, x, y));
  // 11 × 10 at 1 is painted at 1 on 12 × 10: the twelfth column is the background
  const odd = { ...s, size: { w: 11, h: 10 } };
  const even = r.toFrame(odd, 12, 10);
  expect([...even.slice(0, 4)]).toEqual([255, 0, 0, 255]);
  expect([...even.slice(11 * 4, 12 * 4)]).toEqual([0, 255, 0, 255]);
});

test("painting frames gives back their memory: 60 frames of 1000 × 1000 do not grow CanvasKit's heap", () => {
  const s = scene([layer()]);
  const heap = () => (ck as unknown as { HEAPU8: Uint8Array }).HEAPU8.buffer.byteLength;
  r.toFrame(s, 1000, 1000);
  r.toPng(s, 100);
  const before = heap();
  for (let i = 0; i < 20; i++) {
    r.toFrame(s, 1000, 1000);
    r.toPng(s, 100);
    r.toRgba(s, 1000, 1000);
  }
  expect(heap() - before).toBeLessThan(16 * 2 ** 20);
});

test("a faded layer costs about what an opaque one does: its offscreen layer is only as big as the layer", () => {
  const s = (opacity: number) => scene([layer({ size: { w: 40, h: 20 }, opacity })], 1920, 1080);
  const time = (opacity: number) => {
    r.toFrame(s(opacity), 1920, 1080);
    const t = performance.now();
    for (let i = 0; i < 5; i++) r.toFrame(s(opacity), 1920, 1080);
    return performance.now() - t;
  };
  // the fastest of three, so one noisy sample on a shared runner cannot decide it; a full-screen layer would
  // cost far more than 3 times
  const best = (opacity: number) => Math.min(time(opacity), time(opacity), time(opacity));
  expect(best(0.5)).toBeLessThan(3 * best(1));
});

test("a run measured again is not shaped again, and measures as it did (M10 fix 8a)", () => {
  const fresh = renderer();
  const shape = vi.spyOn(ck.ParagraphBuilder, "MakeFromFontProvider");
  try {
    const runs = [
      run(),
      run({ content: "Hello there, a longer line that wraps", align: "center" }),
      run({ weight: 700 }),
    ];
    const first = runs.flatMap((x) => [fresh.text.measure(x, null), fresh.text.measure(x, 90)]);
    const shaped = shape.mock.calls.length;
    expect(shaped).toBeGreaterThan(0);
    const again = runs.flatMap((x) => [fresh.text.measure(x, null), fresh.text.measure(x, 90)]);
    expect(shape.mock.calls.length).toBe(shaped);
    expect(again).toEqual(first);
    // another width, or anything else about the run, is another measure
    fresh.text.measure(runs[0] as TextRun, 91);
    fresh.text.measure(run({ lineHeight: 1.31 }), null);
    expect(shape.mock.calls.length).toBeGreaterThan(shaped);
  } finally {
    shape.mockRestore();
  }
});

describe("M12 paint", () => {
  test("letter spacing widens a text by the spacing after each letter", () => {
    const plain = r.text.measure(run(), null).w;
    expect(r.text.measure(run({ letterSpacing: 2 }), null).w).toBeCloseTo(plain + 5 * 2, 0);
  });
  test("a run with another weight or size changes the shape; a coloured run draws in its colour", () => {
    const plain = r.text.measure(run(), null);
    expect(r.text.measure(run({ runs: [{ start: 0, end: 5, weight: 900 }] }), null).w).toBeGreaterThan(
      plain.w,
    );
    expect(r.text.measure(run({ runs: [{ start: 0, end: 1, size: 32 }] }), null).h).toBeGreaterThan(plain.h);
    const text = {
      ...run({ content: "MM", size: 40, weight: 900, runs: [{ start: 1, end: 2, color: "#0000FFFF" }] }),
      lines: [],
    };
    const png = r.toPng(scene([layer({ kind: "text", size: { w: 90, h: 52 }, text })], 90, 52), 1);
    const half = r.text.measure(run({ content: "M", size: 40, weight: 900 }), null).w;
    const inks = (from: number, to: number) => {
      const seen = new Set<string>();
      for (let x = Math.ceil(from); x < to; x++)
        for (let y = 0; y < 52; y += 2) {
          const [rr, , b, a] = pixel(png, x, y);
          if (a === 255) seen.add(rr === 255 ? "red" : b === 255 ? "blue" : "other");
        }
      return [...seen].sort();
    };
    expect(inks(1, half - 1)).toEqual(["red"]);
    expect(inks(half + 1, 2 * half - 1)).toEqual(["blue"]);
  });
  test("per-side strokes draw inside the box, only on their sides", () => {
    const blue: Paint = { kind: "solid", color: "#0000FFFF" };
    const png = r.toPng(
      scene([layer({ style: { fills: [], strokes: [blue], strokeWidths: [0, 0, 3, 0] } })]),
      1,
    );
    expect(pixel(png, 5, 8)).toEqual([0, 0, 255, 255]);
    expect(pixel(png, 5, 1)[3]).toBe(0);
    expect(pixel(png, 0, 5)[3]).toBe(0);
  });
  test("a dashed stroke leaves gaps", () => {
    const line = layer({
      kind: "line",
      size: { w: 40, h: 0 },
      transform: [1, 0, 0, 1, 0, 5],
      style: { fills: [], strokes: [red], strokeWidth: 2, strokeDash: [4, 4] },
    });
    const png = r.toPng(scene([line], 40, 10), 1);
    const row = Array.from({ length: 16 }, (_, x) => pixel(png, x, 5)[3]);
    expect(row.filter((a) => a === 255).length).toBeGreaterThan(4);
    expect(row.filter((a) => a === 0).length).toBeGreaterThan(4);
  });
});

describe("M13 paint", () => {
  const I = [1, 0, 0, 1, 0, 0] as const;
  const clip = (shape: NonNullable<ResolvedLayer["clips"][number]["shape"]>) => [
    { transform: I, w: 10, h: 10, radius: 0, shape },
  ];
  test("a mask clip cuts to an ellipse or to path data, with its fill rule", () => {
    const oval = r.toPng(scene([layer({ clips: clip({ kind: "ellipse" }) })]), 1);
    expect([pixel(oval, 0, 0)[3], pixel(oval, 5, 5)[3]]).toEqual([0, 255]);
    const cut = r.toPng(scene([layer({ clips: clip({ kind: "path", d: "M0 0 L10 0 L0 10 Z" }) })]), 1);
    expect([pixel(cut, 2, 2)[3], pixel(cut, 8, 8)[3]]).toEqual([255, 0]);
    const ring = "M0 0 H10 V10 H0 Z M3 3 H7 V7 H3 Z";
    const holed = r.toPng(scene([layer({ clips: clip({ kind: "path", d: ring, evenOdd: true }) })]), 1);
    expect([pixel(holed, 1, 1)[3], pixel(holed, 5, 5)[3]]).toEqual([255, 0]);
    const unread = r.toPng(scene([layer({ clips: clip({ kind: "path", d: "Z9" }) })]), 1);
    expect(pixel(unread, 5, 5)[3]).toBe(0);
  });

  test("a blend mode mixes with what is under it", () => {
    const grey: Paint = { kind: "solid", color: "#808080FF" };
    const under = layer({ style: { fills: [red] } });
    const normal = r.toPng(scene([under, layer({ style: { fills: [grey] } })]), 1);
    const multiply = r.toPng(scene([under, layer({ style: { fills: [grey], blend: "multiply" } })]), 1);
    expect(pixel(normal, 5, 5)).toEqual([128, 128, 128, 255]);
    expect(pixel(multiply, 5, 5)).toEqual([128, 0, 0, 255]);
    const screen = r.toPng(scene([under, layer({ style: { fills: [grey], blend: "screen" } })]), 1);
    expect([pixel(screen, 5, 5)[0], pixel(screen, 5, 5)[1]]).toEqual([255, 128]);
  });

  test("an evenodd path has holes; a round join rounds the corner; italic measures", () => {
    const ring = "M0 0 H10 V10 H0 Z M3 3 H7 V7 H3 Z";
    const odd = r.toPng(scene([layer({ kind: "path", path: ring, style: { evenOdd: true } })]), 1);
    const nonzero = r.toPng(scene([layer({ kind: "path", path: ring })]), 1);
    expect([pixel(odd, 5, 5)[3], pixel(nonzero, 5, 5)[3]]).toEqual([0, 255]);
    const corner = (join?: "round") =>
      r.toPng(
        scene(
          [
            layer({
              kind: "path",
              path: "M2 18 L2 2 L18 2",
              style: { fills: [], strokes: [red], strokeWidth: 4, ...(join ? { strokeJoin: join } : {}) },
            }),
          ],
          20,
          20,
        ),
        1,
      );
    expect(pixel(corner(), 0, 0)[3]).toBe(255);
    expect(pixel(corner("round"), 0, 0)[3]).toBeLessThan(255);
    expect(r.text.measure(run({ italic: true }), null).h).toBe(r.text.measure(run(), null).h);
  });
});

test("a document's font, added later, measures and draws in its own shapes, by weight and slant", () => {
  const own = renderer();
  const file = (path: string) => new Uint8Array(readFileSync(path)).buffer;
  const brand = run({ font: "Noto Serif", content: "Hamburgefonstiv", size: 40 });
  const fallback = own.text.measure(brand, null).w;
  expect(own.text.measure({ ...brand, font: "Hanken Grotesk" }, null).w).toBe(fallback);
  expect(own.addFont("Noto Serif", new Uint8Array([1, 2, 3]).buffer)).toBe(false);
  expect(own.text.families).not.toContain("Noto Serif");
  expect(own.addFont("Hanken Grotesk", file("fixtures/fonts/NotoSerif-Regular.ttf"))).toBe(false);

  expect(own.addFont("Noto Serif", file("fixtures/fonts/NotoSerif-Regular.woff2"))).toBe(true);
  expect(own.text.families).toContain("Noto Serif");
  const upright = own.text.measure(brand, null).w;
  expect(upright).not.toBeCloseTo(fallback, 0); // the measure taken before was dropped
  expect(own.addFont("Noto Serif", file("fixtures/fonts/NotoSerif-Italic.ttf"))).toBe(true);
  expect(own.text.measure({ ...brand, italic: true }, null).w).not.toBeCloseTo(upright, 0);
  expect(own.text.measure(brand, null).w).toBe(upright);

  const text = (font: string) =>
    own.toPng(
      scene(
        [
          layer({
            kind: "text",
            size: { w: 400, h: 60 },
            text: { ...brand, font, lines: [] },
            style: { fills: [red] },
          }),
        ],
        400,
        60,
      ),
      1,
    );
  expect(Buffer.from(text("Noto Serif")).equals(Buffer.from(text("Hanken Grotesk")))).toBe(false);
});
