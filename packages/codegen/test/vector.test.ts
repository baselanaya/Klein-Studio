// M13: blend modes, masks, italic, joins and fill rules in code.
import type { Id } from "@klein/core";
import { docOf, fakeEnv } from "../../core/test/env.ts";
import { generate, moved } from "../src/index.ts";
import { byPath, compile } from "./helpers.ts";

const gen = (doc: ReturnType<typeof docOf>) => {
  const warnings: string[] = [];
  const files = generate(doc, "f" as Id, fakeEnv, { warnings });
  return { files, text: Object.values(byPath(files)).join("\n"), warnings };
};

test("blend modes, italic, joins and fill rules become classes and attributes", () => {
  const { text, files } = gen(
    docOf([
      "frame",
      "f",
      { w: 100, h: 100, layout: "column" },
      [
        ["rect", "r", { w: 10, h: 10, blend: "color-dodge", fills: [{ kind: "solid", color: "#FF0000" }] }],
        ["text", "t", { content: "Hi there", italic: true, runs: [{ start: 3, end: 8, italic: false }] }],
        ["path", "p", { w: 10, h: 10, d: "M0 0 L9 9", strokeJoin: "round", fillRule: "evenodd" }],
      ],
    ]),
  );
  expect(text).toContain("mix-blend-color-dodge");
  expect(text).toMatch(/className="[^"]*\bitalic\b/);
  expect(text).toContain('<span className="not-italic">there</span>');
  expect(text).toContain('strokeLinejoin="round" fillRule="evenodd"');
  compile(files);
});

test("a mask is not drawn; the siblings after it carry its outline as a clip-path in their own box", () => {
  const { text, warnings } = gen(
    docOf([
      "frame",
      "f",
      { w: 100, h: 100 },
      [
        ["rect", "before", { x: 0, y: 0, w: 100, h: 100 }],
        ["ellipse", "m", { x: 10, y: 20, w: 40, h: 30, mask: true }],
        ["rect", "a", { x: 5, y: 5, w: 90, h: 90 }],
        ["rect", "m2", { x: 0, y: 0, w: 50, h: 50, radius: 4, mask: true }],
        ["rect", "b", { x: 10, y: 10, w: 20, h: 20 }],
        ["path", "m3", { x: 0, y: 0, w: 10, h: 10, d: "M0 0 L10 0 L0 10 Z", mask: true }],
        ["rect", "c", { x: 2, y: 3, w: 8, h: 8 }],
      ],
    ]),
  );
  expect(text.match(/clip-path/g)).toHaveLength(3);
  expect(text).toContain("[clip-path:ellipse(20px_15px_at_25px_30px)]");
  expect(text).toContain("[clip-path:xywh(-10px_-10px_50px_50px_round_4px)]");
  expect(text).toContain("[clip-path:path('M-2_-3_L8_-3_L-2_7_Z')]");
  expect(warnings.some((w) => w.includes("masks"))).toBe(true);
});

test("moving path data shifts absolute points only", () => {
  expect(moved("M1 2 L3 4 h5 V6 A1 1 0 0 1 7 8 z", 10, 20)).toBe("M11 22 L13 24 h5 V26 A1 1 0 0 1 17 28 z");
  expect(moved("M1,2C3,4,5,6,7,8", 1, 1)).toBe("M2 3 C4 5 6 7 8 9");
});
