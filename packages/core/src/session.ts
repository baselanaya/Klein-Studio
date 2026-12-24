import {
  applyBatch,
  type Change,
  checkNodes,
  contains,
  deepEqual,
  kids,
  type Lower,
  type Op,
  protectedReason,
  type ResolvedOp,
  type Step,
  step,
} from "./apply.ts";
import type { Actor, Doc, Id, Problem, TempRef } from "./types.ts";

export interface Transaction {
  actor: Actor;
  label: string;
  ops: readonly Op[];
  /** Idempotency key, per actor: a committed transaction with a key seen before is not applied again. */
  key?: string;
  /** If given, the transaction fails with `stale-rev` unless the session is at this revision. */
  baseRev?: number;
  /** The script that made these ops (the host's script op): kept in the history so a person can see what ran. */
  script?: Script;
  /**
   * The request this answers, `<tab>:<n>` (M20): told with the transaction so a tab knows its own edit when it
   * lands. Kept nowhere: not in the history, a log or the file.
   */
  tag?: string;
}
/** A script op's source and seed, as it ran. */
export type Script = { src: string; seed: number };
export type TxResult =
  | {
      ok: true;
      rev: number;
      applied: boolean;
      refs: Record<TempRef, Id>;
      /** Each node a copy op made, by the id of the node it copies. Only when there are some. */
      copied?: Record<Id, Id>;
      changes: readonly Change[];
      /** The document as it would be. On a dry run only. */
      preview?: Doc;
    }
  | { ok: false; problems: readonly Problem[] };
export type Skipped = { id: Id; prop?: string; reason: string };
export type UndoResult = TxResult & { skipped: readonly Skipped[] };
/** One committed transaction as the lane shows it: who, what they called it, when, and the nodes it touched. */
export type HistoryEntry = {
  rev: number;
  actor: Actor;
  label: string;
  at: number;
  ids: readonly Id[];
  /** This transaction took that revision's transaction back (an undo, or a revert from the lane). */
  reverts?: number;
  /** This one put it back. */
  unreverts?: number;
  /** What taking it back left alone, because something else wrote there since. At most 50. */
  skipped?: readonly Skipped[];
  /** The script that made this transaction's ops. */
  script?: Script;
  /** How many brand issues it added (M16), when it added any: the lane marks it. */
  brand?: number;
};
export type SessionEvent = {
  rev: number;
  actor: Actor;
  label: string;
  /** When it was committed, in milliseconds since the epoch. */
  at: number;
  reverts?: number;
  unreverts?: number;
  skipped?: readonly Skipped[];
  script?: Script;
  brand?: number;
  /** The transaction's own `tag`, if it had one. */
  tag?: string;
  changes: readonly Change[];
  /** What was applied, in order: replaying these on the document before gives the document after. */
  ops: readonly ResolvedOp[];
  /** What takes the document after back to the document before. */
  inverse: readonly ResolvedOp[];
};
/**
 * One committed transaction as a daemon logs it to survive a restart: enough to rebuild the lane, revert and undo
 * (M10 fix 5). `ids` and `skipped` are recomputed on replay.
 */
export type Logged = Omit<HistoryEntry, "ids" | "skipped"> & {
  ops: readonly ResolvedOp[];
  inverse: readonly ResolvedOp[];
};
/** What a log keeps of a committed transaction. */
export const loggedOf = (e: SessionEvent): Logged => ({
  rev: e.rev,
  actor: e.actor,
  label: e.label,
  at: e.at,
  ops: e.ops,
  inverse: e.inverse,
  ...(e.reverts === undefined ? {} : { reverts: e.reverts }),
  ...(e.unreverts === undefined ? {} : { unreverts: e.unreverts }),
  ...(e.script ? { script: e.script } : {}),
  ...(e.brand ? { brand: e.brand } : {}),
});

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

/** Reads the document as a change would leave it, before it is committed; throws to refuse it. */
export type Vet = (next: Doc, changes: readonly Change[]) => Pick<HistoryEntry, "brand">;
/** The single owner of a live document: applies transactions and keeps per-actor history. */
export interface Session {
  readonly doc: Doc;
  readonly rev: number;
  /** `lower` turns ops core does not know into core ops (apply.ts `Lower`); the host passes it. */
  /**
   * `vet` reads the document as it would be, before anything is committed (a dry run too): it may throw to refuse
   * the transaction, or name the brand issues it adds for the history. With `seed`, the ids it makes are drawn
   * from that seed, so a dry run and the apply after it give the same nodes the same ids.
   */
  apply(
    tx: Transaction,
    opts?: {
      dryRun?: boolean;
      lower?: Lower;
      vet?: Vet;
      seed?: number;
    },
  ): TxResult;
  /**
   * Applies resolved ops (a merge, a cherry-pick) as one transaction, if the nodes they write are valid and the
   * document keeps its limits. Ops that change nothing are left out; if none is left, nothing is committed.
   */
  commit(actor: Actor, label: string, ops: readonly ResolvedOp[], opts?: { dryRun?: boolean }): TxResult;
  gesture(actor: Actor, label: string): Gesture;
  /**
   * Undoes the actor's latest transaction; null if there is none. What it could not safely undo is in `skipped`.
   * `vet`, as for `apply`: a refusal leaves the transaction on the stack.
   */
  undo(actor: Actor, opts?: { vet?: Vet }): UndoResult | null;
  redo(actor: Actor, opts?: { vet?: Vet }): UndoResult | null;
  /**
   * One new transaction that makes the document what it was at `rev`, whoever changed it since. It is on the
   * actor's undo stack. Fails with `stale-rev` if the session no longer remembers that revision.
   */
  restore(actor: Actor, rev: number, opts?: { vet?: Vet }): TxResult;
  /**
   * Takes back one past transaction, whoever made it and whatever came after, as `actor`: what a later
   * transaction wrote is left alone and listed in `skipped`. It is on the actor's undo stack and off its
   * author's. Null: the session does not remember that revision, or it has been taken back already.
   */
  revert(actor: Actor, rev: number): UndoResult | null;
  /** The document as that revision left it; null if the session does not remember that far. Changes nothing. */
  at(rev: number): Doc | null;
  history(): readonly HistoryEntry[];
  subscribe(fn: (e: SessionEvent) => void): () => void;
}

const HISTORY = 500;
const KEYS = 1000;
const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";
/** Node ids, `n_` and six base32 characters, drawn from `random` (numbers in [0, 1)). */
const idsFrom = (random: () => number) => () =>
  `n_${Array.from({ length: 6 }, () => BASE32[Math.floor(random() * 32)]).join("")}` as Id;
/** mulberry32, as the script op's Math.random: the same seed gives the same numbers. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Who wrote a cell last, and when: `seq` counts the session's commits. */
type Stamp = { actor: string; seq: number };
/** A node's cells by name: "node" (that it exists), "place", "name", "p/<prop>". */
type Stamps = Map<Id, Map<string, Stamp>>;
/**
 * One cell an entry wrote: the stamp it left there and the one it replaced. `snap`, on the "node" cell of a
 * node the entry made (or remade): every stamp on that node as the entry left it.
 */
type Wrote = { id: Id; cell: string; wrote?: Stamp; prior?: Stamp; snap?: ReadonlyMap<string, Stamp> };
/**
 * How to take one committed change back: its inverse ops and the cells it wrote. `of` is the revision whose
 * transaction this entry takes back (`stands`) or puts back again.
 */
type Entry = {
  label: string;
  inverse: readonly ResolvedOp[];
  cells: ReadonlyMap<string, Wrote>;
  of?: number;
  stands: boolean;
};

const same = (a: Stamp | undefined, b: Stamp | undefined) => a?.seq === b?.seq;
const sameAll = (a: ReadonlyMap<string, Stamp> | undefined, b: ReadonlyMap<string, Stamp> | undefined) =>
  (a?.size ?? 0) === (b?.size ?? 0) && [...(a ?? [])].every(([cell, stamp]) => same(stamp, b?.get(cell)));
const cellOf = (c: Change | ResolvedOp): string => {
  const kind = "change" in c ? c.change : c.op;
  return kind === "set"
    ? `p/${(c as { prop: string }).prop}`
    : kind === "renamed" || kind === "rename"
      ? "name"
      : kind === "moved" || kind === "move"
        ? "place"
        : "node";
};
const put = (stamps: Stamps, id: Id, cell: string, stamp: Stamp | undefined) => {
  const own = stamps.get(id) ?? new Map<string, Stamp>();
  if (stamp) own.set(cell, stamp);
  else own.delete(cell);
  stamps.set(id, own);
};
/** Stamps the cells of a commit's changes, and answers with what an entry must remember to take them back. */
function stampAll(stamps: Stamps, doc: Doc, changes: readonly Change[], stamp: Stamp): Map<string, Wrote> {
  const cells = new Map<string, Wrote>();
  for (const c of changes) {
    const cell = cellOf(c);
    const key = `${c.id} ${cell}`;
    const prior = stamps.get(c.id)?.get(cell);
    if (!cells.has(key)) cells.set(key, { id: c.id, cell, wrote: stamp, ...(prior ? { prior } : {}) });
    put(stamps, c.id, cell, stamp);
  }
  for (const w of cells.values())
    if (w.cell === "node" && doc.nodes.has(w.id)) w.snap = new Map(stamps.get(w.id));
  return cells;
}

/**
 * Compare-and-restore (architecture §4.2): replays an entry's inverse ops, but only on cells that still carry
 * the stamp the entry left there, so what anyone wrote since is left alone, even if they wrote the same value.
 * Stamps are judged as they are before the replay starts, so several inverse ops on one cell are judged alike.
 * Each cell taken back gets the stamp it had before the entry: its earlier writer can still take theirs back.
 */
function revert(doc: Doc, stamps: Stamps, entry: Entry, vet?: Vet) {
  const nodes = new Map(doc.nodes);
  const steps: Step[] = [];
  const ops: ResolvedOp[] = [];
  const skipped = new Map<string, Skipped>();
  const notRecreated = new Set<Id>();
  const taken = new Set<Wrote>();
  const skip = (id: Id, reason: string, prop?: string) =>
    skipped.set(`${id}/${prop ?? ""}`, prop === undefined ? { id, reason } : { id, prop, reason });
  const ours = (w: Wrote | undefined) => !!w && same(stamps.get(w.id)?.get(w.cell), w.wrote);

  for (const op of entry.inverse) {
    const { id } = op;
    const wrote = entry.cells.get(`${id} ${cellOf(op)}`);
    const now = doc.nodes.get(id);
    if (op.op === "create") {
      if (!nodes.has(op.parent)) {
        // one skip for a subtree, not one per node
        if (!notRecreated.has(op.parent)) skip(id, "its former parent no longer exists");
        notRecreated.add(id);
        continue;
      }
    } else if (now || !nodes.has(id)) {
      // (a node an earlier op here has just recreated is as the entry left it: nothing to compare)
      if (!now) {
        if (op.op !== "delete") skip(id, "the node no longer exists", op.op === "set" ? op.prop : undefined);
        continue;
      }
      if (op.op === "set" && !ours(wrote)) {
        skip(id, "it has been changed since", op.prop);
        continue;
      }
      /** A node the entry made is the entry's to delete while every stamp on it is as the entry left it. */
      const untouched = (node: Id) => {
        const w = entry.cells.get(`${node} node`);
        return ours(w) && sameAll(stamps.get(node), w?.snap);
      };
      const why =
        op.op === "rename"
          ? !ours(wrote)
            ? "it has been renamed since"
            : undefined
          : op.op === "move"
            ? !ours(wrote)
              ? "it has been moved since"
              : !nodes.has(op.parent)
                ? "its former parent no longer exists"
                : contains(nodes, id, op.parent)
                  ? "moving it back would put it inside itself"
                  : undefined
            : op.op === "delete"
              ? !untouched(id)
                ? "it has been changed since it was created"
                : kids(nodes, id).some((k) => !untouched(k.id))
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
    for (const c of done.changes) {
      const w = entry.cells.get(`${c.id} ${cellOf(c)}`);
      if (w) taken.add(w);
    }
  }

  const next = steps.length ? { ...doc, nodes } : doc;
  vet?.(
    next,
    steps.flatMap((s) => s.changes),
  ); // before any stamp moves, so a refusal leaves the session as it was
  for (const w of taken) put(stamps, w.id, w.cell, w.prior);
  const cells = new Map<string, Wrote>();
  for (const w of taken)
    cells.set(`${w.id} ${w.cell}`, {
      id: w.id,
      cell: w.cell,
      ...(w.prior ? { wrote: w.prior } : {}),
      ...(w.wrote ? { prior: w.wrote } : {}),
      ...(w.cell === "node" && next.nodes.has(w.id) ? { snap: new Map(stamps.get(w.id)) } : {}),
    });
  const back: Entry = {
    label: entry.label,
    inverse: steps.toReversed().flatMap((s) => s.inverse),
    cells,
    ...(entry.of === undefined ? {} : { of: entry.of }),
    stands: !entry.stands,
  };
  return { doc: next, changes: steps.flatMap((s) => s.changes), ops, back, skipped: [...skipped.values()] };
}

/**
 * `history`: the transactions that led to `initial`, oldest first, ending at `rev`, as logged from an earlier
 * session. They are replayed so the lane, revert and undo reach back past a restart. If they do not lead to
 * `initial` they are dropped, and the session starts at `rev` with no history.
 */
export function openSession(
  initial: Doc,
  /** `last`: the session refuses to commit past this revision (a branch's bound). */
  opts: { mint?: () => Id; rev?: number; history?: readonly Logged[]; last?: number } = {},
): Session {
  let doc = initial;
  let rev = opts.rev ?? 0;
  let first = rev;
  const mint = opts.mint ?? idsFrom(Math.random); // applyBatch asks again if an id is taken
  const stacks = new Map<string, { undo: Entry[]; redo: Entry[] }>();
  // `inverse` takes the document from this revision back to the one before
  // `entry`: how to take this revision's transaction back from the lane, while it stands
  const log: (HistoryEntry & { inverse: readonly ResolvedOp[]; entry?: Entry | undefined })[] = [];
  const stamps: Stamps = new Map();
  let seq = 0;
  const results = new Map<string, TxResult>();
  const listeners = new Set<(e: SessionEvent) => void>();

  const last = opts.last ?? Number.POSITIVE_INFINITY;
  const full = (): { ok: false; problems: Problem[]; skipped: [] } => ({
    ok: false,
    problems: [{ opIndex: -1, code: "limit", path: "rev", message: `this line goes up to revision ${last}` }],
    skipped: [],
  });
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
    more: Pick<HistoryEntry, "reverts" | "unreverts" | "skipped" | "script" | "brand"> &
      Pick<SessionEvent, "tag"> = {},
  ): number => {
    doc = next;
    rev++;
    const at = Date.now();
    const { tag: _, ...kept } = more;
    log.push({ rev, actor, label, at, ids: [...new Set(changes.map((c) => c.id))], inverse, ...kept });
    if (log.length > HISTORY) log.shift();
    for (const fn of listeners) fn({ rev, actor, label, at, changes, ops, inverse, ...more });
    return rev;
  };
  /** A change nobody has made before: stamps its cells and gives the actor the entry that takes it back. */
  const record = (
    next: Doc,
    actor: Actor,
    label: string,
    changes: readonly Change[],
    ops: readonly ResolvedOp[],
    inverse: readonly ResolvedOp[],
    more: Pick<HistoryEntry, "script" | "brand"> & Pick<SessionEvent, "tag"> = {},
  ): number => {
    const entry: Entry = {
      label,
      inverse,
      cells: stampAll(stamps, next, changes, { actor: actor.id, seq: ++seq }),
      stands: true,
    };
    const s = stacksOf(actor);
    s.undo.push(entry);
    if (s.undo.length > HISTORY) s.undo.shift();
    s.redo.length = 0;
    const at = commit(next, actor, label, changes, ops, inverse, {
      ...(more.script ? { script: more.script } : {}),
      ...(more.brand ? { brand: more.brand } : {}),
      ...(more.tag === undefined ? {} : { tag: more.tag }),
    });
    entry.of = at;
    (log.at(-1) as (typeof log)[number]).entry = entry;
    return at;
  };
  /** Takes an entry back (or puts it back) as one commit, and files the entry that reverses that. */
  const take = (actor: Actor, entry: Entry, label: string, onto: Entry[], vet?: Vet): UndoResult => {
    const r = revert(doc, stamps, entry, vet);
    onto.push(r.back);
    const of = log.find((e) => e.rev === entry.of);
    if (of) of.entry = r.back.stands ? r.back : undefined; // the lane reverts only what stands
    const at = commit(r.doc, actor, label, r.changes, r.ops, r.back.inverse, {
      ...(entry.of === undefined ? {} : entry.stands ? { reverts: entry.of } : { unreverts: entry.of }),
      ...(r.skipped.length ? { skipped: r.skipped.slice(0, 50) } : {}),
    });
    return { ok: true, rev: at, applied: true, refs: {}, changes: r.changes, skipped: r.skipped };
  };
  const travel = (actor: Actor, from: "undo" | "redo", vet?: Vet): UndoResult | null => {
    const s = stacksOf(actor);
    if (s[from].length && rev >= last) return full();
    const entry = s[from].pop();
    if (!entry) return null;
    const label = `${from === "undo" ? "Undo" : "Redo"}: ${entry.label}`;
    try {
      return take(actor, entry, label, s[from === "undo" ? "redo" : "undo"], vet);
    } catch (e) {
      s[from].push(entry);
      throw e;
    }
  };
  /** The node table as revision `to` left it: every later revision's inverse, newest first. Null if not remembered. */
  const rewind = (to: number) => {
    const later = log.filter((e) => e.rev > to);
    if (!Number.isInteger(to) || to < first || to > rev || later.length !== rev - to) return null;
    const nodes = new Map(doc.nodes);
    const steps: Step[] = [];
    const ops: ResolvedOp[] = [];
    for (const op of later.toReversed().flatMap((e) => e.inverse)) {
      const done = step(nodes, op);
      if (!done) continue;
      steps.push(done);
      ops.push(op);
    }
    return { nodes, steps, ops };
  };

  if (opts.history?.length) replay(opts.history);
  /** Rebuilds history, stamps, lane entries and undo stacks by running the logged transactions again. */
  function replay(logged: readonly Logged[]) {
    // only the run of consecutive revisions that ends at `rev` can be rewound to
    let start = logged.length;
    while (start > 0 && (logged[start - 1] as Logged).rev === rev - (logged.length - start)) start--;
    const run = logged.slice(Math.max(start, logged.length - HISTORY));
    if (!run.length) return;
    const nodes = new Map(initial.nodes);
    for (const op of run.toReversed().flatMap((e) => e.inverse)) step(nodes, op);
    doc = { ...initial, nodes };
    const backs = new Map<number, Entry>(); // a reverted revision: the entry that puts it back
    for (const e of run) {
      rev = e.rev - 1;
      if (e.reverts === undefined && e.unreverts === undefined) {
        const next = new Map(doc.nodes);
        const changes = e.ops.flatMap((op) => step(next, op)?.changes ?? []);
        record({ ...doc, nodes: next }, e.actor, e.label, changes, e.ops, e.inverse, e);
      } else {
        const of = (e.reverts ?? e.unreverts) as number;
        const entry = e.reverts === undefined ? backs.get(of) : log.find((x) => x.rev === of)?.entry;
        if (!entry) break; // not as it was: the check below drops the history
        for (const st of stacks.values()) {
          st.undo = st.undo.filter((x) => x !== entry);
          st.redo = st.redo.filter((x) => x !== entry);
        }
        const mine = stacksOf(e.actor);
        if (e.label.startsWith("Revert: ")) mine.redo.length = 0; // as `revert` does
        const onto = e.label.startsWith("Undo: ") ? mine.redo : mine.undo;
        take(e.actor, entry, e.label, onto);
        if (e.reverts !== undefined) backs.set(of, onto.at(-1) as Entry);
      }
      (log.at(-1) as (typeof log)[number]).at = e.at;
    }
    const same =
      rev === (run.at(-1) as Logged).rev &&
      doc.nodes.size === initial.nodes.size &&
      [...initial.nodes].every(([id, n]) => deepEqual(doc.nodes.get(id), n));
    first = (run[0] as Logged).rev - 1;
    if (same) {
      doc = initial; // the same nodes; keep the caller's object
      return;
    }
    doc = initial;
    rev = (run.at(-1) as Logged).rev;
    first = rev;
    log.length = 0;
    stacks.clear();
    stamps.clear();
  }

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
    apply(tx, { dryRun = false, lower, vet, seed } = {}) {
      const key = tx.key === undefined ? undefined : JSON.stringify([tx.actor.id, tx.key]);
      const first = dryRun || key === undefined ? undefined : results.get(key);
      if (first) return first;
      if (!dryRun && rev >= last) return full();
      if (tx.baseRev !== undefined && tx.baseRev !== rev) {
        const message = `the document is at revision ${rev}, not ${tx.baseRev}`;
        return { ok: false, problems: [{ opIndex: -1, code: "stale-rev", path: "baseRev", message }] };
      }
      const ids = seed === undefined ? mint : idsFrom(seeded(seed));
      const r = applyBatch(doc, tx.ops, ids, lower, tx.actor.name ?? tx.actor.id);
      if (!r.ok) return r;
      const { brand } = vet?.(r.doc, r.changes) ?? {};
      const copied = Object.keys(r.copied).length ? { copied: r.copied } : {};
      if (dryRun)
        return { ok: true, rev, applied: false, refs: r.refs, ...copied, changes: r.changes, preview: r.doc };
      // a transaction that changes nothing is a revision all the same, as it has been since M0
      const at = record(r.doc, tx.actor, tx.label, r.changes, r.forward, r.inverse, {
        ...(tx.script ? { script: tx.script } : {}),
        ...(brand ? { brand } : {}),
        ...(tx.tag === undefined ? {} : { tag: tx.tag }),
      });
      const result: TxResult = {
        ok: true,
        rev: at,
        applied: true,
        refs: r.refs,
        ...copied,
        changes: r.changes,
      };
      if (key !== undefined) {
        results.set(key, result);
        if (results.size > KEYS) results.delete(results.keys().next().value as string);
      }
      return result;
    },
    commit(actor, label, ops, { dryRun = false } = {}) {
      if (!dryRun && rev >= last) return full();
      const nodes = new Map(doc.nodes);
      const steps: Step[] = [];
      const forward: ResolvedOp[] = [];
      for (const op of ops) {
        const done = step(nodes, op);
        if (!done) continue;
        steps.push(done);
        forward.push(op);
      }
      if (!steps.length) return { ok: true, rev, applied: false, refs: {}, changes: [] };
      const next = { ...doc, nodes };
      const changes = steps.flatMap((s) => s.changes);
      const problems = checkNodes(doc, next, changes);
      if (problems.length) return { ok: false, problems };
      if (dryRun) return { ok: true, rev, applied: false, refs: {}, changes, preview: next };
      const inverse = steps.toReversed().flatMap((s) => s.inverse);
      return {
        ok: true,
        rev: record(next, actor, label, changes, forward, inverse),
        applied: true,
        refs: {},
        changes,
      };
    },
    undo: (actor, opts) => travel(actor, "undo", opts?.vet),
    redo: (actor, opts) => travel(actor, "redo", opts?.vet),
    restore(actor, to, opts) {
      if (rev >= last) return full();
      const back = rewind(to);
      if (!back) {
        const message = `revision ${to} is not one of the last ${log.length} this session remembers (${rev - log.length} to ${rev})`;
        return { ok: false, problems: [{ opIndex: -1, code: "stale-rev", path: "rev", message }] };
      }
      const { nodes, steps, ops } = back;
      if (!steps.length) return { ok: true, rev, applied: false, refs: {}, changes: [] };
      const changes = steps.flatMap((s) => s.changes);
      opts?.vet?.({ ...doc, nodes }, changes);
      const inverse = steps.toReversed().flatMap((s) => s.inverse);
      const at = record({ ...doc, nodes }, actor, `Restore revision ${to}`, changes, ops, inverse);
      return { ok: true, rev: at, applied: true, refs: {}, changes };
    },
    revert(actor, target) {
      const found = log.find((e) => e.rev === target);
      const entry = found?.entry;
      if (!found || !entry) return null;
      if (rev >= last) return full();
      for (const s of stacks.values()) {
        s.undo = s.undo.filter((e) => e !== entry);
        s.redo = s.redo.filter((e) => e !== entry);
      }
      const mine = stacksOf(actor);
      mine.redo.length = 0;
      const label = `Revert: ${found.label}`;
      const r = take(actor, { ...entry, label }, label, mine.undo);
      return r;
    },
    at(to) {
      const back = rewind(to);
      return back && (back.steps.length ? { ...doc, nodes: back.nodes } : doc);
    },
    history: () => log.map(({ inverse: _, entry: __, ...entry }) => entry),
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  return session;
}
