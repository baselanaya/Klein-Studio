// The Figma REST client and `importFromApi` against a local fake of api.figma.com: the token goes in the
// X-Figma-Token header and nowhere else; 429, timeouts, size caps and redirects; only the images endpoint's URLs
// are fetched.
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serialize } from "@klein/core";
import { FigmaHttpError, figmaClient } from "../src/figma/client.ts";
import { importFromApi } from "../src/figma/import.ts";
import type { FigmaFile } from "../src/figma/rest.ts";
import { solidPng } from "./png.ts";

const TOKEN = "figd_TEST-0123456789-secret-token-value";
type Seen = { url: string; token: string | undefined };
let server: Server;
let base: string;
const seen: Seen[] = [];
let rateHits = 0;

const file = (): FigmaFile => ({
  name: "Fake",
  document: {
    id: "0:0",
    type: "DOCUMENT",
    children: [
      {
        id: "0:1",
        type: "CANVAS",
        name: "Page",
        children: [
          {
            id: "1:1",
            type: "RECTANGLE",
            name: "Photo",
            absoluteBoundingBox: { x: 0, y: 0, width: 40, height: 30 },
            fills: [{ type: "IMAGE", imageRef: "r1", scaleMode: "FILL" }],
            // a URL inside the file itself, which must never be fetched
            ...({ exportSettings: [{ url: `${"http://127.0.0.1"}:PORT/planted` }] } as object),
          },
          {
            id: "1:2",
            type: "RECTANGLE",
            name: "Planted",
            absoluteBoundingBox: { x: 50, y: 0, width: 40, height: 30 },
            fills: [{ type: "IMAGE", imageRef: "not-in-answer", scaleMode: "FILL" }],
          },
        ],
      },
    ],
  },
});

beforeAll(async () => {
  server = createServer((req: IncomingMessage, res) => {
    const url = req.url ?? "";
    seen.push({ url, token: req.headers["x-figma-token"] as string | undefined });
    const json = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { "content-type": "application/json", ...headers });
      res.end(JSON.stringify(body));
    };
    if (url.startsWith("/v1/files/GOODKEY123/variables/local"))
      return json(403, { status: 403, err: "Forbidden" });
    if (url.startsWith("/v1/files/GOODKEY123/images"))
      return json(200, { meta: { images: { r1: `${base}/img/r1`, other: `${base}/img/other` } } });
    if (url.startsWith("/v1/files/GOODKEY123"))
      return json(200, JSON.parse(JSON.stringify(file()).replace("PORT", base.split(":")[2] ?? "")));
    if (url.startsWith("/img/r1")) {
      res.writeHead(200, { "content-type": "image/png" });
      return res.end(solidPng(4, 3, [10, 20, 30]));
    }
    if (url.startsWith("/v1/files/ECHO"))
      return json(400, { status: 400, err: `bad token ${req.headers["x-figma-token"]}\u001b[31m` });
    if (url.startsWith("/v1/files/RATE")) {
      rateHits++;
      return rateHits === 1
        ? json(429, { err: "slow down" }, { "retry-after": "7" })
        : json(200, { ok: true });
    }
    if (url.startsWith("/v1/files/SLOW")) return; // never answers
    if (url.startsWith("/v1/files/BIG")) return json(200, { pad: "x".repeat(4096) });
    if (url.startsWith("/v1/files/REDIR")) {
      res.writeHead(302, { location: `${base}/stolen` });
      return res.end();
    }
    json(404, { err: "not found" });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const addr = server.address();
  base = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const opts = () => ({ token: TOKEN, base, allowPlainHttp: true, sleep: async () => {} });

test("an import: the token in the header of API calls only, never in a URL; only the images endpoint's URLs fetched", async () => {
  seen.length = 0;
  const assetsDir = join(mkdtempSync(join(tmpdir(), "klein-figma-api-")), "out.klein.assets");
  const logs: string[] = [];
  const spies = (["log", "error", "warn", "info", "debug"] as const).map((k) =>
    vi.spyOn(console, k).mockImplementation((...a: unknown[]) => void logs.push(a.map(String).join(" "))),
  );
  try {
    const r = await importFromApi("GOODKEY123", { ...opts(), assetsDir });
    expect(r.images).toBe(1);
    expect(r.warnings).toEqual([
      "variables: Figma's REST API serves them on Enterprise plans only (403); bound values are kept as plain values. The Klein plugin's export carries them on every plan",
      "image fills whose image was not fetched: left out",
    ]);
    expect(seen.map((s) => s.url.split("?")[0])).toEqual([
      "/v1/files/GOODKEY123",
      "/v1/files/GOODKEY123/variables/local",
      "/v1/files/GOODKEY123/images",
      "/img/r1",
    ]);
    expect(seen[0]?.url).toBe("/v1/files/GOODKEY123?geometry=paths");
    for (const s of seen) {
      expect(s.url).not.toContain(TOKEN);
      expect(s.token).toBe(s.url.startsWith("/v1/") ? TOKEN : undefined);
    }
    // nothing written holds it either: the document, the assets
    expect(serialize(r.doc)).not.toContain(TOKEN);
    for (const f of readdirSync(assetsDir))
      expect(readFileSync(join(assetsDir, f), "latin1")).not.toContain(TOKEN);
    expect(r.warnings.join("\n")).not.toContain(TOKEN);
  } finally {
    for (const s of spies) s.mockRestore();
  }
  expect(logs.join("\n")).not.toContain(TOKEN);
});

test("an error that echoes the token says [token]; the message is one line", async () => {
  const err = await figmaClient(opts())
    .getJson("/v1/files/ECHO")
    .catch((e: unknown) => e);
  expect(err).toBeInstanceOf(FigmaHttpError);
  expect((err as Error).message).toBe("Figma's API answered 400 for /v1/files/ECHO: bad token [token] [31m");
  expect(String((err as Error).stack)).not.toContain(TOKEN);
});

test("429 waits as Retry-After says, then goes on", async () => {
  const waits: number[] = [];
  const r = await figmaClient({ ...opts(), sleep: async (ms) => void waits.push(ms) }).getJson(
    "/v1/files/RATE",
  );
  expect(r).toEqual({ ok: true });
  expect(waits).toEqual([7000]);
});

test("no answer in time, too large, or a redirect: refused, and the redirect's target is never asked", async () => {
  const api = figmaClient({ ...opts(), timeoutMs: 300 });
  await expect(api.getJson("/v1/files/SLOW")).rejects.toThrow(
    "Figma's API: no answer in 0.3 s for /v1/files/SLOW",
  );
  await expect(api.getJson("/v1/files/BIG", {}, 1024)).rejects.toThrow(/larger than/);
  await expect(api.getJson("/v1/files/REDIR")).rejects.toThrow(/a redirect, which is refused/);
  // judged by what was asked, not by everything this port heard: another client can reach a port the system reuses
  expect(seen.map((s) => s.url)).toContain("/v1/files/REDIR");
  expect(seen.map((s) => s.url)).not.toContain("/stolen");
});

test("image URLs: https only (outside tests), never with credentials, capped", async () => {
  const strict = figmaClient({ token: TOKEN, base });
  await expect(strict.download(`${base}/img/r1`, 1e6)).rejects.toThrow(/not https/);
  await expect(strict.download("https://user:pw@example.com/x.png", 1e6)).rejects.toThrow(/credentials/);
  await expect(strict.download("not a url", 1e6)).rejects.toThrow(/not a URL/);
  await expect(figmaClient(opts()).download(`${base}/img/r1`, 10)).rejects.toThrow(/larger than/);
});
