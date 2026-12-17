import type { Id, ResolvedLayer } from "@klein/core";
import { fit, hit, intersects, pan, toPage, visible, zoomAt } from "../src/view.ts";

const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 9);

test("zooming keeps the page point under the pointer where it is, and stays within limits", () => {
  const view = { x: 100, y: 50, zoom: 1 };
  const before = toPage(view, 300, 200);
  const zoomed = zoomAt(view, 2, 300, 200);
  expect(zoomed.zoom).toBe(2);
  const after = toPage(zoomed, 300, 200);
  close(after.x, before.x);
  close(after.y, before.y);
  expect(zoomAt(view, 1e9, 0, 0).zoom).toBe(64);
  expect(zoomAt(view, 1e-9, 0, 0).zoom).toBe(0.02);
});

test("panning moves the page by screen pixels at the current zoom", () => {
  expect(pan({ x: 0, y: 0, zoom: 2 }, 10, -20)).toEqual({ x: -5, y: 10, zoom: 2 });
});

test("fit centres the bounds with padding and never zooms past 100%", () => {
  const view = fit({ x: 100, y: 100, w: 1000, h: 500 }, 600, 600, 50);
  expect(view.zoom).toBe(0.5);
  expect(visible(view, 600, 600)).toEqual({ x: 0, y: -250, w: 1200, h: 1200 });
  const small = fit({ x: 0, y: 0, w: 10, h: 10 }, 600, 400);
  expect(small).toEqual({ x: -295, y: -195, zoom: 1 });
  expect(fit({ x: 0, y: 0, w: 0, h: 0 }, 600, 400).zoom).toBe(1); // an empty page
});

test("rectangles meet or they do not", () => {
  const a = { x: 0, y: 0, w: 10, h: 10 };
  expect(intersects(a, { x: 9, y: 9, w: 5, h: 5 })).toBe(true);
  expect(intersects(a, { x: 10, y: 0, w: 5, h: 5 })).toBe(false);
  expect(intersects(a, { x: -5, y: -5, w: 2, h: 2 })).toBe(false);
});

test("a click picks the topmost layer under it", () => {
  const layer = (id: string, x: number, y: number, w: number, h: number) =>
    ({ source: id as Id, rect: { x, y, w, h } }) as ResolvedLayer;
  const layers = [layer("frame", 0, 0, 100, 100), layer("a", 10, 10, 20, 20), layer("b", 20, 20, 20, 20)];
  expect(hit(layers, 25, 25)).toBe("b");
  expect(hit(layers, 12, 12)).toBe("a");
  expect(hit(layers, 90, 90)).toBe("frame");
  expect(hit(layers, 200, 200)).toBeUndefined();
});
