import {
  type AnyProps,
  CHILD_KINDS,
  DEFAULTS,
  isId,
  isTempRef,
  PROPS,
  propOf,
  propsOf,
  validateProps,
} from "../src/schema.ts";
import type { Kind, Node } from "../src/types.ts";

test("frame props validate and unknown keys are rejected", () => {
  expect(validateProps("frame", { w: 390, layout: "column", gap: 12 }).ok).toBe(true);
  const bad = validateProps("frame", { "padding-left": 4 });
  expect(bad.ok).toBe(false);
  if (!bad.ok) expect(bad.issues[0]).toMatchObject({ path: "padding-left", code: "unknown-prop" });
});

test("bad values are reported with the path of the value", () => {
  const bad = validateProps("rect", { w: -1, fills: [{ kind: "solid", color: "red" }] });
  expect(bad.ok).toBe(false);
  if (!bad.ok)
    expect(bad.issues.map((i) => [i.path, i.code])).toEqual([
      ["w", "bad-value"],
      ["fills[0].color", "bad-value"],
    ]);
  expect(validateProps("text", { size: 0 }).ok).toBe(false);
  expect(validateProps("frame", { w: "hug", h: "fill", padding: [1, 2, 3, 4] }).ok).toBe(true);
  expect(
    validateProps("rect", {
      fills: [
        { kind: "solid", color: "#ff0000" },
        { kind: "solid", color: "#FF000080" },
      ],
    }).ok,
  ).toBe(true);
});

test("prototype keys are rejected and nothing is polluted", () => {
  expect(validateProps("rect", JSON.parse('{"__proto__":{"x":1}}')).ok).toBe(false);
  expect(validateProps("rect", { constructor: 1 }).ok).toBe(false);
  expect(validateProps("rect", { toString: 1 }).ok).toBe(false);
  expect(({} as Record<string, unknown>).x).toBeUndefined();
});

test("props must be a plain object of defined values", () => {
  for (const bad of [null, [], "x", 1, new Date(), { x: undefined }])
    expect(validateProps("rect", bad).ok).toBe(false);
});

test("validation never adds or changes anything", () => {
  const props = { x: 1 };
  validateProps("frame", props);
  expect(props).toEqual({ x: 1 });
  expect(Object.keys(props)).toEqual(["x"]);
});

test("defaults cover exactly the schema and are valid", () => {
  for (const kind of Object.keys(PROPS) as Kind[]) {
    // no default: an asset (absent means none), what a block must say for itself, a device's screen and scroll (absent: the middle)
    // nor a binding, an instance (its component's values), a variable (its value is its own)
    const none = [
      "asset",
      "bind",
      // references and limits with no default: absent means none
      "inSlot",
      "link", // absent: no prototype link
      "intended", // absent: every issue is reported
      "minW",
      "maxW",
      "minH",
      "maxH",
      "strokeWidths",
      "effectStyle",
      "textStyle",
      "mode",
      "axes",
      "variants",
      "properties",
      ...(kind === "page" ? ["background"] : []),
      ...(kind === "document" ? ["brand", "code"] : []),
      "reducedMotion",
      ...(kind === "style" ? Object.keys(PROPS[kind].shape) : []),
      ...(kind === "instance" || kind === "variable" ? Object.keys(PROPS[kind].shape) : []),
      ...(kind === "block" ? ["target", "prop", "from", "to", "through", "orbit"] : []),
      ...(kind === "device" ? ["screen", "scroll"] : []),
      ...(kind === "audio" || kind === "video" ? ["out"] : []),
      ...(kind === "font" ? ["family"] : []),
      ...(kind === "comment" ? ["on", "author", "t"] : []), // absent t: about no moment
    ];
    const named = Object.keys(PROPS[kind].shape).filter((k) => !none.includes(k));
    expect(Object.keys(DEFAULTS[kind]).sort()).toEqual(named.sort());
    expect(validateProps(kind, DEFAULTS[kind]).ok).toBe(true);
  }
});

test("child kinds", () => {
  expect(CHILD_KINDS.document).toEqual([
    "page",
    "scene",
    "variable",
    "collection",
    "style",
    "font",
    "comment",
  ]);
  expect(CHILD_KINDS.scene).toEqual([...CHILD_KINDS.page, "block", "audio", "video", "stage"]);
  expect(CHILD_KINDS.audio).toEqual([]);
  expect(CHILD_KINDS.stage).toEqual(["camera", "device"]);
  expect(CHILD_KINDS.block).toEqual([]);
  expect(CHILD_KINDS.page).toContain("frame");
  expect(CHILD_KINDS.text).toEqual([]);
});

test("id and ref syntax", () => {
  expect(isId("n_4kq2")).toBe(true);
  expect(isId("__proto__")).toBe(false);
  expect(isId("a".repeat(33))).toBe(false);
  expect(isTempRef("$card")).toBe(true);
  expect(isTempRef("card")).toBe(false);
  expect(isTempRef("$__proto__")).toBe(false);
});

const codes = (kind: Kind, props: unknown) => {
  const r = validateProps(kind, props);
  return r.ok ? [] : r.issues.map((i) => [i.path, i.code]);
};
const stops = [
  { at: 0, color: "#ff0000" },
  { at: 1, color: "#0000ff" },
];
const hash = "a".repeat(64);

test("the remaining static kinds have their own props and no one else's", () => {
  expect(codes("ellipse", { w: 10, fills: [], strokes: [{ kind: "solid", color: "#000000" }] })).toEqual([]);
  expect(codes("ellipse", { radius: 4 })).toEqual([["radius", "unknown-prop"]]);
  expect(codes("line", { w: 40, strokeWidth: 2 })).toEqual([]);
  expect(codes("path", { d: "M0 0 L10 10 C1,2 3,4 5e-1,6 Z" })).toEqual([]);
  expect(codes("image", { asset: hash, fit: "contain", radius: 8 })).toEqual([]);
  expect(codes("group", { x: 4, rotation: 45, opacity: 0.5 })).toEqual([]);
  expect(codes("group", { w: 10 })).toEqual([["w", "unknown-prop"]]);
  expect(codes("text", { font: "Commit Mono", align: "center", lineHeight: 1.5 })).toEqual([]);
  expect(codes("text", { strokes: [] })).toEqual([["strokes", "unknown-prop"]]);
  expect(codes("frame", { mainAlign: "space-between", crossAlign: "end" })).toEqual([]);
  expect(codes("frame", { crossAlign: "stretch" })).toEqual([["crossAlign", "bad-value"]]);
});

test("paints: gradients, image fills, shadows and blur", () => {
  const fills = [
    { kind: "linear", from: [0, 0], to: [1, 1], stops },
    { kind: "radial", center: [0.5, 0.5], radius: 0.5, stops },
    { kind: "image", asset: hash, fit: "cover" },
  ];
  expect(codes("rect", { fills, blur: 4, shadows: [{ x: 0, y: 4, blur: 12, color: "#00000040" }] })).toEqual(
    [],
  );
  expect(codes("rect", { fills: [{ kind: "linear", from: [0, 0], to: [1, 0], stops: [stops[0]] }] })).toEqual(
    [["fills[0].stops", "bad-value"]],
  );
  expect(codes("rect", { shadows: [{ x: 0, y: 0, blur: -1, color: "#000000" }] })).toEqual([
    ["shadows[0].blur", "bad-value"],
  ]);
});

test("an asset is named only by its hash, and path data is only path data", () => {
  expect(codes("image", { asset: "../../etc/passwd" })).toEqual([["asset", "bad-value"]]);
  expect(codes("image", { asset: hash.toUpperCase() })).toEqual([["asset", "bad-value"]]);
  expect(codes("rect", { fills: [{ kind: "image", asset: "../x.png", fit: "cover" }] })).toEqual([
    ["fills[0].asset", "bad-value"],
  ]);
  expect(codes("path", { d: "M0 0<script>" })).toEqual([["d", "bad-value"]]);
  expect(codes("path", { d: "0 ".repeat(50_001) })).toEqual([["d", "bad-value"]]);
});

test("text hugs by default and is visible; groups and frames hold every design kind", () => {
  expect(DEFAULTS.text).toMatchObject({ w: "hug", h: "hug", fills: [{ kind: "solid", color: "#000000" }] });
  expect(DEFAULTS.rect).toMatchObject({ w: 100, h: 100 });
  expect(DEFAULTS.line).toMatchObject({ h: 0 });
  expect(CHILD_KINDS.group).toContain("text");
  expect(CHILD_KINDS.frame).toEqual(CHILD_KINDS.page);
  expect(CHILD_KINDS.frame).toContain("group");
  expect(CHILD_KINDS.rect).toEqual([]);
  for (const kind of Object.keys(PROPS) as Kind[]) expect(codes(kind, DEFAULTS[kind]), kind).toEqual([]); // every default is a valid value
});

describe("components, instances and variables (M9)", () => {
  const paint = [{ kind: "solid", color: "#5B7CFF" }];
  test("a frame may be a component; an instance takes every frame property and names its component", () => {
    expect(validateProps("frame", { component: true }).ok).toBe(true);
    expect(
      validateProps("instance", { component: "c1", x: 4, w: "fill", fills: paint, layout: "row" }).ok,
    ).toBe(true);
    expect(validateProps("instance", { component: 3 }).ok).toBe(false);
  });
  test("a variable holds a colour, a number, a string or an alias, per mode", () => {
    expect(validateProps("variable", { value: "#5B7CFF" }).ok).toBe(true);
    expect(validateProps("variable", { value: 12 }).ok).toBe(true);
    expect(validateProps("variable", { value: "Get started" }).ok).toBe(true); // a string (M12)
    expect(validateProps("variable", { value: { alias: "v2" } }).ok).toBe(true);
    expect(
      validateProps("variable", { value: "#111111", values: { dark: "#EEEEEE", dim: { alias: "v3" } } }).ok,
    ).toBe(true);
    expect(validateProps("variable", { value: [1] }).ok).toBe(false);
    expect(validateProps("variable", { value: { alias: "V 2" } }).ok).toBe(false);
    expect(validateProps("variable", { values: { "dark mode!": "#000000" } }).ok).toBe(false);
  });
  test("bind maps a property path to a variable id", () => {
    expect(
      validateProps("rect", { bind: { "fills[0].color": "v1", radius: "v2", "padding[1]": "v3" } }).ok,
    ).toBe(true);
    expect(validateProps("text", { bind: { "fills[0].color": "v1" } }).ok).toBe(true);
    for (const bind of [{ "fills[0].colour": "v1" }, { radius: "V 1" }, { "fills.color": "v1" }])
      expect(validateProps("rect", { bind }).ok).toBe(false);
    expect(validateProps("rect", { bind: JSON.parse('{"__proto__": "v1"}') }).ok).toBe(false);
  });
  test("override keys are o:<path>:<prop>, with a value that fits that prop", () => {
    expect(
      validateProps("instance", { "o:c2:fills": paint, "o:j/d1:content": "Hi", "o:c3:bind": {} }).ok,
    ).toBe(true);
    for (const props of [
      { "o:c2:fills": 3 },
      { "o:C2:x": 1 },
      { "o::x": 1 },
      { "o:c2:nope": 1 },
      { "o:c2/:x": 1 },
    ])
      expect(validateProps("instance", props).ok, JSON.stringify(props)).toBe(false);
    expect(validateProps("frame", { "o:c2:x": 1 }).ok).toBe(false);
  });
  test("where they live", () => {
    expect(CHILD_KINDS.document).toContain("variable");
    for (const k of ["page", "frame", "group", "scene"] as const)
      expect(CHILD_KINDS[k]).toContain("instance");
    expect(CHILD_KINDS.instance).toEqual(CHILD_KINDS.frame); // slot children (M12)
    expect(CHILD_KINDS.variable).toEqual([]);
    expect(DEFAULTS.frame.component).toBe(false);
  });
});

describe("design system and layout (M12)", () => {
  test("variants: named axes, layers keyed axis=value, an instance picks values", () => {
    expect(
      codes("frame", {
        component: true,
        axes: { style: ["primary", "ghost"], size: ["md", "sm"], state: ["default", "hover"] },
        variants: {
          "style=ghost": { fills: [], "o:label:fills": [{ kind: "solid", color: "#5B7CFF" }] },
          "size=sm": { padding: [4, 8, 4, 8], "o:label:size": 12 },
          "style=ghost,size=sm": { radius: 4 },
        },
      }),
    ).toEqual([]);
    expect(codes("instance", { component: "c1", variant: { style: "ghost", size: "sm" } })).toEqual([]);
    expect(codes("frame", { variants: { "style ghost": {} } })).toEqual([
      ["variants.style ghost", "bad-value"],
    ]);
    expect(codes("frame", { variants: { "size=sm": { size: 3 } } })).toEqual([
      ["variants.size=sm.size", "unknown-prop"],
    ]);
    expect(codes("frame", { variants: { "size=sm": { "o:t:fills": 3 } } })).toEqual([
      ["variants.size=sm.o:t:fills", "bad-value"],
    ]);
    expect(codes("frame", { variants: { "size=sm": { component: "x" } } })).toEqual([
      ["variants.size=sm.component", "bad-value"],
    ]);
    expect(codes("frame", { axes: { Size: ["a"] } })).toEqual([["axes.Size", "bad-value"]]);
    expect(codes("frame", { axes: { size: [] } })).toEqual([["axes.size", "bad-value"]]);
    expect(codes("instance", { variant: { size: "s m" } })).toEqual([["variant.size", "bad-value"]]);
  });
  test("component properties: text, boolean and instance swap, and their values on instances", () => {
    expect(
      codes("frame", {
        properties: {
          label: { type: "text", node: "t1" },
          icon: { type: "boolean", node: "i1" },
          glyph: { type: "swap", node: "g1/x" },
        },
      }),
    ).toEqual([]);
    expect(codes("frame", { properties: { label: { type: "colour", node: "t1" } } })).toEqual([
      ["properties.label.type", "bad-value"],
    ]);
    expect(codes("instance", { properties: { label: "Buy", icon: false, glyph: "c_star" } })).toEqual([]);
    expect(codes("instance", { properties: { label: 3 } })).toEqual([["properties.label", "bad-value"]]);
  });
  test("slots, modes, collections and styles", () => {
    expect(codes("frame", { slot: true, mode: "dark" })).toEqual([]);
    expect(codes("rect", { inSlot: "body" })).toEqual([]);
    expect(codes("frame", { mode: "dark mode" })).toEqual([["mode", "bad-value"]]);
    expect(codes("collection", { modes: ["light", "dark"] })).toEqual([]);
    expect(codes("collection", { modes: ["light", "light"] })).toEqual([["modes", "bad-value"]]);
    expect(
      codes("style", { size: 32, weight: 700, lineHeight: 1.2, letterSpacing: -0.5, shadows: [] }),
    ).toEqual([]);
    expect(codes("text", { textStyle: "s1" })).toEqual([]);
    expect(codes("rect", { effectStyle: "s2" })).toEqual([]);
    expect(CHILD_KINDS.collection).toEqual(["variable"]);
    expect(CHILD_KINDS.document).toContain("style");
  });
  test("text runs and letter spacing", () => {
    expect(
      codes("text", {
        letterSpacing: 1.5,
        runs: [
          { start: 0, end: 4, weight: 700, color: "#FF0000", link: "https://example.com", underline: true },
        ],
      }),
    ).toEqual([]);
    expect(codes("text", { runs: [{ start: 0, end: 2, link: "javascript:alert(1)" }] })).toEqual([
      ["runs[0].link", "bad-value"],
    ]);
    expect(codes("text", { runs: [{ start: 0, end: 2, colour: "#FF0000" }] })).toEqual([
      ["runs[0]", "bad-value"],
    ]);
  });
  test("layout primitives", () => {
    expect(
      codes("frame", {
        wrap: true,
        gap: -8,
        crossAlign: "baseline",
        minW: 10,
        maxW: 400,
        minH: 0,
        maxH: 900,
      }),
    ).toEqual([]);
    expect(codes("rect", { absolute: true, constraints: { h: "right", v: "center" } })).toEqual([]);
    expect(codes("rect", { constraints: { h: "top" } })).toEqual([["constraints.h", "bad-value"]]);
    expect(codes("rect", { strokeWidths: [1, 0, 1, 0], strokeCap: "round", strokeDash: [4, 2] })).toEqual([]);
    expect(codes("rect", { strokeDash: [-1] })).toEqual([["strokeDash[0]", "bad-value"]]);
    expect(codes("page", { background: "#101014" })).toEqual([]);
    expect(codes("scene", { reducedMotion: "s2" })).toEqual([]);
  });
  test("bind paths reach gradient stops", () => {
    expect(
      codes("rect", {
        bind: { "fills[0].stops[1].color": "v1", opacity: "v2", strokeWidth: "v3", "shadows[0].color": "v4" },
      }),
    ).toEqual([]);
  });
});

describe("vector and interchange (M13)", () => {
  test("blend modes, masks, joins, fill rules and italic", () => {
    expect(validateProps("rect", { blend: "multiply", mask: true, strokeJoin: "round" }).ok).toBe(true);
    expect(
      validateProps("text", { blend: "screen", italic: true, runs: [{ start: 0, end: 2, italic: true }] }).ok,
    ).toBe(true);
    expect(validateProps("path", { fillRule: "evenodd", mask: true }).ok).toBe(true);
    expect(validateProps("rect", { blend: "plus-lighter" }).ok).toBe(false);
    expect(validateProps("rect", { fillRule: "evenodd" }).ok).toBe(false); // only paths have a fill rule
    expect(validateProps("frame", { mask: true }).ok).toBe(false);
  });

  test("a font lives under the document and names its file by hash", () => {
    expect(CHILD_KINDS.document).toContain("font");
    const hash = "a".repeat(64);
    expect(
      validateProps("font", {
        family: "Brand Sans",
        weight: 700,
        italic: false,
        asset: hash,
        licence: "OFL-1.1",
      }).ok,
    ).toBe(true);
    expect(validateProps("font", { family: "x</style>" }).ok).toBe(false);
    expect(validateProps("font", { asset: "../fonts/a.ttf" }).ok).toBe(false);
    expect(validateProps("font", { licence: "x".repeat(201) }).ok).toBe(false);
  });
});

test("intended: the lint codes a drawn node is meant to have, once each (M19)", () => {
  expect(codes("rect", { intended: ["overflow", "contrast"] })).toEqual([]);
  expect(codes("text", { intended: ["overlap", "clipped-text", "small-text"] })).toEqual([]);
  expect(codes("frame", { intended: ["spacer", "target-size"] })).toEqual([]);
  expect(codes("instance", { component: "c1", "o:dot:intended": ["overflow"] })).toEqual([]);
  // what is never a design decision: a seizure risk, a font or asset that is not there, a brand rule
  for (const code of ["flashing", "missing-font", "orphan", "brand-colour", "nope"])
    expect(codes("rect", { intended: [code] })).toEqual([["intended[0]", "bad-value"]]);
  expect(codes("rect", { intended: ["overflow", "overflow"] })).toEqual([["intended", "bad-value"]]);
  expect(codes("group", { intended: ["overflow"] })).toEqual([["intended", "unknown-prop"]]);
});

test("propOf reads what propsOf holds: the default, or the node's own value over it", () => {
  for (const kind of Object.keys(PROPS) as Kind[]) {
    const own = Object.fromEntries(Object.keys(PROPS[kind].shape).map((key) => [key, `own ${key}`]));
    for (const props of [{}, own]) {
      const node = { id: "n", kind, parent: null, order: "a0", props } as unknown as Node;
      const all = propsOf(node);
      for (const key of ["visible", "layout", "absolute", "mask", ...Object.keys(all)] as (keyof AnyProps)[])
        expect(propOf(node, key), `${kind}.${key}`).toBe(all[key]);
    }
  }
});
