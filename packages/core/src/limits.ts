import { childrenOf } from "./index-derived.ts";
import type { Doc, Id, Node } from "./types.ts";

/** Layout and flattening recurse once per level, so depth is bounded; the count bounds memory and time. */
export const MAX_NODES = 50_000;
/** The document node is level 1. */
export const MAX_DEPTH = 64;
/** The longest scene a video export takes. A longer scene may be drafted (the schema allows an hour); lint says so. */
export const MAX_EXPORT_SECONDS = 120;

/**
 * The components an instance may show besides its own through instance-swap properties: every value of its
 * `properties`, of its component's variant layers' and of its `o:…:properties` overrides that names a component.
 * Counted as if all were shown at once, which can only over-count.
 */
export function swapsOf(nodes: ReadonlyMap<Id, Node>, instance: Node): Id[] {
  const out = new Set<Id>();
  const add = (values: unknown) => {
    if (typeof values !== "object" || values === null) return;
    for (const v of Object.values(values)) {
      const c = typeof v === "string" ? nodes.get(v as Id) : undefined;
      if (c?.kind === "frame" && c.props.component === true) out.add(c.id);
    }
  };
  add(instance.props.properties);
  for (const [k, v] of Object.entries(instance.props)) if (k.endsWith(":properties")) add(v);
  const c = nodes.get(instance.props.component as Id);
  const variants = c?.props.variants;
  if (typeof variants === "object" && variants !== null)
    for (const layer of Object.values(variants))
      if (typeof layer === "object" && layer !== null)
        for (const [k, v] of Object.entries(layer))
          if (k === "properties" || k.endsWith(":properties")) add(v);
  return [...out];
}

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
  return expansionProblem(nodes, depth);
}

/**
 * Instances expand into copies of their components (resolve.ts), so they count as the nodes and levels they
 * become: a few components that each hold many instances of the one before would otherwise multiply into
 * billions of nodes. Each component's expanded size and height is worked out once. `depth` is every node's level.
 */
function expansionProblem(nodes: ReadonlyMap<Id, Node>, depth: ReadonlyMap<Id, number>): string | undefined {
  const doc: Doc = { version: 0, root: "" as Id, nodes };
  type Size = { size: number; height: number };
  const known = new Map<Id, Size>();
  const open = new Set<Id>();
  /** What an instance of `id` adds below itself; a component inside its own chain adds nothing (resolve draws it empty). */
  const component = (id: Id, chain: number): Size => {
    const c = nodes.get(id);
    if (c?.kind !== "frame" || c.props.component !== true || open.has(id)) return { size: 0, height: 0 };
    if (chain > MAX_DEPTH) return { size: 0, height: Number.POSITIVE_INFINITY };
    const seen = known.get(id);
    if (seen) return seen;
    open.add(id);
    const out = below(c, chain);
    open.delete(id);
    known.set(id, out);
    return out;
  };
  /** The nodes under `n` once expanded, and how many levels they span. */
  const below = (n: Node, chain: number): Size => {
    let size = 0;
    let height = 0;
    for (const child of childrenOf(doc, n.id)) {
      const inner = child.kind === "instance" ? shown(child, chain + 1) : below(child, chain);
      size += 1 + inner.size;
      height = Math.max(height, 1 + inner.height);
    }
    return { size, height };
  };
  /**
   * What an instance adds below itself, not counting its own children: its component, plus every component it may
   * swap in. A swapped-in component replaces an instance somewhere inside its component, so it is counted at the
   * bottom of it (heights add), which can only over-count.
   */
  const expanded = (n: Node, chain: number): Size => {
    const own = component(n.props.component as Id, chain);
    const swaps = swapsOf(nodes, n).map((id) => component(id, chain));
    return {
      size: own.size + swaps.reduce((a, s) => a + s.size, 0),
      height: own.height + Math.max(0, ...swaps.map((s) => s.height)),
    };
  };
  /** An instance inside a component: what it expands to, and its children (slot content) below the deepest slot. */
  const shown = (n: Node, chain: number): Size => {
    const e = expanded(n, chain);
    const kids = below(n, chain);
    return { size: e.size + kids.size, height: e.height + kids.height };
  };
  const cycle = componentCycle(nodes);
  if (cycle) return cycle; // with none, each component's size below is the same wherever it is counted
  // how far the instances above a node push it down once expanded: its slot is somewhere inside each of them
  const lifts = new Map<Id, number>();
  const lift = (n: Node): number => {
    const known = lifts.get(n.id);
    if (known !== undefined) return known;
    const parent = n.parent === null ? undefined : nodes.get(n.parent);
    const l = parent ? lift(parent) + (parent.kind === "instance" ? expanded(parent, 1).height : 0) : 0;
    lifts.set(n.id, l);
    return l;
  };
  let total = nodes.size;
  for (const n of nodes.values()) {
    // an instance's own children (slot content) are real nodes, counted where they are
    const e = n.kind === "instance" ? expanded(n, 1) : { size: 0, height: 0 };
    total += e.size;
    const level = (depth.get(n.id) ?? 0) + lift(n) + e.height;
    if (level > MAX_DEPTH)
      return `a document is at most ${MAX_DEPTH} levels deep; once instances expand, "${n.id}" would reach level ${level}`;
  }
  if (total > MAX_NODES)
    return `a document holds at most ${MAX_NODES} nodes, counting what instances expand to; this would be ${total}`;
  return;
}

/** A component that holds an instance of itself, directly or through other components, if there is one. */
export function componentCycle(nodes: ReadonlyMap<Id, Node>): string | undefined {
  const uses = new Map<Id, Set<Id>>(); // component -> the components its instances show
  for (const n of nodes.values()) {
    if (n.kind !== "instance") continue;
    for (let up = n.parent === null ? undefined : nodes.get(n.parent); up; ) {
      if (up.kind === "frame" && up.props.component === true) {
        const set = uses.get(up.id) ?? new Set<Id>();
        set.add(n.props.component as Id);
        for (const s of swapsOf(nodes, n)) set.add(s);
        uses.set(up.id, set);
      }
      up = up.parent === null ? undefined : nodes.get(up.parent);
    }
  }
  // depth first with a stack of its own: a file may chain tens of thousands of components, past the call stack
  const done = new Set<Id>();
  for (const start of uses.keys()) {
    if (done.has(start)) continue;
    const path: Id[] = [start];
    const onPath = new Set<Id>(path);
    const todo = [(uses.get(start) ?? new Set<Id>()).values()];
    for (let it = todo.at(-1); it; it = todo.at(-1)) {
      const next = it.next();
      if (next.done) {
        const c = path.pop() as Id;
        onPath.delete(c);
        done.add(c);
        todo.pop();
      } else if (onPath.has(next.value)) {
        const ring = [...path.slice(path.indexOf(next.value)), next.value];
        return `a component cannot show itself: ${ring.map((id) => `"${id}"`).join(" holds ")}`;
      } else if (!done.has(next.value)) {
        path.push(next.value);
        onPath.add(next.value);
        todo.push((uses.get(next.value) ?? new Set<Id>()).values());
      }
    }
  }
  return;
}
