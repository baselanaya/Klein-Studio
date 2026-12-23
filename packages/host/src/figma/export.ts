/**
 * `klein export figma`: a document (or one node of it) in Figma's file shape for the plugin to rebuild, with the
 * sizes Klein's layout gives hugging and filling layers, and the images the layers use inline.
 */
import { childrenOf, type Doc, evaluate, type Id, serialize } from "@klein/core";
import { assetStore } from "../assets.ts";
import { stillEnv } from "../still.ts";
import { type Boxes, toFigma } from "./to-figma.ts";

export async function exportToFigma(doc: Doc, assetsDir: string, node?: Id) {
  const env = await stillEnv(assetsDir, doc);
  const boxes = new Map<string, { w: number; h: number }>();
  const tops = [...doc.nodes.values()].filter((n) => n.kind === "page").flatMap((p) => childrenOf(doc, p.id));
  for (const top of tops) {
    if (top.kind === "scene") continue;
    for (const l of evaluate(doc, top.id, 0, env).layers)
      if (!l.addr.includes("/")) boxes.set(l.addr, l.size);
  }
  const store = assetStore(assetsDir);
  const images: Record<string, string> = {};
  for (const n of doc.nodes.values())
    for (const p of [
      n.props.fills,
      n.props.strokes,
      n.props.asset ? [{ kind: "image", asset: n.props.asset }] : [],
    ])
      for (const paint of Array.isArray(p) ? p : []) {
        const asset = (paint as { kind?: unknown; asset?: unknown }).asset;
        if (typeof asset !== "string" || asset in images) continue;
        const file = store.read(asset);
        if (file && file.w > 0) images[asset] = Buffer.from(file.bytes).toString("base64");
      }
  return toFigma(JSON.parse(serialize(doc)), { boxes: boxes as Boxes, images, ...(node ? { node } : {}) });
}
