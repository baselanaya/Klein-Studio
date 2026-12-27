// M13: blend modes, masks, italic, joins and fill rules in code.
import { evaluate, type Id } from "@klein/core";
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

describe("every fill and every stroke is drawn, gradients included, in Klein's order", () => {
  const solid = (color: string) => ({ kind: "solid", color });
  const lin = (a: string, b: string) => ({
    kind: "linear",
    from: [0, 0],
    to: [1, 0],
    stops: [
      { at: 0, color: a },
      { at: 1, color: b },
    ],
  });
  const d = "M0 0 L40 0 L40 40 L0 40 Z";
  const doc = docOf([
    "frame",
    "f",
    { w: 600, h: 100, layout: "row" },
    [
      ["path", "two", { w: 40, h: 40, d, fills: [solid("#FF0000"), solid("#0000FF80")] }],
      [
        "path",
        "mix",
        {
          w: 40,
          h: 40,
          d,
          fills: [lin("#FF0000", "#00FF00"), solid("#0000FF")],
          strokes: [lin("#000000", "#FFFFFF")],
          strokeWidth: 2,
        },
      ],
      ["path", "edge", { w: 40, h: 40, d, strokes: [lin("#000000", "#FFFFFF")], strokeWidth: 3 }],
      [
        "path",
        "edges",
        {
          w: 40,
          h: 40,
          d,
          strokes: [solid("#FF0000"), solid("#0000FF")],
          strokeWidth: 2,
          strokeDash: [4, 2],
        },
      ],
      [
        "path",
        "layers",
        {
          w: 40,
          h: 40,
          d,
          fills: [solid("#FF0000"), solid("#0000FF")],
          strokes: [solid("#00000080")],
          strokeWidth: 2,
        },
      ],
      ["line", "ln", { w: 120, h: 0, strokes: [lin("#FF0000", "#0000FF")], strokeWidth: 3 }],
      ["image", "pic", { w: 40, h: 40, strokes: [lin("#FF0000", "#0000FF")], strokeWidth: 2 }],
      [
        "frame",
        "card",
        {
          w: 120,
          h: 80,
          radius: 12,
          layout: "row",
          fills: [solid("#111111")],
          strokes: [lin("#FF0000", "#0000FF")],
          strokeWidth: 2,
        },
        [["text", "ct", { content: "Hi" }]],
      ],
      [
        "rect",
        "duo",
        { w: 60, h: 40, strokes: [solid("#FF0000"), solid("#0000FF80")], strokeWidth: 4, strokeDash: [6, 3] },
      ],
    ],
  ]);
  const attrsOf = (s: string) =>
    Object.fromEntries([...s.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, k, v]) => [k as string, v as string]));
  const key = (p: { kind: string; color?: string; stops?: { color: string }[] }) =>
    p.kind === "solid"
      ? (p.color as string).replace(/FF$/, "")
      : `${p.kind}:${(p.stops ?? []).map((s) => s.color.replace(/FF$/, "")).join(",")}`;
  /** Klein's paints of a layer, in the order it draws them: its fills, then its strokes with their width and dashes. */
  const klein = (addr: string) => {
    const l = evaluate(doc, "f" as Id, 0, fakeEnv).layers.find((x) => x.addr === addr);
    if (!l) throw new Error(`no layer ${addr}`);
    return [
      ...l.style.fills.map((f) => `fill ${key(f as never)}`),
      ...l.style.strokes.map(
        (s) =>
          `stroke ${key(s as never)} ${l.style.strokeWidth}${l.style.strokeDash ? ` dash ${l.style.strokeDash.join(" ")}` : ""}`,
      ),
    ];
  };
  /**
   * The paints an exported svg draws, in order: each shape's fill, then its stroke, as the browser resolves them (a
   * class beats an attribute, the shape's own beat what it inherits from the svg).
   */
  const drawn = (html: string, svgAttrs: Record<string, string>, inner: string) => {
    const gradients = new Map(
      [...html.matchAll(/<(linearGradient|radialGradient)\b([^>]*)>(.*?)<\/\1>/gs)].map(
        ([, tag, a, stops]) => [
          attrsOf(a as string).id,
          `${(tag as string).replace("Gradient", "")}:${[...(stops as string).matchAll(/stop-color="([^"]+)"/g)].map((m) => m[1]).join(",")}`,
        ],
      ),
    );
    const own = (a: Record<string, string>, prop: "fill" | "stroke") => {
      const cls = (a.class ?? "").split(" ");
      const c = cls.find((x) => x.startsWith(`${prop}-[#`));
      if (c) return c.slice(prop.length + 2, -1);
      if (cls.includes(`${prop}-none`)) return "none";
      return a[prop];
    };
    const width = (a: Record<string, string>) =>
      (a.class ?? "")
        .split(" ")
        .find((x) => /^stroke-\[\d+(\.\d+)?\]$/.test(x))
        ?.slice(8, -1) ?? a["stroke-width"];
    const out: string[] = [];
    const shapes = inner.replace(/<defs>.*?<\/defs>/gs, "");
    for (const [, tag, a] of shapes.matchAll(/<(path|rect|ellipse|line)\b([^>]*?)\/?>/g)) {
      const mine = attrsOf(a as string);
      for (const prop of ["fill", "stroke"] as const) {
        if (prop === "fill" && tag === "line") continue;
        const v = own(mine, prop) ?? own(svgAttrs, prop) ?? (prop === "fill" ? "#000000" : "none");
        if (v === "none") continue;
        const g = /^url\(#(.+)\)$/.exec(v)?.[1];
        const paint = g ? gradients.get(g) : v;
        const dash = mine["stroke-dasharray"] ?? svgAttrs["stroke-dasharray"];
        out.push(
          prop === "fill"
            ? `fill ${paint}`
            : `stroke ${paint} ${width(mine) ?? width(svgAttrs)}${dash ? ` dash ${dash}` : ""}`,
        );
      }
    }
    return out;
  };
  /** Each marked element's drawing: the svg it is, or the svg it holds that draws its strokes. */
  const svgOf = (html: string, mark: string) => {
    const at = html.search(new RegExp(`<[a-z]+ [^>]*data-klein="${mark}"`));
    const m = /<svg\b([^>]*)>(.*?)<\/svg>/s.exec(html.slice(at));
    if (!m) throw new Error(`no svg for ${mark}`);
    return drawn(html, attrsOf(m[1] as string), m[2] as string);
  };

  for (const [name, run] of [
    ["React", async () => render(generate(doc, "f" as Id, fakeEnv, { trace: true }), "F")],
    [
      "HTML",
      async () => byPath(generateHtml(doc, "f" as Id, fakeEnv, { trace: true }))["index.html"] as string,
    ],
  ] as const)
    test(`in ${name}, each path and box paints what Klein paints`, async () => {
      const html = await run();
      for (const id of ["two", "mix", "edge", "edges", "layers"])
        expect(svgOf(html, id), id).toEqual(klein(id));
      // a box's gradient or several strokes are an svg in it; its fill stays its background
      for (const id of ["card", "duo", "ln"]) {
        expect(svgOf(html, id), id).toEqual(klein(id).filter((p) => p.startsWith("stroke")));
        expect(html.match(new RegExp(`<[a-z]+ [^>]*data-klein="${id}"[^>]*>`))?.[0], id).not.toContain(
          "outline-",
        );
      }
      const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
      expect(new Set(ids).size, "ids are unique").toBe(ids.length);
      for (const [, ref] of html.matchAll(/url\(#([^)]+)\)/g))
        expect(ids, "a paint names a drawn id").toContain(ref);
    });
  test("an image keeps only its first solid stroke, and says so", () => {
    const warnings: string[] = [];
    generate(doc, "f" as Id, fakeEnv, { warnings });
    expect(warnings).toContain(
      `"pic" is an image with a gradient stroke or several; code draws only its first solid stroke`,
    );
  });
  test("it compiles", () => {
    expect(compile(generate(doc, "f" as Id, fakeEnv))).toBe("");
  }, 60_000);

  /** The class list of the element marked `mark` in rendered HTML. */
  const classOf = (html: string, mark: string) =>
    new RegExp(`<[a-z]+ [^>]*class="([^"]*)"[^>]*data-klein="${mark}"`).exec(html)?.[1]?.split(" ") ?? [];
  const IMAGE = { kind: "image", asset: "ab".repeat(32), fit: "cover" };

  test("a path's image fill is left out, and the colours beside it are drawn", async () => {
    const pics = docOf([
      "frame",
      "f",
      { w: 200, h: 100, layout: "row" },
      [
        ["path", "p", { w: 40, h: 40, d, fills: [solid("#FF0000"), IMAGE] }],
        ["path", "q", { w: 40, h: 40, d, fills: [IMAGE, solid("#00FF00")] }],
      ],
    ]);
    const html = await render(generate(pics, "f" as Id, fakeEnv, { trace: true }), "F");
    expect(svgOf(html, "p")).toEqual(["fill #FF0000"]);
    expect(svgOf(html, "q")).toEqual(["fill #00FF00"]);
  });

  test("a stroke CSS cannot draw that only a variant, a state or a width gives keeps its first solid colour there, and says so", async () => {
    const looks = docOf(
      [
        "frame",
        "f",
        { w: 600, h: 200, layout: "row" },
        [
          [
            "frame",
            "btn",
            {
              component: true,
              layout: "row",
              w: 120,
              h: 40,
              strokes: [solid("#333333")],
              strokeWidth: 2,
              axes: { state: ["default", "hover"] },
              variants: { "state=hover": { strokes: [solid("#FF0000"), solid("#0000FF80")] } },
            },
            [],
          ],
          ["instance", "i1", { component: "btn" }],
        ],
      ],
      [
        "frame",
        "page",
        {
          component: true,
          w: 1200,
          h: 200,
          layout: "row",
          axes: { width: ["1200", "390"] },
          variants: { "width=390": { w: 390, "o:card:strokes": [solid("#FF0000"), solid("#0000FF80")] } },
        },
        [["frame", "card", { w: 100, h: 100, strokes: [solid("#333333")], strokeWidth: 4 }]],
      ],
    );
    const warnings: string[] = [];
    const html = await render(generate(looks, "f" as Id, fakeEnv, { trace: true, warnings }), "F");
    expect(classOf(html, "i1")).toContain("outline-[#333333]");
    expect(classOf(html, "i1").filter((c) => c.endsWith(":outline-[#FF0000]")).length).toBe(1);
    expect(classOf(html, "i1").filter((c) => c.includes("isolate"))).toEqual([]);
    const narrow: string[] = [];
    const page = await render(
      generate(looks, "page" as Id, fakeEnv, { trace: true, warnings: narrow }),
      "Page",
    );
    expect(classOf(page, "card")).toContain("max-[1200px]:outline-[#FF0000]");
    expect(classOf(page, "card").filter((c) => c.includes("isolate"))).toEqual([]);
    const said = (name: string) =>
      `"${name}" gets a gradient stroke or several in a variant, a state or at a width; code draws only its first solid stroke there`;
    expect(warnings).toContain(said("btn"));
    expect(narrow).toContain(said("card"));
  }, 60_000);

  test("a stroke drawn as SVG whose width or corner a variant, a state or an instance changes says code cannot draw it", () => {
    const sized = docOf([
      "frame",
      "f",
      { w: 600, h: 200, layout: "row" },
      [
        [
          "frame",
          "card",
          {
            component: true,
            layout: "row",
            w: 120,
            h: 60,
            radius: 8,
            strokes: [lin("#FF0000", "#0000FF")],
            strokeWidth: 2,
            axes: { size: ["s", "l"] },
            variants: { "size=l": { strokeWidth: 6 } },
          },
          [["rect", "inner", { w: 20, h: 20, strokes: [lin("#00FF00", "#000000")], strokeWidth: 1 }]],
        ],
        [
          "frame",
          "tile",
          {
            component: true,
            layout: "row",
            w: 120,
            h: 60,
            radius: 8,
            strokes: [lin("#FF0000", "#0000FF")],
            strokeWidth: 2,
            axes: { state: ["default", "hover"] },
            variants: { "state=hover": { radius: 30 } },
          },
          [],
        ],
        ["instance", "large", { component: "card", variant: { size: "l" } }],
        ["instance", "thick", { component: "card", "o:inner:strokeWidth": 5 }],
        ["instance", "t1", { component: "tile" }],
      ],
    ]);
    const warnings: string[] = [];
    generate(sized, "f" as Id, fakeEnv, { warnings });
    for (const name of ["card", "tile"])
      expect(warnings).toContain(
        `"${name}" has strokes CSS cannot draw, which a variant, a state or a width changes; code cannot draw the change`,
      );
    expect(warnings).toContain(
      `"thick" changes the strokes of "inner", which code draws as SVG; code cannot pass them into a component`,
    );
  });

  test("an instance that changes only the fill of a box with strokes drawn as SVG passes it, and says nothing", async () => {
    const tiles = docOf([
      "frame",
      "f",
      { w: 600, h: 200, layout: "row" },
      [
        [
          "frame",
          "tile",
          { component: true, layout: "row", w: 120, h: 60 },
          [
            [
              "rect",
              "edge",
              {
                w: 40,
                h: 40,
                fills: [solid("#EEEEEE")],
                strokes: [lin("#FF0000", "#0000FF")],
                strokeWidth: 2,
              },
            ],
          ],
        ],
        ["instance", "red", { component: "tile", "o:edge:fills": [solid("#FF0000")] }],
      ],
    ]);
    const warnings: string[] = [];
    const html = await render(generate(tiles, "f" as Id, fakeEnv, { trace: true, warnings }), "F");
    expect(warnings.filter((w) => w.includes('"edge"'))).toEqual([]);
    expect(classOf(html, "red/edge")).toContain("bg-[#FF0000]");
    expect(svgOf(html, "red/edge")).toEqual(["stroke linear:#FF0000,#0000FF 2"]);
  });

  test("a paint, a stroke width or a corner bound to a variable is that variable in every mode: no change is warned, and the stroke svg follows it", () => {
    const under = docOf([
      "frame",
      "f",
      { w: 400, h: 200, layout: "row", mode: "dark" },
      [
        [
          "frame",
          "chip",
          {
            component: true,
            layout: "row",
            w: 100,
            h: 50,
            axes: { size: ["a", "b"] },
            variants: { "size=b": { w: 120 } },
          },
          [
            [
              "path",
              "p",
              {
                w: 20,
                h: 20,
                d,
                fills: [lin("#FFFFFF", "#000000")],
                bind: { "fills[0].stops[0].color": "bg" },
              },
            ],
            [
              "rect",
              "r",
              {
                w: 20,
                h: 20,
                strokes: [lin("#FFFFFF", "#000000")],
                strokeWidth: 2,
                radius: 4,
                bind: { "strokes[0].stops[0].color": "bg", strokeWidth: "sw", radius: "rad" },
              },
            ],
          ],
        ],
        ["instance", "c1", { component: "chip" }],
      ],
    ]);
    const nodes = new Map(under.nodes);
    for (const [i, [kind, id, props, parent]] of (
      [
        ["collection", "theme", { modes: ["light", "dark"] }, "doc"],
        ["variable", "ink", { value: "#111111" }, "theme"],
        ["variable", "bg", { value: "#FFFFFF", values: { dark: { alias: "ink" } } }, "theme"],
        ["variable", "sw", { value: 2, values: { dark: 4 } }, "theme"],
        ["variable", "rad", { value: 4, values: { dark: 8 } }, "theme"],
      ] as const
    ).entries())
      nodes.set(id as Id, { id: id as Id, kind, name: id, parent: parent as Id, order: `b${i}`, props });
    const warnings: string[] = [];
    const files = byPath(generate({ ...under, nodes }, "f" as Id, fakeEnv, { warnings }));
    expect(warnings.filter((w) => /"(p|r)"/.test(w))).toEqual([]);
    expect(files["components/Chip.tsx"]).toContain('className="[rx:var(--rad)] [stroke-width:var(--sw)]"');
    const css = byPath(generateHtml({ ...under, nodes }, "f" as Id, fakeEnv))["styles.css"];
    expect(css).toContain("rx: var(--rad)");
    expect(css).toContain("stroke-width: var(--sw)");
  });

  test("a box with strokes drawn as SVG lets what it holds blend with what is behind it", () => {
    const blend = docOf([
      "frame",
      "f",
      { w: 200, h: 120, layout: "row", padding: [20, 20, 20, 20], fills: [solid("#FF0000")] },
      [
        [
          "frame",
          "card",
          {
            w: 80,
            h: 80,
            layout: "row",
            padding: [10, 10, 10, 10],
            strokes: [lin("#000000", "#FFFFFF")],
            strokeWidth: 2,
          },
          [["rect", "dot", { w: 40, h: 40, fills: [solid("#0000FF")], blend: "multiply" }]],
        ],
      ],
    ]);
    const html = byPath(generateHtml(blend, "f" as Id, fakeEnv, { trace: true }))["index.html"] as string;
    // a stacking context of its own would blend the dot with the card alone, where Klein blends it with the red
    expect(classOf(html, "card").filter((c) => c === "isolate" || c.includes("z-"))).toEqual([]);
  });

  test("a component whose root strokes are drawn as SVG places them from each call, whatever its own strokes are", async () => {
    const card = docOf([
      "frame",
      "f",
      { w: 400, h: 200, layout: "row", gap: 40, padding: [60, 60, 60, 60], fills: [solid("#FFFFFF")] },
      [
        [
          "frame",
          "card",
          {
            component: true,
            w: 80,
            h: 80,
            layout: "row",
            fills: [solid("#EEEEEE")],
            strokes: [lin("#FF0000", "#0000FF")],
            strokeWidth: 6,
            axes: { size: ["l", "s"] },
            variants: { "size=s": { strokes: [solid("#00AA00")] } },
          },
          [],
        ],
        ["instance", "c1", { component: "card", strokes: [solid("#00AA00")] }],
        ["instance", "c2", { component: "card", variant: { size: "s" } }],
      ],
    ]);
    const warnings: string[] = [];
    const html = await render(generate(card, "f" as Id, fakeEnv, { trace: true, warnings }), "F");
    // else the svg is placed from the page, round all of it
    for (const m of ["card", "c1", "c2"]) expect(classOf(html, m)).toContain("relative");
    expect(warnings).toEqual(
      expect.arrayContaining([
        '"c1" changes its own strokes, which code draws as SVG; code cannot pass them into a component',
        '"card" has strokes CSS cannot draw, which a variant, a state or a width changes; code cannot draw the change',
      ]),
    );
  });

  test("a path's one gradient stroke yields to a solid one that an instance or a state gives it", async () => {
    const icon = docOf([
      "frame",
      "f",
      { w: 300, h: 100, layout: "row" },
      [
        [
          "frame",
          "ic",
          {
            component: true,
            layout: "row",
            axes: { state: ["default", "hover"] },
            variants: { "state=hover": { "o:pq:strokes": [solid("#00AA00")] } },
          },
          [
            [
              "path",
              "pq",
              {
                w: 40,
                h: 40,
                d,
                fills: [solid("#EEEEEE")],
                strokes: [lin("#FF0000", "#0000FF")],
                strokeWidth: 2,
              },
            ],
          ],
        ],
        ["instance", "i1", { component: "ic" }],
        ["instance", "i2", { component: "ic", "o:pq:strokes": [solid("#FF00FF")] }],
      ],
    ]);
    const warnings: string[] = [];
    const html = await render(generate(icon, "f" as Id, fakeEnv, { trace: true, warnings }), "F");
    expect(classOf(html, "i1/pq")).toEqual(
      expect.arrayContaining(["stroke-[2]", "group-hover:stroke-[#00AA00]"]),
    );
    expect(classOf(html, "i2/pq")).toEqual(expect.arrayContaining(["stroke-[#FF00FF]", "stroke-[2]"]));
    expect(warnings).toEqual([]);
  });

  test("a solid paint that a state or an instance gives a path with a gradient is drawn, and not said to be one", async () => {
    const paths = docOf([
      "frame",
      "f",
      { w: 300, h: 100, layout: "row" },
      [
        [
          "frame",
          "gf",
          {
            component: true,
            layout: "row",
            axes: { state: ["default", "hover"] },
            variants: { "state=hover": { "o:pa:strokes": [solid("#00AA00")] } },
          },
          [
            [
              "path",
              "pa",
              {
                w: 40,
                h: 40,
                d,
                fills: [lin("#FF0000", "#0000FF")],
                strokes: [solid("#000000")],
                strokeWidth: 2,
              },
            ],
          ],
        ],
        [
          "frame",
          "gs",
          {
            component: true,
            layout: "row",
            axes: { state: ["default", "hover"] },
            variants: { "state=hover": { "o:pb:fills": [solid("#00AA00")] } },
          },
          [
            [
              "path",
              "pb",
              {
                w: 40,
                h: 40,
                d,
                fills: [solid("#EEEEEE")],
                strokes: [lin("#FF0000", "#0000FF")],
                strokeWidth: 2,
              },
            ],
          ],
        ],
        ["instance", "i1", { component: "gf", "o:pa:strokes": [solid("#FF00FF")] }],
        ["instance", "i2", { component: "gs", "o:pb:fills": [solid("#FF00FF")] }],
      ],
    ]);
    const warnings: string[] = [];
    const html = await render(generate(paths, "f" as Id, fakeEnv, { trace: true, warnings }), "F");
    expect(classOf(html, "i1/pa")).toContain("stroke-[#FF00FF]");
    expect(classOf(html, "i2/pb")).toContain("fill-[#FF00FF]");
    expect(warnings).toEqual([]);
  });

  test("what an instance puts in a slot of a box with strokes drawn as SVG blends with what is behind the box", async () => {
    const slot = docOf([
      "frame",
      "f",
      { w: 200, h: 120, layout: "row", padding: [20, 20, 20, 20], fills: [solid("#FF0000")] },
      [
        [
          "frame",
          "card",
          {
            component: true,
            w: 80,
            h: 80,
            layout: "row",
            padding: [10, 10, 10, 10],
            strokes: [lin("#000000", "#FFFFFF")],
            strokeWidth: 2,
          },
          [["frame", "body", { slot: true, layout: "row", w: 60, h: 60 }]],
        ],
        [
          "instance",
          "c1",
          { component: "card" },
          [["rect", "dot", { w: 40, h: 40, fills: [solid("#0000FF")], blend: "multiply" }]],
        ],
      ],
    ]);
    const warnings: string[] = [];
    const html = await render(generate(slot, "f" as Id, fakeEnv, { trace: true, warnings }), "F");
    for (const m of ["card", "c1"]) expect(classOf(html, m)).not.toContain("isolate");
    expect(html).not.toContain("-z-1");
    expect(warnings).toContain('"card" holds a layer that blends; code draws its strokes over what it holds');
  });

  test("slot content that blends in only some instances keeps the strokes under the others' content, and says so", async () => {
    const mixed = docOf([
      "frame",
      "f",
      { w: 260, h: 100, layout: "row", gap: 20, padding: [10, 10, 10, 10], fills: [solid("#FF0000")] },
      [
        [
          "frame",
          "card",
          {
            component: true,
            w: 60,
            h: 60,
            layout: "row",
            strokes: [lin("#000000", "#FFFFFF")],
            strokeWidth: 6,
          },
          [["frame", "body", { slot: true, layout: "row", w: 60, h: 60 }]],
        ],
        [
          "instance",
          "c1",
          { component: "card" },
          [["rect", "dot", { w: 40, h: 40, fills: [solid("#0000FF")], blend: "multiply" }]],
        ],
        [
          "instance",
          "c2",
          { component: "card" },
          [["rect", "dot2", { w: 60, h: 60, fills: [solid("#00FF00")] }]],
        ],
      ],
    ]);
    const warnings: string[] = [];
    const html = await render(generate(mixed, "f" as Id, fakeEnv, { trace: true, warnings }), "F");
    for (const m of ["c1", "c2"]) expect(classOf(html, m)).toContain("isolate");
    expect(warnings).toContain('"c1" puts a layer that blends in "card"; code blends it with that box alone');
    expect(warnings.filter((w) => w.includes("holds a layer that blends"))).toEqual([]);
  });

  test("an image that a state gives a gradient stroke, and a path that one fills with an image, say what code leaves out", () => {
    const looks = docOf([
      "frame",
      "f",
      { w: 300, h: 100, layout: "row" },
      [
        [
          "frame",
          "card",
          {
            component: true,
            layout: "row",
            axes: { state: ["default", "hover"] },
            variants: {
              "state=hover": {
                "o:pic:strokes": [lin("#FF0000", "#0000FF")],
                "o:pth:fills": [solid("#00FF00"), IMAGE],
              },
            },
          },
          [
            [
              "image",
              "pic",
              { w: 64, h: 48, asset: "ab".repeat(32), strokes: [solid("#000000")], strokeWidth: 2 },
            ],
            ["path", "pth", { w: 20, h: 20, d, fills: [solid("#FF0000")] }],
          ],
        ],
        ["instance", "c1", { component: "card" }],
      ],
    ]);
    const warnings: string[] = [];
    generate(looks, "f" as Id, fakeEnv, { warnings });
    expect(warnings).toEqual(
      expect.arrayContaining([
        '"pic" gets a gradient stroke or several in a variant, a state or at a width; code draws only its first solid stroke there',
        '"pth" is a path that a variant, a state or a width fills with an image; code draws no image in a path',
      ]),
    );
  });
});

test("a path in a resized instance is drawn at its outline's own scale, as Klein draws it (an outline per size)", () => {
  const doc = docOf(
    [
      "frame",
      "lamp",
      {
        w: 100,
        h: 50,
        component: true,
        axes: { size: ["100", "200"] },
        variants: { "size=200": { w: 200, h: 100, "o:shade:d": "M0 0 H120 V60 Z" } },
      },
      [
        [
          "path",
          "shade",
          { x: 10, y: 10, w: 60, h: 30, d: "M0 0 H60 V30 Z", constraints: { h: "scale", v: "scale" } },
        ],
      ],
    ],
    [
      "frame",
      "f",
      { w: 200, h: 100 },
      [["instance", "i", { component: "lamp", w: 200, h: 100, variant: { size: "200" } }]],
    ],
  );
  const html = byPath(generateHtml(doc, "f" as Id, fakeEnv))["index.html"] as string;
  expect(html).toContain('d="M0 0 H120 V60 Z"');
  expect(html).toContain('viewBox="0 0 120 60"');
});

test("a path that scales with a resized instance keeps its outline and stretches to its box, as a rect does", () => {
  const doc = docOf(
    [
      "frame",
      "lamp",
      { w: 100, h: 50, component: true },
      [
        [
          "path",
          "shade",
          { x: 10, y: 10, w: 60, h: 30, d: "M0 0 H60 V30 Z", constraints: { h: "scale", v: "scale" } },
        ],
      ],
    ],
    ["frame", "f", { w: 200, h: 100 }, [["instance", "i", { component: "lamp", w: 200, h: 100 }]]],
  );
  const html = byPath(generateHtml(doc, "f" as Id, fakeEnv))["index.html"] as string;
  expect(html).toContain('d="M0 0 H60 V30 Z"');
  expect(html).toContain('viewBox="0 0 60 30" preserveAspectRatio="none"');
});
