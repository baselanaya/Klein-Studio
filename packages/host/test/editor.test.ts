import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { type IncomingHttpHeaders, type IncomingMessage, request } from "node:http";
import { request as requestTls } from "node:https";
import { connect as connectNet, createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect as connectTls } from "node:tls";
import { type Id, openReplica, parse, type Replica, serialize } from "@klein/core";
import { DEFAULT_LAYOUT } from "@klein/tokens";
import * as fc from "fast-check";
import { WebSocket } from "ws";
import { actors, arbIntent, toOps, tx } from "../../core/test/intents.ts";
import { trackActivity } from "../src/activity.ts";
import { assetStore } from "../src/assets.ts";
import { type EditorServer, type Shared, type ShareRequest, startEditorServer } from "../src/editor.ts";
import { lowerFor } from "../src/lower.ts";
import { openWorkspace, type Workspace } from "../src/workspace.ts";
import { selfSigned } from "./tls.ts";

/** A disk whose sync takes this long, as on a slow runner: 0 is the real disk. */
const disk = vi.hoisted(() => ({ syncMs: 0 }));
vi.mock("node:fs", async (real) => {
  const fs = await real<typeof import("node:fs")>();
  const wait = new Int32Array(new SharedArrayBuffer(4));
  return {
    ...fs,
    fsyncSync: (fd: number) => {
      if (disk.syncMs) Atomics.wait(wait, 0, 0, disk.syncMs);
      fs.fsyncSync(fd);
    },
  };
});

let dir: string;
let file: string;
let workspace: Workspace;
let server: EditorServer;
let origin: string;
const sockets: WebSocket[] = [];

beforeEach(async () => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "klein-editor-")));
  file = join(dir, "hello.klein");
  cpSync("fixtures/hello.klein", file);
  mkdirSync(join(dir, "static", "assets"), { recursive: true });
  writeFileSync(join(dir, "static", "index.html"), "<!doctype html><title>Klein</title>");
  writeFileSync(join(dir, "static", "assets", "app.js"), "export {};");
  writeFileSync(join(dir, "secret.txt"), "outside the bundle");
  symlinkSync(join(dir, "secret.txt"), join(dir, "static", "link.txt"));
  workspace = openWorkspace({ journalDir: join(dir, "journal") });
  server = await startEditorServer({
    workspace,
    staticDir: join(dir, "static"),
    codeTtlMs: 300,
    pollMs: 40,
    configDir: join(dir, "config"),
  });
  origin = `http://127.0.0.1:${server.port}`;
});
afterEach(async () => {
  for (const s of sockets.splice(0)) s.terminate();
  await server.close();
  rmSync(dir, { recursive: true, force: true });
});

type Answer = { status: number; headers: IncomingHttpHeaders; body: string; raw: Buffer };
/** The whole of an answer, once it has come. */
const collect = (res: IncomingMessage, done: (a: Answer) => void) => {
  const chunks: Buffer[] = [];
  res.on("data", (chunk) => chunks.push(chunk));
  res.on("end", () => {
    const raw = Buffer.concat(chunks);
    done({ status: res.statusCode ?? 0, headers: res.headers, body: raw.toString("utf8"), raw });
  });
};
/** A raw request, so that Host, Origin and Cookie can be anything. */
const get = (path: string, headers: Record<string, string> = {}, method = "GET", send?: Uint8Array) =>
  new Promise<Answer>((done, fail) => {
    const req = request({ host: "127.0.0.1", port: server.port, path, method, headers }, (res) =>
      collect(res, done),
    );
    req.on("error", fail);
    req.end(send);
  });
/** Signs in with a fresh code and returns the cookie and the document's key. */
async function signIn(real = file) {
  const url = new URL(server.link(real));
  const r = await get(url.pathname + url.search);
  const cookie = (r.headers["set-cookie"]?.[0] ?? "").split(";")[0] as string;
  return { r, cookie, key: new URL(r.headers.location ?? "/", origin).searchParams.get("doc") ?? "" };
}
/** Resolves with the open socket, or rejects with the HTTP status the upgrade got. */
const socket = (path: string, headers: Record<string, string>) =>
  new Promise<WebSocket>((done, fail) => {
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}${path}`, { headers });
    sockets.push(ws);
    ws.on("open", () => done(ws));
    ws.on("unexpected-response", (_, res) => fail(res.statusCode));
    ws.on("error", (e) => fail(e));
  });
/**
 * A tab: a socket and everything it has been sent, with a replica kept the way the editor keeps one. `at`: the
 * listener it connects to, loopback unless a guest's (M20).
 */
async function tab(cookie: string, key: string, at?: { url: string; origin: string; ca: string }) {
  // biome-ignore lint/suspicious/noExplicitAny: everything but answers, read freely
  const messages: any[] = [];
  // biome-ignore lint/suspicious/noExplicitAny: settings and approval requests
  const notes: any[] = [];
  // biome-ignore lint/suspicious/noExplicitAny: answers to what the tab asked, read freely
  const results: any[] = [];
  const replica: Replica = openReplica();
  const waiting: (() => void)[] = [];
  const ws = at
    ? new WebSocket(`${at.url}/ws?doc=${key}`, { headers: { cookie, origin: at.origin }, ca: at.ca })
    : new WebSocket(`ws://127.0.0.1:${server.port}/ws?doc=${key}`, { headers: { cookie, origin } });
  sockets.push(ws);
  ws.on("message", (data) => {
    const m = JSON.parse(String(data));
    if (m.type === "result") results.push(m);
    else if (["snapshot", "tx", "gone"].includes(m.type)) messages.push(m);
    else notes.push(m);
    if (m.type === "snapshot" || m.type === "tx") expect(replica.apply(m)).toBe("ok");
    for (const wake of waiting.splice(0)) wake();
  });
  await new Promise((done, fail) => ws.on("open", done).on("error", fail));
  const until = async (ok: () => boolean) => {
    for (const end = Date.now() + 2000; !ok(); ) {
      if (Date.now() > end) throw new Error(`timed out; got ${messages.map((m) => m.type).join(", ")}`);
      await Promise.race([new Promise<void>((r) => waiting.push(r)), new Promise((r) => setTimeout(r, 50))]);
    }
  };
  await until(() => messages.some((m) => m.type === "snapshot"));
  /** Sends a request the way the editor does and resolves with the daemon's answer to it. */
  const ask = async (m: Record<string, unknown>) => {
    const n = results.length + 1000;
    ws.send(JSON.stringify({ ...m, n }));
    await until(() => results.some((r) => r.n === n));
    return results.find((r) => r.n === n).result;
  };
  return { ws, messages, notes, results, replica, until, ask };
}
const me = actors[0];
const bot = actors[1];
const setX = (x: number) => tx(bot, [{ op: "set", id: "n_card" as Id, props: { x } }]);
/** Whoever a sign-in code signs in, by the name their settings give: "Owner" until they set one. */
const owner = { kind: "user", id: "editor", name: "Owner" };
/** Every file under a folder, as text: what the daemon keeps there. */
const kept = (folder: string): string =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => readFileSync(join(f.parentPath, f.name), "utf8"))
    .join("\n");

describe("who may talk to the editor server", () => {
  test("it listens on the loopback address only", () => {
    expect(server.address).toBe("127.0.0.1");
    expect(server.port).toBeGreaterThan(0);
  });

  test("a code signs in once: an HttpOnly, SameSite=Strict cookie and a redirect that names no file", async () => {
    const { r, cookie, key } = await signIn();
    expect(r.status).toBe(303);
    expect(r.headers["set-cookie"]).toEqual([expect.stringMatching(/^klein_session=[0-9a-f]{64}; /)]);
    const attrs = (r.headers["set-cookie"]?.[0] ?? "").split("; ").slice(1).sort();
    expect(attrs).toEqual(["HttpOnly", "Max-Age=86400", "Path=/", "SameSite=Strict"]);
    expect(r.headers.location).toBe(`/?doc=${key}`);
    expect(key).toMatch(/^[0-9a-f]{16}$/);
    expect(JSON.stringify([r.headers, r.body])).not.toContain("hello");
    const page = await get(r.headers.location as string, { cookie });
    expect([page.status, page.headers["content-type"]]).toEqual([200, "text/html; charset=utf-8"]);
    expect(page.body).toContain("<title>Klein</title>");
  });

  test("a code used twice, a wrong code and an expired code get no cookie", async () => {
    const url = new URL(server.link(file));
    expect((await get(url.pathname + url.search)).status).toBe(303);
    const wrong = `/open?code=${"0".repeat(64)}`;
    const late = new URL(server.link(file));
    await new Promise((r) => setTimeout(r, 350));
    for (const path of [url.pathname + url.search, wrong, "/open", late.pathname + late.search]) {
      const r = await get(path);
      expect([path, r.status, r.headers["set-cookie"]]).toEqual([path, 401, undefined]);
    }
  });

  test("without the cookie there is nothing to see", async () => {
    for (const path of ["/", "/assets/app.js", "/?doc=abc"]) expect((await get(path)).status).toBe(401);
    expect((await get("/", { cookie: `klein_session=${"a".repeat(64)}` })).status).toBe(401);
    const { key } = await signIn();
    await expect(socket(`/ws?doc=${key}`, { origin })).rejects.toBe(401);
    await expect(socket(`/ws?doc=${key}`, { origin, cookie: "klein_session=nope" })).rejects.toBe(401);
  });

  test("a forged Host is refused before anything else (DNS rebinding)", async () => {
    const { cookie, key } = await signIn();
    const link = new URL(server.link(file));
    for (const host of [
      "evil.test",
      `evil.test:${server.port}`,
      `127.0.0.1:${server.port + 1}`,
      "127.0.0.1",
    ]) {
      expect([host, (await get("/", { cookie, host })).status]).toEqual([host, 421]);
      expect((await get(link.pathname + link.search, { host })).status).toBe(421); // and the code is not spent
      const evil = `http://${host}`;
      await expect(socket(`/ws?doc=${key}`, { cookie, host, origin: evil })).rejects.toBe(421);
    }
    expect((await get("/", { cookie, host: `localhost:${server.port}` })).status).toBe(200);
    expect((await get(link.pathname + link.search)).status).toBe(303);
  });

  test("a page from another origin is refused, even with the cookie", async () => {
    const { cookie, key } = await signIn();
    const others = [
      `http://127.0.0.1:${server.port + 1}`, // same site, so SameSite does not stop it
      `https://127.0.0.1:${server.port}`,
      "https://evil.test",
      "null",
    ];
    for (const other of others) {
      expect([other, (await get("/assets/app.js", { cookie, origin: other })).status]).toEqual([other, 403]);
      await expect(socket(`/ws?doc=${key}`, { cookie, origin: other })).rejects.toBe(403);
    }
    await expect(socket(`/ws?doc=${key}`, { cookie })).rejects.toBe(403); // no Origin at all
    const fetched = { cookie, "sec-fetch-site": "cross-site", "sec-fetch-mode": "no-cors" };
    expect((await get("/assets/app.js", fetched)).status).toBe(403);
    expect((await get("/assets/app.js", { cookie, origin })).status).toBe(200);
    expect((await get("/assets/app.js", { cookie, origin: `http://localhost:${server.port}` })).status).toBe(
      200,
    );
    (await socket(`/ws?doc=${key}`, { cookie, origin })).close();
  });

  test("a link from another site may open the sign-in page, and nothing else", async () => {
    const nav = {
      "sec-fetch-site": "cross-site",
      "sec-fetch-mode": "navigate",
      "sec-fetch-dest": "document",
    };
    const url = new URL(server.link(file));
    expect((await get(url.pathname + url.search, nav)).status).toBe(303);
    const { cookie } = await signIn();
    expect((await get("/", { cookie, ...nav })).status).toBe(403);
  });

  test("every answer carries the content security policy and its companions", async () => {
    const { cookie } = await signIn();
    const answers = [
      await get("/", { cookie }),
      await get("/nope", { cookie }),
      await get("/"),
      await get("/", { host: "evil.test" }),
    ];
    expect(answers.map((a) => a.status)).toEqual([200, 404, 401, 421]);
    for (const a of answers) {
      const csp = String(a.headers["content-security-policy"]);
      for (const part of [
        "default-src 'none'",
        "script-src 'self' 'wasm-unsafe-eval'",
        "connect-src 'self' data:",
        "frame-ancestors 'none'",
        "base-uri 'none'",
        "object-src 'none'",
        "form-action 'none'",
      ])
        expect(csp).toContain(part);
      expect(csp).not.toMatch(/script-src[^;]*'unsafe-(inline|eval)'/);
      expect(a.headers).toMatchObject({
        "x-frame-options": "DENY",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "cross-origin-resource-policy": "same-origin",
        "cross-origin-opener-policy": "same-origin",
        "cache-control": "no-store",
      });
    }
  });

  test("a bundle file that cannot be read ends that answer, not the daemon", async () => {
    const { cookie } = await signIn();
    chmodSync(join(dir, "static", "assets", "app.js"), 0o000);
    await get("/assets/app.js", { cookie }).catch(() => undefined);
    chmodSync(join(dir, "static", "assets", "app.js"), 0o644);
    expect((await get("/assets/app.js", { cookie })).status).toBe(200);
  });

  test("only files of the bundle are served, and only to GET", async () => {
    const { cookie } = await signIn();
    const js = await get("/assets/app.js", { cookie });
    expect([js.status, js.headers["content-type"]]).toEqual([200, "text/javascript; charset=utf-8"]);
    for (const path of [
      "/../secret.txt",
      "/%2e%2e/secret.txt",
      "/assets/..%2f..%2fsecret.txt",
      "/assets/%2e%2e/%2e%2e/secret.txt",
      "/link.txt", // a link out of the bundle
      "/assets",
      "/%00",
      "/%zz",
    ])
      expect([path, (await get(path, { cookie })).status]).toEqual([path, 404]);
    expect((await get("/", { cookie, origin }, "POST")).status).toBe(405);
    expect((await get("/unknown/route", { cookie })).body).not.toContain(dir);
  });
});

describe("what a tab is sent", () => {
  test("a snapshot, then each transaction in order; two tabs get the same", async () => {
    const { session } = workspace.use(file);
    session.apply(setX(1));
    const { cookie, key } = await signIn();
    const a = await tab(cookie, key);
    const b = await tab(cookie, key);
    expect(a.messages[0]).toMatchObject({ type: "snapshot", rev: 1, name: "hello.klein" });
    expect(a.replica.history).toMatchObject([{ rev: 1, actor: bot, ids: ["n_card"] }]);
    session.apply(setX(2));
    session.apply(tx(me, [{ op: "create", kind: "rect", at: { parent: "n_home" as Id } }]));
    session.undo(me);
    await a.until(() => a.replica.rev === 4);
    await b.until(() => b.replica.rev === 4);
    expect(a.messages.map((m) => m.type)).toEqual(["snapshot", "tx", "tx", "tx"]);
    expect(a.messages).toEqual(b.messages);
    expect(serialize(a.replica.doc!)).toBe(serialize(session.doc));
    expect(server.tabs).toBe(2);
  });

  test("after any sequence of transactions the replica equals the daemon's document", async () => {
    const { cookie, key } = await signIn();
    const t = await tab(cookie, key);
    await fc.assert(
      fc.asyncProperty(fc.array(arbIntent, { maxLength: 20 }), async (intents) => {
        const { session } = workspace.use(file);
        for (const it of intents) {
          if (it.kind === "bad") session.undo(actors[it.actor]!);
          else session.apply(tx(actors[it.actor]!, toOps(session.doc, it)));
        }
        await t.until(() => t.replica.rev === session.rev);
        expect(serialize(t.replica.doc!)).toBe(serialize(session.doc));
        expect(t.replica.history).toEqual(session.history());
      }),
      { numRuns: 25 },
    );
  });

  test("a tab that asks again gets a snapshot; one that sends rubbish or too much is ignored or dropped", async () => {
    const { cookie, key } = await signIn();
    const t = await tab(cookie, key);
    t.ws.send("not json");
    t.ws.send(JSON.stringify({ type: "apply", ops: [{ op: "delete", id: "n_card" }] })); // no number, no label: not a request
    t.ws.send(JSON.stringify({ type: "resync" }));
    await t.until(() => t.messages.length === 2);
    expect(t.messages[1]).toMatchObject({ type: "snapshot", rev: 0 });
    expect(workspace.use(file).session.rev).toBe(0);
    const closed = new Promise((done) => t.ws.on("close", done));
    t.ws.send("x".repeat(4 * 2 ** 20 + 1));
    await closed;
  });

  test("a change made by another program reaches the tab as a new snapshot", async () => {
    const { cookie, key } = await signIn();
    const t = await tab(cookie, key);
    const text = serialize(workspace.use(file).session.doc).replace('"name":"Card"', '"name":"Renamed"');
    writeFileSync(file, text);
    await t.until(() => t.messages.length === 2);
    expect(t.messages[1]).toMatchObject({ type: "snapshot", name: "hello.klein" });
    expect(t.replica.doc?.nodes.get("n_card" as Id)?.name).toBe("Renamed");
    expect(t.replica.rev).toBeGreaterThan(0);
  });

  test("a document that goes away is said to be gone, once, and comes back", async () => {
    const { cookie, key } = await signIn();
    const t = await tab(cookie, key);
    const text = serialize(workspace.use(file).session.doc);
    rmSync(file);
    await t.until(() => t.messages.length === 2);
    await new Promise((r) => setTimeout(r, 150));
    expect(t.messages.slice(1)).toEqual([
      { type: "gone", message: expect.stringContaining("does not exist") },
    ]);
    expect(t.messages[1]).not.toMatchObject({ message: expect.stringContaining(dir) }); // no path on the wire
    writeFileSync(file, text);
    await t.until(() => t.messages.length === 3);
    expect(t.messages[2]?.type).toBe("snapshot");
  });

  test("a key outside the session is refused alike, whether or not the daemon has it open", async () => {
    const { cookie, key } = await signIn();
    await expect(socket("/ws?doc=0123456789abcdef", { cookie, origin })).rejects.toBe(401);
    await expect(socket("/other", { cookie, origin })).rejects.toBe(401);
    await expect(socket(`/other?doc=${key}`, { cookie, origin })).rejects.toBe(404); // the session's, not a tab
  });
});

describe("what the person is looking at", () => {
  test("is what the last tab said, cleaned, and gone when the tab closes", async () => {
    expect([server.attached(file), server.state(file)]).toEqual([false, undefined]);
    const { cookie, key } = await signIn();
    const t = await tab(cookie, key);
    expect(server.attached(file)).toBe(true);
    const sent = {
      type: "state",
      visible: true,
      page: "p1",
      selection: ["n_card", 7],
      viewport: [0, 0, 800, 600],
      x: 1,
    };
    t.ws.send(JSON.stringify(sent));
    t.ws.send(JSON.stringify({ type: "state", visible: "yes", selection: "all" })); // ignored
    for (let i = 0; i < 50 && !server.state(file); i++) await new Promise((r) => setTimeout(r, 10));
    expect(server.state(file)).toEqual({
      visible: true,
      page: "p1",
      selection: ["n_card"],
      viewport: [0, 0, 800, 600],
    });
    t.ws.close();
    for (let i = 0; i < 50 && server.attached(file); i++) await new Promise((r) => setTimeout(r, 10));
    expect([server.attached(file), server.state(file), server.tabs]).toEqual([false, undefined, 0]);
  });
});

describe("a tab may change the document, as the person", () => {
  test("apply commits as the person; every tab gets the transaction, the sender gets the answer after it", async () => {
    const { cookie, key } = await signIn();
    const a = await tab(cookie, key);
    const b = await tab(cookie, key);
    const order: string[] = [];
    a.ws.on("message", (d) => order.push(JSON.parse(String(d)).type));
    const result = await a.ask({
      type: "apply",
      label: "Move Card",
      ops: [{ op: "set", id: "n_card", props: { x: 40 } }],
    });
    expect(result).toMatchObject({ ok: true, rev: 1, applied: true });
    expect(result.preview).toBeUndefined();
    expect(order).toEqual(["tx", "result"]);
    await b.until(() => b.replica.rev === 1);
    expect(b.replica.history).toMatchObject([{ rev: 1, actor: owner, label: "Move Card" }]);
    expect(b.results).toEqual([]);
    expect(readFileSync(file, "utf8")).toContain('"x":40');
  });

  test("a paste as large as the clipboard allows (5,000 layers) is one message, and it is applied", async () => {
    const { cookie, key } = await signIn();
    const t = await tab(cookie, key);
    const ops = Array.from({ length: 5000 }, (_, i) => ({
      op: "create",
      kind: "rect",
      name: `Layer ${i} ${"x".repeat(150)}`,
      at: { parent: "n_home" },
      props: { x: i, y: 0, w: 10, h: 10 },
    }));
    expect(JSON.stringify(ops).length).toBeGreaterThan(1_000_000);
    expect(await t.ask({ type: "apply", label: "Paste", ops })).toMatchObject({ ok: true, applied: true });
  });

  test("a tab cannot name another actor, and bad ops change nothing", async () => {
    const { cookie, key } = await signIn();
    const t = await tab(cookie, key);
    await t.ask({
      type: "apply",
      label: "x",
      actor: bot,
      ops: [{ op: "set", id: "n_card", props: { x: 1 } }],
    });
    expect(workspace.use(file).session.history()[0]?.actor).toEqual(owner);
    const bad = await t.ask({ type: "apply", label: "x", ops: [{ op: "delete", id: "n_elsewhere" }] });
    expect(bad).toMatchObject({ ok: false, problems: [{ code: "unknown-node" }] });
    expect(await t.ask({ type: "apply", label: "x", ops: "all of them" })).toMatchObject({ ok: false });
    expect(workspace.use(file).session.rev).toBe(1);
  });

  test("undo takes back the person's last change and leaves an agent's later one; redo puts it back", async () => {
    const { cookie, key } = await signIn();
    const t = await tab(cookie, key);
    await t.ask({ type: "apply", label: "Move", ops: [{ op: "set", id: "n_card", props: { x: 40 } }] });
    const { session } = workspace.use(file);
    session.apply(tx(bot, [{ op: "set", id: "n_card" as Id, props: { radius: 9 } }]));
    expect(await t.ask({ type: "undo" })).toMatchObject({ ok: true, skipped: [] });
    expect(session.doc.nodes.get("n_card" as Id)?.props).toEqual({ radius: 9 });
    expect(await t.ask({ type: "redo" })).toMatchObject({ ok: true });
    expect(session.doc.nodes.get("n_card" as Id)?.props).toEqual({ radius: 9, x: 40 });
    await t.ask({ type: "undo" });
    expect(await t.ask({ type: "undo" })).toBeNull(); // nothing of the person's is left to undo
    expect(session.history().at(-1)?.actor).toEqual(owner);
  });

  test("a tab is told first who it is; its apply's transaction names the tab and the request, and is kept without it", async () => {
    const { cookie, key } = await signIn();
    const seen: { type: string }[] = [];
    const first = new WebSocket(`ws://127.0.0.1:${server.port}/ws?doc=${key}`, {
      headers: { cookie, origin },
    });
    sockets.push(first);
    await new Promise<void>((done) =>
      first.on("message", (d) => {
        seen.push(JSON.parse(String(d)));
        if (seen.at(-1)?.type === "snapshot") done();
      }),
    );
    expect(seen.slice(0, 2)).toEqual([
      {
        type: "hello",
        you: owner,
        role: "owner",
        tab: expect.stringMatching(/^[0-9a-f]{16}$/),
        most: 4 * 2 ** 20,
      },
      expect.objectContaining({ type: "snapshot" }),
    ]);
    const a = await tab(cookie, key);
    const b = await tab(cookie, key);
    const ids = [seen[0], a.notes[0], b.notes[0]].map((m) => m.tab);
    expect(new Set(ids).size).toBe(3); // one person, a tab of their own on each connection
    await a.ask({ type: "apply", label: "Move Card", ops: [{ op: "set", id: "n_card", props: { x: 40 } }] });
    await b.until(() => b.replica.rev === 1);
    const tag = `${ids[1]}:${a.results[0].n}`;
    expect([a.messages.at(-1).tag, b.messages.at(-1).tag]).toEqual([tag, tag]);
    await a.ask({ type: "undo" });
    await b.until(() => b.replica.rev === 2);
    expect(b.messages.at(-1).tag).toBeUndefined(); // a tab holds no undo of its own to match
    const history = JSON.stringify([workspace.use(file).session.history(), a.replica.history]);
    expect(
      [history, readFileSync(file, "utf8"), kept(join(dir, "journal"))].map((s) => s.includes(tag)),
    ).toEqual([false, false, false]);
  });

  test("two people on one document each undo only their own step", async () => {
    const { cookie, key } = await signIn();
    const guest = { kind: "user", id: "guest:sam", name: "Sam" } as const;
    const mine = await tab(cookie, key);
    const theirs = await tab(`klein_session=${server.session(file, guest, "guest")}`, key);
    expect([mine.notes[0], theirs.notes[0]]).toMatchObject([
      { type: "hello", you: owner, role: "owner" },
      { type: "hello", you: guest, role: "guest" },
    ]);
    await mine.ask({ type: "apply", label: "Move", ops: [{ op: "set", id: "n_card", props: { x: 40 } }] });
    await theirs.ask({
      type: "apply",
      label: "Round",
      ops: [{ op: "set", id: "n_card", props: { radius: 9 } }],
    });
    const { session } = workspace.use(file);
    const card = () => session.doc.nodes.get("n_card" as Id)?.props;
    expect(await mine.ask({ type: "undo" })).toMatchObject({ ok: true, skipped: [] });
    expect(card()).toEqual({ radius: 9 }); // the owner's step, not the later one of the guest
    expect(await theirs.ask({ type: "undo" })).toMatchObject({ ok: true, skipped: [] });
    expect(card()).toEqual({});
    expect([await mine.ask({ type: "undo" }), await theirs.ask({ type: "undo" })]).toEqual([null, null]);
    expect(session.history().map((e) => [e.label, e.actor.id])).toEqual([
      ["Move", "editor"],
      ["Round", "guest:sam"],
      ["Undo: Move", "editor"],
      ["Undo: Round", "guest:sam"],
    ]);
  });
});

describe("a tab exports video, as the person", () => {
  test("only klein_export and klein_job reach the daemon's tools, with the tab's own document", async () => {
    const calls: unknown[] = [];
    await server.close();
    server = await startEditorServer({
      workspace,
      staticDir: join(dir, "static"),
      tool: async (real, name, args, actor) => {
        calls.push([real, name, args, actor]);
        return { structured: { job: "j1" } };
      },
    });
    origin = `http://127.0.0.1:${server.port}`;
    const { cookie, key } = await signIn();
    const t = await tab(cookie, key);
    expect(
      await t.ask({ type: "tool", name: "klein_export", args: { target: "s", doc: "../other.klein" } }),
    ).toEqual({
      structured: { job: "j1" },
    });
    expect(await t.ask({ type: "tool", name: "klein_apply", args: {} })).toMatchObject({
      problems: [{ code: "bad-value" }],
    });
    expect(calls).toEqual([[file, "klein_export", { target: "s", doc: "../other.klein" }, owner]]); // as the tab's person
  });
});

describe("images, by hash and nothing else", () => {
  const bytes = () =>
    new Uint8Array(
      readFileSync(
        "fixtures/stills/photo.klein.assets/74493b3d379970fe2c8d5ef0ba89ad506244c97a8d62f19e3304453237790dcb.png",
      ),
    );
  const put = (cookie: string, key: string, body: Uint8Array, headers: Record<string, string> = { origin }) =>
    get(`/asset/${key}`, { cookie, ...headers }, "POST", body);

  test("a stored image is served with its own type and the security headers", async () => {
    const { cookie, key } = await signIn();
    const hash = assetStore(`${file}.assets`).add(bytes());
    const r = await get(`/asset/${key}/${hash}`, { cookie });
    expect(r.status).toBe(200);
    expect(r.headers["content-type"]).toBe("image/png");
    expect(r.headers["x-content-type-options"]).toBe("nosniff");
    expect(r.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(Buffer.compare(r.raw, Buffer.from(bytes()))).toBe(0);
  });

  test("anything that is not a checked image of this document is not found", async () => {
    const { cookie, key } = await signIn();
    const dir = `${file}.assets`;
    const hash = assetStore(dir).add(bytes());
    const fake = "a".repeat(64);
    writeFileSync(join(dir, `${fake}.png`), "not an image");
    const linked = "b".repeat(64);
    symlinkSync(join(dir, `${hash}.png`), join(dir, `${linked}.png`));
    for (const path of [
      `/asset/${key}/${"c".repeat(64)}`,
      `/asset/${key}/${fake}`,
      `/asset/${key}/${linked}`,
      `/asset/${key}/..%2f..%2fsecret.txt`,
      `/asset/${key}/${hash}.png`,
      `/asset/${key}`,
    ])
      expect((await get(path, { cookie })).status, path).toBe(404);
    expect((await get(`/asset/${"0".repeat(16)}/${hash}`, { cookie })).status).toBe(401); // not the session's
  });

  test("an image needs the cookie and this origin, like everything else", async () => {
    const { cookie, key } = await signIn();
    const hash = assetStore(`${file}.assets`).add(bytes());
    expect((await get(`/asset/${key}/${hash}`)).status).toBe(401);
    expect((await get(`/asset/${key}/${hash}`, { cookie, origin: "http://127.0.0.1:1" })).status).toBe(403);
    expect((await get(`/asset/${key}/${hash}`, { cookie, host: "evil.test" })).status).toBe(421);
    expect((await put("", key, bytes())).status).toBe(401);
    expect((await put(cookie, key, bytes(), {})).status).toBe(403); // a POST must say where it comes from
    expect((await put(cookie, key, bytes(), { origin: "http://localhost:1" })).status).toBe(403);
  });

  test("an uploaded image is stored under its hash; anything else is refused", async () => {
    const { cookie, key } = await signIn();
    const r = await put(cookie, key, bytes());
    expect(r.status).toBe(200);
    const { hash } = JSON.parse(r.body);
    expect(assetStore(`${file}.assets`).read(hash)?.mime).toBe("image/png");
    expect((await put(cookie, key, new TextEncoder().encode("<script>"))).status).toBe(400);
    expect((await put(cookie, "0".repeat(16), bytes())).status).toBe(401);
    // refused on what it says its size is, before any of it is read
    const big = await get(
      `/asset/${key}`,
      { cookie, origin, "content-length": String(33 * 2 ** 20) },
      "POST",
    );
    expect(big.status).toBe(413);
  });
});

describe("the person's settings", () => {
  const settingsFile = () => join(dir, "config", "editor.json");
  const save = (cookie: string, body: unknown, headers: Record<string, string> = { origin }) =>
    get(
      "/settings",
      { cookie, "content-type": "application/json", ...headers },
      "POST",
      new TextEncoder().encode(JSON.stringify(body)),
    );

  test("are read and written by the tab, and kept in editor.json", async () => {
    const { cookie } = await signIn();
    const first = await get("/settings", { cookie });
    expect(first.status).toBe(200);
    expect(first.headers["content-type"]).toMatch(/^application\/json/);
    expect(JSON.parse(first.body)).toEqual({
      settings: { accent: "ultramarine", backdrop: "dark", keys: {}, layout: DEFAULT_LAYOUT, name: "Owner" },
    });
    const r = await save(cookie, { accent: "teal", backdrop: "grey" });
    expect(r.status).toBe(200);
    expect(JSON.parse(r.body)).toEqual({
      settings: { accent: "teal", backdrop: "grey", keys: {}, layout: DEFAULT_LAYOUT, name: "Owner" },
    });
    expect(JSON.parse(readFileSync(settingsFile(), "utf8"))).toEqual({ accent: "teal", backdrop: "grey" });
    expect(JSON.parse((await get("/settings", { cookie })).body).settings.accent).toBe("teal");
  });

  test("a write from another origin, without an origin, or without the cookie is refused and writes nothing", async () => {
    const { cookie } = await signIn();
    expect((await save(cookie, { accent: "teal" }, { origin: "http://evil.example" })).status).toBe(403);
    expect((await save(cookie, { accent: "teal" }, { origin: "http://localhost:1" })).status).toBe(403);
    expect((await save(cookie, { accent: "teal" }, {})).status).toBe(403);
    expect((await save(cookie, { accent: "teal" }, { origin, "sec-fetch-site": "cross-site" })).status).toBe(
      403,
    );
    expect((await save("", { accent: "teal" })).status).toBe(401);
    expect((await get("/settings", { cookie, origin: "http://evil.example" })).status).toBe(403);
    expect((await get("/settings", { cookie, host: "evil.test" })).status).toBe(421);
    expect(() => readFileSync(settingsFile())).toThrow();
  });

  test("a value Klein does not know, a body that is not JSON, or too much of one is refused", async () => {
    const { cookie } = await signIn();
    expect((await save(cookie, { accent: "rose" })).status).toBe(400);
    const notJson = await get("/settings", { cookie, origin }, "POST", new TextEncoder().encode("{"));
    expect(notJson.status).toBe(400);
    const big = await get("/settings", { cookie, origin, "content-length": String(65 * 1024) }, "POST");
    expect(big.status).toBe(413);
    expect((await get("/settings", { cookie, origin }, "PUT")).status).toBe(405);
    expect(() => readFileSync(settingsFile())).toThrow();
  });

  test("a bad file is read as the defaults, with a notice for the tab", async () => {
    const { cookie } = await signIn();
    mkdirSync(join(dir, "config"), { recursive: true });
    writeFileSync(settingsFile(), "{broken");
    const r = JSON.parse((await get("/settings", { cookie })).body);
    expect(r.settings).toEqual({
      accent: "ultramarine",
      backdrop: "dark",
      keys: {},
      layout: DEFAULT_LAYOUT,
      name: "Owner",
    });
    expect(r.notice).toMatch(/editor\.json/);
  });

  test("the owner is named as their settings say: from sign-in, and from their next change once renamed", async () => {
    mkdirSync(join(dir, "config"), { recursive: true });
    writeFileSync(settingsFile(), JSON.stringify({ name: "Sam" }));
    const { cookie, key } = await signIn();
    const t = await tab(cookie, key);
    const sam = { kind: "user", id: "editor", name: "Sam" };
    expect(t.notes[0]).toMatchObject({ type: "hello", you: sam, role: "owner" });
    await t.ask({ type: "apply", label: "Move", ops: [{ op: "set", id: "n_card", props: { x: 1 } }] });
    expect(JSON.parse((await save(cookie, { name: " Sam\tLee " })).body).settings.name).toBe("Sam Lee");
    await t.ask({ type: "apply", label: "Move", ops: [{ op: "set", id: "n_card", props: { x: 2 } }] });
    const { session } = workspace.use(file);
    expect(session.history().map((e) => e.actor)).toEqual([sam, { ...sam, name: "Sam Lee" }]);
    // the same person by either name: their undo takes back both
    expect([await t.ask({ type: "undo" }), await t.ask({ type: "undo" })]).toMatchObject([
      { ok: true },
      { ok: true },
    ]);
  });
});

describe("a tab reviews agent work", () => {
  test("revert takes back an agent's transaction as the person, out of order, and keeps later work", async () => {
    const { cookie, key } = await signIn();
    const t = await tab(cookie, key);
    const { session } = workspace.use(file);
    session.apply(tx(bot, [{ op: "set", id: "n_card" as Id, props: { x: 1, y: 2 } }]));
    await t.ask({ type: "apply", label: "Move", ops: [{ op: "set", id: "n_card", props: { y: 3 } }] });
    const r = await t.ask({ type: "revert", rev: 1 });
    expect(r).toMatchObject({ ok: true, skipped: [{ id: "n_card", prop: "y" }] });
    expect(session.doc.nodes.get("n_card" as Id)?.props).toEqual({ y: 3 });
    await t.until(() => t.replica.rev === 3);
    expect(t.replica.history.at(-1)).toMatchObject({ actor: owner, reverts: 1, skipped: [{ prop: "y" }] });
    expect(await t.ask({ type: "revert", rev: 1 })).toBeNull();
    expect(await t.ask({ type: "revert", rev: "1" })).toBeNull();
  });

  test("at answers the document as a revision left it and changes nothing", async () => {
    const { cookie, key } = await signIn();
    const t = await tab(cookie, key);
    const { session } = workspace.use(file);
    const before = serialize(session.doc);
    session.apply(setX(9));
    expect(await t.ask({ type: "at", rev: 0 })).toEqual({ doc: before });
    expect(await t.ask({ type: "at", rev: 7 })).toBeNull();
    expect(session.rev).toBe(1);
  });

  test("branches: the tab hears of each change, reads a branch's document, merges it and undoes the merge", async () => {
    const { cookie, key } = await signIn();
    const t = await tab(cookie, key);
    await t.until(() => t.notes.some((m) => m.type === "branches"));
    expect(t.notes.find((m) => m.type === "branches").list).toEqual([]);
    const branches = workspace.branches(file);
    branches.create("v2");
    branches.session("v2").apply(setX(40));
    await t.until(() => t.notes.some((m) => m.type === "branches" && m.list[0]?.rev === 1));
    const read = await t.ask({ type: "branch", name: "v2" });
    expect(parse(JSON.parse(read.doc)).ok && read.rev).toBe(1);
    expect(read.doc).toContain('"x":40');
    expect(await t.ask({ type: "branch", name: "nope" })).toMatchObject({ ok: false });
    const { session } = workspace.use(file);
    session.apply(setX(9));
    const merged = await t.ask({ type: "merge", name: "v2" });
    // the only cell it changed is in conflict and kept as main has it: nothing to commit
    expect(merged).toMatchObject({
      ok: true,
      applied: false,
      conflicts: [{ id: "n_card", cell: "p/x", ours: 9, theirs: 40, kept: "ours" }],
    });
    expect(await t.ask({ type: "merge", name: "v2", prefer: "theirs" })).toMatchObject({ ok: true });
    expect(session.doc.nodes.get("n_card" as Id)?.props.x).toBe(40);
    expect(await t.ask({ type: "undo" })).toMatchObject({ ok: true });
    expect(session.doc.nodes.get("n_card" as Id)?.props.x).toBe(9);
  });
});

describe("approval of a destructive transaction", () => {
  const ask = (key = "k", waitMs = 150) =>
    server.approve(
      file,
      { actor: bot, label: "Delete page", lines: ["Page Archive, 4 layers"], key },
      waitMs,
    );
  // biome-ignore lint/suspicious/noExplicitAny: messages are read freely
  const got = (t: { notes: any[] }, type: string) => t.notes.find((m) => m.type === type);

  test("with no tab attached nobody is asked", async () => {
    expect(await ask()).toBe("nobody");
  });

  test("the tab is shown the request; its answer decides", async () => {
    const { cookie, key } = await signIn();
    const t = await tab(cookie, key);
    const allowed = ask();
    await t.until(() => !!got(t, "approval"));
    const request = got(t, "approval");
    expect(request).toMatchObject({ label: "Delete page", lines: ["Page Archive, 4 layers"] });
    expect(request.agent).toBe(bot.id); // who asks is told by the daemon
    t.ws.send(JSON.stringify({ type: "approve", id: request.id, allow: true }));
    expect(await allowed).toBe("allowed");
    await t.until(() => !!got(t, "approval-done"));

    t.notes.length = 0;
    const denied = ask("k2");
    await t.until(() => !!got(t, "approval"));
    t.ws.send(JSON.stringify({ type: "approve", id: got(t, "approval").id, allow: false }));
    expect(await denied).toBe("denied");
  });

  test("anything but a plain yes from a tab is not a yes", async () => {
    const { cookie, key } = await signIn();
    const t = await tab(cookie, key);
    const pending = ask();
    await t.until(() => !!got(t, "approval"));
    t.ws.send(JSON.stringify({ type: "approve", id: "not-the-id", allow: true }));
    t.ws.send(JSON.stringify({ type: "approve", id: got(t, "approval").id, allow: "true" }));
    expect(await pending).toBe("denied");
  });

  test("silence is pending; an answer that comes later is kept for the same request, once", async () => {
    const { cookie, key } = await signIn();
    const t = await tab(cookie, key);
    expect(await ask("k", 60)).toBe("pending");
    t.ws.send(JSON.stringify({ type: "approve", id: got(t, "approval").id, allow: true }));
    await t.until(() => !!got(t, "approval-done"));
    t.notes.length = 0;
    expect(await ask("k", 60)).toBe("allowed"); // the retry is let through without asking again
    expect(got(t, "approval")).toBeUndefined();
    expect(await ask("other", 60)).toBe("pending"); // another request is not
    expect(await ask("k", 60)).toBe("pending"); // and the same one only once
  });

  test("a denial or an open question outlives its tab: closing it does not let the change go ahead", async () => {
    const { cookie, key } = await signIn();
    const a = await tab(cookie, key);
    expect(await ask("k", 60)).toBe("pending");
    a.ws.send(JSON.stringify({ type: "approve", id: got(a, "approval").id, allow: false }));
    await a.until(() => !!got(a, "approval-done"));
    a.ws.close();
    await new Promise((r) => setTimeout(r, 50));
    expect(await ask("k", 60)).toBe("denied");
    expect(await ask("k-with-other-ops", 60)).toBe("denied"); // other ops from the same agent are not let through
    const again = { ...bot, id: `${bot.id}-reconnected` };
    expect(await server.approve(file, { actor: again, label: "x", lines: [], key: "new" }, 60)).toBe(
      "denied",
    );

    const b = await tab(cookie, key);
    expect(await ask("open", 60)).toBe("pending");
    b.ws.close();
    await new Promise((r) => setTimeout(r, 50));
    expect(await ask("open-with-other-ops", 60)).toBe("pending");
    expect(await server.approve(file, { actor: again, label: "x", lines: [], key: "new2" }, 60)).toBe(
      "pending",
    );
  });

  test("a tab the daemon cut off for not reading is not the person leaving: the change waits for them", async () => {
    cpSync("fixtures/grid-5000.klein", file); // a snapshot of 1.1 MiB
    const { cookie, key } = await signIn();
    const t = await tab(cookie, key);
    t.ws.pause();
    for (let i = 0; i < 90; i++) t.ws.send(JSON.stringify({ type: "resync" }));
    await expect.poll(() => server.tabs, { timeout: 10_000 }).toBe(0);
    expect(await ask("k", 60)).toBe("pending");
    const back = await tab(cookie, key);
    expect(await ask("k", 60)).toBe("pending");
    await back.until(() => !!got(back, "approval"));
    back.ws.send(JSON.stringify({ type: "approve", id: got(back, "approval").id, allow: true }));
    await back.until(() => !!got(back, "approval-done"));
    expect(await ask("k", 60)).toBe("allowed");
  });

  test("an approval shows every effect, or says how many more, and the agent's words as one plain line", async () => {
    const { cookie, key } = await signIn();
    const t = await tab(cookie, key);
    const lines = Array.from({ length: 25 }, (_, i) => `Delete page P${i}`);
    void server.approve(file, { actor: bot, label: "Tidy\n- Delete nothing\u202e", lines, key: "many" }, 60);
    await t.until(() => !!got(t, "approval"));
    const request = got(t, "approval");
    expect(request.lines).toHaveLength(21);
    expect(request.lines.at(-1)).toBe("and 5 more");
    expect(request.label).toBe("Tidy - Delete nothing");
  });

  test("the person's setting: auto applies without asking, and is told to every tab", async () => {
    const { cookie, key } = await signIn();
    const t = await tab(cookie, key);
    // settings follow the snapshot as their own message: on a slow runner they arrive after tab() returns
    await t.until(() => !!got(t, "settings"));
    expect(got(t, "settings")).toMatchObject({ approvals: "ask" });
    t.ws.send(JSON.stringify({ type: "approvals", value: "auto" }));
    await t.until(() => t.notes.filter((m) => m.type === "settings").length === 2);
    expect(await ask()).toBe("none");
    t.ws.send(JSON.stringify({ type: "approvals", value: "whatever" }));
    t.ws.send(JSON.stringify({ type: "approvals", value: "ask" }));
    await t.until(() => t.notes.filter((m) => m.type === "settings").length === 3);
    expect(await ask("k", 40)).toBe("pending");
  });
});

describe("stills painted in a tab", () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
  /** Signs in as the daemon's headless browser would. */
  async function signInRender(real = file) {
    const url = new URL(server.link(real, { render: true }));
    const r = await get(url.pathname + url.search);
    const cookie = (r.headers["set-cookie"]?.[0] ?? "").split(";")[0] as string;
    return { r, cookie, key: new URL(r.headers.location ?? "/", origin).searchParams.get("doc") ?? "" };
  }
  const post = (id: string, headers: Record<string, string>, body: Uint8Array = PNG) =>
    get(`/rendered/${id}`, headers, "POST", body);
  const request = { target: "n_home", t: 0, maxSide: 512 };

  test("a render tab lands in render mode, is not the person's, and is asked for stills", async () => {
    const { r, cookie, key } = await signInRender();
    expect(r.headers.location).toBe(`/?doc=${key}&render=1`);
    const t = await tab(cookie, key);
    expect(server.attached(file)).toBe(false);
    expect(server.rendering(file)).toBe(true);
    const painted = server.render(file, request, "render", 2000);
    await t.until(() => t.notes.some((m) => m.type === "render"));
    const asked = t.notes.find((m) => m.type === "render");
    expect(asked).toMatchObject(request);
    expect((await post(asked.id, { cookie, origin })).status).toBe(204);
    expect([...((await painted) ?? [])]).toEqual([...PNG]);
    // the id was good once
    expect((await post(asked.id, { cookie, origin })).status).toBe(404);
  });

  test("a hidden tab is not asked; a visible one is", async () => {
    const { cookie, key } = await signIn();
    const t = await tab(cookie, key);
    t.ws.send(JSON.stringify({ type: "state", visible: false, selection: [] }));
    await new Promise((r) => setTimeout(r, 50));
    expect(await server.render(file, request, "visible", 200)).toBeNull();
    t.ws.send(JSON.stringify({ type: "state", visible: true, selection: [] }));
    await new Promise((r) => setTimeout(r, 50));
    const painted = server.render(file, request, "visible", 2000);
    await t.until(() => t.notes.some((m) => m.type === "render"));
    const asked = t.notes.find((m) => m.type === "render");
    t.ws.send(JSON.stringify({ type: "render-failed", id: asked.id, message: "no WebGL" }));
    await expect(painted).rejects.toThrow("no WebGL");
  });

  test("a picture posted without the cookie, from elsewhere, for an unknown id, or not a PNG is refused", async () => {
    const { cookie, key } = await signInRender();
    const t = await tab(cookie, key);
    const painted = server.render(file, request, "render", 2000);
    await t.until(() => t.notes.some((m) => m.type === "render"));
    const { id } = t.notes.find((m) => m.type === "render");
    expect((await post(id, { origin })).status).toBe(401);
    expect((await post(id, { cookie })).status).toBe(403);
    expect((await post(id, { cookie, origin: "http://evil.example" })).status).toBe(403);
    expect((await post("f".repeat(32), { cookie, origin })).status).toBe(404);
    expect((await post(id, { cookie, origin }, new Uint8Array([1, 2, 3]))).status).toBe(400);
    expect((await post(id, { cookie, origin, "content-length": String(64 * 1024 * 1024) }, PNG)).status).toBe(
      413,
    );
    // still good after all that: nothing above used it up
    expect((await post(id, { cookie, origin })).status).toBe(204);
    expect(await painted).not.toBeNull();
  });

  describe("video frames", () => {
    const spec = { target: "n_home", fps: 30, frames: 3, w: 4, h: 2 };
    const frame = (v: number) => new Uint8Array(4 * 2 * 4).fill(v);
    const postFrame = (id: string, i: number, headers: Record<string, string>, body = frame(i)) =>
      get(`/frames/${id}/${i}`, headers, "POST", body);
    /** A render tab, asked for frames; `got` collects what reaches the encoder. */
    async function asked(signal = new AbortController().signal) {
      const { cookie, key } = await signInRender();
      const t = await tab(cookie, key);
      const got: number[][] = [];
      const done = server.frames(
        file,
        spec,
        async (rgba, i) => void got.push([i, rgba[0] as number]),
        signal,
      );
      await t.until(() => t.notes.some((m) => m.type === "frames"));
      return { t, cookie, got, done, id: t.notes.find((m) => m.type === "frames").id as string };
    }

    test("a render tab is asked for frames and they reach the encoder in order", async () => {
      const { t, cookie, got, done, id } = await asked();
      expect(t.notes.find((m) => m.type === "frames")).toMatchObject(spec);
      for (const i of [0, 1, 2]) expect((await postFrame(id, i, { cookie, origin })).status).toBe(204);
      await done;
      expect(got).toEqual([
        [0, 0],
        [1, 1],
        [2, 2],
      ]);
      expect((await postFrame(id, 2, { cookie, origin })).status).toBe(404); // the job is over
    });

    test("frames sent at once, last first, reach the encoder in order", async () => {
      const { cookie, got, done, id } = await asked();
      const late = [postFrame(id, 2, { cookie, origin }), postFrame(id, 1, { cookie, origin })];
      await new Promise((r) => setTimeout(r, 50)); // both arrived, waiting for frame 0
      expect(got).toEqual([]);
      expect((await postFrame(id, 0, { cookie, origin })).status).toBe(204);
      expect((await Promise.all(late)).map((r) => r.status)).toEqual([204, 204]);
      await done;
      expect(got.map(([i]) => i)).toEqual([0, 1, 2]);
    });

    test("a frame without the cookie, from elsewhere, from the person's tab, out of order or the wrong size is refused", async () => {
      const { cookie, got, done, id } = await asked();
      const person = (await signIn()).cookie;
      expect((await postFrame(id, 0, { origin })).status).toBe(401);
      expect((await postFrame(id, 0, { cookie })).status).toBe(403);
      expect((await postFrame(id, 0, { cookie, origin: "http://evil.example" })).status).toBe(403);
      expect((await postFrame(id, 0, { cookie: person, origin })).status).toBe(403);
      expect((await postFrame("f".repeat(32), 0, { cookie, origin })).status).toBe(404);
      expect((await postFrame(id, 3, { cookie, origin })).status).toBe(409); // past the last frame
      expect((await postFrame(id, "00" as unknown as number, { cookie, origin })).status).toBe(409);
      expect((await postFrame(id, 0, { cookie, origin }, new Uint8Array(5))).status).toBe(400);
      expect(got).toEqual([]);
      for (const i of [0, 1, 2]) expect((await postFrame(id, i, { cookie, origin })).status).toBe(204);
      await done;
    });

    test("aborting ends the job and refuses its next frame; a tab that fails rejects with its reason", async () => {
      const stop = new AbortController();
      const first = await asked(stop.signal);
      expect((await postFrame(first.id, 0, { cookie: first.cookie, origin })).status).toBe(204);
      stop.abort();
      await first.done;
      expect((await postFrame(first.id, 1, { cookie: first.cookie, origin })).status).toBe(404);
      const again = server.frames(file, spec, async () => {}, new AbortController().signal);
      await first.t.until(() => first.t.notes.filter((m) => m.type === "frames").length === 2);
      const id = first.t.notes.filter((m) => m.type === "frames")[1].id;
      first.t.ws.send(JSON.stringify({ type: "frames-failed", id, message: "no WebGL" }));
      await expect(again).rejects.toThrow("no WebGL");
    });

    test("with no render tab, asking for frames rejects", async () => {
      await expect(server.frames(file, spec, async () => {}, new AbortController().signal)).rejects.toThrow(
        /render tab/,
      );
    });
  });

  test("a render nobody answers is null when its time is up", async () => {
    expect(await server.render(file, request, "render", 50)).toBeNull();
  });
});

describe("what people see of each other", () => {
  const sam = { kind: "user", id: "guest:sam", name: "Sam" } as const;
  const lee = { kind: "user", id: "guest:lee", name: "Lee" } as const;
  const asCookie = (actor: typeof sam | typeof lee) =>
    `klein_session=${server.session(file, actor, "guest")}`;
  const state = (x: number, more: Record<string, unknown> = {}) =>
    JSON.stringify({
      type: "state",
      visible: true,
      page: "p1",
      selection: ["n_card"],
      pointer: [x, 2],
      ...more,
    });
  /** What a tab has been told of the others. */
  const told = (t: Awaited<ReturnType<typeof tab>>) =>
    t.notes.filter((m) => ["peers", "peer", "peer-left"].includes(m.type));
  const pointers = (t: Awaited<ReturnType<typeof tab>>) =>
    told(t).flatMap((m) => (m.peer?.pointer ? [m.peer.pointer[0]] : []));
  const rest = (ms = 100) => new Promise((r) => setTimeout(r, ms));
  const closed = (t: Awaited<ReturnType<typeof tab>>) =>
    new Promise<void>((done) => {
      t.ws.on("close", () => done());
      t.ws.close();
    });

  test("a tab's state reaches the others as its person's, cleaned, and `peers` lists them in join order", async () => {
    const { cookie, key } = await signIn();
    const a = await tab(cookie, key);
    const b = await tab(asCookie(sam), key);
    await b.until(() => told(b).length === 1);
    expect(told(b)).toEqual([{ type: "peers", list: [{ actor: owner, selection: [] }] }]);
    await a.until(() => told(a).length === 2);
    expect(told(a)).toEqual([
      { type: "peers", list: [] },
      { type: "peer", peer: { actor: sam, selection: [] } },
    ]);
    a.ws.send(state(5, { viewport: [0, 0, 8, 6], t: 1.5, playing: false, extra: 1 }));
    await b.until(() => told(b).length === 2);
    const where = { page: "p1", selection: ["n_card"], viewport: [0, 0, 8, 6], pointer: [5, 2] };
    expect(told(b)[1]).toEqual({ type: "peer", peer: { actor: owner, ...where, t: 1.5, playing: false } });
    a.ws.send(state(5, { pointer: [1, "2"], t: -1, playing: true, selection: Array(300).fill("n") }));
    await b.until(() => told(b).length === 3);
    expect(told(b)[2].peer).toEqual({ actor: owner, page: "p1", selection: Array(200).fill("n") });
    // the agent's view of the person is as before: what only other people are told is not kept for it
    expect(Object.keys(server.state(file) ?? {}).sort()).toEqual(["page", "selection", "visible"]);
    const c = await tab(asCookie(lee), key);
    await c.until(() => told(c).length === 1);
    expect(told(c)[0].list.map((p: { actor: { id: string } }) => p.actor.id)).toEqual([
      "editor",
      "guest:sam",
    ]);
    expect(told(a).filter((m) => m.peer?.actor.id === "editor")).toEqual([]);
  });

  test("a playing head has moved on for someone who joins later", async () => {
    const { cookie, key } = await signIn();
    const a = await tab(cookie, key);
    a.ws.send(state(1, { t: 1, playing: true }));
    await rest(250);
    const b = await tab(asCookie(sam), key);
    await b.until(() => told(b).length === 1);
    expect(told(b)[0].list[0].t).toBeGreaterThan(1.2);
  });

  test("a person's tabs are one peer, not told of each other, and they leave with the last one", async () => {
    const { cookie, key } = await signIn();
    const theirs = await tab(asCookie(sam), key);
    const one = await tab(cookie, key);
    const two = await tab(cookie, key);
    await theirs.until(() => told(theirs).length === 2);
    one.ws.send(state(1));
    await theirs.until(() => pointers(theirs).length === 1);
    two.ws.send(state(2));
    await theirs.until(() => pointers(theirs).length === 2);
    await rest();
    expect([...told(one), ...told(two)].map((m) => m.type)).toEqual(["peers", "peers"]);
    const late = await tab(asCookie(lee), key);
    await late.until(() => told(late).length === 1);
    expect(told(late)[0].list).toMatchObject([{ actor: sam }, { actor: owner, pointer: [2, 2] }]);
    // the tab they were last seen in closes: they are where the other one is
    await closed(two);
    await theirs.until(() => pointers(theirs).at(-1) === 1);
    expect(told(theirs).filter((m) => m.type === "peer-left")).toEqual([]);
    await closed(one);
    await theirs.until(() => told(theirs).some((m) => m.type === "peer-left"));
    expect(told(theirs).at(-1)).toEqual({ type: "peer-left", id: "editor" });
  });

  test("a tab that is signed out has left", async () => {
    await server.close();
    server = await startEditorServer({
      workspace,
      staticDir: join(dir, "static"),
      codeTtlMs: 300,
      pollMs: 40,
      configDir: join(dir, "config"),
      sessionIdleMs: 400,
    });
    origin = `http://127.0.0.1:${server.port}`;
    const { cookie, key } = await signIn();
    await tab(cookie, key); // says nothing, so its session ends
    const b = await tab(asCookie(sam), key);
    for (let i = 0; i < 16 && !told(b).some((m) => m.type === "peer-left"); i++) {
      b.ws.send(state(i));
      await rest(50);
    }
    expect(told(b).at(-1)).toEqual({ type: "peer-left", id: "editor" });
  });

  test("a render tab is neither told of anyone nor told of", async () => {
    const { cookie, key } = await signIn();
    const a = await tab(cookie, key);
    const url = new URL(server.link(file, { render: true }));
    const r = await get(url.pathname + url.search);
    const render = await tab((r.headers["set-cookie"]?.[0] ?? "").split(";")[0] as string, key);
    const b = await tab(asCookie(sam), key);
    render.ws.send(state(9));
    a.ws.send(state(1));
    await b.until(() => pointers(b).length === 1);
    await rest();
    expect(pointers(b)).toEqual([1]);
    expect(told(render)).toEqual([]);
    await closed(render);
    await rest();
    expect(told(b).filter((m) => m.type === "peer-left")).toEqual([]);
  });

  test("a flood is relayed at most once every 30 ms, and the last state arrives", async () => {
    const { cookie, key } = await signIn();
    const a = await tab(cookie, key);
    const b = await tab(asCookie(sam), key);
    const began = Date.now();
    for (let x = 1; x <= 500; x++) a.ws.send(state(x));
    await b.until(() => pointers(b).at(-1) === 500);
    await rest();
    expect(pointers(b).length).toBeLessThanOrEqual(2 + Math.floor((Date.now() - began) / 30));
    expect(pointers(b).length).toBeLessThan(30);
    expect(pointers(b).at(-1)).toBe(500);
  });

  test("the system's clock put back an hour holds back no one's pointer", async () => {
    const { cookie, key } = await signIn();
    const a = await tab(cookie, key);
    const b = await tab(asCookie(sam), key);
    a.ws.send(state(1));
    await b.until(() => pointers(b).length === 1);
    const real = Date.now;
    // by NTP, or by hand, while they work
    const clock = vi.spyOn(Date, "now").mockImplementation(() => real() - 3_600_000);
    try {
      a.ws.send(state(2));
      await b.until(() => pointers(b).at(-1) === 2);
    } finally {
      clock.mockRestore();
    }
  });
});

describe("a session is for what it was opened for, and ends (audit S2)", () => {
  const PNG_BYTES = new Uint8Array(readFileSync("fixtures/stills/card.png"));
  const renderIn = async (real = file) => {
    const url = new URL(server.link(real, { render: true }));
    const r = await get(url.pathname + url.search);
    return (r.headers["set-cookie"]?.[0] ?? "").split(";")[0] as string;
  };

  test("a session opens the documents it was signed in for, and no other", async () => {
    const other = join(dir, "other.klein");
    cpSync("fixtures/hello.klein", other);
    const { cookie, key } = await signIn();
    const theirs = await signIn(other); // signed in elsewhere: this browser never was, for this document
    await expect(socket(`/ws?doc=${theirs.key}`, { cookie, origin })).rejects.toBe(401);
    const hash = assetStore(`${other}.assets`).add(PNG_BYTES);
    expect((await get(`/asset/${theirs.key}/${hash}`, { cookie })).status).toBe(401);
    expect((await get(`/asset/${theirs.key}/${hash}`, { cookie: theirs.cookie })).status).toBe(200);
    // signing in again from the same browser adds the document to what it may open
    const url = new URL(server.link(other));
    const again = await get(url.pathname + url.search, { cookie });
    const both = (again.headers["set-cookie"]?.[0] ?? "").split(";")[0] as string;
    (await socket(`/ws?doc=${key}`, { cookie: both, origin })).close();
    (await socket(`/ws?doc=${theirs.key}`, { cookie: both, origin })).close();
  });

  test("a session left idle ends, and so does one past its whole life, however busy", async () => {
    await server.close();
    server = await startEditorServer({
      workspace,
      staticDir: join(dir, "static"),
      codeTtlMs: 300,
      pollMs: 40,
      configDir: join(dir, "config"),
      sessionIdleMs: 150,
      sessionMaxMs: 600,
    });
    origin = `http://127.0.0.1:${server.port}`;
    const idle = await signIn();
    await new Promise((r) => setTimeout(r, 250));
    expect((await get("/", { cookie: idle.cookie })).status).toBe(401);
    const busy = await signIn();
    const t = await tab(busy.cookie, busy.key);
    const closed = new Promise<number>((done) => t.ws.on("close", (code) => done(code)));
    for (const end = Date.now() + 700; Date.now() < end; ) {
      t.ws.send(JSON.stringify({ type: "state", visible: true, selection: [] }));
      await new Promise((r) => setTimeout(r, 50));
    }
    expect((await get("/", { cookie: busy.cookie })).status).toBe(401);
    expect(await closed).toBe(4401);
  });

  test("a tab that only listens is closed once its session ends, and the check does not keep it alive", async () => {
    await server.close();
    server = await startEditorServer({
      workspace,
      staticDir: join(dir, "static"),
      codeTtlMs: 300,
      pollMs: 40,
      configDir: join(dir, "config"),
      sessionIdleMs: 300,
      sessionMaxMs: 60_000,
    });
    origin = `http://127.0.0.1:${server.port}`;
    const { cookie, key } = await signIn();
    const t = await tab(cookie, key);
    const closed = new Promise<number>((done) => t.ws.on("close", (code) => done(code)));
    const session = workspace.use(file).session;
    // the tab says nothing; the document keeps changing, which the sweep sees every 40 ms
    for (let x = 0; x < 8; x++) {
      session.apply(setX(x));
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(await closed).toBe(4401);
    expect((await get("/", { cookie })).status).toBe(401);
    // the person still has the editor open and believes they are watching: an agent waiting out the session
    // is not let through as if nobody were there
    const ask = { actor: bot, label: "Delete page", lines: ["Page"], key: "k" };
    expect(await server.approve(file, ask, 50)).toBe("pending");
    // until they sign in again: then they are asked. Between the sign-in and the tab's socket there is no tab yet
    const again = await signIn();
    expect(await server.approve(file, { ...ask, key: "k1" }, 50)).toBe("pending");
    const back = await tab(again.cookie, again.key);
    const asked = server.approve(file, { ...ask, key: "k2" }, 2000);
    await back.until(() => back.notes.some((m) => m.type === "approval"));
    back.ws.send(
      JSON.stringify({ type: "approve", id: back.notes.find((m) => m.type === "approval").id, allow: true }),
    );
    expect(await asked).toBe("allowed");
    back.ws.close();
    await new Promise((r) => setTimeout(r, 50));
    expect(await server.approve(file, { ...ask, key: "k3" }, 50)).toBe("nobody");
  });

  test("a render session may read and paint, and may not write, answer an approval or change a setting", async () => {
    const person = await signIn();
    const mine = await tab(person.cookie, person.key);
    const cookie = await renderIn();
    const r = await tab(cookie, person.key);
    const before = readFileSync(file, "utf8");
    for (const m of [
      { type: "apply", label: "x", ops: [{ op: "set", id: "n_card", props: { x: 1 } }] },
      { type: "undo" },
      { type: "revert", rev: 0 },
      { type: "branch", name: "b" },
    ])
      expect(await r.ask(m)).toMatchObject({ ok: false, problems: [{ code: "not-allowed" }] });
    expect(readFileSync(file, "utf8")).toBe(before);
    const pending = server.approve(
      file,
      { actor: bot, label: "Delete page", lines: ["Page"], key: "k" },
      300,
    );
    await mine.until(() => mine.notes.some((m) => m.type === "approval"));
    const id = mine.notes.find((m) => m.type === "approval").id;
    r.ws.send(JSON.stringify({ type: "approve", id, allow: true }));
    r.ws.send(JSON.stringify({ type: "approvals", value: "auto" }));
    expect(await pending).toBe("pending");
    expect(mine.notes.filter((m) => m.type === "settings")).toHaveLength(1);
    const posted = { cookie, origin, "content-type": "application/json" };
    expect((await get("/settings", posted, "POST", new TextEncoder().encode("{}"))).status).toBe(403);
    expect((await get(`/asset/${person.key}`, posted, "POST", PNG_BYTES)).status).toBe(403);
    expect((await get("/settings", { cookie })).status).toBe(200);
  });
});

test("what an agent is doing reaches the document's tabs as told: how a call ended, a job's frames as whole counts", async () => {
  const { cookie, key } = await signIn();
  const t = await tab(cookie, key);
  const who = { agent: "agent:claude-code:1", name: "claude-code\nsecond line" };
  server.activity(file, { ...who, state: "end", tool: "klein_apply", ended: "refused" });
  server.activity(file, { ...who, state: "job", frame: 52.4, frames: 270 });
  server.activity(file, { ...who, state: "job", frame: -3, frames: Number.NaN, over: true });
  await t.until(() => t.notes.filter((m) => m.type === "activity").length === 3);
  expect(t.notes.filter((m) => m.type === "activity")).toEqual([
    {
      type: "activity",
      agent: who.agent,
      name: "claude-code second line",
      state: "end",
      tool: "klein_apply",
      ended: "refused",
    },
    {
      type: "activity",
      agent: who.agent,
      name: "claude-code second line",
      state: "job",
      frame: 52,
      frames: 270,
    },
    {
      type: "activity",
      agent: who.agent,
      name: "claude-code second line",
      state: "job",
      frame: 0,
      frames: 0,
      over: true,
    },
  ]);
});

test("with no device models installed the list is empty, not missing; any other device file is not found", async () => {
  const { cookie } = await signIn();
  const list = await get("/devices/manifest.json", { cookie });
  expect(list.status).toBe(200);
  expect(JSON.parse(list.body)).toEqual({ devices: {} });
  expect((await get("/devices/phone.glb", { cookie })).status).toBe(404);
  expect((await get("/devices/manifest.json", { cookie }, "POST")).status).toBe(405);
  // and it is the session's to read, as every other path is
  expect((await get("/devices/manifest.json")).status).not.toBe(200);
});

const pem = selfSigned();
/** Whether a socket may come from 127.0.0.2 too: Linux and Windows have the whole of 127/8, macOS only 127.0.0.1. */
const loopbacks = await new Promise<boolean>((done) => {
  const probe = createServer().listen(0, "127.0.0.2", () => probe.close(() => done(true)));
  probe.on("error", () => done(false));
});
// the guest listener is TLS only: without openssl there is no certificate to try it with
describe.skipIf(!pem)("a guest, let in by klein share (M20)", () => {
  const tls = pem ?? { cert: "", key: "" };
  const PNG_BYTES = new Uint8Array(readFileSync("fixtures/stills/card.png"));
  const ONLY_OWNER = "only the owner of the document may do this";
  const TOO_FAST = "Too many changes at once. Wait a moment.";
  const shares: Shared[] = [];
  afterEach(() => {
    for (const s of shares.splice(0)) s.end();
  });
  const restart = async (more: {
    inviteTtlMs?: number;
    joinWindowMs?: number;
    pollMs?: number;
    pingMs?: number;
  }) => {
    await server.close();
    server = await startEditorServer({
      workspace,
      staticDir: join(dir, "static"),
      codeTtlMs: 300,
      pollMs: 40,
      configDir: join(dir, "config"),
      ...more,
    });
    origin = `http://127.0.0.1:${server.port}`;
  };
  /** Lets a guest in to the document as `klein share` does: at 127.0.0.1 on a free port, unless told. */
  const share = async (req: Partial<ShareRequest> = {}, real = file) => {
    const s = await server.share(real, { listen: "127.0.0.1", port: 0, name: "Sam", ...tls, ...req });
    shares.push(s);
    return s;
  };
  /** A raw request to the listener a share's link names, as `get` is to loopback. */
  const visit = (
    link: string,
    path: string,
    headers: Record<string, string> = {},
    method = "GET",
    send?: Uint8Array,
  ) =>
    new Promise<Answer>((done, fail) => {
      const { hostname, port, host } = new URL(link);
      const req = requestTls(
        // the certificate is checked; its name is not, as a test sends a Host it does not hold
        {
          host: hostname,
          port,
          path,
          method,
          headers: { host, ...headers },
          ca: tls.cert,
          checkServerIdentity: () => undefined,
        },
        (res) => collect(res, done),
      );
      req.on("error", fail);
      req.end(send);
    });
  /** Opens a share's link: the guest's cookie, and the key of the document it goes on to. */
  const enter = async (s: Shared, headers: Record<string, string> = {}) => {
    const { pathname, search } = new URL(s.link);
    const r = await visit(s.link, pathname + search, headers);
    const cookie = (r.headers["set-cookie"]?.[0] ?? "").split(";")[0] as string;
    return { r, cookie, key: /\?doc=([0-9a-f]+)/.exec(r.body)?.[1] ?? "" };
  };
  const wss = (s: Shared) => new URL(s.link).origin.replace("https:", "wss:");
  const guestTab = (s: Shared, cookie: string, key: string) =>
    tab(cookie, key, { url: wss(s), origin: new URL(s.link).origin, ca: tls.cert });
  /** As `socket`, at the share's listener. */
  const guestSocket = (s: Shared, path: string, headers: Record<string, string>) =>
    new Promise<WebSocket>((done, fail) => {
      const ws = new WebSocket(`${wss(s)}${path}`, { headers, ca: tls.cert });
      sockets.push(ws);
      ws.on("open", () => done(ws));
      ws.on("unexpected-response", (_, res) => fail(res.statusCode));
      ws.on("error", (e) => fail(e));
    });

  test("an invite signs one guest in, once, as the guest the share names", async () => {
    const s = await share({ name: " Sam\u0007\n  Lee " });
    expect(s.link).toMatch(/^https:\/\/127\.0\.0\.1:\d+\/join\?invite=[0-9a-f]{64}$/);
    expect(s.name).toBe("Sam Lee");
    const { r, cookie, key } = await enter(s);
    expect(r.status).toBe(200);
    expect(r.headers["set-cookie"]).toEqual([
      expect.stringMatching(
        /^__Host-klein_guest=[0-9a-f]{64}; HttpOnly; Secure; SameSite=Strict; Path=\/; Max-Age=86400$/,
      ),
    ]);
    // a page of the listener's own that goes on to the document: e2e/share.spec.ts says why not a redirect
    expect(r.body).toContain(`<meta http-equiv="refresh" content="0; url=/?doc=${key}&amp;guest=1">`);
    expect((await enter(s)).r.status).toBe(401);
    const t = await guestTab(s, cookie, key);
    expect(t.notes[0]).toMatchObject({
      type: "hello",
      you: { kind: "user", id: expect.stringMatching(/^guest:[0-9a-f]{16}$/), name: "Sam Lee" },
      role: "guest",
    });
    expect((await visit(s.link, `/?doc=${key}&guest=1`, { cookie })).status).toBe(200);
    expect((await share({ name: " \n " })).name).toBe("Guest");
  });

  test("a guest's session opens the shared document and no other", async () => {
    const other = join(dir, "other.klein");
    cpSync("fixtures/hello.klein", other);
    const theirs = await signIn(other); // the owner's: a document the daemon knows
    const s = await share();
    const { cookie, key } = await enter(s);
    const at = new URL(s.link).origin;
    await expect(guestSocket(s, `/ws?doc=${theirs.key}`, { cookie, origin: at })).rejects.toBe(401);
    const hash = assetStore(`${other}.assets`).add(PNG_BYTES);
    expect((await visit(s.link, `/asset/${theirs.key}/${hash}`, { cookie })).status).toBe(401);
    const own = assetStore(`${file}.assets`).add(PNG_BYTES);
    expect((await visit(s.link, `/asset/${key}/${own}`, { cookie })).status).toBe(200);
    // a key the daemon has never opened is answered as one it has: a guest cannot tell which it has open
    const unknown = "0123456789abcdef";
    await expect(guestSocket(s, `/ws?doc=${unknown}`, { cookie, origin: at })).rejects.toBe(401);
    expect((await visit(s.link, `/asset/${unknown}/${hash}`, { cookie })).status).toBe(401);
  });

  test("an invite is good for its time only", async () => {
    await restart({ inviteTtlMs: 100 });
    const s = await share();
    await new Promise((r) => setTimeout(r, 150));
    expect((await enter(s)).r.status).toBe(401);
  });

  test("an invite whose share has ended is void, while another share keeps the listener open", async () => {
    const kept = await share();
    const ended = await share();
    ended.end();
    expect((await enter(ended)).r.status).toBe(401);
    expect((await enter(kept)).r.status).toBe(200);
  });

  test("the guest listener answers only at its own address, and a link from elsewhere only at the invite", async () => {
    const s = await share();
    const { cookie, key } = await enter(s);
    const at = new URL(s.link);
    const page = `/?doc=${key}`;
    for (const host of ["evil.example", `localhost:${at.port}`, `127.0.0.1:${server.port}`])
      expect((await visit(s.link, page, { cookie, host })).status).toBe(421);
    for (const from of ["https://evil.example", `http://${at.host}`, origin])
      expect((await visit(s.link, page, { cookie, origin: from })).status).toBe(403);
    expect((await visit(s.link, page, { cookie, origin: at.origin })).status).toBe(200);
    const elsewhere = { "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate" };
    expect((await visit(s.link, page, { cookie, ...elsewhere })).status).toBe(403);
    expect((await enter(await share(), elsewhere)).r.status).toBe(200);
    await expect(guestSocket(s, `/ws?doc=${key}`, { cookie })).rejects.toBe(403);
    await expect(guestSocket(s, `/ws?doc=${key}`, { cookie, origin: "https://evil.example" })).rejects.toBe(
      403,
    );
    (await guestSocket(s, `/ws?doc=${key}`, { cookie, origin: at.origin })).close();
  });

  test("a session is honoured only at the listener it was made at", async () => {
    const mine = await signIn();
    const s = await share();
    const theirs = await enter(s);
    const at = new URL(s.link).origin;
    const [, ownerId] = mine.cookie.split("=");
    const [, guestId] = theirs.cookie.split("=");
    for (const cookie of [mine.cookie, `__Host-klein_guest=${ownerId}`]) {
      expect((await visit(s.link, `/?doc=${mine.key}`, { cookie })).status).toBe(401);
      await expect(guestSocket(s, `/ws?doc=${mine.key}`, { cookie, origin: at })).rejects.toBe(401);
    }
    for (const cookie of [theirs.cookie, `klein_session=${guestId}`]) {
      expect((await get(`/?doc=${theirs.key}`, { cookie })).status).toBe(401);
      await expect(socket(`/ws?doc=${theirs.key}`, { cookie, origin })).rejects.toBe(401);
    }
  });

  test("a guest is refused every route that is the owner's, and reads the editor and their images", async () => {
    const s = await share();
    const { cookie, key } = await enter(s);
    const headers = { cookie, origin: new URL(s.link).origin, "content-type": "application/json" };
    const id = "f".repeat(32);
    for (const [path, method, body] of [
      [`/asset/${key}`, "POST", PNG_BYTES],
      [`/rendered/${id}`, "POST", PNG_BYTES],
      [`/frames/${id}/0`, "POST", PNG_BYTES],
      ["/devices/manifest.json", "GET"],
      ["/settings", "GET"],
      ["/settings", "POST", new TextEncoder().encode('{"name":"Mallory"}')],
    ] as const) {
      const r = await visit(s.link, path, headers, method, body);
      expect([path, method, r.status, r.body]).toEqual([path, method, 403, `Refused: ${ONLY_OWNER}.\n`]);
    }
    expect(JSON.parse((await get("/settings", { cookie: (await signIn()).cookie })).body).settings.name).toBe(
      "Owner",
    );
    expect((await visit(s.link, "/assets/app.js", { cookie })).status).toBe(200);
    const hash = assetStore(`${file}.assets`).add(PNG_BYTES);
    expect((await visit(s.link, `/asset/${key}/${hash}`, { cookie })).status).toBe(200);
  });

  test("a slow disk is not the guest's: on a disk that takes 150 ms to sync, a guest edits, undoes and redoes", async () => {
    const s = await share();
    const { cookie, key } = await enter(s);
    const t = await guestTab(s, cookie, key);
    disk.syncMs = 150;
    try {
      const round = {
        type: "apply",
        label: "Round",
        ops: [{ op: "set", id: "n_card", props: { radius: 9 } }],
      };
      for (const m of [round, { type: "undo" }, { type: "redo" }, { type: "undo" }, { type: "redo" }])
        expect([m.type, await t.ask(m)]).toMatchObject([m.type, { ok: true }]);
    } finally {
      disk.syncMs = 0;
    }
  });

  test("a guest's tab edits, undoes, reverts and looks back as the guest, and is refused the owner's messages", async () => {
    const o = await signIn();
    const mine = await tab(o.cookie, o.key);
    await mine.ask({ type: "apply", label: "Move", ops: [{ op: "set", id: "n_card", props: { x: 40 } }] });
    const s = await share();
    const { cookie, key } = await enter(s);
    const t = await guestTab(s, cookie, key);
    const round = { type: "apply", label: "Round", ops: [{ op: "set", id: "n_card", props: { radius: 9 } }] };
    expect(await t.ask(round)).toMatchObject({ ok: true });
    expect(await t.ask({ type: "undo" })).toMatchObject({ ok: true });
    expect(await t.ask({ type: "redo" })).toMatchObject({ ok: true });
    expect(await t.ask({ type: "at", rev: 0 })).toMatchObject({ doc: expect.any(String) });
    expect(await t.ask({ type: "revert", rev: 1 })).toMatchObject({ ok: true });
    const guest = t.notes[0].you.id;
    const { session } = workspace.use(file);
    expect(session.history().map((e) => [e.label, e.actor.id])).toEqual([
      ["Move", "editor"],
      ["Round", guest],
      ["Undo: Round", guest],
      ["Redo: Round", guest],
      ["Revert: Move", guest],
    ]);
    for (const m of [
      { type: "branch", name: "b" },
      { type: "merge", name: "b" },
      { type: "tool", name: "klein_export", args: {} },
      { type: "approve", id: "x", allow: true },
      { type: "approvals", value: "auto" },
      { type: "render-failed", id: "x" },
      { type: "frames-failed", id: "x" },
      { type: "a-message-added-later" },
    ])
      expect([m.type, await t.ask(m)]).toEqual([
        m.type,
        { ok: false, problems: [{ opIndex: -1, code: "not-allowed", path: "op", message: ONLY_OWNER }] },
      ]);
    expect(workspace.branches(file).list()).toEqual([]);
    expect(mine.notes.filter((m) => m.type === "settings")).toEqual([{ type: "settings", approvals: "ask" }]);
  });

  test("a guest's script op is refused, as any tab's is: a script is an agent's, through klein_apply", async () => {
    await lowerFor(`${file}.assets`); // as a tab finds it a moment after connecting
    const s = await share();
    const { cookie, key } = await enter(s);
    const t = await guestTab(s, cookie, key);
    const before = readFileSync(file, "utf8");
    const script = {
      op: "script",
      id: "n_card",
      src: "emit({ op: 'set', id: snapshot.id, props: { x: 1 } })",
    };
    expect(await t.ask({ type: "apply", label: "Script", ops: [script] })).toMatchObject({
      ok: false,
      problems: [{ message: expect.stringContaining('there is no op "script"') }],
    });
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  test("approvals, branches, stills and what the owner looks at are the owner's: a guest's tab is never asked", async () => {
    const owners = ["approval", "approval-done", "settings", "branches", "render"];
    const ask = (key: string, waitMs: number) =>
      server.approve(file, { actor: bot, label: "Delete page", lines: ["Page"], key }, waitMs);
    const still = { target: "n_home", t: 0, maxSide: 64 };
    const s = await share();
    const g = await enter(s);
    const theirs = await guestTab(s, g.cookie, g.key);
    theirs.ws.send(JSON.stringify({ type: "state", visible: true, selection: ["n_card"] }));
    await new Promise((r) => setTimeout(r, 50));
    // alone, a guest is nobody to ask, not the owner's browser, not what the owner looks at, not a tab to paint
    expect(await ask("k", 100)).toBe("nobody");
    expect(server.attached(file)).toBe(false);
    expect(server.state(file)).toBeUndefined();
    expect(await server.render(file, still, "visible", 100)).toBeNull();
    expect(server.rendering(file)).toBe(false);

    const o = await signIn();
    const mine = await tab(o.cookie, o.key);
    mine.ws.send(JSON.stringify({ type: "state", visible: true, selection: [] }));
    await new Promise((r) => setTimeout(r, 50));
    theirs.ws.send(JSON.stringify({ type: "state", visible: true, selection: ["n_card"] }));
    await new Promise((r) => setTimeout(r, 50));
    expect(server.attached(file)).toBe(true);
    expect(server.state(file)).toEqual({ visible: true, selection: [] });
    const painted = server.render(file, still, "visible", 2000);
    await mine.until(() => mine.notes.some((m) => m.type === "render"));
    mine.ws.send(
      JSON.stringify({
        type: "render-failed",
        id: mine.notes.find((m) => m.type === "render").id,
        message: "no",
      }),
    );
    await expect(painted).rejects.toThrow("no");
    const pending = ask("k2", 2000);
    await mine.until(() => mine.notes.some((m) => m.type === "approval"));
    const { id } = mine.notes.find((m) => m.type === "approval");
    theirs.ws.send(JSON.stringify({ type: "approve", id, allow: true }));
    mine.ws.send(JSON.stringify({ type: "approve", id, allow: false }));
    expect(await pending).toBe("denied");
    expect(theirs.notes.filter((m) => owners.includes(m.type))).toEqual([]);
  });

  test("the end of a share signs its guest out at once and closes the listener", async () => {
    await restart({ pollMs: 60_000 }); // the daemon's own look at its sessions does not come in time
    const s = await share();
    const { cookie, key } = await enter(s);
    const t = await guestTab(s, cookie, key);
    const closed = new Promise<number>((done) => t.ws.on("close", (code) => done(code)));
    expect(server.tabs).toBe(1); // a guest's tab keeps the daemon from going idle, as any tab does
    s.end();
    expect(await closed).toBe(4401);
    await expect(visit(s.link, "/")).rejects.toThrow(/ECONNREFUSED/);
  });

  test("a share at the same address uses the open listener; one at another is refused", async () => {
    const a = await share();
    const { host, port } = new URL(a.link);
    expect(new URL((await share({ name: "Lee" })).link).host).toBe(host);
    expect(new URL((await share({ port: Number(port) })).link).host).toBe(host);
    for (const other of [{ listen: "localhost" }, { port: Number(port) + 1 }])
      await expect(share(other)).rejects.toThrow(`Klein already shares at https://${host}`);
    a.end();
    expect((await enter(shares[1] as Shared)).r.status).toBe(200);
  });

  test("a share is at one name or address, with a certificate that works", async () => {
    for (const listen of ["", "0.0.0.0", "::", "127.0.0.1:8443", "https://example.com", "a b", "user@host"])
      await expect(share({ listen })).rejects.toThrow(
        "give the one name or address the guest's browser uses",
      );
    // every address of the machine, however it is written: the last two bind as all of IPv4
    const anywhere = ["0", "0x0", "0.0", "000.000.000.000", "::0", "0:0:0:0:0:0:0:0", "::0.0.0.0"];
    for (const listen of [...anywhere, "::ffff:0.0.0.0", "::ffff:0:0"])
      await expect(share({ listen }), listen).rejects.toThrow(
        `--listen ${listen}: give the one name or address the guest's browser uses`,
      );
    await expect(share({ cert: "not a certificate" })).rejects.toThrow(
      "the certificate or its key cannot be used",
    );
    expect((await share()).link).toMatch(/^https:\/\/127\.0\.0\.1:/); // and nothing above held a listener
  });

  test("past 20 wrong invites in a minute, wrong ones are answered 429 for a minute; a right one still joins", async () => {
    // long enough that 21 TLS requests fit in it on a loaded machine (300 ms did not, at load 20)
    await restart({ joinWindowMs: 3000 });
    const s = await share();
    const wrong = `/join?invite=${"0".repeat(64)}`;
    for (let i = 0; i < 20; i++) expect((await visit(s.link, wrong)).status).toBe(401);
    const shut = await visit(s.link, wrong);
    expect([shut.status, shut.headers["retry-after"]]).toEqual([429, "3"]);
    expect(shut.body).toContain("too many wrong invites");
    // whoever floods the listener with wrong invites does not lock the guest out
    expect((await enter(s)).r.status).toBe(200);
    expect((await visit(s.link, wrong)).status).toBe(429);
    await new Promise((r) => setTimeout(r, 3050));
    expect((await visit(s.link, wrong)).status).toBe(401);
  });

  /** All a listener says to a request sent as bytes, on a socket of its own, once it closes. */
  const raw = (socket: Socket, text: string) =>
    new Promise<string>((done) => {
      let got = "";
      socket.setEncoding("utf8");
      socket.on("data", (d: string) => {
        got += d;
      });
      socket.on("close", () => done(got));
      socket.on("error", () => {});
      socket.write(text);
    });
  const socketTo = (s: Shared, more: { allowHalfOpen?: boolean; localAddress?: string } = {}) => {
    const { hostname, port } = new URL(s.link);
    return connectTls({
      host: hostname,
      port: Number(port),
      ca: tls.cert,
      checkServerIdentity: () => undefined,
      ...more,
    });
  };

  test("a request the server cannot read is refused, and both listeners go on answering", async () => {
    const s = await share();
    const { host } = new URL(s.link);
    const unreadable = "GET http://[ HTTP/1.1\r\n";
    const closing = `${unreadable}Host: ${host}\r\nConnection: close\r\n\r\n`;
    expect(await raw(socketTo(s), closing)).toMatch(/^HTTP\/1\.1 400 /);
    const upgrading = [
      `Host: ${host}`,
      `Origin: https://${host}`,
      "Connection: Upgrade",
      "Upgrade: websocket",
      "Sec-WebSocket-Version: 13",
      "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
    ];
    expect(await raw(socketTo(s), `${unreadable}${upgrading.join("\r\n")}\r\n\r\n`)).toMatch(
      /^HTTP\/1\.1 400 /,
    );
    const loopback = connectNet(server.port, "127.0.0.1");
    const here = `${unreadable}Host: 127.0.0.1:${server.port}\r\nConnection: close\r\n\r\n`;
    expect(await raw(loopback, here)).toMatch(/^HTTP\/1\.1 400 /);
    expect((await enter(s)).r.status).toBe(200);
    expect((await get("/")).status).toBe(401);
  });

  test("a message whose type is not a string is refused as any other, and the daemon goes on", async () => {
    const o = await signIn();
    const mine = await tab(o.cookie, o.key);
    const s = await share();
    const g = await enter(s);
    const theirs = await guestTab(s, g.cookie, g.key);
    const unprintable = { type: { toString: 1 } };
    expect(await theirs.ask(unprintable)).toMatchObject({ ok: false, problems: [{ code: "not-allowed" }] });
    theirs.ws.send(JSON.stringify(unprintable));
    expect(await mine.ask({ type: "undo" })).toBeNull();
    expect(await theirs.ask({ type: "undo" })).toBeNull();
  });

  test("a message that throws closes its own tab's socket, and nothing else", async () => {
    const o = await signIn();
    const mine = await tab(o.cookie, o.key);
    const other = await tab(o.cookie, o.key);
    mine.ws.send(JSON.stringify({ type: "state", visible: true, selection: [] }));
    await new Promise((r) => setTimeout(r, 50));
    const painted = server.render(file, { target: "n_home", t: 0, maxSide: 64 }, "visible", 300);
    await mine.until(() => mine.notes.some((m) => m.type === "render"));
    const closed = new Promise<number>((done) => mine.ws.on("close", (code) => done(code)));
    const { id } = mine.notes.find((m) => m.type === "render");
    mine.ws.send(JSON.stringify({ type: "render-failed", id, message: { toString: 1 } }));
    expect(await closed).toBe(1011);
    expect(await painted).toBeNull();
    expect(await other.ask({ type: "undo" })).toBeNull();
  });

  test("an agent's work reaches a guest's tab only when its call names the shared document itself", async () => {
    const other = join(dir, "other.klein");
    cpSync("fixtures/hello.klein", other);
    const o = await signIn();
    const mine = await tab(o.cookie, o.key);
    const elsewhere = await signIn(other);
    const theirsToo = await tab(elsewhere.cookie, elsewhere.key);
    const s = await share();
    const g = await enter(s);
    const theirs = await guestTab(s, g.cookie, g.key);
    const track = trackActivity((where, a, exact) => server.activity(where, a, exact));
    const agent = { kind: "agent", id: "agent:claude-code:c1", name: "claude-code" } as const;
    const conn = { id: "c1", roots: [dir] };
    track.began({ id: "c0", roots: [dir] }, agent, "klein_get_schema", {})(); // the whole workspace
    track.began(conn, agent, "klein_get_outline", { doc: "other.klein" })();
    track.began(conn, agent, "klein_get_nodes", { doc: "hello.klein", ids: ["n_card", "n_nowhere"] })();
    track.began(conn, agent, "klein_get_outline", { doc: "hello.klein#try" })(); // a branch: told at hello.klein
    track.left(conn, agent);
    const heard = (t: { notes: { type: string; tool?: string; state: string; ids?: string[] }[] }) =>
      t.notes.filter((m) => m.type === "activity").map((m) => [m.state, m.tool, m.ids]);
    const gone = (t: typeof mine) =>
      t.until(() => t.notes.some((m) => m.type === "activity" && m.state === "gone"));
    await Promise.all([gone(mine), gone(theirsToo)]);
    await theirs.ask({ type: "undo" }); // its answer comes after whatever the guest was sent before it
    expect(heard(mine)).toEqual([
      ["start", "klein_get_schema", undefined],
      ["end", "klein_get_schema", undefined],
      ["start", "klein_get_nodes", ["n_card", "n_nowhere"]],
      ["end", "klein_get_nodes", undefined],
      ["start", "klein_get_outline", undefined],
      ["end", "klein_get_outline", undefined],
      ["gone", undefined, undefined],
    ]);
    expect(heard(theirsToo).map(([state, tool]) => [state, tool])).toEqual([
      ["start", "klein_get_schema"],
      ["end", "klein_get_schema"],
      ["start", "klein_get_outline"],
      ["end", "klein_get_outline"],
      ["gone", undefined],
    ]);
    expect(heard(theirs)).toEqual([
      ["start", "klein_get_nodes", ["n_card"]],
      ["end", "klein_get_nodes", undefined],
    ]);
  });

  test("a tab that stops reading is cut off once 64 MiB wait for it, and comes back with the document", async () => {
    cpSync("fixtures/grid-5000.klein", file); // a snapshot of 1.1 MiB
    const s = await share();
    const { cookie, key } = await enter(s);
    const t = await guestTab(s, cookie, key);
    const closed = new Promise<number>((done) => t.ws.on("close", (code) => done(code)));
    t.ws.pause();
    // 30 snapshots twice a second, more than the guest's allowance lets through, until some 60 wait: a second and
    // a half where each takes the daemon under 10 ms, longer where the machine is busy and each costs more
    for (let burst = 0; burst < 20 && server.tabs > 0; burst++) {
      for (let i = 0; i < 30; i++) t.ws.send(JSON.stringify({ type: "resync" }));
      await new Promise((r) => setTimeout(r, 500));
    }
    expect(server.tabs).toBe(0);
    t.ws.resume();
    expect(await closed).toBe(1006);
    expect(t.messages.length).toBeLessThan(91);
    expect((await guestTab(s, cookie, key)).messages[0]).toMatchObject({ type: "snapshot" });
  });

  test("a guest has at most 4 tabs open: a fifth is refused with 429 until one closes; the owner has no limit", async () => {
    const s = await share();
    const { cookie, key } = await enter(s);
    const headers = { cookie, origin: new URL(s.link).origin };
    const four = [];
    for (let i = 0; i < 4; i++) four.push(await guestSocket(s, `/ws?doc=${key}`, headers));
    await expect(guestSocket(s, `/ws?doc=${key}`, headers)).rejects.toBe(429);
    four[0]?.close();
    await expect.poll(() => server.tabs).toBe(3);
    await guestSocket(s, `/ws?doc=${key}`, headers);
    const o = await signIn();
    for (let i = 0; i < 5; i++) await socket(`/ws?doc=${o.key}`, { cookie: o.cookie, origin });
    expect(server.tabs).toBe(9);
  });

  test("the guest listener ends a connection that says nothing for 10 seconds, and never an open tab", async () => {
    const s = await share();
    const { cookie, key } = await enter(s);
    const t = await guestTab(s, cookie, key);
    const { hostname, port, host } = new URL(s.link);
    const started = Date.now();
    /** How long the server kept it, or Infinity if it still had it after 16 s: 10 s, the 1 s check, and room for
     * a slow runner's TLS handshakes. */
    const kept = (c: Socket) =>
      new Promise<number>((done) => {
        c.on("error", () => {});
        c.on("close", () => done(Date.now() - started));
        setTimeout(() => done(Number.POSITIVE_INFINITY), 16_000);
      });
    const silent = connectNet(Number(port), hostname); // not even a TLS handshake
    const idle = socketTo(s);
    const half = socketTo(s);
    half.on("secureConnect", () => half.write(`GET / HTTP/1.1\r\nHost: ${host}\r\n`));
    const ends = await Promise.all([silent, idle, half].map(kept));
    expect(ends.map((ms) => ms < 16_000)).toEqual([true, true, true]);
    expect(await t.ask({ type: "undo" })).toBeNull(); // the tab said nothing for as long
  }, 40_000);

  /** Whether the listener closed `c` within a second. */
  const shutSoon = (c: Socket) =>
    new Promise<boolean>((done) => {
      c.on("error", () => {});
      c.on("close", () => done(true));
      setTimeout(() => done(false), 1000);
    });

  test.skipIf(!loopbacks)(
    "the guest listener keeps at most 64 connections, and the owner's listener goes on answering",
    async () => {
      const s = await share();
      const { hostname, port } = new URL(s.link);
      // 16 from each of five addresses, as one address may hold no more
      const many = Array.from({ length: 80 }, (_, i) =>
        connectNet({ port: Number(port), host: hostname, localAddress: `127.0.0.${1 + (i % 5)}` }),
      );
      expect((await Promise.all(many.map(shutSoon))).filter((shut) => !shut)).toHaveLength(64);
      expect((await get("/")).status).toBe(401);
      for (const c of many) c.destroy();
      await expect.poll(async () => (await enter(s)).r.status, { timeout: 5000 }).toBe(200);
    },
  );

  test.skipIf(!loopbacks)(
    "one address may hold 16 connections to the guest listener; another still gets in",
    async () => {
      const s = await share();
      const { hostname, port, host } = new URL(s.link);
      const sixteen = Array.from({ length: 16 }, () => connectNet(Number(port), hostname));
      await Promise.all(sixteen.map((c) => new Promise((done) => c.on("connect", done))));
      expect(await shutSoon(connectNet(Number(port), hostname))).toBe(true);
      expect(sixteen.filter((c) => c.readyState === "open")).toHaveLength(16);
      const other = socketTo(s, { localAddress: "127.0.0.2" });
      expect(await raw(other, `GET / HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`)).toMatch(
        /^HTTP\/1\.1 /,
      );
      for (const c of sixteen) c.destroy();
    },
  );

  test("an upgrade the listener refuses is closed once answered: 64 that never close do not keep the guest out", async () => {
    const s = await share();
    const { host, origin: at } = new URL(s.link);
    const upgrading = [
      "GET /ws?doc=0 HTTP/1.1",
      `Host: ${host}`,
      `Origin: ${at}`,
      "Connection: Upgrade",
      "Upgrade: websocket",
      "Sec-WebSocket-Version: 13",
      "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
    ];
    const holding: Socket[] = [];
    for (let i = 0; i < 64; i++) {
      const c = socketTo(s, { allowHalfOpen: true }); // it never closes its side
      holding.push(c);
      const answer = await new Promise<string>((done) => {
        c.on("error", () => {});
        c.on("secureConnect", () => c.write(`${upgrading.join("\r\n")}\r\n\r\n`));
        c.once("data", (d) => done(String(d)));
        c.on("close", () => done("closed"));
      });
      expect(answer).toMatch(/^HTTP\/1\.1 401 /);
    }
    const { r, cookie, key } = await enter(s);
    expect(r.status).toBe(200);
    expect((await guestTab(s, cookie, key)).messages[0]).toMatchObject({ type: "snapshot" });
    for (const c of holding) c.destroy();
  });

  test("a share's end closes every connection to its listener, a tab that does not answer among them", async () => {
    const s = await share();
    const { cookie, key } = await enter(s);
    const t = await guestTab(s, cookie, key);
    t.ws.pause(); // it does not answer the daemon's close
    const { hostname, port } = new URL(s.link);
    const silent = connectNet(Number(port), hostname); // not even a TLS handshake
    await new Promise((done) => silent.on("connect", done));
    silent.on("error", () => {});
    s.end();
    await expect.poll(() => server.tabs, { timeout: 3000 }).toBe(0);
    await expect.poll(() => silent.destroyed, { timeout: 1000 }).toBe(true);
  });

  test("a guest's session may send 60 changes at once and 30 a second; the rest are refused, the owner's never", async () => {
    const s = await share();
    const { cookie, key } = await enter(s);
    const t = await guestTab(s, cookie, key);
    const move = (n: number, id = "n_card") =>
      JSON.stringify({
        type: "apply",
        n,
        label: "Move",
        ops: [{ op: "set", id, props: { x: n } }],
      });
    // all at once, the snapshot a resync costs and a look back counted with the changes. The moves are of a layer
    // that is not there, so none waits on the disk and each costs one token
    for (let n = 1; n <= 70; n++) t.ws.send(move(n, "n_none"));
    t.ws.send(JSON.stringify({ type: "resync" }));
    t.ws.send(JSON.stringify({ type: "at", rev: 1, n: 71 }));
    await t.until(() => t.results.length >= 71);
    const refused = t.results.filter((r) => r.result?.problems?.[0]?.message === TOO_FAST).map((r) => r.n);
    expect(refused.length).toBeGreaterThanOrEqual(5);
    expect(Math.min(...refused)).toBeGreaterThan(59); // the tab's own connecting was one
    expect(refused).toContain(71);
    expect(t.results.find((r) => r.n === 71).result).toEqual({
      ok: false,
      problems: [{ opIndex: -1, code: "not-allowed", path: "op", message: TOO_FAST }],
    });
    expect(t.messages.filter((m) => m.type === "snapshot")).toHaveLength(1); // the resync was dropped
    const o = await signIn();
    const mine = await tab(o.cookie, o.key);
    for (let n = 1; n <= 70; n++) mine.ws.send(move(n));
    await mine.until(() => mine.results.length >= 70);
    expect(mine.results.filter((r) => !r.result.ok)).toEqual([]);
    await new Promise((r) => setTimeout(r, 100));
    expect(JSON.stringify(await t.ask({ type: "undo" }))).not.toContain(TOO_FAST);
  });

  test("a tab a guest opens is sent the document and counted: reconnecting in a loop meets 429", async () => {
    const s = await share();
    const { cookie, key } = await enter(s);
    const headers = { cookie, origin: new URL(s.link).origin };
    let opened = 0;
    let refused: unknown;
    while (opened < 100 && refused === undefined)
      try {
        (await guestSocket(s, `/ws?doc=${key}`, headers)).terminate();
        opened++;
        // one at a time, so the limit on open tabs is not what refuses, and faster than the bucket fills
        await expect.poll(() => server.tabs, { interval: 1 }).toBe(0);
      } catch (status) {
        refused = status;
      }
    expect([refused, opened >= 55]).toEqual([429, true]);
    await new Promise((r) => setTimeout(r, 100));
    await guestSocket(s, `/ws?doc=${key}`, headers);
  });

  test("a guest's change costs the daemon's time it takes: 24 that take a tenth of a second each meet the limit", async () => {
    const s = await share();
    const { cookie, key } = await enter(s);
    const t = await guestTab(s, cookie, key);
    // 4,000 layers, then one that cannot be made: the daemon does the work, and nothing is saved
    const heavy = (n: number) =>
      JSON.stringify({
        type: "apply",
        n,
        label: "Paste",
        ops: [
          ...Array.from({ length: 4000 }, (_, i) => ({
            op: "create",
            ref: `$r${i}`,
            kind: "rect",
            name: `R${i}`,
            at: { parent: "n_home" },
            props: { w: 10, h: 10 },
          })),
          { op: "set", id: "n_none", props: { x: 1 } },
        ],
      });
    for (let n = 1; n <= 24; n++) t.ws.send(heavy(n));
    await expect.poll(() => t.results.length, { timeout: 10_000 }).toBe(24);
    const refused = t.results.filter((r) => r.result?.problems?.[0]?.message === TOO_FAST);
    expect(refused.length).toBeGreaterThanOrEqual(4);
    // and the tab is not cut off: a change goes through once the limit has refilled
    const move = { type: "apply", label: "Move", ops: [{ op: "set", id: "n_card", props: { x: 1 } }] };
    await expect.poll(async () => (await t.ask(move)).ok, { timeout: 5000, interval: 200 }).toBe(true);
  });

  test("a guest's tab that goes on sending once refused is cut off, and may open again once the limit has refilled", async () => {
    const s = await share();
    const { cookie, key } = await enter(s);
    const t = await guestTab(s, cookie, key);
    let closed = 0;
    t.ws.on("close", (code) => {
      closed = code;
    });
    // where they are, padded to most of a MiB of what JSON is slowest to read: never free, even refused
    const slow = Buffer.from(
      JSON.stringify({ type: "state", visible: true, selection: Array(300_000).fill({}) }),
    );
    for (const end = Date.now() + 10_000; !closed && Date.now() < end; )
      if (t.ws.bufferedAmount < 4 * 2 ** 20) t.ws.send(slow);
      else await new Promise((r) => setTimeout(r, 1));
    expect(closed).toBe(1006);
    const headers = { cookie, origin: new URL(s.link).origin };
    await expect(guestSocket(s, `/ws?doc=${key}`, headers)).rejects.toBe(429);
    const again = () =>
      guestSocket(s, `/ws?doc=${key}`, headers).then(
        () => true,
        () => false,
      );
    await expect.poll(again, { timeout: 5000, interval: 250 }).toBe(true);
  });

  test("a guest's tab may send a MiB at once: a larger message closes it with 1009, as 4 MiB do the owner's", async () => {
    const s = await share();
    const { cookie, key } = await enter(s);
    const t = await guestTab(s, cookie, key);
    let closed = 0;
    t.ws.on("close", (code) => {
      closed = code;
    });
    // and each tab is told its own, so the editor refuses a larger change itself
    expect(t.notes.find((m) => m.type === "hello")).toMatchObject({ most: 2 ** 20 });
    const big = JSON.stringify({ type: "state", visible: true, selection: [], pad: "x".repeat(2 ** 20) });
    t.ws.send(big);
    await expect.poll(() => closed).toBe(1009);
    const o = await signIn();
    const mine = await tab(o.cookie, o.key);
    expect(mine.notes.find((m) => m.type === "hello")).toMatchObject({ most: 4 * 2 ** 20 });
    mine.ws.send(big);
    expect(await mine.ask({ type: "undo" })).toBeNull(); // still open
  });

  test("a guest's `state` refused by the limit is dropped, even one that carries a number", async () => {
    const s = await share();
    const { cookie, key } = await enter(s);
    const t = await guestTab(s, cookie, key);
    // 100 moves spend the allowance whatever one takes: each costs it 0.7 of a token at least
    for (let n = 1; n <= 100; n++)
      t.ws.send(
        JSON.stringify({
          type: "apply",
          n,
          label: "Move",
          ops: [{ op: "set", id: "n_card", props: { x: n } }],
        }),
      );
    for (let n = 101; n < 121; n += 2) {
      t.ws.send(JSON.stringify({ type: "state", n, visible: true, selection: [] }));
      t.ws.send(JSON.stringify({ type: "undo", n: n + 1 }));
    }
    await t.until(() => t.results.some((r) => r.n === 120));
    const after = t.results.filter((r) => r.n > 100);
    expect(after.filter((r) => r.result?.problems?.[0]?.message === TOO_FAST).length).toBeGreaterThan(0);
    expect(after.filter((r) => r.n % 2 === 1)).toEqual([]);
  });

  test("a guest's tab that answers no ping is cut off, and its person leaves; an owner's tab is never pinged", async () => {
    await restart({ pingMs: 250 });
    const s = await share();
    const { cookie, key } = await enter(s);
    const o = await signIn();
    // a tab whose network went away without a word: it answers no ping
    const silent = (url: string, headers: Record<string, string>) =>
      new Promise<{ ws: WebSocket; heard: { type: string; id?: string; you?: { id: string } }[] }>(
        (done, fail) => {
          const ws = new WebSocket(url, { headers, ca: tls.cert, autoPong: false });
          sockets.push(ws);
          const heard: { type: string }[] = [];
          ws.on("message", (d) => heard.push(JSON.parse(String(d))));
          ws.on("open", () => done({ ws, heard }));
          ws.on("error", fail);
        },
      );
    const mine = await silent(`ws://127.0.0.1:${server.port}/ws?doc=${o.key}`, { cookie: o.cookie, origin });
    const theirs = await silent(`${wss(s)}/ws?doc=${key}`, { cookie, origin: new URL(s.link).origin });
    let closed = 0;
    theirs.ws.on("close", (code) => {
      closed = code;
    });
    await expect.poll(() => closed, { timeout: 5000 }).toBe(1006);
    const you = theirs.heard.find((m) => m.type === "hello")?.you?.id;
    await expect.poll(() => mine.heard.some((m) => m.type === "peer-left" && m.id === you)).toBe(true);
    const answers = await guestTab(s, cookie, key);
    await new Promise((r) => setTimeout(r, 750)); // three pings, where two cut off a tab that answers none
    expect([mine.ws.readyState, answers.ws.readyState]).toEqual([WebSocket.OPEN, WebSocket.OPEN]);
  });

  test("the system's clock put back an hour changes nothing: a guest's changes and tabs are let through", async () => {
    const s = await share();
    const { cookie, key } = await enter(s);
    const t = await guestTab(s, cookie, key);
    const move = (x: number) => ({
      type: "apply",
      label: "Move",
      ops: [{ op: "set", id: "n_card", props: { x } }],
    });
    expect(await t.ask(move(1))).toMatchObject({ ok: true });
    const real = Date.now;
    // by NTP, or by hand, while the share runs
    const clock = vi.spyOn(Date, "now").mockImplementation(() => real() - 3_600_000);
    try {
      expect(await t.ask(move(2))).toMatchObject({ ok: true });
      expect((await guestTab(s, cookie, key)).messages[0]).toMatchObject({ type: "snapshot" });
    } finally {
      clock.mockRestore();
    }
  });
});
