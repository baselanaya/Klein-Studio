import {
  type Doc,
  type HistoryEntry,
  openReplica,
  openSession,
  type ReplicaMessage,
  type Session,
} from "@klein/core";

/** What this tab shows, for `klein_get_editor_state`. The same shape the daemon keeps. */
export type EditorState = {
  visible: boolean;
  page?: string;
  selection: string[];
  viewport?: [number, number, number, number];
};

/**
 * The document as the editor sees it. It hides whether the Session lives in the daemon (`remoteDoc`) or in
 * this tab (`localDoc`). M3 only reads; `apply`, `gesture` and `undo` arrive with direct manipulation (M4).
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
  /** `tx` is set when the change is one transaction; unset for a whole new document or a status change. */
  subscribe(fn: (change: { tx?: HistoryEntry }) => void): () => void;
  send(state: EditorState): void;
  close(): void;
}

/** A replica kept current by the daemon over a WebSocket. Reconnects by itself. */
export function remoteDoc(url: string, Socket: typeof WebSocket = WebSocket): DocClient {
  const replica = openReplica();
  const listeners = new Set<(change: { tx?: HistoryEntry }) => void>();
  let status: DocClient["status"] = "connecting";
  let message: string | undefined;
  let name = "";
  let socket: WebSocket | undefined;
  let open = false;
  let closed = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let wait = 500;
  let lastState = "";
  const tell = (change: { tx?: HistoryEntry } = {}) => {
    for (const fn of listeners) fn(change);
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
      let m: (ReplicaMessage & { name?: unknown }) | { type: "gone"; message: string };
      try {
        m = JSON.parse(String(e.data));
      } catch {
        return;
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
      tell(m.type === "tx" ? { tx: replica.history.at(-1) as HistoryEntry } : {});
    };
    ws.onclose = () => {
      open = false;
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
      return replica.doc;
    },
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
  const listeners = new Set<(change: { tx?: HistoryEntry }) => void>();
  session.subscribe(() => {
    const tx = session.history().at(-1) as HistoryEntry;
    for (const fn of listeners) fn({ tx });
  });
  return {
    name,
    session,
    get doc() {
      return session.doc;
    },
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
