import { describe, expect, test } from "vitest";
import { evaluateExpr } from "../src/expr.ts";

describe("what a person may type in a number field", () => {
  test.each([
    ["200", 100, 200],
    [" 12.5 ", 0, 12.5],
    ["-8", 0, -8],
    ["120+8", 0, 128],
    ["120 - 8 * 2", 0, 104],
    ["(120-8)*2", 0, 224],
    ["100/3", 0, 33.33],
    ["50%", 300, 150],
    ["2x", 30, 60],
    ["1,5", 0, 1.5], // a decimal comma
    ["+10", 5, 10],
    ["--4", 0, 4],
  ])("%s with %d there gives %d", (text, current, want) => {
    expect(evaluateExpr(text, current)).toBe(want);
  });
  test.each(["", "abc", "1+", "(1", "1/0", "2**3", "alert(1)", "1e999", "1 2", "x", "%", "9".repeat(400)])(
    "%s is not a number: null",
    (text) => {
      expect(evaluateExpr(text, 10)).toBeNull();
    },
  );
});
