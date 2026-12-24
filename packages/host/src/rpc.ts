import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { connect, type Socket } from "node:net";
import { type Persona, personaOf } from "./personas.ts";
import { checkRoot } from "./sandbox.ts";

/**
 * The loopback RPC between a front end (`klein mcp`) and the daemon: one JSON object per line over TCP.
 *
 *   client → { v, nonce }
 *   daemon → { v, nonce, mac }            mac = HMAC(secret, "daemon <client nonce> <daemon nonce>")
 *   client → { mac, name, roots, as? }    mac = HMAC(secret, "client <daemon nonce> <client nonce>")
 *   daemon → { ok, id } | { error }
 *   then    { id, method, params, ask? } → { id, result } | { id, error: { code, message } }
 *           { cancel: id }                  the caller no longer waits for call `id`: its wait ends (M18)
 *           daemon → { event }              something a front end follows without asking: a job's progress (M18)
 *
 * Each side proves it knows the secret from the discovery file without sending it, and the client checks the
 * daemon first, so a stale file that points at some other program's port leaks nothing. `as` names the
 * connection's persona (`klein mcp --as`), read here from its first root and fixed for the connection's life.
 */
/**
 * `session` is there when the front end gave a session id: the same for every connection that front end makes
 * under this name and persona, so the daemon knows it again after a restart (M18). It is a digest: the id
 * itself is kept nowhere, since whoever holds it is that actor.
 */
export type Conn = { id: string; name: string; roots: string[]; persona: Persona; session?: string };
/**
 * Sent with a call when the front end's client can put a question to the person itself (MCP `input_required`).
 * `answer` is the person's reply on the retry, to the question `token` named; `closed` when the client closed the
 * question with no answer at all. It travels beside the tool's arguments, never in them: the agent writes the
 * arguments, the client writes this.
 */
export type Ask = { answer?: { token: string; allow: boolean; closed?: boolean } };
/** `signal` aborts when the caller cancels the call or its connection closes: a handler that waits stops waiting. */
export type Handler = (
  conn: Conn,
  method: string,
  params: unknown,
  ask?: Ask,
  signal?: AbortSignal,
) => Promise<unknown>;

const HANDSHAKE_MS = 5000;
export const MAX_REQUEST = 512_000; // a call is at most 256 kB (mcp.md §6); the rest is slack for JSON escaping
const MAX_RESPONSE = 64 * 2 ** 20;

const mac = (secret: string, who: "daemon" | "client", first: string, second: string) =>
  createHmac("sha256", secret).update(`${who} ${first} ${second}`).digest("hex");
/** Whether `b` is the 64-hex-digit `a`, in constant time. */
// the shape first: timingSafeEqual throws on buffers of different byte lengths, which "é".repeat(64) would be
export const sameHex = (a: string, b: unknown) =>
  typeof b === "string" && /^[0-9a-f]{64}$/.test(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const isNonce = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{32}$/.test(v);
const askOf = (v: unknown): Ask | undefined => {
  if (typeof v !== "object" || v === null) return;
  const a = (v as Ask).answer;
  return typeof a?.token === "string"
    ? { answer: { token: a.token, allow: a.allow === true, ...(a.closed === true ? { closed: true } : {}) } }
    : {};
};

/** Calls `onLine` with each parsed line; destroys the socket on a line that is too long or not a JSON object. */
function lines(socket: Socket, max: number, onLine: (message: Record<string, unknown>) => void) {
  let buffer = "";
  socket.setEncoding("utf8");
  socket.on("data", (chunk: string) => {
    buffer += chunk;
    for (let end = buffer.indexOf("\n"); end >= 0 && !socket.destroyed; end = buffer.indexOf("\n")) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      let message: unknown;
      try {
        message = line.length > max ? null : JSON.parse(line);
      } catch {
        message = null;
      }
      if (typeof message !== "object" || message === null) socket.destroy();
      else onLine(message as Record<string, unknown>);
    }
    if (buffer.length > max) socket.destroy();
  });
}
const send = (socket: Socket, message: unknown) => socket.write(`${JSON.stringify(message)}\n`);

/** The daemon's side of one connection. */
export function accept(
  socket: Socket,
  opts: {
    secret: string;
    version: string;
    handler: Handler;
    /** Asked by a front end of another version: exit if nobody else is connected. Returns whether it will. */
    shutdown(): boolean;
    /** `tell` sends this connection an event; it is silent once the socket has closed. */
    onOpen(conn: Conn, tell: (event: unknown) => void): void;
    onClose(conn: Conn): void;
  },
): void {
  const nonce = randomBytes(16).toString("hex");
  let clientNonce: string | undefined;
  let sameVersion = false;
  let conn: Conn | undefined;
  // the calls of this connection that have not answered, by the id it gave them: only it can cancel them
  const running = new Map<unknown, AbortController>();
  const timer = setTimeout(() => socket.destroy(), HANDSHAKE_MS);
  socket.on("error", () => {});
  socket.on("close", () => {
    clearTimeout(timer);
    for (const call of running.values()) call.abort();
    running.clear();
    if (conn) opts.onClose(conn);
  });
  const fail = (id: unknown, e: unknown) =>
    send(socket, {
      id,
      error: { code: (e as { code?: unknown }).code ?? "internal", message: (e as Error).message },
    });

  lines(socket, MAX_REQUEST, (m) => {
    if (clientNonce === undefined) {
      if (!isNonce(m.nonce)) return socket.destroy();
      clientNonce = m.nonce;
      sameVersion = m.v === opts.version;
      send(socket, { v: opts.version, nonce, mac: mac(opts.secret, "daemon", clientNonce, nonce) });
    } else if (!conn) {
      if (!sameHex(mac(opts.secret, "client", nonce, clientNonce), m.mac)) return socket.destroy();
      clearTimeout(timer);
      try {
        const roots = (Array.isArray(m.roots) ? m.roots : []).map((r) => checkRoot(String(r)));
        const persona = personaOf(roots[0], m.as === undefined ? undefined : String(m.as));
        const name = String(m.name ?? "client").slice(0, 64);
        if (m.session !== undefined && !(typeof m.session === "string" && /^[0-9a-f]{32}$/.test(m.session)))
          throw new Rejected("bad-session", "a session id is 32 hex digits");
        conn = {
          id: randomBytes(4).toString("hex"),
          name,
          roots,
          persona,
          ...(typeof m.session === "string"
            ? {
                session: createHash("sha256")
                  .update(JSON.stringify([m.session, name, persona.name]))
                  .digest("hex")
                  .slice(0, 16),
              }
            : {}),
        };
      } catch (e) {
        send(socket, { error: { code: (e as { code?: unknown }).code, message: (e as Error).message } });
        return socket.end();
      }
      opts.onOpen(conn, (event) => {
        if (!socket.destroyed) send(socket, { event });
      });
      send(socket, { ok: true, id: conn.id });
    } else if ("cancel" in m) {
      // an id that names no running call (unknown, or already answered) is ignored
      running.get(m.cancel)?.abort();
    } else if (m.method === "shutdown") {
      send(socket, { id: m.id, result: { exiting: opts.shutdown() } });
    } else if (!sameVersion) {
      fail(m.id, new Error(`this daemon is version ${opts.version}`));
    } else if (m.method === "set_roots") {
      try {
        conn.roots = (m.params as unknown[]).map((r) => checkRoot(String(r)));
        send(socket, { id: m.id, result: null });
      } catch (e) {
        fail(m.id, e);
      }
    } else {
      // shortcut: at most 256 calls of one connection wait at once; a front end sends them one at a time per
      // client request, so past that a call still runs but cannot be cancelled
      const control = new AbortController();
      if (running.size < 256 && !running.has(m.id)) running.set(m.id, control);
      opts
        .handler(conn, String(m.method), m.params, askOf(m.ask), control.signal)
        .then(
          (result) => send(socket, { id: m.id, result: result ?? null }),
          (e) => fail(m.id, e),
        )
        .finally(() => {
          if (running.get(m.id) === control) running.delete(m.id);
        });
    }
  });
}

export interface Link {
  /** The daemon's version. If it is not ours, only `shutdown` is answered. */
  readonly version: string;
  readonly closed: boolean;
  /** `signal`: when it aborts the daemon is told the caller no longer waits; the call still answers. */
  call(method: string, params: unknown, ask?: Ask, signal?: AbortSignal): Promise<unknown>;
  close(): void;
}
/** The daemon answered and proved itself, then turned this client down (a root it will not serve, say). */
export class Rejected extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** The front end's side: connects, checks the daemon, proves itself. Rejects if any of that fails. */
export function dial(
  port: number,
  opts: {
    secret: string;
    version: string;
    name: string;
    roots: readonly string[];
    as?: string;
    /** 32 hex digits, random, the same for the life of this front end: who it is to a daemon that restarted. */
    session?: string;
    /** What the daemon tells this connection unasked. Whatever it is, the receiver checks its shape. */
    onEvent?: (event: unknown) => void;
  },
): Promise<Link> {
  return new Promise((resolve, reject) => {
    const nonce = randomBytes(16).toString("hex");
    const socket = connect(port, "127.0.0.1");
    const pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
    let stage: "hello" | "proof" | "open" = "hello";
    let version = "";
    let closed = false;
    let next = 0;
    const timer = setTimeout(() => socket.destroy(new Error("the daemon did not answer")), HANDSHAKE_MS);
    const giveUp = (e: Error) => {
      reject(e);
      socket.destroy();
    };
    socket.on("connect", () => send(socket, { v: opts.version, nonce }));
    socket.on("error", (e) => reject(e));
    socket.on("close", () => {
      clearTimeout(timer);
      closed = true;
      reject(new Error("the connection closed during the handshake"));
      // a call the daemon did not answer: it may have committed or not, and the caller is told which to read
      for (const p of pending.values())
        p.reject(new Rejected("daemon-restarted", "the Klein daemon stopped while this call ran"));
      pending.clear();
    });
    lines(socket, MAX_RESPONSE, (m) => {
      if (stage === "hello") {
        // check the daemon before saying anything derived from the secret
        if (!isNonce(m.nonce) || !sameHex(mac(opts.secret, "daemon", nonce, m.nonce), m.mac))
          return giveUp(new Error("whatever answered on the daemon's port is not the daemon"));
        version = String(m.v);
        stage = "proof";
        send(socket, {
          mac: mac(opts.secret, "client", m.nonce, nonce),
          name: opts.name,
          roots: opts.roots,
          as: opts.as,
          session: opts.session,
        });
      } else if (stage === "proof") {
        clearTimeout(timer);
        const error = m.error as { code?: string; message?: string } | undefined;
        if (!m.ok) return giveUp(new Rejected(error?.code ?? "internal", error?.message ?? "refused"));
        stage = "open";
        resolve({
          version,
          get closed() {
            return closed;
          },
          call: (method, params, ask, signal) =>
            new Promise((res, rej) => {
              if (closed) return rej(new Error("the Klein daemon closed the connection"));
              const id = ++next;
              const cancel = () => {
                if (!closed && pending.has(id)) send(socket, { cancel: id });
              };
              const settled =
                <T>(then: (v: T) => void) =>
                (v: T) => {
                  signal?.removeEventListener("abort", cancel);
                  then(v);
                };
              pending.set(id, { resolve: settled(res), reject: settled(rej) });
              send(socket, { id, method, params, ask });
              if (signal?.aborted) cancel();
              else signal?.addEventListener("abort", cancel, { once: true });
            }),
          close: () => socket.destroy(),
        });
      } else if ("event" in m) {
        opts.onEvent?.(m.event);
      } else {
        const waiting = pending.get(m.id as number);
        pending.delete(m.id as number);
        const error = m.error as { code: string; message: string } | undefined;
        if (error) waiting?.reject(new Rejected(error.code, error.message));
        else waiting?.resolve(m.result);
      }
    });
  });
}
