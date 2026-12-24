// A guest let in by `klein share` (M20), in a real Chrome: the link comes from another site, as a chat or a mail
// would send it, and the guest's editor offers only what the daemon lets a guest do. packages/host/test/
// editor.test.ts holds the daemon's rules request by request.
import { type ChildProcess, spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import { type Browser, type BrowserContext, expect, type Page, test } from "@playwright/test";
import { selfSigned } from "../packages/host/test/tls.ts";
import { type Klein, ready, startKlein } from "./harness.ts";

const pem = selfSigned();
const doc = "hello.klein";
let klein: Klein;
let sharing: ChildProcess;
let link: string;
/** Another site's page with the link on it: 127.0.0.1 is not the guest listener's site, localhost. */
let elsewhere: Server;
let problems: string[];

test.skip(!pem, "openssl is not on PATH: no certificate to serve the guest with");
test.beforeEach(async () => {
  problems = [];
  klein = await startKlein(`fixtures/${doc}`);
  const agent = await klein.agent();
  // a scene, so the owner has an export to offer, and a branch, so they have branches
  await agent.apply(doc, "A scene", [
    {
      op: "create",
      kind: "scene",
      name: "Launch",
      at: { parent: "doc" },
      props: { w: 640, h: 360, duration: 1, fps: 30 },
    },
  ]);
  await agent.apply(doc, "Fork try", [{ op: "branch", name: "try" }]);
  writeFileSync(join(klein.run, "cert.pem"), pem?.cert ?? "");
  writeFileSync(join(klein.run, "key.pem"), pem?.key ?? "");
  sharing = spawn(
    process.execPath,
    [
      resolve("packages/mcp/src/cli.ts"),
      ...["share", doc, "--listen", "localhost", "--name", "Sam"],
      ...["--cert", join(klein.run, "cert.pem"), "--key", join(klein.run, "key.pem")],
    ],
    { cwd: klein.root, env: klein.env },
  );
  link = await new Promise<string>((done, fail) => {
    let out = "";
    sharing.stdout?.on("data", (d) => {
      out += d;
      const found = /https:\/\/\S+/.exec(out);
      if (found) done(found[0]);
    });
    sharing.on("exit", (code) => fail(new Error(`klein share exited ${code}`)));
  });
  elsewhere = createServer((_req, res) =>
    res.writeHead(200, { "Content-Type": "text/html" }).end(`<title>chat</title><a href="${link}">Join</a>`),
  );
  await new Promise<void>((done) => elsewhere.listen(0, "127.0.0.1", done));
});
test.afterEach(async () => {
  if (sharing.exitCode === null) sharing.kill();
  await klein.stop();
  await new Promise((done) => elsewhere.close(done));
  expect(problems).toEqual([]);
});

const watch = (page: Page) => {
  page.on("console", (m) => m.type() === "error" && problems.push(`${page.url()}: ${m.text()}`));
  page.on("pageerror", (e) => problems.push(String(e)));
  return page;
};
/** The guest's own browser: nobody's cookies, and the share's certificate, which no authority signed. */
const guestBrowser = (browser: Browser) => browser.newContext({ ignoreHTTPSErrors: true });
/** The guest follows the link from the other site's page; each navigation's path, and how it was sent. */
async function follow(context: BrowserContext) {
  const page = watch(await context.newPage());
  const sent: [string, string | null][] = [];
  page.on("request", (r) => {
    if (!r.isNavigationRequest()) return;
    // in the order sent; headers() leaves out the Fetch Metadata ones, which headerValue() reads
    const entry: [string, string | null] = [new URL(r.url()).pathname, null];
    sent.push(entry);
    void r.headerValue("sec-fetch-site").then((value) => {
      entry[1] = value;
    });
  });
  await page.goto(`http://127.0.0.1:${(elsewhere.address() as AddressInfo).port}/`);
  await page.getByRole("link", { name: "Join" }).click();
  return { page, sent };
}

test("a guest lands from a link on another site; the invite works once", async ({ browser }) => {
  const context = await guestBrowser(browser);
  const { page, sent } = await follow(context);
  await page.waitForFunction(ready);
  expect(new URL(page.url()).searchParams.get("guest")).toBe("1");
  await expect(page.getByRole("status").first()).toHaveText(`Saved to ${doc}`);
  // the other site's click is cross-site, which no Strict cookie rides: the join page, of the listener's own
  // origin, goes on to the editor, so that request is same-origin and carries the cookie (editor.ts, admit)
  expect(sent).toEqual([
    ["/", "none"],
    ["/join", "cross-site"],
    ["/", "same-origin"],
  ]);
  const cookies = await context.cookies(new URL(link).origin);
  expect(cookies).toMatchObject([
    { name: "__Host-klein_guest", httpOnly: true, secure: true, sameSite: "Strict", path: "/" },
  ]);
  expect(await page.evaluate(() => document.cookie)).toBe("");

  // the link again, from another browser: it worked once
  const later = await guestBrowser(browser);
  const again = await later.newPage();
  const answer = await again.goto(link);
  expect(answer?.status()).toBe(401);
  await expect(again.locator("body")).toContainText("An invite link works once");
  await later.close();
  await context.close();
});

test("a guest's editor draws and edits, and offers none of the owner's things", async ({ page, browser }) => {
  watch(page);
  const owner = page;
  await owner.goto(await (await klein.agent()).open(doc));
  await owner.waitForFunction(ready);
  const context = await guestBrowser(browser);
  const { page: guest } = await follow(context);
  await guest.waitForFunction(ready);

  // the guest draws a frame and nudges it; the owner sees both, made by the guest
  // a scene page adds the stage's own canvas once it loads: the editor's is the first
  const canvas = guest.locator("canvas").first();
  const box = await canvas.boundingBox();
  if (!box) throw new Error("no canvas");
  await canvas.focus();
  await guest.keyboard.press("f");
  await guest.mouse.move(box.x + 300, box.y + 200);
  await guest.mouse.down();
  await guest.mouse.move(box.x + 500, box.y + 340, { steps: 8 });
  await guest.mouse.up();
  const drawn = guest.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { selected: true });
  await expect(drawn).toHaveCount(1);
  const id = await drawn.getAttribute("data-id");
  await canvas.press("ArrowRight");
  const agent = await klein.agent();
  const theirs = async () =>
    (
      (await agent.call("klein_get_history", { doc })).entries as {
        label: string;
        actor: { kind: string; name: string };
      }[]
    ).flatMap((e) => (e.actor.name === "Sam" ? [e.label.replace(/ .*/, "")] : []));
  await expect.poll(theirs).toEqual(expect.arrayContaining(["Move"]));
  expect(await theirs()).toHaveLength(2);
  await expect(owner.locator(`[role="treeitem"][data-id="${id}"]`)).toHaveCount(1);

  // the owner's things: on the owner's page, and not on the guest's
  for (const [who, has] of [
    [owner, true],
    [guest, false],
  ] as const) {
    await expect(
      who.getByRole("toolbar", { name: "Tools" }).getByRole("button", { name: "Image" }),
    ).toHaveCount(has ? 1 : 0);
    await expect(who.getByRole("button", { name: /^Branches/ })).toHaveCount(has ? 1 : 0);
    await who.getByRole("button", { name: /View, zoom/ }).click();
    await expect(who.getByRole("menuitemcheckbox", { name: "Ask before destructive changes" })).toHaveCount(
      has ? 1 : 0,
    );
    await who.getByRole("menuitem", { name: "Settings…" }).click();
    const settings = who.getByRole("dialog", { name: "Settings" });
    await expect(settings.getByRole("textbox", { name: "Your name" })).toHaveCount(has ? 1 : 0);
    await who.keyboard.press("Escape");
    await expect(settings).toHaveCount(0);
    await who
      .getByRole("navigation", { name: "Pages" })
      .getByRole("button", { name: /Launch/ })
      .click();
    await expect(who.getByRole("region", { name: "Timeline" })).toBeVisible();
    await expect(who.getByRole("button", { name: "Export", exact: true })).toHaveCount(has ? 1 : 0);
    await who.locator("canvas").first().press("Control+k");
    const palette = who.getByRole("dialog", { name: "Command palette" });
    await palette.getByRole("combobox").fill("export");
    await expect(palette.getByRole("option", { name: /^Export…/ })).toHaveCount(has ? 1 : 0);
    await who.keyboard.press("Escape");
  }

  // Ctrl-C at the command: the guest is signed out, and told where a new link comes from
  sharing.kill("SIGINT");
  await expect(guest.getByRole("alert")).toContainText("Ask whoever shared the document for a new link");
  await context.close();
});
