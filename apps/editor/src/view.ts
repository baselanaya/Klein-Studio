/** Where the canvas is looking. Pure maths: screen pixels are CSS pixels from the canvas's top left. */
import type { Id, Mat2D, Rect, ResolvedLayer } from "@klein/core";

/** The page point at the canvas's top left, and how many screen pixels one page unit takes. */
export type View = { x: number; y: number; zoom: number };

export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 64;

export const toPage = (view: View, sx: number, sy: number) => ({
  x: view.x + sx / view.zoom,
  y: view.y + sy / view.zoom,
});
/** Moves the page with the pointer by a distance on screen. */
export const pan = (view: View, dx: number, dy: number): View => ({
  ...view,
  x: view.x - dx / view.zoom,
  y: view.y - dy / view.zoom,
});
/** Zooms by a factor about a point on screen, so what is under the pointer stays under it. */
export function zoomAt(view: View, factor: number, sx: number, sy: number): View {
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.zoom * factor));
  const p = toPage(view, sx, sy);
  return { x: p.x - sx / zoom, y: p.y - sy / zoom, zoom };
}
/**
 * The view that shows all of `bounds` centred in a w × h canvas, never enlarged past 100%. `top`: a band at the top
 * that something floats over (the toolbar), left out of the space the bounds are centred in. `most`: the zoom
 * it may go up to, where closing in on something small is what was asked for.
 */
export function fit(bounds: Rect, w: number, h: number, pad = 48, top = 0, most = 1): View {
  const zoom =
    bounds.w > 0 && bounds.h > 0
      ? Math.max(MIN_ZOOM, Math.min(most, (w - 2 * pad) / bounds.w, (h - top - 2 * pad) / bounds.h))
      : 1;
  return {
    x: bounds.x - (w / zoom - bounds.w) / 2,
    y: bounds.y - (h / zoom - bounds.h) / 2 - top / zoom / 2,
    zoom,
  };
}
/** The part of the page a w × h canvas shows. */
export const visible = (view: View, w: number, h: number): Rect => ({
  x: view.x,
  y: view.y,
  w: w / view.zoom,
  h: h / view.zoom,
});
export const intersects = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const union = (rects: readonly Rect[]): Rect => {
  if (!rects.length) return { x: 0, y: 0, w: 0, h: 0 };
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return {
    x,
    y,
    w: Math.max(...rects.map((r) => r.x + r.w)) - x,
    h: Math.max(...rects.map((r) => r.y + r.h)) - y,
  };
};

/** x' = a·x + c·y + e, y' = b·x + d·y + f. */
export const apply = (m: Mat2D, p: { x: number; y: number }) => ({
  x: m[0] * p.x + m[2] * p.y + m[4],
  y: m[1] * p.x + m[3] * p.y + m[5],
});
export const invert = (m: Mat2D): Mat2D => {
  const det = m[0] * m[3] - m[1] * m[2] || 1e-12;
  const [a, b, c, d] = [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det];
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
};

/**
 * The topmost selectable node under a page point: inside the layer's own box, turned as it is, and inside every frame
 * that clips it. A thin layer (a line) is given `slack` page units either side so it can be picked at all.
 * shortcut: tests boxes, so the empty corners of an ellipse or a rounded card still pick it; test the shape
 * when that is in the way.
 */
export function hit(
  layers: readonly ResolvedLayer[],
  x: number,
  y: number,
  slack = 3,
  /** The layer itself, inside an instance too (a NodeAddr), not the instance that holds it. */
  deep = false,
): Id | undefined {
  const within = (m: Mat2D, w: number, h: number, pad: number) => {
    const p = apply(invert(m), { x, y });
    return p.x >= -pad && p.x < w + pad && p.y >= -pad && p.y < h + pad;
  };
  const addr = layers.findLast(
    (l) =>
      within(l.transform, l.size.w, l.size.h, l.size.w < 2 * slack || l.size.h < 2 * slack ? slack : 0) &&
      l.clips.every((c) => within(c.transform, c.w, c.h, 0)),
  )?.addr;
  return (deep ? addr : addr?.split("/")[0]) as Id | undefined; // inside an instance, the instance is picked
}
