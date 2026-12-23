import { brotliDecompressSync } from "node:zlib";
import { canCopy } from "@klein/codegen";
import { childrenOf, type Op } from "@klein/core";
import { FONTS, fontInfo } from "@klein/render";
import { assetStore } from "./assets.ts";
import { Refused } from "./sandbox.ts";
import type { Ctx } from "./tools.ts";
import type { OpenDoc } from "./workspace.ts";

/**
 * Keeps a TTF, OTF or WOFF2 file and adds a font node with its family, style and licence to the document, in one
 * transaction. The same file again returns the node it already has. Throws an Error with a plain message.
 */
export function importFont(
  ctx: Ctx,
  o: OpenDoc & { root: string },
  bytes: Uint8Array,
): {
  hash: string;
  kind: "font";
  width: 0;
  height: 0;
  family: string;
  licence: string;
  warnings?: string[];
} {
  // read first: what the parser refuses is never stored
  const info = fontInfo(bytes, brotliDecompressSync);
  if (FONTS.some((f) => f.family === info.family))
    throw new Error(`${info.family} is bundled with Klein: text can use it without importing it`);
  const kinds = ctx.persona?.only_kinds;
  if (kinds && !kinds.includes("font"))
    throw new Refused(
      "not-allowed",
      `persona ${ctx.persona?.name} changes only ${kinds.join(", ")}; this would add a font`,
    );
  const hash = assetStore(o.assetsDir).add(bytes);
  const doc = o.session.doc;
  const had = childrenOf(doc, doc.root).find((n) => n.kind === "font" && n.props.asset === hash);
  const kept = had?.props as { family?: string; licence?: string } | undefined;
  const family = kept?.family ?? info.family;
  const licence = kept?.licence ?? info.licence;
  if (!had) {
    const ops = [
      {
        op: "create",
        kind: "font",
        name: `${info.family} ${info.subfamily}`,
        at: { parent: doc.root },
        props: { family, weight: info.weight, italic: info.italic, asset: hash, licence },
      },
    ] as Op[];
    const r = o.session.apply({ actor: ctx.actor, label: `Add font ${info.family} ${info.subfamily}`, ops });
    if (!r.ok) throw new Error(r.problems.map((p) => p.message).join("; "));
  }
  const warnings = canCopy(licence)
    ? []
    : [
        licence === "unknown"
          ? "the font's licence was not recognised: code export names the family but does not copy the file"
          : `the font's licence (${licence}) does not allow passing the file on: code export names the family but does not copy it`,
      ];
  return {
    hash,
    kind: "font",
    width: 0,
    height: 0,
    family,
    licence,
    ...(warnings.length ? { warnings } : {}),
  };
}
