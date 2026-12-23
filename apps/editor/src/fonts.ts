import { childrenOf, type Doc } from "@klein/core";
import type { Renderer } from "@klein/render";
import { fromDaemon, type ReadAsset } from "./assets.ts";

/**
 * The document's fonts, for the renderer: each font node's file fetched from the daemon by hash
 * (`/asset/<doc key>/<hash>`) and added under its family once. `onLoad` runs after each one is added, so what uses
 * it is laid out and drawn again. A tab shows one document, so no other document's fonts are ever in its renderer;
 * a bundled family is refused by the renderer. shortcut: a font node deleted while the tab is open still draws
 * until it reloads (the daemon's stills drop it at once); make a new renderer when that difference matters.
 */
export function createDocFonts(
  key: string,
  renderer: Renderer,
  onLoad: () => void,
  read: ReadAsset = fromDaemon(key),
) {
  const asked = new Map<string, Promise<void>>();
  return {
    /** Starts fetching the fonts `doc` names; resolves once each has been added or has failed. */
    load(doc: Doc): Promise<void> {
      const waits: Promise<void>[] = [];
      for (const n of childrenOf(doc, doc.root)) {
        const { family, asset } = n.props as { family?: unknown; asset?: unknown };
        if (n.kind !== "font" || typeof family !== "string" || typeof asset !== "string") continue;
        const id = `${asset}|${family}`;
        let wait = asked.get(id);
        if (!wait) {
          wait = read(asset)
            .catch(() => null)
            .then((bytes) => {
              if (bytes && renderer.addFont(family, bytes)) onLoad();
            })
            .catch(() => {}); // not there: the text falls back, and lint says the font is missing
          asked.set(id, wait);
        }
        waits.push(wait);
      }
      return Promise.all(waits).then(() => {});
    },
  };
}
