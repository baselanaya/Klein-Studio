import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

export const MAX_IMAGE_SIDE = 8192;
export const MAX_IMAGE_BYTES = 32 * 2 ** 20;

export type ImageInfo = { ext: "png" | "jpg" | "webp"; mime: string; w: number; h: number };
export interface AssetStore {
  /** Stores an image under the SHA-256 of its bytes and returns that hash. Throws on anything `read` would refuse. */
  add(bytes: Uint8Array): string;
  /** The image with that hash, or null if there is no file for it that is safe to decode. */
  read(hash: string): (ImageInfo & { bytes: Uint8Array }) | null;
}

const ascii = (b: Uint8Array, at: number, text: string) =>
  [...text].every((c, i) => b[at + i] === c.charCodeAt(0));

/** What kind of image the bytes are, by signature, and the size its header claims. Decodes nothing. */
export function sniff(b: Uint8Array): ImageInfo | null {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length >= 24 && ascii(b, 0, "\x89PNG\r\n\x1a\n") && ascii(b, 12, "IHDR"))
    return { ext: "png", mime: "image/png", w: view.getUint32(16), h: view.getUint32(20) };
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    // walk the segments to the frame header (SOF0..SOF15, which are not DHT, JPG or DAC)
    for (let i = 2; i + 9 <= b.length && b[i] === 0xff; ) {
      const marker = b[i + 1] as number;
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
        return { ext: "jpg", mime: "image/jpeg", w: view.getUint16(i + 7), h: view.getUint16(i + 5) };
      if (marker === 0xda) break; // image data starts: no frame header came first
      i += marker === 0xff ? 1 : 2 + view.getUint16(i + 2);
    }
    return null;
  }
  if (b.length >= 30 && ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP")) {
    const webp = (w: number, h: number): ImageInfo => ({ ext: "webp", mime: "image/webp", w, h });
    if (ascii(b, 12, "VP8 ") && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a)
      return webp(view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff);
    if (ascii(b, 12, "VP8L") && b[20] === 0x2f) {
      const bits = view.getUint32(21, true);
      return webp((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
    }
    if (ascii(b, 12, "VP8X"))
      return webp(
        (view.getUint16(24, true) | ((b[26] as number) << 16)) + 1,
        (view.getUint16(27, true) | ((b[29] as number) << 16)) + 1,
      );
  }
  return null;
}

/** The image's info, or why it is not acceptable. */
function inspect(bytes: Uint8Array): ImageInfo | string {
  if (bytes.length > MAX_IMAGE_BYTES) return `larger than ${MAX_IMAGE_BYTES / 2 ** 20} MiB`;
  const info = sniff(bytes);
  if (!info) return "not a PNG, JPEG or WebP image";
  if (info.w < 1 || info.h < 1 || info.w > MAX_IMAGE_SIDE || info.h > MAX_IMAGE_SIDE)
    return `${info.w} x ${info.h}; an image may be at most ${MAX_IMAGE_SIDE} on a side`;
  return info;
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const EXTS = ["png", "jpg", "webp"] as const;

/** The assets beside one document: files named `<sha256>.<ext>` in `dir` (`<file>.klein.assets`). */
export function assetStore(dir: string): AssetStore {
  return {
    add(bytes) {
      const info = inspect(bytes);
      if (typeof info === "string") throw new Error(`cannot import the image: ${info}`);
      const hash = sha256(bytes);
      const file = join(dir, `${hash}.${info.ext}`);
      if (!existsSync(file)) {
        mkdirSync(dir, { recursive: true });
        writeFileSync(`${file}.tmp`, bytes);
        renameSync(`${file}.tmp`, file);
      }
      return hash;
    },
    read(hash) {
      // the hash is the only thing a document can say about an asset; anything else never becomes a path
      if (!/^[0-9a-f]{64}$/.test(hash)) return null;
      for (const ext of EXTS) {
        let fd: number;
        try {
          fd = openSync(join(dir, `${hash}.${ext}`), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)); // never through a symlink
        } catch {
          continue;
        }
        try {
          const stat = fstatSync(fd);
          if (!stat.isFile() || stat.size > MAX_IMAGE_BYTES) return null;
          const bytes = new Uint8Array(readFileSync(fd));
          const info = inspect(bytes);
          if (typeof info === "string" || info.ext !== ext || sha256(bytes) !== hash) return null;
          return { ...info, bytes };
        } finally {
          closeSync(fd);
        }
      }
      return null;
    },
  };
}
