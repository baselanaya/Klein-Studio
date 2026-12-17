import {
  applyBatch,
  type Change,
  contains,
  deepEqual,
  kids,
  type Op,
  protectedReason,
  type ResolvedOp,
  type Step,
  step,
} from "./apply.ts";
import type { Actor, Doc, Id, Node, Problem, TempRef } from "./types.ts";

export interface Transaction {
  actor: Actor;
  label: string;
  ops: readonly Op[];
  /** Idempotency key, per actor: a committed transaction with a key seen before is not applied again. */
  key?: string;
  /** If given, the transaction fails with `stale-rev` unless the session is at this revision. */
  baseRev?: number;
}
export type TxResult =
  | { ok: true; rev: number; applied: boolean; refs: Record<TempRef, Id>; changes: readonly Change[] }
  | { ok: false; problems: readonly Problem[] };
export type Skipped = { id: Id; prop?: string; reason: string };
export type UndoResult = TxResult & { skipped: readonly Skipped[] };
export type SessionEvent = { rev: number; actor: Actor; label: string; changes: readonly Change[] };

/** The single owner of a live document: applies transactions and keeps per-actor history. */
export interface Session {
  readonly doc: Doc;
  readonly rev: number;
  apply(tx: Transaction, opts?: { dryRun?: boolean }): TxResult;
  /** Undoes the actor's latest transaction; null if there is none. What it could not safely undo is in `skipped`. */
  undo(actor: Actor): UndoResult | null;
  redo(actor: Actor): UndoResult | null;
  history(): readonly { rev: number; actor: Actor; label: string; at: number }[];
  subscribe(fn: (e: SessionEvent) => void): () => void;
}

const HISTORY = 500;
const KEYS = 1000;
const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

/** How to take one committed change back: its inverse ops, and each node it touched as it left it (null: deleted). */
type Entry = { label: string; inverse: readonly ResolvedOp[]; wrote: ReadonlyMap<Id, Node | null> };

const wroteOf = (doc: Doc, changes: readonly Change[]): Map<Id, Node | null> =>
  new Map(changes.map((c) => [c.id, doc.nodes.get(c.id) ?? null]));

const propOf = (node: Node, prop: string): unknown =>
  Object.hasOwn(node.props, prop) ? node.props[prop] : null;

/**
 * Compare-and-restore (architecture §4.2): replays an entry's inverse ops, but only where the document still
 * holds what the entry wrote. "Still holds" is judged against `doc` as it is before the replay starts, so
 * several inverse ops on one cell are judged alike.
 */
function revert(doc: Doc, entry: Entry) {
  const nodes = new Map(doc.nodes);
  const steps: Step[] = [];
  const skipped = new Map<string, Skipped>();
  const notRecreated = new Set<Id>();
  const skip = (id: Id, reason: string, prop?: string) =>
    skipped.set(`${id}/${prop ?? ""}`, prop === undefined ? { id, reason } : { id, prop, reason });

  for (const op of entry.inverse) {
    const { id } = op;
    const wrote = entry.wrote.get(id); // null: the entry deleted this node, and an earlier op here recreates it
    const now = doc.nodes.get(id);
    if (op.op === "create") {
      if (!nodes.has(op.parent)) {
        // one skip for a subtree, not one per node
        if (!notRecreated.has(op.parent)) skip(id, "its former parent no longer exists");
        notRecreated.add(id);
        continue;
      }
    } else if (wrote) {
      if (!now) {
        if (op.op !== "delete") skip(id, "the node no longer exists", op.op === "set" ? op.prop : undefined);
        continue;
      }
      if (op.op === "set" && !deepEqual(propOf(now, op.prop), propOf(wrote, op.prop))) {
        skip(id, "it has been changed since", op.prop);
        continue;
      }
      const why =
        op.op === "rename"
          ? now.name !== wrote.name
            ? "it has been renamed since"
            : undefined
          : op.op === "move"
            ? now.parent !== wrote.parent || now.order !== wrote.order
              ? "it has been moved since"
              : !nodes.has(op.parent)
                ? "its former parent no longer exists"
                : contains(nodes, id, op.parent)
                  ? "moving it back would put it inside itself"
                  : undefined
            : op.op === "delete"
              ? !deepEqual(now, wrote)
                ? "it has been changed since it was created"
                : kids(nodes, id).length
                  ? "it has children that were added since"
                  : protectedReason(nodes, now)
              : undefined;
      if (why) {
        skip(id, why);
        continue;
      }
    }
    const done = step(nodes, op);
    if (done) steps.push(done);
  }

  const next = steps.length ? { ...doc, nodes } : doc;
  const changes = steps.flatMap((s) => s.changes);
  const back: Entry = {
    label: entry.label,
    inverse: steps.toReversed().flatMap((s) => s.inverse),
    wrote: wroteOf(next, changes),
  };
  return { doc: next, changes, back, skipped: [...skipped.values()] };
}

export function openSession(initial: Doc, opts: { mint?: () => Id } = {}): Session {
  let doc = initial;
  let rev = 0;
  const randomId = () =>
    `n_${Array.from({ length: 6 }, () => BASE32[Math.floor(Math.random() * 32)]).join("")}` as Id;
  const mint = opts.mint ?? randomId; // applyBatch asks again if an id is taken
  const stacks = new Map<string, { undo: Entry[]; redo: Entry[] }>();
  const log: { rev: number; actor: Actor; label: string; at: number }[] = [];
  const results = new Map<string, TxResult>();
  const listeners = new Set<(e: SessionEvent) => void>();

  const stacksOf = (actor: Actor) => {
    let s = stacks.get(actor.id);
    if (!s) {
      s = { undo: [], redo: [] };
      stacks.set(actor.id, s);
    }
    return s;
  };
  const commit = (next: Doc, actor: Actor, label: string, changes: readonly Change[]): number => {
    doc = next;
    rev++;
    log.push({ rev, actor, label, at: Date.now() });
    if (log.length > HISTORY) log.shift();
    for (const fn of listeners) fn({ rev, actor, label, changes });
    return rev;
  };
  const travel = (actor: Actor, from: "undo" | "redo"): UndoResult | null => {
    const s = stacksOf(actor);
    const entry = s[from].pop();
    if (!entry) return null;
    const r = revert(doc, entry);
    s[from === "undo" ? "redo" : "undo"].push(r.back);
    const label = `${from === "undo" ? "Undo" : "Redo"}: ${entry.label}`;
    const at = commit(r.doc, actor, label, r.changes);
    return { ok: true, rev: at, applied: true, refs: {}, changes: r.changes, skipped: r.skipped };
  };

  return {
    get doc() {
      return doc;
    },
    get rev() {
      return rev;
    },
    apply(tx, { dryRun = false } = {}) {
      const key = tx.key === undefined ? undefined : JSON.stringify([tx.actor.id, tx.key]);
      const first = dryRun || key === undefined ? undefined : results.get(key);
      if (first) return first;
      if (tx.baseRev !== undefined && tx.baseRev !== rev) {
        const message = `the document is at revision ${rev}, not ${tx.baseRev}`;
        return { ok: false, problems: [{ opIndex: -1, code: "stale-rev", path: "baseRev", message }] };
      }
      const r = applyBatch(doc, tx.ops, mint);
      if (!r.ok) return r;
      if (dryRun) return { ok: true, rev, applied: false, refs: r.refs, changes: r.changes };
      const s = stacksOf(tx.actor);
      s.undo.push({ label: tx.label, inverse: r.inverse, wrote: wroteOf(r.doc, r.changes) });
      if (s.undo.length > HISTORY) s.undo.shift();
      s.redo.length = 0;
      const at = commit(r.doc, tx.actor, tx.label, r.changes);
      const result: TxResult = { ok: true, rev: at, applied: true, refs: r.refs, changes: r.changes };
      if (key !== undefined) {
        results.set(key, result);
        if (results.size > KEYS) results.delete(results.keys().next().value as string);
      }
      return result;
    },
    undo: (actor) => travel(actor, "undo"),
    redo: (actor) => travel(actor, "redo"),
    history: () => [...log],
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
