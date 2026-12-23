// M17 Task 5: the static site as a host serves it (`npm run build:site` first). The demo loads an editable sample
// in under 3 s, edits and undoes through core in the tab, exports with WebCodecs, asks nothing of any other origin,
// and reloads and edits offline after one visit. Every link on the docs pages leads somewhere.
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, normalize, resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { ready } from "./harness.ts";

const SITE = resolve("target/site");
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".wasm": "application/wasm",
  ".json": "application/json",
  ".otf": "font/otf",
  ".ttf": "font/ttf",
  ".png": "image/png",
  ".txt": "text/plain",
};
let server: Server;
let origin: string;
test.beforeAll(async () => {
  // a plain static host: files as they are, a folder's index.html, nothing else
  server = createServer(async (req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url ?? "/", "http://site").pathname));
    const file = join(SITE, path, path.endsWith("/") ? "index.html" : "");
    try {
      if (!file.startsWith(SITE)) throw new Error("outside");
      const body = await readFile(file);
      res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterAll(() => new Promise<void>((done) => server.close(() => done())));

/** Every request the page makes; each must be for this origin or a URL made inside the page. */
const requests = (page: Page) => {
  const seen: string[] = [];
  page.on("request", (r) => {
    seen.push(r.url());
  });
  return () => seen.filter((u) => !u.startsWith(`${origin}/`) && !/^(data|blob):/.test(u));
};
/** Renames the first layer from the Layers panel: one transaction through core in the tab. */
async function rename(page: Page, to: string) {
  const first = page.getByRole("tree", { name: "Layers" }).getByRole("treeitem").first();
  await first.dblclick();
  const field = page.getByRole("textbox", { name: "Layer name" });
  await field.fill(to);
  await field.press("Enter");
  await expect(page.getByRole("treeitem", { name: to })).toBeVisible();
}

test("the demo: an editable sample in under 3 s, an edit and its undo, and nothing sent elsewhere", async ({
  page,
}) => {
  test.skip(!!process.env.CI, "the 3 s is a laptop's GPU; CI's software WebGL is slower");
  const outside = requests(page);
  const began = Date.now();
  await page.goto(`${origin}/demo/`);
  await page.waitForFunction(ready);
  await expect(page.getByRole("tree", { name: "Layers" }).getByRole("treeitem").first()).toBeVisible();
  const ms = Date.now() - began;
  console.log(`demo: the landing sample editable after ${ms} ms`);
  expect(ms).toBeLessThan(3000);
  await expect(page.getByRole("status")).toHaveText("Kept in this tab only, not saved");
  await expect(page.getByLabel("Agent lane")).toContainText("Agents, approvals and images need Klein");

  const name =
    (await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem").first().textContent()) ?? "";
  await rename(page, "Renamed in the tab");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByRole("treeitem", { name: "Renamed in the tab" })).toHaveCount(0);
  await expect(page.getByRole("tree", { name: "Layers" }).getByRole("treeitem").first()).toHaveText(name);
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(page.getByRole("treeitem", { name: "Renamed in the tab" })).toBeVisible();
  expect(outside()).toEqual([]);
});

test("the demo exports a scene in this browser with WebCodecs", async ({ page }) => {
  test.skip(!!process.env.CI, "paints every frame with WebGL; CI's software WebGL takes minutes");
  test.setTimeout(180_000);
  const outside = requests(page);
  await page.goto(`${origin}/demo/?sample=launch-kit`);
  await page.waitForFunction(ready);
  // one second at 30 fps, the 3D device on its stage
  await page
    .getByRole("navigation", { name: "Pages" })
    .getByRole("button", { name: /Hero shot/ })
    .click();
  await page.waitForFunction(() => window.__klein.scene !== null);
  await page.getByRole("button", { name: "Export" }).click();
  const dialog = page.getByRole("dialog", { name: "Export video" });
  // no daemon: the browser is the only encoder offered
  await expect(dialog.getByRole("radio", { name: "This computer" })).toHaveCount(0);
  await dialog.getByLabel("Size").selectOption({ label: "800 × 600" }); // half size: enough to show it encodes
  const download = page.waitForEvent("download", { timeout: 170_000 });
  await dialog.getByRole("button", { name: "Export", exact: true }).click();
  const file = await download;
  const bytes = await readFile((await file.path()) ?? "");
  expect(bytes.subarray(4, 8).toString("latin1")).toBe("ftyp"); // an MP4
  await expect(dialog.getByRole("status")).toContainText("(downloaded)");
  const encoder = /(\w+), WebCodecs/.exec((await dialog.textContent()) ?? "")?.[1];
  console.log(`demo: ${file.suggestedFilename()}, ${bytes.length} bytes, encoded ${encoder} with WebCodecs`);
  expect(encoder).toBeTruthy();
  expect(outside()).toEqual([]);
});

test("after one visit the demo reloads and edits with no network", async ({ page, context }) => {
  test.skip(!!process.env.CI, "draws with WebGL; CI's software WebGL is slow to start twice");
  await page.goto(`${origin}/demo/`);
  await page.waitForFunction(ready);
  // installed: every file of the build is kept
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await context.setOffline(true);
  await page.reload();
  await page.waitForFunction(ready);
  expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true); // served by the worker
  await rename(page, "Renamed offline");
  await page.goto(`${origin}/demo/?sample=mobile-app`); // another sample, never opened online
  await page.waitForFunction(ready);
  await expect(page.getByRole("status")).toHaveText("Kept in this tab only, not saved");
  await context.setOffline(false);
});

test("every link on the docs pages leads to a page, a file or a heading that is there", async ({
  page,
  request,
}) => {
  const queue = [`${origin}/`];
  const seen = new Set<string>();
  const broken: string[] = [];
  const ids = new Map<string, Set<string>>();
  for (let url = queue.shift(); url; url = queue.shift()) {
    if (seen.has(url)) continue;
    seen.add(url);
    await page.goto(url);
    ids.set(url, new Set(await page.locator("[id]").evaluateAll((els) => els.map((e) => e.id))));
    const links = await page
      .locator("a[href], img[src], link[href]")
      .evaluateAll((els) => els.map((e) => (e as HTMLAnchorElement).href || (e as HTMLImageElement).src));
    for (const link of links) {
      const u = new URL(link);
      if (u.origin !== origin) {
        if (!/^(https?|mailto):$/.test(u.protocol)) broken.push(`${url}: ${link} (not a web or mail link)`);
        continue;
      }
      const target = `${u.origin}${u.pathname}`;
      if (u.hash) {
        // checked once every page has been read
        queue.push(target);
        broken.push(`?${target}#${decodeURIComponent(u.hash.slice(1))} from ${url}`);
      }
      if (u.pathname.startsWith("/demo/")) continue; // the demo is tested above
      if (u.pathname.endsWith(".html") || u.pathname.endsWith("/")) queue.push(target);
      else if (!(await request.get(target)).ok()) broken.push(`${url}: ${link}`);
    }
    if (!(await page.title())) broken.push(`${url}: no title`);
  }
  const left = broken.filter((b) => {
    if (!b.startsWith("?")) return true;
    const [, target, id] = /^\?(.*?)#(.*) from /.exec(b) ?? [];
    return !ids.get(target ?? "")?.has(id ?? "");
  });
  expect(seen.size).toBeGreaterThan(10);
  expect(left).toEqual([]);
});
