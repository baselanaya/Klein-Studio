// M13: blend modes, masks, italic, joins and fill rules in code.
import type { Id } from "@klein/core";
import { docOf, fakeEnv } from "../../core/test/env.ts";
import { generate, generateHtml, moved } from "../src/index.ts";
import { byPath, compile, render } from "./helpers.ts";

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

describe("the hard test's ring: a path's gradient fill is an SVG gradient in the path's box, as Klein draws it", () => {
  const ring = {
    w: 120,
    h: 80,
    d: "M0 0 L120 0 L120 80 Z",
    fills: [
      {
        kind: "linear",
        from: [-0.222, 0],
        to: [-0.222, 1],
        stops: [
          { at: 0, color: "#8E9B95" },
          { at: 0.333, color: "#2B363280" },
        ],
      },
    ],
  };
  const dot = {
    w: 40,
    h: 20,
    d: "M0 0 L40 0 L40 20 Z",
    fills: [
      {
        kind: "radial",
        center: [0.5, 0.25],
        radius: 0.5,
        stops: [
          { at: 0, color: "#FFFFFF" },
          { at: 1, color: "#000000" },
        ],
      },
    ],
  };
  // the component as drawn, two instances of it, and a path of the page's own
  const doc = docOf([
    "frame",
    "f",
    { w: 400, h: 100, layout: "row" },
    [
      ["frame", "art", { component: true, layout: "row" }, [["path", "ring", ring]]],
      ["instance", "a", { component: "art" }],
      ["instance", "b", { component: "art" }],
      ["path", "dot", dot],
    ],
  ]);
  const attrsOf = (s: string) =>
    Object.fromEntries([...s.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, k, v]) => [k as string, v as string]));
  /** Each svg's fill in page order, and each gradient by id with its stops. */
  const read = (html: string) => {
    const gradients = new Map(
      [...html.matchAll(/<(linearGradient|radialGradient)\b([^>]*)>(.*?)<\/\1>/gs)].map(
        ([, tag, attrs, inner]) => {
          const a = attrsOf(attrs as string);
          const stops = [...(inner as string).matchAll(/<stop\b([^>]*?)\/?>/g)].map(([, s]) =>
            attrsOf(s as string),
          );
          return [a.id, { tag, ...a, stops }] as const;
        },
      ),
    );
    const ids = [...html.matchAll(/<svg\b([^>]*)>/g)].map(
      ([, a]) => /^url\(#(.+)\)$/.exec(attrsOf(a as string).fill ?? "")?.[1],
    );
    // a path inherits its svg's fill, so a solid fill class on the svg (an override's, a state's) wins over it
    expect([...html.matchAll(/<path\b([^>]*)>/g)].filter(([, a]) => "fill" in attrsOf(a as string))).toEqual(
      [],
    );
    return { gradients, ids };
  };
  const expectDrawn = (html: string) => {
    const { gradients, ids } = read(html);
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4); // one gradient each: two copies of one id would draw from the first
    for (const id of ids) expect(gradients.has(id)).toBe(true);
    const [art, a, b, own] = ids.map((id) => gradients.get(id));
    for (const g of [art, a, b])
      expect(g).toMatchObject({
        tag: "linearGradient",
        gradientUnits: "userSpaceOnUse",
        gradientTransform: "scale(120 80)",
        x1: "-0.222",
        y1: "0",
        x2: "-0.222",
        y2: "1",
        stops: [
          { offset: "0", "stop-color": "#8E9B95" },
          { offset: "0.333", "stop-color": "#2B3632", "stop-opacity": "0.502" },
        ],
      });
    expect(own).toMatchObject({
      tag: "radialGradient",
      gradientUnits: "userSpaceOnUse",
      gradientTransform: "scale(40 20)",
      cx: "0.5",
      cy: "0.25",
      r: "0.5",
    });
  };

  test("in React, each path draws from a gradient of its own", async () => {
    const files = generate(doc, "f" as Id, fakeEnv);
    expect(compile(files)).toBe("");
    expectDrawn(await render(files, "F"));
  }, 60_000);

  test("in HTML, the same", () => {
    expectDrawn(byPath(generateHtml(doc, "f" as Id, fakeEnv))["index.html"] as string);
  });

  test("in a prototype page, a frame that is a screen and inside another screen has its own ids in each", () => {
    const linked = docOf([
      "frame",
      "a",
      { w: 300, h: 200, layout: "column" },
      [
        ["rect", "go", { w: 50, h: 20, link: { to: "inner", transition: "dissolve" } }],
        ["frame", "inner", { w: 200, h: 100, layout: "row" }, [["path", "ring", ring]]],
      ],
    ]);
    const html = byPath(generateHtml(linked, "a" as Id, fakeEnv))["index.html"] as string;
    expect(html.match(/data-screen=/g)).toHaveLength(2);
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2); // the copy in a hidden screen draws nothing
  });
});

test("a radial fill keeps its radius: an ellipse in the box, as Klein draws it (the hard test's glow)", () => {
  const glow = {
    w: 580,
    h: 290,
    fills: [
      {
        kind: "radial",
        center: [0.5, 0.4],
        radius: 0.35,
        stops: [
          { at: 0, color: "#3F8F7A66" },
          { at: 1, color: "#3F8F7A00" },
        ],
      },
    ],
  };
  const doc = docOf(["frame", "f", { w: 600, h: 400, layout: "row" }, [["ellipse", "glow", glow]]]);
  expect(gen(doc).text).toContain("bg-[radial-gradient(35%_35%_at_50%_40%,#3F8F7A66_0%,#3F8F7A00_100%)]");
  expect(byPath(generateHtml(doc, "f" as Id, fakeEnv))["styles.css"]).toContain(
    "background-image: radial-gradient(35% 35% at 50% 40%,#3F8F7A66 0%,#3F8F7A00 100%);",
  );
});

test("moving path data shifts absolute points only", () => {
  expect(moved("M1 2 L3 4 h5 V6 A1 1 0 0 1 7 8 z", 10, 20)).toBe("M11 22 L13 24 h5 V26 A1 1 0 0 1 17 28 z");
  expect(moved("M1,2C3,4,5,6,7,8", 1, 1)).toBe("M2 3 C4 5 6 7 8 9");
});

describe("document fonts", () => {
  const hash = (c: string) => c.repeat(64);
  /** A frame with a text in `family`, and the document's font nodes beside the page. */
  const withFonts = (family: string, fonts: Record<string, unknown>[]) => {
    const doc = docOf([
      "frame",
      "f",
      { w: 100, h: 40, layout: "column" },
      [["text", "t", { content: "Hi", font: family }]],
    ]);
    const nodes = new Map(doc.nodes);
    fonts.forEach((props, i) => {
      nodes.set(`font${i}` as Id, {
        id: `font${i}` as Id,
        kind: "font",
        name: "f",
        parent: doc.root,
        order: `z${i}`,
        props,
      });
    });
    return { ...doc, nodes };
  };
  const run = (doc: ReturnType<typeof withFonts>, ext = () => "woff2" as const) => {
    const warnings: string[] = [];
    const files = generate(doc, "f" as Id, fakeEnv, { warnings, fontExt: ext });
    return { files, theme: byPath(files)["theme.css"] as string, warnings };
  };

  test("a font whose licence allows it is copied beside the CSS and declared with @font-face", () => {
    const font = { family: "Brand Serif", weight: 400, italic: false, asset: hash("a"), licence: "OFL-1.1" };
    const italic = { ...font, italic: true, asset: hash("b") };
    const unused = { ...font, family: "Other", asset: hash("c") };
    const { files, theme, warnings } = run(withFonts("Brand Serif", [font, italic, unused]));
    expect(files.filter((f) => f.asset).map((f) => [f.path, f.asset])).toEqual([
      [`fonts/${hash("a")}.woff2`, hash("a")],
      [`fonts/${hash("b")}.woff2`, hash("b")],
    ]);
    expect(theme).toContain(`src: url("./fonts/${hash("a")}.woff2") format("woff2");`);
    expect(theme).toContain("font-style: italic;");
    expect(theme).toContain('--font-brand-serif: "Brand Serif", sans-serif;');
    expect(theme.indexOf("@font-face")).toBeGreaterThan(theme.indexOf('@import "tailwindcss";'));
    expect(theme).not.toContain("Other");
    expect(warnings).toEqual([]);
    compile(files.filter((f) => !f.asset));
  });

  test("a font whose licence does not allow it, or whose file is missing, is only named, with a warning", () => {
    for (const licence of ["unknown", "OFL-1.1 (restricted embedding)", "Proprietary"]) {
      const font = { family: "Brand Serif", asset: hash("a"), licence };
      const { files, theme, warnings } = run(withFonts("Brand Serif", [font]));
      expect(files.some((f) => f.asset)).toBe(false);
      expect(theme).not.toContain("@font-face");
      expect(theme).toContain('"Brand Serif"');
      expect(warnings).toEqual([expect.stringContaining("does not allow copying")]);
    }
    const free = { family: "Brand Serif", asset: hash("a"), licence: "OFL-1.1" };
    const { files, warnings } = run(withFonts("Brand Serif", [free]), () => undefined as never);
    expect(files.some((f) => f.asset)).toBe(false);
    expect(warnings).toEqual([expect.stringContaining("not beside the document")]);
  });
});
