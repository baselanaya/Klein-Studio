// The hostile set (fixtures/svg/hostile/ and files made here): each is refused quickly or imports inert, and nothing
// it names is fetched or opened.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Doc, emptyDoc, type Op, openSession } from "@klein/core";
import { checkSvg } from "../src/import-svg.ts";
import { lowerFor } from "../src/lower.ts";
import "../src/lower-markup.ts";

const DIR = "fixtures/svg/hostile";
const tmp = mkdtempSync(join(tmpdir(), "klein-hostile-"));
const assetsDir = join(tmp, "doc.klein.assets");
// a FIFO: opening it to read blocks until someone writes, so a reader would hang the test, not pass it
const sentinel = join(tmp, "sentinel");
execFileSync("mkfifo", [sentinel]);

const reached: string[] = [];
const trap =
  (what: string) =>
  (..._args: unknown[]): never => {
    reached.push(what);
    throw new Error(`${what} was called`);
  };
const saved = { fetch: globalThis.fetch, http: http.request, https: https.request, net: net.connect };
beforeAll(() => {
  globalThis.fetch = trap("fetch") as typeof fetch;
  http.request = trap("http.request") as typeof http.request;
  http.get = trap("http.get") as typeof http.get;
  https.request = trap("https.request") as typeof https.request;
  https.get = trap("https.get") as typeof https.get;
  net.connect = trap("net.connect") as typeof net.connect;
});
afterAll(() => {
  globalThis.fetch = saved.fetch;
  http.request = saved.http;
  https.request = saved.https;
  net.connect = saved.net;
  rmSync(tmp, { recursive: true, force: true });
});

type Outcome = { refused: string } | { warnings: string[]; layers: string };
/** checkSvg and the markup op on one file: what the store and an import would do with it, and how long it took. */
async function outcome(text: string): Promise<{ outcome: Outcome; ms: number }> {
  const t = performance.now();
  const bytes = new TextEncoder().encode(text);
  let checked: ReturnType<typeof checkSvg>;
  try {
    checked = checkSvg(bytes);
  } catch (e) {
    expect(e).toBeInstanceOf(Error);
    return { outcome: { refused: (e as Error).message }, ms: performance.now() - t };
  }
  const { lower, warnings } = await lowerFor(assetsDir);
  const s = openSession(emptyDoc("hostile"));
  const ops = [{ op: "markup", at: { parent: "p1" }, svg: text }] as unknown as Op[];
  const r = s.apply({ actor: { kind: "agent", id: "test" }, label: "import", ops }, { lower });
  expect(r.ok, JSON.stringify(r)).toBe(true);
  const layers = JSON.stringify([...(s.doc as Doc).nodes.values()]);
  expect(warnings).toEqual(expect.arrayContaining(checked.warnings));
  return { outcome: { warnings, layers }, ms: performance.now() - t };
}

const files = readdirSync(DIR).filter((f) => f.endsWith(".svg"));
const read = (f: string) => readFileSync(join(DIR, f), "utf8").replaceAll("SENTINEL", sentinel);

describe("hostile SVG", () => {
  test.each(files)("%s is refused or inert", async (file) => {
    const { outcome: o, ms } = await outcome(read(file));
    expect(ms).toBeLessThan(500);
    console.log(
      `hostile ${file}: ${"refused" in o ? `refused (${o.refused})` : `inert; warnings: ${o.warnings.join("; ")}`}`,
    );
    if ("refused" in o) return;
    expect(o.warnings.length).toBeGreaterThan(0);
    // nothing of the script, the handlers or the links reaches the document
    expect(o.layers).not.toMatch(/alert|javascript|collector|https?:|file:|sentinel|document\.cookie/i);
  });

  test("what each file must come to", async () => {
    const expected: Record<string, "refused" | "inert"> = {
      "billion-laughs.svg": "refused",
      "xxe.svg": "refused",
      "undeclared-entity.svg": "refused",
      "script.svg": "inert",
      "event-handlers.svg": "inert",
      "external-http.svg": "inert",
      "external-file.svg": "inert",
      "javascript-href.svg": "inert",
      "use-bomb.svg": "inert",
    };
    expect(Object.keys(expected).sort()).toEqual([...files].sort());
    for (const [file, want] of Object.entries(expected)) {
      const { outcome: o } = await outcome(read(file));
      expect("refused" in o ? "refused" : "inert", file).toBe(want);
    }
    const bomb = await outcome(read("use-bomb.svg"));
    expect(
      "warnings" in bomb.outcome && bomb.outcome.warnings.some((w) => w.includes("the rest is dropped")),
    ).toBe(true);
  });

  test.each([
    ["10 MB of path data", `<svg width="9" height="9"><path d="${"M0 0L1 1".repeat(1_250_000)}"/></svg>`],
    [
      "3 MB of path data in one attribute",
      `<svg width="9" height="9"><path d="${"M0 0L1 1".repeat(380_000)}"/></svg>`,
    ],
    [
      "2 MB of path data in many paths",
      `<svg width="9" height="9">${`<path d="${"L1 1".repeat(6_000)}"/>`.repeat(90)}</svg>`,
    ],
    ["10,000-deep nesting", `<svg>${"<g>".repeat(10_000)}${"</g>".repeat(10_000)}</svg>`],
    ["10,000 elements and one more", `<svg>${"<g/>".repeat(10_001)}</svg>`],
  ])("%s is refused quickly", async (_what, text) => {
    const { outcome: o, ms } = await outcome(text);
    expect(ms).toBeLessThan(500);
    expect(o).toEqual({ refused: expect.any(String) });
    console.log(`hostile ${_what}: refused (${"refused" in o ? o.refused : ""})`);
  });

  test("nothing was fetched or connected to", () => {
    expect(reached).toEqual([]);
  });
});
