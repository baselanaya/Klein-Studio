/**
 * `klein import figma`: a Figma file through Figma's REST API, or a file the Klein plugin exported, as a Klein
 * document with its image fills in the document's assets. The translation itself is from-figma.ts.
 */
import type { Doc } from "@klein/core";
import { assetStore, MAX_IMAGE_BYTES, sniff } from "../assets.ts";
import { type ClientOptions, FigmaHttpError, figmaClient, MAX_FILE_JSON_BYTES } from "./client.ts";
import { FigmaRefused, fromFigma, oneLine } from "./from-figma.ts";
import type { FigmaFile, FigmaNode, FigmaVariables } from "./rest.ts";

/** At most this many images are fetched or read for one import. */
export const MAX_IMAGES = 500;
/** All of one import's images together. */
const MAX_IMAGES_TOTAL = 512 * 2 ** 20;

export type ImportResult = { doc: Doc; warnings: string[]; images: number };

/** Every imageRef the file's fills, strokes and text styles use. */
export function imageRefs(root: unknown): Set<string> {
  const refs = new Set<string>();
  const stack: unknown[] = [root];
  for (let n = stack.pop(); n !== undefined; n = stack.pop()) {
    if (typeof n !== "object" || n === null) continue;
    const o = n as Record<string, unknown>;
    if (o.type === "IMAGE" && typeof o.imageRef === "string") refs.add(o.imageRef);
    for (const v of Object.values(o)) if (typeof v === "object" && v !== null) stack.push(v);
  }
  return refs;
}

/** Keeps image bytes in the document's assets: images only, each within the caps. */
function keeper(assetsDir: string, warn: (m: string) => void) {
  const store = assetStore(assetsDir);
  const hashes = new Map<string, string>();
  let total = 0;
  return {
    hashes,
    keep(ref: string, bytes: Uint8Array) {
      total += bytes.byteLength;
      if (total > MAX_IMAGES_TOTAL)
        return warn(`images past ${MAX_IMAGES_TOTAL / 2 ** 20} MiB in all: left out`);
      if (!sniff(bytes)) return warn("image fills that are not PNG, JPEG or WebP (GIFs, say): left out");
      try {
        hashes.set(ref, store.add(bytes));
      } catch (e) {
        warn(`image fills Klein refused: ${(e as Error).message}`);
      }
    },
  };
}

/** A count per message, so a warning said for every image is said once. */
function tally() {
  const counts = new Map<string, number>();
  return {
    add: (raw: string) => {
      const m = oneLine(raw).slice(0, 300);
      counts.set(m, (counts.get(m) ?? 0) + 1);
    },
    lines: () => [...counts].map(([m, n]) => (n > 1 ? `${m} (${n})` : m)),
  };
}

/** A file from Figma's REST API: the file, its local variables where the plan allows, and its image fills. */
export async function importFromApi(
  key: string,
  opts: ClientOptions & { nodes?: readonly string[]; assetsDir: string },
): Promise<ImportResult> {
  const api = figmaClient(opts);
  const notes = tally();
  const query: Record<string, string> = { geometry: "paths" };
  if (opts.nodes?.length) query.ids = opts.nodes.join(",");
  const file = (await api.getJson(
    `/v1/files/${encodeURIComponent(key)}`,
    query,
    MAX_FILE_JSON_BYTES,
  )) as FigmaFile;

  let variables: FigmaVariables | undefined;
  try {
    const got = (await api.getJson(`/v1/files/${encodeURIComponent(key)}/variables/local`)) as {
      meta?: FigmaVariables;
    };
    variables = got.meta;
  } catch (e) {
    if (!(e instanceof FigmaHttpError)) throw e;
    notes.add(
      e.status === 403
        ? "variables: Figma's REST API serves them on Enterprise plans only (403); bound values are kept as plain values. The Klein plugin's export carries them on every plan"
        : `variables: not read (${e.message})`,
    );
  }

  const refs = imageRefs(file.document);
  const kept = keeper(opts.assetsDir, notes.add);
  if (refs.size) {
    const got = (await api.getJson(`/v1/files/${encodeURIComponent(key)}/images`)) as {
      meta?: { images?: Record<string, unknown> };
    };
    const urls = got.meta?.images ?? {};
    let n = 0;
    for (const ref of refs) {
      // only what the images endpoint answered: a URL inside the file itself is never fetched
      const url = Object.hasOwn(urls, ref) ? urls[ref] : undefined;
      if (typeof url !== "string") continue;
      if (++n > MAX_IMAGES) {
        notes.add(`image fills past the first ${MAX_IMAGES}: left out`);
        break;
      }
      try {
        kept.keep(ref, await api.download(url, MAX_IMAGE_BYTES));
      } catch (e) {
        if (!(e instanceof FigmaHttpError)) throw e;
        notes.add(`image fills that did not download: left out (${e.message})`);
      }
    }
  }
  const r = fromFigma(file, {
    images: kept.hashes,
    ...(variables ? { variables } : {}),
    ...(opts.nodes?.length ? { nodes: opts.nodes } : {}),
  });
  return { doc: r.doc, warnings: [...notes.lines(), ...r.warnings], images: kept.hashes.size };
}

/** A file the Klein plugin (or `klein export figma`) wrote: the same shape, images inline as base64. */
export function importFromJson(
  json: unknown,
  opts: { nodes?: readonly string[]; assetsDir: string },
): ImportResult {
  if (typeof json !== "object" || json === null || !("document" in json))
    throw new FigmaRefused("not a Figma file export: it has no document");
  const file = json as FigmaFile;
  const notes = tally();
  const kept = keeper(opts.assetsDir, notes.add);
  const inline = typeof file.images === "object" && file.images !== null ? file.images : {};
  let n = 0;
  for (const ref of imageRefs(file.document as FigmaNode)) {
    const b64 = Object.hasOwn(inline, ref) ? inline[ref] : undefined;
    if (typeof b64 !== "string") continue;
    if (++n > MAX_IMAGES) {
      notes.add(`image fills past the first ${MAX_IMAGES}: left out`);
      break;
    }
    if (b64.length > (MAX_IMAGE_BYTES * 4) / 3 + 4) {
      notes.add(`images larger than ${MAX_IMAGE_BYTES / 2 ** 20} MiB: left out`);
      continue;
    }
    kept.keep(ref, new Uint8Array(Buffer.from(b64, "base64")));
  }
  const r = fromFigma(file, { images: kept.hashes, ...(opts.nodes?.length ? { nodes: opts.nodes } : {}) });
  return { doc: r.doc, warnings: [...notes.lines(), ...r.warnings], images: kept.hashes.size };
}
