import { deflateSync, inflateSync } from "node:zlib";

/** A PNG signature and IHDR claiming w x h, with no pixel data: enough for header checks, not decodable. */
export function png(w: number, h: number): Uint8Array {
  const bytes = new Uint8Array(45);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, w);
  view.setUint32(20, h);
  bytes.set([8, 6, 0, 0, 0], 24);
  return bytes;
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (bytes: Uint8Array) => {
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC[(c ^ b) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type: string, data: Uint8Array) => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "latin1");
  out.set(data, 8);
  out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
};
/** A real PNG of one opaque colour. */
export function solidPng(w: number, h: number, [r, g, b]: [number, number, number]): Uint8Array {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 6, 0, 0, 0], 8);
  const rows = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) rows.set([r, g, b, 255], y * (1 + w * 4) + 1 + x * 4);
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([
    sig,
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", new Uint8Array()),
  ]);
}
/** RGBA of an 8-bit RGBA or RGB (what Chrome writes), non-interlaced PNG, every row filter undone. */
export function decodePng(bytes: Uint8Array): { w: number; h: number; rgba: Uint8Array } {
  const buf = Buffer.from(bytes);
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  if (buf[24] !== 8 || (buf[25] !== 6 && buf[25] !== 2) || buf[28] !== 0)
    throw new Error("not 8-bit RGBA or RGB, non-interlaced");
  const n = buf[25] === 6 ? 4 : 3;
  const idat: Buffer[] = [];
  for (let at = 8; at < buf.length; ) {
    const len = buf.readUInt32BE(at);
    if (buf.toString("latin1", at + 4, at + 8) === "IDAT") idat.push(buf.subarray(at + 8, at + 8 + len));
    at += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = w * n;
  const px = new Uint8Array(w * h * n);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const x = raw[y * (stride + 1) + 1 + i] as number;
      const a = i >= n ? (px[y * stride + i - n] as number) : 0;
      const b = y ? (px[(y - 1) * stride + i] as number) : 0;
      const c = y && i >= n ? (px[(y - 1) * stride + i - n] as number) : 0;
      const p = a + b - c;
      const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
      const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      const add = [0, a, b, (a + b) >> 1, paeth][filter as number] as number;
      px[y * stride + i] = (x + add) & 0xff;
    }
  }
  if (n === 4) return { w, h, rgba: px };
  const rgba = new Uint8Array(w * h * 4).fill(255);
  for (let i = 0; i < w * h; i++) rgba.set(px.subarray(i * 3, i * 3 + 3), i * 4);
  return { w, h, rgba };
}
