// Typing on the canvas (roadmap M5): a hidden textarea drives the document, so the browser owns IME and clipboard.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Klein, ready, startKlein } from "./harness.ts";

let klein: Klein;
let agent: Awaited<ReturnType<Klein["agent"]>>;
let problems: string[];
test.beforeEach(async ({ page }) => {
  klein = await startKlein("fixtures/hello.klein");
  agent = await klein.agent("claude-code");
  problems = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(String(e)));
  await page.goto(await agent.open(doc));
  await page.waitForFunction(ready);
});
test.afterEach(async () => {
  await klein.stop();
  expect(problems).toEqual([]);
});

const doc = "hello.klein";
type FileNode = { id: string; name: string; props: { content?: string } };
const nodes = (): FileNode[] => JSON.parse(readFileSync(join(klein.root, doc), "utf8")).nodes;
const contentOf = (name: string) => nodes().find((n) => n.name === name)?.props.content;
const labels = async () =>
  ((await agent.call("klein_get_history", { doc })).entries as { label: string }[])
    .map((e) => e.label)
    .toReversed();
const field = (page: Page) => page.getByRole("textbox", { name: /^Text of / });
/** The middle of a layer, in the page's pixels. */
async function middle(page: Page, id: string) {
  const box = await page.locator("canvas").boundingBox();
  const r = await page.evaluate((id) => window.__klein.screenRect(id), id);
  if (!box || !r) throw new Error(`${id} is not on screen`);
  return { x: box.x + r.x + r.w / 2, y: box.y + r.y + r.h / 2 };
}
const editTitle = async (page: Page) => {
  const at = await middle(page, "n_title");
  await page.mouse.dblclick(at.x, at.y);
  await expect(field(page)).toBeFocused();
};

test("double-click a text layer and type: the canvas follows, and leaving is one change", async ({
  page,
}) => {
  await editTitle(page);
  await expect(field(page)).toHaveValue("Hello");
  await expect(field(page)).toHaveAccessibleName("Text of Title");
  const caret = () => page.evaluate(() => window.__klein.caret);
  // the canvas draws the caret, in the frame after the field takes focus; the textarea's own is hidden
  await expect.poll(caret).not.toBeNull();
  await page.keyboard.press("End");
  const before = await caret();
  await page.keyboard.type(", world");
  await page.waitForFunction((x) => (window.__klein.caret?.x ?? 0) > x, before?.x ?? 0); // the caret went right with the text
  expect(contentOf("Title")).toBe("Hello"); // nothing is written while typing
  await page.keyboard.press("Enter"); // a new line, not the end of editing
  await page.keyboard.type("again");
  await page.keyboard.press("Escape");
  await expect(field(page)).toBeHidden();
  await expect.poll(() => contentOf("Title")).toBe("Hello, world\nagain");
  expect(await labels()).toEqual(["Edit text"]);
  await page.locator("canvas").press("Control+z");
  await expect.poll(() => contentOf("Title")).toBe("Hello");
});

test("the Text tool makes a layer and types into it at once; left empty, the layer goes", async ({
  page,
}) => {
  const home = await middle(page, "n_home");
  await page.locator("canvas").press("t");
  await page.mouse.click(home.x, home.y + 200);
  await expect(field(page)).toBeFocused();
  await page.keyboard.type("Settings"); // the placeholder was selected: typing replaces it
  await page.mouse.click(home.x + 400, home.y); // a click outside ends the editing
  await expect.poll(() => contentOf("Text 1")).toBe("Settings");
  expect(await labels()).toEqual(["Draw text", "Edit text"]);

  await page.locator("canvas").press("t");
  await page.mouse.click(home.x, home.y + 300);
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Escape");
  await expect.poll(() => nodes().some((n) => n.name === "Text 2")).toBe(false);
  expect(nodes().some((n) => n.name === "Text 1")).toBe(true);
});

test("typing through an IME inserts the composed text, and only that", async ({ page }) => {
  await editTitle(page);
  await page.keyboard.press("End");
  const cdp = await page.context().newCDPSession(page);
  // the keys of an input method arrive as a composition: provisional text first, shown but not yet the person's
  await cdp.send("Input.imeSetComposition", { text: "に", selectionStart: 1, selectionEnd: 1 });
  await cdp.send("Input.imeSetComposition", { text: "にほん", selectionStart: 3, selectionEnd: 3 });
  await expect(field(page)).toHaveValue("Helloにほん");
  await page.keyboard.press("Escape"); // Escape belongs to the input method while it composes: editing goes on
  await expect(field(page)).toBeFocused();
  expect(contentOf("Title")).toBe("Hello");
  // the person picks a candidate: the composition ends with that text
  await cdp.send("Input.insertText", { text: "日本" });
  await expect(field(page)).toHaveValue("Hello日本");
  // a composition given up inserts nothing
  await cdp.send("Input.imeSetComposition", { text: "か", selectionStart: 1, selectionEnd: 1 });
  await expect(field(page)).toHaveValue("Hello日本か");
  await cdp.send("Input.imeSetComposition", { text: "", selectionStart: 0, selectionEnd: 0 });
  await expect(field(page)).toHaveValue("Hello日本");
  await page.keyboard.press("Escape");
  await expect.poll(() => contentOf("Title")).toBe("Hello日本");
  expect(await labels()).toEqual(["Edit text"]); // one change, whatever the input method did on the way
});

test("a composition given up, with nothing else typed, writes nothing", async ({ page }) => {
  await editTitle(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text: "か", selectionStart: 1, selectionEnd: 1 });
  await cdp.send("Input.imeSetComposition", { text: "", selectionStart: 0, selectionEnd: 0 });
  await page.keyboard.press("Escape");
  await expect(field(page)).toBeHidden();
  expect(await labels()).toEqual([]);
  expect(contentOf("Title")).toBe("Hello");
});

test("the clipboard is the browser's: paste goes into the text, a click places the caret", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(() => navigator.clipboard.writeText(" there"));
  await editTitle(page);
  await page.keyboard.press("End");
  await page.keyboard.press("Control+v");
  await expect(field(page)).toHaveValue("Hello there");
  // a click at the left edge of the text puts the caret before the first letter
  const box = await page.locator("canvas").boundingBox();
  const r = await page.evaluate(() => window.__klein.screenRect("n_title"));
  if (!box || !r) throw new Error("no title");
  await page.mouse.click(box.x + r.x + 1, box.y + r.y + r.h / 2);
  await expect(field(page)).toBeFocused();
  await page.keyboard.type(">");
  await page.keyboard.press("Escape");
  await expect.poll(() => contentOf("Title")).toBe(">Hello there");
});
