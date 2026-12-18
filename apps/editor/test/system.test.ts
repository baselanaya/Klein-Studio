import { type Doc, type Id, type Node, parse } from "@klein/core";
import { expect, test } from "vitest";
import { componentOf, propertyName, variantAddr, variantKey, variantProps } from "../src/system.ts";

const n = (id: string, parent: string | null, kind: string, props: Record<string, unknown> = {}) => ({
  id,
  kind,
  name: id,
  parent,
  order: "a0",
  props,
});
const doc = ((): Doc => {
  const r = parse({
    format: "klein",
    version: 2,
    root: "doc",
    nodes: [
      n("doc", null, "document"),
      n("p1", "doc", "page"),
      n("btn", "p1", "frame", {
        component: true,
        axes: { size: ["md", "sm"], style: ["primary", "ghost"] },
        variants: { "size=sm": { h: 32, "o:label:size": 12 } },
      }),
      n("label", "btn", "text"),
      n("inst", "p1", "instance", { component: "btn" }),
      n("kid", "inst", "rect"),
    ],
  });
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  return r.doc;
})();
const btn = doc.nodes.get("btn" as Id) as Node;

test("a node's component: itself, or the one around it, never through an instance", () => {
  expect(componentOf(doc, "label" as Id)?.id).toBe("btn");
  expect(componentOf(doc, "btn" as Id)?.id).toBe("btn");
  expect(componentOf(doc, "kid" as Id)).toBeUndefined();
});

test("the variant key names only the axes off their base, in axis order", () => {
  const axes = btn.props.axes as Record<string, string[]>;
  expect(variantKey(axes, { size: "md", style: "primary" })).toBe("");
  expect(variantKey(axes, { style: "ghost", size: "sm" })).toBe("size=sm,style=ghost");
  expect(variantKey(axes, { size: "xl" })).toBe(""); // not a value of the axis
});

test("edits go to the variant address of the component and of the nodes in it, and nowhere else", () => {
  expect(variantAddr(doc, btn, "size=sm", "btn")).toBe("btn@size=sm");
  expect(variantAddr(doc, btn, "size=sm", "label")).toBe("btn@size=sm/label");
  expect(variantAddr(doc, btn, "size=sm", "inst")).toBe("inst");
  expect(variantAddr(doc, btn, "", "label")).toBe("label");
});

test("a variant's props for the component and for a node inside it", () => {
  expect(variantProps(btn, "size=sm", "btn")).toEqual({ h: 32 });
  expect(variantProps(btn, "size=sm", "label")).toEqual({ size: 12 });
  expect(variantProps(btn, "style=ghost", "label")).toEqual({});
});

test("a property name from a layer name", () => {
  expect(propertyName("Main label")).toBe("mainLabel");
  expect(propertyName("2 icons")).toBe("p2Icons");
  expect(propertyName("Label", ["label"])).toBe("label2");
});
