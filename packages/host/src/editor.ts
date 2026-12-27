import { createHash, randomBytes } from "node:crypto";
import { createReadStream, lstatSync, realpathSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createServer as createHttps, type Server as HttpsServer } from "node:https";
import { type AddressInfo, isIP, type Socket } from "node:net";
import { basename, extname, isAbsolute, join, relative, sep } from "node:path";
import type { Duplex } from "node:stream";
import { pipeline } from "node:stream";
import {
  type Actor,
  type Id,
  type Op,
  type Session,
  serialize,
  snapshotOf,
  type TxResult,
  txOf,
} from "@klein/core";
import { type RawData, type WebSocket, WebSocketServer } from "ws";
import type { AgentActivity, Where } from "./activity.ts";
import { assetStore, MAX_IMAGE_BYTES, sniff } from "./assets.ts";
import { lowerFor, lowerNow } from "./lower.ts";
import "./lower-path.ts";
import { presenceOf, presenceRelay } from "./peers.ts";
import { Refused } from "./sandbox.ts";
import { syncedMs } from "./save.ts";
import {
  configDir,
  MAX_SETTINGS_BYTES,
  nameOf,
  readSettings,
  SettingsRefused,
  writeSettings,
} from "./settings.ts";
import type { Workspace } from "./workspace.ts";

/** What a session signs someone in as: the owner of the documents, or a guest they let in (M20). */
export type Role = "owner" | "guest";
/**
 * The owner of the documents, by the name their settings give. Every tab of theirs writes as this one actor,
 * chosen here and never by the tab, so their undo history is theirs across tabs and apart from every agent's;
 * `editor`, as it has always been, so the history and undo stacks of documents made before still match.
 */
const owner = (name: string): Actor => ({ kind: "user", id: "editor", name });

/** What the person has in front of them in one tab. Sent by the tab; never trusted for anything but reading. */
export type EditorState = {
  visible: boolean;
  page?: string;
  selection: string[];
  /** The part of the page on screen: x, y, w, h in page units. */
  viewport?: [number, number, number, number];
};
export interface EditorServer {
  readonly address: string;
  readonly port: number;
  /** Tabs connected right now. */
  readonly tabs: number;
  /**
   * A sign-in URL for the document at a real path. It works once, for a minute. `render`: for the daemon's own
   * headless browser; its tab paints stills and never counts as the person's.
   */
  link(real: string, opts?: { render?: boolean }): string;
  /**
   * Signs `actor` in to the document at a real path as `role`, with no code: the session cookie's value, at the
   * loopback listener. Every session is made as this one is, a sign-in code's when the browser redeems it. The
   * daemon's own: no tab or agent reaches it.
   */
  session(real: string, actor: Actor, role: Role): string;
  /**
   * Lets one guest in to the document at a real path, for `klein share` (M20). The editor is served to them over
   * TLS at `listen` and `port`: the first share opens that listener, a share at the same address uses it, and one
   * at another address is refused while it is open. The link holds an invite that works once, for 15 minutes, and
   * signs in a guest named `name` to this document only. `end()` voids the invite, signs the guest out, and
   * closes the listener once no share holds it. The daemon's own: no tab or agent reaches it.
   */
  share(real: string, req: ShareRequest): Promise<Shared>;
  /**
   * A still painted in a browser tab of the document: a visible tab of the person's, or a render tab. PNG bytes,
   * or null if there is no such tab or it gave no picture in time. Throws with the tab's own reason if it failed.
   */
  render(
    real: string,
    req: RenderRequest,
    from: "visible" | "render",
    waitMs: number,
  ): Promise<Uint8Array | null>;
  /**
   * Video frames painted by the document's render tab: frame `i` at `t = i / fps`, RGBA `w × h × 4`, handed to
   * `put` in order; the next is accepted once `put` resolves. Resolves after the last frame, or when `signal`
   * aborts; rejects if there is no render tab, the tab fails or goes away, or no frame comes for 60 s.
   */
  frames(
    real: string,
    spec: FrameSpec,
    put: (rgba: Uint8Array, i: number) => Promise<void>,
    signal: AbortSignal,
  ): Promise<void>;
  /** True if a render tab shows the document. */
  rendering(real: string): boolean;
  attached(real: string): boolean;
  state(real: string): EditorState | undefined;
  /**
   * Asks the person at the document's tabs to allow a destructive change, and waits. "none": the person's
   * setting is `auto`, so nobody is asked. "nobody": no tab shows the document to ask. "pending": no answer in
   * time; the request stays on screen, and an answer given later is kept for the next call with the same `key`,
   * once.
   * The answer comes only from a tab, over the WebSocket this server has checked; nothing else can give it.
   */
  approve(real: string, ask: Approval, waitMs?: number): Promise<Verdict>;
  /**
   * Tells the person's tabs what an agent is doing (activity.ts): a document's, or those of every document under
   * the roots given. Nothing is kept. A guest's tab hears only what is `exact` about their document, with only its
   * nodes' ids (M20): not what agents do across the workspace, in other documents or on branches.
   * shortcut: a tab that opens while a call is in flight hears only of the next one; send what is in flight
   * with the snapshot if long calls (an export) should show from the start.
   */
  activity(where: Where, a: AgentActivity, exact?: boolean): void;
  close(): Promise<void>;
}

export type Approval = {
  actor: Actor;
  label: string;
  /** What would be lost, a line each. */
  lines: string[];
  /** The same for the same request by the same actor: a retry finds the answer given to the first. */
  key: string;
};
export type Verdict = "none" | "nobody" | "allowed" | "denied" | "pending";
/**
 * What `klein share` asks for (M20): the name or address the guest's browser uses (bound as given), a port (0: a
 * free one), the PEM text of the certificate and its key, and the guest's name.
 */
export type ShareRequest = { listen: string; port: number; cert: string; key: string; name: string };
/** A share while it runs: its link, whom the invite names, until when it works, and the end of it. */
export type Shared = { link: string; name: string; expires: number; end(): void };
/** What a tab is asked to paint: a target at a time, its long edge at most `maxSide`. */
export type RenderRequest = { target: string; t: number; maxSide: number };
/** What a render tab is asked to paint for a video: `frames` frames of `target` at `fps`, each w × h. */
export type FrameSpec = { target: string; fps: number; frames: number; w: number; h: number };

const ADDRESS = "127.0.0.1";
const APPROVAL_WAIT_MS = 25_000; // inside common MCP client tool timeouts (mcp.md §6)
const APPROVAL_KEPT_MS = 5 * 60_000;
const COOKIE = "klein_session";
/**
 * A session left this long without a request or a message ends, and a person's ends this long after its sign-in
 * however busy it is. A render session ends with its idle limit only: its cookie never leaves the daemon's own
 * headless browser, which stops after two idle minutes, and a limit on its life would stop a long export.
 */
/**
 * How long a sign-in code is good for. The person's browser is started with it in its arguments, which any local
 * user can read, so it is redeemed once and soon; the daemon's own browser is given it over a private pipe.
 */
const CODE_TTL_MS = 30_000;
const SESSION_IDLE_MS = 8 * 3600_000;
const SESSION_MAX_MS = 24 * 3600_000;
// a paste of 5,000 layers, the most the editor's clipboard allows, is one apply message of about 1 MB
/** Text an agent chose, as one plain line: no breaks, control, bidi or zero-width characters to fake a layout. */
export const oneLine = (s: string) => s.replace(/[\p{C}\p{Z}\s]+/gu, " ").trim();
/** What an approval shows: at most 20 lines, and never fewer things than it will do without saying so. */
export function shown(lines: readonly string[]): string[] {
  const out = lines.slice(0, 20).map((l) => oneLine(l).slice(0, 200));
  if (lines.length > 20) out.push(`and ${lines.length - 20} more`);
  return out;
}
const MAX_MESSAGE = 4 * 2 ** 20;
/**
 * The most a guest's tab may send at once: the editor's paste of the 5,000 layers it copies at most is about 1 MiB,
 * and the daemon's time on one message grows faster than its size, to seconds at 4 MiB.
 */
const MAX_GUEST_MESSAGE = 2 ** 20;
/** Unread bytes a tab may have waiting at the daemon: some 50 snapshots of a 5,000-layer document. */
const MAX_BACKLOG = 64 * 2 ** 20;
/** Tabs deliver() cut off: the person did not leave, so an approval waits for them as after a sign-out. */
const cutOff = new WeakSet<WebSocket>();
/**
 * Every message to a tab goes this way. One that has stopped reading is cut off instead once MAX_BACKLOG waits for
 * it, as the daemon would otherwise keep all it is sent: it connects again, and is sent the whole document, once it
 * reads.
 */
function deliver(ws: WebSocket, text: string): void {
  if (ws.bufferedAmount > MAX_BACKLOG) {
    cutOff.add(ws);
    ws.terminate();
  } else ws.send(text);
}
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".woff2": "font/woff2",
};
// The page runs our bundle and CanvasKit's WebAssembly, loads nothing from anywhere else and cannot be framed.
// style-src-attr: React and Motion set element styles; no inline <style> or <script> is allowed.
const HEADERS = {
  "Content-Security-Policy": [
    "default-src 'none'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self'",
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    // data: is for the layout engine (Yoga), which carries its WebAssembly as a data: URL and fetches it;
    // a data: URL reaches no network, so this lets the page talk to nobody but this server
    "connect-src 'self' data:",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    "object-src 'none'",
  ].join("; "),
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cache-Control": "no-store",
};
const REASONS: Record<number, string> = {
  401: "Not signed in. Open the document from your agent (klein_open_in_editor) or with `klein open <file>`.",
  403: "Refused: this request comes from another site.",
  400: "Refused: not a PNG, JPEG or WebP image Klein can use.",
  404: "Not found.",
  405: "Method not allowed.",
  413: "Refused: an image may be at most 32 MiB.",
  409: "Refused: not the frame expected next.",
  421: "Refused: this server answers only as 127.0.0.1 or localhost.",
};
/** A guest's session cookie (M20). `__Host-`: their browser keeps it to this one origin, over TLS only. */
const GUEST_COOKIE = "__Host-klein_guest";
/** How long an invite is good for, once. */
const INVITE_TTL_MS = 15 * 60_000;
/** Tabs a guest may have open at once: each is sent every change, and a person needs one or two. */
const GUEST_TABS = 4;
/**
 * Connections one address may hold to the guest listener, of its 64: a browser opens about 6, and one for each of
 * GUEST_TABS, so one client that opens many cannot keep the guest out.
 */
const GUEST_CONNECTIONS_EACH = 16;
/** How long a share's guest has to hear they are signed out before its listener's close ends their tab. */
const GUEST_CLOSE_GRACE_MS = 1000;
/** How often a guest's tab is pinged: one that has not answered the ping before is cut off. */
const GUEST_PING_MS = 15_000;
/**
 * What a guest's session may cost the daemon, in tokens: this many a second, and up to GUEST_BURST at once. Each
 * message, its tab's connecting included, costs a token for each GUEST_TOKEN_MS it took, and each that changes the
 * document or costs a whole snapshot, all but `state` of GUEST_MESSAGES, a token at least. A held key sends one at
 * each repeat, 25 to 33 times a second on most systems, and on a 5,000-layer document one takes about
 * GUEST_TOKEN_MS where the disk syncs, half that where it does not: at 33, the burst lasts 10 to 20 seconds.
 */
const GUEST_RATE = 30;
const GUEST_BURST = 60;
const GUEST_TOKEN_MS = 10;
/**
 * A message's wait on the disk to sync costs a token per this many ms, half the rate of the rest: on a disk that
 * takes 150 ms to sync, a guest can still undo, and the refill (GUEST_RATE) still cannot keep the daemon syncing for
 * more than 60% of the time.
 */
const GUEST_SYNC_TOKEN_MS = 2 * GUEST_TOKEN_MS;
/** This many wrong invites within a window, and wrong ones are answered 429 for the next window. */
const JOIN_LIMIT = 20;
const JOIN_WINDOW_MS = 60_000;
/** What the guest listener says instead: a guest has no agent and no `klein open`. */
const GUEST_REASONS: Record<number, string> = {
  ...REASONS,
  401: "Not signed in. An invite link works once: ask whoever shared the document for a new one.",
  421: "Refused: this server answers only at the address of its invite links.",
  429: "Refused: too many wrong invites. Wait a minute and try again.",
};
/**
 * What a guest's tab may send (decision 4): their own edits and undo, a revert, a look at a revision, and where
 * they are. Anything else is the owner's, a message added later included, until it is named here.
 */
const GUEST_MESSAGES: ReadonlySet<string> = new Set([
  "apply",
  "undo",
  "redo",
  "revert",
  "at",
  "resync",
  "state",
]);
/** The path and query a request names, or undefined for a target that is none (`http://[`, say). */
const targetOf = (req: IncomingMessage) => URL.parse(req.url ?? "/", `http://${ADDRESS}`) ?? undefined;
/** What a guest listener serves its TLS with: PEM text. */
type TlsPem = { cert: string; key: string };
/** A --listen that is not one name or address: every address of the machine, or not an address at all. */
const notOne = (listen: string) =>
  new Refused("bad-value", `--listen ${listen}: give the one name or address the guest's browser uses`);
/** What a listener bound to every address of the machine reports, IPv4's among IPv6's included. */
const EVERY_ADDRESS: ReadonlySet<string> = new Set(["0.0.0.0", "::", "::ffff:0.0.0.0"]);
/**
 * `listen` as a browser writes it in a URL: lowercased, an IPv6 address bracketed and shortened. Refused unless
 * it is one plain name or address, and not one that means every address.
 */
function hostOf(listen: string): string {
  let url: URL | undefined;
  try {
    url = new URL(`https://${isIP(listen) === 6 ? `[${listen}]` : listen}/`);
  } catch {
    // not a name or an address
  }
  if (
    !url ||
    url.href !== `https://${url.hostname}/` ||
    url.hostname === "0.0.0.0" ||
    url.hostname === "[::]"
  )
    throw notOne(listen);
  return url.hostname;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const keyOf = (real: string) => createHash("sha256").update(real).digest("hex").slice(0, 16);

/** The tab's message, reduced to the fields and sizes we keep. Undefined if it is not a state message. */
function cleanState(m: Record<string, unknown>): EditorState | undefined {
  if (typeof m.visible !== "boolean" || !Array.isArray(m.selection)) return;
  const v = m.viewport;
  const viewport = Array.isArray(v) && v.length === 4 && v.every((n) => Number.isFinite(n));
  return {
    visible: m.visible,
    ...(typeof m.page === "string" ? { page: m.page.slice(0, 64) } : {}),
    selection: m.selection
      .filter((id) => typeof id === "string")
      .slice(0, 200)
      .map((id) => id.slice(0, 64)),
    ...(viewport ? { viewport: v as [number, number, number, number] } : {}),
  };
}

/**
 * Serves the editor to the person's browser and keeps each tab's replica current (architecture §2, §10).
 * Loopback only. A tab signs in by exchanging a one-time code for a session cookie; every request and every
 * WebSocket upgrade is checked for Host (DNS rebinding), Origin (other pages) and the cookie, in that order.
 */
export async function startEditorServer(opts: {
  workspace: Workspace;
  /** The built editor: index.html and its assets. */
  staticDir: string;
  codeTtlMs?: number;
  sessionIdleMs?: number;
  sessionMaxMs?: number;
  /** How often an attached document is compared with its file. */
  pollMs?: number;
  /** Bought device models, served read-only at /devices/ (docs/devices.md). None if absent. */
  devicesDir?: string;
  /**
   * The daemon's tools a tab may call, for the export dialog: only klein_export and klein_job, always on
   * the tab's own document (the daemon puts it in `args`), as the person the tab's session signs in.
   */
  tool?: (real: string, name: string, args: unknown, actor: Actor) => Promise<unknown>;
  /** Where the person's editor.json is (settings.ts); their config directory if absent. */
  configDir?: string;
  /** How long an invite is good for (M20). */
  inviteTtlMs?: number;
  /** The window in which JOIN_LIMIT wrong invites are counted, and how long wrong ones are then answered 429. */
  joinWindowMs?: number;
  /** How often a guest's tab is pinged (GUEST_PING_MS). */
  pingMs?: number;
}): Promise<EditorServer> {
  const { workspace } = opts;
  const settingsDir = opts.configDir ?? configDir();
  const codes = new Map<string, { key: string; expires: number; render: boolean }>();
  /**
   * Session cookie → the documents it was signed in for, whether it belongs to the daemon's own headless browser
   * (which may read and paint, and nothing else), when it began and was last used, whom it signs in, as what, and
   * the listener it was made at, the only one that honours it (M20).
   */
  type Signed = {
    keys: Set<string>;
    render: boolean;
    created: number;
    seen: number;
    actor: Actor;
    role: Role;
    door: Door;
  };
  const sessions = new Map<string, Signed>();
  /**
   * What each guest's session has left of GUEST_BURST, and when it was counted: by the monotonic clock, as the
   * system's may be put back or on.
   */
  const allowance = new WeakMap<Signed, { left: number; at: number }>();
  /** A guest's session's allowance, refilled to now. A message or a tab is let in only while it holds a token. */
  const balance = (s: Signed) => {
    const now = performance.now();
    const a = allowance.get(s) ?? { left: GUEST_BURST, at: now };
    a.left = Math.min(GUEST_BURST, a.left + ((now - a.at) * GUEST_RATE) / 1000);
    a.at = now;
    allowance.set(s, a);
    return a;
  };
  /**
   * Charges a guest's session for the daemon's time since `since`, and `least` tokens at least. The tab that takes it
   * below -GUEST_BURST is cut off: even what is refused costs the daemon its reading.
   * shortcut: a message is charged once it has run, so one can still hold the daemon as long as it takes, about 0.7 s
   * for a MiB of new layers on a 5,000-layer document, and each guest has an allowance of their own; make apply's
   * time grow no faster than its ops if guests come onto larger documents, or several at once.
   */
  const charge = (s: Signed, ws: WebSocket, since: number, least: number, synced = 0) => {
    const a = balance(s);
    const took = (performance.now() - since - synced) / GUEST_TOKEN_MS + synced / GUEST_SYNC_TOKEN_MS;
    a.left -= Math.max(least, took);
    if (a.left < -GUEST_BURST) ws.terminate();
  };
  /** A new session, and the cookie value that names it: the one place sessions are made. */
  const sign = (
    actor: Actor,
    role: Role,
    keys: Iterable<string>,
    render = false,
    door = loopback,
  ): string => {
    const session = randomBytes(32).toString("hex");
    const now = Date.now();
    sessions.set(session, { keys: new Set(keys), render, created: now, seen: now, actor, role, door });
    return session;
  };
  const idleMs = opts.sessionIdleMs ?? SESSION_IDLE_MS;
  const maxMs = opts.sessionMaxMs ?? SESSION_MAX_MS;
  /** The session `id` names if it has not ended, marked as used now. One past its limits is ended here. */
  const live = (id: string): Signed | undefined => {
    const s = sessions.get(id);
    if (!s) return;
    const now = Date.now();
    if (ended(s, now)) {
      sessions.delete(id);
      return;
    }
    s.seen = now;
    return s;
  };
  /** Past its limits; looking does not count as use, so a sweep never keeps an idle session alive. */
  const ended = (s: Signed, now: number) => now - s.seen > idleMs || (!s.render && now - s.created > maxMs);
  /** Stills asked of tabs and not yet posted back: by a random id, used once. */
  const pictures = new Map<string, { key: string; done: (r: Uint8Array | Error | null) => void }>();
  /** Video frames asked of render tabs: by a random id, while the export runs. */
  type Frames = {
    key: string;
    spec: FrameSpec;
    next: number;
    /** Frames being received or waiting for their turn, by index: each taken when the one before it has been. */
    early: Map<number, () => void>;
    put: (rgba: Uint8Array, i: number) => Promise<void>;
    end: (e?: Error) => void;
  };
  const filming = new Map<string, Frames>();
  /** How many frames a render tab may send before the first of them is taken. */
  const FRAMES_AHEAD = 4;
  const docs = new Map<string, string>(); // key → real path
  /**
   * `session`: the id it connected with, so that a tab which only listens is closed when that session ends. `id`:
   * this connection's own, random, which the tab is told first (`hello`) and which tags its transactions.
   * `role`: its session's.
   */
  type Tab = { ws: WebSocket; state?: EditorState; render: boolean; session: string; id: string; role: Role };
  const tabs = new Map<string, Tab[]>(); // key → its tabs, the one that spoke last at the end
  /**
   * A tab of the owner's: not a guest's (M20), nor the daemon's render tab. Approvals, the approvals setting,
   * branches and what the person looks at are theirs.
   */
  const owns = (t: Tab) => !t.render && t.role === "owner";
  const gone = new Set<string>(); // keys whose tabs have been told the document is gone
  let port = 0;
  /** The person's setting, the same for every document; a tab keeps it across daemons and says it on connecting. */
  let approvals: "ask" | "auto" = "ask";
  type Request = {
    id: string;
    doc: string;
    key: string;
    message: string;
    waiters: ((v: Verdict) => void)[];
    expiry: ReturnType<typeof setTimeout>;
  };
  const requests = new Map<string, Request>(); // on screen, not yet answered
  const answers = new Map<string, { allow: boolean; expires: number }>(); // given after the caller stopped waiting
  // with no tab to ask, a document where the person refused, or left a question unanswered, lets no agent through:
  // not by a change of ops, and not by reconnecting under a new connection id
  const held = new Map<string, { verdict: "denied" | "pending"; expires: number }>();
  const hold = (r: Request, verdict: "denied" | "pending") =>
    held.set(r.doc, { verdict, expires: Date.now() + APPROVAL_KEPT_MS });
  /**
   * Documents whose person was signed out by a session's end, or whose tab deliver() cut off, until a tab of theirs
   * connects again or for as long as an approval is kept: they may still be looking at the tab, so an agent that
   * waits out a session, or floods a tab, does not find "nobody to ask". Past that time a document with no tab is as
   * one nobody watches.
   */
  const signedOut = new Map<string, number>();
  /** Who else is on each document, for its people's tabs (peers.ts). */
  const peers = presenceRelay(deliver);
  /** Ends a tab whose session has ended, and marks the owner's document as signed out. */
  const signOut = (key: string, t: Tab) => {
    if (owns(t)) signedOut.set(key, Date.now() + APPROVAL_KEPT_MS);
    peers.leave(t.ws); // at once: the socket may take its time to close
    t.ws.close(4401, "signed out");
  };

  /**
   * A listener and its rules (M20): loopback, where the owner signs in with a code, and the guest listener that
   * `klein share` opens, where a guest signs in with an invite. A session is honoured only at the door it was
   * made at, so an owner's never reaches the guest listener and a guest's never reaches loopback.
   */
  type Door = {
    /** What Host must say. An Origin, where one is needed, is one of these with `scheme`. */
    hosts: () => string[];
    scheme: "http" | "https";
    cookie: string;
    /** The sign-in: the one path a link from another site may open. */
    signIn: "/open" | "/join";
    reasons: Record<number, string>;
  };
  const loopback: Door = {
    hosts: () => [`${ADDRESS}:${port}`, `localhost:${port}`],
    scheme: "http",
    cookie: COOKIE,
    signIn: "/open",
    reasons: REASONS,
  };
  /** The status to refuse a request with, or 0. Host first: nothing else is looked at for a forged one. */
  const refusal = (req: IncomingMessage, upgrade: boolean, door: Door): number => {
    const hosts = door.hosts();
    if (!hosts.includes(req.headers.host ?? "")) return 421;
    const { origin } = req.headers;
    if (origin === undefined ? upgrade : !hosts.some((h) => origin === `${door.scheme}://${h}`)) return 403;
    // a link on another site may lead here, but only to the sign-in URL
    const signIn = req.headers["sec-fetch-mode"] === "navigate" && req.url?.startsWith(`${door.signIn}?`);
    if (req.headers["sec-fetch-site"] === "cross-site" && !(signIn && req.method === "GET")) return 403;
    return 0;
  };
  /** The session id the request's cookie gives, if it names one of ours made at this door. */
  const cookieOf = (req: IncomingMessage, door: Door) => {
    for (const part of (req.headers.cookie ?? "").split(";")) {
      const [name, value] = part.trim().split("=");
      if (name === door.cookie && value && sessions.get(value)?.door === door) return value;
    }
    return undefined;
  };
  /** The live session the request's cookie names at this door, if any. */
  const sessionOf = (req: IncomingMessage, door: Door) => {
    const id = cookieOf(req, door);
    return id === undefined ? undefined : live(id);
  };
  /** For a render session: refused, as it may read and paint only. */
  const readOnly = (res: ServerResponse) =>
    answer(res, 403, {}, "Refused: the render browser changes nothing.\n");

  const answer = (res: ServerResponse, status: number, headers: Record<string, string> = {}, body = "") =>
    res.writeHead(status, { ...HEADERS, "Content-Type": "text/plain; charset=utf-8", ...headers }).end(body);
  const refuse = (res: ServerResponse, status: number, reasons = REASONS) =>
    answer(res, status, {}, `${reasons[status]}\n`);

  /** The file in the bundle a URL path names, or undefined. Never outside it, by `..` or by a link. */
  const bundled = (pathname: string): string | undefined => {
    try {
      const path = decodeURIComponent(pathname);
      if (path.includes("\0") || path.split(/[\\/]/).includes("..")) return;
      const root = realpathSync(opts.staticDir);
      const real = realpathSync(join(root, path === "/" ? "index.html" : path));
      return real.startsWith(root + sep) && statSync(real).isFile() ? real : undefined;
    } catch {
      return; // not there, or not a path
    }
  };
  /** A file checked as one of ours, as its type. One gone or unreadable since the check ends this answer only. */
  const sendFile = (res: ServerResponse, file: string) => {
    res.writeHead(200, { ...HEADERS, "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" });
    pipeline(createReadStream(file), res, () => {});
  };

  /**
   * A document's images: read by hash, added as bytes. The URL names a document by its key and an image by
   * its hash and never becomes a path; the asset store checks what it reads and what it writes (a regular
   * file, not a link, an image by its signature, bytes that hash to the name).
   */
  const asset = (
    req: IncomingMessage,
    res: ServerResponse,
    signed: Signed,
    [key = "", hash, ...more]: string[],
  ) => {
    // a key outside the session is refused alike, open or not, so that no one learns which documents are open
    if (!signed.keys.has(key)) return refuse(res, 401);
    const real = docs.get(key);
    if (!real || more.length) return refuse(res, 404);
    const dir = `${real}.assets`;
    if (req.method === "GET") {
      const image = hash === undefined ? null : assetStore(dir).read(hash);
      if (!image) return refuse(res, 404);
      // an SVG is never served as a page of this origin, nor a font as anything to run: bytes to fetch only
      const type =
        image.mime.startsWith("image/") && image.ext !== "svg" ? image.mime : "application/octet-stream";
      return res.writeHead(200, { ...HEADERS, "Content-Type": type }).end(image.bytes);
    }
    if (req.method !== "POST") return refuse(res, 405);
    if (hash !== undefined) return refuse(res, 404);
    // a form on another page can POST without CORS; one that does not say where it comes from is not ours
    if (req.headers.origin === undefined) return refuse(res, 403);
    if (signed.render) return readOnly(res);
    if (Number(req.headers["content-length"]) > MAX_IMAGE_BYTES)
      return res.writeHead(413, { ...HEADERS, Connection: "close" }).end(`${REASONS[413]}\n`);
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_IMAGE_BYTES) {
        res.writeHead(413, { ...HEADERS, Connection: "close" }).end(`${REASONS[413]}\n`);
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on("end", () => {
      if (res.headersSent) return;
      try {
        // the assets folder is ours to write only if it is a real folder beside the document
        if (lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) return refuse(res, 400);
        const bytes = new Uint8Array(Buffer.concat(chunks));
        if (!sniff(bytes)) return refuse(res, 400); // the editor places images; SVG and fonts come in by import
        const stored = assetStore(dir).add(bytes);
        answer(res, 200, { "Content-Type": "application/json" }, JSON.stringify({ hash: stored }));
      } catch {
        refuse(res, 400);
      }
    });
  };

  /** A still a tab painted, posted back by the id it was asked with. Only a PNG, only once, only so big. */
  const rendered = (req: IncomingMessage, res: ServerResponse, signed: Signed, id: string) => {
    if (req.method !== "POST") return refuse(res, 405);
    if (req.headers.origin === undefined) return refuse(res, 403); // see asset(): a form from elsewhere says nothing
    const waiting = pictures.get(id);
    if (!waiting || !signed.keys.has(waiting.key)) return refuse(res, 404);
    if (Number(req.headers["content-length"]) > MAX_IMAGE_BYTES)
      return res.writeHead(413, { ...HEADERS, Connection: "close" }).end(`${REASONS[413]}\n`);
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_IMAGE_BYTES) {
        res.writeHead(413, { ...HEADERS, Connection: "close" }).end(`${REASONS[413]}\n`);
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on("end", () => {
      if (res.headersSent) return;
      const bytes = new Uint8Array(Buffer.concat(chunks));
      const png = bytes.length > 8 && Buffer.from(bytes.subarray(0, 8)).equals(PNG_SIGNATURE);
      if (!png || pictures.get(id) !== waiting) return refuse(res, 400);
      pictures.delete(id);
      waiting.done(bytes);
      answer(res, 204);
    });
  };
  /**
   * One video frame from a render tab: only the daemon's own browser, only for a job it was asked for, only exactly
   * its size, and only one of the next few: a tab sends several at once, as one upload alone spends most of its
   * time waiting in the browser. Each is given to the encoder in order and answered once the encoder has taken it.
   */
  const frame = (
    req: IncomingMessage,
    res: ServerResponse,
    signed: Signed,
    [id = "", index = "", ...more]: string[],
  ) => {
    if (req.method !== "POST") return refuse(res, 405);
    if (req.headers.origin === undefined || !signed.render) return refuse(res, 403);
    const job = filming.get(id);
    if (!job || more.length || !signed.keys.has(job.key)) return refuse(res, 404);
    const i = /^(0|[1-9]\d{0,8})$/.test(index) ? Number(index) : -1;
    if (i < job.next || i >= job.next + FRAMES_AHEAD || i >= job.spec.frames || job.early.has(i))
      return refuse(res, 409);
    const size = job.spec.w * job.spec.h * 4;
    if (Number(req.headers["content-length"]) > size)
      return res.writeHead(413, { ...HEADERS, Connection: "close" }).end("Refused: larger than a frame.\n");
    const bytes = Buffer.allocUnsafe(size);
    const hold = () => {}; // the index is this request's until it has arrived, or failed to
    job.early.set(i, hold);
    req.on("close", () => {
      if (job.early.get(i) === hold) job.early.delete(i);
    });
    let got = 0;
    req.on("data", (chunk: Buffer) => {
      if (got + chunk.length > size) {
        res.writeHead(413, { ...HEADERS, Connection: "close" }).end("Refused: larger than a frame.\n");
        req.destroy();
      } else got += chunk.copy(bytes, got);
    });
    const take = () => {
      job.early.delete(i);
      if (filming.get(id) !== job) return answer(res, 410, {}, "The export has stopped.\n");
      job.next++;
      job
        .put(new Uint8Array(bytes.buffer, bytes.byteOffset, size), i)
        .then(() => {
          answer(res, 204);
          if (i === job.spec.frames - 1) job.end();
        })
        .catch((e: Error) => {
          answer(res, 410, {}, "The export has stopped.\n");
          job.end(e);
        });
      job.early.get(job.next)?.();
    };
    req.on("end", () => {
      if (res.headersSent) return;
      if (got !== size || filming.get(id) !== job)
        return answer(res, 400, {}, "Refused: not a whole frame.\n");
      if (i === job.next) take();
      else job.early.set(i, take);
    });
  };
  /** The person's settings, the same for every document: read and written by a tab of theirs, as anything else is. */
  const settings = (req: IncomingMessage, res: ServerResponse, signed: Signed) => {
    const json = (body: unknown) =>
      answer(res, 200, { "Content-Type": "application/json" }, JSON.stringify(body));
    if (req.method === "GET") return json(readSettings(settingsDir));
    if (req.method !== "POST") return refuse(res, 405);
    if (req.headers.origin === undefined) return refuse(res, 403); // see asset(): a form from elsewhere says nothing
    if (signed.render) return readOnly(res);
    const tooBig = () =>
      res
        .writeHead(413, { ...HEADERS, Connection: "close" })
        .end("Refused: settings may be at most 64 kB.\n");
    if (Number(req.headers["content-length"]) > MAX_SETTINGS_BYTES) return tooBig();
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_SETTINGS_BYTES) {
        tooBig();
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on("end", () => {
      if (res.headersSent) return;
      try {
        const saved = writeSettings(settingsDir, JSON.parse(Buffer.concat(chunks).toString("utf8")));
        // what the owner changes from now on carries the name, from every tab of theirs
        for (const s of sessions.values()) if (s.role === "owner") s.actor = owner(saved.name);
        json({ settings: saved });
      } catch (e) {
        if (e instanceof SettingsRefused || e instanceof SyntaxError)
          return answer(res, 400, {}, `Refused: ${e.message}.\n`);
        answer(res, 500, {}, `The settings could not be saved: ${(e as Error).message}\n`);
      }
    });
  };
  /** Bought device models (docs/devices.md): files directly in the devices folder, read-only. */
  const device = (req: IncomingMessage, res: ServerResponse, name: string) => {
    if (req.method !== "GET") return refuse(res, 405);
    const file =
      opts.devicesDir &&
      /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.(glb|gltf|bin|json|png|jpg|jpeg|webp|ktx2)$/.test(name)
        ? join(opts.devicesDir, name)
        : undefined;
    // no models installed is the usual case, and not an error for the tab's console: the list is empty
    const none = () => {
      if (name !== "manifest.json") return refuse(res, 404);
      res.writeHead(200, { ...HEADERS, "Content-Type": "application/json" });
      res.end('{"devices":{}}');
    };
    try {
      if (!file || !lstatSync(file).isFile()) return none(); // a link is not followed
    } catch {
      return none();
    }
    sendFile(res, file);
  };

  /**
   * The guests `klein share` lets in (M20): each share's invite until it is used, by the SHA-256 of its token, so a
   * token is looked up by its hash and never compared. `session`: the one it made, which the share's end ends.
   */
  type Invite = { id: string; key: string; name: string; expires: number; session?: string };
  const invites = new Map<string, Invite>();
  const digest = (token: string) => createHash("sha256").update(token).digest("hex");
  const inviteTtlMs = opts.inviteTtlMs ?? INVITE_TTL_MS;
  const joinWindowMs = opts.joinWindowMs ?? JOIN_WINDOW_MS;
  /** When wrong invites came in the last window; at JOIN_LIMIT, wrong ones are answered 429 until `shutUntil`. */
  let refusedJoins: number[] = [];
  let shutUntil = 0;
  /**
   * A guest signs in at the guest listener, `door`, with an invite: once, and in its time. A good invite is let in
   * whatever else comes: the limit on wrong ones must not let whoever sends them lock the guest out.
   */
  const admit = (req: IncomingMessage, res: ServerResponse, url: URL, door: Door) => {
    if (req.method !== "GET") return refuse(res, 405);
    const now = Date.now();
    const hash = digest(url.searchParams.get("invite") ?? "");
    const invite = invites.get(hash);
    invites.delete(hash); // once, whatever happens next
    if (!invite || invite.expires < now) {
      if (now < shutUntil)
        return answer(
          res,
          429,
          { "Retry-After": String(Math.ceil((shutUntil - now) / 1000)) },
          `${door.reasons[429]}\n`,
        );
      refusedJoins = [...refusedJoins.filter((t) => now - t < joinWindowMs), now];
      if (refusedJoins.length >= JOIN_LIMIT) {
        shutUntil = now + joinWindowMs;
        refusedJoins = [];
      }
      return refuse(res, 401, door.reasons);
    }
    const actor: Actor = { kind: "user", id: `guest:${invite.id}`, name: invite.name };
    invite.session = sign(actor, "guest", [invite.key], false, door);
    // `guest=1` only tells the tab to ask for none of the owner's things; the daemon refuses them whatever it says
    const to = `/?doc=${invite.key}&amp;guest=1`;
    // a page of this origin that goes on, not a redirect: a redirect is still the other site's navigation, which
    // carries no Strict cookie and which refusal() turns away (e2e/share.spec.ts)
    return answer(
      res,
      200,
      {
        "Content-Type": "text/html; charset=utf-8",
        "Set-Cookie": `${GUEST_COOKIE}=${invite.session}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${Math.floor(maxMs / 1000)}`,
      },
      // an icon of its own, as the editor's page has: else the browser asks for a /favicon.ico there is none of
      `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0; url=${to}"><link rel="icon" href="data:,"><title>Klein Studio</title><p><a href="${to}">Open the document</a></p>\n`,
    );
  };
  /**
   * A guest's request (decision 4): the editor's own files and their document's images, to read. The rest is the
   * owner's: uploads, stills and frames, the bought device models, the settings, and a route added later, which a
   * guest's request never reaches as it is not listed here.
   */
  const guestRoute = (req: IncomingMessage, res: ServerResponse, signed: Signed, url: URL) => {
    const owners = ["/rendered/", "/frames/", "/devices/", "/settings"].some((p) =>
      url.pathname.startsWith(p),
    );
    if (req.method !== "GET" || owners)
      return answer(res, 403, {}, "Refused: only the owner of the document may do this.\n");
    if (url.pathname.startsWith("/asset/")) return asset(req, res, signed, url.pathname.split("/").slice(2));
    const file = bundled(url.pathname);
    return file ? sendFile(res, file) : refuse(res, 404);
  };

  /** One listener's requests, checked by its door's rules: the loopback one, and the guest one (M20). */
  const route = (door: Door, req: IncomingMessage, res: ServerResponse) => {
    const no = refusal(req, false, door);
    if (no) return refuse(res, no, door.reasons);
    const url = targetOf(req);
    if (!url) return answer(res, 400, {}, "Refused: not a path this server knows.\n");
    if (url.pathname === door.signIn) {
      if (door !== loopback) return admit(req, res, url, door);
      const code = url.searchParams.get("code") ?? "";
      const found = codes.get(code);
      codes.delete(code); // once, whatever happens next
      if (req.method !== "GET" || !found || found.expires < Date.now()) return refuse(res, 401);
      // a browser signed in already keeps its documents: the new session opens them and this one. The old one
      // stays for the tabs connected with it, until its own limits end it
      const had = sessionOf(req, loopback);
      const keys =
        had && had.role === "owner" && had.render === found.render ? [...had.keys, found.key] : [found.key];
      // a code is the owner's: the daemon gives it to their browser, and to its own
      const session = sign(owner(readSettings(settingsDir).settings.name), "owner", keys, found.render);
      const life = found.render ? "" : `; Max-Age=${Math.floor(maxMs / 1000)}`;
      return answer(res, 303, {
        Location: `/?doc=${found.key}${found.render ? "&render=1" : ""}`,
        "Set-Cookie": `${COOKIE}=${session}; HttpOnly; SameSite=Strict; Path=/${life}`,
      });
    }
    const signed = sessionOf(req, door);
    if (!signed) return refuse(res, 401, door.reasons);
    if (signed.role === "guest") return guestRoute(req, res, signed, url);
    if (url.pathname.startsWith("/asset/")) return asset(req, res, signed, url.pathname.split("/").slice(2));
    if (url.pathname.startsWith("/rendered/"))
      return rendered(req, res, signed, url.pathname.slice("/rendered/".length));
    if (url.pathname.startsWith("/frames/")) return frame(req, res, signed, url.pathname.split("/").slice(2));
    if (url.pathname.startsWith("/devices/")) return device(req, res, url.pathname.slice("/devices/".length));
    if (url.pathname === "/settings") return settings(req, res, signed);
    if (req.method !== "GET") return refuse(res, 405);
    const file = bundled(url.pathname);
    if (!file)
      return url.pathname === "/"
        ? answer(
            res,
            404,
            {},
            "The editor is not built. Run `npm run build` in the Klein Studio repository.\n",
          )
        : refuse(res, 404);
    sendFile(res, file);
  };
  /** A request that throws ends its own connection and nothing else: the guest listener's come from the network. */
  const handle = (door: Door) => (req: IncomingMessage, res: ServerResponse) => {
    try {
      route(door, req, res);
    } catch {
      res.destroy();
    }
  };
  const server = createServer(handle(loopback));

  const send = (ws: WebSocket, message: unknown) => deliver(ws, JSON.stringify(message));
  let told = 0; // snapshots the watcher has broadcast
  /** The whole document, and the file's name for the tab to show (never its path). */
  const whole = (key: string, session: Session) => ({
    ...snapshotOf(session),
    name: basename(docs.get(key) as string),
  });
  /** The whole document for one tab; or the news that it cannot be opened. */
  const snapshot = (key: string, ws: WebSocket) => {
    const before = told;
    try {
      const { session } = workspace.use(docs.get(key) as string);
      // if opening it replaced the document, the watcher has just sent everyone the snapshot
      if (told === before || !(tabs.get(key) ?? []).some((t) => t.ws === ws)) send(ws, whole(key, session));
    } catch {
      gone.add(key);
      send(ws, { type: "gone", message: "the file cannot be opened" });
    }
  };
  /** The document's branches, for its tabs: each refetches the ones it shows when their rev moves. */
  const branchList = (key: string) => {
    try {
      return { type: "branches", list: workspace.branches(docs.get(key) as string).list() };
    } catch {
      return { type: "branches", list: [] };
    }
  };
  const unwatch = workspace.watch((e) => {
    const key = keyOf(e.path);
    const listeners = tabs.get(key) ?? [];
    if (!listeners.length) return;
    if ("branch" in e) {
      const message = JSON.stringify(branchList(key));
      for (const t of listeners) if (owns(t)) deliver(t.ws, message);
    } else if ("event" in e) {
      const message = JSON.stringify(txOf(e.event));
      for (const t of listeners) deliver(t.ws, message);
    } else if ("doc" in e) {
      gone.delete(key);
      told++;
      const message = JSON.stringify(whole(key, e.doc.session));
      for (const t of listeners) deliver(t.ws, message);
    } else if (!gone.has(key)) {
      gone.add(key);
      for (const t of listeners) send(t.ws, { type: "gone", message: e.gone });
    }
  });
  // shortcut: looks at each attached file on a timer; watch the file system if a second is ever too slow.
  const poll = setInterval(() => {
    const now = Date.now();
    for (const [id, signed] of sessions) if (ended(signed, now)) sessions.delete(id);
    for (const [key, list] of tabs) for (const t of list) if (!sessions.has(t.session)) signOut(key, t);
    for (const [key, list] of tabs)
      if (list.length)
        try {
          workspace.use(docs.get(key) as string);
        } catch {
          // the watcher has told the tabs
        }
  }, opts.pollMs ?? 1000);
  poll.unref();

  /**
   * What a tab asks to change, run on the Session as the person its session signs in. The tab supplies ops and a
   * label; who it is and which document it means were settled when it connected. Ops are validated like anyone's.
   * An apply's transaction is tagged with the tab's id and the request's number, for the tab to know it by.
   */
  const write = (key: string, m: Record<string, unknown>, actor: Actor, tab: string): unknown => {
    const problem = (message: string): TxResult => ({
      ok: false,
      problems: [{ opIndex: -1, code: "bad-value", path: "ops", message }],
    });
    let session: Session;
    try {
      session = workspace.use(docs.get(key) as string).session;
    } catch {
      return problem("the file cannot be opened");
    }
    if (m.type === "revert")
      return Number.isInteger(m.rev) ? brief(session.revert(actor, m.rev as number)) : null;
    if (m.type === "at") {
      const then = Number.isInteger(m.rev) ? session.at(m.rev as number) : null;
      return then && { doc: serialize(then) };
    }
    if (m.type === "branch" || m.type === "merge") {
      if (typeof m.name !== "string") return problem("name the branch");
      const branches = workspace.branches(docs.get(key) as string);
      try {
        if (m.type === "branch") {
          const s = branches.session(m.name);
          return { doc: serialize(s.doc), rev: s.rev };
        }
        // the person merges into main, as themselves: one transaction their undo takes back
        const prefer = m.prefer === "theirs" ? "theirs" : "ours";
        return brief(branches.merge(m.name, actor, { prefer }));
      } catch (e) {
        return problem((e as Error).message);
      }
    }
    if (m.type === "undo") return brief(session.undo(actor));
    if (m.type === "redo") return brief(session.redo(actor));
    if (!Array.isArray(m.ops)) return problem("ops must be a list");
    const label = typeof m.label === "string" && m.label ? m.label.slice(0, 200) : "Edit";
    // booleans and the other lowered ops, once the tab's attach has loaded what they need
    const lower = lowerNow(`${docs.get(key)}.assets`)?.lower;
    const tag = `${tab}:${m.n}`;
    return brief(session.apply({ actor, label, ops: m.ops as Op[], tag }, lower ? { lower } : {}));
  };
  /** The answer without what the tab already has: the changes reach it as the transaction itself. */
  const brief = <T extends TxResult>(r: T | null) => {
    if (!r?.ok) return r;
    const { changes: _, preview: __, ...rest } = r;
    return rest;
  };

  /** Tells the owner's tabs of a document: approvals and the approvals setting are theirs. */
  const tell = (key: string, message: unknown) => {
    const text = JSON.stringify(message);
    for (const t of tabs.get(key) ?? []) if (owns(t)) deliver(t.ws, text);
  };
  /** The end of a request, however it ends: off every screen, and whoever still waits is answered. */
  const settle = (r: Request, verdict: Verdict) => {
    clearTimeout(r.expiry);
    requests.delete(r.id);
    for (const done of r.waiters.splice(0)) done(verdict);
    tell(r.doc, { type: "approval-done", id: r.id });
  };
  const approve = (real: string, ask: Approval, waitMs = APPROVAL_WAIT_MS): Promise<Verdict> => {
    const key = keyOf(real);
    if (approvals === "auto") return Promise.resolve("none");
    // an answer the person gave stands whether or not their tab is still open
    const late = answers.get(ask.key);
    answers.delete(ask.key);
    if (late && late.expires > Date.now()) return Promise.resolve(late.allow ? "allowed" : "denied");
    // the same request asked again while it is still on screen waits on that one
    let r = [...requests.values()].find((x) => x.key === ask.key && x.doc === key);
    // a question still open when its tab closed is not "nobody to ask": that would let it go ahead unanswered
    if (!(tabs.get(key) ?? []).some(owns)) {
      if (r || [...requests.values()].some((x) => x.doc === key)) return Promise.resolve("pending");
      const h = held.get(key);
      if (h && h.expires > Date.now()) return Promise.resolve(h.verdict);
      return Promise.resolve((signedOut.get(key) ?? 0) > Date.now() ? "pending" : "nobody");
    }
    if (!r) {
      const id = randomBytes(16).toString("hex");
      const message = JSON.stringify({
        type: "approval",
        id,
        agent: ask.actor.id,
        name: oneLine(ask.actor.name ?? ask.actor.id).slice(0, 100),
        label: oneLine(ask.label).slice(0, 200),
        lines: shown(ask.lines),
      });
      const made: Request = {
        id,
        doc: key,
        key: ask.key,
        message,
        waiters: [],
        expiry: setTimeout(() => {
          hold(made, "pending");
          settle(made, "pending");
        }, APPROVAL_KEPT_MS),
      };
      made.expiry.unref();
      r = made;
      requests.set(id, made);
      for (const t of tabs.get(key) ?? []) if (owns(t)) deliver(t.ws, message);
    }
    const request = r;
    return new Promise<Verdict>((done) => {
      const timer = setTimeout(() => {
        request.waiters = request.waiters.filter((w) => w !== answer);
        done("pending");
      }, waitMs);
      const answer = (v: Verdict) => {
        clearTimeout(timer);
        done(v);
      };
      request.waiters.push(answer);
    });
  };
  /** A tab's answer. Only `allow: true`, for a request about the document this tab shows, is a yes. */
  const decide = (key: string, m: Record<string, unknown>) => {
    const r = typeof m.id === "string" ? requests.get(m.id) : undefined;
    if (!r || r.doc !== key) return;
    const allow = m.allow === true;
    if (!r.waiters.length) answers.set(r.key, { allow, expires: Date.now() + APPROVAL_KEPT_MS });
    if (!allow) hold(r, "denied");
    settle(r, allow ? "allowed" : "denied");
  };

  /** The answer to a change, or a call, this tab may not ask for. */
  const notAllowed = (message: string) => ({
    ok: false,
    problems: [{ opIndex: -1, code: "not-allowed", path: "op", message }],
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE });
  // ws closes a larger message itself, with 1009, before the daemon reads any of it
  const guestWss = new WebSocketServer({ noServer: true, maxPayload: MAX_GUEST_MESSAGE });
  /** Guest tabs pinged and not yet heard from. */
  const unanswered = new WeakSet<WebSocket>();
  // a guest's network can go without a word, and the daemon would keep the tab, and one of their 4, for good
  const ping = setInterval(() => {
    for (const ws of guestWss.clients) {
      if (unanswered.has(ws)) ws.terminate();
      else {
        unanswered.add(ws);
        ws.ping();
      }
    }
  }, opts.pingMs ?? GUEST_PING_MS);
  ping.unref();
  /** One listener's WebSocket upgrade, checked by its door's rules: a tab of the document it names. */
  const attach = (door: Door, req: IncomingMessage, socket: Duplex, head: Buffer) => {
    // the HTTP server no longer times out a socket it has handed to "upgrade": one left half open would stay for good
    const end = (status: number) => {
      socket.once("finish", () => socket.destroy());
      socket.end(`HTTP/1.1 ${status} Refused\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    };
    const refused = refusal(req, true, door);
    if (refused) return end(refused);
    const url = targetOf(req);
    if (!url) return end(400);
    const key = url.searchParams.get("doc") ?? "";
    const id = cookieOf(req, door);
    const signed = id === undefined ? undefined : live(id);
    // as for an asset: a key outside the session is refused alike, open or not
    const no = !signed?.keys.has(key) ? 401 : url.pathname === "/ws" && docs.has(key) ? 0 : 404;
    if (no || id === undefined || !signed) return end(no || 401);
    if (signed.role === "guest" && (tabs.get(key) ?? []).filter((t) => t.session === id).length >= GUEST_TABS)
      return end(429);
    // a new tab is sent the whole document, as a resync is: connecting again and again is no way round the limit
    if (signed.role === "guest" && balance(signed).left < 1) return end(429);
    const render = signed.render;
    const server = door === loopback ? wss : guestWss;
    server.handleUpgrade(req, socket, head, (ws) => {
      const since = performance.now();
      const tab: Tab = { ws, render, session: id, id: randomBytes(8).toString("hex"), role: signed.role };
      // before anything else, who the tab is: it says "You" of this actor and knows its own edits by its id. And the
      // most it may send at once, so the editor refuses a larger change itself instead of losing its connection
      send(ws, {
        type: "hello",
        you: signed.actor,
        role: signed.role,
        tab: tab.id,
        most: server.options.maxPayload,
      });
      // what booleans from the editor need, loaded while the person looks: write() is synchronous
      if (!render) lowerFor(`${docs.get(key)}.assets`).catch(() => {});
      snapshot(key, ws);
      if (owns(tab)) {
        send(ws, { type: "settings", approvals });
        send(ws, branchList(key));
        for (const r of requests.values()) if (r.doc === key) deliver(ws, r.message);
      }
      tabs.set(key, [tab, ...(tabs.get(key) ?? [])]);
      if (owns(tab)) signedOut.delete(key); // the owner is back: from now on approve() finds their tab
      if (!render) peers.join(key, ws, signed);
      ws.on("error", () => {});
      ws.on("pong", () => unanswered.delete(ws));
      ws.on("close", () => {
        peers.leave(ws);
        tabs.set(
          key,
          (tabs.get(key) ?? []).filter((t) => t !== tab),
        );
        // else an agent's destructive change would find nobody to ask until the tab is back
        if (owns(tab) && cutOff.has(ws)) signedOut.set(key, Date.now() + APPROVAL_KEPT_MS);
        for (const job of filming.values())
          if (job.key === key && tab.render) job.end(new Error("the render tab went away"));
      });
      /** What the message being heard costs at least: a token, if it is a guest's change the limit let through. */
      let least = 0;
      const heard = (data: RawData) => {
        if (!live(id)) return signOut(key, tab); // the session ended: the tab must sign in again
        let m: Record<string, unknown>;
        try {
          m = JSON.parse(String(data));
        } catch {
          return;
        }
        if (tab.role === "guest" && !(typeof m?.type === "string" && GUEST_MESSAGES.has(m.type))) {
          // a request is answered; a message nobody waits on is dropped, as the owner's would be from a render tab
          if (Number.isInteger(m?.n))
            send(ws, {
              type: "result",
              n: m.n,
              result: notAllowed("only the owner of the document may do this"),
            });
          return;
        }
        if (tab.role === "guest") {
          // a refused `state` is dropped, whatever it carries: the editor sends another as the person goes on
          if (balance(signed).left < 1) {
            if (Number.isInteger(m.n) && m.type !== "state")
              send(ws, {
                type: "result",
                n: m.n,
                result: notAllowed("Too many changes at once. Wait a moment."),
              });
            return;
          }
          if (m.type !== "state") least = 1;
        }
        if (m?.type === "resync") snapshot(key, ws);
        if (Number.isInteger(m?.n) && m.type === "at")
          return send(ws, { type: "result", n: m.n, result: write(key, m, signed.actor, tab.id) });
        if (
          Number.isInteger(m?.n) &&
          ["apply", "undo", "redo", "revert", "branch", "merge"].includes(m.type as string)
        )
          return send(ws, {
            type: "result",
            n: m.n,
            result: render
              ? notAllowed("the render browser changes nothing")
              : write(key, m, signed.actor, tab.id),
          });
        if (render && (m?.type === "approve" || m?.type === "approvals")) return; // only the person answers
        if (m?.type === "approve") return decide(key, m);
        if (m?.type === "tool" && Number.isInteger(m.n) && !render) {
          const n = m.n;
          const allowed = m.name === "klein_export" || m.name === "klein_job";
          if (!allowed || !opts.tool)
            return send(ws, {
              type: "result",
              n,
              result: { problems: [{ code: "bad-value", message: "a tab may call only the export tools" }] },
            });
          return void opts.tool(docs.get(key) as string, m.name as string, m.args, signed.actor).then(
            (result) => send(ws, { type: "result", n, result }),
            (e: Error) =>
              send(ws, {
                type: "result",
                n,
                result: { problems: [{ code: "internal", message: e.message }] },
              }),
          );
        }
        if (m?.type === "render-failed" && typeof m.id === "string") {
          const waiting = pictures.get(m.id);
          if (!waiting || waiting.key !== key) return;
          pictures.delete(m.id);
          return waiting.done(new Error(String(m.message ?? "the tab could not paint it").slice(0, 300)));
        }
        if (m?.type === "frames-failed" && typeof m.id === "string") {
          const job = filming.get(m.id);
          if (job?.key === key)
            job.end(new Error(String(m.message ?? "the tab could not paint the frames").slice(0, 300)));
          return;
        }
        if (m?.type === "approvals" && (m.value === "ask" || m.value === "auto")) {
          approvals = m.value;
          for (const k of tabs.keys()) tell(k, { type: "settings", approvals });
          return;
        }
        const state = m?.type === "state" ? cleanState(m) : undefined;
        if (!state) return;
        tab.state = state;
        peers.say(ws, presenceOf(state, m));
        tabs.set(key, [...(tabs.get(key) ?? []).filter((t) => t !== tab), tab]);
      };
      // a message that throws closes its own tab's socket and nothing else
      ws.on("message", (data) => {
        const since = performance.now();
        const synced = syncedMs();
        least = 0;
        try {
          heard(data);
        } catch {
          ws.close(1011, "internal error");
        }
        if (tab.role === "guest") charge(signed, ws, since, least, syncedMs() - synced);
      });
      if (tab.role === "guest") charge(signed, ws, since, 1);
    });
  };
  /** An upgrade that throws ends its own connection and nothing else. */
  const upgrade = (door: Door) => (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on("error", () => {});
    try {
      attach(door, req, socket, head);
    } catch {
      socket.destroy();
    }
  };
  server.on("upgrade", upgrade(loopback));

  await new Promise<void>((done, fail) => {
    server.once("error", fail);
    server.listen(0, ADDRESS, done);
  });
  port = (server.address() as { port: number }).port;

  /**
   * The guest listener (M20): one at a time, at the address of the share that opened it. `holders`: the shares
   * that use it, the last of which closes it. `open` is set once it listens.
   */
  type Guests = { host: string; holders: number; ready: Promise<GuestDoor>; open?: GuestDoor };
  /** `open`: every connection to the listener, by the address it comes from. */
  type GuestDoor = {
    door: Door;
    server: HttpsServer;
    port: number;
    at: string;
    open: Map<Socket, string | undefined>;
  };
  let guests: Guests | undefined;
  /** Opens the guest listener at `listen`, bound as given: the guest's browser must reach it by that name. */
  const openGuests = async (
    listen: string,
    host: string,
    wanted: number,
    tls: TlsPem,
  ): Promise<GuestDoor> => {
    let at = "";
    const door: Door = {
      hosts: () => [at],
      scheme: "https",
      cookie: GUEST_COOKIE,
      signIn: "/join",
      reasons: GUEST_REASONS,
    };
    let server: HttpsServer;
    try {
      // a guest's connection that sends nothing, or sends slowly, is ended: they come from the network. The
      // limits are checked every second, so each holds to within one
      server = createHttps(
        { ...tls, handshakeTimeout: 10_000, connectionsCheckingInterval: 1_000 },
        handle(door),
      );
    } catch (e) {
      throw new Refused("bad-value", `the certificate or its key cannot be used: ${(e as Error).message}`);
    }
    server.headersTimeout = 10_000;
    server.requestTimeout = 30_000;
    // idle for this long, a connection is closed; an open tab is not, as ws sets an upgraded socket's timeout to 0
    server.timeout = 10_000;
    // a guest needs a few: no more than this, so the guest listener never takes the descriptors the daemon
    // needs for its saves and the owner's tabs
    server.maxConnections = 64;
    // shortcut: counts by address, and a host on IPv6 may have a whole /64 of them; count by prefix if guests come
    // over IPv6
    const open = new Map<Socket, string | undefined>();
    server.on("connection", (socket: Socket) => {
      const from = socket.remoteAddress;
      if ([...open.values()].filter((a) => a === from).length >= GUEST_CONNECTIONS_EACH)
        return socket.destroy();
      open.set(socket, from);
      socket.on("close", () => open.delete(socket));
    });
    server.on("upgrade", upgrade(door));
    await new Promise<void>((done, fail) => {
      server.once("error", (e: NodeJS.ErrnoException) =>
        fail(
          new Refused(
            "io",
            e.code === "EADDRINUSE"
              ? `port ${wanted} at ${listen} is in use: choose another with --port, or leave --port out`
              : e.code === "EADDRNOTAVAIL" || e.code === "ENOTFOUND"
                ? `${listen} is not an address of this machine: give one it has, or a name that leads to one`
                : `cannot listen at ${listen}: ${e.message}`,
          ),
        ),
      );
      server.listen(wanted, listen, done);
    });
    const { address, port: bound } = server.address() as AddressInfo;
    // what was bound decides: a name may lead to every address, and ::ffff:0.0.0.0 is the whole of IPv4
    if (EVERY_ADDRESS.has(address)) {
      await new Promise((done) => server.close(done));
      throw notOne(listen);
    }
    // as the guest's browser writes it in Host and Origin: the default port left out
    const url = new URL(`https://${host}`);
    url.port = String(bound);
    at = url.host;
    return { door, server, port: bound, at, open };
  };
  const closeGuests = (g: GuestDoor) =>
    new Promise<void>((done) => {
      g.server.close(() => done());
      g.server.closeAllConnections();
      // the server's own list has neither a socket it handed to "upgrade" nor one still in its TLS handshake
      setTimeout(() => {
        for (const socket of g.open.keys()) socket.destroy();
      }, GUEST_CLOSE_GRACE_MS).unref();
    });
  /** The guest listener for one more share: the open one if it is at this address, else a new one. */
  const holdGuests = async (
    listen: string,
    host: string,
    wanted: number,
    tls: TlsPem,
  ): Promise<{ held: Guests; open: GuestDoor }> => {
    // one still opening is waited for: whether it opens, and where, decides what this share may do
    while (guests && !guests.open) await guests.ready.catch(() => {});
    if (guests?.open) {
      const { open } = guests;
      if (guests.host !== host || (wanted !== 0 && wanted !== open.port))
        throw new Refused(
          "bad-value",
          `Klein already shares at https://${open.at}: share at that address, or stop the klein share that uses it first`,
        );
      guests.holders++;
      return { held: guests, open };
    }
    const opening: Guests = { host, holders: 1, ready: openGuests(listen, host, wanted, tls) };
    // before any other share's wait: it finds the listener open, or gone
    opening.ready.then(
      (g) => {
        opening.open = g;
      },
      () => {
        if (guests === opening) guests = undefined;
      },
    );
    guests = opening;
    return { held: opening, open: await opening.ready };
  };
  const releaseGuests = (held: Guests) => {
    if (--held.holders > 0 || guests !== held) return;
    guests = undefined;
    if (held.open) void closeGuests(held.open);
  };

  /** The ids of an agent's call a guest may hear of: those of nodes in their document. */
  const ownIds = (real: string, ids: readonly string[] | undefined): { ids?: string[] } => {
    if (!ids) return {};
    try {
      const { nodes } = workspace.use(real).session.doc;
      return { ids: ids.filter((id) => nodes.has(id as Id)) };
    } catch {
      return { ids: [] }; // the file cannot be opened: its tabs have been told
    }
  };
  /** The owner's tabs of a document: neither a guest's (M20) nor the daemon's own render tab. */
  const tabsOf = (real: string) => (tabs.get(keyOf(real)) ?? []).filter(owns);
  return {
    address: (server.address() as { address: string }).address,
    port,
    get tabs() {
      return [...tabs.values()].reduce((n, list) => n + list.length, 0);
    },
    link(real, how) {
      const now = Date.now();
      for (const [code, c] of codes) if (c.expires < now) codes.delete(code);
      const code = randomBytes(32).toString("hex");
      docs.set(keyOf(real), real);
      codes.set(code, {
        key: keyOf(real),
        expires: now + (opts.codeTtlMs ?? CODE_TTL_MS),
        render: how?.render === true,
      });
      return `http://${ADDRESS}:${port}/open?code=${code}`;
    },
    session(real, actor, role) {
      docs.set(keyOf(real), real);
      return sign(actor, role, [keyOf(real)]);
    },
    async share(real, { listen, port: wanted, cert, key: pem, name }) {
      const { held, open } = await holdGuests(listen, hostOf(listen), wanted, { cert, key: pem });
      const key = keyOf(real);
      docs.set(key, real);
      const token = randomBytes(32).toString("hex");
      const hash = digest(token);
      const invite: Invite = {
        id: randomBytes(8).toString("hex"),
        key,
        name: nameOf(name, "Guest"),
        expires: Date.now() + inviteTtlMs,
      };
      invites.set(hash, invite);
      let ended = false;
      return {
        link: `https://${open.at}/join?invite=${token}`,
        name: invite.name,
        expires: invite.expires,
        end() {
          if (ended) return;
          ended = true;
          invites.delete(hash);
          // the guest's tabs are signed out as any ended session's are, and at once: they hear it before the listener
          // closes
          if (invite.session !== undefined) {
            sessions.delete(invite.session);
            for (const t of tabs.get(key) ?? []) if (t.session === invite.session) signOut(key, t);
          }
          releaseGuests(held);
        },
      };
    },
    attached: (real) => tabsOf(real).length > 0,
    activity(where, a, exact = false) {
      const under = (real: string) =>
        (where as readonly string[]).some((root) => {
          const rest = relative(root, real);
          return !rest.startsWith("..") && !isAbsolute(rest);
        });
      const keys =
        typeof where === "string"
          ? [keyOf(where)]
          : [...docs].flatMap(([k, real]) => (under(real) ? [k] : []));
      // the name is the agent's own word for itself: one plain line, as an approval shows it
      // a count a tab will show: a whole number, never less than none
      const count = (n: number | undefined) =>
        typeof n === "number" && Number.isFinite(n) ? Math.min(1e7, Math.max(0, Math.round(n))) : 0;
      const told = {
        type: "activity",
        ...a,
        name: oneLine(a.name).slice(0, 100),
        ...(a.state === "job" ? { frame: count(a.frame), frames: count(a.frames) } : {}),
      };
      const message = JSON.stringify(told);
      // a guest's tab hears only of a call on their own document, with its nodes, and of nothing else (M20)
      const theirs = exact && typeof where === "string" ? where : undefined;
      let toGuest: string | undefined;
      for (const key of keys)
        for (const t of tabs.get(key) ?? [])
          if (owns(t)) deliver(t.ws, message);
          else if (theirs !== undefined && t.role === "guest") {
            toGuest ??= JSON.stringify({ ...told, ...ownIds(theirs, a.ids) });
            deliver(t.ws, toGuest);
          }
    },
    rendering: (real) => (tabs.get(keyOf(real)) ?? []).some((t) => t.render),
    render(real, req, from, waitMs) {
      const key = keyOf(real);
      const list = tabs.get(key) ?? [];
      const tab =
        from === "render"
          ? list.findLast((t) => t.render)
          : list.findLast((t) => owns(t) && t.state?.visible === true);
      if (!tab) return Promise.resolve(null);
      const id = randomBytes(16).toString("hex");
      return new Promise((done, fail) => {
        const timer = setTimeout(() => {
          pictures.delete(id);
          done(null);
        }, waitMs);
        pictures.set(id, {
          key,
          done: (r) => {
            clearTimeout(timer);
            if (r instanceof Error) fail(r);
            else done(r);
          },
        });
        send(tab.ws, { type: "render", id, ...req });
      });
    },
    frames(real, spec, put, signal) {
      const key = keyOf(real);
      const tab = (tabs.get(key) ?? []).findLast((t) => t.render);
      if (!tab) return Promise.reject(new Error("there is no render tab to paint the frames"));
      const id = randomBytes(16).toString("hex");
      return new Promise<void>((done, fail) => {
        let stall: ReturnType<typeof setTimeout> | undefined;
        const end = (e?: Error) => {
          if (filming.get(id) !== job) return;
          filming.delete(id);
          for (const take of [...job.early.values()]) take(); // frames waiting their turn are refused
          clearTimeout(stall);
          signal.removeEventListener("abort", aborted);
          if (e) fail(e);
          else done();
        };
        const wait = () => {
          clearTimeout(stall);
          stall = setTimeout(() => end(new Error("the render tab stopped sending frames")), 60_000);
        };
        const aborted = () => end();
        const job: Frames = {
          key,
          spec,
          next: 0,
          early: new Map(),
          put: async (rgba, i) => {
            wait();
            await put(rgba, i);
          },
          end,
        };
        filming.set(id, job);
        signal.addEventListener("abort", aborted, { once: true });
        if (signal.aborted) return end();
        wait();
        send(tab.ws, { type: "frames", id, ...spec });
      });
    },
    state: (real) => tabsOf(real).findLast((t) => t.state)?.state,
    approve,
    close() {
      clearInterval(poll);
      clearInterval(ping);
      peers.close();
      for (const r of [...requests.values()]) settle(r, "pending");
      for (const p of pictures.values()) p.done(null);
      for (const job of [...filming.values()]) job.end(new Error("Klein is stopping"));
      pictures.clear();
      unwatch();
      for (const list of tabs.values()) for (const t of list) t.ws.terminate();
      wss.close();
      guestWss.close();
      const shared = guests?.ready.then(closeGuests, () => {});
      guests = undefined;
      return Promise.all([
        shared,
        new Promise<void>((done) => {
          server.close(() => done());
          server.closeAllConnections();
        }),
      ]).then(() => {});
    },
  };
}
