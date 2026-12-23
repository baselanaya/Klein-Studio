import { randomBytes } from "node:crypto";
import {
  chmodSync,
  closeSync,
  cpSync,
  existsSync,
  fstatSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Socket } from "node:net";
import { homedir, tmpdir } from "node:os";
import { basename, isAbsolute, join } from "node:path";
import { type Ask, accept, type Conn, dial, type Handler, type Link, Rejected } from "./rpc.ts";
import { openNoFollow } from "./sandbox.ts";

type Discovery = { port: number; pid: number; version: string; secret: string };
const discoveryFile = (dir: string) => join(dir, "daemon.json");

/**
 * Where the discovery file and the tokens live: a directory only this user can enter. On Linux it is memory only
 * and goes at logout, which suits them: each lives as long as its daemon or server.
 */
export function runtimeDir(): string {
  const { KLEIN_RUNTIME_DIR, XDG_RUNTIME_DIR } = process.env;
  return (
    KLEIN_RUNTIME_DIR ??
    (XDG_RUNTIME_DIR
      ? join(XDG_RUNTIME_DIR, "klein-studio")
      : join(tmpdir(), `klein-studio-${process.getuid?.() ?? "user"}`))
  );
}
/**
 * Where the journals, the undo history and the branches live: KLEIN_STATE_DIR, else each system's place for a
 * user's state. Unlike the runtime directory it outlives a logout and a reboot.
 */
export function stateDir(
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
  home = homedir(),
): string {
  if (env.KLEIN_STATE_DIR) return env.KLEIN_STATE_DIR;
  if (platform === "win32") return join(env.LOCALAPPDATA ?? join(home, "AppData", "Local"), "klein-studio");
  if (platform === "darwin") return join(home, "Library", "Application Support", "klein-studio");
  // the XDG spec: a relative value is ignored
  const xdg = env.XDG_STATE_HOME;
  return join(xdg && isAbsolute(xdg) ? xdg : join(home, ".local", "state"), "klein-studio");
}

/**
 * The journal directory in the state directory, made private. Klein up to M16 kept it in the runtime directory,
 * which a logout empties: one found there is moved over once, unless the state directory already has its own.
 * Across file systems it is copied under a name of this process's own, renamed into place, and only then removed
 * from the runtime directory, so a start that dies halfway loses nothing and the next start does it again.
 */
export function journalDir(state = stateDir(), runtime = runtimeDir()): string {
  ownDir(state);
  const dir = join(state, "journal");
  for (const name of readdirSync(state)) {
    const pid = /^journal\.(\d+)\.part$/.exec(name)?.[1];
    if (pid && !alive(Number(pid))) rmSync(join(state, name), { recursive: true, force: true });
  }
  const old = join(runtime, "journal");
  if (existsSync(dir) || !existsSync(old)) return dir;
  ownDir(runtime); // what is moved must be ours, as the discovery file must
  try {
    renameSync(old, dir);
    return dir;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || existsSync(dir)) return dir; // another daemon starting at once moved it first
    if (code !== "EXDEV") throw e;
  }
  const part = join(state, `journal.${process.pid}.part`);
  try {
    cpSync(old, part, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });
    // Node 22's cpSync makes the copied directories with the default mode, not the source's: every one is private
    chmodSync(part, 0o700);
    for (const e of readdirSync(part, { recursive: true, withFileTypes: true }))
      if (e.isDirectory()) chmodSync(join(e.parentPath, e.name), 0o700);
    renameSync(part, dir);
  } catch (e) {
    rmSync(part, { recursive: true, force: true });
    if (!existsSync(dir)) throw e; // the old journal stays where it was, whole
    return dir;
  }
  rmSync(old, { recursive: true, force: true });
  return dir;
}
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** Makes a private directory if needed and refuses one that someone else made or can enter. */
function ownDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir);
  const uid = process.getuid?.();
  if (!stat.isDirectory() || (uid !== undefined && (stat.uid !== uid || stat.mode & 0o077)))
    throw new Error(
      `${dir} must be a private directory of yours (mode 0700); it holds the daemon's secret or your edits`,
    );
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
 * Publishes the bearer token of the `klein serve --http` listening on `port`: a fresh one per server, in
 * `http-<port>.token` beside the discovery file and as private. A token lives as long as its server, so it names
 * that server's root, mode and persona, and one sent to a port after the server stopped (to whoever took the port)
 * is worth nothing. Returns the file, which the server removes when it closes.
 */
export function publishHttpToken(dir: string, port: number, token: string): string {
  const file = join(dir, `http-${port}.token`);
  ownDir(dir); // the same ownership and mode checks as the discovery file
  rmSync(file, { force: true }); // left by a server on this port that did not close
  publish(dir, file, token);
  return file;
}

export interface Daemon {
  readonly port: number;
  readonly connections: number;
  /** Sends `event` to every connection `to` picks: what a front end follows without asking (a job's progress). */
  tell(to: (conn: Conn) => boolean, event: unknown): void;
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
  const open = new Map<Conn, (event: unknown) => void>();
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
      onOpen(conn, tell) {
        connections++;
        open.set(conn, tell);
      },
      onClose(conn) {
        connections--;
        open.delete(conn);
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
    tell(to, event) {
      for (const [conn, tell] of open) if (to(conn)) tell(event);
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
  call(method: string, params: unknown, ask?: Ask, signal?: AbortSignal): Promise<unknown>;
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
  /** A front end's session id (rpc.ts), given again on every reconnect. */
  session?: string;
  /** What the daemon tells this connection unasked (rpc.ts): after a reconnect, the new daemon's. */
  onEvent?: (event: unknown) => void;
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
            ...(opts.session === undefined ? {} : { session: opts.session }),
            ...(opts.onEvent ? { onEvent: opts.onEvent } : {}),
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
  const call = async (method: string, params: unknown, ask?: Ask, signal?: AbortSignal) => {
    if (link.closed) link = await find();
    return link.call(method, params, ask, signal);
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
