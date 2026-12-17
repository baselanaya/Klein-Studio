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
    expect(Object.keys(DEFAULTS[kind]).sort()).toEqual(Object.keys(PROPS[kind].shape).sort());
    expect(validateProps(kind, DEFAULTS[kind]).ok).toBe(true);
  }
});

test("child kinds", () => {
  expect(CHILD_KINDS.document).toEqual(["page"]);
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
