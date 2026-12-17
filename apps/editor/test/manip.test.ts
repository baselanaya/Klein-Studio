import type { Id, Mat2D, Op } from "@klein/core";
import * as fc from "fast-check";
import {
  createOp,
  type Handle,
  handles,
  type Item,
  moveOps,
  pickHandle,
  quadOf,
  resizeOps,
  rotateOps,
  snapAngle,
} from "../src/manip.ts";
import { apply } from "../src/view.ts";

const rad = (d: number) => (d * Math.PI) / 180;
/** What evaluate does: the box at x, y turned about its centre, inside a parent transform. */
const place = (
  x: number,
  y: number,
  w: number,
  h: number,
  deg: number,
  parent: Mat2D = [1, 0, 0, 1, 0, 0],
): Mat2D => {
  const [c, s] = [Math.cos(rad(deg)), Math.sin(rad(deg))];
  const n: Mat2D = [
    c,
    s,
    -s,
    c,
    x + w / 2 - c * (w / 2) + s * (h / 2),
    y + h / 2 - s * (w / 2) - c * (h / 2),
  ];
  const m = parent;
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
};
const item = (
  id: string,
  x: number,
  y: number,
  w: number,
  h: number,
  rotation = 0,
  parent?: Mat2D,
  kind: Item["kind"] = "rect",
): Item => {
  const transform = place(x, y, w, h, rotation, parent);
  const q = [
    apply(transform, { x: 0, y: 0 }),
    apply(transform, { x: w, y: 0 }),
    apply(transform, { x: w, y: h }),
    apply(transform, { x: 0, y: h }),
  ];
  const xs = q.map((p) => p.x);
  const ys = q.map((p) => p.y);
  const rect = {
    x: Math.min(...xs),
    y: Math.min(...ys),
    w: Math.max(...xs) - Math.min(...xs),
    h: Math.max(...ys) - Math.min(...ys),
  };
  return { id: id as Id, kind, x, y, w, h, rotation, transform, rect };
};
const props = (ops: Op[], id = "a") => {
  const op = ops.find((o) => o.op === "set" && o.id === id);
  return (op && "props" in op ? op.props : {}) as Record<string, number>;
};
/** The item as the ops leave it, in the same parent. */
const after = (it: Item, ops: Op[], parent?: Mat2D): Item => {
  const p = { x: it.x, y: it.y, w: it.w, h: it.h, rotation: it.rotation, ...props(ops, it.id) };
  return item(it.id, p.x, p.y, p.w, p.h, p.rotation, parent, it.kind);
};

test("moving is the page distance, in the axes of whatever the layer is inside", () => {
  expect(moveOps([item("a", 10, 20, 50, 30)], 10, 5)).toEqual([
    { op: "set", id: "a", props: { x: 20, y: 25 } },
  ]);
  // turned itself: its x and y are still its parent's
  expect(props(moveOps([item("a", 10, 20, 50, 30, 30)], 10, 5))).toEqual({ x: 20, y: 25 });
  // inside a frame turned a quarter turn: right on the page is up in the frame
  const quarter = place(0, 0, 200, 200, 90);
  const moved = props(moveOps([item("a", 10, 20, 50, 30, 0, quarter)], 10, 5));
  expect(moved.x).toBeCloseTo(15, 6);
  expect(moved.y).toBeCloseTo(10, 6);
  expect(moveOps([item("a", 0, 0, 1, 1), item("b", 5, 5, 1, 1)], 1, 1)).toHaveLength(2);
});

test("a handle grows the side it is on and leaves the opposite one alone", () => {
  const it = item("a", 10, 20, 50, 30);
  expect(props(resizeOps([it], "se", 20, 10, false))).toEqual({ x: 10, y: 20, w: 70, h: 40 });
  expect(props(resizeOps([it], "nw", 20, 10, false))).toEqual({ x: 30, y: 30, w: 30, h: 20 });
  expect(props(resizeOps([it], "e", 20, 99, false))).toEqual({ x: 10, y: 20, w: 70 }); // an edge: one size only
  expect(props(resizeOps([it], "n", 99, -10, false))).toEqual({ x: 10, y: 10, h: 40 });
});

test("a size never goes under 1, except the height of a line", () => {
  expect(props(resizeOps([item("a", 0, 0, 50, 30)], "se", -500, -500, false))).toMatchObject({ w: 1, h: 1 });
  expect(props(resizeOps([item("a", 0, 0, 50, 0, 0, undefined, "line")], "e", 10, 0, false))).toEqual({
    x: 0,
    y: 0,
    w: 60,
  });
});

test("keeping the ratio scales both sizes by the larger pull", () => {
  expect(props(resizeOps([item("a", 0, 0, 100, 50)], "se", 100, 10, true))).toEqual({
    x: 0,
    y: 0,
    w: 200,
    h: 100,
  });
  // from an edge, the other size follows and stays centred on that edge
  expect(props(resizeOps([item("a", 0, 0, 100, 50)], "e", 100, 0, true))).toEqual({
    x: 0,
    y: -25,
    w: 200,
    h: 100,
  });
});

test("resizing a turned layer keeps the opposite corner where it is on the page", () => {
  const opposite: Record<Handle, number> = { nw: 2, n: 2, ne: 3, e: 3, se: 0, s: 0, sw: 1, w: 1 };
  fc.assert(
    fc.property(
      fc.constantFrom<Handle>("nw", "ne", "se", "sw"),
      fc.integer({ min: -179, max: 180 }),
      fc.integer({ min: -179, max: 180 }),
      fc.integer({ min: -40, max: 40 }),
      fc.integer({ min: -40, max: 40 }),
      (handle, turn, parentTurn, dx, dy) => {
        const parent = place(30, -20, 400, 300, parentTurn);
        const it = item("a", 40, 60, 120, 80, turn, parent);
        const next = after(it, resizeOps([it], handle, dx, dy, false), parent);
        const [was, is] = [quadOf(it)[opposite[handle]]!, quadOf(next)[opposite[handle]]!];
        expect(is.x).toBeCloseTo(was.x, 1); // values are rounded to hundredths in the file
        expect(is.y).toBeCloseTo(was.y, 1);
      },
    ),
  );
});

test("a turned layer's handle follows the pointer along the layer's own axes", () => {
  const it = item("a", 0, 0, 100, 50, 90); // its width now runs down the page
  expect(props(resizeOps([it], "e", 0, 20, false)).w).toBeCloseTo(120, 6);
});

test("several layers resize as one box, each keeping its place in it", () => {
  const ops = resizeOps([item("a", 0, 0, 40, 40), item("b", 60, 0, 40, 40)], "e", 100, 0, false);
  expect(props(ops, "a")).toEqual({ x: 0, y: 0, w: 80 });
  expect(props(ops, "b")).toEqual({ x: 120, y: 0, w: 80 });
});

test("one layer turns in place; several orbit the centre of the selection", () => {
  expect(rotateOps([item("a", 10, 20, 50, 30, 10)], 30)).toEqual([
    { op: "set", id: "a", props: { rotation: 40 } },
  ]);
  expect(props(rotateOps([item("a", 0, 0, 10, 10, 170)], 30)).rotation).toBe(-160);
  const ops = rotateOps([item("a", 0, 0, 20, 20), item("b", 80, 0, 20, 20)], 90);
  // centres (10, 10) and (90, 10) about (50, 10): a quarter turn clockwise puts them at (50, -30) and (50, 50)
  expect(props(ops, "a")).toEqual({ x: 40, y: -40, rotation: 90 });
  expect(props(ops, "b")).toEqual({ x: 40, y: 40, rotation: 90 });
  expect([snapAngle(52), snapAngle(-8), snapAngle(7)]).toEqual([45, -15, 0]);
});

test("a new layer is drawn between two points in either direction, in its parent's coordinates", () => {
  const frame = { id: "f" as Id, transform: place(100, 100, 300, 300, 0) };
  expect(createOp("rect", frame, { x: 180, y: 160 }, { x: 120, y: 130 }, "Rectangle")).toEqual({
    op: "create",
    ref: "$new",
    kind: "rect",
    name: "Rectangle",
    at: { parent: "f" },
    props: { x: 20, y: 30, w: 60, h: 30, fills: [{ kind: "solid", color: "#D9D9D9" }] },
  });
  // a click: a usual size at the point; on the page there is no transform
  const click = createOp("frame", { id: "p" as Id }, { x: 5, y: 6 }, { x: 5, y: 6 }, "Frame");
  expect(click).toMatchObject({
    props: { x: 5, y: 6, w: 100, h: 100, fills: [{ kind: "solid", color: "#FFFFFF" }] },
  });
  // text hugs its words unless a width is dragged out
  expect(createOp("text", { id: "p" as Id }, { x: 0, y: 0 }, { x: 0, y: 0 }, "Text")).toMatchObject({
    props: { x: 0, y: 0, content: "Text" },
  });
  expect(createOp("text", { id: "p" as Id }, { x: 0, y: 0 }, { x: 200, y: 40 }, "Text")).toMatchObject({
    props: { w: 200 },
  });
  // a line runs from the first point to the second
  const line = createOp("line", { id: "p" as Id }, { x: 0, y: 0 }, { x: 0, y: 100 }, "Line");
  expect(line).toMatchObject({ props: { x: -50, y: 50, w: 100, rotation: 90 } });
  expect(
    createOp("image", { id: "p" as Id }, { x: 0, y: 0 }, { x: 0, y: 0 }, "Photo", {
      asset: "ab",
      w: 40,
      h: 30,
    }),
  ).toMatchObject({
    kind: "image",
    props: { asset: "ab", w: 40, h: 30 },
  });
});

test("handles are found within their 24 px target at any zoom; just outside a corner turns", () => {
  const quad = quadOf(item("a", 0, 0, 200, 100));
  expect(handles(quad).map((h) => h.handle)).toEqual(["nw", "n", "ne", "e", "se", "s", "sw", "w"]);
  for (const zoom of [0.25, 1, 8]) {
    const px = 1 / zoom;
    expect(pickHandle(quad, { x: 200 + 10 * px, y: 100 + 5 * px }, zoom)).toEqual({
      handle: "se",
      rotate: false,
    });
    expect(pickHandle(quad, { x: 100, y: -11 * px }, zoom)).toEqual({ handle: "n", rotate: false });
    expect(pickHandle(quad, { x: 200 + 15 * px, y: 100 + 15 * px }, zoom)).toEqual({
      handle: "se",
      rotate: true,
    });
    expect(pickHandle(quad, { x: 200 + 30 * px, y: 100 + 30 * px }, zoom)).toBeUndefined();
    expect(pickHandle(quad, { x: 100, y: 50 }, zoom)).toBeUndefined(); // the middle is for moving
  }
  // the zone to turn is outside the box only: inside, near a corner, the pointer moves the layer
  expect(pickHandle(quad, { x: 180, y: 80 }, 1)).toBeUndefined();
});

test("a small layer keeps its corners and its middle: no handle covers it, and it can still be moved", () => {
  const small = quadOf(item("a", 0, 0, 30, 20));
  expect(handles(small, 1).map((h) => h.handle)).toEqual(["nw", "ne", "se", "sw"]);
  expect(handles(small, 1.2).map((h) => h.handle)).toEqual(["nw", "n", "ne", "se", "s", "sw"]); // 36 x 24 on screen
  expect(pickHandle(small, { x: 15, y: 10 }, 1)).toBeUndefined(); // the middle moves it
  expect(pickHandle(small, { x: 8, y: 8 }, 1)).toBeUndefined(); // inside, away from the corner itself
  expect(pickHandle(small, { x: 2, y: 2 }, 1)).toEqual({ handle: "nw", rotate: false });
  expect(pickHandle(small, { x: 36, y: 24 }, 1)).toEqual({ handle: "se", rotate: false }); // outside, the full target
});
