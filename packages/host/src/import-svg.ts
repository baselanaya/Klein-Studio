import {
  auditSvg,
  type LayoutHint,
  MAX_SVG_BYTES,
  parseXml,
  SvgRefused,
  svgSize,
  type XmlEl,
} from "@klein/render";
import { z } from "zod";

/** The text of an SVG file: UTF-8, within the cap, or a plain refusal. */
export function svgText(bytes: Uint8Array): string {
  if (bytes.length > MAX_SVG_BYTES) throw new SvgRefused(`larger than ${MAX_SVG_BYTES / 2 ** 20} MiB`);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new SvgRefused("not UTF-8 text");
  }
}

/** Reads an SVG file as untrusted input: its size and what an import would drop, or throws why it is refused. */
export function checkSvg(bytes: Uint8Array): { width: number; height: number; warnings: string[] } {
  const root = parseXml(svgText(bytes));
  const warnings = auditSvg(root);
  layoutHints(root, (m) => warnings.includes(m) || warnings.push(m));
  return { ...svgSize(root), warnings };
}

/** The most layout hint JSON one SVG may carry. */
const MAX_HINT_BYTES = 256 * 1024;
const num = z.number().min(-1e6).max(1e6);
const side = z.number().min(0).max(1e6);
const sizing = z.enum(["fixed", "hug", "fill"]).optional();
const hint = z.strictObject({
  x: num,
  y: num,
  width: side,
  height: side,
  layout: z.enum(["row", "column"]).optional(),
  gap: z.number().min(-10_000).max(1e6).optional(),
  padding: z.tuple([side, side, side, side]).optional(),
  mainAlign: z.enum(["start", "center", "end", "space-between"]).optional(),
  crossAlign: z.enum(["start", "center", "end", "baseline"]).optional(),
  wrap: z.boolean().optional(),
  w: sizing,
  h: sizing,
  absolute: z.boolean().optional(),
  radius: side.optional(),
  clip: z.boolean().optional(),
});
/** `<metadata id="klein-layout">`: the auto layout of a design tool's frames, by layer id (plugins/figma). */
export const LayoutHints = z.strictObject({
  version: z.literal(1),
  layers: z
    .record(z.string().min(1).max(200), hint)
    .refine((r) => Object.keys(r).length <= 10_000, "at most 10,000 layers"),
});

/** The layout hints an SVG carries, by layer id; a hint that is not data of the expected shape is warned about and skipped. */
export function layoutHints(root: XmlEl, warn: (m: string) => void): Map<string, LayoutHint> {
  const found = [root, ...root.children.filter((c): c is XmlEl => typeof c !== "string" && c.name === "defs")]
    .flatMap((el) => el.children)
    .find(
      (c): c is XmlEl =>
        typeof c !== "string" && c.name === "metadata" && c.attrs.get("id") === "klein-layout",
    );
  if (!found) return new Map();
  const text = found.children.filter((c) => typeof c === "string").join("");
  if (text.length > MAX_HINT_BYTES) {
    warn(`the layout hint is larger than ${MAX_HINT_BYTES / 1024} KiB and is not read`);
    return new Map();
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    warn("the layout hint is not JSON and is not read");
    return new Map();
  }
  const got = LayoutHints.safeParse(json);
  if (!got.success) {
    warn(`the layout hint is not read: ${got.error.issues[0]?.message ?? "bad shape"}`);
    return new Map();
  }
  // a Map, so a layer id such as "__proto__" is only ever a key
  return new Map(Object.entries(got.data.layers) as [string, LayoutHint][]);
}
