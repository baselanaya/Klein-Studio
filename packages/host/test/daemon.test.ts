import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer, connect as netConnect, type Socket } from "node:net";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  connectDaemon,
  type Daemon,
  journalDir,
  readDiscovery,
  startDaemon,
  stateDir,
} from "../src/daemon.ts";
import type { Handler } from "../src/rpc.ts";

const windows = process.platform === "win32";
let dir: string;
let root: string;
const daemons: Daemon[] = [];
const closers: (() => void)[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "klein-run-"));
  chmodSync(dir, 0o700);
  root = realpathSync(mkdtempSync(join(tmpdir(), "klein-root-")));
});
afterEach(async () => {
  for (const close of closers.splice(0)) close();
  for (const d of daemons.splice(0)) await d.close();
  rmSync(dir, { recursive: true, force: true });
  rmSync(root, { recursive: true, force: true });
});

const echo: Handler = async (conn, method, params) => ({ conn, method, params });
const start = async (opts: Partial<Parameters<typeof startDaemon>[0]> = {}) => {
  const d = await startDaemon({ runtimeDir: dir, version: "1", idleMs: 60_000, handler: echo, ...opts });
  if (d) daemons.push(d);
  return d;
};
const client = async (opts: Partial<Parameters<typeof connectDaemon>[0]> = {}) => {
  const c = await connectDaemon({
    runtimeDir: dir,
    version: "1",
    name: "test",
    roots: [root],
    spawn: () => {
      throw new Error("no daemon to connect to");
    },
    ...opts,
  });
  closers.push(c.close);
  return c;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Waits for what the daemon does next, which a loaded machine delays past any fixed sleep; the test's timeout ends a wait that never comes. */
const until = async (ok: () => boolean) => {
  while (!ok()) await sleep(5);
};
const file = () => join(dir, "daemon.json");
/** A raw connection: sends lines, collects lines. */
const raw = (port: number) => {
  const socket = netConnect(port, "127.0.0.1");
  const got: string[] = [];
  let closed = false;
  socket.setEncoding("utf8");
  socket.on("data", (d: string) => got.push(...d.split("\n").filter(Boolean)));
  socket.on("close", () => {
    closed = true;
  });
  socket.on("error", () => {});
  closers.push(() => socket.destroy());
  return {
    send: (o: unknown) => socket.write(`${JSON.stringify(o)}\n`),
    got,
    isClosed: () => closed,
    socket,
  };
};

test("the discovery file is private, and a second daemon does not take it", async () => {
  const d = await start();
  expect(d).not.toBeNull();
  if (!windows) expect(statSync(file()).mode & 0o777).toBe(0o600);
  const info = readDiscovery(dir);
  expect(info).toMatchObject({ port: d?.port, pid: process.pid, version: "1" });
  expect(info?.secret).toMatch(/^[0-9a-f]{64}$/);
  const before = readFileSync(file(), "utf8");
  expect(await start()).toBeNull();
  expect(readFileSync(file(), "utf8")).toBe(before);
  await d?.close();
  expect(existsSync(file())).toBe(false);
});

// Windows has no modes: there the runtime directory is private because it is in the user's own %TEMP%
test.skipIf(windows)("a runtime directory that others can enter is refused", async () => {
  chmodSync(dir, 0o755);
  await expect(start()).rejects.toThrow(/private/);
});

describe("a discovery file that is not provably ours is never dialled", () => {
  // whoever writes the file chooses the secret, so a planted file would pass the HMAC: the file is the trust root
  let dialled = 0;
  let planted: ReturnType<typeof createServer>;
  const plant = async (write: (text: string) => void) => {
    planted = createServer(() => dialled++);
    await new Promise<void>((r) => planted.listen(0, "127.0.0.1", r));
    const port = (planted.address() as { port: number }).port;
    write(JSON.stringify({ port, pid: process.pid, version: "1", secret: "aa".repeat(32) }));
  };
  beforeEach(() => {
    dialled = 0;
  });
  afterEach(() => new Promise((r) => planted.close(r)));

  test.skipIf(windows)("wrong mode", async () => {
    await plant((text) => writeFileSync(file(), text, { mode: 0o644 }));
    chmodSync(file(), 0o644);
    await expect(client()).rejects.toThrow(/cannot be trusted/);
    expect(() => readDiscovery(dir)).toThrow(/mode 0600/);
    expect(dialled).toBe(0);
  });

  test("a symlink", async () => {
    await plant((text) => {
      writeFileSync(join(root, "elsewhere.json"), text, { mode: 0o600 });
      symlinkSync(join(root, "elsewhere.json"), file());
    });
    await expect(client()).rejects.toThrow(/cannot be trusted/);
    expect(dialled).toBe(0);
  });

  test.skipIf(windows)("a runtime directory others can enter", async () => {
    await plant((text) => writeFileSync(file(), text, { mode: 0o600 }));
    chmodSync(dir, 0o755);
    await expect(client()).rejects.toThrow(/private directory/);
    expect(() => readDiscovery(dir)).toThrow(/private directory/);
    expect(dialled).toBe(0);
  });
});

test("a call round-trips and carries the connection's name, roots and persona", async () => {
  await start();
  const c = await client();
  expect(await c.call("hello", { a: 1 })).toEqual({
    conn: {
      id: expect.stringMatching(/^[0-9a-f]{8}$/),
      name: "test",
      roots: [root],
      persona: expect.objectContaining({ name: "full" }),
    },
    method: "hello",
    params: { a: 1 },
  });
  await c.setRoots([]);
  expect(await c.call("hello", null)).toMatchObject({ conn: { roots: [] } });
});

test("a cancelled call's wait ends, and so does every wait of a connection that closes (M18)", async () => {
  const ended: string[] = [];
  const started: string[] = [];
  // a handler that waits as a job or an approval does: until its signal says the caller has gone
  const waits: Handler = (_conn, method, _params, _ask, signal) =>
    new Promise((done) => {
      if (method !== "wait") return done("quick");
      started.push(method);
      signal?.addEventListener("abort", () => {
        ended.push(method);
        done("stopped waiting");
      });
    });
  await start({ handler: waits });
  const c = await client();
  const gone = new AbortController();
  const waiting = c.call("wait", null, undefined, gone.signal);
  await until(() => started.length === 1);
  gone.abort();
  // the call still answers: what the daemon had when the wait ended
  expect(await waiting).toBe("stopped waiting");
  expect(await c.call("other", null)).toBe("quick");
  // a signal that aborts after its call answered sends nothing
  const late = new AbortController();
  expect(await c.call("other", null, undefined, late.signal)).toBe("quick");
  late.abort();
  // a connection that closes ends its waits
  void c.call("wait", null).catch(() => {});
  await until(() => started.length === 2);
  c.close();
  await until(() => ended.length === 2);
  expect(ended).toEqual(["wait", "wait"]);
});

test("cancel reaches only the caller's own calls, and what is not an id is ignored", async () => {
  const ended: string[] = [];
  const waits: Handler = (conn, _method, _params, _ask, signal) =>
    new Promise((done) => {
      signal?.addEventListener("abort", () => {
        ended.push(conn.name);
        done(null);
      });
    });
  await start({ handler: waits });
  const a = await client({ name: "a" });
  const b = await client({ name: "b" });
  // both connections number their calls from 1
  void a.call("wait", null).catch(() => {});
  const gone = new AbortController();
  void b.call("wait", null, undefined, gone.signal).catch(() => {});
  await sleep(30);
  gone.abort();
  await sleep(50);
  expect(ended).toEqual(["b"]);
});

test("the daemon tells an event to the connections it picks, and to no other", async () => {
  const d = await start();
  const heard: unknown[] = [];
  const other: unknown[] = [];
  await client({ name: "a", onEvent: (e) => heard.push(e) });
  await client({ name: "b", onEvent: (e) => other.push(e) });
  d?.tell((conn) => conn.name === "a", { job: { id: "j1" } });
  await sleep(50);
  expect(heard).toEqual([{ job: { id: "j1" } }]);
  expect(other).toEqual([]);
});

test("errors come back with their code", async () => {
  await start({
    handler: async () => {
      throw Object.assign(new Error("no"), { code: "nope" });
    },
  });
  const c = await client();
  await expect(c.call("x", null)).rejects.toMatchObject({ message: "no", code: "nope" });
});

test("a client that does not know the secret runs nothing", async () => {
  let ran = 0;
  const d = await start({
    handler: async () => {
      ran++;
    },
  });
  const secret = readDiscovery(dir)?.secret as string;
  const c = raw(d?.port as number);
  const nonce = "ab".repeat(16);
  c.send({ v: "1", nonce });
  await sleep(50);
  const hello = JSON.parse(c.got[0] as string);
  // the daemon proves itself with a MAC only the secret can make; the secret itself is never on the wire
  expect(hello.mac).toBe(createHmac("sha256", secret).update(`daemon ${nonce} ${hello.nonce}`).digest("hex"));
  expect(JSON.stringify(c.got)).not.toContain(secret);
  // replaying the daemon's own MAC, or a MAC under another secret, is not a proof
  c.send({ mac: hello.mac, name: "evil", roots: [root] });
  c.send({ id: 1, method: "hello", params: null });
  await sleep(50);
  expect(c.isClosed()).toBe(true);
  expect(c.got).toHaveLength(1);
  expect(ran).toBe(0);

  const skip = raw(d?.port as number);
  skip.send({ id: 1, method: "hello", params: null }); // no handshake at all
  await sleep(50);
  expect([skip.isClosed(), ran]).toEqual([true, 0]);
});

test("a MAC of the right length in characters but not in bytes closes the connection, and the daemon stays up", async () => {
  const d = await start();
  const c = raw(d?.port as number);
  c.send({ v: "1", nonce: "ab".repeat(16) });
  await sleep(50);
  c.send({ mac: "\u00e9".repeat(64), name: "x", roots: [root] });
  await sleep(50);
  expect(c.isClosed()).toBe(true);
  const again = raw(d?.port as number);
  again.send({ v: "1", nonce: "cd".repeat(16) });
  await sleep(50);
  expect(again.got).toHaveLength(1);
});

test("a line over 512 kB closes the connection", async () => {
  const d = await start();
  const c = raw(d?.port as number);
  c.socket.write("x".repeat(600_000));
  await sleep(100);
  expect(c.isClosed()).toBe(true);
});

test("a root of the home directory fails the handshake", async () => {
  await start();
  await expect(client({ roots: [homedir()] })).rejects.toMatchObject({ code: "bad-root" });
  const c = await client();
  await expect(c.setRoots(["/"])).rejects.toMatchObject({ code: "bad-root" });
});

test("something else on the port learns nothing from the client, and the stale file is replaced", async () => {
  // a program that is not a daemon now holds the port a stale discovery file names
  const seen: string[] = [];
  const sockets: Socket[] = [];
  const imposter = createServer((s) => {
    sockets.push(s);
    s.setEncoding("utf8");
    s.on("data", (d: string) => {
      seen.push(d);
      s.write(`${JSON.stringify({ v: "1", nonce: "cd".repeat(16), mac: "00".repeat(32) })}\n`);
    });
    s.on("error", () => {});
  });
  await new Promise<void>((r) => imposter.listen(0, "127.0.0.1", r));
  const port = (imposter.address() as { port: number }).port;
  const secret = "ef".repeat(32);
  writeFileSync(file(), JSON.stringify({ port, pid: process.pid, version: "1", secret }), { mode: 0o600 });
  let spawned = 0;
  const c = await client({
    spawn: () => {
      spawned++;
      void start();
    },
  });
  expect(spawned).toBe(1);
  expect(await c.call("hello", 1)).toMatchObject({ params: 1 });
  expect(seen.length).toBeGreaterThan(0);
  for (const s of seen) {
    expect(s).not.toContain(secret);
    expect(JSON.parse(s)).not.toHaveProperty("mac"); // the client never got as far as proving itself
  }
  for (const s of sockets) s.destroy();
  await new Promise((r) => imposter.close(r));
});

test("a discovery file left by a dead daemon is replaced", async () => {
  const stale = { port: 9, pid: 2 ** 22 + 1, version: "1", secret: "aa".repeat(32) };
  writeFileSync(file(), JSON.stringify(stale), { mode: 0o600 });
  const c = await client({ spawn: () => void start() });
  expect(await c.call("hello", 1)).toMatchObject({ params: 1 });
  expect(readDiscovery(dir)?.pid).toBe(process.pid);
});

test("a daemon of another version is asked to exit if idle, and refused if busy", async () => {
  let exited = 0;
  await start({ version: "0", onExit: () => exited++ });
  const c = await client({ spawn: () => void start() });
  expect(exited).toBe(1);
  expect(readDiscovery(dir)?.version).toBe("1");
  expect(await c.call("hello", 1)).toMatchObject({ params: 1 });
  // now the other way round: this daemon has a client, so a front end of another version cannot take over
  await expect(client({ version: "2" })).rejects.toThrow(/version 1 .*pid \d+/);
  expect(await c.call("hello", 2)).toMatchObject({ params: 2 });
});

test("the daemon exits when idle, and not while a client is connected", async () => {
  let exited = 0;
  await start({ idleMs: 100, onExit: () => exited++ });
  const c = await client();
  await sleep(300);
  expect(exited).toBe(0);
  c.close();
  await sleep(300);
  expect(exited).toBe(1);
  expect(existsSync(file())).toBe(false);
});

test("the daemon does not exit idle while it is busy (an editor tab is open)", async () => {
  let exited = 0;
  let busy = true;
  await start({ idleMs: 100, busy: () => busy, onExit: () => exited++ });
  await sleep(300);
  expect(exited).toBe(0);
  busy = false;
  await sleep(300);
  expect(exited).toBe(1);
});

test("a client reconnects when its daemon has gone", async () => {
  const first = await start();
  const c = await client({ spawn: () => void start() });
  await c.call("hello", 1);
  await first?.close();
  await sleep(20);
  expect(await c.call("hello", 2)).toMatchObject({ params: 2 });
});

test("a session id names the same actor after a restart; another name or persona is another actor (M18)", async () => {
  const first = await start();
  const session = "0123456789abcdef0123456789abcdef";
  const c = await client({ session, spawn: () => void start() });
  const before = (await c.call("who", null)) as { conn: { id: string; session: string } };
  // a digest, never the id itself: the id is what makes a connection that actor
  expect(before.conn.session).toMatch(/^[0-9a-f]{16}$/);
  expect(session).not.toContain(before.conn.session);
  await first?.close();
  await sleep(20);
  const after = (await c.call("who", null)) as typeof before;
  expect(after.conn.session).toBe(before.conn.session);
  expect(after.conn.id).not.toBe(before.conn.id);
  const sessionOf = async (opts: Parameters<typeof client>[0]) =>
    ((await (await client(opts)).call("who", null)) as typeof before).conn.session;
  expect(await sessionOf({ session, name: "other" })).not.toBe(before.conn.session);
  expect(await sessionOf({ session, as: "reviewer" })).not.toBe(before.conn.session);
  expect(await sessionOf({ session: "f".repeat(32) })).not.toBe(before.conn.session);
  expect(await sessionOf({})).toBeUndefined();
  // not 32 hex digits: refused at the handshake
  for (const bad of ["", "abc", "g".repeat(32), "A".repeat(32), "0".repeat(33)])
    await expect(client({ session: bad })).rejects.toMatchObject({ code: "bad-session" });
});

test("a call the daemon never answered says daemon-restarted", async () => {
  const d = await start({ handler: () => new Promise(() => {}) });
  const c = await client();
  const waiting = c.call("wait", null);
  await sleep(20);
  await d?.close();
  await expect(waiting).rejects.toMatchObject({ code: "daemon-restarted" });
});

test("klein daemon started twice at once leaves one process", async () => {
  const cli = resolve("packages/mcp/src/cli.ts");
  const env = { ...process.env, KLEIN_RUNTIME_DIR: dir, KLEIN_STATE_DIR: root, KLEIN_IDLE_MS: "60000" };
  const procs = [0, 1].map(() => spawn(process.execPath, [cli, "daemon"], { env, stdio: "ignore" }));
  closers.push(() => {
    for (const p of procs) p.kill();
  });
  const exits = procs.map((p) => new Promise<number | null>((r) => p.on("exit", (code) => r(code))));
  const first = await Promise.race(exits);
  expect(first).toBe(0); // the one that lost the discovery file
  await sleep(300);
  const alive = procs.filter((p) => p.exitCode === null && p.signalCode === null);
  expect(alive).toHaveLength(1);
  expect(readDiscovery(dir)?.pid).toBe(alive[0]?.pid);
  alive[0]?.kill();
  await Promise.all(exits);
  // removed on SIGTERM; Windows has no SIGTERM to catch, and the next client moves the stale file away
  if (!windows) expect(existsSync(file())).toBe(false);
});

describe("the journal lives in a state directory that outlives a logout (audit C2)", () => {
  test("each system's place for a user's state, or KLEIN_STATE_DIR", () => {
    const home = "/home/sam";
    expect(stateDir({ KLEIN_STATE_DIR: "/s" }, "linux", home)).toBe("/s");
    // joined with the separator of the system the test runs on, as a real call on that system would be
    expect(stateDir({}, "linux", home)).toBe(join(home, ".local", "state", "klein-studio"));
    expect(stateDir({ XDG_STATE_HOME: "/x/state" }, "linux", home)).toBe(join("/x/state", "klein-studio"));
    expect(stateDir({ XDG_STATE_HOME: "relative" }, "linux", home)).toBe(
      join(home, ".local", "state", "klein-studio"),
    );
    expect(stateDir({}, "darwin", home)).toBe(join(home, "Library", "Application Support", "klein-studio"));
    expect(stateDir({ LOCALAPPDATA: "C:\\Users\\sam\\AppData\\Local" }, "win32", home)).toBe(
      join("C:\\Users\\sam\\AppData\\Local", "klein-studio"),
    );
  });

  /** A journal as an earlier version left it in the runtime directory: a branch, a history log, a write-ahead entry. */
  const oldJournal = (runtime: string) => {
    const old = join(runtime, "journal");
    mkdirSync(join(old, "branches", "abc"), { recursive: true, mode: 0o700 });
    mkdirSync(join(old, "history"), { mode: 0o700 });
    writeFileSync(join(old, "branches", "abc", "b1.json"), "branch", { mode: 0o600 });
    writeFileSync(join(old, "history", "abc.jsonl"), "history", { mode: 0o600 });
    writeFileSync(join(old, "abc.jsonl"), "wal", { mode: 0o600 });
    return old;
  };
  const moved = (journal: string) => {
    expect(readFileSync(join(journal, "branches", "abc", "b1.json"), "utf8")).toBe("branch");
    expect(readFileSync(join(journal, "history", "abc.jsonl"), "utf8")).toBe("history");
    expect(readFileSync(join(journal, "abc.jsonl"), "utf8")).toBe("wal");
    if (!windows) {
      expect(statSync(dirname(journal)).mode & 0o777).toBe(0o700);
      expect(statSync(join(journal, "branches", "abc")).mode & 0o777).toBe(0o700);
      expect(statSync(join(journal, "branches", "abc", "b1.json")).mode & 0o777).toBe(0o600);
    }
  };

  test("an old journal in the runtime directory is moved once, and a second start changes nothing", () => {
    const state = join(root, "state");
    const old = oldJournal(dir);
    const journal = journalDir(state, dir);
    expect(journal).toBe(join(state, "journal"));
    moved(journal);
    expect(existsSync(old)).toBe(false);
    // a journal left in the runtime directory again (an older Klein ran meanwhile) does not replace the new one
    oldJournal(dir);
    writeFileSync(join(journal, "abc.jsonl"), "newer", { mode: 0o600 });
    expect(journalDir(state, dir)).toBe(journal);
    expect(readFileSync(join(journal, "abc.jsonl"), "utf8")).toBe("newer");
    expect(existsSync(old)).toBe(true);
  });

  test("across file systems it is copied, then the old one removed; a copy cut short is redone", () => {
    const shm = "/dev/shm";
    if (windows || !existsSync(shm) || statSync(shm).dev === statSync(tmpdir()).dev) return;
    const state = mkdtempSync(join(shm, "klein-state-"));
    closers.push(() => rmSync(state, { recursive: true, force: true }));
    const old = oldJournal(dir);
    mkdirSync(join(state, "journal.999999999.part")); // left by a start that died while copying
    moved(journalDir(state, dir));
    expect(existsSync(old)).toBe(false);
    expect(readdirSync(state)).toEqual(["journal"]);
  });

  test("a state directory someone else can enter is refused", () => {
    if (windows) return;
    const state = join(root, "open");
    mkdirSync(state, { mode: 0o755 });
    chmodSync(state, 0o755);
    expect(() => journalDir(state, dir)).toThrow(/private directory/);
  });
});
