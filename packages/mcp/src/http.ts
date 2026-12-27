import { createServer as createHttp, type IncomingMessage, type ServerResponse } from "node:http";
import { createServer as createHttps } from "node:https";
import { MAX_REQUEST, sameHex } from "@klein/host";
import { createMcpHandler, type McpServer } from "@modelcontextprotocol/server";

const LOOPBACK = "127.0.0.1";
const REASONS: Record<number, string> = {
  401: "Send the token of klein serve as Authorization: Bearer <token>.",
  403: "Refused: requests from web pages are not served.",
  404: "Not found: the MCP endpoint is /mcp.",
  413: "Refused: a request body is at most 512,000 bytes, and a call's arguments at most 256 kB.",
  421: "Refused: this server answers only as 127.0.0.1 or localhost.",
};

export interface HttpServer {
  /** The endpoint: `http://127.0.0.1:<port>/mcp`, or `https://<listen>:<port>/mcp`. */
  readonly url: string;
  close(): Promise<void>;
}

/**
 * The MCP tool table over Streamable HTTP (`klein serve --http`): a fresh server from `factory` per request, as
 * `createMcpHandler` wants, behind the checks the SDK leaves to its caller. Loopback unless `listen` names an
 * address, which needs `tls`. Every request needs the bearer `token`; no OAuth is advertised (mcp.md §2).
 */
export async function serveHttp(opts: {
  factory: () => McpServer;
  token: string;
  port?: number;
  listen?: string;
  tls?: { cert: string | Buffer; key: string | Buffer };
}): Promise<HttpServer> {
  if (opts.listen !== undefined && !opts.tls)
    throw new Error("--listen needs TLS: give --cert and --key (PEM files)");
  const mcp = createMcpHandler(opts.factory, { maxRequestBodySize: MAX_REQUEST });
  const scheme = opts.tls ? "https" : "http";
  let port = 0;
  const listen = opts.listen?.includes(":") ? `[${opts.listen}]` : (opts.listen ?? LOOPBACK);
  const hosts = () => [`${LOOPBACK}:${port}`, `localhost:${port}`, `${listen}:${port}`];

  /** The status to refuse a request with, or 0. Host first: nothing else is looked at for a forged one. */
  const refusal = (req: IncomingMessage) => {
    // Behind --listen the tunnel picks the name; TLS is what stops DNS rebinding there, since a page that rebinds
    // its own name to this address cannot complete a handshake for it.
    if (opts.listen === undefined && !hosts().includes(req.headers.host ?? "")) return 421;
    const { origin } = req.headers;
    if (origin !== undefined && !hosts().some((h) => origin === `${scheme}://${h}`)) return 403;
    const [kind, given, ...rest] = (req.headers.authorization ?? "").split(" ");
    if (kind !== "Bearer" || rest.length || !sameHex(opts.token, given)) return 401;
    if (new URL(req.url ?? "/", "http://x").pathname !== "/mcp") return 404;
    if (Number(req.headers["content-length"] ?? 0) > MAX_REQUEST) return 413;
    return 0;
  };
  const refuse = (res: ServerResponse, status: number) => {
    res.writeHead(status, { "content-type": "text/plain; charset=utf-8", connection: "close" });
    res.end(REASONS[status]);
  };

  const serve = async (req: IncomingMessage, res: ServerResponse) => {
    const refused = refusal(req);
    if (refused) return refuse(res, refused);
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > MAX_REQUEST) return refuse(res, 413); // a body longer than its content-length said
      chunks.push(chunk);
    }
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers))
      if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
    const aborted = new AbortController();
    res.on("close", () => aborted.abort());
    const method = req.method ?? "GET";
    const response = await mcp.fetch(
      new Request(`${scheme}://${hosts()[0]}${req.url ?? "/"}`, {
        method,
        headers,
        signal: aborted.signal,
        ...(method === "GET" || method === "HEAD" ? {} : { body: Buffer.concat(chunks) }),
      }),
    );
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (!response.body) return void res.end();
    aborted.signal.addEventListener("abort", () => void response.body?.cancel().catch(() => {}));
    for await (const chunk of response.body) res.write(chunk);
    res.end();
  };
  const handle = (req: IncomingMessage, res: ServerResponse) =>
    void serve(req, res).catch(() => {
      if (!res.headersSent) refuse(res, 404);
      res.destroy();
    });
  const server = opts.tls ? createHttps({ ...opts.tls }, handle) : createHttp(handle);
  // a client gets 10 s to send its headers and 30 s for the whole request; answers (a job waits 45 s, an
  // SSE stream for as long as it is open) are not timed here
  server.headersTimeout = 10_000;
  server.requestTimeout = 30_000;
  await new Promise<void>((done, fail) => {
    server.once("error", fail);
    server.listen(opts.port ?? 0, opts.listen ?? LOOPBACK, done);
  });
  port = (server.address() as { port: number }).port;
  return {
    url: `${scheme}://${hosts()[2]}/mcp`,
    close: async () => {
      await mcp.close();
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    },
  };
}
