// Two people on one document, each in a browser of their own. The editor server runs in the test, as a guest
// cannot be invited yet: each is signed in by `session()`.
import { cpSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Browser, expect, test } from "@playwright/test";
import { startEditorServer } from "../packages/host/src/editor.ts";
import { openWorkspace } from "../packages/host/src/workspace.ts";
import { ready } from "./harness.ts";

test("each sees where the other is, and nothing is drawn while neither moves", async ({ browser }) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "klein-e2e-peers-")));
  const file = join(dir, "hello.klein");
  cpSync("fixtures/hello.klein", file);
  const workspace = openWorkspace({ journalDir: join(dir, "journal") });
  const server = await startEditorServer({
    workspace,
    staticDir: resolve("apps/editor/dist"),
    configDir: join(dir, "config"),
  });
  const problems: string[] = [];
  const person = async (from: Browser, id: string, name: string, role: "owner" | "guest") => {
    const context = await from.newContext();
    const session = server.session(file, { kind: "user", id, name }, role);
    const url = new URL(server.link(file));
    await context.addCookies([{ name: "klein_session", value: session, domain: "127.0.0.1", path: "/" }]);
    const page = await context.newPage();
    page.on("pageerror", (e) => problems.push(String(e)));
    const key = (await (await fetch(url, { redirect: "manual" })).headers.get("location")) as string;
    await page.goto(`${url.origin}${key}`);
    await page.waitForFunction(ready);
    return { context, page };
  };
  try {
    const owner = await person(browser, "editor", "Owner", "owner");
    const sam = await person(browser, "guest:sam", "Sam", "guest");
    const peer = () => sam.page.evaluate(() => window.__klein.peers[0]);
    await expect(sam.page.getByRole("button", { name: "Go to Owner" })).toBeVisible();
    await expect(owner.page.getByRole("button", { name: "Go to Sam" })).toBeVisible();

    // the editor's canvas: one that draws on the CPU, when the GPU fails, is a second
    const box = await owner.page.locator("canvas").first().boundingBox();
    if (!box) throw new Error("no canvas");
    await owner.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await expect.poll(async () => (await peer())?.shown).toBe(true);
    // both windows are the same size, so the same page point is at the same place on both
    await expect.poll(async () => Math.abs(((await peer())?.x ?? 0) - box.width / 2)).toBeLessThan(2);
    await expect.poll(async () => Math.abs(((await peer())?.y ?? 0) - box.height / 2)).toBeLessThan(2);
    await owner.page.mouse.move(box.x - 5, box.y + box.height / 2);
    await expect.poll(async () => (await peer())?.shown).toBe(false);

    await sam.page.waitForTimeout(500);
    const painted = await sam.page.evaluate(() => window.__klein.paints.length);
    await sam.page.waitForTimeout(500);
    expect(await sam.page.evaluate(() => window.__klein.paints.length)).toBe(painted);

    const { session } = workspace.use(file);
    const made = session.apply({
      actor: { kind: "agent", id: "a1", name: "bot" },
      label: "Add a scene",
      ops: [
        {
          op: "create",
          kind: "scene",
          name: "Intro",
          at: { parent: session.doc.root },
          props: { duration: 20 },
        },
      ],
    });
    expect(made.ok).toBe(true);
    for (const { page } of [owner, sam]) await page.getByRole("button", { name: /Intro/ }).click();
    const head = sam.page.locator('[data-peer="editor"]');
    const at = () => head.evaluate((el) => Number(el.style.getPropertyValue("--p")));
    const play = owner.page.getByRole("button", { name: "Play", exact: true });
    await play.click();
    await expect.poll(at).toBeGreaterThan(0.05);
    // the owner's pointer moves as it plays: the head goes on from where it is, not from where play began
    const before = await at();
    await owner.page.mouse.move(box.x + 40, box.y + 40);
    await sam.page.waitForTimeout(200);
    expect(await at()).toBeGreaterThan(before);
    await owner.page.keyboard.press("Space");

    await owner.context.close();
    await expect(sam.page.getByRole("button", { name: "Go to Owner" })).toHaveCount(0);
    await sam.context.close();
    expect(problems).toEqual([]);
  } finally {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
