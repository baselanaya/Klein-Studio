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
  // closing in on a selection may enlarge, up to what was allowed
  expect(fit({ x: 0, y: 0, w: 10, h: 10 }, 600, 400, 50, 0, 64).zoom).toBe(30);
  expect(fit({ x: 0, y: 0, w: 1, h: 1 }, 600, 400, 50, 0, 64).zoom).toBe(64);
});

test("fit leaves a band at the top out: the bounds are centred in what is below it", () => {
  const view = fit({ x: 0, y: 0, w: 100, h: 400 }, 600, 600, 50, 100);
  expect(view.zoom).toBe(1); // 600 - 100 - 2 * 50 = 400 tall: it fits at 100%
  expect((0 - view.y) * view.zoom).toBe(150); // its top: 100 + (500 - 400) / 2
  expect(fit({ x: 0, y: 0, w: 100, h: 800 }, 600, 600, 50, 100).zoom).toBe(0.5); // 400 of 800
});

test("rectangles meet or they do not", () => {
  const a = { x: 0, y: 0, w: 10, h: 10 };
  expect(intersects(a, { x: 9, y: 9, w: 5, h: 5 })).toBe(true);
  expect(intersects(a, { x: 10, y: 0, w: 5, h: 5 })).toBe(false);
  expect(intersects(a, { x: -5, y: -5, w: 2, h: 2 })).toBe(false);
});

const layer = (id: string, x: number, y: number, w: number, h: number, more: Partial<ResolvedLayer> = {}) =>
  ({
    addr: id,
    source: id as Id,
    rect: { x, y, w, h },
    transform: [1, 0, 0, 1, x, y],
    size: { w, h },
    clips: [],
    ...more,
  }) as ResolvedLayer;

test("a click picks the topmost layer under it", () => {
  const layers = [layer("frame", 0, 0, 100, 100), layer("a", 10, 10, 20, 20), layer("b", 20, 20, 20, 20)];
  expect(hit(layers, 25, 25)).toBe("b");
  expect(hit(layers, 12, 12)).toBe("a");
  expect(hit(layers, 90, 90)).toBe("frame");
  expect(hit(layers, 200, 200)).toBeUndefined();
});

test("a click tests the layer's own box, turned as it is, and what clips it", () => {
  // a 100 x 20 bar turned 45 degrees about (50, 10): its bounds are far bigger than the bar
  const c = Math.SQRT1_2;
  const turned = layer("bar", 0, 0, 100, 20, {
    transform: [c, c, -c, c, 50 - c * 50 + c * 10, 10 - c * 50 - c * 10],
  });
  expect(hit([turned], 50, 10)).toBe("bar"); // its centre
  expect(hit([turned], 80, 40)).toBe("bar"); // along the bar
  expect(hit([turned], 85, -15)).toBeUndefined(); // in its bounds, not on it
  const clipped = layer("photo", 0, 0, 100, 100, {
    clips: [{ transform: [1, 0, 0, 1, 0, 0], w: 50, h: 50, radius: 0 }],
  });
  expect(hit([clipped], 25, 25)).toBe("photo");
  expect(hit([clipped], 75, 75)).toBeUndefined(); // the part the frame cuts away
  const line = layer("line", 0, 50, 100, 0);
  expect(hit([line], 50, 52)).toBe("line"); // a hairline can still be picked
  expect(hit([line], 50, 60)).toBeUndefined();
});
