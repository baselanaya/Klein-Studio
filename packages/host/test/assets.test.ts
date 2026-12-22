import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_SVG_BYTES, sniffFile } from "../src/assets.ts";
import { assetStore, MAX_IMAGE_SIDE, sniff } from "../src/index.ts";
import { png } from "./png.ts";

const image = (name: string) => new Uint8Array(readFileSync(`packages/host/test/images/${name}`));
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
let root: string;
let dir: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "klein-assets-"));
  dir = join(root, "doc.klein.assets");
});

test("sniff knows PNG, JPEG and WebP by signature and reads their size from the header", () => {
  expect(sniff(png(7, 5))).toEqual({ ext: "png", mime: "image/png", w: 7, h: 5 });
  expect(sniff(image("photo.jpg"))).toEqual({ ext: "jpg", mime: "image/jpeg", w: 32, h: 20 });
  expect(sniff(image("progressive.jpg"))).toMatchObject({ ext: "jpg", w: 32, h: 20 });
  for (const name of ["lossy.webp", "lossless.webp", "alpha.webp"])
    expect(sniff(image(name)), name).toEqual({ ext: "webp", mime: "image/webp", w: 32, h: 20 });
  expect(sniff(new TextEncoder().encode("<svg onload=alert(1)>"))).toBeNull();
  expect(sniff(new TextEncoder().encode("GIF89a..........................."))).toBeNull();
  expect(sniff(png(7, 5).slice(0, 20))).toBeNull(); // cut off before the size
  expect(sniff(new Uint8Array())).toBeNull();
  for (const name of ["alpha.webp", "lossy.webp", "lossless.webp", "photo.jpg"])
    for (let cut = 0; cut < 40; cut++)
      expect(() => sniff(image(name).slice(0, cut)), `${name} ${cut}`).not.toThrow();
  expect(sniff(image("alpha.webp").slice(0, 30))).toMatchObject({ w: 32, h: 20 });
});

test("add stores an image under its hash, once; read gives it back", () => {
  const store = assetStore(dir);
  for (const bytes of [png(7, 5), image("photo.jpg"), image("lossy.webp")]) {
    const hash = store.add(bytes);
    expect(hash).toBe(sha(bytes));
    expect(store.add(bytes)).toBe(hash);
    const back = store.read(hash)!;
    expect(Buffer.from(back.bytes).equals(Buffer.from(bytes))).toBe(true);
    expect(back).toMatchObject(sniff(bytes)!);
  }
  expect(readdirSync(dir).sort()).toEqual(
    [`${sha(png(7, 5))}.png`, `${sha(image("photo.jpg"))}.jpg`, `${sha(image("lossy.webp"))}.webp`].sort(),
  );
  expect(store.read("0".repeat(64))).toBeNull();
  expect(assetStore(join(root, "none.assets")).read(sha(png(7, 5)))).toBeNull(); // no folder at all
});

test("a name that is not a hash never reaches the file system", () => {
  writeFileSync(join(root, "secret.png"), png(7, 5));
  mkdirSync(dir);
  const store = assetStore(dir);
  for (const name of [
    "../secret",
    "../../etc/passwd",
    "/etc/passwd",
    `${"a".repeat(63)}/`,
    "A".repeat(64),
    "",
  ])
    expect(store.read(name), name).toBeNull();
});

test("a symlink in the folder is not followed out of it", () => {
  const outside = join(root, "outside.png");
  writeFileSync(outside, png(7, 5));
  mkdirSync(dir);
  const hash = sha(png(7, 5));
  symlinkSync(outside, join(dir, `${hash}.png`));
  expect(assetStore(dir).read(hash)).toBeNull();
});

test("add never writes through a folder that is a link", () => {
  const outside = join(root, "outside");
  mkdirSync(outside);
  symlinkSync(outside, dir);
  expect(() => assetStore(dir).add(png(7, 5))).toThrow(/is a link/);
  expect(readdirSync(outside)).toEqual([]);
});

test("a file that is not the image its name says is treated as missing", () => {
  mkdirSync(dir);
  const store = assetStore(dir);
  const text = new TextEncoder().encode("#!/bin/sh\nrm -rf ~\n");
  writeFileSync(join(dir, `${sha(text)}.png`), text); // wrong signature
  expect(store.read(sha(text))).toBeNull();
  writeFileSync(join(dir, `${"b".repeat(64)}.png`), png(7, 5)); // right signature, wrong hash
  expect(store.read("b".repeat(64))).toBeNull();
  const jpg = image("photo.jpg");
  writeFileSync(join(dir, `${sha(jpg)}.png`), jpg); // a JPEG named .png
  expect(store.read(sha(jpg))).toBeNull();
  expect(() => store.add(text)).toThrow(/PNG, JPEG, WebP or SVG/);
});

test("SVG and font files are kept by signature and size, and read back only under their own extension", () => {
  mkdirSync(dir);
  const store = assetStore(dir);
  const svg = new TextEncoder().encode(
    '\uFEFF<?xml version="1.0"?>\n<!-- logo -->\n<svg xmlns="http://www.w3.org/2000/svg"/>',
  );
  const hash = store.add(svg);
  expect(store.read(hash)).toMatchObject({ ext: "svg", mime: "image/svg+xml" });
  const ttf = new Uint8Array([0, 1, 0, 0, ...new Array(60).fill(0)]);
  expect(store.read(store.add(ttf))).toMatchObject({ ext: "ttf" });
  expect(sniffFile(new TextEncoder().encode("<html><svg>"))).toBeNull();
  const huge = new TextEncoder().encode(`<svg>${" ".repeat(MAX_SVG_BYTES)}</svg>`);
  expect(() => store.add(huge)).toThrow(/4 MiB/);
  writeFileSync(join(dir, `${sha(svg)}.png`), svg); // an SVG named .png is not a PNG
  rmSync(join(dir, `${hash}.svg`));
  expect(store.read(hash)).toBeNull();
});

test("sounds and clips are known by signature: an MP4 says which it is by its brand", () => {
  const b = (...parts: (string | number[])[]) =>
    new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...Buffer.from(p, "latin1")] : p)));
  const ext = (bytes: Uint8Array) => sniffFile(bytes)?.ext ?? null;
  expect(ext(b("RIFF", [0, 0, 0, 0], "WAVEfmt "))).toBe("wav");
  expect(ext(b("RIFF", [0, 0, 0, 0], "AVI LIST"))).toBeNull();
  expect(ext(b("fLaC", [0, 0, 0, 34]))).toBe("flac");
  expect(ext(b("OggS", [0, 2]))).toBe("ogg");
  expect(ext(b("ID3", [4, 0, 0]))).toBe("mp3");
  expect(ext(b([0xff, 0xfb, 0x90, 0x00]))).toBe("mp3");
  expect(ext(b([0, 0, 0, 32], "ftypM4A ", [0, 0, 0, 0]))).toBe("m4a");
  expect(ext(b([0, 0, 0, 32], "ftypisom", [0, 0, 0, 0]))).toBe("mp4");
  expect(ext(b([0, 0, 0, 20], "ftypqt  ", [0, 0, 0, 0]))).toBe("mov");
  expect(ext(b([0x1a, 0x45, 0xdf, 0xa3, 0x9f]))).toBe("webm");
});

test("an image that claims a huge size is refused before anything decodes it", () => {
  mkdirSync(dir);
  const store = assetStore(dir);
  const bomb = png(60000, 60000); // 45 bytes of header; the pixels would be 14 GB
  expect(bomb.length).toBeLessThan(100);
  expect(sniff(bomb)).toMatchObject({ w: 60000, h: 60000 });
  writeFileSync(join(dir, `${sha(bomb)}.png`), bomb);
  expect(store.read(sha(bomb))).toBeNull();
  expect(() => store.add(bomb)).toThrow(/8192/);
  expect(() => store.add(png(MAX_IMAGE_SIDE + 1, 1))).toThrow(/8192/);
  expect(() => store.add(png(0, 10))).toThrow();
});

test("sniffing an SVG takes linear time on crafted comment openings (no ReDoS)", () => {
  for (const unit of ["<!--", "<!-- -->", "<!-- --", "<?xml <!--"]) {
    const bytes = new TextEncoder().encode(unit.repeat(50_000));
    const t0 = performance.now();
    expect(sniffFile(bytes)).toBeNull();
    expect(performance.now() - t0).toBeLessThan(50);
  }
  const ok = new TextEncoder().encode(`<!-- a -->${"<!-- b -->".repeat(10)}<svg>`);
  expect(sniffFile(ok)?.ext).toBe("svg");
});
