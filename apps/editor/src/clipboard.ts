import {
  childrenOf,
  type Doc,
  type Id,
  type Kind,
  type Op,
  type Place,
  PROPS,
  type TempRef,
} from "@klein/core";
import { outermost } from "./manip.ts";

/**
 * Layers on the system clipboard, as text: the browser owns the clipboard (the copy, cut and paste events), and
 * text is the one format every browser lets a page write. What is pasted goes through the same validation as any
 * other transaction, so text from elsewhere that happens to look like this can do no more than an agent can.
 */
type Clip = {
  klein: "clip";
  version: 1;
  /** Parents before children; `parent` is an index into this list, or null for a layer that was selected. */
  nodes: { kind: string; name: string; parent: number | null; props: Record<string, unknown> }[];
};

/** The selected layers and everything in them, as clipboard text. */
export function copyData(doc: Doc, ids: readonly Id[]): string {
  const nodes: Clip["nodes"] = [];
  const add = (id: Id, parent: number | null) => {
    const node = doc.nodes.get(id);
    if (!node) return;
    const at =
      nodes.push({ kind: node.kind, name: node.name, parent, props: node.props as Record<string, unknown> }) -
      1;
    for (const child of childrenOf(doc, id)) add(child.id, at);
  };
  for (const id of outermost(doc, ids)) add(id, null);
  return JSON.stringify({ klein: "clip", version: 1, nodes } satisfies Clip);
}

const MAX = 5000; // one paste is one transaction; the document's own limits are checked when it is applied

/** The ops that create what was copied, at a place. Null if the text is not layers Klein copied. */
export function pasteOps(text: string, at: Place): { ops: Op[]; refs: TempRef[] } | null {
  let clip: Clip;
  try {
    clip = JSON.parse(text);
  } catch {
    return null;
  }
  if (clip?.klein !== "clip" || clip.version !== 1 || !Array.isArray(clip.nodes)) return null;
  if (!clip.nodes.length || clip.nodes.length > MAX) return null;
  const ref = (i: number) => `$paste${i}` as TempRef;
  const refs: TempRef[] = [];
  const ops: Op[] = [];
  for (const [i, n] of clip.nodes.entries()) {
    const inside = n?.parent ?? null;
    const layer =
      typeof n?.kind === "string" &&
      Object.hasOwn(PROPS, n.kind) &&
      n.kind !== "document" &&
      n.kind !== "page";
    if (!layer || typeof n.name !== "string" || typeof n.props !== "object" || n.props === null) return null;
    if (inside !== null && !(Number.isInteger(inside) && inside >= 0 && inside < i)) return null;
    if (inside === null) refs.push(ref(i));
    ops.push({
      op: "create",
      ref: ref(i),
      kind: n.kind as Kind,
      name: n.name,
      at: inside === null ? at : { parent: ref(inside) },
      props: n.props,
    });
  }
  return { ops, refs };
}
