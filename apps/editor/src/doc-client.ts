import {
  type Actor,
  type Doc,
  type HistoryEntry,
  type Id,
  type Op,
  openReplica,
  openSession,
  type ReplicaMessage,
  type Session,
  type TxResult,
  type UndoResult,
} from "@klein/core";

/** What this tab shows, for `klein_get_editor_state`. The same shape the daemon keeps. */
export type EditorState = {
  visible: boolean;
  page?: string;
  selection: string[];
  viewport?: [number, number, number, number];
};

/** How a change the person asked for went. */
export type Edit = {
  ok: boolean;
  /** The ids of what the ops created, by the refs they used. */
  refs?: Record<string, Id>;
  /** After an undo or redo: how many changes were left alone because something changed them since. */
  skipped?: number;
  /** Why not, when it did not. */
  message?: string;
};
/** A drag in progress: previews are shown here and sent nowhere; commit is one transaction. */
export interface ClientGesture {
  /** Shows the document as these ops would make it. False if they cannot be applied; the last good preview stays. */
  preview(ops: readonly Op[]): boolean;
  commit(): Promise<Edit>;
  cancel(): void;
}
export type DocChange = {
  /** Set when the change is one committed transaction. */
  tx?: HistoryEntry;
  /** What a preview touched (shown, hidden or replaced), beside whatever `tx` touched. */
  ids?: readonly Id[];
};
/** The person at this editor. The daemon decides this for a remote document; a local one uses the same. */
const PERSON: Actor = { kind: "user", id: "editor", name: "You" };

/**
 * The document as the editor sees it. It hides whether the Session lives in the daemon (`remoteDoc`) or in
 * this tab (`localDoc`).
 */
export interface DocClient {
  /** The file's name, once known. */
  readonly name: string;
  /** Null until the first snapshot. */
  readonly doc: Doc | null;
  readonly rev: number;
  readonly history: readonly HistoryEntry[];
  /** "gone": the file cannot be opened any more; `doc` is the last one seen. */
  readonly status: "connecting" | "live" | "offline" | "gone";
  readonly message?: string | undefined;
  /** Neither field set: a whole new document or a status change. */
  subscribe(fn: (change: DocChange) => void): () => void;
  send(state: EditorState): void;
  close(): void;
  /** One transaction by the person. */
  apply(label: string, ops: readonly Op[]): Promise<Edit>;
  /** Starts a drag. Starting another ends one that is still previewing. */
  gesture(label: string): ClientGesture;
  /** Null: the person has nothing to undo (or redo). */
  undo(): Promise<Edit | null>;
  redo(): Promise<Edit | null>;
  /** True while a gesture is on screen: previewing, or committed and not yet answered. */
  readonly busy: boolean;
}

type Wire = TxResult | UndoResult | null;
const editOf = (r: Wire): Edit | null =>
  r === null
    ? null
    : r.ok
      ? { ok: true, refs: r.refs, ...("skipped" in r ? { skipped: r.skipped.length } : {}) }
      : { ok: false, message: r.problems[0]?.message ?? "The change could not be applied" };

/**
 * The preview overlay (architecture §2): the document shown is the owner's document with the ops of the
 * gesture in progress applied by the same reducer, as a dry run. When the owner's document changes underneath,
 * the ops are applied again on the new one, so an agent's edit is seen under the drag and kept by its commit.
 */
function overlay(deps: {
  base(): Doc | null;
  tell(change: DocChange): void;
  /** Sends one transaction to the owner. */
  commit(label: string, ops: readonly Op[]): Promise<Wire>;
}) {
  type Shown = { ops: readonly Op[]; label: string; doc: Doc; ids: readonly Id[]; sent: boolean };
  let shown: Shown | null = null;
  const dry = (label: string, ops: readonly Op[]): { doc: Doc; ids: Id[] } | null => {
    const base = deps.base();
    if (!base) return null;
    let n = 0; // the same ops give the same ids, so a layer being drawn is one layer from frame to frame
    const r = openSession(base, { mint: () => `draft${++n}` as Id }).apply(
      { actor: PERSON, label, ops },
      { dryRun: true },
    );
    return r.ok && r.preview ? { doc: r.preview, ids: [...new Set(r.changes.map((c) => c.id))] } : null;
  };
  const drop = (): readonly Id[] => {
    const ids = shown?.ids ?? [];
    shown = null;
    return ids;
  };
  return {
    get doc() {
      return shown?.doc ?? deps.base();
    },
    get busy() {
      return shown !== null;
    },
    /** The owner's document changed: what the overlay must now show, as ids to redraw. */
    rebase(tx?: HistoryEntry): readonly Id[] {
      if (!shown) return [];
      const before = shown.ids;
      // our own transaction has landed: the document has it, the overlay has done its work
      const next = shown.sent && tx?.actor.id === PERSON.id ? null : dry(shown.label, shown.ops);
      shown = next ? { ...shown, ...next } : null;
      return [...before, ...(next?.ids ?? [])];
    },
    gesture(label: string): ClientGesture {
      if (shown && !shown.sent) deps.tell({ ids: drop() });
      let mine: Shown | null = null;
      return {
        preview(ops) {
          if (mine && shown !== mine) mine = null; // ended underneath us: cancelled, or its layer went away
          const next = dry(label, ops);
          if (!next) return false;
          const before = shown === mine ? (mine?.ids ?? []) : [];
          mine = shown = { ops, label, sent: false, ...next };
          deps.tell({ ids: [...new Set([...before, ...next.ids])] });
          return true;
        },
        async commit() {
          const m = mine;
          if (!m || shown !== m) return { ok: false, message: "Nothing to apply" };
          m.sent = true;
          const r = await deps.commit(label, m.ops);
          if (shown === m) deps.tell({ ids: drop() });
          return editOf(r) ?? { ok: false };
        },
        cancel() {
          if (mine && shown === mine && !mine.sent) deps.tell({ ids: drop() });
          mine = null;
        },
      };
    },
  };
}

/** A replica kept current by the daemon over a WebSocket. Reconnects by itself. */
export function remoteDoc(url: string, Socket: typeof WebSocket = WebSocket): DocClient {
  const replica = openReplica();
  const listeners = new Set<(change: DocChange) => void>();
  let status: DocClient["status"] = "connecting";
  let message: string | undefined;
  let name = "";
  let socket: WebSocket | undefined;
  let open = false;
  let closed = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let wait = 500;
  let lastState = "";
  const tell = (change: DocChange = {}) => {
    for (const fn of listeners) fn(change);
  };
  // what the tab has asked the daemon to do and not heard back about
  const waiting = new Map<number, (r: Wire | undefined) => void>();
  let asked = 0;
  const ask = (m: Record<string, unknown>): Promise<Wire | undefined> =>
    new Promise((done) => {
      if (!open || !socket) return done(undefined);
      const n = ++asked;
      waiting.set(n, done);
      socket.send(JSON.stringify({ ...m, n }));
    });
  const LOST: Edit = { ok: false, message: "Klein is not answering. The change was not made" };
  const over = overlay({
    base: () => replica.doc,
    tell,
    commit: async (label, ops) =>
      (await ask({ type: "apply", label, ops })) ?? {
        ok: false,
        problems: [{ opIndex: -1, code: "bad-file", path: "", message: LOST.message as string }],
      },
  });
  const travel = async (type: "undo" | "redo") => {
    const r = await ask({ type });
    return r === undefined ? LOST : editOf(r);
  };

  const connect = () => {
    const ws = new Socket(url);
    socket = ws;
    ws.onopen = () => {
      open = true;
      wait = 500;
      if (lastState) ws.send(lastState);
    };
    ws.onmessage = (e) => {
      let m:
        | (ReplicaMessage & { name?: unknown })
        | { type: "gone"; message: string }
        | { type: "result"; n: number; result: Wire };
      try {
        m = JSON.parse(String(e.data));
      } catch {
        return;
      }
      if (m.type === "result") {
        const done = waiting.get(m.n);
        waiting.delete(m.n);
        return done?.(m.result);
      }
      if (m.type === "gone") {
        status = "gone";
        message = String(m.message);
        return tell();
      }
      const result = replica.apply(m);
      if (result === "gap") return ws.send(JSON.stringify({ type: "resync" }));
      if (result === "bad") return;
      if (m.type === "snapshot" && typeof m.name === "string") name = m.name;
      status = "live";
      message = undefined;
      const tx = m.type === "tx" ? (replica.history.at(-1) as HistoryEntry) : undefined;
      const ids = over.rebase(tx);
      tell(tx ? { tx, ...(ids.length ? { ids } : {}) } : {});
    };
    ws.onclose = () => {
      open = false;
      for (const done of waiting.values()) done(undefined); // whether they were applied is not known: say no
      waiting.clear();
      if (closed) return;
      status = "offline";
      tell();
      retry = setTimeout(connect, wait);
      wait = Math.min(wait * 2, 5000);
    };
  };
  connect();

  return {
    get name() {
      return name;
    },
    get doc() {
      return over.doc;
    },
    get busy() {
      return over.busy;
    },
    apply: async (label, ops) => editOf((await ask({ type: "apply", label, ops })) ?? null) ?? LOST,
    gesture: over.gesture,
    undo: () => travel("undo"),
    redo: () => travel("redo"),
    get rev() {
      return replica.rev;
    },
    get history() {
      return replica.history;
    },
    get status() {
      return status;
    },
    get message() {
      return message;
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    send(state) {
      const text = JSON.stringify({ type: "state", ...state });
      if (text === lastState) return;
      lastState = text;
      if (open) socket?.send(text);
    },
    close() {
      closed = true;
      clearTimeout(retry);
      socket?.close();
    },
  };
}

/** A Session inside the tab: the hosted demo and tests. The session is exposed so they can change the document. */
export function localDoc(doc: Doc, name = "Untitled"): DocClient & { session: Session } {
  const session = openSession(doc);
  const listeners = new Set<(change: DocChange) => void>();
  const tell = (change: DocChange) => {
    for (const fn of listeners) fn(change);
  };
  const over = overlay({
    base: () => session.doc,
    tell,
    commit: async (label, ops) => session.apply({ actor: PERSON, label, ops }),
  });
  session.subscribe(() => {
    const tx = session.history().at(-1) as HistoryEntry;
    const ids = over.rebase(tx);
    tell({ tx, ...(ids.length ? { ids } : {}) });
  });
  return {
    name,
    session,
    get doc() {
      return over.doc;
    },
    get busy() {
      return over.busy;
    },
    apply: async (label, ops) => editOf(session.apply({ actor: PERSON, label, ops })) as Edit,
    gesture: over.gesture,
    undo: async () => editOf(session.undo(PERSON)),
    redo: async () => editOf(session.redo(PERSON)),
    get rev() {
      return session.rev;
    },
    get history() {
      return session.history();
    },
    status: "live",
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    send() {},
    close() {},
  };
}
