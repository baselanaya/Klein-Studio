import { readFileSync } from "node:fs";
import { brotliCompressSync, brotliDecompressSync } from "node:zlib";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { fontInfo as read } from "../src/font-info.ts";

const fontInfo = (b: Uint8Array) => read(b, brotliDecompressSync);

const file = (path: string) => new Uint8Array(readFileSync(path));
const hanken = file("packages/render/fonts/HankenGrotesk.ttf");
const mono = file("packages/render/fonts/CommitMono-700.otf");
const serif = file("fixtures/fonts/NotoSerif-Regular.ttf");
const serifItalic = file("fixtures/fonts/NotoSerif-Italic.ttf");
const serifWoff2 = file("fixtures/fonts/NotoSerif-Regular.woff2");

/** The offset of a table in an sfnt file. */
const tableAt = (b: Uint8Array, tag: string) => {
  const view = new DataView(b.buffer, b.byteOffset);
  for (let i = 0; i < view.getUint16(4); i++)
    if (String.fromCharCode(...b.subarray(12 + 16 * i, 16 + 16 * i)) === tag)
      return view.getUint32(12 + 16 * i + 8);
  throw new Error(`no ${tag}`);
};

describe("fontInfo", () => {
  it("reads family, style and licence from a TTF, an OTF and a WOFF2", () => {
    expect(fontInfo(hanken)).toMatchObject({ format: "ttf", family: "Hanken Grotesk", licence: "OFL-1.1" });
    expect(fontInfo(mono)).toMatchObject({ format: "otf", family: "CommitMono", weight: 700, italic: false });
    expect(fontInfo(serif)).toEqual({
      format: "ttf",
      family: "Noto Serif",
      subfamily: "Regular",
      weight: 400,
      italic: false,
      licence: "OFL-1.1",
    });
    expect(fontInfo(serifItalic)).toMatchObject({ family: "Noto Serif", subfamily: "Italic", italic: true });
    expect(fontInfo(serifWoff2)).toEqual({ ...fontInfo(serif), format: "woff2" });
  });

  it("marks a font whose fsType restricts embedding, so it is never copied", () => {
    const b = serif.slice();
    new DataView(b.buffer).setUint16(tableAt(b, "OS/2") + 8, 0x0002);
    expect(fontInfo(b).licence).toBe("OFL-1.1 (restricted embedding)");
    new DataView(b.buffer).setUint16(tableAt(b, "OS/2") + 8, 0x0008); // editable embedding: fine
    expect(fontInfo(b).licence).toBe("OFL-1.1");
  });

  it("refuses what is not a font with a plain message", () => {
    for (const bad of [new Uint8Array(0), new TextEncoder().encode("<svg></svg>"), serif.subarray(0, 40)])
      expect(() => fontInfo(bad)).toThrow(/^not a font Klein can read: /);
  });

  // fonts are untrusted: whatever the bytes, a font or a plain refusal, never another error and never a hang
  const plain = (bytes: Uint8Array) => {
    try {
      fontInfo(bytes);
    } catch (e) {
      expect(e).toBeInstanceOf(Error);
      expect((e as Error).message).toMatch(/^not a font Klein can read: /);
    }
  };
  const corrupt = (base: Uint8Array) =>
    fc
      .tuple(fc.array(fc.tuple(fc.nat(), fc.integer({ min: 0, max: 255 })), { maxLength: 40 }), fc.nat())
      .map(([edits, cut]) => {
        const b = base.slice(0, Math.max(0, base.length - (cut % base.length)));
        // most edits land in the headers and directories, where lying offsets live
        for (const [at, v] of edits) if (b.length) b[at % Math.min(b.length, at % 3 ? 400 : b.length)] = v;
        return b;
      });

  it("survives random bytes and corrupted, truncated real fonts", () => {
    fc.assert(fc.property(fc.uint8Array({ maxLength: 2000 }), plain), { numRuns: 500 });
    const magic = (tag: string) =>
      fc.uint8Array({ minLength: 0, maxLength: 600 }).map((rest) => {
        const b = new Uint8Array(rest.length + 4);
        b.set(new TextEncoder().encode(tag));
        b.set(rest, 4);
        return b;
      });
    fc.assert(fc.property(fc.oneof(magic("wOF2"), magic("OTTO"), magic("true")), plain), { numRuns: 500 });
    for (const base of [serif, serifWoff2, mono])
      fc.assert(fc.property(corrupt(base), plain), { numRuns: 300 });
  });

  it("refuses lying offsets and sizes quickly", () => {
    const lying = serif.slice();
    const view = new DataView(lying.buffer);
    for (let i = 0; i < view.getUint16(4); i++) view.setUint32(12 + 16 * i + 8, 0xfffffff0);
    expect(() => fontInfo(lying)).toThrow(/runs past the end/);
    // a WOFF2 whose directory claims a gigabyte of tables
    const huge = serifWoff2.slice();
    huge.set([0x3f, 0x6e, 0x61, 0x6d, 0x65, 0x84, 0x80, 0x80, 0x80, 0x00], 48);
    const t0 = performance.now();
    expect(() => fontInfo(huge)).toThrow(/^not a font Klein can read: /);
    // a name table claiming 65,535 records, and a 16 MiB file of noise
    const names = serif.slice();
    new DataView(names.buffer).setUint16(tableAt(names, "name") + 2, 0xffff);
    expect(() => fontInfo(names)).toThrow(/^not a font Klein can read: /);
    const noise = new Uint8Array(16 * 2 ** 20);
    noise.set(serifWoff2.subarray(0, 48));
    expect(() => fontInfo(noise)).toThrow(/^not a font Klein can read: /);
    expect(performance.now() - t0).toBeLessThan(500);
  });
});

describe("fontInfo's work is bounded", () => {
  const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
  /** A TTF of one name table: `count` records of `id`, all pointing at one string of `text`. */
  const named = (count: number, id: number, text: string) => {
    const str = new Uint8Array(text.length * 2);
    for (let i = 0; i < text.length; i++) view(str).setUint16(2 * i, text.charCodeAt(i));
    const name = new Uint8Array(6 + 12 * count + str.length);
    view(name).setUint16(2, count);
    view(name).setUint16(4, 6 + 12 * count);
    for (let i = 0; i < count; i++)
      for (const [k, v] of [3, 1, 0x409, id, str.length, 0].entries())
        view(name).setUint16(6 + 12 * i + 2 * k, v);
    name.set(str, 6 + 12 * count);
    const b = new Uint8Array(12 + 16 + name.length);
    view(b).setUint32(0, 0x00010000);
    view(b).setUint16(4, 1);
    b.set(new TextEncoder().encode("name"), 12);
    view(b).setUint32(12 + 8, 28);
    view(b).setUint32(12 + 12, name.length);
    b.set(name, 28);
    return b;
  };
  const quick = (f: () => unknown) => {
    const t0 = performance.now();
    try {
      f();
    } catch (e) {
      expect((e as Error).message).toMatch(/^not a font Klein can read: /);
    }
    return performance.now() - t0;
  };

  it("65,535 name records pointing at one 8 KB licence text", () => {
    // built before the clock starts: building it takes longer than fontInfo itself
    const font = named(65_535, 13, "x".repeat(4096));
    expect(quick(() => fontInfo(font))).toBeLessThan(200);
    expect(fontInfo(named(2, 1, "Brand")).family).toBe("Brand");
  });

  it("a family of thousands of characters the document refuses", () => {
    const b = named(1, 1, `${"-".repeat(4000)}Brand ${"é".repeat(90)}`);
    expect(quick(() => expect(fontInfo(b).family).toBe("Brand"))).toBeLessThan(200);
  });

  it("a Brotli bomb: a small stream claiming the most tables a WOFF2 may hold", () => {
    const tables = 32 * 2 ** 20;
    const stream = brotliCompressSync(new Uint8Array(tables));
    const b = new Uint8Array(57 + stream.length);
    b.set(new TextEncoder().encode("wOF2"), 0);
    view(b).setUint16(12, 1);
    view(b).setUint32(20, stream.length);
    // one table, tag "name", 32 MiB long (base128 0x90 0x80 0x80 0x00: 2^25)
    b.set([0x3f, 0x6e, 0x61, 0x6d, 0x65, 0x90, 0x80, 0x80, 0x00], 48);
    b.set(stream, 57);
    expect(quick(() => fontInfo(b))).toBeLessThan(200);
    // a byte more than the cap is refused before anything is decompressed
    const over = b.slice();
    over.set([0x3f, 0x6e, 0x61, 0x6d, 0x65, 0x90, 0x80, 0x80, 0x01], 48);
    expect(() => fontInfo(over)).toThrow(/more than 32 MiB/);
  });
});
