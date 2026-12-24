// What a person sees of an agent at work: its cursor, what it makes building in, and their own view left alone.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Klein, ready, startKlein } from "./harness.ts";

let klein: Klein;
let problems: string[];
test.beforeEach(async ({ page }) => {
  klein = await startKlein("fixtures/hello.klein");
  problems = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(String(e)));
});
test.afterEach(async () => {
  await klein.stop();
  expect(problems).toEqual([]);
});
/** What axe finds on the whole page, short enough to read in a failure. */
const axe = async (page: Page) =>
  (await new AxeBuilder({ page }).analyze()).violations.map(
    (v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).join("; ")})`,
  );
/** Where a layer is, in CSS pixels of the canvas, and whether all of it is in sight. */
const inSight = (page: Page, id: string) =>
  page.evaluate((id) => {
    const r = window.__klein.screenRect(id);
    const c = document.querySelector("canvas")?.getBoundingClientRect();
    return !!r && !!c && r.x >= 0 && r.y >= 0 && r.x + r.w <= c.width && r.y + r.h <= c.height;
  }, id);

const DOC = "hello.klein";
const solid = (color: string) => [{ kind: "solid", color }];
/** A card with a line of text in it, as one transaction's ops: three layers, placed by hand. */
const card = (name: string, y: number) => [
  {
    op: "create",
    ref: "$c",
    kind: "frame",
    name,
    at: { parent: "p1" },
    props: { x: 480, y, w: 300, h: 160, radius: 16, fills: solid("#14113AFF") },
  },
  {
    op: "create",
    kind: "text",
    name: "Title",
    at: { parent: "$c" },
    props: { x: 24, y: 24, content: "Tonight", size: 28, fills: solid("#F5F1E8FF") },
  },
  {
    op: "create",
    ref: "$b",
    kind: "rect",
    name: "Button",
    at: { parent: "$c" },
    props: { x: 24, y: 96, w: 120, h: 40, radius: 20, fills: solid("#5B3FD0FF") },
  },
];
async function show(page: Page, agent: Awaited<ReturnType<Klein["agent"]>>) {
  await page.goto(await agent.open(DOC));
  await page.waitForFunction(ready);
}
/**
 * Watches the canvas frame by frame, in the page, until `frames` frames have passed with nothing building in
 * after something did (or, where nothing ever does, for `frames` frames). The test's own round trips to the
 * browser are too slow to see a build-in that lasts half a second.
 */
const watch = (page: Page, frames = 30) =>
  page.evaluate(
    (frames) =>
      new Promise<{ built: number; most: number; firstSeen: boolean; views: string[] }>((done) => {
        const from = window.__klein.assembled;
        const layers = window.__klein.layers;
        const views = new Set<string>();
        let most = 0;
        let quiet = 0;
        let firstSeen = false;
        let began = false;
        const fill = window.__klein.fill("n_card");
        const look = () => {
          const k = window.__klein;
          // the first frame in which something new is on the page at all: is it already whole?
          if (!began && k.layers > layers) {
            began = true;
            firstSeen = k.building === 0;
          }
          most = Math.max(most, k.building);
          views.add(JSON.stringify(k.view));
          quiet = k.building === 0 && k.highlighted.length === 0 && (most > 0 || began) ? quiet + 1 : 0;
          if (!began && most === 0 && k.fill("n_card") !== fill) began = true; // a change, not a new layer
          if (quiet >= frames) return done({ built: k.assembled - from, most, firstSeen, views: [...views] });
          requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      }),
    frames,
  );
const canvasShot = async (page: Page) => {
  await page.mouse.move(700, 800); // off everything: no hover in the picture
  await page.waitForFunction(() => window.__klein.settled);
  return page.locator("canvas").first().screenshot();
};

test("what an agent makes builds in part by part, then is exactly the picture a fresh tab draws", async ({
  page,
}) => {
  const agent = await klein.agent();
  await show(page, agent);
  const seen = watch(page);
  await agent.apply(DOC, "Add card", card("Card", 0));
  const { built, most } = await seen;
  expect(most).toBe(1); // one top-level layer was building in
  expect(built).toBeGreaterThan(3); // and its parts were drawn part of the way, over several frames
  expect(await page.evaluate(() => window.__klein.building)).toBe(0);
  // the cursor is an element over the canvas: out of the picture, the canvas is compared with a fresh load
  await page.locator(".ed-cursors").evaluate((el: HTMLElement) => {
    el.hidden = true;
  });
  // the view was not moved for the card: fitted now, as a fresh tab fits what it opens
  await page.getByRole("button", { name: /View, zoom/ }).click();
  await page.getByRole("menuitem", { name: "Zoom to fit" }).click();
  await page.waitForTimeout(1500); // the spring to the fit has ended on its target
  const settled = await canvasShot(page);
  await page.reload();
  await page.waitForFunction(ready);
  expect(await page.evaluate(() => window.__klein.assembled)).toBe(0); // nothing builds in on a load
  expect((await canvasShot(page)).equals(settled)).toBe(true);
});

test("what an agent changes is wiped over, and ends as the change", async ({ page }) => {
  const agent = await klein.agent();
  await show(page, agent);
  const seen = watch(page);
  await agent.apply(DOC, "Colour the card", [
    { op: "set", id: "n_card", props: { fills: solid("#FFB54AFF") } },
  ]);
  expect((await seen).most).toBe(1);
  expect(await page.evaluate(() => window.__klein.fill("n_card"))).toBe("#FFB54AFF");
});

test("with reduced motion the whole change is there in its first frame, and the cursor still says who and what", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const agent = await klein.agent();
  await show(page, agent);
  const seen = watch(page, 10);
  const made = await agent.apply(DOC, "Add card", card("Card", 0));
  expect(await seen).toMatchObject({ built: 0, most: 0, firstSeen: true });
  const [cursor] = await page.evaluate(() => window.__klein.cursors);
  expect(cursor).toMatchObject({ name: "Claude Code", said: "applied changes", shown: true, busy: false });
  // it is where the last thing made ends, not gliding there
  const button = await page.evaluate((id) => window.__klein.screenRect(id), String(made.refs.$b));
  if (!button || !cursor) throw new Error("no button or no cursor");
  expect(cursor.x).toBeCloseTo(button.x + button.w, 0);
  expect(cursor.y).toBeCloseTo(button.y + button.h, 0);
});

test("the person's view is never moved once they have moved it, and their own edits build nothing in", async ({
  page,
}) => {
  const agent = await klein.agent();
  await show(page, agent);
  // the person pans: the view is theirs
  await page.locator("canvas").first().focus();
  await page.keyboard.press("ArrowRight");
  const mine = await page.evaluate(() => JSON.stringify(window.__klein.view));
  const seen = watch(page);
  await agent.apply(DOC, "Add card", card("Farther", 9000)); // out of sight, and it stays there
  await agent.apply(DOC, "Add card", card("Between", 300));
  const { views, built } = await seen;
  expect(views).toEqual([mine]);
  expect(built).toBeGreaterThan(0); // what is in sight built in all the same
  // the person's own change is simply there
  const drawn = await page.evaluate(() => window.__klein.assembled);
  await page.getByRole("treeitem", { name: "Home" }).press("ArrowRight");
  await page.getByRole("treeitem", { name: "Card", exact: true }).press("Space");
  await page.locator("canvas").first().press("Shift+ArrowDown");
  await expect.poll(() => page.evaluate(() => window.__klein.screenRect("n_card")?.y)).toBeGreaterThan(0);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => [window.__klein.assembled, window.__klein.building])).toEqual([drawn, 0]);
  // and by taking the canvas they have waved the agent's resting cursor aside
  expect((await page.evaluate(() => window.__klein.cursors)).map((c) => c.shown)).toEqual([false]);
  await expect(page.locator(".ed-cursor.is-shown")).toHaveCount(0);
});

test("each agent's cursor is in its own tint and says what it is doing; the top bar says the same in words", async ({
  page,
}) => {
  const claude = await klein.agent("claude-code");
  const codex = await klein.agent("codex");
  await show(page, claude);
  // an agent that has only read so far is already there
  await claude.call("klein_get_outline", { doc: DOC });
  const first = page.locator(".ed-cursor.is-shown");
  await expect(first).toHaveText("Claude Coderead the outline");
  await expect(page.locator(".ed-top")).toContainText("Claude Code");
  await expect(page.locator(".ed-top")).toContainText("read the outline");
  await expect(page.locator(".ed-cursors")).toHaveAttribute("aria-hidden", "true");
  await codex.apply(DOC, "Add card", card("Card", 0));
  await expect(page.locator(".ed-cursor.is-shown")).toHaveCount(2);
  const tints = await page
    .locator(".ed-cursor svg")
    .evaluateAll((list) => list.map((el) => getComputedStyle(el).fill));
  expect(new Set(tints).size).toBe(2);
  // a screen reader hears that agents are at work, once
  await expect(page.locator(".ed-top [aria-live]").last()).toHaveText(/working on this document/);
  // an agent that leaves takes its cursor with it
  await klein.leave(codex);
  await expect(page.locator(".ed-cursor")).toHaveCount(1);
});

test("stepping through the lane while looking back replays each step", async ({ page }) => {
  const agent = await klein.agent();
  await show(page, agent);
  await agent.apply(DOC, "Add card", card("Card", 0));
  await agent.apply(DOC, "Add second card", card("Second", 200));
  await page.waitForFunction(() => window.__klein.building === 0);
  const lane = page.getByLabel("Agent lane");
  const banner = page.locator(".ed-peek");
  await lane.getByRole("button", { name: /Add second card/ }).press("b");
  await expect(banner).toContainText("before “Add second card”");
  await page.keyboard.press("ArrowLeft");
  await expect(banner).toContainText("before “Add card”");
  await expect(lane.getByRole("button", { name: /Add card/ })).toBeFocused();
  // forward again: the first card arrives as it did, then the second, and then it is now
  const drawn = await page.evaluate(() => window.__klein.assembled);
  await page.keyboard.press("ArrowRight");
  await expect(banner).toContainText("before “Add second card”");
  await expect.poll(() => page.evaluate(() => window.__klein.assembled)).toBeGreaterThan(drawn);
  await page.keyboard.press("ArrowRight");
  await expect(banner).toBeHidden();
  await page.waitForFunction(() => window.__klein.building === 0);
  expect(await page.evaluate(() => window.__klein.layers)).toBe(9); // the three it began with and two cards of three
});

test("a refused call says so on the cursor and in the top bar, and is announced once", async ({ page }) => {
  const agent = await klein.agent();
  await show(page, agent);
  await agent.apply(DOC, "Add card", card("Card", 0));
  const tag = page.locator(".ed-cursor.is-shown");
  await expect(tag).toHaveText("Claude Codeapplied changes");
  // heard from the moment the refusal lands: each thing the live region is given is kept
  await page.evaluate(() => {
    const said: string[] = [];
    Object.assign(window, { said });
    const region = document.querySelector(".ed-top .k-agent ~ [aria-live]");
    if (region)
      new MutationObserver(() => said.push(region.textContent ?? "")).observe(region, {
        childList: true,
        characterData: true,
        subtree: true,
      });
  });
  const refused = await agent.raw("klein_apply", {
    doc: DOC,
    label: "Colour a layer that is not there",
    ops: [{ op: "set", id: "n_nobody", props: { opacity: 0.5 } }],
  });
  expect(refused.isError).toBe(true);
  await expect(tag).toHaveText("Claude Codewas refused");
  const status = page.locator(".ed-top .k-agent");
  await expect(status).toHaveText("CCClaude Codewas refused");
  await expect(page.locator(".ed-top")).not.toContainText("applied changes");
  // the reason is the agent's to read: nothing of it is on the page
  await expect(page.locator("body")).not.toContainText("n_nobody");
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as unknown as { said: string[] }).said)).toEqual([
    "Claude Code was refused",
  ]);
  expect(await axe(page)).toEqual([]);
  // the next call that goes through is said as itself again
  await agent.call("klein_get_outline", { doc: DOC });
  await expect(status).toHaveText("CCClaude Coderead the outline");
});

test("the cursor is only on the page the agent works on; another page is marked in the Pages list", async ({
  page,
}) => {
  const agent = await klein.agent();
  await show(page, agent);
  const made = await agent.apply(DOC, "A second page", [
    { op: "create", ref: "$p", kind: "page", name: "Second", at: { parent: "doc" } },
    {
      op: "create",
      ref: "$r",
      kind: "rect",
      name: "Far away",
      at: { parent: "$p" },
      props: { x: 0, y: 0, w: 200, h: 120, fills: solid("#5B3FD0FF") },
    },
  ]);
  // the person is on Screens, the agent on Second: no cursor here, and the top bar still says what it did
  const pages = page.getByRole("navigation", { name: "Pages" });
  const dot = pages.getByRole("img", { name: "Claude Code is working here" });
  await expect(dot).toHaveCount(1);
  await expect(pages.getByRole("button", { name: /Second/ }).getByRole("img")).toHaveCount(1);
  await expect(page.locator(".ed-cursor.is-shown")).toHaveCount(0);
  await expect(page.locator(".ed-marker:visible")).toHaveCount(0);
  await expect(page.locator(".ed-top .k-agent")).toContainText("applied changes");
  // the dot is the agent's rose, not the person's ultramarine
  const [r, g, b] = (await dot.evaluate((el) => getComputedStyle(el).backgroundColor)).match(/\d+/g) ?? [];
  expect(Number(r)).toBeGreaterThan(Number(b));
  expect(Number(r)).toBeGreaterThan(Number(g));
  expect(await axe(page)).toEqual([]);
  // a call that names a layer of the page shown brings the cursor here, and the mark goes
  await agent.call("klein_get_nodes", { doc: DOC, ids: ["n_card"] });
  await expect(page.locator(".ed-cursor.is-shown")).toHaveText("Claude Coderead layers");
  await expect(dot).toHaveCount(0);
  // back on the other page, it is drawn there: beside what it made, for whoever goes to look
  await agent.apply(DOC, "Recolour", [{ op: "set", id: made.refs.$r, props: { opacity: 0.9 } }]);
  await expect(dot).toHaveCount(1);
  await expect(page.locator(".ed-cursor.is-shown")).toHaveCount(0);
  await pages.getByRole("button", { name: /Second/ }).click();
  await expect(page.locator(".ed-cursor.is-shown")).toHaveCount(1);
  await expect(dot).toHaveCount(0);
  await page.waitForFunction(() => window.__klein.settled);
  const [cursor] = await page.evaluate(() => window.__klein.cursors);
  const rect = await page.evaluate((id) => window.__klein.screenRect(id), String(made.refs.$r));
  if (!cursor || !rect) throw new Error("no cursor or no layer");
  expect(cursor.x).toBeCloseTo(rect.x + rect.w, 0);
  expect(cursor.y).toBeCloseTo(rect.y + rect.h, 0);
});

test("an agent's change never moves the view; a marker at the edge goes to where it works", async ({
  page,
}) => {
  const agent = await klein.agent();
  await show(page, agent);
  // the view has not been touched, and it still is not the agent's to move
  const before = await page.evaluate(() => JSON.stringify(window.__klein.view));
  const seen = watch(page);
  const made = await agent.apply(DOC, "Add card", card("Far", 3000));
  expect((await seen).views).toEqual([before]);
  expect(await inSight(page, String(made.refs.$c))).toBe(false);
  // its monogram waits at the nearest edge: the card is below, so that is the bottom
  const marker = page.getByRole("button", { name: "Claude Code is working out of view. Go there" });
  await expect(marker).toBeVisible();
  await expect(marker.locator("[aria-hidden]")).toHaveText("CC");
  const [box, canvas] = [await marker.boundingBox(), await page.locator("canvas").first().boundingBox()];
  if (!box || !canvas) throw new Error("no marker");
  expect(canvas.y + canvas.height - (box.y + box.height)).toBeLessThan(24);
  expect(box.y + box.height).toBeLessThanOrEqual(canvas.y + canvas.height);
  expect(await axe(page)).toEqual([]);
  // Enter on it goes there: the card is in sight, the marker has gone, and the focus is on the canvas
  await marker.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => inSight(page, String(made.refs.$c))).toBe(true);
  await expect(marker).toBeHidden();
  await expect(page.locator("canvas").first()).toBeFocused();
  await expect(page.locator(".ed-cursor.is-shown")).toBeInViewport();
  // the next change out of sight: a click on the marker does the same
  const next = await agent.apply(DOC, "Add card", card("Farther", 9000));
  await marker.click();
  await expect.poll(() => inSight(page, String(next.refs.$c))).toBe(true);
  // and so does the lane chip's "Show what it changed", which also selects it
  expect(await inSight(page, String(made.refs.$c))).toBe(false);
  await page
    .getByLabel("Agent lane")
    .getByRole("button", { name: /Add card/ })
    .first()
    .click();
  await page.getByRole("menuitem", { name: "Show what it changed" }).click();
  await expect.poll(() => inSight(page, String(made.refs.$c))).toBe(true);
});

test("an export shows how far it has come, the same on the cursor and in the top bar, in mono numerals", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const agent = await klein.agent();
  await show(page, agent);
  const { $scene } = (
    await agent.apply(DOC, "A long scene", [
      {
        op: "create",
        ref: "$scene",
        kind: "scene",
        name: "Film",
        at: { parent: "doc" },
        props: { w: 960, h: 540, duration: 30, fps: 60, background: "#14113A" },
      },
      {
        op: "create",
        ref: "$dot",
        kind: "rect",
        name: "Dot",
        at: { parent: "$scene" },
        props: { x: 0, y: 250, w: 40, h: 40, fills: solid("#F5F1E8FF") },
      },
      {
        op: "create",
        kind: "block",
        at: { parent: "$scene" },
        props: { target: "$dot", prop: "x", from: 0, to: 920, t0: 0, t1: 30, ease: "linear" },
      },
    ])
  ).refs as { $scene: string };
  await page.getByRole("navigation", { name: "Pages" }).getByRole("button", { name: /Film/ }).click();
  await page.waitForFunction(() => window.__klein.scene !== null);
  const started = await agent.call("klein_export", {
    doc: DOC,
    target: $scene,
    format: "mp4",
    save_as: "film.mp4",
  });
  // the call has ended and the agent says nothing: the export is what is going on
  const status = page.locator(".ed-top .k-agent");
  const progress = /^exporting, (\d+) of 1800 frames$/;
  await expect(status.locator(".c-3")).toHaveText(progress);
  const tag = page.locator(".ed-cursor.is-shown");
  await expect(tag.locator(".said")).toHaveText(progress);
  await expect(tag).toHaveClass(/is-busy/);
  // it climbs, and what the two say never differs in a frame
  const first = Number((await status.locator(".c-3").innerText()).match(progress)?.[1]);
  const watched = await page.evaluate(
    () =>
      new Promise<{ differed: string[]; seen: string[] }>((done) => {
        const differed: string[] = [];
        const seen = new Set<string>();
        const began = performance.now();
        const look = () => {
          const bar = document.querySelector(".ed-top .k-agent .c-3")?.textContent ?? "";
          const cursor = document.querySelector(".ed-cursor.is-shown .said")?.textContent ?? "";
          if (bar !== cursor) differed.push(`${bar} | ${cursor}`);
          seen.add(bar);
          if (performance.now() - began > 1500) return done({ differed, seen: [...seen] });
          requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      }),
  );
  expect(watched.differed).toEqual([]);
  // no more than four a second were told, and at least a few arrived
  expect(watched.seen.length).toBeGreaterThan(2);
  expect(watched.seen.length).toBeLessThanOrEqual(8);
  const later = Number((await status.locator(".c-3").innerText()).match(progress)?.[1]);
  expect(later).toBeGreaterThan(first);
  // the numbers are in the mono face in both places
  for (const where of [status.locator(".c-3"), tag.locator(".said")]) {
    await expect(where.locator(".mono")).toHaveCount(2);
    // read in one step: the count is drawn again with every frame told
    const face = await where.evaluate((el) => {
      const n = el.querySelector(".mono");
      return n ? getComputedStyle(n).fontFamily : "";
    });
    expect(face).toMatch(/mono/i);
  }
  expect(await axe(page)).toEqual([]);
  // while the agent waits for it, the same is said; when it is over, the progress has gone
  const waiting = agent.call("klein_job", { id: started.job, wait_seconds: 1 });
  await expect(status.locator(".c-3")).toHaveText(progress);
  await waiting;
  await agent.call("klein_job", { id: started.job, cancel: true });
  await expect(status.locator(".c-3")).not.toHaveText(progress);
  await expect(tag).not.toHaveClass(/is-busy/);
});

test("the top bar and the cursor say the same thing in every frame of a stretch of work", async ({
  page,
}) => {
  const agent = await klein.agent();
  await show(page, agent);
  await agent.call("klein_get_outline", { doc: DOC });
  await expect(page.locator(".ed-cursor.is-shown")).toHaveCount(1);
  const watched = page.evaluate(
    () =>
      new Promise<{ differed: string[]; seen: string[] }>((done) => {
        const differed: string[] = [];
        const seen = new Set<string>();
        const began = performance.now();
        const look = () => {
          const bar = document.querySelector(".ed-top .k-agent .c-3")?.textContent ?? "";
          const cursor = document.querySelector(".ed-cursor.is-shown .said")?.textContent ?? "";
          if (bar !== cursor) differed.push(`${bar} | ${cursor}`);
          seen.add(bar);
          if (performance.now() - began > 2500) return done({ differed, seen: [...seen] });
          requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      }),
  );
  await agent.apply(DOC, "Add card", card("Card", 0));
  await page.waitForTimeout(400); // the build-in runs on after the call has ended
  await agent.raw("klein_apply", { doc: DOC, label: "No", ops: [{ op: "delete", id: "n_nobody" }] });
  await page.waitForTimeout(200);
  await agent.call("klein_check", { doc: DOC, target: "p1" });
  const { differed, seen } = await watched;
  expect(differed).toEqual([]);
  // the top bar never falls back to a word the cursor does not say
  expect(seen).not.toContain("working");
  expect(seen).toContain("applied changes");
  expect(seen).toContain("was refused");
  expect(seen).toContain("checked the design");
});

test("after the daemon stops, the tab says to open the document again and promises no reconnect", async ({
  page,
}) => {
  const agent = await klein.agent();
  await show(page, agent);
  await expect(page.locator(".ed-top [role=status]")).toHaveText("Saved to hello.klein");
  const { pid } = JSON.parse(readFileSync(join(klein.run, "daemon.json"), "utf8"));
  const stopped = Date.now();
  process.kill(pid, "SIGTERM");
  const notice = page.locator(".ed-notice");
  // at first it is only out of reach, and the tab tries again
  await expect(notice).toHaveText("Klein is not answering. Trying again.");
  await expect(notice).toHaveText("Klein stopped. Run klein open again.", { timeout: 8000 });
  const took = Date.now() - stopped;
  expect(took).toBeGreaterThan(4000);
  expect(took).toBeLessThan(7500);
  await expect(page.locator(".ed-top [role=status]")).toHaveText("Klein stopped");
  await expect(page.locator("body")).not.toContainText(/reconnect/i);
  // and it goes on saying so
  await page.waitForTimeout(1500);
  await expect(notice).toHaveText("Klein stopped. Run klein open again.");
  expect(await axe(page)).toEqual([]);
  // Chrome logs each try that is refused: those are the daemon being gone, not the editor failing. The tab goes
  // first, as it tries on, and a try after the filter would be counted
  await page.close();
  problems = problems.filter((p) => !/WebSocket|ERR_CONNECTION_REFUSED/.test(p));
});

test("with reduced motion every state is there and nothing moves", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const agent = await klein.agent();
  await show(page, agent);
  const before = await page.evaluate(() => JSON.stringify(window.__klein.view));
  const made = await agent.apply(DOC, "Add card", card("Far", 3000));
  expect(await page.evaluate(() => JSON.stringify(window.__klein.view))).toBe(before);
  // the marker is there, and going there is one jump: the view is never anywhere between
  const marker = page.getByRole("button", { name: "Claude Code is working out of view. Go there" });
  await expect(marker).toBeVisible();
  const views = page.evaluate(
    () =>
      new Promise<string[]>((done) => {
        const views = new Set<string>();
        let n = 0;
        const look = () => {
          views.add(JSON.stringify(window.__klein.view));
          if (++n > 40) return done([...views]);
          requestAnimationFrame(look);
        };
        look();
      }),
  );
  await marker.press("Enter");
  expect((await views).length).toBeLessThanOrEqual(2);
  expect(await inSight(page, String(made.refs.$c))).toBe(true);
  // a refusal reads the same, and a call in flight has its dots, which stand still
  await agent.raw("klein_apply", { doc: DOC, label: "No", ops: [{ op: "delete", id: "n_nobody" }] });
  const tag = page.locator(".ed-cursor.is-shown");
  await expect(tag).toHaveText("Claude Codewas refused");
  await expect(page.locator(".ed-top .k-agent")).toContainText("was refused");
  expect(await tag.evaluate((el) => getComputedStyle(el).transitionDuration)).toBe("0s");
  expect(await tag.locator(".tag").evaluate((el) => getComputedStyle(el, "::after").animationName)).toBe(
    "none",
  );
});
