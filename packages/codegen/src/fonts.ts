import { childrenOf, DEFAULTS, type Doc } from "@klein/core";
import type { CodeFile } from "./index.ts";

/** Licences that let a font file be passed on with an export, as font import records them (SPDX ids). */
const REDISTRIBUTABLE = new Set(["OFL-1.1", "Apache-2.0", "MIT", "UFL-1.0", "CC0-1.0"]);

/** Whether an export may carry the font file. Anything else, "unknown" and a restricted embedding included, may not. */
export const canCopy = (licence: string | undefined): boolean => REDISTRIBUTABLE.has(licence ?? "");

const FORMATS = { ttf: "truetype", otf: "opentype", woff2: "woff2" } as const;
export type FontExt = keyof typeof FORMATS;
/** A font file Klein ships: its family, file name, CSS weight (a range for a variable font) and licence file. */
export type BundledFont = { family: string; file: string; weight: string; licence: string };
const FAMILY = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,63}$/;
const HASH = /^[0-9a-f]{64}$/;

/**
 * The document's fonts of the families the code uses: `@font-face` rules for `fonts/<hash>.<ext>` beside the CSS
 * file, and those files (`asset` set: the host copies the bytes), for each font whose licence allows it. A font that
 * may not be copied, or whose file is missing (`ext` gives none), is left to its family name, with a warning.
 */
export function fontFaces(
  doc: Doc,
  families: ReadonlySet<string>,
  ext: ((asset: string) => FontExt | undefined) | undefined,
  warn: (message: string) => void,
  bundled: readonly BundledFont[] = [],
): { css: string[]; files: CodeFile[] } {
  const css: string[] = [];
  const files: CodeFile[] = [];
  const own = new Set<unknown>();
  for (const n of childrenOf(doc, doc.root)) {
    if (n.kind !== "font") continue;
    own.add(n.props.family);
    const { family, asset, weight, italic, licence } = { ...DEFAULTS.font, ...n.props } as {
      family?: unknown;
      asset?: unknown;
      weight: number;
      italic: boolean;
      licence: string;
    };
    if (typeof family !== "string" || !FAMILY.test(family) || !families.has(family)) continue;
    if (typeof asset !== "string" || !HASH.test(asset)) continue;
    if (!canCopy(licence)) {
      warn(
        `font "${family}": its licence (${licence}) does not allow copying the file; the code names the family, so install or host it yourself`,
      );
      continue;
    }
    const e = ext?.(asset);
    if (!e) {
      warn(`font "${family}": its file is not beside the document; the code names the family only`);
      continue;
    }
    const path = `fonts/${asset}.${e}`;
    if (!files.some((f) => f.path === path)) files.push({ path, text: "", asset });
    css.push(
      "@font-face {",
      `  font-family: "${family}";`,
      `  src: url("./${path}") format("${FORMATS[e]}");`,
      `  font-weight: ${Number(weight)};`,
      `  font-style: ${italic === true ? "italic" : "normal"};`,
      "  font-display: swap;",
      "}",
    );
  }
  for (const f of bundled) {
    if (!families.has(f.family) || own.has(f.family)) continue;
    const ext = f.file.slice(f.file.lastIndexOf(".") + 1) as FontExt;
    for (const name of [f.file, f.licence])
      if (!files.some((x) => x.path === `fonts/${name}`))
        files.push({ path: `fonts/${name}`, text: "", bundled: name });
    css.push(
      "@font-face {",
      `  font-family: "${f.family}";`,
      `  src: url("./fonts/${f.file}") format("${FORMATS[ext]}");`,
      `  font-weight: ${f.weight};`,
      "  font-style: normal;",
      "  font-display: swap;",
      "}",
    );
  }
  return { css, files };
}
