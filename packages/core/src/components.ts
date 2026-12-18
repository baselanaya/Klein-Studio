import type { Op } from "./apply.ts";
import { childrenOf } from "./index-derived.ts";
import { resolveDoc, withoutInternal } from "./resolve.ts";
import type { Doc, Id, Node, TempRef } from "./types.ts";

/**
 * Ops that replace an instance with plain frames drawing what it draws now, overrides and all, in its place.
 * Nested instances are detached too. Empty when `instance` is not an instance.
 */
export function detachOps(doc: Doc, instance: Id): Op[] {
  const node = doc.nodes.get(instance);
  const drawn = resolveDoc(doc).nodes.get(instance);
  if (node?.kind !== "instance" || !drawn || node.parent === null) return [];
  const resolved = resolveDoc(doc);
  const ops: Op[] = [];
  const visit = (n: Node, parent: Id | TempRef, first: boolean) => {
    const ref: TempRef = `$detach${ops.length}`;
    ops.push({
      op: "create",
      ref,
      kind: n.kind,
      name: n.name,
      at: first ? { parent, after: instance } : { parent },
      props: withoutInternal(n.props),
    });
    for (const child of childrenOf(resolved, n.id)) visit(child, ref, false);
  };
  visit(drawn, node.parent, true);
  ops.push({ op: "delete", id: instance });
  return ops;
}
