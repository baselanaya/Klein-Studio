// `klein serve --http`: the MCP tool table over Streamable HTTP. First the HTTP layer in this process, with a fake
// daemon (refusals, limits, TLS, a task across requests); then the CLI against a real daemon (the contract subset).
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { connect as netConnect } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { readDiscovery, tokens } from "@klein/host";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { TasksClientExtension } from "@modelcontextprotocol/client/ext/tasks";
import { InMemoryTaskStore } from "@modelcontextprotocol/server/ext/tasks";
import { serveHttp } from "../src/http.ts";
import { createServer } from "../src/server.ts";

const cli = resolve("packages/mcp/src/cli.ts");
const INIT = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "raw", version: "1" } },
});
type Reply = { status: number; text: string };
/** A raw POST, so a test can send any Host, Origin or body; `ca` makes it HTTPS against that certificate. */
const post = (url: string, headers: Record<string, string>, body = INIT, ca?: string) =>
  new Promise<Reply>((done, fail) => {
    const u = new URL(url);
    const options = {
      host: u.hostname,
      port: u.port,
      path: u.pathname,
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...headers,
      },
      ...(ca ? { ca } : {}),
    };
    const req = (ca ? httpsRequest : httpRequest)(options, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => {
        text += c;
      });
      res.on("end", () => done({ status: res.statusCode ?? 0, text }));
    });
    req.on("error", fail);
    req.end(body);
  });
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
async function client(url: string, token: string, tasks?: TasksClientExtension): Promise<Client> {
  const c = new Client(
    { name: "http-test", version: "1" },
    { versionNegotiation: { mode: { pin: "2026-07-28" } }, ...(tasks ? { extensions: [tasks] } : {}) },
  );
  await c.connect(
    new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: bearer(token) } }),
  );
  return c;
}

/** A daemon that only knows klein_export and klein_job: an export job that draws 20 frames, one every 30 ms. */
function fakeDaemon() {
  let began = 0;
  const job = () => {
    const frame = Math.min(20, Math.floor((performance.now() - began) / 30));
    return { id: "j1", state: frame === 20 ? "done" : "running", frame, frames: 20, path: "klein-out/a.mp4" };
  };
  return async (name: string) => {
    if (name !== "klein_export") return { structured: job() };
    began = performance.now();
    return { structured: { path: "klein-out/a.mp4", job: "j1", state: "running", frames: 20 } };
  };
}
const exportArgs = { doc: "a.klein", target: "s", format: "mp4", save_as: "a.mp4" };

describe("the HTTP layer", () => {
  const token = randomBytes(32).toString("hex");
  let served: { url: string; close(): Promise<void> };
  beforeAll(async () => {
    const call = fakeDaemon();
    const store = new InMemoryTaskStore();
    served = await serveHttp({
      factory: () => createServer(call, "0", "all", undefined, undefined, store),
      token,
    });
  });
  afterAll(() => served.close());

  test("listens on loopback at /mcp", () => {
    expect(served.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
  });

  test("no token, a wrong one, or one of the wrong shape is refused, and the server lives on", async () => {
    for (const headers of [
      {},
      bearer(randomBytes(32).toString("hex")),
      bearer(token.slice(1)),
      bearer("é".repeat(64)), // equal length in characters, not in bytes: once crashed the daemon's compare
      { authorization: `Bearer  ${token}` },
      { authorization: token },
      { authorization: `Basic ${token}` },
    ]) {
      const r = await post(served.url, headers);
      expect(r.status, JSON.stringify(headers)).toBe(401);
      expect(r.text).not.toMatch(/oauth|resource_metadata/i); // no OAuth is advertised
    }
    expect((await post(served.url, bearer(token))).status).toBe(200);
  });

  test("a browser request from another site is refused; no Origin, or our own, is fine", async () => {
    const own = new URL(served.url).origin;
    for (const origin of ["https://evil.example", "http://127.0.0.1:1", "null", `${own}.evil.example`])
      expect((await post(served.url, { ...bearer(token), origin })).status, origin).toBe(403);
    expect((await post(served.url, { ...bearer(token), origin: own })).status).toBe(200);
    const localhost = own.replace("127.0.0.1", "localhost");
    expect((await post(served.url, { ...bearer(token), origin: localhost })).status).toBe(200);
  });

  test("a wrong Host header is refused (DNS rebinding), before the token is looked at", async () => {
    const port = new URL(served.url).port;
    for (const host of ["evil.example", `evil.example:${port}`, `127.0.0.1:${Number(port) + 1}`])
      expect((await post(served.url, { ...bearer(token), host })).status, host).toBe(421);
    expect((await post(served.url, { host: "evil.example" })).status).toBe(421);
    expect((await post(served.url, { ...bearer(token), host: `localhost:${port}` })).status).toBe(200);
  });

  test("a body over the daemon's call cap is refused; other paths are not served", async () => {
    // the headers alone: the server answers from content-length and closes, so a client still sending the
    // body can get EPIPE before it reads the answer (macOS does)
    const u = new URL(served.url);
    const status = await new Promise<number>((done, fail) => {
      const req = httpRequest(
        {
          host: u.hostname,
          port: u.port,
          path: u.pathname,
          method: "POST",
          headers: { "content-type": "application/json", "content-length": 600_000, ...bearer(token) },
        },
        (res) => {
          res.resume();
          done(res.statusCode ?? 0);
          req.destroy();
        },
      );
      req.on("error", fail);
      req.flushHeaders();
    });
    expect(status).toBe(413);
    expect((await post(served.url.replace("/mcp", "/other"), bearer(token))).status).toBe(404);
  });

  test("an export is a task across requests, and klein_job stays the fallback", async () => {
    const tasks = new TasksClientExtension();
    const c = await client(served.url, token, tasks);
    const outcome = await tasks.callTool({ name: "klein_export", arguments: exportArgs });
    if (outcome.kind !== "task") throw new Error("not a task");
    const done = await tasks.waitFor(outcome.task.taskId, { pollIntervalMs: 50 });
    expect(done.status).toBe("completed");
    await c.close();
    const plain = await client(served.url, token);
    const started = await plain.callTool({ name: "klein_export", arguments: exportArgs });
    expect(started.structuredContent).toMatchObject({ job: "j1", state: "running" });
    await new Promise((r) => setTimeout(r, 700));
    const ended = await plain.callTool({ name: "klein_job", arguments: { id: "j1" } });
    expect(ended.structuredContent).toMatchObject({ state: "done", frame: 20 });
    await plain.close();
  });

  test("--listen without TLS is refused", async () => {
    const factory = () => createServer(fakeDaemon(), "0");
    await expect(serveHttp({ factory, token, listen: "0.0.0.0" })).rejects.toThrow(/TLS/);
    await expect(serveHttp({ factory, token, listen: "127.0.0.1" })).rejects.toThrow(/TLS/);
  });

  test("--listen with TLS (a self-signed certificate): HTTPS, and still the token", async ({ skip }) => {
    const dir = mkdtempSync(join(tmpdir(), "klein-tls-"));
    const made = spawnSync(
      "openssl",
      [
        ...["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-days", "1"],
        ...["-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1,DNS:localhost"],
        ...["-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem")],
      ],
      { encoding: "utf8" },
    );
    if (made.error || made.status !== 0) {
      rmSync(dir, { recursive: true, force: true });
      return skip("openssl is not on PATH: no certificate to test TLS with");
    }
    const cert = readFileSync(join(dir, "cert.pem"), "utf8");
    const key = readFileSync(join(dir, "key.pem"), "utf8");
    rmSync(dir, { recursive: true, force: true });
    const remote = await serveHttp({
      factory: () => createServer(fakeDaemon(), "0"),
      token,
      listen: "127.0.0.1",
      tls: { cert, key },
    });
    try {
      expect(remote.url).toMatch(/^https:\/\/127\.0\.0\.1:\d+\/mcp$/);
      expect((await post(remote.url, {}, INIT, cert)).status).toBe(401);
      expect((await post(remote.url, bearer(token), INIT, cert)).status).toBe(200);
      // a page on another site is still refused, whatever name the tunnel gives
      expect(
        (await post(remote.url, { ...bearer(token), origin: "https://evil.example" }, INIT, cert)).status,
      ).toBe(403);
      // plain HTTP to the TLS port gets no answer from the tool table
      await expect(post(remote.url.replace("https:", "http:"), bearer(token))).rejects.toThrow();
    } finally {
      await remote.close();
    }
  });
});

describe("the HTTP layer under strain (M18)", () => {
  const token = randomBytes(32).toString("hex");
  let served: { url: string; close(): Promise<void> };
  const calls: string[] = [];
  const ended: string[] = [];
  let rev = 0;
  beforeAll(async () => {
    // a daemon whose klein_job waits as the real one does: until the job ends (never, here) or its caller goes
    const call = async (name: string, _a: unknown, _c?: string, _ask?: unknown, signal?: AbortSignal) => {
      calls.push(name);
      if (name !== "klein_job") return { structured: { rev: ++rev, summary: "", issues: [] } };
      await new Promise<void>((done) => {
        if (signal?.aborted) return done();
        signal?.addEventListener("abort", () => done(), { once: true });
      });
      ended.push(name);
      return { structured: { id: "j1", state: "running", frame: 1, frames: 20, path: "klein-out/a.mp4" } };
    };
    served = await serveHttp({ factory: () => createServer(call, "0"), token });
  });
  afterAll(() => served.close());
  const raw = (lines: string[], body: string) =>
    new Promise<string>((done) => {
      const u = new URL(served.url);
      const socket = netConnect(Number(u.port), u.hostname, () => {
        socket.write(`${[`POST /mcp HTTP/1.1`, `Host: ${u.host}`, ...lines].join("\r\n")}\r\n\r\n${body}`);
      });
      let got = "";
      socket.setEncoding("utf8");
      socket.on("data", (d: string) => {
        got += d;
      });
      socket.on("close", () => done(got));
      socket.on("error", () => done(got));
      setTimeout(() => socket.destroy(), 300);
    });

  test("32 calls in parallel all answer, each with its own rev", async () => {
    const c = await client(served.url, token);
    const args = { doc: "a.klein", label: "x", ops: [{ op: "set", id: "n", props: { x: 1 } }] };
    const answers = await Promise.all(
      Array.from({ length: 32 }, () => c.callTool({ name: "klein_apply", arguments: args })),
    );
    const revs = answers.map((a) => (a.structuredContent as { rev: number }).rev);
    expect(new Set(revs).size).toBe(32);
    await c.close();
  });

  test("a request dropped before its body is whole reaches no tool, and the server lives on", async () => {
    const before = calls.length;
    const call = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "klein_apply", arguments: {} },
    });
    // 1,000 bytes promised, a whole call sent in fewer, then the socket goes
    const got = await raw(
      [`Authorization: Bearer ${token}`, "Content-Type: application/json", "Content-Length: 1000"],
      call,
    );
    expect(got).toBe("");
    // without the token nothing of the body is read, and the answer says nothing about it
    const refused = await raw(["Content-Type: application/json", `Content-Length: ${call.length}`], call);
    expect(refused).toMatch(/^HTTP\/1\.1 401 /);
    expect(refused).not.toContain(token);
    expect(calls.length).toBe(before);
    expect((await post(served.url, bearer(token))).status).toBe(200);
  });

  test("a client that drops the response ends its call's wait on the daemon", async () => {
    const c = await client(served.url, token);
    const gone = new AbortController();
    const waiting = c
      .callTool({ name: "klein_job", arguments: { id: "j1", wait_seconds: 45 } }, { signal: gone.signal })
      .catch((e: Error) => e);
    await new Promise((r) => setTimeout(r, 150));
    expect(ended).toEqual([]);
    gone.abort();
    expect(await waiting).toBeInstanceOf(Error);
    await new Promise((r) => setTimeout(r, 100));
    expect(ended).toEqual(["klein_job"]);
    await c.close();
  });
});

describe("klein serve --http, against the daemon", () => {
  let run: string;
  let root: string;
  const servers: ChildProcess[] = [];
  const clients: Client[] = [];
  const env = () => ({
    ...(process.env as Record<string, string>),
    KLEIN_RUNTIME_DIR: run,
    KLEIN_STATE_DIR: join(run, "state"),
    KLEIN_IDLE_MS: "60000",
  });
  /** Starts `klein serve --http` and reads the URL and the token file from what it prints. */
  const serve = (...args: string[]) =>
    new Promise<{ url: string; file: string; out: string }>((done, fail) => {
      const child = spawn(process.execPath, [cli, "serve", "--http", ...args], { cwd: root, env: env() });
      servers.push(child);
      let out = "";
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (c: string) => {
        out += c;
        const url = out.match(/^url: +(\S+)$/m)?.[1];
        const file = out.match(/^token: +(\S+)/m)?.[1];
        if (url && file && out.includes("claude mcp add")) done({ url, file, out });
      });
      child.once("exit", (code) => fail(new Error(`klein serve exited ${code}`)));
    });
  const call = async (
    c: Client,
    name: string,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> => {
    const r = await c.callTool({ name, arguments: args });
    const text = (r.content as { type: string; text?: string }[]).find((x) => x.type === "text")?.text ?? "";
    return r.isError
      ? { isError: true, codes: (JSON.parse(text).problems as { code: string }[]).map((p) => p.code) }
      : { ...(r.structuredContent as Record<string, unknown>), content: r.content };
  };

  beforeAll(() => {
    run = mkdtempSync(join(tmpdir(), "klein-run-"));
    root = realpathSync(mkdtempSync(join(tmpdir(), "klein-root-")));
    cpSync("fixtures/hello.klein", join(root, "hello.klein"));
  });
  afterAll(async () => {
    for (const c of clients) await c.close();
    for (const s of servers) if (s.exitCode === null) s.kill();
    const pid = readDiscovery(run)?.pid;
    if (pid) process.kill(pid);
    await new Promise((r) => setTimeout(r, 200));
    for (const dir of [run, root]) rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  });

  test("the token is in a private file, never printed, new for each server and gone with it", async () => {
    const full = await serve();
    const token = readFileSync(full.file, "utf8");
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    // Windows has no POSIX modes (Node reports 0o666): there the user's own temp folder's ACL keeps it private
    if (process.platform !== "win32") {
      expect(statSync(full.file).mode & 0o777).toBe(0o600);
      expect(statSync(dirname(full.file)).mode & 0o777).toBe(0o700);
    }
    expect(full.out).not.toContain(token);
    expect(full.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    // each server has its own token, so one never opens another's root, mode or persona
    const again = await serve();
    expect(readFileSync(again.file, "utf8")).not.toBe(token);
    expect((await post(again.url, bearer(token))).status).toBe(401);
    const reviewer = await serve("--as", "reviewer");
    expect(reviewer.file).not.toBe(full.file);
    expect((await post(reviewer.url, bearer(token))).status).toBe(401);
    // a server that stops takes its token with it
    const gone = servers.at(-1);
    gone?.kill("SIGTERM");
    await new Promise((r) => gone?.once("exit", r));
    // Windows ends a killed process at once, with no exit handler, so there the stale file outlives it
    if (process.platform !== "win32") expect(existsSync(reviewer.file)).toBe(false);
  });

  test("the contract over HTTP: tools/list, apply, render, export, and a persona's refusal", async () => {
    const full = await serve();
    const c = await client(full.url, readFileSync(full.file, "utf8"));
    clients.push(c);
    const { tools } = await c.listTools();
    expect(tools).toHaveLength(16);
    expect(tokens(JSON.stringify(tools))).toBeLessThan(5000);
    const doc = "hello.klein";
    const ops = [
      { op: "create", ref: "$f", kind: "frame", name: "Box", at: { parent: "p1" }, props: { w: 40, h: 30 } },
    ];
    const applied = await call(c, "klein_apply", { doc, label: "Box", ops });
    expect(applied).toMatchObject({ applied: true });
    const frame = (applied.refs as Record<string, string>).$f;
    const still = await call(c, "klein_render_image", { doc, target: frame });
    expect(still).toMatchObject({ width: 40, height: 30 });
    expect(
      await call(c, "klein_export", { doc, target: frame, format: "png", save_as: "box.png" }),
    ).toMatchObject({
      path: "klein-out/box.png",
    });

    const reviewer = await serve("--as", "reviewer");
    const r = await client(reviewer.url, readFileSync(reviewer.file, "utf8"));
    clients.push(r);
    expect((await r.listTools()).tools).toHaveLength(11);
    const refused = await call(r, "klein_apply", { doc, label: "x", ops: [{ op: "delete", id: frame }] });
    expect(refused.codes).toEqual(["not-allowed"]);
  });

  test("it binds loopback only", async ({ skip }) => {
    const outside = Object.values(networkInterfaces())
      .flat()
      .find((a) => a && a.family === "IPv4" && !a.internal)?.address;
    if (!outside) return skip("this machine has no non-loopback IPv4 address to try");
    const { url, file } = await serve();
    const there = url.replace("127.0.0.1", outside);
    await expect(post(there, bearer(readFileSync(file, "utf8")))).rejects.toThrow(/ECONNREFUSED/);
  });

  test("--listen needs --cert and --key; a bad port is a usage error", () => {
    for (const args of [
      ["--listen", "0.0.0.0"],
      ["--listen", "0.0.0.0", "--cert", "x.pem"],
      ["--port", "nope"],
    ]) {
      const r = spawnSync(process.execPath, [cli, "serve", "--http", ...args], {
        cwd: root,
        env: env(),
        encoding: "utf8",
      });
      expect(r.status, args.join(" ")).toBe(2);
      expect(r.stderr).toMatch(args[0] === "--listen" ? /TLS/ : /usage/);
    }
    const r = spawnSync(process.execPath, [cli, "serve"], { cwd: root, env: env(), encoding: "utf8" });
    expect(r.status).toBe(2);
  });
});
