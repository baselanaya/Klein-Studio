/** RGBA rows, top first. */
export type Pixels = { w: number; h: number; data: Uint8Array };

/** A channel may differ by this much and still be the same picture. */
const TOLERANCE = 2;
/** Changes closer than about this many pixels are one box. */
const CELL = 8;

/**
 * What changed between two pictures, compared at the top-left on the larger of their sizes (outside a picture
 * counts as transparent). `boxes` are [x, y, w, h] in pixels, one per group of changes, top to bottom; `heat` is
 * `b` dimmed to grey with the changes in red, as strong as the change.
 */
export function diffPixels(
  a: Pixels,
  b: Pixels,
): { w: number; h: number; changed: number; boxes: [number, number, number, number][]; heat: Uint8Array } {
  const w = Math.max(a.w, b.w);
  const h = Math.max(a.h, b.h);
  const heat = new Uint8Array(w * h * 4);
  const cols = Math.ceil(w / CELL);
  // per cell, the extent of its changed pixels: x0, y0, x1, y1 (exclusive); x0 < 0 while unchanged
  const cells = new Int32Array(cols * Math.ceil(h / CELL) * 4).fill(-1);
  const px = (p: Pixels, x: number, y: number, c: number) =>
    x < p.w && y < p.h ? (p.data[(y * p.w + x) * 4 + c] as number) : 0;
  let changed = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let d = 0;
      for (let c = 0; c < 4; c++) d = Math.max(d, Math.abs(px(a, x, y, c) - px(b, x, y, c)));
      const o = (y * w + x) * 4;
      const grey =
        (px(b, x, y, 0) * 0.3 + px(b, x, y, 1) * 0.59 + px(b, x, y, 2) * 0.11) * (px(b, x, y, 3) / 255);
      const dim = 16 + grey * 0.2;
      heat[o + 3] = 255;
      if (d <= TOLERANCE) {
        heat.fill(dim, o, o + 3);
        continue;
      }
      changed++;
      const k = 0.5 + (0.5 * d) / 255;
      heat[o] = dim + (255 - dim) * k;
      heat[o + 1] = dim * (1 - k) + 48 * k;
      heat[o + 2] = dim * (1 - k) + 48 * k;
      const i = (Math.floor(y / CELL) * cols + Math.floor(x / CELL)) * 4;
      if ((cells[i] as number) < 0) cells.set([x, y, x + 1, y + 1], i);
      else
        cells.set(
          [
            Math.min(cells[i] as number, x),
            cells[i + 1] as number,
            Math.max(cells[i + 2] as number, x + 1),
            y + 1,
          ],
          i,
        );
    }
  // cells that touch, corners included, are one change
  const boxes: [number, number, number, number][] = [];
  const rows = cells.length / 4 / cols;
  const seen = new Uint8Array(cells.length / 4);
  for (let start = 0; start < seen.length; start++) {
    if (seen[start] || (cells[start * 4] as number) < 0) continue;
    seen[start] = 1;
    const box = [w, h, 0, 0];
    for (const stack = [start]; stack.length; ) {
      const cell = stack.pop() as number;
      const [x0, y0, x1, y1] = cells.subarray(cell * 4, cell * 4 + 4) as unknown as number[];
      box[0] = Math.min(box[0] as number, x0 as number);
      box[1] = Math.min(box[1] as number, y0 as number);
      box[2] = Math.max(box[2] as number, x1 as number);
      box[3] = Math.max(box[3] as number, y1 as number);
      const cx = cell % cols;
      const cy = (cell - cx) / cols;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const [nx, ny] = [cx + dx, cy + dy];
          const n = ny * cols + nx;
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows || seen[n] || (cells[n * 4] as number) < 0)
            continue;
          seen[n] = 1;
          stack.push(n);
        }
    }
    const [x0, y0, x1, y1] = box as [number, number, number, number];
    boxes.push([x0, y0, x1 - x0, y1 - y0]);
  }
  return { w, h, changed, boxes, heat };
}
