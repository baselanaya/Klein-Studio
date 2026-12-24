import {
  type Actor,
  type Conflict,
  type Doc,
  type HistoryEntry,
  type Id,
  type Op,
  openReplica,
  openSession,
  parse,
  type ReplicaMessage,
  type Session,
  type TempRef,
  type TxResult,
  type UndoResult,
} from "@klein/core";
import { recordOps } from "./motion.ts";
import { heardPeers, type Peer, type PeerMessage } from "./peers.ts";
import { type Activity, type ActivityMessage, heard } from "./presence.ts";

/** What this tab shows: for `klein_get_editor_state`, and for the other people on the document. */
export type EditorState = {
  visible: boolean;
  page?: string;
  selection: string[];
  viewport?: [number, number, number, number];
  /** Page space, while the person's pointer is over the canvas. Told to other people only, as are `t` and `playing`. */
  pointer?: [number, number];
  /** On a scene: the playhead in seconds as this is sent, and whether it plays. */
  t?: number;
  playing?: boolean;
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
/** A destructive change an agent wants to make, waiting for the person's answer. */
export type ApprovalRequest = { id: string; agent: string; name: string; label: string; lines: string[] };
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
  /** Set when only `activity` changed: the document, its history and the connection are as they were. */
  activity?: true;
  /** Set when only `peers` changed. */
  peers?: true;
};

/**
 * The document as the editor sees it. It hides whether the Session lives in the daemon (`remoteDoc`) or in
 * this tab (`localDoc`).
 */
export interface DocClient {
  /** The file's name, once known. */
  readonly name: string;
  /**
   * Who is at this tab, as the daemon says first on each connection: the tab says "You" of this actor's id. Null
   * until the daemon has said.
   */
  readonly you: Actor | null;
  /** Null until the first snapshot. */
  readonly doc: Doc | null;
  readonly rev: number;
  readonly history: readonly HistoryEntry[];
  /**
   * "gone": the file cannot be opened any more; `doc` is the last one seen. "stopped": the daemon has not
   * answered for `STOPPED_MS`. A new daemon has a new port and a new secret, which a tab is never given, so
   * the tab says to open the document again and does not promise a reconnect.
   */
  readonly status: "connecting" | "live" | "offline" | "stopped" | "gone";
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
  /** Takes back one past transaction, as the person. Null: it cannot be taken back any more. */
  revert(rev: number): Promise<Edit | null>;
  /** The document as a revision left it. Null: not remembered, or no answer. A string: refused, and why. */
  at(rev: number): Promise<Doc | string | null>;
  /** Whether a destructive change by an agent waits for the person. */
  readonly approvals: "ask" | "auto";
  setApprovals(value: "ask" | "auto"): void;
  /** What agents are waiting to be allowed, oldest first. */
  readonly requests: readonly ApprovalRequest[];
  /** What each agent the daemon has told of is doing: a call in flight, or the last one it made. */
  readonly activity: readonly Activity[];
  /** The other people on this document, in the order they joined. */
  readonly peers: readonly Peer[];
  answer(id: string, allow: boolean): void;
  /**
   * An export tool on the daemon, as the person, on this document (the export dialog). Absent where there is no
   * daemon (the hosted demo): there the browser encodes. Undefined: the daemon did not answer.
   */
  tool?(name: "klein_export" | "klein_job", args: Record<string, unknown>): Promise<ToolAnswer | undefined>;
  /** The document's branches (M15 Explorations), as the daemon last told. Absent where there is no daemon. */
  readonly branches?: readonly Branch[];
  /** A branch's document as it is now. Null: no such branch, or no answer. */
  branch?(name: string): Promise<Doc | null>;
  /** Merges a branch into the document as the person: one transaction, which undo takes back. Null: no answer. */
  merge?(name: string, prefer?: "theirs"): Promise<(Edit & { conflicts: readonly Conflict[] }) | null>;
}
export type Branch = { name: string; fork: number; rev: number };
export type ToolAnswer =
  { structured: Record<string, unknown> } | { problems: { code: string; message: string }[] };

type Wire = TxResult | UndoResult | null;
const APPROVALS = "klein-approvals";
/** How long the daemon may be out of reach before the tab says it has stopped. */
export const STOPPED_MS = 5000;
const docOf = (text: unknown): Doc | null => {
  try {
    const r = parse(JSON.parse(String(text)));
    return r.ok ? r.doc : null;
  } catch {
    return null;
  }
};
const editOf = (r: Wire): Edit | null =>
  r === null
    ? null
    : r.ok
      ? { ok: true, refs: r.refs, ...("skipped" in r ? { skipped: r.skipped.length } : {}) }
      : { ok: false, message: r.problems[0]?.message ?? "The change could not be applied" };

/**
 * The preview overlay (architecture §2): the document shown is the owner's document with the person's
 * unfinished business applied on top by the same reducer, as a dry run: the changes sent and not yet answered,
 * in order, and then the gesture in progress. So a held arrow key counts from what the person sees, not from
 * what the daemon has got round to. When the owner's document changes underneath, everything is applied again
 * on the new one, so an agent's edit is seen under a drag and kept by its commit.
 */
function overlay(deps: {
  base(): Doc | null;
  /** Whose the previews are: a dry run by the tab's own actor shows what its transaction will make. */
  you(): Actor | null;
  tell(change: DocChange): void;
  /** Sends one transaction to the owner, telling `sent` the tag its transaction will land with as it goes. */
  commit(label: string, ops: readonly Op[], sent: (tag: string) => void): Promise<Wire>;
}) {
  /** `tag`: the one the item's transaction will carry, once it is on its way. */
  type Item = { label: string; ops: readonly Op[]; sent: boolean; tag?: string; answer?: Promise<Wire> };
  /** Sent ones first, oldest first; then at most one that is still a preview. */
  let items: Item[] = [];
  let view: { doc: Doc; ids: readonly Id[] } | null = null;
  /** The layers shown before the owner has made them: which item's create, under which ref, each draft id is. */
  let drafts = new Map<Id, { item: Item; ref: string }>();
  /** Drafts whose create has landed, and their real ids: a handler may still hold the draft id. */
  const landed = new Map<Id, Id>();
  // every create carries a ref, so its answer says which real id each draft id became
  const tag = (ops: readonly Op[]): Op[] =>
    ops.map((op, i) => (op.op === "create" && op.ref === undefined ? { ...op, ref: `$new${i}` } : op));
  const build = (list: readonly Item[]) => {
    let doc = deps.base();
    const you = deps.you();
    const ids = new Set<Id>();
    const failed = new Set<Item>();
    const made = new Map<Id, { item: Item; ref: string }>();
    let n = 0; // the same ops give the same ids, so a layer being drawn is one layer from frame to frame
    for (const it of list) {
      if (!doc || !you) break;
      const r = openSession(doc, { mint: () => `draft${++n}` as Id }).apply(
        { actor: you, label: it.label, ops: it.ops },
        { dryRun: true },
      );
      if (r.ok && r.preview) {
        doc = r.preview;
        for (const c of r.changes) ids.add(c.id);
        for (const [ref, id] of Object.entries(r.refs))
          if (id.startsWith("draft")) made.set(id, { item: it, ref });
      } else failed.add(it);
    }
    return { doc, ids: [...ids], failed, made };
  };
  /**
   * Sends an item. An edit made to a layer shown before the owner made it names a draft id the owner never
   * had: it waits for that create's answer and goes with the real id.
   */
  const send = (it: Item): Promise<Wire> => {
    it.sent = true;
    const json = JSON.stringify(it.ops);
    const named = [...new Set(json.match(/"draft\d+"/g) ?? [])].map((q) => q.slice(1, -1) as Id);
    const from = named.map((d) => [d, drafts.get(d)] as const);
    const mine = [...drafts].filter(([, f]) => f.item === it);
    it.answer = (async () => {
      const swap = new Map<string, Id>();
      for (const [d, f] of from) {
        const r = f && f.item !== it ? await f.item.answer : null;
        const id = f ? (r?.ok ? r.refs[f.ref as TempRef] : undefined) : landed.get(d);
        if (id) swap.set(d, id);
      }
      const ops = swap.size
        ? (JSON.parse(json, (_, v) => (typeof v === "string" ? (swap.get(v) ?? v) : v)) as Op[])
        : it.ops;
      const r = await deps.commit(it.label, ops, (tag) => {
        it.tag = tag;
      });
      if (r?.ok)
        for (const [d, f] of mine)
          if (r.refs[f.ref as TempRef]) landed.set(d, r.refs[f.ref as TempRef] as Id);
      return r;
    })();
    return it.answer;
  };
  /** Shows these items; answers with every id whose picture may have changed. */
  const show = (list: readonly Item[], built = build(list)): Id[] => {
    const before = view?.ids ?? [];
    // a preview that no longer applies is over (its layer went away); one already sent waits for its answer
    items = list.filter((it) => it.sent || !built.failed.has(it));
    view = items.length && built.doc ? { doc: built.doc, ids: built.ids } : null;
    drafts = built.made;
    return [...new Set([...before, ...built.ids])];
  };
  const without = (it: Item | null) => items.filter((x) => x !== it);
  const gesture = (label: string): ClientGesture => {
    const loose = items.find((it) => !it.sent);
    if (loose) deps.tell({ ids: show(without(loose)) }); // one gesture at a time: a new one ends the last
    let mine: Item | null = null;
    return {
      preview(ops) {
        if (mine && !items.includes(mine)) mine = null; // ended underneath us: cancelled, or its layer went away
        if (mine?.sent) return false;
        const next: Item = { label, ops: tag(ops), sent: false };
        const list = [...without(mine), next];
        const built = build(list);
        if (!built.doc || built.failed.has(next)) return false;
        mine = next;
        deps.tell({ ids: show(list, built) });
        return true;
      },
      async commit() {
        const m = mine;
        if (!m || !items.includes(m) || m.sent) return { ok: false, message: "Nothing to apply" };
        const r = await send(m);
        if (items.includes(m)) deps.tell({ ids: show(without(m)) }); // refused, or lost on the way
        return editOf(r) ?? { ok: false };
      },
      cancel() {
        if (mine && items.includes(mine) && !mine.sent) deps.tell({ ids: show(without(mine)) });
        mine = null;
      },
    };
  };
  return {
    get doc() {
      return view?.doc ?? deps.base();
    },
    get busy() {
      return items.length > 0;
    },
    /**
     * The owner's document changed, by a transaction with this tag if it had one: what the overlay must now
     * show, as ids to redraw. The tag says which tab's request it answers, so the same person's other tab is not
     * this one.
     */
    rebase(tag?: string): readonly Id[] {
      if (!items.length) return [];
      // our own transaction has landed: the document has it, the overlay has done its work for that one
      return show(tag === undefined ? items : items.filter((it) => it.tag !== tag));
    },
    gesture,
    /** One change, shown at once and sent. If it does not apply here it is sent anyway: the owner says why not. */
    async apply(label: string, ops: readonly Op[]): Promise<Edit> {
      const g = gesture(label);
      return g.preview(ops)
        ? g.commit()
        : (editOf(await send({ label, ops: tag(ops), sent: false })) ?? { ok: false });
    },
  };
}

/** A replica kept current by the daemon over a WebSocket. Reconnects by itself. */
/** The daemon asks a tab for a still it cannot paint itself (a stage): see host/editor.ts `render`. */
export type RenderAsk = { id: string; target: string; t: number; maxSide: number };
export type RenderHook = (ask: RenderAsk, doc: Doc, fail: (message: string) => void) => void;
/** The daemon asks its render tab for a video's frames: see host/editor.ts `frames`. */
export type FramesAsk = { id: string; target: string; fps: number; frames: number; w: number; h: number };
export type FramesHook = (ask: FramesAsk, doc: Doc, fail: (message: string) => void) => void;

export function remoteDoc(
  url: string,
  Socket: typeof WebSocket = WebSocket,
  onRender?: RenderHook,
  onFrames?: FramesHook,
): DocClient {
  const replica = openReplica();
  const listeners = new Set<(change: DocChange) => void>();
  let status: DocClient["status"] = "connecting";
  let message: string | undefined;
  let name = "";
  let socket: WebSocket | undefined;
  /** Who is at the tab, and the tab's id on this connection: the daemon's `hello`, the first thing it says. */
  let you: Actor | null = null;
  /** A guest let in by `klein share` (M20), as the daemon's `hello` says: signed out, they need a new link. */
  let guest = false;
  let tab = "";
  /** Connected and told who it is: only then may the tab ask, so each request's tag is known as it goes. */
  let open = false;
  let closed = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let stopped: ReturnType<typeof setTimeout> | undefined;
  /** When the connection was lost and has not come back since; 0 while it is there. */
  let lostAt = 0;
  let wait = 500;
  let lastState = "";
  /** The most the daemon takes in one message, as its `hello` says: it closes the tab over a larger one (1009). */
  let most = Number.POSITIVE_INFINITY;
  /** Whether `text` is within `most`, in UTF-8 as the daemon counts it: at most 3 bytes for each UTF-16 unit. */
  const fits = (text: string) => text.length * 3 <= most || new TextEncoder().encode(text).length <= most;
  const TOO_LARGE = "This change is too large to send at once. Change fewer layers at a time.";
  const tell = (change: DocChange = {}) => {
    for (const fn of listeners) fn(change);
  };
  // what the tab has asked the daemon to do and not heard back about
  const waiting = new Map<number, (r: Wire | undefined) => void>();
  let asked = 0;
  let approvals: "ask" | "auto" = "ask";
  let requests: ApprovalRequest[] = [];
  let branches: readonly Branch[] = [];
  let activity: Activity[] = [];
  let peers: readonly Peer[] = [];
  /** Chrome logs a send on a closing socket as an error: the daemon's close frame is in, its close event not yet. */
  const put = (ws: WebSocket | undefined, text: string) => {
    if (ws?.readyState === Socket.OPEN) ws.send(text);
  };
  const say = (m: unknown) => {
    if (open) put(socket, JSON.stringify(m));
  };
  /** `sent`: told the tag the daemon gives the transaction that answers this, the tab's id and the number. */
  // biome-ignore lint/suspicious/noExplicitAny: the daemon's answers are read by whoever asked
  const ask = (m: Record<string, unknown>, sent?: (tag: string) => void): Promise<any> =>
    new Promise((done) => {
      if (!open || !socket || socket.readyState !== Socket.OPEN) return done(undefined);
      const n = ++asked;
      const text = JSON.stringify({ ...m, n });
      if (!fits(text))
        return done({
          ok: false,
          problems: [{ opIndex: -1, code: "limit", path: "ops", message: TOO_LARGE }],
        });
      waiting.set(n, done);
      sent?.(`${tab}:${n}`);
      socket.send(text);
    });
  const LOST: Edit = { ok: false, message: "Klein is not answering. The change was not made" };
  const over = overlay({
    base: () => replica.doc,
    you: () => you,
    tell,
    commit: async (label, ops, sent) =>
      (await ask({ type: "apply", label, ops }, sent)) ?? {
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
      wait = 500;
      lostAt = 0;
      clearTimeout(stopped);
    };
    ws.onmessage = (e) => {
      let m:
        | { type: "hello"; you: Actor; role: "owner" | "guest"; tab: string; most?: number }
        | (ReplicaMessage & { name?: unknown })
        | { type: "gone"; message: string }
        | { type: "settings"; approvals: "ask" | "auto" }
        | ({ type: "approval" } & ApprovalRequest)
        | { type: "approval-done"; id: string }
        | { type: "branches"; list: Branch[] }
        | ({ type: "activity" } & ActivityMessage)
        | PeerMessage
        | ({ type: "render" } & RenderAsk)
        | ({ type: "frames" } & FramesAsk)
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
      if (m.type === "hello") {
        you = m.you;
        tab = m.tab;
        guest = m.role === "guest";
        most = m.most ?? Number.POSITIVE_INFINITY;
        open = true;
        if (lastState && fits(lastState)) put(ws, lastState);
        // the setting is the person's: this browser keeps it and tells each daemon it meets
        if (globalThis.localStorage?.getItem(APPROVALS) === "auto") say({ type: "approvals", value: "auto" });
        return tell();
      }
      if (m.type === "render") {
        const { id } = m;
        const fail = (message: string) => say({ type: "render-failed", id, message });
        // painted from the daemon's document as it is: every transaction before this message has arrived
        if (!replica.doc || !onRender) return fail("this tab cannot paint: it has no document yet");
        return onRender(m, replica.doc, fail);
      }
      if (m.type === "frames") {
        const { id } = m;
        const fail = (message: string) => say({ type: "frames-failed", id, message });
        // the document as it is now, kept for the whole video: later edits do not reach it
        if (!replica.doc || !onFrames) return fail("this tab cannot paint: it has no document yet");
        return onFrames(m, replica.doc, fail);
      }
      if (m.type === "settings") {
        approvals = m.approvals === "auto" ? "auto" : "ask";
        return tell();
      }
      if (m.type === "approval") {
        const { type: _, ...request } = m;
        requests = [...requests.filter((r) => r.id !== m.id), request];
        return tell();
      }
      if (m.type === "approval-done") {
        requests = requests.filter((r) => r.id !== m.id);
        return tell();
      }
      if (m.type === "branches") {
        branches = Array.isArray(m.list) ? m.list : [];
        return tell();
      }
      if (m.type === "activity") {
        activity = heard(activity, m, Date.now());
        return tell({ activity: true });
      }
      if (m.type === "peers" || m.type === "peer" || m.type === "peer-left") {
        peers = heardPeers(peers, m, Date.now());
        return tell({ peers: true });
      }
      if (m.type === "gone") {
        status = "gone";
        message = String(m.message);
        return tell();
      }
      const result = replica.apply(m);
      if (result === "gap") return put(ws, JSON.stringify({ type: "resync" }));
      if (result === "bad") return;
      if (m.type === "snapshot" && typeof m.name === "string") name = m.name;
      status = "live";
      message = undefined;
      const tx = m.type === "tx" ? (replica.history.at(-1) as HistoryEntry) : undefined;
      const ids = over.rebase(m.type === "tx" ? m.tag : undefined);
      tell(tx ? { tx, ...(ids.length ? { ids } : {}) } : {});
    };
    ws.onclose = (e?: CloseEvent) => {
      open = false;
      for (const done of waiting.values()) done(undefined); // whether they were applied is not known: say no
      waiting.clear();
      requests = []; // the daemon sends again whatever still waits
      activity = []; // and says what agents do from their next call on
      peers = []; // and who is here, on connecting
      if (closed) return;
      if (e?.code === 4401) {
        // the session ended (editor.ts): trying again cannot help, signing in again does
        status = "gone";
        message = guest
          ? "The share ended, or you were signed out. Ask whoever shared the document for a new link"
          : "You were signed out. Open the document again with `klein open` or from your agent.";
        return tell();
      }
      lostAt ||= Date.now();
      // it still tries: the same daemon may only have been out of reach (the machine slept)
      status = Date.now() - lostAt >= STOPPED_MS ? "stopped" : "offline";
      tell();
      retry = setTimeout(connect, wait);
      wait = Math.min(wait * 2, 5000);
      // said on time even while a try is still waiting to fail
      clearTimeout(stopped);
      if (status === "offline")
        stopped = setTimeout(
          () => {
            if (open || closed || status !== "offline") return;
            status = "stopped";
            tell();
          },
          lostAt + STOPPED_MS - Date.now(),
        );
    };
  };
  connect();

  return {
    get name() {
      return name;
    },
    get you() {
      return you;
    },
    get doc() {
      return over.doc;
    },
    get busy() {
      return over.busy;
    },
    apply: over.apply,
    gesture: over.gesture,
    undo: () => travel("undo"),
    redo: () => travel("redo"),
    async revert(rev) {
      const r = await ask({ type: "revert", rev });
      return r === undefined ? LOST : editOf(r);
    },
    async at(rev) {
      const r = await ask({ type: "at", rev });
      return r?.ok === false ? (r.problems[0]?.message ?? null) : docOf(r?.doc);
    },
    get approvals() {
      return approvals;
    },
    setApprovals(value) {
      approvals = value;
      globalThis.localStorage?.setItem(APPROVALS, value);
      say({ type: "approvals", value });
      tell();
    },
    get requests() {
      return requests;
    },
    get activity() {
      return activity;
    },
    get peers() {
      return peers;
    },
    tool: (name, args) => ask({ type: "tool", name, args }),
    get branches() {
      return branches;
    },
    branch: async (name) => docOf((await ask({ type: "branch", name }))?.doc),
    async merge(name, prefer) {
      const r = await ask({ type: "merge", name, ...(prefer ? { prefer } : {}) });
      const edit = r === undefined ? LOST : editOf(r);
      return edit && { ...edit, conflicts: r?.conflicts ?? [] };
    },
    answer(id, allow) {
      requests = requests.filter((r) => r.id !== id);
      say({ type: "approve", id, allow });
      tell();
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
      if (text === lastState || !fits(text)) return;
      lastState = text;
      if (open) put(socket, text);
    },
    close() {
      closed = true;
      clearTimeout(retry);
      clearTimeout(stopped);
      socket?.close();
    },
  };
}

/** A Session inside the tab: the hosted demo and tests. The session is exposed so they can change the document. */
export function localDoc(doc: Doc, name = "Untitled"): DocClient & { session: Session } {
  const session = openSession(doc);
  // no daemon to say who is here: the person at the tab owns the document, the same actor as the daemon's owner
  const you: Actor = { kind: "user", id: "editor", name: "Owner" };
  const listeners = new Set<(change: DocChange) => void>();
  const tell = (change: DocChange) => {
    for (const fn of listeners) fn(change);
  };
  let applied = 0;
  const over = overlay({
    base: () => session.doc,
    you: () => you,
    tell,
    commit: async (label, ops, sent) => {
      const tag = `local:${++applied}`;
      sent(tag);
      return session.apply({ actor: you, label, ops, tag });
    },
  });
  session.subscribe((e) => {
    const tx = session.history().at(-1) as HistoryEntry;
    const ids = over.rebase(e.tag);
    tell({ tx, ...(ids.length ? { ids } : {}) });
  });
  return {
    name,
    you,
    session,
    get doc() {
      return over.doc;
    },
    get busy() {
      return over.busy;
    },
    apply: over.apply,
    gesture: over.gesture,
    undo: async () => editOf(session.undo(you)),
    redo: async () => editOf(session.redo(you)),
    revert: async (rev) => editOf(session.revert(you, rev)),
    at: async (rev) => session.at(rev),
    approvals: "auto", // nobody else is here to ask
    setApprovals() {},
    requests: [],
    activity: [], // no daemon, so no agent's calls to hear of
    peers: [], // nor anyone else
    answer() {},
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

/**
 * The same document, written pose to pose: while `at` gives a scene and a time, what the person changes there
 * becomes a pose at that time (`recordOps`) instead of a new rest value. Everything else is the client's own.
 */
export function recording(client: DocClient, at: () => { scene: Id; t: number } | null): DocClient {
  return rewriting(client, (doc, ops) => {
    const now = at();
    return now && doc ? recordOps(doc, now.scene, now.t, ops) : ops;
  });
}
/** The same document, with every change rewritten against the document as it was before the change. */
export function rewriting(
  client: DocClient,
  rewrite: (doc: Doc | null, ops: readonly Op[]) => readonly Op[],
): DocClient {
  return Object.assign(Object.create(client) as DocClient, {
    apply: (label: string, ops: readonly Op[]) => client.apply(label, rewrite(client.doc, ops)),
    gesture(label: string): ClientGesture {
      const g = client.gesture(label);
      const before = client.doc; // every preview is rewritten on the document as it was, not on the last preview
      return { ...g, preview: (ops) => g.preview(rewrite(before, ops)) };
    },
  });
}
