import { expect, test } from "vitest";
import { distances, snapMove, snapPoint } from "../src/snap.ts";

const r = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });

test("a moved box within the threshold of another's edge lands on it, and the guide spans both", () => {
  const others = [r(100, 100, 50, 50)];
  // left edge at 97: 3 from the other's left edge (100)
  const s = snapMove(r(97, 200, 20, 20), others, 6);
  expect(s.dx).toBe(3);
  expect(s.dy).toBe(0);
  expect(s.guides).toEqual([{ axis: "x", at: 100, from: 100, to: 220 }]);
});

test("the nearest candidate wins, on each axis by itself", () => {
  const others = [r(100, 0, 50, 50), r(300, 104, 10, 100)];
  // right edge at 98 (2 from 100); left edge at 78; top at 100 (4 from 104)
  const s = snapMove(r(78, 100, 20, 20), others, 6);
  expect(s.dx).toBe(2);
  expect(s.dy).toBe(4);
  expect(s.guides.map((g) => [g.axis, g.at])).toEqual([
    ["x", 100],
    ["y", 104],
  ]);
});

test("centres snap to centres", () => {
  const s = snapMove(r(113, 300, 20, 20), [r(100, 100, 50, 50)], 6);
  expect(s.dx).toBe(2); // centre 123 → 125
  expect(s.guides[0]).toMatchObject({ axis: "x", at: 125 });
});

test("beyond the threshold nothing moves and nothing is drawn", () => {
  expect(snapMove(r(80, 300, 12, 20), [r(100, 100, 50, 50)], 6)).toEqual({ dx: 0, dy: 0, guides: [] });
  expect(snapMove(r(97, 200, 20, 20), [], 6)).toEqual({ dx: 0, dy: 0, guides: [] });
});

test("every line the box ends up on gets a guide, not only the one that pulled it", () => {
  // same width as the other: left on left makes right on right and centre on centre too
  const s = snapMove(r(98, 300, 50, 20), [r(100, 100, 50, 50)], 6);
  expect(s.dx).toBe(2);
  expect(s.guides.map((g) => g.at)).toEqual([100, 125, 150]);
});

test("a point snaps to edges and centres: resizing and drawing use it", () => {
  const s = snapPoint({ x: 148, y: 40 }, [r(100, 100, 50, 50)], 6);
  expect(s.x).toBe(150);
  expect(s.y).toBe(40);
  expect(s.guides).toEqual([{ axis: "x", at: 150, from: 40, to: 150 }]);
  expect(snapPoint({ x: 148, y: 40 }, [r(100, 100, 50, 50)], 6, { x: false, y: true }).x).toBe(148);
});

test("distances: the gaps from a box to its nearest neighbour on each side that it overlaps across", () => {
  const box = r(100, 100, 50, 50);
  const d = distances(box, [r(0, 110, 60, 10), r(180, 90, 20, 100), r(110, 0, 10, 80), r(500, 500, 10, 10)]);
  expect(d).toEqual([
    { axis: "x", from: 60, to: 100, at: 115, value: 40 }, // to the left neighbour, through the shared rows
    { axis: "x", from: 150, to: 180, at: 125, value: 30 },
    { axis: "y", from: 80, to: 100, at: 115, value: 20 },
  ]);
});

test("distances inside a container: to each of its sides", () => {
  const d = distances(r(20, 30, 40, 40), [], r(0, 0, 100, 200));
  expect(d.map((x) => [x.axis, x.value])).toEqual([
    ["x", 20],
    ["x", 40],
    ["y", 30],
    ["y", 130],
  ]);
});
