import { randomBytes } from "node:crypto";
import {
  closeSync,
  fstatSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { type Ask, accept, type Conn, dial, type Handler, type Link, Rejected } from "./rpc.ts";
import { openNoFollow } from "./sandbox.ts";

type Discovery = { port: number; pid: number; version: string; secret: string };
const discoveryFile = (dir: string) => join(dir, "daemon.json");

/** Where the discovery file and the journals live: a directory only this user can enter. */
export function runtimeDir(): string {
  const { KLEIN_RUNTIME_DIR, XDG_RUNTIME_DIR } = process.env;
  return (
    KLEIN_RUNTIME_DIR ??
    (XDG_RUNTIME_DIR
      ? join(XDG_RUNTIME_DIR, "klein-studio")
      : join(tmpdir(), `klein-studio-${process.getuid?.() ?? "user"}`))
  );
}
/** Makes the runtime directory if needed and refuses one that someone else made or can enter. */
function ownDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir);
  const uid = process.getuid?.();
  if (!stat.isDirectory() || (uid !== undefined && (stat.uid !== uid || stat.mode & 0o077)))
    throw new Error(`${dir} must be a private directory of yours (mode 0700); it holds the daemon's secret`);
}

/**
 * A file of the runtime directory, or undefined if there is none. Whoever wrote it chose what it says, so a file
 * that is not provably ours is refused: it must be a regular file (never a link), owned by this user, readable by
 * nobody else, in a directory with the same properties. Anything else throws.
 */
function readPrivate(dir: string, file: string, what: string): string | undefined {
  ownDir(dir);
  let fd: number;
  try {
    fd = openNoFollow(file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
    throw new Error(`${file} cannot be trusted as ${what} (${(e as Error).message})`);
  }
  try {
    const stat = fstatSync(fd);
    const uid = process.getuid?.();
    if (!stat.isFile() || (uid !== undefined && (stat.uid !== uid || stat.mode & 0o077)))
      throw new Error(
        `${file} cannot be trusted as ${what}: it must be a regular file of yours with mode 0600. Remove it and try again.`,
      );
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}

/** Writes a whole file under a private name, then links it: readers never see half a file. Throws EEXIST. */
function publish(dir: string, file: string, text: string): void {
  const own = join(dir, `${basename(file)}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`);
  writeFileSync(own, text, { flag: "wx", mode: 0o600 });
  try {
    linkSync(own, file);
  } finally {
    rmSync(own, { force: true });
  }
}

/** The discovery file, or undefined if there is none. Its secret proves the daemon, so it must be ours alone. */
export function readDiscovery(dir: string, file = discoveryFile(dir)): Discovery | undefined {
  const text = readPrivate(dir, file, "the daemon's discovery file");
  if (text === undefined) return;
  try {
    const d = JSON.parse(text) as Discovery;
    return typeof d.port === "number" && typeof d.secret === "string" ? d : undefined;
  } catch {
    return; // ours but unreadable: treated as no daemon
  }
}

/**
 * The bearer token of `klein serve --http` for one persona, made the first time: 32 random bytes as hex, in
 * `http-<persona>.token` beside the discovery file and as private. It outlives the server, so a client's config
 * keeps working across restarts; removing the file revokes it at the next start.
 */
export function httpToken(dir: string, persona: string): { token: string; file: string } {
  const file = join(dir, `http-${persona}.token`);
  const what = "an HTTP token";
  if (readPrivate(dir, file, what) === undefined)
    try {
      publish(dir, file, randomBytes(32).toString("hex"));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; // another server made it first
    }
  const token = readPrivate(dir, file, what) ?? "";
  if (!/^[0-9a-f]{64}$/.test(token))
    throw new Error(`${file} is not a Klein token. Remove it and try again.`);
  return { token, file };
}

export interface Daemon {
  readonly port: number;
  readonly connections: number;
  close(): Promise<void>;
}

/**
 * Listens on a random loopback port and publishes it. Resolves null if another daemon already holds the
 * discovery file: the file is created with `link`, which fails if the name exists, so only one can.
 */
export async function startDaemon(opts: {
  runtimeDir: string;
  version: string;
  /** Exit after this long with no connection. */
  idleMs: number;
  handler: Handler;
  /** True while something other than a connection needs the daemon (an editor tab): it does not exit idle. */
  busy?: () => boolean;
  /** A connection has closed: what it held (its leases) ends. */
  onDisconnect?: (conn: Conn) => void;
  /** Called once the daemon has stopped on its own: idle, or asked to by a front end of another version. */
  onExit?: () => void;
}): Promise<Daemon | null> {
  ownDir(opts.runtimeDir);
  const file = discoveryFile(opts.runtimeDir);
  const secret = randomBytes(32).toString("hex");
  const sockets = new Set<Socket>();
  let connections = 0;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let closing: Promise<void> | undefined;

  const close = () => {
    closing ??= new Promise<void>((done) => {
      clearTimeout(idle);
      if (readDiscovery(opts.runtimeDir)?.secret === secret) rmSync(file, { force: true });
      for (const s of sockets) s.destroy();
      server.close(() => done());
    });
    return closing;
  };
  const exit = () => void close().then(() => opts.onExit?.());
  const arm = () => {
    clearTimeout(idle);
    idle = setTimeout(() => (connections === 0 && !opts.busy?.() ? exit() : arm()), opts.idleMs);
    idle.unref();
  };

  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    accept(socket, {
      secret,
      version: opts.version,
      handler: opts.handler,
      shutdown() {
        if (connections > 1) return false;
        setImmediate(exit);
        return true;
      },
      onOpen: () => connections++,
      onClose(conn) {
        connections--;
        opts.onDisconnect?.(conn);
        arm();
      },
    });
  });
  await new Promise<void>((done, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", done);
  });
  const port = (server.address() as { port: number }).port;

  const info: Discovery = { port, pid: process.pid, version: opts.version, secret };
  try {
    publish(opts.runtimeDir, file, JSON.stringify(info));
  } catch (e) {
    await new Promise((done) => server.close(done));
    if ((e as NodeJS.ErrnoException).code === "EEXIST") return null;
    throw e;
  }
  arm();
  return {
    port,
    get connections() {
      return connections;
    },
    close,
  };
}

/** Moves a discovery file nobody answers for out of the way, unless it was replaced since `seen` was read. */
function takeAway(dir: string, seen: Discovery): void {
  const aside = join(dir, `daemon.${randomBytes(4).toString("hex")}.stale`);
  try {
    renameSync(discoveryFile(dir), aside);
  } catch {
    return; // already gone
  }
  if (readDiscovery(dir, aside)?.secret !== seen.secret)
    try {
      linkSync(aside, discoveryFile(dir)); // a new daemon's file: put it back
    } catch {
      // shortcut: a third daemon published in between and the one we moved is now unlisted; it serves its
      // clients and exits when idle. Take a lock around start-up if two daemons are ever seen in practice.
    }
  rmSync(aside, { force: true });
}

export interface DaemonClient {
  call(method: string, params: unknown, ask?: Ask): Promise<unknown>;
  /** Replaces the workspace roots of this connection. */
  setRoots(roots: readonly string[]): Promise<void>;
  close(): void;
}

/**
 * Finds the daemon, or starts one with `spawn` and waits for it. Reconnects if the daemon goes away (the new
 * connection is a new actor). Throws if a daemon of another version is busy, or refuses this client.
 */
export async function connectDaemon(opts: {
  runtimeDir: string;
  version: string;
  name: string;
  roots: readonly string[];
  /** The persona this connection works as (`klein mcp --as`); the daemon reads it from the workspace. */
  as?: string;
  /** Starts a detached daemon process. Called when there is no discovery file. */
  spawn: () => void;
}): Promise<DaemonClient> {
  let roots = opts.roots;
  const find = async (): Promise<Link> => {
    const deadline = Date.now() + 10_000;
    for (let spawned = false; ; await new Promise((r) => setTimeout(r, 50))) {
      const info = readDiscovery(opts.runtimeDir);
      if (info) {
        let link: Link | undefined;
        try {
          link = await dial(info.port, {
            secret: info.secret,
            version: opts.version,
            name: opts.name,
            roots,
            ...(opts.as === undefined ? {} : { as: opts.as }),
          });
        } catch (e) {
          if (e instanceof Rejected) throw e;
          takeAway(opts.runtimeDir, info); // a dead daemon, or another program on its old port
          spawned = false;
        }
        if (link?.version === opts.version) return link;
        if (link) {
          const answer = (await link.call("shutdown", null).catch(() => null)) as { exiting: boolean } | null;
          link.close();
          if (answer && !answer.exiting)
            throw new Error(
              `a Klein daemon of version ${link.version} (pid ${info.pid}) is serving other clients, and this is version ${opts.version}. Close the other agent sessions, or stop that process, then try again.`,
            );
        }
      } else if (!spawned) {
        opts.spawn();
        spawned = true;
      }
      if (Date.now() > deadline) throw new Error("the Klein daemon did not start within 10 seconds");
    }
  };
  let link = await find();
  const call = async (method: string, params: unknown, ask?: Ask) => {
    if (link.closed) link = await find();
    return link.call(method, params, ask);
  };
  return {
    call,
    async setRoots(next) {
      await call("set_roots", next);
      roots = next;
    },
    close: () => link.close(),
  };
}
