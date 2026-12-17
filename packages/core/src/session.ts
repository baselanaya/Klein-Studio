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
  | {
      ok: true;
      rev: number;
      applied: boolean;
      refs: Record<TempRef, Id>;
      changes: readonly Change[];
      /** The document as it would be. On a dry run only. */
      preview?: Doc;
    }
  | { ok: false; problems: readonly Problem[] };
export type Skipped = { id: Id; prop?: string; reason: string };
export type UndoResult = TxResult & { skipped: readonly Skipped[] };
/** One committed transaction as the lane shows it: who, what they called it, when, and the nodes it touched. */
export type HistoryEntry = { rev: number; actor: Actor; label: string; at: number; ids: readonly Id[] };
export type SessionEvent = {
  rev: number;
  actor: Actor;
  label: string;
  /** When it was committed, in milliseconds since the epoch. */
  at: number;
  changes: readonly Change[];
  /** What was applied, in order: replaying these on the document before gives the document after. */
  ops: readonly ResolvedOp[];
};

/**
 * A drag: the person sees many previews and the document gets one transaction, so it is one undo step.
 * Previews are dry runs on the document as it is at that moment; they make no revision.
 */
export interface Gesture {
  /** Replaces what the gesture would do. */
  preview(ops: readonly Op[]): TxResult;
  /** Applies the last ops that previewed cleanly, to the document as it is now. Null if there are none. */
  commit(): TxResult | null;
  cancel(): void;
}

/** The single owner of a live document: applies transactions and keeps per-actor history. */
export interface Session {
  readonly doc: Doc;
  readonly rev: number;
  apply(tx: Transaction, opts?: { dryRun?: boolean }): TxResult;
  gesture(actor: Actor, label: string): Gesture;
  /** Undoes the actor's latest transaction; null if there is none. What it could not safely undo is in `skipped`. */
  undo(actor: Actor): UndoResult | null;
  redo(actor: Actor): UndoResult | null;
  /**
   * One new transaction that makes the document what it was at `rev`, whoever changed it since. It is on the
   * actor's undo stack. Fails with `stale-rev` if the session no longer remembers that revision.
   */
  restore(actor: Actor, rev: number): TxResult;
  history(): readonly HistoryEntry[];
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
  const ops: ResolvedOp[] = [];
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
    if (!done) continue;
    steps.push(done);
    ops.push(op);
  }

  const next = steps.length ? { ...doc, nodes } : doc;
  const changes = steps.flatMap((s) => s.changes);
  const back: Entry = {
    label: entry.label,
    inverse: steps.toReversed().flatMap((s) => s.inverse),
    wrote: wroteOf(next, changes),
  };
  return { doc: next, changes, ops, back, skipped: [...skipped.values()] };
}

export function openSession(initial: Doc, opts: { mint?: () => Id; rev?: number } = {}): Session {
  let doc = initial;
  let rev = opts.rev ?? 0;
  const first = rev;
  const randomId = () =>
    `n_${Array.from({ length: 6 }, () => BASE32[Math.floor(Math.random() * 32)]).join("")}` as Id;
  const mint = opts.mint ?? randomId; // applyBatch asks again if an id is taken
  const stacks = new Map<string, { undo: Entry[]; redo: Entry[] }>();
  // `inverse` takes the document from this revision back to the one before
  const log: (HistoryEntry & { inverse: readonly ResolvedOp[] })[] = [];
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
  const commit = (
    next: Doc,
    actor: Actor,
    label: string,
    changes: readonly Change[],
    ops: readonly ResolvedOp[],
    inverse: readonly ResolvedOp[],
  ): number => {
    doc = next;
    rev++;
    const at = Date.now();
    log.push({ rev, actor, label, at, ids: [...new Set(changes.map((c) => c.id))], inverse });
    if (log.length > HISTORY) log.shift();
    for (const fn of listeners) fn({ rev, actor, label, at, changes, ops });
    return rev;
  };
  const travel = (actor: Actor, from: "undo" | "redo"): UndoResult | null => {
    const s = stacksOf(actor);
    const entry = s[from].pop();
    if (!entry) return null;
    const r = revert(doc, entry);
    s[from === "undo" ? "redo" : "undo"].push(r.back);
    const label = `${from === "undo" ? "Undo" : "Redo"}: ${entry.label}`;
    const at = commit(r.doc, actor, label, r.changes, r.ops, r.back.inverse);
    return { ok: true, rev: at, applied: true, refs: {}, changes: r.changes, skipped: r.skipped };
  };

  const session: Session = {
    get doc() {
      return doc;
    },
    get rev() {
      return rev;
    },
    gesture(actor, label) {
      let ops: readonly Op[] | null = null;
      return {
        preview(next) {
          const r = session.apply({ actor, label, ops: next }, { dryRun: true });
          ops = r.ok ? next : null;
          return r;
        },
        commit() {
          const last = ops;
          ops = null;
          return last ? session.apply({ actor, label, ops: last }) : null;
        },
        cancel() {
          ops = null;
        },
      };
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
      if (dryRun) return { ok: true, rev, applied: false, refs: r.refs, changes: r.changes, preview: r.doc };
      const s = stacksOf(tx.actor);
      s.undo.push({ label: tx.label, inverse: r.inverse, wrote: wroteOf(r.doc, r.changes) });
      if (s.undo.length > HISTORY) s.undo.shift();
      s.redo.length = 0;
      const at = commit(r.doc, tx.actor, tx.label, r.changes, r.forward, r.inverse);
      const result: TxResult = { ok: true, rev: at, applied: true, refs: r.refs, changes: r.changes };
      if (key !== undefined) {
        results.set(key, result);
        if (results.size > KEYS) results.delete(results.keys().next().value as string);
      }
      return result;
    },
    undo: (actor) => travel(actor, "undo"),
    redo: (actor) => travel(actor, "redo"),
    restore(actor, to) {
      const later = log.filter((e) => e.rev > to);
      if (!Number.isInteger(to) || to < first || to > rev || later.length !== rev - to) {
        const message = `revision ${to} is not one of the last ${log.length} this session remembers (${rev - log.length} to ${rev})`;
        return { ok: false, problems: [{ opIndex: -1, code: "stale-rev", path: "rev", message }] };
      }
      // every later revision's inverse, newest first: each starts from exactly the document it was made on
      const nodes = new Map(doc.nodes);
      const steps: Step[] = [];
      const ops: ResolvedOp[] = [];
      for (const op of later.toReversed().flatMap((e) => e.inverse)) {
        const done = step(nodes, op);
        if (!done) continue;
        steps.push(done);
        ops.push(op);
      }
      if (!steps.length) return { ok: true, rev, applied: false, refs: {}, changes: [] };
      const next = { ...doc, nodes };
      const changes = steps.flatMap((s) => s.changes);
      const inverse = steps.toReversed().flatMap((s) => s.inverse);
      const label = `Restore revision ${to}`;
      const s = stacksOf(actor);
      s.undo.push({ label, inverse, wrote: wroteOf(next, changes) });
      s.redo.length = 0;
      return {
        ok: true,
        rev: commit(next, actor, label, changes, ops, inverse),
        applied: true,
        refs: {},
        changes,
      };
    },
    history: () => log.map(({ inverse: _, ...entry }) => entry),
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  return session;
}
