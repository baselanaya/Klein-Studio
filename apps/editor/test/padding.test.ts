import { expect, test } from "vitest";
import { axisOf, withAxis } from "../src/padding.ts";

test("an axis has one value while its two sides agree, and none when they differ", () => {
  expect(axisOf([4, 8, 4, 8], "x")).toBe(8);
  expect(axisOf([4, 8, 4, 8], "y")).toBe(4);
  expect(axisOf([4, 8, 4, 12], "x")).toBeNull();
  expect(axisOf([0, 0, 0, 0], "y")).toBe(0);
  expect(axisOf([], "x")).toBeNull(); // nothing to show is not zero
});

test("setting an axis writes both of its sides and leaves the other axis alone", () => {
  expect(withAxis([1, 2, 3, 4], "y", 9)).toEqual([9, 2, 9, 4]);
  expect(withAxis([1, 2, 3, 4], "x", 0)).toEqual([1, 0, 3, 0]);
});
