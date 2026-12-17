// The browser's side of the editor server's rules. packages/host/test/editor.test.ts holds the same rules
// request by request; here a real Chrome, with the person's session cookie in it, tries to break them.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { chromium, expect, test } from "@playwright/test";
import { type Klein, ready, startKlein } from "./harness.ts";

let klein: Klein;
let other: Server;
test.beforeEach(async () => {
  klein = await startKlein("fixtures/hello.klein");
  // another program's page on this machine: same host, another port, so another origin (and the same site)
  other = createServer((_req, res) =>
    res.writeHead(200, { "Content-Type": "text/html" }).end("<title>other</title>"),
  );
  await new Promise<void>((done) => other.listen(0, "127.0.0.1", done));
});
test.afterEach(async () => {
  await klein.stop();
  await new Promise((done) => other.close(done));
});

/** Tries, from whatever page this runs in, to open the editor's socket and to read from its server. */
const attack = async ({ origin, key }: { origin: string; key: string }) => {
  const socket = await new Promise<string>((done) => {
    const ws = new WebSocket(`${origin.replace("http", "ws")}/ws?doc=${key}`);
    let opened = false;
    ws.onopen = () => {
      opened = true;
    };
    ws.onmessage = () => done("message");
    ws.onerror = () => done("refused");
    setTimeout(() => done(opened ? "open" : "timeout"), 3000);
  });
  const read = await fetch(`${origin}/?doc=${key}`, { credentials: "include" }).then(
    (r) => `status ${r.status}`,
    () => "blocked",
  );
  // no-cors: the request is sent with the cookie; the server must still refuse it, and the browser must not
  // hand over even an opaque answer (Cross-Origin-Resource-Policy)
  const blind = await fetch(`${origin}/?doc=${key}`, { credentials: "include", mode: "no-cors" }).then(
    (r) => r.type,
    () => "blocked",
  );
  return { socket, read, blind };
};

test("a page from another origin cannot connect, even with the person signed in", async ({
  page,
  context,
}) => {
  const agent = await klein.agent();
  await page.goto(await agent.open("hello.klein"));
  await page.waitForFunction(ready);
  const origin = new URL(page.url()).origin;
  const key = new URL(page.url()).searchParams.get("doc") as string;
  const cookies = await context.cookies(origin);
  expect(cookies).toMatchObject([{ name: "klein_session", httpOnly: true, sameSite: "Strict" }]);
  expect(await page.evaluate(() => document.cookie)).toBe(""); // script cannot read the session

  // the editor's own page may do all three
  expect(await page.evaluate(attack, { origin, key })).toEqual({
    socket: "message",
    read: "status 200",
    blind: "basic",
  });

  // the other origin, in the same browser with the same cookie jar, may do none
  const evil = await context.newPage();
  await evil.goto(`http://127.0.0.1:${(other.address() as AddressInfo).port}/`);
  expect(await evil.evaluate(attack, { origin, key })).toEqual({
    socket: "refused",
    read: "blocked",
    blind: "blocked",
  });
  // nor may it put the editor in a frame
  await evil.setContent(`<iframe src="${origin}/?doc=${key}"></iframe>`);
  await evil.waitForTimeout(500);
  const framed = evil.frames().find((f) => f !== evil.mainFrame());
  expect(await framed?.evaluate(() => !!window.__klein).catch(() => false)).toBe(false);
});

test("a forged Host is rejected: a name that resolves to this machine is not this machine", async () => {
  const agent = await klein.agent();
  const url = new URL(await agent.open("hello.klein"));
  // DNS rebinding, staged: this Chrome resolves evil.test to 127.0.0.1, as an attacker's DNS would
  const browser = await chromium.launch({
    channel: "chrome",
    args: ["--host-resolver-rules=MAP evil.test 127.0.0.1"],
  });
  try {
    const page = await browser.newPage();
    const response = await page.goto(`http://evil.test:${url.port}/open${url.search}`);
    expect(response?.status()).toBe(421);
    expect(await response?.text()).not.toContain("<script");
    const socket = await page.evaluate(
      (port) =>
        new Promise<string>((done) => {
          const ws = new WebSocket(`ws://evil.test:${port}/ws?doc=0000000000000000`);
          ws.onopen = () => done("open");
          ws.onerror = () => done("refused");
        }),
      url.port,
    );
    expect(socket).toBe("refused");
    // the refused request did not use up the code: the person's own browser still gets in, once
    expect((await page.goto(url.href))?.status()).toBe(200);
    const again = await browser.newPage();
    expect((await again.goto(url.href))?.status()).toBe(401);
  } finally {
    await browser.close();
  }
});

test("the page's policy: no eval, no inline script, nothing from elsewhere", async ({ page }) => {
  const agent = await klein.agent();
  const response = await page.goto(await agent.open("hello.klein"));
  await page.waitForFunction(ready);
  const csp = response?.headers()["content-security-policy"] ?? "";
  expect(csp).toContain("default-src 'none'");
  expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).not.toMatch(/script-src[^;]*'unsafe-(inline|eval)'/);
  const tried = await page.evaluate(
    async (elsewhere) => {
      const out: Record<string, string> = {};
      // in a task of the page's own: code the test runner evaluates directly is exempt from the policy
      await new Promise((r) => setTimeout(r));
      try {
        // biome-ignore lint/security/noGlobalEval: the test is that the page refuses it
        out.eval = String(eval("1 + 1"));
      } catch {
        out.eval = "blocked";
      }
      const inline = document.createElement("script");
      inline.textContent = "window.__inline = true";
      document.body.append(inline);
      out.inline = (window as unknown as { __inline?: boolean }).__inline ? "ran" : "blocked";
      out.fetch = await fetch(elsewhere, { mode: "no-cors" }).then(
        () => "sent",
        () => "blocked",
      );
      out.image = await new Promise((done) => {
        const img = new Image();
        img.onload = () => done("loaded");
        img.onerror = () => done("blocked");
        img.src = `${elsewhere}/x.png`;
      });
      return out;
    },
    `http://127.0.0.1:${(other.address() as AddressInfo).port}`,
  );
  expect(tried).toEqual({ eval: "blocked", inline: "blocked", fetch: "blocked", image: "blocked" });
});
