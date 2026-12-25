// M12: variants, states, properties, slots, modes, tokens, layout primitives, runs and breakpoints in code.
import { type Doc, evaluate, type Id, type Node } from "@klein/core";
import { docOf, fakeEnv } from "../../core/test/env.ts";
import { generate, generateHtml } from "../src/index.ts";
import { byPath, compile, render } from "./helpers.ts";

type T = Parameters<typeof docOf>[0];
/** A document with `top` on its page and `extra` (collections, styles) on the document. */
const build = (top: T[], extra: [Node["kind"], string, Record<string, unknown>, string?][] = []): Doc => {
  const doc = docOf(...top);
  const nodes = new Map(doc.nodes);
  for (const [i, [kind, id, props, parent]] of extra.entries())
    nodes.set(id as Id, {
      id: id as Id,
      kind,
      name: id,
      parent: (parent ?? "doc") as Id,
      order: `b${i}`,
      props,
    });
  return { ...doc, nodes };
};
const gen = (doc: Doc, target = "f", trace = false) => {
  const warnings: string[] = [];
  const files = generate(doc, target as Id, fakeEnv, { warnings, trace });
  return { files, text: byPath(files), warnings };
};

const BUTTONS = build([
  [
    "frame",
    "f",
    { w: 400, h: 200, layout: "row", gap: 8 },
    [
      [
        "frame",
        "btn",
        {
          component: true,
          layout: "row",
          padding: [8, 16, 8, 16],
          fills: [{ kind: "solid", color: "#3358F0" }],
          axes: { size: ["md", "sm"], state: ["default", "hover", "pressed", "focus", "disabled"] },
          variants: {
            "size=sm": { padding: [4, 8, 4, 8], "o:label:size": 12 },
            "state=hover": { fills: [{ kind: "solid", color: "#2244CC" }] },
            "state=pressed": { fills: [{ kind: "solid", color: "#112288" }] },
            "state=focus": { strokes: [{ kind: "solid", color: "#FFFFFF" }], strokeWidth: 2 },
            "state=disabled": { opacity: 0.4 },
            "size=sm,state=hover": { fills: [{ kind: "solid", color: "#000000" }] },
          },
        },
        [["text", "label", { content: "Go", size: 16 }]],
      ],
      ["instance", "a", { component: "btn" }],
      ["instance", "b", { component: "btn", variant: { size: "sm" } }],
      ["instance", "c", { component: "btn", variant: { state: "disabled" } }],
    ],
  ],
]);

describe("variants and states", () => {
  const { files, text } = gen(BUTTONS);
  const btn = text["components/Btn.tsx"] as string;
  test("a variant axis is a typed prop, defaulting to its first value", () => {
    expect(btn).toMatch(/size\?: "md" \| "sm";/);
    expect(btn).toMatch(/size = "md"/);
    expect(text["F.tsx"]).toMatch(/<Btn [^>]*size="sm"/);
    expect(text["F.tsx"]).toMatch(/<Btn [^>]*disabled/);
  });
  test("what a variant changes comes from a table keyed by the variant", () => {
    expect(btn).toMatch(/"sm":"[^"]*px-\[8px\]/);
    expect(btn).toMatch(/"md":"[^"]*px-\[16px\]/);
    expect(btn).toMatch(/text-\[12px\]/); // the label in the small size
  });
  test("states are CSS states: hover, active, focus-visible, disabled", () => {
    expect(btn).toMatch(/hover:bg-\[#2244CC\]/);
    expect(btn).toMatch(/active:bg-\[#112288\]/);
    expect(btn).toMatch(/focus-visible:outline-/);
    expect(btn).toMatch(/data-disabled:opacity-\[0\.4\]/); // not a <button>: a data attribute stands in
    expect(btn).toMatch(/"sm":"[^"]*hover:bg-\[#000000\]/); // a state layer for one size only
    expect(btn).toMatch(/data-disabled=\{disabled \? "" : undefined\}/);
  });
  test("it compiles and renders", async () => {
    expect(compile(files)).toBe("");
    const html = await render(files, "F");
    expect(html).toContain("disabled");
  }, 60_000);
});

describe("component properties and slots", () => {
  const doc = build([
    [
      "frame",
      "f",
      { w: 400, h: 400, layout: "column" },
      [
        ["frame", "icon", { component: true, w: 16, h: 16 }, [["rect", "ir", { w: 16, h: 16 }]]],
        ["frame", "star", { component: true, w: 16, h: 16 }, [["ellipse", "se", { w: 16, h: 16 }]]],
        [
          "frame",
          "card",
          {
            component: true,
            layout: "column",
            properties: {
              title: { type: "text", node: "title" },
              showIcon: { type: "boolean", node: "glyph" },
              glyphKind: { type: "swap", node: "glyph" },
            },
          },
          [
            ["text", "title", { content: "Title" }],
            ["instance", "glyph", { component: "icon" }],
            ["frame", "body", { slot: true, layout: "column" }, [["text", "ph", { content: "placeholder" }]]],
          ],
        ],
        [
          "instance",
          "c1",
          { component: "card", properties: { title: "Revenue", showIcon: false } },
          [["text", "chart", { content: "the chart" }]],
        ],
        ["instance", "c2", { component: "card", properties: { glyphKind: "star" } }],
      ],
    ],
  ]);
  const { files, text } = gen(doc);
  const card = text["components/Card.tsx"] as string;
  test("text, boolean and swap properties are typed props", () => {
    expect(card).toMatch(/title\?: string;/);
    expect(card).toMatch(/showIcon\?: boolean;/);
    expect(card).toMatch(/glyphKind\?: ReactNode;/);
    expect(card).toMatch(/\{showIcon && \(/);
    expect(text["F.tsx"]).toMatch(/<Card\s[^>]*showIcon=\{false\}/);
    expect(text["F.tsx"]).toMatch(/title="Revenue"/);
    expect(text["F.tsx"]).toMatch(/glyphKind=\{<Star /);
  });
  test("a slot is children; the instance's own layers are passed in", () => {
    expect(card).toMatch(/children\?: ReactNode;/);
    expect(card).toMatch(/\{children \?\? \(/);
    expect(text["F.tsx"]).toMatch(/<Card[\s\S]*>\s*<span[^>]*>the chart<\/span>\s*<\/Card>/);
  });
  test("it compiles and renders the slot content in place of the placeholder", async () => {
    expect(compile(files)).toBe("");
    const html = await render(files, "F");
    expect(html).toContain("the chart");
    expect(html.match(/placeholder/g)?.length).toBe(2); // the component where it was made, and c2
  }, 60_000);
});

describe("modes, aliases and tokens", () => {
  const doc = build(
    [
      [
        "frame",
        "f",
        {
          w: 100,
          h: 100,
          layout: "row",
          mode: "dark",
          bind: { "fills[0].color": "bg" },
          fills: [{ kind: "solid", color: "#FFFFFF" }],
        },
      ],
    ],
    [
      ["collection", "theme", { modes: ["light", "dark"] }],
      ["variable", "ink", { value: "#111111" }, "theme"],
      ["variable", "bg", { value: "#FFFFFF", values: { dark: { alias: "ink" } } }, "theme"],
    ],
  );
  const { text } = gen(doc);
  test("a frame's mode is a data-mode attribute; each mode is a block of CSS variables", () => {
    expect(text["F.tsx"]).toMatch(/data-mode="dark"/);
    expect(text["F.tsx"]).toMatch(/bg-bg/);
    expect(text["theme.css"]).toMatch(/--color-bg: #FFFFFF;/);
    expect(text["theme.css"]).toMatch(/\[data-mode="dark"\] \{\n {2}--color-bg: var\(--color-ink\);\n\}/);
  });
  test("tokens.json is DTCG, with aliases as references and the other modes as an extension", () => {
    const t = JSON.parse(text["tokens.json"] as string);
    expect(t.theme.bg).toEqual({
      $type: "color",
      $value: "#FFFFFF",
      $extensions: { "studio.klein.modes": { dark: "{theme.ink}" } },
    });
    expect(t.theme.ink).toEqual({ $type: "color", $value: "#111111" });
  });
});

describe("layout primitives", () => {
  const doc = build([
    [
      "frame",
      "f",
      { w: 400, h: 300, layout: "row", gap: -8, wrap: true, crossAlign: "baseline" },
      [
        ["rect", "a", { w: 50, h: 50, minW: 40, maxW: 60 }],
        [
          "rect",
          "b",
          { w: 50, h: 50, strokes: [{ kind: "solid", color: "#FF0000" }], strokeWidths: [0, 0, 2, 0] },
        ],
        ["rect", "pin", { absolute: true, x: 10, y: 20, w: 10, h: 10 }],
        [
          "text",
          "t",
          {
            content: "Hi",
            letterSpacing: 1.5,
            runs: [{ start: 0, end: 1, weight: 700, link: "https://example.com" }],
          },
        ],
        [
          "path",
          "p",
          {
            d: "M0 0 L10 10",
            w: 10,
            h: 10,
            strokes: [{ kind: "solid", color: "#000000" }],
            strokeWidth: 1,
            strokeCap: "round",
            strokeDash: [4, 2],
          },
        ],
        [
          "frame",
          "free",
          { w: 100, h: 100 },
          [["rect", "br", { x: 70, y: 60, w: 20, h: 20, constraints: { h: "right", v: "bottom" } }]],
        ],
      ],
    ],
  ]);
  const { files, text } = gen(doc);
  const f = text["F.tsx"] as string;
  test("each one has its CSS", () => {
    expect(f).toMatch(/flex flex-wrap/);
    expect(f).toMatch(/items-baseline/);
    expect(f).toMatch(/relative/);
    expect(f).toMatch(/className="absolute left-\[10px\] top-\[20px\]/);
    expect(f).toMatch(/min-w-\[40px\] max-w-\[60px\]/);
    expect(f).toMatch(/-ml-\[8px\]/);
    expect(f).toMatch(/shadow-\[inset_0_-2px_0_0_#FF0000\]/);
    expect(f).toMatch(/tracking-\[1\.5px\]/);
    expect(f).toMatch(/<a href="https:\/\/example.com" className="font-\[700\]">H<\/a>i/);
    expect(f).toMatch(/strokeLinecap="round" strokeDasharray="4 2"/);
    expect(f).toMatch(/right-\[10px\] bottom-\[20px\]/);
  });
  test("it compiles", () => {
    expect(compile(files)).toBe("");
  }, 60_000);
});

describe("a responsive set", () => {
  const doc = build([
    [
      "frame",
      "page",
      {
        component: true,
        w: 1200,
        h: "hug",
        layout: "row",
        padding: [40, 40, 40, 40],
        axes: { width: ["1200", "390"] },
        variants: { "width=390": { w: 390, layout: "column", padding: [16, 16, 16, 16] } },
      },
      [["text", "t", { content: "Hello" }]],
    ],
    ["instance", "mobile", { component: "page", variant: { width: "390" } }],
  ]);
  const { files, text } = gen(doc, "page");
  test("a narrower width's differences are under max-[...]", () => {
    const page = text["Page.tsx"] as string;
    expect(page).toMatch(/max-\[1200px\]:flex-col/);
    expect(page).toMatch(/max-\[1200px\]:p-\[16px\]/);
    expect(page).toMatch(/max-\[1200px\]:w-\[390px\]/);
  });
  test("it compiles", () => {
    expect(compile(files)).toBe("");
  }, 60_000);
});

test("a component whose axes multiply past the limit is counted, not listed: the base only, at once", () => {
  const axes = Object.fromEntries(
    Array.from({ length: 8 }, (_, i) => [`a${i}`, Array.from({ length: 32 }, (_, j) => `v${j}`)]),
  );
  const doc = build([
    ["frame", "f", { w: 100, h: 100, layout: "row" }, [["frame", "big", { component: true, axes }]]],
  ]);
  const started = performance.now();
  const { text, warnings } = gen(doc);
  expect(performance.now() - started).toBeLessThan(2000);
  expect(warnings.some((w) => /more than 64 variants/.test(w))).toBe(true);
  expect(text["components/Big.tsx"]).toBeDefined();
});

test("a text property on a text inside a nested instance is passed on (brief 1's pricing card CTA)", () => {
  const doc = build([
    [
      "frame",
      "f",
      { w: 400, h: 200, layout: "column" },
      [
        ["frame", "button", { component: true, layout: "row" }, [["text", "label", { content: "Go" }]]],
        [
          "frame",
          "card",
          { component: true, layout: "column", properties: { cta: { type: "text", node: "inner/label" } } },
          [["instance", "inner", { component: "button" }]],
        ],
        ["instance", "c1", { component: "card", properties: { cta: "Start free" } }],
      ],
    ],
  ]);
  const { files, text } = gen(doc);
  expect(text["components/Card.tsx"]).toMatch(/<Button [^>]*label=\{cta\}/);
  expect(text["F.tsx"]).toMatch(/<Card [^>]*cta="Start free"/);
  expect(compile(files)).toBe("");
}, 60_000);

test("a variant picked for a nested instance is not a class override: the nested component keeps its padding (brief 1 run 2)", () => {
  const doc = build([
    [
      "frame",
      "f",
      { w: 400, h: 200, layout: "column" },
      [
        [
          "frame",
          "button",
          {
            component: true,
            layout: "row",
            padding: [14, 24, 14, 24],
            axes: { style: ["primary", "secondary"] },
            variants: { "style=secondary": { fills: [{ kind: "solid", color: "#FFFFFF" }] } },
          },
          [["text", "label", { content: "Go" }]],
        ],
        [
          "frame",
          "card",
          { component: true, layout: "column" },
          [["instance", "inner", { component: "button" }]],
        ],
        ["instance", "c1", { component: "card", "o:inner:variant": { style: "secondary" } }],
      ],
    ],
  ]);
  const { files, text } = gen(doc);
  expect(text["components/Button.tsx"]).toMatch(/py-\[14px\]/);
  expect(text["components/Card.tsx"]).not.toMatch(/Class=\{/);
  expect(text["F.tsx"]).not.toMatch(/Class=""/);
  expect(compile(files)).toBe("");
}, 60_000);

test("a variant picked for a nested instance reaches its call (the Starter plan's secondary button)", async () => {
  const doc = build([
    [
      "frame",
      "f",
      { w: 400, h: 200, layout: "column" },
      [
        [
          "frame",
          "button",
          {
            component: true,
            layout: "row",
            padding: [14, 24, 14, 24],
            fills: [{ kind: "solid", color: "#3358F0" }],
            axes: { style: ["primary", "secondary"] },
            variants: { "style=secondary": { fills: [{ kind: "solid", color: "#FFFFFF" }] } },
          },
          [["text", "label", { content: "Go" }]],
        ],
        [
          "frame",
          "card",
          { component: true, layout: "column" },
          [["instance", "inner", { component: "button" }]],
        ],
        [
          "frame",
          "plan",
          { component: true, layout: "column" },
          [["instance", "box", { component: "card" }]],
        ],
        ["instance", "c1", { component: "card", "o:inner:variant": { style: "secondary" } }],
        ["instance", "c2", { component: "card" }],
        ["instance", "s1", { component: "plan", "o:box/inner:variant": { style: "secondary" } }],
      ],
    ],
  ]);
  const { files, text } = gen(doc);
  expect(text["F.tsx"]).toMatch(/<Card [^>]*innerStyle="secondary"/);
  expect(text["F.tsx"]).toMatch(/<Plan [^>]*boxInnerStyle="secondary"/);
  expect(text["components/Card.tsx"]).toMatch(/<Button [^>]*style=\{innerStyle\}/);
  expect(compile(files)).toBe("");
  const html = await render(files, "F");
  // c1 and s1 draw the secondary button; c2 and the three components as drawn, the primary one
  expect(html.match(/#FFFFFF/g)).toHaveLength(2);
  expect(html.match(/#3358F0/g)).toHaveLength(4);
}, 60_000);

test("a text property set on a nested instance reaches its call (brief 1's rota: every shift said 8 to 4)", async () => {
  const properties = { time: { type: "text", node: "t" } };
  const doc = build([
    [
      "frame",
      "f",
      { w: 400, h: 200, layout: "column" },
      [
        [
          "frame",
          "shift",
          { component: true, layout: "row", properties },
          [["text", "t", { content: "8 to 4" }]],
        ],
        [
          "frame",
          "row",
          { component: true, layout: "row" },
          [
            ["instance", "mon", { component: "shift" }],
            ["instance", "tue", { component: "shift", properties: { time: "Late" } }],
          ],
        ],
        ["frame", "week", { component: true, layout: "column" }, [["instance", "r", { component: "row" }]]],
        ["instance", "r1", { component: "row", "o:mon:properties": { time: "Off" } }],
        ["instance", "w1", { component: "week", "o:r/tue:properties": { time: "10 to 6" } }],
      ],
    ],
  ]);
  const { files, text } = gen(doc);
  expect(text["components/Row.tsx"]).toMatch(/<Shift [^>]*time=\{monT\}/);
  expect(compile(files)).toBe("");
  const html = await render(files, "F");
  expect(html.match(/8 to 4|Late|Off|10 to 6/g)).toEqual([
    ...["8 to 4", "8 to 4", "Late", "8 to 4", "Late"],
    ...["Off", "Late", "8 to 4", "10 to 6"],
  ]);
}, 60_000);

test("a boolean or swap property set on a nested instance is not lost silently", () => {
  const doc = build([
    [
      "frame",
      "f",
      { w: 400, h: 200, layout: "column" },
      [
        [
          "frame",
          "tag",
          { component: true, layout: "row", properties: { dot: { type: "boolean", node: "d" } } },
          [["rect", "d", { w: 8, h: 8 }]],
        ],
        ["frame", "row", { component: true, layout: "row" }, [["instance", "a", { component: "tag" }]]],
        ["instance", "r1", { component: "row", "o:a:properties": { dot: false } }],
      ],
    ],
  ]);
  expect(gen(doc).warnings.filter((w) => /"dot"/.test(w))).toHaveLength(1);
});

test("a variant that changes a layer inside a nested instance is not lost silently", () => {
  const doc = build([
    [
      "frame",
      "f",
      { w: 400, h: 200, layout: "column" },
      [
        [
          "frame",
          "btn",
          { component: true, layout: "row", axes: { kind: ["primary", "inverse"] } },
          [["text", "bl", { content: "Choose plan" }]],
        ],
        [
          "frame",
          "card",
          {
            component: true,
            layout: "column",
            axes: { tone: ["default", "featured"] },
            variants: { "tone=featured": { "o:cta/bl:content": "Start now" } },
          },
          [
            ["instance", "cta", { component: "btn" }],
            ["instance", "more", { component: "btn" }],
          ],
        ],
        ["instance", "k", { component: "card", variant: { tone: "featured" } }],
      ],
    ],
  ]);
  expect(gen(doc).warnings.filter((w) => /"cta"/.test(w))).toHaveLength(1);
  expect(gen(doc).warnings.filter((w) => /"more"/.test(w))).toHaveLength(0);
});

test("a variant that only shows a nested instance is drawn by the code, so it is not warned about", () => {
  const doc = build([
    [
      "frame",
      "f",
      { w: 400, h: 200, layout: "column" },
      [
        ["frame", "btn", { component: true, layout: "row" }],
        [
          "frame",
          "card",
          {
            component: true,
            layout: "column",
            axes: { tone: ["default", "featured"] },
            variants: { "tone=featured": { "o:cta:visible": true } },
          },
          [["instance", "cta", { component: "btn", visible: false }]],
        ],
        ["instance", "k", { component: "card", variant: { tone: "featured" } }],
      ],
    ],
  ]);
  const { warnings, files } = gen(doc);
  expect(warnings.filter((w) => /"cta"/.test(w))).toHaveLength(0);
  // the visibility comes from the variant's table, so the button is in the card's markup
  expect(files.find((f) => f.path.startsWith("components/"))?.text).toMatch(/Btn/);
});

test("fill items with different padding start from the same width, so they share a row equally as in Klein", () => {
  const doc = build([
    [
      "frame",
      "f",
      { w: 300, h: 100, layout: "row" },
      [
        ["frame", "a", { w: "fill", h: 50, layout: "row", padding: [0, 12, 0, 18] }],
        ["rect", "b", { w: "fill", h: 50 }],
      ],
    ],
  ]);
  expect(gen(doc).text["F.tsx"]?.match(/flex-1 basis-\S+ min-w-0/g)).toEqual([
    "flex-1 basis-[30px] min-w-0",
    "flex-1 basis-[30px] min-w-0",
  ]);
});

/**
 * The elements shown at a viewport `width`, with their marks, classes and attributes: not hidden themselves or by
 * what holds them. A class `max-[Npx]:hidden` (or `:flex`, `:block`) applies under N px, the narrowest last, as in CSS.
 */
const shownAt = (html: string, width = Number.POSITIVE_INFINITY) => {
  const out: { mark: string | undefined; classes: string[]; attrs: string }[] = [];
  const hidden: boolean[] = [];
  const shown = (classes: string[]) => {
    let on = !classes.includes("hidden");
    const under = classes
      .map((c) => /^max-\[(\d+(?:\.\d+)?)px\]:(hidden|flex|block|inline)$/.exec(c))
      .filter((m): m is RegExpExecArray => !!m && width < Number(m[1]))
      .sort((a, b) => Number(b[1]) - Number(a[1]));
    for (const m of under) on = m[2] !== "hidden";
    return on;
  };
  for (const [, close, tag = "", attrs = ""] of html.matchAll(/<(\/?)([a-zA-Z0-9]+)([^>]*)>/g)) {
    if (close) {
      hidden.pop();
      continue;
    }
    const classes = (/\bclass="([^"]*)"/.exec(attrs)?.[1] ?? "").split(/\s+/);
    const off = hidden.at(-1) === true || !shown(classes);
    const mark = /data-klein="([^"]+)"/.exec(attrs)?.[1];
    if (!off) out.push({ mark, classes, attrs });
    if (!attrs.endsWith("/") && !["img", "input", "br", "hr"].includes(tag)) hidden.push(off);
  }
  return out;
};
/** The marks of the elements shown at a viewport `width`. */
const shownMarks = (html: string, width?: number) =>
  shownAt(html, width)
    .flatMap((e) => (e.mark ? [e.mark] : []))
    .sort();

describe("M16 brief 1: a variant's shown badge and a swapped icon are in the export", () => {
  const doc = build([
    [
      "frame",
      "f",
      { w: 400, h: 300, layout: "column" },
      [
        ["frame", "star", { component: true, w: 24, h: 24 }, [["rect", "s", { w: 24, h: 24 }]]],
        ["frame", "dot", { component: true, w: 24, h: 24 }, [["rect", "o", { w: 24, h: 24 }]]],
        [
          "frame",
          "card",
          {
            component: true,
            layout: "column",
            axes: { tone: ["default", "featured"] },
            variants: { "tone=featured": { "o:badge:visible": true } },
            properties: { badge: { type: "boolean", node: "badge" }, glyph: { type: "swap", node: "g" } },
          },
          [
            ["instance", "g", { component: "star" }],
            ["frame", "badge", { visible: false, w: 40, h: 27 }],
          ],
        ],
        [
          "instance",
          "c1",
          { component: "card", variant: { tone: "featured" }, properties: { glyph: "dot" } },
        ],
        [
          "instance",
          "c2",
          { component: "card", variant: { tone: "featured" }, properties: { badge: false } },
        ],
        // a property's value is laid over the variant: the default tone hides the badge, the property shows it
        ["instance", "c3", { component: "card", properties: { badge: true } }],
      ],
    ],
  ]);
  const { files, text } = gen(doc, "f", true);
  test("with no value given, the boolean's default is the variant's visibility, as Klein resolves it", () => {
    expect(text["components/Card.tsx"]).toMatch(/badge = \["featured"\]\.includes\(tone\)/);
  });
  test("every layer Klein draws has its element, the swapped icon and what is inside it included", async () => {
    const html = await render(files, "F");
    const layers = evaluate(doc, "f" as Id, 0, fakeEnv).layers.map((l) => l.addr);
    expect(layers).toContain("c1/badge");
    expect(layers).toContain("c1/g/o");
    expect(layers).toContain("c3/badge");
    expect(shownMarks(html)).toEqual([...layers].sort());
    expect(compile(files)).toBe("");
  }, 60_000);
});

describe("M19 brief 1: a variant picks its nested instance's variant, and the export draws it", () => {
  const doc = build([
    [
      "frame",
      "f",
      { w: 400, h: 300, layout: "column" },
      [
        [
          "frame",
          "btn",
          {
            component: true,
            layout: "row",
            fills: [{ kind: "solid", color: "#0F5753" }],
            axes: { kind: ["primary", "inverse"] },
            variants: { "kind=inverse": { fills: [{ kind: "solid", color: "#FFFFFF" }] } },
          },
          [["text", "bl", { content: "Choose plan" }]],
        ],
        [
          "frame",
          "card",
          {
            component: true,
            layout: "column",
            axes: { tone: ["default", "featured"] },
            variants: { "tone=featured": { "o:cta:variant": { kind: "inverse" } } },
          },
          [["instance", "cta", { component: "btn" }]],
        ],
        ["instance", "k1", { component: "card" }],
        ["instance", "k2", { component: "card", variant: { tone: "featured" } }],
      ],
    ],
  ]);
  const { files, warnings } = gen(doc, "f", true);
  test("the featured card's button is the inverse button, and the default card's the primary", async () => {
    const html = await render(files, "F");
    const fill = (addr: string) =>
      new RegExp(`<[a-z]+ [^>]*data-klein="${addr}"[^>]*>`).exec(html)?.[0].match(/bg-\[[^\]]+\]/)?.[0];
    expect(fill("k1/cta")).toMatch(/0f5753/i);
    expect(fill("k2/cta")).toMatch(/ffffff/i);
    expect(warnings.filter((w) => /"cta"/.test(w))).toEqual([]);
    expect(compile(files)).toBe("");
  }, 60_000);
});

describe("M18 brief 1: what a variant shows of a component is in the export", () => {
  const doc = build([
    [
      "frame",
      "f",
      { w: 400, h: 300, layout: "column" },
      [
        ["frame", "btn", { component: true, layout: "row" }, [["text", "bl", { content: "Choose plan" }]]],
        [
          "frame",
          "chip",
          {
            component: true,
            layout: "column",
            axes: { shift: ["open", "swap"] },
            properties: { name: { type: "text", node: "n" } },
            variants: {
              "shift=swap": { "o:n:content": "Close, swap", "o:cta:visible": false, "o:alt:visible": true },
            },
          },
          [
            ["text", "n", { content: "Open" }],
            ["instance", "cta", { component: "btn" }],
            ["instance", "alt", { component: "btn", visible: false }],
          ],
        ],
        ["instance", "c1", { component: "chip", variant: { shift: "swap" } }],
        ["instance", "c2", { component: "chip", variant: { shift: "swap" }, properties: { name: "Mine" } }],
      ],
    ],
  ]);
  const { files } = gen(doc, "f", true);
  const layers = evaluate(doc, "f" as Id, 0, fakeEnv).layers;
  test("every layer Klein draws has its element, a nested instance the variant shows included", async () => {
    const html = await render(files, "F");
    expect(layers.map((l) => l.addr)).toContain("c1/alt");
    expect(shownMarks(html)).toEqual(layers.map((l) => l.addr).sort());
    expect(compile(files)).toBe("");
  }, 60_000);
  test("with no value given, a text property says what the variant says, as Klein resolves it", async () => {
    const html = await render(files, "F");
    const said = Object.fromEntries(
      [...html.matchAll(/data-klein="([^"]+)">([^<]*)</g)].map((m) => [m[1], m[2]]),
    );
    expect(said).toMatchObject(
      Object.fromEntries(layers.flatMap((l) => (l.text ? [[l.addr, l.text.content]] : []))),
    );
  });
});

describe("the hard test's mobile page: an instance that picks a width of a responsive component is drawn at that width", () => {
  const doc = build([
    [
      "frame",
      "nav",
      {
        component: true,
        w: 1440,
        h: 64,
        layout: "row",
        axes: { width: ["1440", "390"] },
        variants: { "width=390": { w: 390, "o:links:visible": false, "o:menu:visible": true } },
      },
      [
        ["text", "links", { content: "Features" }],
        ["text", "menu", { content: "Menu", visible: false }],
      ],
    ],
    [
      "frame",
      "f",
      { w: 390, h: "hug", layout: "column" },
      [["instance", "phone", { component: "nav", variant: { width: "390" } }]],
    ],
  ]);
  const { files, text } = gen(doc, "f", true);
  test("the call passes the width, and every layer Klein draws has its element, the desktop links not among them", async () => {
    expect(text["F.tsx"]).toMatch(/<Nav [^>]*width="390"/);
    const layers = evaluate(doc, "f" as Id, 0, fakeEnv).layers.map((l) => l.addr);
    expect(layers).toContain("phone/menu");
    expect(layers).not.toContain("phone/links");
    expect(shownMarks(await render(files, "F"))).toEqual([...layers].sort());
    expect(compile(files)).toBe("");
  }, 60_000);
});

test("a path's gradient stop bound to a colour follows the mode, and a gradient a variant changes is said, not lost", () => {
  const fills = (first: string) => [
    {
      kind: "linear",
      from: [0, 0],
      to: [0, 1],
      stops: [
        { at: 0, color: first },
        { at: 1, color: "#111111" },
      ],
    },
  ];
  const doc = build(
    [
      [
        "frame",
        "f",
        { w: 200, h: 100, layout: "row" },
        [
          [
            "frame",
            "icon",
            {
              component: true,
              layout: "row",
              axes: { tone: ["plain", "warm"] },
              variants: { "tone=warm": { "o:ring:fills": fills("#FF6600") } },
            },
            [
              [
                "path",
                "ring",
                {
                  w: 24,
                  h: 24,
                  d: "M0 0 L24 24",
                  fills: fills("#FFFFFF"),
                  bind: { "fills[0].stops[1].color": "ink" },
                },
              ],
            ],
          ],
        ],
      ],
    ],
    [
      ["collection", "theme", { modes: ["light", "dark"] }],
      ["variable", "ink", { value: "#111111", values: { dark: "#EEEEEE" } }, "theme"],
    ],
  );
  const { text, warnings } = gen(doc);
  expect(text["components/Icon.tsx"]).toContain(
    '<stop offset="1" className="[stop-color:var(--color-ink)]" />',
  );
  expect(warnings).toContain(
    '"ring" is a path that a variant, a state or a width gives another gradient; code cannot draw it',
  );
  expect(byPath(generateHtml(doc, "f" as Id, fakeEnv))["styles.css"]).toContain(
    "stop-color: var(--color-ink);",
  );
});

describe("review of the gradient and width fixes", () => {
  const solid = (color: string) => [{ kind: "solid", color }];
  const gradient = (first: string) => [
    {
      kind: "linear",
      from: [0, 0],
      to: [1, 1],
      stops: [
        { at: 0, color: first },
        { at: 1, color: "#000000" },
      ],
    },
  ];
  test("a solid fill an instance or a state gives a gradient path is drawn: its class wins over the gradient", async () => {
    const icon: T = [
      "frame",
      "gicon",
      {
        component: true,
        layout: "row",
        axes: { state: ["default", "hover"] },
        variants: { "state=hover": { "o:gp:fills": solid("#00AA00") } },
      },
      [["path", "gp", { w: 24, h: 24, d: "M0 0 L24 24", fills: gradient("#FFFFFF") }]],
    ];
    const page = (...instances: T[]) =>
      build([["frame", "f", { w: 300, h: 100, layout: "row" }, [icon, ...instances]]]);
    /** How many svgs carry both the gradient and a class matching `cls`. */
    const both = (html: string, cls: RegExp) =>
      [...html.matchAll(/<svg\b([^>]*)>/g)].filter(
        ([, a]) => /fill="url\(#/.test(a as string) && cls.test(a as string),
      ).length;
    // an instance's solid fill: its class, on the svg the path inherits the gradient from
    const overridden = page(
      ["instance", "green", { component: "gicon", "o:gp:fills": solid("#00AA00") }],
      ["instance", "fancy", { component: "gicon", "o:gp:fills": gradient("#FF0000") }],
    );
    const o = gen(overridden);
    expect(o.text["F.tsx"]).toMatch(/<Gicon [^>]*gpClass="fill-\[#00AA00\]"/);
    expect(o.warnings).toContain(
      '"fancy" gives the path "gp" a gradient; code cannot pass one into a component',
    );
    expect(compile(o.files)).toBe("");
    expect(both(await render(o.files, "F"), /\sfill-\[#00AA00\]/)).toBe(1);
    // the hover state's solid fill: a group-hover class on that svg, in React and in HTML
    const hovered = page(["instance", "plain", { component: "gicon" }]);
    const h = gen(hovered);
    expect(both(await render(h.files, "F"), /group-hover:fill-\[#00AA00\]/)).toBe(2);
    const html = byPath(generateHtml(hovered, "f" as Id, fakeEnv))["index.html"] as string;
    expect(both(html, /group-hover:fill-\[#00AA00\]/)).toBe(1);
  }, 60_000);

  test("a component whose widths would take it past 64 variants keeps its other variants", async () => {
    const doc = build([
      [
        "frame",
        "f",
        { w: 400, h: 200, layout: "row" },
        [
          [
            "frame",
            "nav",
            {
              component: true,
              layout: "row",
              fills: solid("#FFFFFF"),
              axes: {
                width: ["1440", "768", "390"],
                size: ["md", "sm", "lg"],
                tone: ["light", "dark", "brand", "muted"],
                state: ["default", "hover", "pressed"],
              },
              variants: { "tone=dark": { fills: solid("#111111") }, "state=hover": { opacity: 0.8 } },
            },
            [["text", "t", { content: "Go" }]],
          ],
          ["instance", "d", { component: "nav", variant: { tone: "dark" } }],
        ],
      ],
    ]);
    const { files, warnings } = gen(doc);
    expect(warnings).toContain(
      '"nav" has more than 64 variants with its widths; code draws it at its first width',
    );
    expect(warnings.filter((w) => /only the base is written/.test(w))).toEqual([]);
    expect(await render(files, "F")).toContain("bg-[#111111]");
    expect(compile(files)).toBe("");
  }, 60_000);

  test("a prop named uid keeps its name: a document with no gradient exports as before", () => {
    const doc = build([
      [
        "frame",
        "f",
        { w: 200, h: 100, layout: "row" },
        [
          [
            "frame",
            "tag",
            { component: true, layout: "row", properties: { uid: { type: "text", node: "t" } } },
            [["text", "t", { content: "A-1" }]],
          ],
          ["instance", "x", { component: "tag", properties: { uid: "A-17" } }],
        ],
      ],
    ]);
    expect(gen(doc).text["F.tsx"]).toMatch(/<Tag [^>]*uid="A-17"/);
  });
});

describe("a responsive set exported itself: each instance in it at each breakpoint", () => {
  const nav: T = [
    "frame",
    "nav",
    {
      component: true,
      w: 1440,
      h: 64,
      layout: "row",
      axes: { width: ["1440", "390"] },
      variants: { "width=390": { w: 390, "o:links:visible": false, "o:menu:visible": true } },
    },
    [
      ["text", "links", { content: "Features" }],
      ["text", "menu", { content: "Menu", visible: false }],
    ],
  ];
  const chip: T = [
    "frame",
    "chip",
    { component: true, layout: "row" },
    [["text", "chipt", { content: "New" }]],
  ];
  const doc = build([
    nav,
    chip,
    [
      "frame",
      "page",
      {
        component: true,
        w: 1440,
        h: "hug",
        layout: "column",
        axes: { width: ["1440", "390"] },
        variants: {
          "width=390": {
            w: 390,
            "o:bar:variant": { width: "390" },
            "o:promo:visible": true,
            "o:wide:visible": false,
          },
        },
      },
      [
        ["instance", "bar", { component: "nav" }],
        ["instance", "promo", { component: "chip", visible: false }],
        ["instance", "wide", { component: "chip" }],
      ],
    ],
    ["instance", "mobile", { component: "page", variant: { width: "390" } }],
  ]);
  const { files, text } = gen(doc, "page", true);
  /** What Klein draws of the page at a width: the page itself, or its 390 instance, by the source node each shows. */
  const drawn = (id: string) =>
    evaluate(doc, id as Id, 0, fakeEnv)
      .layers.map((l) => (l.addr === "mobile" ? "page" : l.addr.replace(/^mobile\//, "")))
      .sort();

  test("at each width the page shows what Klein draws there: the nav's own variant, and what shows only there", async () => {
    expect(drawn("mobile")).toContain("bar/menu");
    expect(drawn("mobile")).toContain("promo");
    const html = await render(files, "Page");
    expect(shownMarks(html, 1440)).toEqual(drawn("page"));
    expect(shownMarks(html, 390)).toEqual(drawn("mobile"));
    expect(compile(files)).toBe("");
  }, 60_000);

  test("a component's own file has no breakpoints: the page's size is not its root's", () => {
    expect(text["components/Nav.tsx"]).not.toMatch(/max-\[/);
    expect(text["components/Chip.tsx"]).not.toMatch(/max-\[/);
  });
});

describe("a responsive set exported itself: what each breakpoint's copy of an instance draws", () => {
  const solid = (color: string) => [{ kind: "solid", color }];
  const widths = (narrow: Record<string, unknown>) => ({
    axes: { width: ["1200", "390"] },
    variants: { "width=390": { w: 390, ...narrow } },
  });
  /** A responsive page holding `kids`, its 390 layer `narrow`, beside its 390 instance "mobile". */
  const page = (narrow: Record<string, unknown>, kids: T[]): T[] => [
    ["frame", "landing", { component: true, w: 1200, h: "hug", layout: "column", ...widths(narrow) }, kids],
    ["instance", "mobile", { component: "landing", variant: { width: "390" }, x: 1300 }],
  ];
  const nav: T = [
    "frame",
    "nav",
    { component: true, w: 1200, h: 64, layout: "row", ...widths({}) },
    [["frame", "holder", { slot: true, layout: "row", w: 100, h: 40 }]],
  ];
  /** Klein's layers of the page at a width, by the source node each shows. */
  const drawn = (doc: Doc, id: string) =>
    evaluate(doc, id as Id, 0, fakeEnv)
      .layers.map((l) => (l.addr === "mobile" ? "landing" : l.addr.replace(/^mobile\//, "")))
      .sort();

  test("each breakpoint's copy of an instance draws its slot content with ids of its own, so the shown one paints", async () => {
    const logo: T = [
      "path",
      "logo",
      {
        w: 40,
        h: 40,
        d: "M0 0 L40 0 L40 40 L0 40 Z",
        fills: [
          {
            kind: "linear",
            from: [0, 0],
            to: [1, 0],
            stops: [
              { at: 0, color: "#FF0000" },
              { at: 1, color: "#00FF00" },
            ],
          },
        ],
      },
    ];
    const doc = build([
      nav,
      ...page({ "o:bar:variant": { width: "390" } }, [["instance", "bar", { component: "nav" }, [logo]]]),
    ]);
    const html = await render(gen(doc, "landing", true).files, "Landing");
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size, "ids are unique").toBe(ids.length);
    for (const w of [1200, 390]) {
      const shown = shownAt(html, w);
      const named = shown.map((e) => / id="([^"]+)"/.exec(e.attrs)?.[1]);
      const refs = shown.flatMap((e) => [...e.attrs.matchAll(/url\(#([^)]+)\)/g)].map((m) => m[1]));
      expect(refs.length, `the logo at ${w} px paints a gradient`).toBe(1);
      for (const r of refs) expect(named, `at ${w} px its gradient is shown`).toContain(r);
    }
  }, 60_000);

  test("slot content in instances that each pick another variant at a breakpoint is drawn once per pick", async () => {
    const box: T = [
      "frame",
      "box",
      { component: true, layout: "row", w: 200, h: 100, ...widths({ w: 100 }) },
      [["frame", "slotf", { slot: true, layout: "row", w: "hug", h: "hug" }]],
    ];
    const nest = (id: string, depth: number): T => [
      "instance",
      id,
      { component: "box" },
      depth ? [nest(`${id}x`, depth - 1)] : [["rect", `${id}r`, { w: 10, h: 10, fills: solid("#FF0000") }]],
    ];
    const narrow = Object.fromEntries(
      ["a", "ax", "axx", "axxx"].map((id) => [`o:${id}:variant`, { width: "390" }]),
    );
    const doc = build([box, ...page(narrow, [nest("a", 3)])]);
    const html = await render(gen(doc, "landing", true).files, "Landing");
    expect(html.split('data-klein="axxxr"').length - 1, "copies of the innermost layer").toBe(2);
    expect(shownMarks(html, 1200)).toEqual(drawn(doc, "landing"));
    expect(shownMarks(html, 390)).toEqual(drawn(doc, "mobile"));
  }, 60_000);

  test("an instance shown only at a narrower breakpoint is drawn in the variant it picks there", async () => {
    const chip: T = [
      "frame",
      "chip",
      {
        component: true,
        layout: "row",
        w: 80,
        h: 30,
        fills: solid("#3358F0"),
        axes: { size: ["big", "small"] },
        variants: { "size=small": { w: 40, fills: solid("#FF0000") } },
      },
      [],
    ];
    const doc = build([
      chip,
      ...page({ "o:promo:visible": true, "o:promo:variant": { size: "small" } }, [
        ["instance", "promo", { component: "chip", visible: false }],
      ]),
    ]);
    const html = await render(gen(doc, "landing", true).files, "Landing");
    expect(shownMarks(html, 1200)).not.toContain("promo");
    expect(shownAt(html, 390).find((e) => e.mark === "promo")?.classes).toContain("bg-[#FF0000]");
    const klein = evaluate(doc, "mobile" as Id, 0, fakeEnv).layers.find((l) => l.addr === "mobile/promo");
    expect(klein?.style.fills[0]).toMatchObject({ color: "#FF0000FF" });
  }, 60_000);

  test("each breakpoint's copy passes what its overridden layer is at that breakpoint", async () => {
    const bar: T = [
      "frame",
      "nav",
      { component: true, w: 1200, h: 64, layout: "row", ...widths({ "o:mark:strokes": solid("#0000FF") }) },
      [
        [
          "rect",
          "mark",
          { w: 20, h: 20, fills: solid("#EEEEEE"), strokes: solid("#FF0000"), strokeWidth: 1 },
        ],
      ],
    ];
    const doc = build([
      bar,
      ...page({ "o:bar:variant": { width: "390" } }, [
        ["instance", "bar", { component: "nav", "o:mark:strokeWidth": 4 }],
      ]),
    ]);
    const html = await render(gen(doc, "landing", true).files, "Landing");
    const mark = (w: number) => shownAt(html, w).find((e) => e.mark === "bar/mark")?.classes;
    expect(mark(1200)).toEqual(expect.arrayContaining(["outline-[4px]", "outline-[#FF0000]"]));
    expect(mark(390)).toEqual(expect.arrayContaining(["outline-[4px]", "outline-[#0000FF]"]));
    const klein = evaluate(doc, "mobile" as Id, 0, fakeEnv).layers.find((l) => l.addr === "mobile/bar/mark");
    expect(klein?.style).toMatchObject({ strokes: [{ color: "#0000FFFF" }], strokeWidth: 4 });
  }, 60_000);

  test("a component made in the page, whose layer a breakpoint changes, says code draws that as at the widest", () => {
    const doc = build(
      page({ "o:title:fills": solid("#FF0000"), "o:card:w": 300 }, [
        [
          "frame",
          "card",
          { component: true, w: 600, h: 100, layout: "row" },
          [["text", "title", { content: "Hello", fills: solid("#000000") }]],
        ],
      ]),
    );
    expect(gen(doc, "landing").warnings).toContain(
      '"landing" changes "card" at 390 px beyond its variant, place and size; code draws those changes as at the widest breakpoint',
    );
  });
});

describe("a layer an instance overrides: that instance wins in every state, and the others follow the component", () => {
  const solid = (color: string) => [{ kind: "solid", color }];
  const doc = build([
    [
      "frame",
      "f",
      { w: 600, h: 100, layout: "row" },
      [
        [
          "frame",
          "gicon",
          {
            component: true,
            layout: "row",
            axes: { tone: ["light", "dark"], state: ["default", "hover"] },
            variants: {
              "tone=dark": { "o:gp:fills": solid("#222222") },
              "state=hover": { "o:gp:fills": solid("#00AA00") },
            },
          },
          [["rect", "gp", { w: 24, h: 24, fills: solid("#FFFFFF") }]],
        ],
        ["instance", "red", { component: "gicon", "o:gp:fills": solid("#FF0000") }],
        ["instance", "plain", { component: "gicon" }],
        ["instance", "dark", { component: "gicon", variant: { tone: "dark" } }],
        [
          "instance",
          "redhover",
          { component: "gicon", variant: { state: "hover" }, "o:gp:fills": solid("#FF0000") },
        ],
        [
          "instance",
          "outlined",
          { component: "gicon", "o:gp:strokes": solid("#0000FF"), "o:gp:strokeWidth": 2 },
        ],
      ],
    ],
  ]);
  /** The class attribute of the element marked `mark` in rendered HTML. */
  const classOf = (html: string, mark: string) =>
    new RegExp(`<[a-z]+ [^>]*class="([^"]*)"[^>]*data-klein="${mark}"`).exec(html)?.[1]?.split(" ") ?? [];

  test("Klein draws an instance's own fill over the hover's", () => {
    const fill = (addr: string) =>
      evaluate(doc, "f" as Id, 0, fakeEnv).layers.find((l) => l.addr === addr)?.style.fills[0];
    expect(fill("redhover/gp")).toMatchObject({ color: "#FF0000FF" });
    expect(fill("dark/gp")).toMatchObject({ color: "#222222FF" });
  });

  test("in code, the overriding instance keeps its fill; the others keep the tone's and the hover's", async () => {
    const { files, warnings } = gen(doc, "f", true);
    const html = await render(files, "F");
    expect(classOf(html, "plain/gp")).toEqual(
      expect.arrayContaining(["bg-[#FFFFFF]", "group-hover:bg-[#00AA00]"]),
    );
    expect(classOf(html, "dark/gp")).toEqual(
      expect.arrayContaining(["bg-[#222222]", "group-hover:bg-[#00AA00]"]),
    );
    expect(classOf(html, "red/gp")).toContain("bg-[#FF0000]");
    expect(classOf(html, "red/gp").filter((c) => c.startsWith("group-hover:"))).toEqual([]);
    // the outlined one passes its fill too, as the slot holds both: the hover's fill is lost for it, and said
    expect(warnings).toContain(
      '"outlined" overrides "gp", so code keeps its fills as this instance shows them, in every state',
    );
    expect(compile(files)).toBe("");
  }, 60_000);
});

describe("a layer an instance overrides, through a component or in part", () => {
  const solid = (color: string) => [{ kind: "solid", color }];

  test("a layer overridden through a nested instance keeps its variants and states in the other instances", async () => {
    const doc = build([
      [
        "frame",
        "f",
        { w: 600, h: 100, layout: "row" },
        [
          [
            "frame",
            "gicon",
            {
              component: true,
              layout: "row",
              axes: { tone: ["light", "dark"], state: ["default", "hover"] },
              variants: {
                "tone=dark": { "o:gp:fills": solid("#222222") },
                "state=hover": { "o:gp:fills": solid("#00AA00") },
              },
            },
            [["rect", "gp", { w: 24, h: 24, fills: solid("#FFFFFF") }]],
          ],
          [
            "frame",
            "bbox",
            {
              component: true,
              layout: "row",
              axes: { mode: ["light", "dark"] },
              variants: { "mode=dark": { "o:a:variant": { tone: "dark" } } },
            },
            [["instance", "a", { component: "gicon" }]],
          ],
          ["instance", "b1", { component: "bbox", "o:a/gp:fills": solid("#FF0000") }],
          ["instance", "b2", { component: "bbox" }],
          ["instance", "b3", { component: "bbox", variant: { mode: "dark" } }],
          // its own pick of the nested tone wins over the dark mode's, and makes the others' a prop passed on
          [
            "instance",
            "b4",
            { component: "bbox", variant: { mode: "dark" }, "o:a:variant": { tone: "light" } },
          ],
        ],
      ],
    ]);
    const { files } = gen(doc, "f", true);
    const html = await render(files, "F");
    const classes = (mark: string) => shownAt(html).find((e) => e.mark === mark)?.classes ?? [];
    expect(classes("b2/a/gp")).toEqual(expect.arrayContaining(["bg-[#FFFFFF]", "group-hover:bg-[#00AA00]"]));
    expect(classes("b3/a/gp")).toEqual(expect.arrayContaining(["bg-[#222222]", "group-hover:bg-[#00AA00]"]));
    expect(classes("b1/a/gp")).toContain("bg-[#FF0000]");
    expect(classes("b1/a/gp").filter((c) => c.startsWith("group-hover:"))).toEqual([]);
    const fill = (addr: string) =>
      evaluate(doc, "f" as Id, 0, fakeEnv).layers.find((l) => l.addr === addr)?.style.fills[0];
    expect(fill("b3/a/gp")).toMatchObject({ color: "#222222FF" });
    expect(fill("b4/a/gp")).toMatchObject({ color: "#FFFFFFFF" });
    expect(classes("b4/a/gp")).toContain("bg-[#FFFFFF]");
    expect(compile(files)).toBe("");
  }, 60_000);

  test("an instance that overrides only a stroke's width says the hover's stroke colour is lost for it", () => {
    const doc = build([
      [
        "frame",
        "f",
        { w: 600, h: 100, layout: "row" },
        [
          [
            "frame",
            "btn",
            {
              component: true,
              layout: "row",
              axes: { state: ["default", "hover"] },
              variants: { "state=hover": { "o:box:strokes": solid("#00AA00") } },
            },
            [
              [
                "rect",
                "box",
                { w: 24, h: 24, fills: solid("#FFFFFF"), strokes: solid("#FF0000"), strokeWidth: 1 },
              ],
            ],
          ],
          ["instance", "thick", { component: "btn", "o:box:strokeWidth": 3 }],
        ],
      ],
    ]);
    expect(gen(doc, "f", true).warnings).toContain(
      '"thick" overrides "box", so code keeps its strokes as this instance shows them, in every state',
    );
  });

  test("an instance that overrides only a nested layer's stroke width says the nested hover's colour is lost for it", () => {
    const doc = build([
      [
        "frame",
        "f",
        { w: 900, h: 100, layout: "row" },
        [
          [
            "frame",
            "gicon",
            {
              component: true,
              layout: "row",
              axes: { state: ["default", "hover"] },
              variants: { "state=hover": { "o:gp:strokes": solid("#00AA00") } },
            },
            [
              [
                "rect",
                "gp",
                { w: 24, h: 24, fills: solid("#FFFFFF"), strokes: solid("#FF00FF"), strokeWidth: 1 },
              ],
            ],
          ],
          ["frame", "bbox", { component: true, layout: "row" }, [["instance", "a", { component: "gicon" }]]],
          ["instance", "nested", { component: "bbox", "o:a/gp:strokeWidth": 3 }],
        ],
      ],
    ]);
    expect(gen(doc, "f", true).warnings).toContain(
      '"nested" overrides "gp", so code keeps its strokes as this instance shows them, in every state',
    );
  });

  test("an instance with a prototype link, or that only drops its height's binding, keeps its pressed look", async () => {
    const doc = build(
      [
        [
          "frame",
          "f",
          { w: 600, h: 100, layout: "row" },
          [
            [
              "frame",
              "btn",
              {
                component: true,
                layout: "row",
                w: 80,
                h: 30,
                fills: solid("#3358F0"),
                bind: { h: "tall" },
                axes: { state: ["default", "pressed"] },
                variants: { "state=pressed": { fills: solid("#112288") } },
              },
              [],
            ],
            [
              "instance",
              "linked",
              { component: "btn", link: { on: "click", to: "f", transition: "instant" } },
            ],
            ["instance", "loose", { component: "btn", bind: { h: null }, h: 48 }],
            ["instance", "red", { component: "btn", fills: solid("#FF0000") }],
            ["instance", "round", { component: "btn", radius: 8 }],
          ],
        ],
      ],
      [
        ["collection", "theme", { modes: ["light"] }],
        ["variable", "tall", { value: 30 }, "theme"],
      ],
    );
    const { files, warnings } = gen(doc, "f", true);
    const html = await render(files, "F");
    const cls = (m: string) => shownAt(html).find((e) => e.mark === m)?.classes ?? [];
    for (const m of ["linked", "loose"])
      expect(cls(m)).toEqual(expect.arrayContaining(["bg-[#3358F0]", "active:bg-[#112288]"]));
    expect(cls("red")).toContain("bg-[#FF0000]");
    expect(warnings.filter((w) => /linked|loose/.test(w))).toEqual([]);
    // one that overrides its own corners passes the whole slot, its fill as it shows it in every state, and says so
    expect(warnings).toContain(
      '"round" overrides its own look, so code keeps its fills as this instance shows them, in every state',
    );
  });

  test("a nested layer a component passes on carries every group the slot it reaches replaces", async () => {
    const doc = build([
      [
        "frame",
        "f",
        { w: 900, h: 200, layout: "row" },
        [
          [
            "frame",
            "button",
            { component: true, layout: "row", padding: [14, 24, 14, 24], fills: solid("#3358F0") },
            [["text", "label", { content: "Go" }]],
          ],
          [
            "frame",
            "card",
            { component: true, layout: "column", w: 200 },
            [["instance", "cta", { component: "button" }]],
          ],
          ["instance", "big", { component: "button", padding: [16, 24, 16, 24] }],
          ["instance", "plain", { component: "card", "o:cta:fills": solid("#FFFFFF") }],
        ],
      ],
    ]);
    const html = await render(gen(doc, "f", true).files, "F");
    const cta = shownAt(html).find((e) => e.mark === "plain/cta")?.classes ?? [];
    // the button's slot holds its padding too, which the big one overrides: the card's white one keeps its own
    expect(cta).toEqual(expect.arrayContaining(["bg-[#FFFFFF]", "py-[14px]", "px-[24px]"]));
  });

  test("an instance that takes away strokes on some sides draws none, where they are inset shadows", async () => {
    const doc = build([
      [
        "frame",
        "f",
        { w: 600, h: 200, layout: "column" },
        [
          [
            "frame",
            "row",
            {
              component: true,
              layout: "row",
              w: 300,
              h: 64,
              strokes: solid("#E1E8DE"),
              strokeWidths: [1, 0, 0, 0],
            },
            [],
          ],
          ["instance", "top", { component: "row" }],
          ["instance", "bare", { component: "row", strokes: [] }],
        ],
      ],
    ]);
    const html = await render(gen(doc, "f", true).files, "F");
    const shadows = (m: string) =>
      (shownAt(html).find((e) => e.mark === m)?.classes ?? []).filter((c) => c.startsWith("shadow-"));
    expect(shadows("top")).toEqual(["shadow-[inset_0_1px_0_0_#E1E8DE]"]);
    expect(shadows("bare")).toEqual([]);
  });

  const theme = (
    ...vars: [string, unknown][]
  ): [Node["kind"], string, Record<string, unknown>, string?][] => [
    ["collection", "theme", { modes: ["light"] }],
    ...vars.map(([id, value]): [Node["kind"], string, Record<string, unknown>, string] => [
      "variable",
      id,
      { value },
      "theme",
    ]),
  ];

  test("an instance that drops every binding draws the component's own values, not its variables", async () => {
    const doc = build(
      [
        [
          "frame",
          "f",
          { w: 600, h: 200, layout: "row", gap: 8 },
          [
            [
              "frame",
              "card",
              {
                component: true,
                layout: "row",
                w: 80,
                h: 40,
                fills: solid("#FF0000"),
                radius: 4,
                bind: { "fills[0].color": "ink", radius: "r" },
              },
              [["rect", "dot", { w: 20, h: 20, fills: solid("#00FF00"), bind: { "fills[0].color": "ink" } }]],
            ],
            ["instance", "a", { component: "card", bind: {} }],
            ["instance", "b", { component: "card", "o:dot:bind": {} }],
          ],
        ],
      ],
      theme(["ink", "#111111"], ["r", 12]),
    );
    const html = await render(gen(doc, "f", true).files, "F");
    const cls = (m: string) => shownAt(html).find((e) => e.mark === m)?.classes ?? [];
    expect(cls("a")).toEqual(expect.arrayContaining(["bg-[#FF0000]", "rounded-[4px]"]));
    expect(cls("b/dot")).toContain("bg-[#00FF00]");
  });

  test("an instance that binds part of a property says a state's change to the rest of it is lost", () => {
    const doc = build(
      [
        [
          "frame",
          "f",
          { w: 600, h: 100, layout: "row" },
          [
            [
              "frame",
              "btn",
              {
                component: true,
                layout: "row",
                w: 80,
                h: 30,
                padding: [2, 2, 2, 2],
                axes: { state: ["default", "hover"] },
                variants: { "state=hover": { padding: [10, 2, 10, 2] } },
              },
              [],
            ],
            ["instance", "a", { component: "btn", bind: { "padding[1]": "sp" } }],
          ],
        ],
      ],
      theme(["sp", 6]),
    );
    expect(gen(doc, "f", true).warnings).toContain(
      '"a" overrides its own look, so code keeps its padding as this instance shows them, in every state',
    );
  });

  test("a state that rebinds a fill is lost for an instance that passes the fill, and kept for one that binds it", () => {
    const doc = build(
      [
        [
          "frame",
          "f",
          { w: 600, h: 100, layout: "row" },
          [
            [
              "frame",
              "btn",
              {
                component: true,
                layout: "row",
                w: 80,
                h: 30,
                fills: solid("#3358F0"),
                radius: 2,
                axes: { state: ["default", "hover"] },
                variants: { "state=hover": { bind: { "fills[0].color": "ink2" } } },
              },
              [],
            ],
            ["instance", "a", { component: "btn", bind: { radius: "r" } }],
            ["instance", "b", { component: "btn", bind: { "fills[0].color": "ink" } }],
          ],
        ],
      ],
      theme(["ink", "#111111"], ["ink2", "#22AA22"], ["r", 12]),
    );
    // the slot holds the fill, which b binds, so a passes its own fill in every state
    expect(gen(doc, "f", true).warnings.filter((w) => w.includes("keeps"))).toEqual([
      '"a" overrides its own look, so code keeps its fills as this instance shows them, in every state',
    ]);
  });

  test("a nested layer's lost state is found in the variant an instance around it picks", () => {
    const doc = build([
      [
        "frame",
        "f",
        { w: 900, h: 300, layout: "row", gap: 8 },
        [
          [
            "frame",
            "inner",
            {
              component: true,
              layout: "row",
              w: 60,
              h: 40,
              axes: { tone: ["a", "b"], state: ["default", "hover"] },
              variants: { "tone=b,state=hover": { "o:dot:opacity": 0.3 } },
            },
            [["rect", "dot", { w: 20, h: 20, fills: solid("#FF0000") }]],
          ],
          [
            "frame",
            "mid",
            { component: true, layout: "row", w: 70, h: 50 },
            [["instance", "m1", { component: "inner", variant: { tone: "a" } }]],
          ],
          [
            "instance",
            "X",
            { component: "mid", "o:m1:variant": { tone: "b" }, "o:m1/dot:fills": solid("#0000FF") },
          ],
          ["instance", "Y", { component: "mid", "o:m1/dot:opacity": 0.8 }],
        ],
      ],
    ]);
    expect(gen(doc, "f", true).warnings).toContain(
      '"X" overrides "dot", so code keeps its opacity as this instance shows them, in every state',
    );
  });
});
