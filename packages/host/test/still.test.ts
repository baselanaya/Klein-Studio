import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Doc, Id, Kind, Node } from "@klein/core";
import {
  assetStore,
  check,
  drawing,
  MAX_FILMSTRIP_FRAMES,
  renderDiff,
  renderFilmstrip,
  renderStill,
} from "../src/index.ts";
import { decodePng } from "./png.ts";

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

test("maxSide bounds the long edge and maxPatches the squares of 28 px, neither passed by a pixel", async () => {
  const px = (doc: Doc, o: { maxSide?: number; maxPatches?: number }) =>
    renderStill(doc, "r" as Id, { assetsDir, format: "png", ...o }) as Promise<Uint8Array>;
  // 151 × (100 / 151) comes out a float above 100, whose ceil is 101
  expect(size(await px(docOf(["rect", "r", { w: 151, h: 20, fills: red }]), { maxSide: 100 }))).toEqual([
    100, 14,
  ]);
  const [w, h] = size(await px(docOf(["rect", "r", { w: 2400, h: 2400, fills: red }]), { maxPatches: 4784 }));
  const squares = Math.ceil((w as number) / 28) * Math.ceil((h as number) / 28);
  expect(squares).toBeLessThanOrEqual(4784);
  // the largest that fits: within a row and a column of squares of the bound
  expect(squares).toBeGreaterThan(4784 - 2 * 69);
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

describe("scenes", () => {
  const scene: Doc = (() => {
    const doc = docOf();
    const nodes = new Map(doc.nodes);
    const add = (kind: Kind, id: string, parent: string, props: Record<string, unknown>) =>
      nodes.set(id as Id, { id: id as Id, kind, name: id, parent: parent as Id, order: id, props });
    add("scene", "s1", "doc", { w: 200, h: 100, duration: 2, background: "#202020" });
    add("rect", "box", "s1", { w: 40, h: 40, y: 30, fills: red });
    add("block", "z1", "s1", { target: "box", prop: "x", from: 0, to: 160, t0: 0, t1: 2, ease: "linear" });
    return { ...doc, nodes };
  })();
  const at = async (t: number) =>
    Buffer.from((await renderStill(scene, "s1" as Id, { assetsDir, format: "png", t })) as Uint8Array);

  test("a still of a scene is the scene's size and shows it at t: the same t the same bytes, another t others", async () => {
    expect(size(await at(0))).toEqual([200, 100]);
    expect((await at(0.5)).equals(await at(0.5))).toBe(true);
    expect((await at(0.5)).equals(await at(1.5))).toBe(false);
    await at(1.9);
    expect((await at(0.5)).equals(await at(0.5))).toBe(true); // whatever was drawn in between
  });

  test("a filmstrip is one sheet: frames in a grid, each with its time under it", async () => {
    const sheet = (times: number[], columns?: number, maxSide?: number) =>
      renderFilmstrip(scene, "s1" as Id, {
        assetsDir,
        times,
        ...(columns ? { columns } : {}),
        ...(maxSide ? { maxSide } : {}),
      });
    const [w, h] = size(await sheet([0, 1, 2, 2])) as [number, number];
    const [w2, h2] = size(await sheet([0, 1, 2, 2], 2)) as [number, number];
    expect(w).toBeGreaterThan(4 * 200); // four across, with gutters
    expect(h).toBeGreaterThan(100);
    expect(h).toBeLessThan(200);
    expect(w2).toBeLessThan(w);
    expect(h2).toBeGreaterThan(2 * 100); // two rows
    expect(Buffer.from(await sheet([0, 1])).equals(Buffer.from(await sheet([0, 1])))).toBe(true);
    expect(Buffer.from(await sheet([0, 1])).equals(Buffer.from(await sheet([0, 0])))).toBe(false);
    const small = size(await sheet([0, 1, 2, 2], 4, 400));
    expect(Math.max(...(small as number[]))).toBeLessThanOrEqual(400);
  });

  test("a layer that fills the scene fills its frame on the sheet to the last pixel: no strip of background (D1)", async () => {
    const nodes = new Map(scene.nodes);
    const add = (kind: Kind, id: string, parent: string, props: Record<string, unknown>) =>
      nodes.set(id as Id, { id: id as Id, kind, name: id, parent: parent as Id, order: id, props });
    add("scene", "s2", "doc", { w: 1920, h: 1080, duration: 1, background: "#FFFFFF" });
    add("rect", "card", "s2", { w: 1920, h: 1080, fills: [{ kind: "solid", color: "#1D4ED8" }] });
    const doc = { ...scene, nodes };
    // four across a 1,600 px sheet: the frames are 382 px wide, and 1080 × 382 / 1920 = 214.9 px tall
    const png = decodePng(await renderFilmstrip(doc, "s2" as Id, { assetsDir, times: [0, 0.5, 1, 1] }));
    const cell = { x: 12, y: 12, w: (png.w - 2 * 12 - 3 * 12) / 4, h: png.h - 2 * 12 - 22 };
    const rgb = (x: number, y: number) => {
      const i = (Math.floor(y) * png.w + Math.floor(x)) * 4;
      return [...png.rgba.subarray(i, i + 3)];
    };
    const blue = [0x1d, 0x4e, 0xd8];
    expect(rgb(cell.x + cell.w / 2, cell.y + cell.h / 2)).toEqual(blue);
    expect(rgb(cell.x + cell.w / 2, cell.y + cell.h - 1)).toEqual(blue);
    expect(rgb(cell.x + cell.w - 1, cell.y + cell.h / 2)).toEqual(blue);
    // a still at a scale whose sides do not come out whole fills its pixels too
    const still = decodePng(
      (await renderStill(doc, "s2" as Id, { assetsDir, format: "png", maxSide: 1000 })) as Uint8Array,
    );
    const px = (x: number, y: number) => [
      ...still.rgba.subarray((y * still.w + x) * 4, (y * still.w + x) * 4 + 3),
    ];
    expect([still.w, still.h]).toEqual([1000, 563]);
    expect(px(500, still.h - 1)).toEqual(blue);
  });

  test("a filmstrip has at most 24 frames and needs a scene", async () => {
    const strip = (id: string, n: number) =>
      renderFilmstrip(scene, id as Id, { assetsDir, times: Array.from({ length: n }, () => 0) });
    await expect(strip("s1", MAX_FILMSTRIP_FRAMES + 1)).rejects.toThrow(/at most 24/);
    await expect(strip("s1", 0)).rejects.toThrow(/at least one/);
    await expect(strip("p1", 2)).rejects.toThrow(/not a scene/);
  });
});

test("a comparison shows dark and light layers on a transparent frame against what is behind them (D6)", async () => {
  const doc = docOf([
    "frame",
    "f",
    { w: 200, h: 100 },
    [
      ["rect", "dark", { x: 10, y: 10, w: 20, h: 20, fills: [{ kind: "solid", color: "#111111" }] }],
      ["rect", "light", { x: 50, y: 10, w: 20, h: 20, fills: [{ kind: "solid", color: "#FFFFFF" }] }],
    ],
  ]);
  const { png } = await renderDiff(doc, doc, "f" as Id, { assetsDir });
  const sheet = decodePng(png);
  // the before panel at 1:1, 12 px in: each square's middle, and an empty spot
  const lum = (x: number, y: number) => {
    const i = (y * sheet.w + x) * 4;
    const lin = (v: number) => ((v / 255 + 0.055) / 1.055) ** 2.4;
    const [r, g, b] = [...sheet.rgba.subarray(i, i + 3)].map((v) =>
      v / 255 <= 0.04045 ? v / 255 / 12.92 : lin(v),
    );
    return 0.2126 * (r as number) + 0.7152 * (g as number) + 0.0722 * (b as number);
  };
  const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  for (const [x, y] of [
    [162, 92],
    [112, 72],
  ] as const) {
    expect(contrast(lum(32, 32), lum(x, y))).toBeGreaterThanOrEqual(3);
    expect(contrast(lum(72, 32), lum(x, y))).toBeGreaterThanOrEqual(3);
  }
});

test("a document's font draws its text and sizes its box; without the font node the text falls back", async () => {
  const dir = join(mkdtempSync(join(tmpdir(), "klein-still-")), "doc.klein.assets");
  const hash = assetStore(dir).add(new Uint8Array(readFileSync("fixtures/fonts/NotoSerif-Regular.woff2")));
  const plain = docOf(["text", "t", { content: "Hamburgefonstiv", font: "Noto Serif", size: 40 }]);
  const nodes = new Map(plain.nodes);
  const branded: Doc = { ...plain, nodes };
  const font = { family: "Noto Serif", weight: 400, italic: false, asset: hash, licence: "OFL-1.1" };
  nodes.set("f" as Id, {
    id: "f" as Id,
    kind: "font",
    name: "f",
    parent: "doc" as Id,
    order: "b",
    props: font,
  });
  const draw = (doc: Doc) =>
    renderStill(doc, "t" as Id, { assetsDir: dir, format: "png" }) as Promise<Uint8Array>;
  const fallback = await draw(plain);
  expect((await check(plain, "t" as Id, dir)).map((i) => i.code)).toContain("missing-font");
  const brand = await draw(branded);
  expect(size(brand)[0]).not.toBe(size(fallback)[0]); // laid out in the font's own widths
  expect(await check(branded, "t" as Id, dir)).toEqual([]);
  // a document without the font, drawn after one with it, is drawn as it is alone
  expect(Buffer.from(await draw(plain)).equals(Buffer.from(fallback))).toBe(true);
  expect((await check(plain, "t" as Id, dir)).map((i) => i.code)).toContain("missing-font");
  // a font node cannot redraw a bundled family
  const hijack = { ...font, family: "Hanken Grotesk" };
  nodes.set("f" as Id, { ...(nodes.get("f" as Id) as Node), props: hijack });
  const sans = docOf(["text", "t", { content: "Hamburgefonstiv", size: 40 }]);
  const alone = await draw(sans);
  expect(
    Buffer.from(
      await draw({ ...sans, nodes: new Map([...sans.nodes, ["f" as Id, nodes.get("f" as Id) as Node]]) }),
    ).equals(Buffer.from(alone)),
  ).toBe(true);
});

test("a font file put in the assets folder by hand is read only if the bounded font check passes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "klein-fonts-"));
  try {
    // a WOFF2 signature over junk: what a decompression bomb looks like before its stream is read
    const junk = new Uint8Array(64).fill(7);
    junk.set([0x77, 0x4f, 0x46, 0x32]);
    const hash = createHash("sha256").update(junk).digest("hex");
    writeFileSync(join(dir, `${hash}.woff2`), junk);
    const doc = docOf();
    const nodes = new Map(doc.nodes);
    nodes.set("f1" as Id, {
      id: "f1" as Id,
      kind: "font",
      name: "Junk",
      parent: doc.root,
      order: "z",
      props: { family: "Junk", asset: hash },
    });
    const d = await drawing(dir, { ...doc, nodes });
    expect(d.fonts.map((f) => f.family)).not.toContain("Junk");
    expect(d.fonts.length).toBeGreaterThan(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
