import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeSync,
} from "node:fs";
import { basename, join } from "node:path";
import { openNoFollow, Refused } from "./sandbox.ts";

export const MAX_IMAGE_SIDE = 8192;
export const MAX_IMAGE_BYTES = 32 * 2 ** 20;

export const MAX_SVG_BYTES = 4 * 2 ** 20;
export const MAX_FONT_BYTES = 16 * 2 ** 20;
/** No more than an image: `read` caps every asset at that. */
export const MAX_AUDIO_BYTES = 32 * 2 ** 20;

export type ImageInfo = { ext: "png" | "jpg" | "webp"; mime: string; w: number; h: number };
/**
 * An SVG, a font or a sound: kept as bytes; what is inside is checked by its own parser where it is used (a sound
 * by `klein-encode --audio-info`, in its own process, before it is kept).
 */
export type FileInfo = {
  ext: "svg" | "ttf" | "otf" | "woff2" | "wav" | "mp3" | "flac" | "ogg" | "m4a" | "mp4" | "mov" | "webm";
  mime: string;
  w: 0;
  h: 0;
};
export type AssetInfo = ImageInfo | FileInfo;
export interface AssetStore {
  /** Stores an asset under the SHA-256 of its bytes and returns that hash. Throws on anything `read` would refuse. */
  add(bytes: Uint8Array): string;
  /** The asset with that hash, or null if there is no file for it that is safe to read. */
  read(hash: string): (AssetInfo & { bytes: Uint8Array }) | null;
  /** The path of the asset's file once `read` has checked it, for a program that opens it itself. */
  pathOf(hash: string): string | null;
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

/** An SVG (by its first tag) or a TTF, OTF or WOFF2 font (by its signature). Reads nothing else. */
export function sniffFile(b: Uint8Array): FileInfo | null {
  const file = (ext: FileInfo["ext"], mime: string): FileInfo => ({ ext, mime, w: 0, h: 0 });
  if (b.length >= 4 && ((b[0] === 0 && b[1] === 1 && b[2] === 0 && b[3] === 0) || ascii(b, 0, "true")))
    return file("ttf", "font/ttf");
  if (ascii(b, 0, "OTTO")) return file("otf", "font/otf");
  if (ascii(b, 0, "wOF2")) return file("woff2", "font/woff2");
  if (b.length >= 12 && ascii(b, 0, "RIFF") && ascii(b, 8, "WAVE")) return file("wav", "audio/wav");
  if (ascii(b, 0, "fLaC")) return file("flac", "audio/flac");
  if (ascii(b, 0, "OggS")) return file("ogg", "audio/ogg");
  if (ascii(b, 0, "ID3") || (b[0] === 0xff && ((b[1] as number) & 0xe0) === 0xe0))
    return file("mp3", "audio/mpeg");
  // an MP4 that says it is sound only; a video is not a sound asset
  if (b.length >= 12 && ascii(b, 4, "ftyp") && (ascii(b, 8, "M4A ") || ascii(b, 8, "M4B ")))
    return file("m4a", "audio/mp4");
  // any other MP4 or QuickTime file, and WebM (EBML): a clip, whose streams the encoder checks at import
  if (b.length >= 12 && ascii(b, 4, "ftyp"))
    return ascii(b, 8, "qt  ") ? file("mov", "video/quicktime") : file("mp4", "video/mp4");
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return file("webm", "video/webm");
  return isSvgHead(new TextDecoder().decode(b.subarray(0, 4096))) ? file("svg", "image/svg+xml") : null;
}

/**
 * An optional BOM, XML declaration and comments, then `<svg`. Scanned by hand, each character looked at once: a
 * pattern with nested repeats over these bytes backtracks without end on crafted comment openings.
 */
function isSvgHead(head: string): boolean {
  let i = head.charCodeAt(0) === 0xfeff ? 1 : 0;
  const space = () => {
    while (i < head.length && " \t\r\n".includes(head[i] as string)) i++;
  };
  space();
  if (head.startsWith("<?xml", i)) {
    const end = head.indexOf("?>", i);
    if (end < 0) return false;
    i = end + 2;
  }
  for (let comments = 0; ; comments++) {
    space();
    if (!head.startsWith("<!--", i)) break;
    const end = head.indexOf("-->", i + 4);
    if (end < 0 || comments > 64) return false;
    i = end + 3;
  }
  return head.startsWith("<svg", i) && " \t\r\n>/".includes(head[i + 4] ?? "x");
}

/** The asset's info, or why it is not acceptable. */
function inspect(bytes: Uint8Array): AssetInfo | string {
  if (bytes.length > MAX_IMAGE_BYTES) return `larger than ${MAX_IMAGE_BYTES / 2 ** 20} MiB`;
  const other = sniff(bytes) ? null : sniffFile(bytes);
  if (other) {
    const max =
      other.ext === "svg"
        ? MAX_SVG_BYTES
        : other.mime.startsWith("audio/") || other.mime.startsWith("video/")
          ? MAX_AUDIO_BYTES
          : MAX_FONT_BYTES;
    return bytes.length > max ? `larger than ${max / 2 ** 20} MiB` : other;
  }
  const info = sniff(bytes);
  if (!info)
    return "not a PNG, JPEG, WebP or SVG image, a TTF, OTF or WOFF2 font, nor a WAV, MP3, FLAC, OGG or M4A sound";
  if (info.w < 1 || info.h < 1 || info.w > MAX_IMAGE_SIDE || info.h > MAX_IMAGE_SIDE)
    return `${info.w} x ${info.h}; an image may be at most ${MAX_IMAGE_SIDE} on a side`;
  return info;
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const EXTS = [
  ...["png", "jpg", "webp", "svg", "ttf", "otf", "woff2"],
  ...["wav", "mp3", "flac", "ogg", "m4a", "mp4", "mov", "webm"],
] as const;

/** The assets beside one document: files named `<sha256>.<ext>` in `dir` (`<file>.klein.assets`). */
export function assetStore(dir: string): AssetStore {
  return {
    add(bytes) {
      const info = inspect(bytes);
      if (typeof info === "string") throw new Error(`cannot import the file: ${info}`);
      const hash = sha256(bytes);
      const file = join(dir, `${hash}.${info.ext}`);
      if (!existsSync(file)) {
        mkdirSync(dir, { recursive: true });
        // checked here, at the write, not by the caller before a slow probe a link could be swapped in during.
        // shortcut: a link swapped in between this check and the open still wins; closing that needs openat, which Node lacks
        if (lstatSync(dir).isSymbolicLink())
          throw new Refused("outside-root", `${basename(dir)} is a link; Klein writes only inside the root`);
        const tmp = `${file}.tmp`;
        rmSync(tmp, { force: true });
        const fd = openSync(tmp, "wx"); // exclusive: never through a link left under that name
        try {
          writeSync(fd, bytes);
        } finally {
          closeSync(fd);
        }
        renameSync(tmp, file);
      }
      return hash;
    },
    pathOf(hash) {
      const found = this.read(hash);
      return found ? join(dir, `${hash}.${found.ext}`) : null;
    },
    read(hash) {
      // the hash is the only thing a document can say about an asset; anything else never becomes a path
      if (!/^[0-9a-f]{64}$/.test(hash)) return null;
      for (const ext of EXTS) {
        let fd: number;
        try {
          fd = openNoFollow(join(dir, `${hash}.${ext}`));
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
