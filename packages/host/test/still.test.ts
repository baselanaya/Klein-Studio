import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Doc, Id, Kind, Node } from "@klein/core";
import { assetStore, check, renderStill } from "../src/index.ts";

type T = [kind: Kind, id: string, props?: Record<string, unknown>, children?: T[]];
/** A document with one page `p1` holding the given trees. */
function docOf(...top: T[]): Doc {
  const nodes = new Map<Id, Node>();
  const add = (list: T[], parent: Id | null) => {
    list.forEach(([kind, id, props = {}, children = []], i) => {
      nodes.set(id as Id, { id: id as Id, kind, name: id, parent, order: `a${i}`, props });
      add(children, id as Id);
    });
  };
  add([["document", "doc", {}, [["page", "p1", {}, top]]]], null);
  return { version: 1, root: "doc" as Id, nodes };
}
const size = (png: Uint8Array) => {
  const view = new DataView(png.buffer, png.byteOffset);
  return [view.getUint32(16), view.getUint32(20)];
};
const red = [{ kind: "solid", color: "#FF0000" }];
const assetsDir = join(mkdtempSync(join(tmpdir(), "klein-still-")), "doc.klein.assets");
const still = (doc: Doc, target: string, format: "png" | "svg" = "png", scale = 1) =>
  renderStill(doc, target as Id, { assetsDir, format, scale });

test("a frame renders to a PNG of its size, and to SVG", async () => {
  const doc = docOf(["frame", "f", { w: 20, h: 10, fills: red }, [["text", "t", { content: "Hi" }]]]);
  const png = (await still(doc, "f")) as Uint8Array;
  expect(size(png)).toEqual([20, 10]);
  expect(size((await still(doc, "f", "png", 3)) as Uint8Array)).toEqual([60, 30]);
  expect(Buffer.from((await still(doc, "f")) as Uint8Array).equals(Buffer.from(png))).toBe(true);
  const svg = (await still(doc, "f", "svg")) as string;
  expect(svg).toMatch(/^<svg /);
  expect(svg).toContain("<tspan");
});

test("an image fill comes from the asset store and changes the picture", async () => {
  const picture = (await still(docOf(["rect", "r", { w: 8, h: 8, fills: red }]), "r")) as Uint8Array;
  const doc = (asset: string) => docOf(["image", "i", { w: 16, h: 16, asset }]);
  const missing = "c".repeat(64);
  const without = (await still(doc(missing), "i")) as Uint8Array;
  expect((await check(doc(missing), "i" as Id, assetsDir)).map((i) => i.code)).toEqual(["missing-asset"]);
  const hash = assetStore(assetsDir).add(picture);
  const withImage = (await still(doc(hash), "i")) as Uint8Array;
  expect(Buffer.from(withImage).equals(Buffer.from(without))).toBe(false);
  expect(await check(doc(hash), "i" as Id, assetsDir)).toEqual([]);
  expect((await still(doc(hash), "i", "svg")) as string).toContain('<image href="data:image/png;base64,');
  // an image that hugs takes the asset's size
  const hug = docOf(["image", "i", { w: "hug", h: "hug", asset: hash }]);
  expect(size((await still(hug, "i")) as Uint8Array)).toEqual([8, 8]);
});

test("what cannot or should not be drawn is refused with a plain message", async () => {
  await expect(still(docOf(["frame", "f", { w: 1e9, h: 10 }]), "f")).rejects.toThrow(/16384/);
  await expect(still(docOf(["frame", "f", { w: 9000, h: 10 }]), "f", "png", 2)).rejects.toThrow(/16384/);
  await expect(still(docOf(), "p1")).rejects.toThrow(/nothing to draw/);
  await expect(still(docOf(["frame", "f", { w: 0, h: 10 }]), "f", "svg")).rejects.toThrow(/nothing to draw/);
  await expect(still(docOf(), "nope")).rejects.toThrow(/"nope"/);
  await expect(still(docOf(["rect", "r"]), "r", "png", 0)).rejects.toThrow(/scale/);
});

test("check lints with real text measurement", async () => {
  const doc = docOf([
    "frame",
    "f",
    { w: 100, h: 40 },
    [["text", "t", { content: "This line is far too long for its frame" }]],
  ]);
  expect((await check(doc, "f" as Id, assetsDir)).map((i) => [i.id, i.code])).toEqual([["t", "overflow"]]);
});
