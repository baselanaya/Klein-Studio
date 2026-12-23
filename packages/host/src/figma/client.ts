/**
 * Figma's REST API over Node's fetch. The personal access token goes in the X-Figma-Token header, to
 * https://api.figma.com and nowhere else: never in a URL, a log line or an error. Every answer has a deadline and a
 * size cap; 429 waits as Retry-After says.
 */

export const FIGMA_API = "https://api.figma.com";
/** The largest file JSON read: big design files run to tens of MiB. */
export const MAX_FILE_JSON_BYTES = 192 * 2 ** 20;
export const MAX_JSON_BYTES = 16 * 2 ** 20;
const RETRIES = 3;
const MAX_WAIT_S = 60;

export class FigmaHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export type ClientOptions = {
  token: string;
  /** Tests only: a local fake server. The CLI never sets it. */
  base?: string;
  timeoutMs?: number;
  /** Tests only: image URLs on a local http server. */
  allowPlainHttp?: boolean;
  /** How a wait for Retry-After is spent; tests skip it. */
  sleep?: (ms: number) => Promise<void>;
};

export type FigmaClient = {
  getJson(path: string, query?: Record<string, string>, maxBytes?: number): Promise<unknown>;
  /** The bytes behind an image URL Figma's images endpoint answered, without the token. */
  download(url: string, maxBytes: number): Promise<Uint8Array>;
};

/** The body, read up to `max` bytes: past that the request is cut off. */
async function readCapped(res: Response, max: number, what: string): Promise<Uint8Array> {
  const declared = Number(res.headers.get("content-length"));
  if (declared > max) throw new FigmaHttpError(res.status, `${what} is larger than ${max / 2 ** 20} MiB`);
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new FigmaHttpError(res.status, `${what} is larger than ${max / 2 ** 20} MiB`);
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}

export function figmaClient(opts: ClientOptions): FigmaClient {
  const base = opts.base ?? FIGMA_API;
  const timeoutMs = opts.timeoutMs ?? 60_000;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const token = opts.token;
  /** A message with the token taken out, whatever put it there. */
  const clean = (s: string) => (token ? s.split(token).join("[token]") : s);

  async function getJson(path: string, query: Record<string, string> = {}, maxBytes = MAX_JSON_BYTES) {
    const url = new URL(path, base);
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    const where = url.pathname;
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await fetch(url, {
          headers: { "X-Figma-Token": token, Accept: "application/json" },
          // a redirect would carry the header to wherever it points
          redirect: "error",
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (e) {
        const why =
          (e as Error).name === "TimeoutError"
            ? `no answer in ${timeoutMs / 1000} s`
            : "no connection, or a redirect, which is refused";
        throw new FigmaHttpError(0, clean(`Figma's API: ${why} for ${where}`));
      }
      if ((res.status === 429 || res.status >= 500) && attempt < RETRIES) {
        const after = Number(res.headers.get("retry-after"));
        const wait = Number.isFinite(after) && after >= 0 ? Math.min(after, MAX_WAIT_S) : 2 ** attempt;
        await res.body?.cancel();
        await sleep(wait * 1000);
        continue;
      }
      const bytes = await readCapped(res, maxBytes, `Figma's answer for ${where}`);
      const text = new TextDecoder().decode(bytes);
      if (!res.ok) {
        let err = "";
        try {
          const body = JSON.parse(text) as { err?: unknown; message?: unknown };
          // Figma's text, on one line and short: it is printed
          err = String(body.err ?? body.message ?? "")
            .replace(/[\p{C}\p{Z}\s]+/gu, " ")
            .trim()
            .slice(0, 200);
        } catch {
          // not JSON: the status says enough
        }
        throw new FigmaHttpError(
          res.status,
          clean(`Figma's API answered ${res.status} for ${where}${err ? `: ${err}` : ""}`),
        );
      }
      try {
        return JSON.parse(text) as unknown;
      } catch {
        throw new FigmaHttpError(res.status, `Figma's answer for ${where} is not JSON`);
      }
    }
  }

  async function download(raw: string, maxBytes: number) {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new FigmaHttpError(0, "an image URL Figma answered is not a URL");
    }
    if (url.protocol !== "https:" && !(opts.allowPlainHttp && url.protocol === "http:"))
      throw new FigmaHttpError(0, "an image URL Figma answered is not https");
    if (url.username || url.password)
      throw new FigmaHttpError(0, "an image URL Figma answered carries credentials");
    let res: Response;
    try {
      res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
    } catch {
      throw new FigmaHttpError(0, `an image did not download from ${url.host}`);
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new FigmaHttpError(res.status, `an image download answered ${res.status}`);
    }
    return readCapped(res, maxBytes, "an image");
  }

  return { getJson, download };
}

/** A file key, and the node a link points at, from a Figma link or a bare key. */
export function figmaKey(input: string): { key: string; nodes: string[] } {
  const s = input.trim();
  if (/^[A-Za-z0-9]{8,128}$/.test(s)) return { key: s, nodes: [] };
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    throw new Error("the argument is neither a Figma link, a file key nor an export .json file");
  }
  if (url.protocol !== "https:" || !/^(www\.)?figma\.com$/.test(url.hostname))
    throw new Error("a Figma link is on https://www.figma.com");
  const m = /^\/(?:file|design|proto|board)\/([A-Za-z0-9]{8,128})(?:\/branch\/([A-Za-z0-9]{8,128}))?/.exec(
    url.pathname,
  );
  if (!m?.[1]) throw new Error("the link has no file key: expected /design/<key>/... or /file/<key>/...");
  const node = url.searchParams.get("node-id");
  const nodes = node && /^\d+[-:]\d+$/.test(node) ? [node.replace("-", ":")] : [];
  return { key: m[2] ?? m[1], nodes };
}
