// M14 prototypes: a three-screen flow clicked through in the editor's Present and in the exported HTML.
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { type Klein, ready, startKlein } from "./harness.ts";
import { solid } from "./stage-fixture.ts";

let klein: Klein;
test.beforeEach(async () => {
  klein = await startKlein("fixtures/hello.klein");
});
test.afterEach(() => klein.stop());
const doc = "hello.klein";

const screen = (ref: `$${string}`, name: string, x: number, color: string) => ({
  op: "create",
  ref,
  kind: "frame",
  name,
  at: { parent: "$flow" },
  props: { x, y: 0, w: 390, h: 844, fills: solid(color) },
});
const button = (parent: string, name: string, link: Record<string, unknown>) => ({
  op: "create",
  kind: "rect",
  name,
  at: { parent },
  props: { x: 45, y: 700, w: 300, h: 80, radius: 16, fills: solid("#FFFFFF"), link },
});
/** Home (blue) pushes to Detail (red), which dissolves to Settings (green), which slides back to Home. */
async function flow(klein: Klein) {
  const agent = await klein.agent();
  const made = await agent.apply(doc, "A three-screen flow", [
    { op: "create", ref: "$flow", kind: "page", name: "Flow", at: { parent: "doc" } },
    screen("$home", "Home", 0, "#2B50E0"),
    screen("$detail", "Detail", 500, "#E0402B"),
    screen("$settings", "Settings", 1000, "#2BA84A"),
    button("$home", "Open", { to: "$detail", transition: "push", duration: 1 }),
    button("$detail", "Next", { to: "$settings", transition: "dissolve" }),
    button("$settings", "Back", { to: "$home", transition: "slide", from: "left", bounce: 0.3 }),
  ]);
  return { agent, ...(made.refs as Record<"$home" | "$detail" | "$settings", string>) };
}
/** The colour in the middle of what a screen shows, well above its button. */
const middle = (page: Page, selector: string) =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel) as HTMLElement;
    const r = el.getBoundingClientRect();
    if (el instanceof HTMLCanvasElement) {
      const d = el.getContext("2d")?.getImageData(el.width / 2, el.height / 3, 1, 1).data;
      return [d?.[0], d?.[1], d?.[2]];
    }
    return [r.width, r.height, getComputedStyle(el.firstElementChild as Element).backgroundColor];
  }, selector);

test("Present: the person clicks Home to Detail to Settings and back; the push moves, and an edit shows live", async ({
  page,
}) => {
  const { agent, ...ids } = await flow(klein);
  await page.goto(await agent.open(doc));
  await page.waitForFunction(ready);
  await page.getByRole("navigation", { name: "Pages" }).getByRole("button", { name: /Flow/ }).click();
  await page.getByRole("button", { name: "Present" }).click();
  const present = page.getByRole("dialog", { name: "Present" });
  await expect(present).toHaveAttribute("data-screen", ids.$home);
  await expect.poll(() => middle(page, ".present-stage canvas")).toEqual([43, 80, 224]);

  await present.getByRole("button", { name: "Open: go to Detail" }).click();
  // a push of 1 s: part way, both screens are there
  await expect(page.locator(".present-stage canvas")).toHaveCount(2);
  await expect(present).toHaveAttribute("data-screen", ids.$detail, { timeout: 5000 });
  await expect(page.locator(".present-stage canvas")).toHaveCount(1);
  await expect.poll(() => middle(page, ".present-stage canvas")).toEqual([224, 64, 43]);

  // by keyboard: the link is a button
  await present.getByRole("button", { name: "Next: go to Settings" }).focus();
  await page.keyboard.press("Enter");
  await expect(present).toHaveAttribute("data-screen", ids.$settings);
  await expect.poll(() => middle(page, ".present-stage canvas")).toEqual([43, 168, 74]);

  // the agent changes the screen being shown: Present follows the document
  await agent.apply(doc, "Darker green", [
    { op: "set", id: ids.$settings, props: { fills: solid("#14532D") } },
  ]);
  await expect.poll(() => middle(page, ".present-stage canvas")).toEqual([20, 83, 45]);

  await present.getByRole("button", { name: "Back: go to Home" }).click();
  await expect(present).toHaveAttribute("data-screen", ids.$home);
  await page.keyboard.press("Escape");
  await expect(present).toBeHidden();
});

test("the exported HTML plays the same flow: click through three screens, the push animating", async ({
  page,
}) => {
  const { agent, ...ids } = await flow(klein);
  await agent.call("klein_export", { doc, target: ids.$home, format: "html", save_as: "flow" });
  await page.goto(pathToFileURL(join(klein.root, "klein-out", "flow", "index.html")).href);
  const shown = page.locator("[data-screen]:not([hidden])");
  /** The screen shown once a transition is over: alone (two at once fail a strict locator without waiting). */
  const showing = async (id: string) => {
    await expect(shown).toHaveCount(1, { timeout: 5000 });
    await expect(shown).toHaveAttribute("data-screen", id);
  };
  await showing(ids.$home);
  await expect
    .poll(() => middle(page, "[data-screen]:not([hidden])"))
    .toEqual([390, 844, "rgb(43, 80, 224)"]);

  await page.locator(`[data-screen="${ids.$home}"] [data-link]`).click();
  await expect(shown).toHaveCount(2); // part way through the push
  await showing(ids.$detail);
  await page.locator(`[data-screen="${ids.$detail}"] [data-link]`).click();
  await showing(ids.$settings);
  await expect
    .poll(() => middle(page, "[data-screen]:not([hidden])"))
    .toEqual([390, 844, "rgb(43, 168, 74)"]);
  await page.locator(`[data-screen="${ids.$settings}"] [data-link]`).click();
  await showing(ids.$home);
});

/** Home and Detail each open one Menu; the menu's Close goes back to whichever screen opened it. */
async function menuFlow(klein: Klein) {
  const agent = await klein.agent();
  const made = await agent.apply(doc, "One menu over two pages", [
    { op: "create", ref: "$flow", kind: "page", name: "Flow", at: { parent: "doc" } },
    screen("$home", "Home", 0, "#2B50E0"),
    screen("$detail", "Detail", 500, "#E0402B"),
    screen("$menu", "Menu", 1000, "#111111"),
    button("$home", "Open", { to: "$detail", transition: "instant" }),
    {
      ...button("$home", "Menu", { to: "$menu", transition: "instant" }),
      props: {
        x: 45,
        y: 40,
        w: 80,
        h: 80,
        fills: solid("#FFFFFF"),
        link: { to: "$menu", transition: "instant" },
      },
    },
    {
      ...button("$detail", "Menu", { to: "$menu", transition: "instant" }),
      props: {
        x: 45,
        y: 40,
        w: 80,
        h: 80,
        fills: solid("#FFFFFF"),
        link: { to: "$menu", transition: "instant" },
      },
    },
    button("$menu", "Close", { to: "back", transition: "instant" }),
  ]);
  return { agent, ...(made.refs as Record<"$home" | "$detail" | "$menu", string>) };
}

test('a link to "back" closes an overlay onto the screen that opened it, in Present and in the HTML', async ({
  page,
}) => {
  const { agent, ...ids } = await menuFlow(klein);
  await page.goto(await agent.open(doc));
  await page.waitForFunction(ready);
  await page.getByRole("navigation", { name: "Pages" }).getByRole("button", { name: /Flow/ }).click();
  await page.getByRole("button", { name: "Present" }).click();
  const present = page.getByRole("dialog", { name: "Present" });
  await present.getByRole("button", { name: "Open: go to Detail" }).click();
  await present.getByRole("button", { name: "Menu: go to Menu" }).click();
  await expect(present).toHaveAttribute("data-screen", ids.$menu);
  await present.getByRole("button", { name: "Close: go back" }).click();
  await expect(present).toHaveAttribute("data-screen", ids.$detail);
  await page.keyboard.press("Escape");

  await agent.call("klein_export", { doc, target: ids.$home, format: "html", save_as: "menu" });
  await page.goto(pathToFileURL(join(klein.root, "klein-out", "menu", "index.html")).href);
  const shown = page.locator("[data-screen]:not([hidden])");
  const menu = `[data-screen="${ids.$menu}"] [data-link]`;
  await page.locator(`[data-screen="${ids.$home}"] [data-link]`).nth(1).click();
  await expect(shown).toHaveAttribute("data-screen", ids.$menu);
  await page.locator(menu).click();
  await expect(shown).toHaveAttribute("data-screen", ids.$home);
  await page.locator(`[data-screen="${ids.$home}"] [data-link]`).first().click();
  await page.locator(`[data-screen="${ids.$detail}"] [data-link]`).click();
  await page.locator(menu).click();
  await expect(shown).toHaveAttribute("data-screen", ids.$detail);
});

test("a page's load motion plays in the exported HTML on load, and a linked page's when a click shows it", async ({
  page,
}) => {
  const agent = await klein.agent();
  const made = await agent.apply(doc, "Two pages that move in", [
    { op: "create", ref: "$flow", kind: "page", name: "Flow", at: { parent: "doc" } },
    screen("$home", "Home", 0, "#2B50E0"),
    screen("$about", "About", 500, "#E0402B"),
    button("$home", "Open", { to: "$about", transition: "instant" }),
    {
      op: "create",
      ref: "$card",
      kind: "rect",
      name: "Card",
      at: { parent: "$about" },
      props: { x: 45, y: 100, w: 300, h: 200, fills: solid("#FFFFFF") },
    },
    { op: "create", ref: "$s", kind: "scene", name: "Load", at: { parent: "doc" }, props: { duration: 2 } },
    { op: "create", ref: "$st", kind: "stage", at: { parent: "$s" } },
    { op: "create", kind: "device", at: { parent: "$st" }, props: { model: "phone", screen: "$home" } },
    {
      op: "create",
      kind: "device",
      at: { parent: "$st" },
      props: { model: "phone", screen: "$about", position: [2, 0, 0] },
    },
    {
      op: "create",
      kind: "block",
      at: { parent: "$s" },
      props: { target: "$card", prop: "opacity", from: 0, to: 1, t0: 0, t1: 2 },
    },
  ]);
  const ids = made.refs as Record<string, string>;
  const r = await agent.call("klein_export", {
    doc,
    target: ids.$home,
    format: "html",
    save_as: "load",
    motion: "css",
  });
  expect(r.warnings ?? []).not.toContainEqual(expect.stringContaining("no scene"));
  await page.goto(pathToFileURL(join(klein.root, "klein-out", "load", "index.html")).href);
  const card = page.locator(`[data-klein="${ids.$card}"]`);
  await page.waitForTimeout(2500); // longer than the motion: a hidden screen's has not started
  await page.locator(`[data-screen="${ids.$home}"] [data-link]`).click();
  const opacity = () => card.evaluate((el) => Number(getComputedStyle(el).opacity));
  expect(await opacity()).toBeLessThan(0.5); // it starts as the screen is shown
  await expect.poll(opacity).toBe(1);
});
