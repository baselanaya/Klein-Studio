import type { Id, Node } from "./types.ts";

/** Layout and flattening recurse once per level, so depth is bounded; the count bounds memory and time. */
export const MAX_NODES = 50_000;
/** The document node is level 1. */
export const MAX_DEPTH = 64;

/** Why a node table is too big or too deep, if it is. Never recurses. */
export function limitProblem(nodes: ReadonlyMap<Id, Node>): string | undefined {
  if (nodes.size > MAX_NODES)
    return `a document holds at most ${MAX_NODES} nodes; this would be ${nodes.size}`;
  const depth = new Map<Id, number>();
  for (const start of nodes.values()) {
    const path: Node[] = [];
    let n: Node | undefined = start;
    // walk up to a node whose depth is known; the length check ends a walk on a cycle
    for (
      ;
      n && !depth.has(n.id) && path.length <= nodes.size;
      n = n.parent === null ? undefined : nodes.get(n.parent)
    )
      path.push(n);
    let d = (n && depth.get(n.id)) ?? 0;
    for (const p of path.toReversed()) depth.set(p.id, ++d);
    if (d > MAX_DEPTH)
      return `a document is at most ${MAX_DEPTH} levels deep; "${start.id}" would be at level ${d}`;
  }
  return;
}
