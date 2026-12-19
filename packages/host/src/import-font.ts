import type { Ctx } from "./tools.ts";
import type { OpenDoc } from "./workspace.ts";

/** Keeps a TTF, OTF or WOFF2 file and adds a font node with its family, style and licence to the document. */
export function importFont(
  _ctx: Ctx,
  _o: OpenDoc & { root: string },
  _bytes: Uint8Array,
): { hash: string; kind: "font"; width: 0; height: 0; family: string; licence: string } {
  throw new Error("font import is not built yet");
}
