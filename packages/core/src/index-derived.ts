import type { Doc, Id, Node } from "./types.ts";

/** Sibling order: by order key, ties broken by id. Plain code-unit comparison, so it is the same everywhere. */
export const byOrder = (a: Node, b: Node): number =>
  a.order < b.order ? -1 : a.order > b.order ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

const none: readonly Node[] = [];
const cache = new WeakMap<Doc, Map<Id, Node[]>>();

/** The children of `id` in sibling order. Derived from `parent` and `order`, memoised per document. */
export function childrenOf(doc: Doc, id: Id): readonly Node[] {
  let index = cache.get(doc);
  if (!index) {
    index = new Map();
    for (const node of doc.nodes.values()) {
      if (node.parent === null) continue;
      const list = index.get(node.parent);
      if (list) list.push(node);
      else index.set(node.parent, [node]);
    }
    for (const list of index.values()) list.sort(byOrder);
    cache.set(doc, index);
  }
  return index.get(id) ?? none;
}
