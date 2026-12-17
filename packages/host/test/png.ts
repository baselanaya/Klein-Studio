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
