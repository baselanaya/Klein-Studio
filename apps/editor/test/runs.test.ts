import { expect, test } from "vitest";
import { diffText, shiftRuns, toggleRun } from "../src/runs.ts";

test("bold on a range adds a run; again on the same range takes it off", () => {
  const on = toggleRun([], 10, 2, 5, "weight", 700);
  expect(on).toEqual([{ start: 2, end: 5, weight: 700 }]);
  expect(toggleRun(on, 10, 2, 5, "weight", 700)).toEqual([]);
});

test("bold over part of a bold run splits it; over a gap it merges the neighbours", () => {
  const bold = [{ start: 0, end: 10, weight: 700 }];
  expect(toggleRun(bold, 10, 3, 6, "weight", 700)).toEqual([
    { start: 0, end: 3, weight: 700 },
    { start: 6, end: 10, weight: 700 },
  ]);
  const apart = [
    { start: 0, end: 3, weight: 700 },
    { start: 6, end: 10, weight: 700 },
  ];
  expect(toggleRun(apart, 10, 2, 7, "weight", 700)).toEqual([{ start: 0, end: 10, weight: 700 }]);
});

test("underline over a bold run keeps the bold where the two differ", () => {
  const bold = [{ start: 0, end: 4, weight: 700 }];
  expect(toggleRun(bold, 8, 2, 6, "underline", true)).toEqual([
    { start: 0, end: 2, weight: 700 },
    { start: 2, end: 4, weight: 700, underline: true },
    { start: 4, end: 6, underline: true },
  ]);
});

test("a collapsed range changes nothing", () => {
  expect(toggleRun([{ start: 1, end: 2, weight: 700 }], 4, 3, 3, "weight", 700)).toEqual([
    { start: 1, end: 2, weight: 700 },
  ]);
});

test("typing moves runs: after a run it extends it, before it shifts it, deleting all of it drops it", () => {
  const r = [{ start: 2, end: 5, weight: 700 }];
  expect(shiftRuns(r, 5, 0, 2)).toEqual([{ start: 2, end: 7, weight: 700 }]); // typed at its end
  expect(shiftRuns(r, 2, 0, 1)).toEqual([{ start: 3, end: 6, weight: 700 }]); // typed at its start
  expect(shiftRuns(r, 0, 1, 0)).toEqual([{ start: 1, end: 4, weight: 700 }]); // a character before it gone
  expect(shiftRuns(r, 3, 1, 0)).toEqual([{ start: 2, end: 4, weight: 700 }]); // one inside it gone
  expect(shiftRuns(r, 1, 6, 0)).toEqual([]); // all of it gone
  expect(shiftRuns(r, 2, 3, 2)).toEqual([{ start: 2, end: 4, weight: 700 }]); // replaced: the new words take it
});

test("the difference between two texts", () => {
  expect(diffText("Hello", "Hello, world")).toEqual({ at: 5, removed: 0, inserted: 7 });
  expect(diffText("Hello", "Help")).toEqual({ at: 3, removed: 2, inserted: 1 });
  expect(diffText("aaa", "aa")).toEqual({ at: 2, removed: 1, inserted: 0 });
});
