import * as fc from "fast-check";
import { type Outline, pathOps } from "../src/index.ts";
import { ck } from "./ck.ts";

const ops = pathOps(ck);
const sq = (x: number, y: number, s = 10): Outline => ({ kind: "rect", x, y, w: s, h: s });
const area = ({ d, evenOdd }: { d: string; evenOdd: boolean }) => {
  // the filled area of the path, by sampling: enough to tell the four operations apart
  const p = ck.Path.MakeFromSVGString(d)!;
  if (evenOdd) p.setFillType(ck.FillType.EvenOdd);
  let n = 0;
  for (let y = 0.5; y < 40; y++) for (let x = 0.5; x < 40; x++) if (p.contains(x, y)) n++;
  p.delete();
  return n;
};

test("union, subtract, intersect and exclude of two overlapping squares", () => {
  const [a, b] = [sq(0, 0), sq(5, 5)];
  const union = ops.boolean([a, b], "union");
  expect([union.x, union.y, union.w, union.h]).toEqual([0, 0, 15, 15]);
  expect(area(union)).toBe(175);
  const sub = ops.boolean([a, b], "subtract");
  expect([sub.x, sub.y, sub.w, sub.h, area(sub)]).toEqual([0, 0, 10, 10, 75]);
  const inter = ops.boolean([a, b], "intersect");
  expect([inter.x, inter.y, inter.w, inter.h, area(inter)]).toEqual([5, 5, 5, 5, 25]);
  expect(area(ops.boolean([a, b], "exclude"))).toBe(150);
});

test("turned shapes, ellipses and path data are placed as Klein draws them", () => {
  const turned = ops.flatten([{ kind: "rect", x: 0, y: 0, w: 20, h: 10, rotation: 90 }]);
  expect([turned.x, turned.y, turned.w, turned.h].map(Math.round)).toEqual([5, -5, 10, 20]);
  const path = ops.flatten([{ kind: "path", x: 10, y: 10, w: 10, h: 10, d: "M0 0 L10 0 L0 10 Z" }]);
  expect([path.x, path.y, path.w, path.h]).toEqual([10, 10, 10, 10]);
  expect(ops.flatten([{ kind: "ellipse", x: 0, y: 0, w: 10, h: 4 }]).h).toBeCloseTo(4);
});

test("outline: a stroke becomes the filled area it covers", () => {
  const line = ops.outline({ kind: "line", x: 0, y: 5, w: 20, h: 0 }, { width: 4, cap: "round" });
  expect([line.x, line.y, line.w, line.h]).toEqual([-2, 3, 24, 4]);
  expect(() => ops.outline(sq(0, 0), { width: 0 })).toThrow(/no stroke/);
});

test("degenerate operands: no overlap, nothing left, unreadable data are plain errors", () => {
  expect(() => ops.boolean([sq(0, 0), sq(20, 20)], "intersect")).toThrow(/nothing is left/);
  expect(() => ops.boolean([sq(0, 0), sq(0, 0)], "subtract")).toThrow(/nothing is left/);
  expect(() => ops.boolean([sq(0, 0)], "union")).toThrow(/at least two/);
  expect(() => ops.flatten([{ kind: "path", x: 0, y: 0, w: 1, h: 1, d: "Z Z 9" }])).toThrow();
});

const coord = fc.oneof(
  fc.constant(0),
  fc.constant(5),
  fc.integer({ min: -20, max: 40 }),
  fc.double({ min: -1e3, max: 1e3, noNaN: true }),
);
// degenerate on purpose: repeated points (zero length), crossing edges, shared edges
const polygon = fc
  .array(fc.tuple(coord, coord), { minLength: 1, maxLength: 8 })
  .map((pts) => `M${pts.map(([x, y]) => `${x} ${y}`).join(" L")}${pts.length > 2 ? " Z" : ""}`);
const outline: fc.Arbitrary<Outline> = fc.oneof(
  polygon.map((d) => ({ kind: "path" as const, x: 0, y: 0, w: 10, h: 10, d })),
  fc.record({
    kind: fc.constant("rect" as const),
    x: coord,
    y: coord,
    w: fc.constantFrom(0, 10),
    h: fc.constantFrom(0, 10),
    rotation: fc.constantFrom(0, 45, 90),
  }),
  fc.record({
    kind: fc.constant("line" as const),
    x: coord,
    y: coord,
    w: fc.constantFrom(0, 10),
    h: fc.constant(0),
  }),
);

test("property: any operands give a readable path or a plain error, never a crash", () => {
  fc.assert(
    fc.property(
      fc.array(outline, { minLength: 2, maxLength: 4 }),
      fc.constantFrom("union", "subtract", "intersect", "exclude"),
      (shapes, op) => {
        for (const f of [
          () => ops.boolean(shapes, op as "union"),
          () => ops.flatten(shapes),
          () => ops.outline(shapes[0] as Outline, { width: 2, join: "round" }),
        ]) {
          let r: ReturnType<typeof ops.flatten> | undefined;
          try {
            r = f();
          } catch (e) {
            expect(e).toBeInstanceOf(Error);
            continue;
          }
          expect(r.d.length).toBeGreaterThan(0);
          expect(ck.Path.MakeFromSVGString(r.d)).not.toBeNull();
          expect([r.x, r.y, r.w, r.h].every(Number.isFinite)).toBe(true);
        }
      },
    ),
    { numRuns: 400 },
  );
});
