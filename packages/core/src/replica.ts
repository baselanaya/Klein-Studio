import { applyResolved, type ResolvedOp } from "./apply.ts";
import { parse, serialize } from "./codec.ts";
import type { HistoryEntry, Session, SessionEvent } from "./session.ts";
import type { Doc } from "./types.ts";

/**
 * What the owner of a document sends to a read-only copy of it: the whole document once, then each committed
 * transaction's resolved ops, in the owner's order (architecture §2, §8). `tag`: the transaction's own (session.ts),
 * which a replica does not keep.
 */
export type ReplicaMessage =
  | { type: "snapshot"; rev: number; doc: string; history: readonly HistoryEntry[] }
  | ({ type: "tx"; ops: readonly ResolvedOp[]; tag?: string } & HistoryEntry);

export const snapshotOf = (session: Session): ReplicaMessage => ({
  type: "snapshot",
  rev: session.rev,
  doc: serialize(session.doc),
  history: session.history(),
});
export const txOf = (e: SessionEvent): ReplicaMessage => ({
  type: "tx",
  rev: e.rev,
  actor: e.actor,
  label: e.label,
  at: e.at,
  ids: [...new Set(e.changes.map((c) => c.id))],
  ...(e.reverts === undefined ? {} : { reverts: e.reverts }),
  ...(e.unreverts === undefined ? {} : { unreverts: e.unreverts }),
  ...(e.skipped ? { skipped: e.skipped } : {}),
  ...(e.script ? { script: e.script } : {}),
  ...(e.brand ? { brand: e.brand } : {}),
  ...(e.tag === undefined ? {} : { tag: e.tag }),
  ops: e.ops,
});

const HISTORY = 500; // as many as the session keeps

/** A read-only copy of a document, kept current by its owner's messages. It never changes on its own. */
export interface Replica {
  /** Null until the first snapshot. */
  readonly doc: Doc | null;
  readonly rev: number;
  readonly history: readonly HistoryEntry[];
  /**
   * "gap": the message is not the next revision, so it was not applied; ask the owner for a snapshot.
   * "bad": the message is not one of ours, or its document does not parse; nothing changed.
   */
  apply(message: ReplicaMessage): "ok" | "gap" | "bad";
}

export function openReplica(): Replica {
  let doc: Doc | null = null;
  let rev = -1;
  let history: HistoryEntry[] = [];
  return {
    get doc() {
      return doc;
    },
    get rev() {
      return rev;
    },
    get history() {
      return history;
    },
    apply(m) {
      if (m?.type === "snapshot") {
        let parsed: ReturnType<typeof parse>;
        try {
          parsed = parse(JSON.parse(m.doc));
        } catch {
          return "bad";
        }
        if (!parsed.ok || !Number.isInteger(m.rev) || !Array.isArray(m.history)) return "bad";
        doc = parsed.doc;
        rev = m.rev;
        history = [...m.history];
        return "ok";
      }
      if (m?.type !== "tx" || !Number.isInteger(m.rev) || !Array.isArray(m.ops)) return "bad";
      if (!doc || m.rev > rev + 1) return "gap";
      if (m.rev <= rev) return "ok"; // already in the snapshot we started from
      doc = applyResolved(doc, m.ops);
      rev = m.rev;
      const { type: _, ops: __, tag: ___, ...entry } = m;
      history = [...history.slice(-(HISTORY - 1)), entry];
      return "ok";
    },
  };
}
