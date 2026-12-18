import { diffPixels, type Pixels } from "../src/diff.ts";

const image = (w: number, h: number, paint: (x: number, y: number) => number[] = () => [0, 0, 0, 255]) => {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(paint(x, y), (y * w + x) * 4);
  return { w, h, data } satisfies Pixels;
};
const inside = (x: number, y: number, [bx, by, bw, bh]: [number, number, number, number]) =>
  x >= bx && x < bx + bw && y >= by && y < by + bh;

test("the same pixels: nothing changed", () => {
  const d = diffPixels(image(20, 10), image(20, 10));
  expect(d).toMatchObject({ w: 20, h: 10, changed: 0, boxes: [] });
  expect(d.heat).toHaveLength(20 * 10 * 4);
});

test("each separate change is one box, exactly its pixels; near pixels join", () => {
  const a = image(100, 60);
  const boxes: [number, number, number, number][] = [
    [5, 5, 10, 4],
    [60, 30, 20, 20],
    [80, 52, 3, 3], // 2 px below the one above: the same change
  ];
  const b = image(100, 60, (x, y) =>
    boxes.some((r) => inside(x, y, r)) ? [255, 0, 0, 255] : [0, 0, 0, 255],
  );
  const d = diffPixels(a, b);
  expect(d.changed).toBe(10 * 4 + 20 * 20 + 9);
  expect(d.boxes).toEqual([
    [5, 5, 10, 4],
    [60, 30, 23, 25],
  ]);
  // the heat map marks what changed and dims what did not
  const at = (x: number, y: number) => [...d.heat.subarray((y * 100 + x) * 4, (y * 100 + x) * 4 + 4)];
  expect(at(6, 6)[0]).toBeGreaterThan(200);
  expect(at(50, 50)[0]).toBeLessThan(60);
});

test("a difference within the tolerance is not a change; sizes may differ", () => {
  expect(
    diffPixels(
      image(4, 4),
      image(4, 4, () => [1, 1, 1, 255]),
    ).changed,
  ).toBe(0);
  const d = diffPixels(image(4, 4), image(6, 4));
  expect(d).toMatchObject({ w: 6, h: 4, changed: 8, boxes: [[4, 0, 2, 4]] });
});
