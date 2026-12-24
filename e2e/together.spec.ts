// Two people on one document at once (M20): the owner on loopback, and a guest let in by a real `klein share`
// over TLS. Each sees the other's cursor, each one's undo takes back only their own edit, and a change still on
// its way to the daemon stays on screen while the other person's lands. The times are measured on this machine,
// which runs both browsers, the daemon and the test, so one clock serves them all.
import { type Browser, type BrowserContext, expect, type Page, test } from "@playwright/test";
import { guestBrowser, pem, type Share, share } from "./guest.ts";
import { type Klein, ready, startKlein, stats } from "./harness.ts";

const doc = "hello.klein";
/** A page's notes, by the clock (`notes`). */
type Lab = {
  /** The pointer's moves over the page. */
  moves: { at: number; x: number; y: number }[];
  /** Each `peer` message with a pointer in it, when the editor heard it. */
  heard: { at: number; pointer: [number, number] }[];
  /** Whose each transaction was, in the order the editor heard them. */
  landed: string[];
  /** The guest's frames, from just before a nudge until two frames after its own change has landed. */
  frames?: Promise<Frames>;
};
/** `handles`: where the selection's handles are drawn; `right`: where the other square is, on screen. */
type Frame = { handles: string; right: number; landed: string[] };
type Frames = { before: Frame; frames: Frame[] };
/** Where the two squares are, in page units. */
type Places = { left: number[]; right: number[] };
declare global {
  interface Window {
    __lab: Lab;
  }
}

let klein: Klein;
let agent: Awaited<ReturnType<Klein["agent"]>>;
let shared: Share;
let guests: BrowserContext | undefined;
let problems: string[];
/** Two squares side by side on the page, made by the agent, for the two people to move. */
let squares: { left: string; right: string };

test.skip(!pem, "openssl is not on PATH: no certificate to serve the guest with");
test.beforeEach(async () => {
  problems = [];
  klein = await startKlein(`fixtures/${doc}`);
  agent = await klein.agent();
  const square = (ref: string, name: string, x: number) => ({
    op: "create",
    ref,
    kind: "rect",
    name,
    at: { parent: "p1" },
    props: { x, y: 100, w: 120, h: 120, fills: [{ kind: "solid", color: "#002FA7FF" }] },
  });
  const { refs } = await agent.apply(doc, "Two squares", [
    square("$left", "Left", 480),
    square("$right", "Right", 680),
  ]);
  squares = { left: refs.$left, right: refs.$right };
  shared = await share(klein, doc, "Sam");
});
test.afterEach(async () => {
  await guests?.close();
  await shared.stop();
  await klein.stop();
  expect(problems).toEqual([]);
});

const watch = (page: Page) => {
  page.on("console", (m) => m.type() === "error" && problems.push(`${page.url()}: ${m.text()}`));
  page.on("pageerror", (e) => problems.push(String(e)));
  return page;
};
/**
 * Every page `target` opens notes its pointer's moves and what its editor hears, by the clock. Its socket to the
 * daemon holds each message `lag` ms, a sent one before it goes and a received one before the editor hears it,
 * as a far network would.
 */
const notes = (target: Page | BrowserContext, lag = 0) =>
  target.addInitScript((lag: number) => {
    const lab: Lab = { moves: [], heard: [], landed: [] };
    window.__lab = lab;
    addEventListener(
      "pointermove",
      (e) => lab.moves.push({ at: Date.now(), x: e.clientX, y: e.clientY }),
      true,
    );
    const later = (go: () => void) => (lag ? setTimeout(go, lag) : go());
    const Native = WebSocket;
    window.WebSocket = class extends Native {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        let editor: ((e: MessageEvent) => void) | null = null;
        // the editor's own handler is called from here, so it hears each message once the lag is over
        Object.defineProperty(this, "onmessage", {
          get: () => editor,
          set: (fn) => {
            editor = fn;
          },
        });
        this.addEventListener("message", (e) =>
          later(() => {
            const at = Date.now();
            editor?.call(this, e);
            const m = JSON.parse(String(e.data));
            if (m.type === "peer" && m.peer.pointer) lab.heard.push({ at, pointer: m.peer.pointer });
            if (m.type === "tx") lab.landed.push(m.actor.id);
          }),
        );
      }
      send(data: Parameters<WebSocket["send"]>[0]) {
        if (!lag) return super.send(data);
        // one held as the socket closes is lost, as it would be on the way
        setTimeout(() => {
          if (this.readyState === Native.OPEN) super.send(data);
        }, lag);
      }
    };
  }, lag);

/**
 * The owner's tab, opened as their agent opens it, and the guest's, from the invite: each drawn and told of the
 * other. `lag`: what the guest's way to the daemon adds, each way.
 */
async function people(owner: Page, browser: Browser, lag = 0) {
  guests = await guestBrowser(browser);
  await notes(owner);
  await notes(guests, lag);
  await watch(owner).goto(await agent.open(doc));
  await owner.waitForFunction(ready);
  const guest = watch(await guests.newPage());
  await shared.follow(guest);
  await guest.waitForFunction(ready);
  await expect(guest.getByRole("button", { name: "Go to Owner" })).toBeVisible();
  await expect(owner.getByRole("button", { name: "Go to Sam" })).toBeVisible();
  return guest;
}

/** Selects a square as a person does, with a click where their tab draws it. */
async function pick(page: Page, id: string) {
  const box = await page.locator("canvas").first().boundingBox();
  const r = await page.evaluate((id) => window.__klein.screenRect(id), id);
  if (!box || !r) throw new Error(`${id} is not on the canvas`);
  await page.mouse.click(box.x + r.x + r.w / 2, box.y + r.y + r.h / 2);
  await expect(
    page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { selected: true }),
  ).toHaveAttribute("data-id", id);
}

/** The squares are here in the document, as an agent reads it, and on each page's canvas. */
async function shows(pages: Page[], want: Places) {
  await expect
    .poll(async () => {
      const { nodes } = (await agent.call("klein_get_nodes", {
        doc,
        ids: [squares.left, squares.right],
      })) as {
        nodes: { id: string; props: { x: number; y: number } }[];
      };
      const at = (id: string) => nodes.flatMap((n) => (n.id === id ? [n.props.x, n.props.y] : []));
      return { left: at(squares.left), right: at(squares.right) };
    })
    .toEqual(want);
  for (const page of pages)
    await expect
      .poll(() =>
        page.evaluate((ids) => {
          const k = window.__klein;
          const onPage = (v: number, from: number) => Math.round((v / k.view.zoom + from) * 100) / 100;
          const at = (id: string) => {
            const r = k.screenRect(id);
            return r ? [onPage(r.x, k.view.x), onPage(r.y, k.view.y)] : [];
          };
          return { left: at(ids.left), right: at(ids.right) };
        }, squares),
      )
      .toEqual(want);
}

/**
 * `from` moves its pointer to 20 points of the canvas in turn, each once `to` has heard of the one before: the
 * milliseconds from each pointermove in `from` to the `peer` message with that point in `to`. A tab tells of its
 * pointer at most 30 times a second and the daemon passes it on as often, so a move soon after the last waits
 * its turn, and the wait counts. Then `to` shows the cursor where the pointer stopped.
 */
async function cursor(from: Page, to: Page) {
  const box = await from.locator("canvas").first().boundingBox();
  if (!box) throw new Error("no canvas");
  const view = await from.evaluate(() => window.__klein.view);
  const point = (i: number): { x: number; y: number; page: [number, number] } => {
    const [x, y] = [Math.round(box.x + 240 + 16 * i), Math.round(box.y + 160 + 40 * (i % 3))];
    // the page point the tab tells of, which it rounds to two places
    return { x, y, page: [(x - box.x) / view.zoom + view.x, (y - box.y) / view.zoom + view.y] };
  };
  const heard: { x: number; y: number; at: number }[] = [];
  for (let i = 0; i < 20; i++) {
    const { x, y, page } = point(i);
    await from.mouse.move(x, y);
    const at = await to.waitForFunction(
      ([px, py]) =>
        window.__lab.heard.find(
          (h) => Math.abs(h.pointer[0] - px) < 0.05 && Math.abs(h.pointer[1] - py) < 0.05,
        )?.at ?? 0,
      page,
    );
    heard.push({ x, y, at: await at.jsonValue() });
  }
  const moves = await from.evaluate(() => window.__lab.moves);
  const ms = heard.map((h) => {
    const moved = moves.find((m) => m.x === h.x && m.y === h.y);
    if (!moved) throw new Error(`no pointermove at ${h.x}, ${h.y}`);
    return h.at - moved.at;
  });
  const seen = () =>
    to.evaluate(([x, y]) => {
      const k = window.__klein;
      const c = k.peers[0];
      const near =
        !!c && Math.hypot(c.x - (x - k.view.x) * k.view.zoom, c.y - (y - k.view.y) * k.view.zoom) < 2;
      return { shown: c?.shown, near };
    }, point(19).page);
  await expect.poll(seen).toEqual({ shown: true, near: true });
  return ms;
}

test("each sees the other's cursor within 150 ms", async ({ page: owner, browser }) => {
  const guest = await people(owner, browser);
  for (const [from, to, way] of [
    [owner, guest, "owner to guest"],
    [guest, owner, "guest to owner"],
  ] as const) {
    const ms = stats(await cursor(from, to));
    console.log(
      `cursor ${way}, from a pointer move to the other tab hearing it, ${ms.n} moves:`,
      `p50 ${ms.median} ms, p95 ${ms.p95} ms, max ${ms.max} ms`,
    );
    test.info().annotations.push({ type: `cursor-ms ${way}`, description: JSON.stringify(ms) });
    // this machine's budget; CI's two shared cores draw in software, so there it only has to be sane
    expect(ms.p95).toBeLessThan(process.env.CI ? 1000 : 150);
  }
});

test("each one's undo takes back only their own edit", async ({ page: owner, browser }) => {
  const guest = await people(owner, browser);
  // the guest moves first, so the newest change is the owner's when the guest undoes: one undo for both would
  // take that one back
  await pick(guest, squares.left);
  await guest.keyboard.press("Shift+ArrowRight");
  await shows([owner, guest], { left: [490, 100], right: [680, 100] });
  await pick(owner, squares.right);
  await owner.keyboard.press("Shift+ArrowDown");
  await shows([owner, guest], { left: [490, 100], right: [680, 110] });
  await guest.keyboard.press("Control+z");
  await shows([owner, guest], { left: [480, 100], right: [680, 110] });
  await owner.keyboard.press("Control+z");
  await shows([owner, guest], { left: [480, 100], right: [680, 100] });
  const { entries } = (await agent.call("klein_get_history", { doc })) as {
    entries: { label: string; actor: { kind: string; name: string } }[];
  };
  expect(
    entries
      .filter((e) => e.actor.kind === "user")
      .map((e) => `${e.actor.name}: ${e.label}`)
      .toReversed(),
  ).toEqual(["Sam: Move Left", "Owner: Move Right", "Sam: Undo: Move Left", "Owner: Undo: Move Right"]);
});

test("at 150 ms each way, the guest's edit in flight stays on screen while the owner's lands", async ({
  page: owner,
  browser,
}) => {
  const guest = await people(owner, browser, 150);
  await pick(guest, squares.left);
  await pick(owner, squares.right);
  await guest.evaluate((right) => {
    const k = window.__klein;
    const lab = window.__lab;
    const from = lab.landed.length;
    const frame = (): Frame => ({
      handles: k.handles.map((h) => `${h.x.toFixed(1)},${h.y.toFixed(1)}`).join(" "),
      right: k.screenRect(right)?.y ?? -1,
      landed: lab.landed.slice(from),
    });
    const before = frame();
    lab.frames = new Promise<Frames>((done) => {
      const frames: Frame[] = [];
      let after = 0;
      const look = () => {
        frames.push(frame());
        // two frames on from the guest's own change landing, so the frame drawn with it is in
        if (frames.at(-1)?.landed.some((a) => a !== "editor") && ++after > 2) return done({ before, frames });
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
  }, squares.right);
  await guest.keyboard.press("Shift+ArrowRight");
  // at once, so the owner's change lands while the guest's nudge is still on its way
  await owner.keyboard.press("Shift+ArrowDown");
  const run = await guest.evaluate(() => window.__lab.frames);
  if (!run) throw new Error("the guest's frames were not watched");
  const { before, frames } = run;
  const nudged = frames.findIndex((f) => f.handles !== before.handles);
  expect(nudged, "a frame with the nudge drawn").toBeGreaterThanOrEqual(0);
  const back = frames.slice(nudged).filter((f) => f.handles === before.handles);
  expect(back, "frames whose handles went back to before the nudge, and what had landed").toEqual([]);
  expect(frames.at(-1)?.landed, "whose changes landed on the guest's tab, in order").toEqual([
    "editor",
    expect.stringMatching(/^guest:/),
  ]);
  expect(
    frames.some((f) => f.landed.length === 1 && f.right !== before.right),
    "a frame with the owner's change drawn while the guest's is on its way",
  ).toBe(true);
  await shows([owner, guest], { left: [490, 100], right: [680, 110] });
});
