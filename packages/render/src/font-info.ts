/**
 * What a TTF, OTF or WOFF2 file says about itself: family, style and licence, from its `name` and `OS/2` tables.
 * Fonts are untrusted: every offset and length is checked against the bytes, nothing a header declares is
 * believed, and a WOFF2's Brotli stream may grow to no more than its own table directory adds up to (capped).
 */

/**
 * Brotli decompression that throws rather than grow past `maxOutputLength` (Node's `zlib.brotliDecompressSync`
 * does): passed in, so this module stays free of Node and runs in a browser too.
 */
export type Brotli = (stream: Uint8Array, options: { maxOutputLength: number }) => Uint8Array;

export type FontInfo = {
  format: "ttf" | "otf" | "woff2";
  /** Sanitised to what a document accepts: letters, digits, spaces, `_` and `-`, at most 64. */
  family: string;
  subfamily: string;
  weight: number;
  italic: boolean;
  /** An SPDX id where one was recognised, else "unknown"; with " (restricted embedding)" when fsType says so. */
  licence: string;
};

const MAX_INPUT = 16 * 2 ** 20;
const MAX_SFNT = 32 * 2 ** 20; // a WOFF2's tables, decompressed: twice what a TTF or OTF may be
const MAX_TABLES = 1024;
const MAX_NAME_BYTES = 8192; // of one name string; a licence text is cut there

const refuse = (why: string): never => {
  throw new Error(`not a font Klein can read: ${why}`);
};

/** Reads a TTF, OTF or WOFF2 file. Throws an Error with a plain message for anything else. */
export function fontInfo(bytes: Uint8Array, brotli: Brotli): FontInfo {
  if (bytes.length > MAX_INPUT) refuse(`larger than ${MAX_INPUT / 2 ** 20} MiB`);
  if (bytes.length < 12) refuse("too short");
  const tag = tagAt(bytes, 0);
  if (tag === "wOF2") return { format: "woff2", ...describe(woff2Tables(bytes, brotli)) };
  if (tag === "OTTO") return { format: "otf", ...describe(sfntTables(bytes)) };
  if (tag === "true" || u32(bytes, 0) === 0x00010000)
    return { format: "ttf", ...describe(sfntTables(bytes)) };
  return refuse("no TTF, OTF or WOFF2 signature");
}

const u16 = (b: Uint8Array, at: number): number => {
  if (at < 0 || at + 2 > b.length) refuse("a table runs past the end of the file");
  return ((b[at] as number) << 8) | (b[at + 1] as number);
};
const u32 = (b: Uint8Array, at: number): number => u16(b, at) * 0x10000 + u16(b, at + 2);
const tagAt = (b: Uint8Array, at: number) => String.fromCharCode(...[0, 1, 2, 3].map((i) => b[at + i] ?? 0));

/** The bytes of the tables this reader wants, by tag. */
type Tables = Map<string, Uint8Array>;
const WANTED = new Set(["name", "OS/2"]);

function sfntTables(b: Uint8Array): Tables {
  const n = u16(b, 4);
  if (n > MAX_TABLES) refuse("too many tables");
  const tables: Tables = new Map();
  for (let i = 0; i < n; i++) {
    const at = 12 + 16 * i;
    const tag = tagAt(b, at);
    const offset = u32(b, at + 8);
    const length = u32(b, at + 12);
    if (offset + length > b.length) refuse(`the ${JSON.stringify(tag)} table runs past the end of the file`);
    if (WANTED.has(tag)) tables.set(tag, b.subarray(offset, offset + length));
  }
  return tables;
}

/** WOFF2 (W3C): a header, a table directory, then one Brotli stream holding every table end to end. */
function woff2Tables(b: Uint8Array, brotli: Brotli): Tables {
  if (b.length < 48) refuse("too short for a WOFF2 header");
  if (tagAt(b, 4) === "ttcf") refuse("a font collection");
  const n = u16(b, 12);
  if (n === 0 || n > MAX_TABLES) refuse("no tables, or too many");
  const compressed = u32(b, 20);
  let at = 48;
  const base128 = () => {
    let value = 0;
    for (let i = 0; i < 5; i++) {
      const byte = b[at++];
      if (byte === undefined) return refuse("the table directory runs past the end of the file");
      if (i === 0 && byte === 0x80) refuse("a number with a leading zero");
      if (value >= 2 ** 25) refuse("a number that overflows");
      value = value * 128 + (byte & 0x7f);
      if (!(byte & 0x80)) return value;
    }
    return refuse("a number longer than five bytes");
  };
  // offsets in the decompressed stream follow from the lengths in directory order
  const spans: { tag: string; offset: number; length: number }[] = [];
  let total = 0;
  for (let i = 0; i < n; i++) {
    const flags = b[at++];
    if (flags === undefined) refuse("the table directory runs past the end of the file");
    const index = (flags as number) & 0x3f;
    // only the tags this reader cares about are named; the others need only their lengths
    let tag = { 5: "name", 6: "OS/2", 10: "glyf", 11: "loca" }[index] ?? `#${index}`;
    if (index === 0x3f) {
      if (at + 4 > b.length) refuse("the table directory runs past the end of the file");
      tag = tagAt(b, at);
      at += 4;
    }
    const version = (flags as number) >> 6;
    const length = base128();
    const transformed = tag === "glyf" || tag === "loca" ? version === 0 : version !== 0;
    const stored = transformed ? base128() : length;
    spans.push({ tag, offset: total, length: stored });
    total += stored;
    if (total > MAX_SFNT) refuse(`its tables add up to more than ${MAX_SFNT / 2 ** 20} MiB`);
  }
  if (at + compressed > b.length) refuse("the compressed tables run past the end of the file");
  let stream: Uint8Array;
  try {
    // never larger than the directory says: a stream that would grow past it is refused, not decompressed
    stream = brotli(b.subarray(at, at + compressed), { maxOutputLength: Math.max(1, total) });
  } catch {
    return refuse("the compressed tables do not decompress");
  }
  const tables: Tables = new Map();
  for (const s of spans) {
    if (s.offset + s.length > stream.length) refuse(`the ${JSON.stringify(s.tag)} table is cut short`);
    if (WANTED.has(s.tag)) tables.set(s.tag, stream.subarray(s.offset, s.offset + s.length));
  }
  return tables;
}

function describe(tables: Tables): Omit<FontInfo, "format"> {
  const name = tables.get("name");
  if (!name) return refuse("no name table");
  const names = nameStrings(name);
  const family = sanitise(names.get(16) || names.get(1) || "");
  if (!family) refuse("no family name");
  const os2 = tables.get("OS/2");
  // without OS/2 (old Mac fonts): regular, and nothing restricts embedding
  const weight = os2 && os2.length >= 6 ? Math.min(900, Math.max(100, u16(os2, 4))) : 400;
  const fsType = os2 && os2.length >= 10 ? u16(os2, 8) : 0;
  const italic = os2 && os2.length >= 64 ? (u16(os2, 62) & 1) === 1 : false;
  const id = licenceId(names.get(13) ?? "", names.get(14) ?? "");
  // usage bits 0-3: only "restricted licence embedding" (bit 1) alone forbids passing the file on
  const restricted = (fsType & 0xf) === 2;
  return {
    family,
    subfamily: sanitise(names.get(17) || names.get(2) || "") || "Regular",
    weight,
    italic,
    licence: restricted ? `${id} (restricted embedding)` : id,
  };
}

/**
 * Name ids 1, 2, 13, 14, 16 and 17. Windows Unicode (US English first, then any language), then Unicode, then
 * Mac Roman read as Latin-1.
 */
function nameStrings(t: Uint8Array): Map<number, string> {
  const count = u16(t, 2);
  const strings = u16(t, 4);
  const best = new Map<number, { rank: number; text: string }>();
  for (let i = 0; i < count; i++) {
    const at = 6 + 12 * i;
    const [platform, encoding, language, id, length, offset] = [0, 2, 4, 6, 8, 10].map((k) =>
      u16(t, at + k),
    ) as [number, number, number, number, number, number];
    if (![1, 2, 13, 14, 16, 17].includes(id)) continue;
    const rank =
      platform === 3 && (encoding === 1 || encoding === 10)
        ? language === 0x409
          ? 0
          : 1
        : platform === 0
          ? 2
          : platform === 1 && encoding === 0
            ? 3
            : -1;
    if (rank < 0 || rank >= (best.get(id)?.rank ?? 4)) continue;
    const start = strings + offset;
    if (start + length > t.length) refuse("a name runs past the end of its table");
    const raw = t.subarray(start, start + Math.min(length, MAX_NAME_BYTES));
    let text = "";
    if (rank === 3) for (const c of raw) text += String.fromCharCode(c);
    else
      for (let k = 0; k + 1 < raw.length; k += 2)
        text += String.fromCharCode(((raw[k] as number) << 8) | (raw[k + 1] as number));
    best.set(id, { rank, text });
  }
  return new Map([...best].map(([id, v]) => [id, v.text]));
}

/** A family name as the document accepts it: other characters become spaces, runs of spaces one. */
function sanitise(name: string): string {
  let out = "";
  for (const c of name) out += /^[A-Za-z0-9 _-]$/.test(c) ? c : " ";
  out = out.split(" ").filter(Boolean).join(" ");
  const first = out.search(/[A-Za-z0-9]/); // once: cutting one leading character at a time is quadratic
  return first < 0 ? "" : out.slice(first, first + 64).trim();
}

/** The licences a font says it is under, by the words of its licence description or URL. */
const LICENCES: readonly [id: string, marks: readonly string[]][] = [
  ["OFL-1.1", ["open font license", "scripts.sil.org/ofl", "openfontlicense.org"]],
  ["UFL-1.0", ["ubuntu font licence", "ubuntu font license"]],
  ["Apache-2.0", ["apache license", "apache.org/licenses/license-2.0"]],
  ["CC0-1.0", ["cc0", "creativecommons.org/publicdomain/zero"]],
  ["MIT", ["mit license", "opensource.org/licenses/mit"]],
];
function licenceId(text: string, url: string): string {
  const said = `${text}\n${url}`.toLowerCase();
  return LICENCES.find(([, marks]) => marks.some((m) => said.includes(m)))?.[0] ?? "unknown";
}
