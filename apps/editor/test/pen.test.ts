import { expect, test } from "vitest";
import { type Contour, drag, fromCmds, placed, smooth, toD } from "../src/pen.ts";

// Skia's verbs, as Path.toCmds() writes them
const [M, L, Q, K, C, Z] = [0, 1, 2, 3, 4, 5];

test("lines and a close: corner anchors, written back as M, L and Z", () => {
  const c = fromCmds([M, 10, 10, L, 30, 10, L, 30, 30, Z]);
  expect(c).toEqual([
    {
      points: [
        { x: 10, y: 10 },
        { x: 30, y: 10 },
        { x: 30, y: 30 },
      ],
      closed: true,
    },
  ]);
  expect(toD(c)).toBe("M10 10L30 10L30 30Z");
});

test("a cubic gives the anchors on each side their handles; the d round-trips", () => {
  const c = fromCmds([M, 0, 0, C, 10, 0, 20, 10, 20, 20]);
  expect(c[0]?.points).toEqual([
    { x: 0, y: 0, out: { x: 10, y: 0 } },
    { x: 20, y: 20, in: { x: 20, y: 10 } },
  ]);
  expect(toD(c)).toBe("M0 0C10 0 20 10 20 20");
});

test("quads and conics (what S, T and arcs become) are raised to cubics", () => {
  const [quad] = fromCmds([M, 0, 0, Q, 30, 30, 60, 0]);
  expect(quad?.points).toEqual([
    { x: 0, y: 0, out: { x: 20, y: 20 } },
    { x: 60, y: 0, in: { x: 40, y: 20 } },
  ]);
  // a quarter circle: the cubic's handles are 0.5523 of the radius long
  const [arc] = fromCmds([M, 10, 0, K, 10, 10, 0, 10, Math.SQRT1_2]);
  expect(arc?.points[0]?.out?.y).toBeCloseTo(5.523, 2);
  expect(arc?.points[1]?.in?.x).toBeCloseTo(5.523, 2);
});

test("a contour that comes back to its start is closed on its first anchor, not on a copy of it", () => {
  const [c] = fromCmds([M, 0, 0, C, 10, 0, 10, 10, 0, 10, C, -10, 10, -10, 0, 0, 0, Z]);
  expect(c?.points).toHaveLength(2);
  expect(c?.points[0]).toEqual({ x: 0, y: 0, in: { x: -10, y: 0 }, out: { x: 10, y: 0 } });
  expect(toD(c ? [c] : [])).toBe("M0 0C10 0 10 10 0 10C-10 10 -10 0 0 0Z");
});

test("placed: the d starts at the box's corner, and the box is the curve's, not its handles'", () => {
  const c: Contour[] = [
    {
      points: [
        { x: 100, y: 100, out: { x: 100, y: 60 } },
        { x: 140, y: 100, in: { x: 140, y: 60 } },
      ],
      closed: false,
    },
  ];
  const p = placed(c);
  // the curve bulges up 30 (3/4 of the handles' 40), not 40
  expect(p).toEqual({ x: 100, y: 70, w: 40, h: 30, d: "M0 30C0 -10 40 -10 40 30" });
});

test("dragging an anchor carries its handles; a handle mirrors the other unless broken", () => {
  const c: Contour[] = [
    { points: [smooth({ x: 0, y: 0 }, { x: 10, y: 0 }), { x: 50, y: 0 }], closed: false },
  ];
  expect(c[0]?.points[0]).toEqual({ x: 0, y: 0, in: { x: -10, y: 0 }, out: { x: 10, y: 0 } });
  const moved = drag(c, { c: 0, i: 0, part: "anchor" }, { x: 5, y: 5 }, false);
  expect(moved[0]?.points[0]).toEqual({ x: 5, y: 5, in: { x: -5, y: 5 }, out: { x: 15, y: 5 } });
  const bent = drag(c, { c: 0, i: 0, part: "out" }, { x: 0, y: 20 }, false);
  expect(bent[0]?.points[0]).toEqual({ x: 0, y: 0, in: { x: 0, y: -20 }, out: { x: 0, y: 20 } });
  const broken = drag(c, { c: 0, i: 0, part: "out" }, { x: 0, y: 20 }, true);
  expect(broken[0]?.points[0]).toEqual({ x: 0, y: 0, in: { x: -10, y: 0 }, out: { x: 0, y: 20 } });
  expect(c[0]?.points[0]?.out).toEqual({ x: 10, y: 0 }); // the input is not changed
});

test("a corner anchor's lone handle moves alone", () => {
  const c: Contour[] = [
    {
      points: [
        { x: 0, y: 0, out: { x: 10, y: 0 } },
        { x: 50, y: 0 },
      ],
      closed: false,
    },
  ];
  expect(drag(c, { c: 0, i: 0, part: "out" }, { x: 5, y: 5 }, false)[0]?.points[0]).toEqual({
    x: 0,
    y: 0,
    out: { x: 5, y: 5 },
  });
});
