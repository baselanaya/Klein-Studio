import { CHILD_KINDS, DEFAULTS, isId, isTempRef, PROPS, validateProps } from "../src/schema.ts";
import type { Kind } from "../src/types.ts";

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
    // no default: an asset (absent means none), what a block must say for itself, a device's screen
    const none = [
      "asset",
      ...(kind === "block" ? ["target", "prop", "from", "to"] : []),
      ...(kind === "device" ? ["screen"] : []),
    ];
    const named = Object.keys(PROPS[kind].shape).filter((k) => !none.includes(k));
    expect(Object.keys(DEFAULTS[kind]).sort()).toEqual(named.sort());
    expect(validateProps(kind, DEFAULTS[kind]).ok).toBe(true);
  }
});

test("child kinds", () => {
  expect(CHILD_KINDS.document).toEqual(["page", "scene"]);
  expect(CHILD_KINDS.scene).toEqual([...CHILD_KINDS.page, "block", "stage"]);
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
