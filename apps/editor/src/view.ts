/** Where the canvas is looking. Pure maths: screen pixels are CSS pixels from the canvas's top left. */
import type { Id, Rect, ResolvedLayer } from "@klein/core";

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
/** The view that shows all of `bounds` centred in a w × h canvas, never enlarged past 100%. */
export function fit(bounds: Rect, w: number, h: number, pad = 48): View {
  const zoom =
    bounds.w > 0 && bounds.h > 0
      ? Math.max(MIN_ZOOM, Math.min(1, (w - 2 * pad) / bounds.w, (h - 2 * pad) / bounds.h))
      : 1;
  return { x: bounds.x - (w / zoom - bounds.w) / 2, y: bounds.y - (h / zoom - bounds.h) / 2, zoom };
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

/**
 * The topmost layer under a page point.
 * shortcut: tests the layer's bounds, so a click beside a rotated or round layer, or on a part that is clipped
 * away, still picks it; test the shape when direct manipulation needs it (M4).
 */
export function hit(layers: readonly ResolvedLayer[], x: number, y: number): Id | undefined {
  const inside = (r: Rect) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
  return layers.findLast((l) => inside(l.rect))?.source;
}
