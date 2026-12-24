import { z } from "zod";
import { childrenOf } from "./index-derived.ts";
import { componentCycle, limitProblem, MAX_DEPTH, MAX_NODES } from "./limits.ts";
import { blockIssues, blockName } from "./motion.ts";
import { orderBetween } from "./order.ts";
import { linkIssues } from "./prototype.ts";
import { resolveDoc, sourceOf } from "./resolve.ts";
import {
  CHILD_KINDS,
  isTempRef,
  KINDS,
  OVERRIDE,
  PROPS,
  pathOf,
  VARIANT_KEY,
  validateProps,
} from "./schema.ts";
import { screenIssues } from "./stage.ts";
import type { Doc, Id, Kind, Node, Problem, ProblemCode, TempRef } from "./types.ts";

/** Where a node goes. `after: null` is first, `before: null` or neither is last; `after` wins if both are given. */
export type Place = { parent: Id | TempRef; after?: Id | TempRef | null; before?: Id | TempRef | null };
export type Op =
  | { op: "create"; ref?: TempRef; kind: Kind; name?: string; at: Place; props?: Record<string, unknown> }
  // a null value resets to the default; `name` renames; at least one of the two
  | { op: "set"; id: Id | TempRef; name?: string; props?: Record<string, unknown> }
  | { op: "copy"; id: Id | TempRef; ref?: TempRef; at: Place } // duplicates a subtree; lowers to creates
  | { op: "move"; id: Id | TempRef; at: Place }
  | { op: "delete"; id: Id | TempRef };

/** An op with refs replaced by ids and placements by order keys. In `set`, a null value means "absent". */
export type ResolvedOp =
  | {
      op: "create";
      id: Id;
      kind: Kind;
      name: string;
      parent: Id;
      order: string;
      props: Record<string, unknown>;
    }
  | { op: "set"; id: Id; prop: string; value: unknown }
  | { op: "rename"; id: Id; name: string }
  | { op: "move"; id: Id; parent: Id; order: string }
  | { op: "delete"; id: Id };

/** In a `set` change, null stands for "absent" (the default). */
export type Change =
  | { id: Id; change: "created" | "deleted" | "moved" }
  | { id: Id; change: "renamed"; before: string; after: string }
  | { id: Id; change: "set"; prop: string; before: unknown; after: unknown };

const at = z.strictObject({
  parent: z.string(),
  after: z.string().nullish(),
  before: z.string().nullish(),
});
const props = z.record(z.string(), z.unknown());
const name = z.string().max(200);
const OpShape = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.literal("create"),
    ref: z.string().optional(),
    kind: z.enum(KINDS),
    name: name.optional(),
    at,
    props: props.optional(),
  }),
  z.strictObject({ op: z.literal("set"), id: z.string(), name: name.optional(), props: props.optional() }),
  z.strictObject({ op: z.literal("copy"), id: z.string(), ref: z.string().optional(), at }),
  z.strictObject({ op: z.literal("move"), id: z.string(), at }),
  z.strictObject({ op: z.literal("delete"), id: z.string() }),
]);

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every(
      (k) =>
        Object.hasOwn(b, k) &&
        deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]),
    )
  );
}

type Nodes = Map<Id, Node>;

/** The children of `parent` in a working table, by building a child index of the whole table: not for hot paths. */
export const kids = (nodes: ReadonlyMap<Id, Node>, parent: Id): readonly Node[] =>
  childrenOf({ version: 0, root: parent, nodes }, parent);

/**
 * The order keys around a place among `parent`'s children in the working table: the first and last, and the
 * nearest below and above `key`. One pass, no index: an index of the whole table on every create made a 500-op
 * batch on a 50,000-node board take 11 s (bench-m10).
 */
/**
 * Whether a block's target goes with the nodes `going`: the node itself, or for an address the instance it is in,
 * an instance on the way, or the component's node it copies.
 */
const aimsAt = (going: ReadonlySet<Id>, target: string) =>
  target.split("/").some((id) => going.has(id as Id));

function around(nodes: ReadonlyMap<Id, Node>, parent: Id, key: string | null) {
  let first: string | null = null;
  let last: string | null = null;
  let below: string | null = null;
  let above: string | null = null;
  for (const n of nodes.values()) {
    if (n.parent !== parent) continue;
    if (first === null || n.order < first) first = n.order;
    if (last === null || n.order > last) last = n.order;
    if (key === null) continue;
    if (n.order < key && (below === null || n.order > below)) below = n.order;
    if (n.order > key && (above === null || n.order < above)) above = n.order;
  }
  return { first, last, below, above };
}

/** True if `a` is `b` or an ancestor of `b`. */
export const contains = (nodes: ReadonlyMap<Id, Node>, a: Id, b: Id): boolean => {
  for (let n = nodes.get(b); n; n = n.parent === null ? undefined : nodes.get(n.parent))
    if (n.id === a) return true;
  return false;
};

/** The nodes below `id` in tree order, and how many levels its subtree spans (1: no children). One index build. */
function below(nodes: ReadonlyMap<Id, Node>, id: Id): { list: Node[]; height: number } {
  const snap: Doc = { version: 0, root: id, nodes }; // indexed once, on first use
  const list: Node[] = [];
  let height = 1;
  const stack = childrenOf(snap, id)
    .map((n): [Node, number] => [n, 2])
    .reverse();
  for (let top = stack.pop(); top; top = stack.pop()) {
    const [n, level] = top;
    list.push(n);
    height = Math.max(height, level);
    for (const child of childrenOf(snap, n.id).toReversed()) stack.push([child, level + 1]);
  }
  return { list, height };
}

/** Why a node may not be deleted, if it may not. */
export function protectedReason(nodes: ReadonlyMap<Id, Node>, node: Node): string | undefined {
  if (node.parent === null) return "the document node cannot be deleted";
  if (node.kind !== "page") return;
  for (const other of nodes.values()) if (other.kind === "page" && other !== node) return;
  return "a document keeps at least one page";
}

export type Step = { inverse: ResolvedOp[]; changes: Change[] };

/**
 * Applies one resolved op to a mutable node table, following the convergence rules of architecture §4.2:
 * an op that has nothing to act on, would make a cycle, or changes nothing is a no-op and returns null.
 * It does not re-check kinds or property values; resolved ops come from validated ops.
 */
export function step(nodes: Nodes, op: ResolvedOp): Step | null {
  const { id } = op;
  if (op.op === "create") {
    if (nodes.has(id) || !nodes.has(op.parent)) return null;
    const { op: _, ...node } = op;
    nodes.set(id, node);
    return { inverse: [{ op: "delete", id }], changes: [{ id, change: "created" }] };
  }
  const node = nodes.get(id);
  if (!node) return null;
  if (op.op === "set") {
    const before = Object.hasOwn(node.props, op.prop) ? node.props[op.prop] : null;
    if (deepEqual(before, op.value)) return null;
    const entries = Object.entries(node.props).filter(([k]) => k !== op.prop);
    if (op.value !== null) entries.push([op.prop, op.value]);
    nodes.set(id, { ...node, props: Object.fromEntries(entries) });
    return {
      inverse: [{ op: "set", id, prop: op.prop, value: before }],
      changes: [{ id, change: "set", prop: op.prop, before, after: op.value }],
    };
  }
  if (op.op === "rename") {
    if (node.name === op.name) return null;
    nodes.set(id, { ...node, name: op.name });
    return {
      inverse: [{ op: "rename", id, name: node.name }],
      changes: [{ id, change: "renamed", before: node.name, after: op.name }],
    };
  }
  if (node.parent === null) return null; // the root is never moved or deleted
  if (op.op === "move") {
    if (!nodes.has(op.parent) || contains(nodes, id, op.parent)) return null;
    if (node.parent === op.parent && node.order === op.order) return null;
    nodes.set(id, { ...node, parent: op.parent, order: op.order });
    return {
      inverse: [{ op: "move", id, parent: node.parent, order: node.order }],
      changes: [{ id, change: "moved" }],
    };
  }
  const before: Doc = { version: 0, root: id, nodes }; // indexed on first use, before anything is removed
  const removed: Node[] = [];
  const stack = [node];
  for (let n = stack.pop(); n; n = stack.pop()) {
    removed.push(n);
    for (const child of childrenOf(before, n.id).toReversed()) stack.push(child);
  }
  for (const n of removed) nodes.delete(n.id);
  return {
    inverse: removed.map((n) => ({ ...n, op: "create", parent: n.parent as Id, props: { ...n.props } })),
    changes: removed.map((n) => ({ id: n.id, change: "deleted" })),
  };
}

/** Replays resolved ops on a document. Used for redo, undo and (later) relayed changes. */
export function applyResolved(doc: Doc, ops: readonly ResolvedOp[]): Doc {
  const nodes = new Map(doc.nodes);
  let touched = false;
  for (const op of ops) if (step(nodes, op)) touched = true;
  return touched ? { ...doc, nodes } : doc;
}

/**
 * Validates and applies a batch. All ops are checked, so every problem is reported; if there is any, nothing is
 * applied. `mint` must return a new id on each call.
 */
/** Kinds whose references are checked once the whole batch has run. */
const checked = (kind: Kind) =>
  kind === "block" || kind === "device" || kind === "instance" || kind === "comment";

/**
 * Turns an op core does not know (`icon`, `markup`, `boolean` …) into core ops, which run in its place under its
 * op_index. `doc` is the batch's working state, so earlier ops' nodes are there; `ref` names them by $ref. Lowered
 * ops may use refs that start with "$_": they are the lowering's own and are not returned. Supplied by the host.
 */
export type Lower = (
  op: Record<string, unknown>,
  at: { doc: Doc; ref: (name: string) => Id | undefined },
) => { ops: Op[] } | { problems: { code?: ProblemCode; path: string; message: string }[] };
/** At most this many ops come out of lowering in one batch: an import is bounded like any other batch. */
export const MAX_LOWERED = 20_000;
const CORE_OPS = new Set(["create", "set", "copy", "move", "delete"]);
const OWN_REF = /^\$_[A-Za-z0-9_]{1,40}$/;

export function applyBatch(
  doc: Doc,
  ops: readonly Op[],
  mint: () => Id,
  lower?: Lower,
  /** Who is writing, as a comment's `author`: from the caller's connection, never from an op. */
  author?: string,
):
  | {
      ok: true;
      doc: Doc;
      refs: Record<TempRef, Id>;
      /** Each node a copy made, by the id of the node it copies. */
      copied: Record<Id, Id>;
      changes: Change[];
      forward: ResolvedOp[];
      inverse: ResolvedOp[];
    }
  | { ok: false; problems: Problem[] } {
  const nodes = new Map(doc.nodes);
  const refs = new Map<string, Id>();
  const copied = new Map<Id, Id>();
  const failedRefs = new Set<string>();
  const problems: Problem[] = [];
  const forward: ResolvedOp[] = [];
  const steps: Step[] = [];
  /** The blocks and devices this batch wrote or moved, and the op that did it last: checked whole once every op has run. */
  const blocks = new Map<Id, number>();

  /** The last op that could have made a component hold itself: checked once every op has run. */
  let structural = -1;
  /**
   * The nodes with instances expanded, kept until an op changes which nodes an instance shows: only the address
   * and the kind of an expanded node are read from it, and a set of any other prop changes neither. A string says
   * why the nodes cannot be expanded (a component that holds itself, or a table over the limits).
   */
  let shown: Doc | undefined;
  const expand = (): Doc | string => {
    if (shown) return shown;
    const why = limitProblem(nodes);
    if (why) return why;
    shown = resolveDoc({ ...doc, nodes });
    return shown;
  };
  const work = ops.map((op, i) => ({ i, op, lowered: false }));
  let loweredCount = 0;
  for (let k = 0; k < work.length; k++) {
    const { i: opIndex, op, lowered } = work[k] as (typeof work)[number];
    const start = problems.length;
    if (op?.op === "create" || op?.op === "copy" || op?.op === "move") structural = opIndex;
    const bad = (code: ProblemCode, path: string, message: string) =>
      problems.push({ opIndex, code, path, message });
    if (lower && typeof op === "object" && op !== null && !CORE_OPS.has(op.op) && !lowered) {
      const got = lower(op as unknown as Record<string, unknown>, {
        doc: { ...doc, nodes },
        ref: (name) => (failedRefs.has(name) ? undefined : refs.get(name)),
      });
      if ("ops" in got) loweredCount += got.ops.length;
      if ("problems" in got) for (const p of got.problems) bad(p.code ?? "bad-value", p.path, p.message);
      else if (loweredCount > MAX_LOWERED)
        bad("limit", "op", `one call makes at most ${MAX_LOWERED} ops from imports; split it`);
      else work.splice(k + 1, 0, ...got.ops.map((o) => ({ i: opIndex, op: o, lowered: true })));
      continue;
    }
    const shape = OpShape.safeParse(op);
    if (!shape.success) {
      for (const issue of shape.error.issues) bad("bad-value", pathOf(issue.path) || "op", issue.message);
      continue;
    }

    /** The node a name stands for. Reports a problem if there is none, unless the op that would have made it failed. */
    let dependsOnFailure = false;
    const resolve = (name: string, path: string): Node | undefined => {
      if (failedRefs.has(name)) {
        dependsOnFailure = true;
        return;
      }
      const id = name.startsWith("$") ? refs.get(name) : (name as Id);
      const node = id === undefined ? undefined : nodes.get(id);
      if (!node)
        bad(
          "unknown-node",
          path,
          name.startsWith("$")
            ? `no earlier op in this batch creates ${name}`
            : `node "${name}" does not exist`,
        );
      return node;
    };
    const place = (parent: Node, to: Place): string | undefined => {
      if (to.after === null) return orderBetween(null, around(nodes, parent.id, null).first);
      const side = to.after !== undefined ? "after" : "before";
      const name = to[side];
      if (name == null) return orderBetween(around(nodes, parent.id, null).last, null);
      const sibling = resolve(name, `at.${side}`);
      if (!sibling) return;
      if (sibling.parent !== parent.id) {
        bad("bad-value", `at.${side}`, `"${name}" is not a child of "${to.parent}"`);
        return;
      }
      // siblings with equal order keys cannot be split, so step over the whole tie
      const near = around(nodes, parent.id, sibling.order);
      return side === "after"
        ? orderBetween(sibling.order, near.above)
        : orderBetween(near.below, sibling.order);
    };
    const checkProps = (kind: Kind, values: Record<string, unknown>) => {
      for (const [key, value] of Object.entries(values)) {
        // first: a null would otherwise reset the author, which is no more anyone's to change than to set
        if (kind === "comment" && key === "author") {
          bad("protected", "props.author", "Klein writes a comment's author: whoever makes it");
          continue;
        }
        if (value === null && Object.hasOwn(PROPS[kind].shape, key)) continue; // reset to default
        if (value === null && kind === "instance" && OVERRIDE.test(key)) continue; // an override taken away
        const r = validateProps(kind, Object.fromEntries([[key, value]]));
        if (!r.ok) for (const issue of r.issues) bad(issue.code, `props.${issue.path}`, issue.message);
        else {
          const why = oddValue(value);
          if (why) bad("bad-value", `props.${key}${why.path}`, why.message);
        }
      }
    };
    /** A nested instance's variant, set from outside it, names axes and values its component has. */
    const checkPick = (nested: Node, variant: unknown) => {
      const picking = { ...nested, props: { component: nested.props.component, variant } };
      for (const i of instanceIssues(nodes, picking))
        if (i.path.startsWith("variant.")) bad("bad-value", `props.${i.path}`, i.message);
    };
    const checkName = (name: string) => {
      const why = oddValue(name);
      if (why) bad("bad-value", "name", why.message);
    };
    /** Checked before an op runs, so a batch cannot grow past a limit on its way to failing (copies double). */
    const room = (parent: Node, added: number, height: number) => {
      let level = 0;
      for (let n: Node | undefined = parent; n; n = n.parent === null ? undefined : nodes.get(n.parent))
        level++;
      if (nodes.size + added > MAX_NODES)
        bad(
          "limit",
          "op",
          `a document holds at most ${MAX_NODES} nodes; this would make ${nodes.size + added}`,
        );
      else if (level + height > MAX_DEPTH)
        bad(
          "limit",
          "at.parent",
          `a document is at most ${MAX_DEPTH} levels deep; this would reach level ${level + height}`,
        );
    };
    const failed = () => problems.length > start || dependsOnFailure;
    /** A block's `target` and a device's `screen` may name a node made earlier in the batch. */
    const pointed = (kind: Kind, given: Record<string, unknown> = {}) => {
      let values = given;
      const bind = values.bind;
      // a binding may name a variable made earlier in the batch, by $ref, or any variable by `name:<its name>`
      if (typeof bind === "object" && bind !== null && !Array.isArray(bind))
        values = {
          ...values,
          bind: Object.fromEntries(
            Object.entries(bind).map(([path, v]) => {
              if (typeof v !== "string") return [path, v];
              if (v.startsWith("name:")) {
                const wanted = v.slice(5);
                const found = [...nodes.values()].filter((n) => n.kind === "variable" && n.name === wanted);
                if (found.length !== 1)
                  bad(
                    "unknown-variable",
                    `props.bind.${path}`,
                    found.length
                      ? `${found.length} variables are named "${wanted}": bind by id`
                      : `there is no variable named "${wanted}"`,
                  );
                return [path, found.length === 1 ? (found[0] as Node).id : null];
              }
              const variable = v.startsWith("$") ? resolve(v, `props.bind.${path}`) : nodes.get(v as Id);
              if (variable && variable.kind !== "variable")
                bad("unknown-variable", `props.bind.${path}`, `"${v}" is a ${variable.kind}, not a variable`);
              else if (!variable && !v.startsWith("$"))
                bad("unknown-variable", `props.bind.${path}`, `there is no variable "${v}"`);
              return [path, variable?.id ?? v];
            }),
          ),
        };
      // a $ref made earlier in the batch, wherever a node names another: alias, styles, slot, swap values
      const refOf = (v: unknown, path: string) =>
        typeof v === "string" && v.startsWith("$") ? (resolve(v, path)?.id ?? v) : v;
      const nameOf = (v: unknown, path: string, kinds: Kind[]) => {
        if (typeof v !== "string" || !v.startsWith("name:")) return refOf(v, path);
        const found = [...nodes.values()].filter((n) => kinds.includes(n.kind) && n.name === v.slice(5));
        if (found.length !== 1)
          bad(
            "unknown-variable",
            path,
            found.length
              ? `${found.length} are named "${v.slice(5)}": use the id`
              : `there is no ${kinds.join(" or ")} named "${v.slice(5)}"`,
          );
        return found.length === 1 ? (found[0] as Node).id : null;
      };
      for (const k of ["textStyle", "effectStyle"] as const)
        if (k in values) values = { ...values, [k]: nameOf(values[k], `props.${k}`, ["style"]) };
      if ("inSlot" in values) values = { ...values, inSlot: refOf(values.inSlot, "props.inSlot") };
      if (typeof values.link === "object" && values.link !== null)
        values = {
          ...values,
          link: { ...values.link, to: refOf((values.link as { to: unknown }).to, "props.link.to") },
        };
      const aliased = (v: unknown, path: string) =>
        typeof v === "object" && v !== null && "alias" in v
          ? { ...v, alias: nameOf((v as { alias: unknown }).alias, `${path}.alias`, ["variable"]) }
          : v;
      if (kind === "variable") {
        if ("value" in values) values = { ...values, value: aliased(values.value, "props.value") };
        if (typeof values.values === "object" && values.values !== null)
          values = {
            ...values,
            values: Object.fromEntries(
              Object.entries(values.values).map(([m, v]) => [m, aliased(v, `props.values.${m}`)]),
            ),
          };
      }
      if (kind === "frame" && typeof values.properties === "object" && values.properties !== null)
        values = {
          ...values,
          properties: Object.fromEntries(
            Object.entries(values.properties).map(([k, d]) => {
              const node = (d as { node?: unknown })?.node;
              if (typeof node !== "string" || !node.startsWith("$")) return [k, d];
              const [head, ...rest] = node.split("/");
              return [
                k,
                { ...(d as object), node: [refOf(head, `props.properties.${k}.node`), ...rest].join("/") },
              ];
            }),
          ),
        };
      if (kind === "instance" && typeof values.properties === "object" && values.properties !== null)
        values = {
          ...values,
          properties: Object.fromEntries(
            // a property's value may be text: "$0" and "$9 a month" are refs only if the batch made one so named
            Object.entries(values.properties).map(([k, v]) => [
              k,
              typeof v === "string" && (refs.has(v) || failedRefs.has(v))
                ? refOf(v, `props.properties.${k}`)
                : v,
            ]),
          ),
        };
      const key =
        kind === "block"
          ? "target"
          : kind === "device"
            ? "screen"
            : kind === "instance"
              ? "component"
              : kind === "comment"
                ? "on"
                : undefined;
      const name = key && values[key];
      if (!key || typeof name !== "string" || !name.startsWith("$")) return values;
      // a block may target a layer inside an instance made in the batch: "$card/title"
      const [head = "", ...rest] = key === "target" ? name.split("/") : [name];
      const id = resolve(head, `props.${key}`)?.id;
      return { ...values, [key]: id ? [id, ...rest].join("/") : name };
    };
    const run = (resolved: ResolvedOp) => {
      const done = step(nodes, resolved);
      if (!done) return;
      if (resolved.op !== "set" && resolved.op !== "rename") shown = undefined;
      else if (resolved.op === "set" && SHAPE.has(resolved.prop.slice(resolved.prop.lastIndexOf(":") + 1)))
        shown = undefined;
      forward.push(resolved);
      steps.push(done);
    };

    const checkRef = (ref: string | undefined) => {
      if (ref === undefined) return;
      if (!isTempRef(ref) && !(lowered && OWN_REF.test(ref)))
        bad("bad-value", "ref", 'a ref is "$", a letter, then letters, digits or _');
      else if (refs.has(ref) || failedRefs.has(ref))
        bad("duplicate-ref", "ref", `${ref} is already used in this batch`);
    };
    const fresh = (): Id => {
      let id = mint();
      while (nodes.has(id)) id = mint();
      return id;
    };

    if (op.op === "create" || op.op === "copy") {
      checkRef(op.ref);
      const source = op.op === "copy" ? resolve(op.id, "id") : undefined;
      const kind = op.op === "create" ? op.kind : source?.kind;
      const parent = resolve(op.at.parent, "at.parent");
      if (parent && kind && !CHILD_KINDS[parent.kind].includes(kind))
        bad("bad-parent", "at.parent", `a ${kind} cannot be inside a ${parent.kind}`);
      const given = op.op === "create" ? pointed(op.kind, op.props) : {};
      if (op.op === "create") checkProps(op.kind, given);
      if (op.op === "create" && op.name !== undefined) checkName(op.name);
      // list the whole subtree before creating anything, so a copy placed inside its source is not copied again
      const inside = source ? below(nodes, source.id) : { list: [], height: 1 };
      if (parent && !failed()) room(parent, inside.list.length + 1, inside.height);
      const order = parent && !failed() ? place(parent, op.at) : undefined;
      if (!parent || !kind || order === undefined || failed()) {
        if (op.ref !== undefined) failedRefs.add(op.ref);
        continue;
      }
      const id = fresh();
      if (op.ref !== undefined) refs.set(op.ref, id);
      if (op.op === "create") {
        const set = Object.entries(given).filter(([, value]) => value !== null);
        if (checked(kind) || given.link) blocks.set(id, opIndex);
        run({
          op: "create",
          id,
          kind,
          name: op.name ?? (kind === "block" ? blockName(given) : kind),
          parent: parent.id,
          order,
          props: Object.fromEntries(kind === "comment" && author ? [...set, ["author", author]] : set),
        });
        continue;
      }
      const twins = new Map<Id, Id>([[(source as Node).id, id]]);
      const todo = inside.list;
      const { name, props } = source as Node;
      // every twin has its id before any is made: what a copied node names inside the copy, it names in the copy
      const taken = new Set<Id>([id]);
      for (const n of todo) {
        let twin = mint();
        while (nodes.has(twin) || taken.has(twin)) twin = mint();
        taken.add(twin);
        twins.set(n.id, twin);
      }
      if (checked(kind)) blocks.set(id, opIndex);
      for (const [from, twin] of twins) copied.set(twin, from);
      const rewired = rewire(props, twins);
      if (kind === "comment") delete rewired.author;
      if (kind === "comment" && author) rewired.author = author;
      run({ op: "create", id, kind, name, parent: parent.id, order, props: rewired });
      for (const n of todo) {
        const twin = twins.get(n.id) as Id;
        if (checked(n.kind)) blocks.set(twin, opIndex);
        run({
          op: "create",
          id: twin,
          kind: n.kind,
          name: n.name,
          parent: twins.get(n.parent as Id) as Id,
          order: n.order,
          props: rewire(n.props, twins),
        });
      }
    } else if (op.op === "set" && op.id.includes("@")) {
      // a variant of a component: "<component>@<axis>=<value>[,…]" for its own look, "…/<path>" for a node in it
      const at = op.id.indexOf("@");
      const [key = "", ...rest] = op.id.slice(at + 1).split("/");
      const component = resolve(op.id.slice(0, at), "id");
      if (!component) continue;
      const axes = (component.props.axes ?? {}) as Record<string, string[]>;
      const pairs = key.split(",").map((p) => p.split("="));
      if (component.kind !== "frame" || component.props.component !== true)
        bad("bad-value", "id", `"${component.id}" is not a component`);
      else if (
        !VARIANT_KEY.test(key) ||
        pairs.some(([a, v]) => !valuesOf(axes, a as string)?.includes(v as string))
      )
        bad(
          "bad-value",
          "id",
          `"${key}" is not a variant of "${component.name}": its axes are ${JSON.stringify(axes)}`,
        );
      if (op.name !== undefined) bad("bad-value", "name", "a variant takes its component's name");
      if (!op.props) bad("bad-value", "op", "set needs props");
      if (failed()) continue;
      // a node made earlier in the same call may be named by its $ref
      const segs = rest.map((s) => (s.startsWith("$") ? (resolve(s, "id")?.id ?? s) : s));
      if (failed()) continue;
      const path = segs.join("/");
      // the layers are in the instance format: a path goes on through a nested instance into its component
      let within: Id | undefined = component.id;
      let target: Node | undefined;
      for (const s of segs) {
        target = within && contains(nodes, within, s as Id) ? nodes.get(s as Id) : undefined;
        within = target?.kind === "instance" ? (target.props.component as Id) : undefined;
      }
      const kind = path ? target?.kind : "instance";
      const all = { ...((component.props.variants ?? {}) as Record<string, Record<string, unknown>>) };
      const layer = { ...all[key] };
      const gone = kind ? [] : leftovers(layer, path, op.props);
      if (!kind && !gone.length) {
        bad("unknown-node", "id", `"${component.name}" holds nothing at "${path}"`);
        continue;
      }
      const given = kind ? pointed(kind, op.props) : Object.fromEntries(gone.map((p) => [p, null]));
      if (kind) checkProps(kind, given);
      // which variant a nested instance shows is its own to vary; the component's own look picks none
      for (const p of ["component", "variant", "axes", "variants"])
        if (p in given && (p !== "variant" || !path))
          bad("bad-value", `props.${p}`, `a variant cannot set ${p}`);
      if (target?.kind === "instance" && given.variant) checkPick(target, given.variant);
      if (failed()) continue;
      for (const [prop, value] of Object.entries(given)) {
        const k = path ? `o:${path}:${prop}` : prop;
        if (value === null) delete layer[k];
        else layer[k] = value;
      }
      if (Object.keys(layer).length) all[key] = layer;
      else delete all[key];
      structural = opIndex; // a layer may hold a swap
      run({ op: "set", id: component.id, prop: "variants", value: Object.keys(all).length ? all : null });
    } else if (op.op === "set" && op.id.includes("/")) {
      // a node inside an instance: the set is an override on the outermost instance (architecture §4.1)
      const [head, ...named] = op.id.split("/") as [string, ...string[]];
      const instance = resolve(head, "id");
      if (!instance) continue;
      if (instance.kind !== "instance") {
        bad("bad-value", "id", `"${head}" is a ${instance.kind}, not an instance`);
        continue;
      }
      // as in a variant's address, a node made earlier in the same call may be named by its $ref
      const rest = named.map((s) => (s.startsWith("$") ? (resolve(s, "id")?.id ?? s) : s));
      if (failed()) continue;
      const addr = [instance.id, ...rest].join("/");
      const expanded = expand();
      if (typeof expanded === "string") {
        // made by an op before this one, which is the one to blame: the problem the batch's end check would give
        problems.push({
          opIndex: structural >= 0 ? structural : opIndex,
          code: componentCycle(nodes) ? "cycle" : "limit",
          path: "op",
          message: expanded,
        });
        continue;
      }
      const source = expanded.nodes.has(addr as Id) ? nodes.get(sourceOf(addr)) : undefined;
      const gone = source ? [] : leftovers(instance.props, rest.join("/"), op.props);
      if (!source && !gone.length) {
        bad("unknown-node", "id", `instance "${head}" shows nothing at "${rest.join("/")}"`);
        continue;
      }
      if (op.name !== undefined)
        bad("bad-value", "name", "a node inside an instance takes its component's name");
      if (!op.props && op.name === undefined) bad("bad-value", "op", "set needs props");
      const given = source ? pointed(source.kind, op.props) : Object.fromEntries(gone.map((p) => [p, null]));
      if (source) checkProps(source.kind, given);
      if ("component" in given)
        bad("bad-value", "props.component", "an instance inside another cannot be swapped");
      if (source?.kind === "instance" && given.variant) checkPick(source, given.variant);
      if (failed()) continue;
      for (const [prop, value] of Object.entries(given)) {
        const key = `o:${rest.join("/")}:${prop}`;
        const before = instance.props[key];
        // per bind path, over the overrides made before (eval bug 3); null on the whole prop still resets it
        const merged =
          prop === "bind" && value && before && Object.keys(value).length
            ? { ...(before as object), ...(value as object) }
            : value;
        run({ op: "set", id: instance.id, prop: key, value: merged });
      }
    } else if (op.op === "set") {
      const node = resolve(op.id, "id");
      if (op.name === undefined && !op.props) bad("bad-value", "op", "set needs a name, props, or both");
      const given = node ? pointed(node.kind, op.props) : {};
      if (node) checkProps(node.kind, given);
      if (op.name !== undefined) checkName(op.name);
      if (!node || failed()) continue;
      if (
        checked(node.kind) &&
        (node.kind !== "instance" || "component" in given || "variant" in given || "properties" in given)
      )
        blocks.set(node.id, opIndex);
      if (given.link) blocks.set(node.id, opIndex);
      // anything that changes what an instance shows (a swap, in a value or a variant layer) is checked whole
      if ("component" in given || "properties" in given || "variants" in given || "inSlot" in given)
        structural = opIndex;
      if (op.name !== undefined) run({ op: "rename", id: node.id, name: op.name });
      for (const [prop, value] of Object.entries(given)) run({ op: "set", id: node.id, prop, value });
    } else if (op.op === "move") {
      const node = resolve(op.id, "id");
      const parent = resolve(op.at.parent, "at.parent");
      if (!node || !parent) continue;
      if (node.parent === null) bad("protected", "id", "the document node cannot be moved");
      else if (!CHILD_KINDS[parent.kind].includes(node.kind))
        bad("bad-parent", "at.parent", `a ${node.kind} cannot be inside a ${parent.kind}`);
      else if (contains(nodes, node.id, parent.id))
        bad("cycle", "at.parent", `"${op.at.parent}" is "${op.id}" or inside it`);
      else room(parent, 0, below(nodes, node.id).height);
      const order = failed() ? undefined : place(parent, op.at);
      if (order !== undefined && !failed()) {
        if (checked(node.kind)) blocks.set(node.id, opIndex);
        run({ op: "move", id: node.id, parent: parent.id, order });
      }
    } else {
      const node = resolve(op.id, "id");
      if (!node) continue;
      const why = protectedReason(nodes, node);
      if (why) bad("protected", "id", why);
      else {
        // the blocks that animate what is going, and the comments on it, go with it, in this transaction, so undo
        // brings them back together
        const going = new Set([node.id, ...below(nodes, node.id).list.map((n) => n.id)]);
        const orphans: Id[] = [];
        for (const b of nodes.values())
          if (
            (b.kind === "block" && !going.has(b.id) && aimsAt(going, String(b.props.target))) ||
            (b.kind === "comment" && going.has(b.props.on as Id))
          )
            orphans.push(b.id);
        for (const id of orphans) run({ op: "delete", id });
        run({ op: "delete", id: node.id });
      }
    }
  }

  // the blocks that animate inside an instance; with no expansion the cycle or limit problem below says why
  const inInstance = (addr: Id) => {
    const expanded = expand();
    return typeof expanded === "string" ? undefined : expanded.nodes.get(addr);
  };
  for (const [id, opIndex] of blocks) {
    const block = nodes.get(id);
    for (const issue of block ? refIssues(nodes, block, inInstance) : [])
      problems.push({
        opIndex,
        code: "bad-value",
        path: issue.path ? `props.${issue.path}` : "props",
        message: issue.message,
      });
  }
  const cycle = problems.length || structural < 0 ? undefined : componentCycle(nodes);
  if (cycle) problems.push({ opIndex: structural, code: "cycle", path: "op", message: cycle });
  // a backstop: each op was checked before it ran. Only a structural op can make the table bigger or deeper
  const over = problems.length || structural < 0 ? undefined : limitProblem(nodes);
  if (over) problems.push({ opIndex: -1, code: "limit", path: "ops", message: over });
  if (problems.length) return { ok: false, problems };
  return {
    ok: true,
    doc: forward.length ? { ...doc, nodes } : doc,
    refs: Object.fromEntries([...refs].filter(([r]) => !OWN_REF.test(r))),
    copied: Object.fromEntries(copied),
    changes: steps.flatMap((s) => s.changes),
    forward,
    inverse: steps.toReversed().flatMap((s) => s.inverse),
  };
}

/** The props that change which nodes an instance shows, also as the last part of an override key. */
const SHAPE = new Set(["component", "slot", "inSlot", "properties", "variants", "variant", "axes"]);

/** An axis's values by its name: "constructor" and "toString" name no axis, though every object answers to them. */
const valuesOf = (axes: Record<string, string[]>, axis: string): string[] | undefined =>
  Object.hasOwn(axes, axis) ? axes[axis] : undefined;

/** Larger than any length, time or count a document needs; a guard against 1e308 and its overflow. */
export const MAX_NUMBER = 1e7;
// biome-ignore lint/suspicious/noControlCharactersInRegex: these are the characters refused
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
/**
 * A number past ±MAX_NUMBER or a string with a control character (other than tab and line breaks), anywhere in
 * a value written by an op. Checked on writes only, so files written before stay readable.
 */
export function oddValue(value: unknown, path = ""): { path: string; message: string } | undefined {
  if (typeof value === "number")
    return Number.isFinite(value) && Math.abs(value) <= MAX_NUMBER
      ? undefined
      : { path, message: `${value} is out of range: numbers are at most ${MAX_NUMBER} either way` };
  if (typeof value === "string")
    return CONTROL.test(value)
      ? { path, message: "control characters are not allowed (tab and line breaks are)" }
      : undefined;
  if (typeof value === "object" && value !== null)
    for (const [k, v] of Object.entries(value)) {
      const why = oddValue(v, Array.isArray(value) ? `${path}[${k}]` : `${path}.${k}`);
      if (why) return why;
    }
  return;
}

/** What is wrong with what a node names (a block's target, an instance's component, a comment's node, a link). */
function refIssues(
  nodes: ReadonlyMap<Id, Node>,
  node: Node,
  inInstance: (addr: Id) => Node | undefined,
): { path: string; message: string }[] {
  return node.kind === "block"
    ? blockIssues(nodes, node, inInstance)
    : node.kind === "instance"
      ? instanceIssues(nodes, node)
      : node.kind === "device"
        ? screenIssues(nodes, node)
        : node.kind === "comment"
          ? onIssues(nodes, node)
          : linkIssues(nodes, node);
}

/**
 * What resolved ops (a merge, a cherry-pick) broke, going from `before` to `after`: each node they wrote must
 * sit under a parent that takes it and hold valid props and references, and the document keeps a page and its
 * limits. Only what was fine before and is not after is reported, so a file's own old faults block nothing.
 */
export function checkNodes(before: Doc, after: Doc, changes: readonly Change[]): Problem[] {
  const problems: Problem[] = [];
  const expanded = new Map<Doc, Doc>();
  const issues = (doc: Doc, id: Id): string[] => {
    const n = doc.nodes.get(id);
    if (!n) return [];
    const out: string[] = [];
    const parent = n.parent === null ? undefined : doc.nodes.get(n.parent);
    if (n.parent !== null && !parent) out.push(`parent: "${n.parent}" does not exist`);
    else if (parent && !CHILD_KINDS[parent.kind].includes(n.kind))
      out.push(`parent: a ${n.kind} cannot be inside a ${parent.kind}`);
    const props = validateProps(n.kind, n.props);
    if (!props.ok) for (const i of props.issues) out.push(`props${i.path ? `.${i.path}` : ""}: ${i.message}`);
    const inInstance = (addr: Id) => {
      if (!expanded.has(doc)) expanded.set(doc, resolveDoc(doc));
      return expanded.get(doc)?.nodes.get(addr);
    };
    for (const i of refIssues(doc.nodes, n, inInstance))
      out.push(`props${i.path ? `.${i.path}` : ""}: ${i.message}`);
    return out;
  };
  for (const id of new Set(changes.map((c) => c.id))) {
    const now = issues(after, id);
    if (!now.length) continue;
    const was = new Set(issues(before, id));
    for (const message of now)
      if (!was.has(message)) problems.push({ opIndex: -1, code: "bad-value", path: id, message });
  }
  const pages = (doc: Doc) => [...doc.nodes.values()].some((n) => n.kind === "page");
  if (changes.some((c) => c.change === "deleted") && pages(before) && !pages(after))
    problems.push({
      opIndex: -1,
      code: "protected",
      path: "nodes",
      message: "a document keeps at least one page",
    });
  const cycle = componentCycle(after.nodes);
  if (cycle && !componentCycle(before.nodes))
    problems.push({ opIndex: -1, code: "cycle", path: "nodes", message: cycle });
  const over = limitProblem(after.nodes);
  if (over && !limitProblem(before.nodes))
    problems.push({ opIndex: -1, code: "limit", path: "nodes", message: over });
  return problems;
}

/** What is wrong with the node a comment is on, if anything. */
function onIssues(nodes: ReadonlyMap<Id, Node>, comment: Node): { path: string; message: string }[] {
  const on = nodes.get(comment.props.on as Id);
  if (!on || on.kind === "document" || on.kind === "comment")
    return [{ path: "on", message: "a comment is on a node: give the id of one in this document" }];
  return [];
}

/**
 * The props of a set of nulls whose overrides at `path` are still held: what is left of a layer since deleted,
 * which lint asks to take away. Empty for any other set.
 */
function leftovers(
  held: Readonly<Record<string, unknown>>,
  path: string,
  props: Record<string, unknown> = {},
) {
  const keys = Object.keys(props);
  return keys.every((p) => props[p] === null)
    ? keys.filter((p) => Object.hasOwn(held, `o:${path}:${p}`))
    : [];
}

/** What is wrong with an instance's component, if anything. */
function instanceIssues(nodes: ReadonlyMap<Id, Node>, instance: Node): { path: string; message: string }[] {
  const id = instance.props.component;
  if (typeof id !== "string")
    return [{ path: "component", message: "an instance needs the id of its component" }];
  const c = nodes.get(id as Id);
  if (c?.kind !== "frame" || c.props.component !== true)
    return [{ path: "component", message: `"${id}" is not a component: set component: true on a frame` }];
  const out: { path: string; message: string }[] = [];
  const axes = (c.props.axes ?? {}) as Record<string, string[]>;
  for (const [axis, value] of Object.entries((instance.props.variant ?? {}) as Record<string, string>))
    if (!valuesOf(axes, axis)?.includes(value))
      out.push({
        path: `variant.${axis}`,
        message: valuesOf(axes, axis)
          ? `"${c.name}" has no ${axis} "${value}"; it has ${valuesOf(axes, axis)?.join(", ")}`
          : `"${c.name}" has no axis "${axis}"${Object.keys(axes).length ? `; it has ${Object.keys(axes).join(", ")}` : ""}`,
      });
  const defs = (c.props.properties ?? {}) as Record<string, { type: string }>;
  for (const [name, value] of Object.entries((instance.props.properties ?? {}) as Record<string, unknown>)) {
    const def = Object.hasOwn(defs, name) ? defs[name] : undefined;
    const swapTo = def?.type === "swap" ? nodes.get(value as Id) : undefined;
    if (!def)
      out.push({
        path: `properties.${name}`,
        message: `"${c.name}" has no property "${name}"${Object.keys(defs).length ? `; it has ${Object.keys(defs).join(", ")}` : ""}`,
      });
    else if (def.type === "text" && typeof value !== "string")
      out.push({ path: `properties.${name}`, message: `${name} is a text property: give a string` });
    else if (def.type === "boolean" && typeof value !== "boolean")
      out.push({ path: `properties.${name}`, message: `${name} is a boolean property: give true or false` });
    else if (def.type === "swap" && (swapTo?.kind !== "frame" || swapTo.props.component !== true))
      out.push({
        path: `properties.${name}`,
        message: `${name} swaps an instance: give the id of a component`,
      });
  }
  return out;
}

/**
 * A copied node's props, with every id that names a node of the copied subtree naming its twin: a block's target,
 * a slot, a link, a device's screen, an instance's component, its override paths and swaps, a component's
 * property nodes and variants, a variable binding or alias, a style, a comment's node, a calmer scene and the
 * root's code manifest. An id outside the copy is kept.
 */
export function rewire(
  props: Readonly<Record<string, unknown>>,
  twins: ReadonlyMap<Id, Id>,
): Record<string, unknown> {
  const path = (p: string) =>
    p
      .split("/")
      .map((s) => twins.get(s as Id) ?? s)
      .join("/");
  const ref = (v: unknown) => (typeof v === "string" ? path(v) : v);
  const record = (v: unknown, fn: (x: unknown) => unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fn(x)]))
      : v;
  const alias = (v: unknown) => (v && typeof v === "object" && "alias" in v ? { alias: ref(v.alias) } : v);
  const field = (k: string, v: unknown): unknown => {
    if (REFS.has(k)) return ref(v);
    if (k === "bind") return record(v, ref);
    if (k === "value") return alias(v);
    if (k === "values") return record(v, alias);
    if (k === "variants") return record(v, (layer) => all(layer as Record<string, unknown>));
    if (k === "link" && v && typeof v === "object" && "to" in v) return { ...v, to: ref(v.to) };
    if (k === "code" && Array.isArray(v))
      return v.map((e) => (e && typeof e === "object" && "frame" in e ? { ...e, frame: ref(e.frame) } : e));
    // a component's definition names a node; an instance's value is text, a switch or a component id, and
    // minted ids look like no text a person writes
    if (k === "properties")
      return record(v, (d) =>
        d && typeof d === "object" && "node" in d
          ? { ...d, node: ref(d.node) }
          : typeof d === "string" && twins.has(d as Id)
            ? twins.get(d as Id)
            : d,
      );
    return v;
  };
  const all = (o: Readonly<Record<string, unknown>>): Record<string, unknown> =>
    Object.fromEntries(
      Object.entries(o).map(([k, v]) => {
        const m = OVERRIDE.exec(k);
        return m ? [`o:${path(m[1] as string)}:${m[2]}`, field(m[2] as string, v)] : [k, field(k, v)];
      }),
    );
  return all(props);
}
const REFS = new Set([
  "target",
  "inSlot",
  "screen",
  "component",
  "textStyle",
  "effectStyle",
  "on",
  "reducedMotion",
]);
