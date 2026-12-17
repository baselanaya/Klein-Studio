import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import { parseColor, toHex, toHsva } from "../src/color.ts";

describe("colours as the picker holds them", () => {
  test("hex to hue, saturation, brightness and back", () => {
    expect(toHsva("#FF0000")).toEqual({ h: 0, s: 1, v: 1, a: 1 });
    expect(toHsva("#00FF0080")).toMatchObject({ h: 120, s: 1, v: 1 });
    expect(toHsva("#00FF0080").a).toBeCloseTo(0.5, 2);
    expect(toHex({ h: 240, s: 1, v: 1, a: 1 })).toBe("#0000FF");
    expect(toHex({ h: 0, s: 0, v: 1, a: 0.5 })).toBe("#FFFFFF80");
    expect(toHex({ h: 360, s: 1, v: 1, a: 1 })).toBe("#FF0000");
  });
  test("any colour survives the round trip exactly", () => {
    const byte = fc.integer({ min: 0, max: 255 });
    fc.assert(
      fc.property(byte, byte, byte, byte, (r, g, b, a) => {
        const hex =
          `#${[r, g, b, ...(a < 255 ? [a] : [])].map((n) => n.toString(16).padStart(2, "0")).join("")}`.toUpperCase();
        expect(toHex(toHsva(hex))).toBe(hex);
      }),
      { numRuns: 200 },
    );
  });
  test("what a person may type for a colour", () => {
    expect(parseColor("fff")).toBe("#FFFFFF");
    expect(parseColor("#10362f")).toBe("#10362F");
    expect(parseColor(" 10362F80 ")).toBe("#10362F80");
    expect(parseColor("#abcd")).toBe("#AABBCCDD");
    for (const junk of ["", "#", "12", "12345", "gggggg", "#1234567", "red", "url(x)"])
      expect(parseColor(junk)).toBeNull();
  });
});
