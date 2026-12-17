import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { type IncomingHttpHeaders, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Id, openReplica, type Replica, type ReplicaMessage, serialize } from "@klein/core";
import * as fc from "fast-check";
import { WebSocket } from "ws";
import { actors, arbIntent, toOps, tx } from "../../core/test/intents.ts";
import { type EditorServer, startEditorServer } from "../src/editor.ts";
import { openWorkspace, type Workspace } from "../src/workspace.ts";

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
  server = await startEditorServer({ workspace, staticDir: join(dir, "static"), codeTtlMs: 300, pollMs: 40 });
  origin = `http://127.0.0.1:${server.port}`;
});
afterEach(async () => {
  for (const s of sockets.splice(0)) s.terminate();
  await server.close();
  rmSync(dir, { recursive: true, force: true });
});

type Answer = { status: number; headers: IncomingHttpHeaders; body: string };
/** A raw request, so that Host, Origin and Cookie can be anything. */
const get = (path: string, headers: Record<string, string> = {}, method = "GET") =>
  new Promise<Answer>((done, fail) => {
    const req = request({ host: "127.0.0.1", port: server.port, path, method, headers }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => done({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on("error", fail);
    req.end();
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
/** A tab: a socket and everything it has been sent, with a replica kept the way the editor keeps one. */
async function tab(cookie: string, key: string) {
  const messages: (ReplicaMessage | { type: "gone"; message: string })[] = [];
  const replica: Replica = openReplica();
  const waiting: (() => void)[] = [];
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws?doc=${key}`, { headers: { cookie, origin } });
  sockets.push(ws);
  ws.on("message", (data) => {
    const m = JSON.parse(String(data));
    messages.push(m);
    if (m.type !== "gone") expect(replica.apply(m)).toBe("ok");
    for (const wake of waiting.splice(0)) wake();
  });
  await new Promise((done, fail) => ws.on("open", done).on("error", fail));
  const until = async (ok: () => boolean) => {
    for (const end = Date.now() + 2000; !ok(); ) {
      if (Date.now() > end) throw new Error(`timed out; got ${messages.map((m) => m.type).join(", ")}`);
      await Promise.race([new Promise<void>((r) => waiting.push(r)), new Promise((r) => setTimeout(r, 50))]);
    }
  };
  await until(() => messages.length > 0);
  return { ws, messages, replica, until };
}
const me = actors[0];
const bot = actors[1];
const setX = (x: number) => tx(bot, [{ op: "set", id: "n_card" as Id, props: { x } }]);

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
    expect(attrs).toEqual(["HttpOnly", "Path=/", "SameSite=Strict"]);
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
    t.ws.send(JSON.stringify({ type: "apply", ops: [{ op: "delete", id: "n_card" }] })); // tabs cannot write
    t.ws.send(JSON.stringify({ type: "resync" }));
    await t.until(() => t.messages.length === 2);
    expect(t.messages[1]).toMatchObject({ type: "snapshot", rev: 0 });
    expect(workspace.use(file).session.rev).toBe(0);
    const closed = new Promise((done) => t.ws.on("close", done));
    t.ws.send("x".repeat(70_000));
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

  test("an unknown document key is refused", async () => {
    const { cookie } = await signIn();
    await expect(socket("/ws?doc=0123456789abcdef", { cookie, origin })).rejects.toBe(404);
    await expect(socket("/other", { cookie, origin })).rejects.toBe(404);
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
