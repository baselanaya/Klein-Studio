import { pathScale, scalePath } from "../src/path.ts";

test("scalePath scales points, H and V, and an arc's radii and end, not its rotation or flags", () => {
  expect(scalePath("M0 0 H60 V30 L10 5 Z", 2, 3)).toBe("M0 0 H120 V90 L20 15 Z");
  expect(scalePath("M0 0 A10 20 45 0 1 30 40", 2, 0.5)).toBe("M0 0 A20 10 45 0 1 60 20");
  expect(scalePath("m1 1 c1 2 3 4 5 6", 2, 2)).toBe("m2 2 c2 4 6 8 10 12");
});

test("pathScale: a resized box scales the outline, unless the outline was already drawn for that box", () => {
  const props = { w: 60, h: 30, d: "M0 0 H60 V30 Z" };
  expect(pathScale(props, { w: 60, h: 30 })).toBeUndefined();
  expect(pathScale(props, { w: 120, h: 60 })).toEqual({ sx: 2, sy: 2 });
  // an override of d per size, the workaround documents made before paths scaled: drawn as written
  expect(pathScale({ ...props, d: "M0 0 H120 V60 Z" }, { w: 120, h: 60 })).toBeUndefined();
  expect(pathScale({ d: "M0 0 H1" }, { w: 120, h: 60 })).toBeUndefined();
});
