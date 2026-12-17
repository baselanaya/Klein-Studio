import type { TextRun } from "@klein/core";
import { expect, test } from "vitest";
import { remember } from "../src/measure.ts";

test("a run is measured once per width, and a different run or width is measured again", () => {
  const calls: string[] = [];
  const text = remember(
    {
      families: ["A"],
      measure(run, maxWidth) {
        calls.push(`${run.content}@${maxWidth}`);
        return { w: run.content.length * run.size, h: run.size, lines: [] };
      },
    },
    3,
  );
  const run = (content: string, size = 10): TextRun => ({
    content,
    font: "A",
    size,
    weight: 400,
    align: "left",
    lineHeight: 1.3,
  });
  expect(text.measure(run("hi"), null)).toEqual({ w: 20, h: 10, lines: [] });
  expect(text.measure(run("hi"), null)).toEqual({ w: 20, h: 10, lines: [] });
  expect(text.measure(run("hi"), 50).w).toBe(20);
  expect(text.measure(run("hi", 12), null).w).toBe(24);
  expect(calls).toEqual(["hi@null", "hi@50", "hi@null"]);
  text.measure(run("a|b"), null); // full: it starts again
  text.measure(run("hi"), null);
  expect(calls).toHaveLength(5);
  expect(text.families).toEqual(["A"]);
});
