// The design system in the editor (roadmap M12): overrides inside an instance, variants, modes, styles and text
// runs, made by the person in the panels and on the canvas. The file on disk is the witness.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Klein, painted, startKlein } from "./harness.ts";

let klein: Klein;
let agent: Awaited<ReturnType<Klein["agent"]>>;
let problems: string[];
let page: Page;
/** The ids the setup made: a Button component holding a Label text, and one instance of it. */
let ids: { btn: string; label: string; inst: string };
const doc = "hello.klein";

test.beforeEach(async ({ page: p }) => {
  page = p;
  klein = await startKlein("fixtures/hello.klein");
  agent = await klein.agent("claude-code");
  problems = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(String(e)));
  const r = await agent.apply(doc, "A button", [
    {
      op: "create",
      ref: "$btn",
      kind: "frame",
      name: "Button",
      at: { parent: "p1" },
      props: {
        component: true,
        x: 500,
        y: 0,
        w: 160,
        h: 48,
        layout: "row",
        padding: [12, 16, 12, 16],
        fills: [{ kind: "solid", color: "#3358F0" }],
      },
    },
    {
      op: "create",
      ref: "$label",
      kind: "text",
      name: "Label",
      at: { parent: "$btn" },
      props: { content: "Buy", fills: [{ kind: "solid", color: "#FFFFFF" }] },
    },
    {
      op: "create",
      ref: "$inst",
      kind: "instance",
      name: "Buy button",
      at: { parent: "p1" },
      props: { component: "$btn", x: 500, y: 120 },
    },
  ]);
  ids = { btn: r.refs.$btn, label: r.refs.$label, inst: r.refs.$inst };
});
test.afterEach(async () => {
  await klein.stop();
  expect(problems).toEqual([]);
});

type FileNode = { id: string; kind: string; name: string; props: Record<string, unknown> };
const nodes = (): FileNode[] => JSON.parse(readFileSync(join(klein.root, doc), "utf8")).nodes;
const node = (id: string) => nodes().find((n) => n.id === id) as FileNode;
const until = (check: (all: FileNode[]) => unknown) => expect.poll(() => !!check(nodes())).toBe(true);
const props = () => page.getByRole("complementary", { name: "Properties" });

async function open() {
  await page.goto(await agent.open(doc));
  await page.waitForFunction(painted);
  await expect(page.getByRole("status").first()).toHaveText(`Saved to ${doc}`);
}
/** The middle of a layer (a NodeAddr inside an instance too), in the page's pixels. */
async function middle(id: string) {
  const box = await page.locator("canvas").first().boundingBox();
  const r = await page.evaluate((a) => window.__klein.screenRect(a), id);
  if (!box || !r) throw new Error(`${id} is not on screen`);
  return { x: box.x + r.x + r.w / 2, y: box.y + r.y + r.h / 2 };
}

test("a double-click goes into an instance; the inspector makes an override there, and resets it", async () => {
  await open();
  const at = await middle(`${ids.inst}/${ids.label}`);
  await page.mouse.dblclick(at.x, at.y);
  await expect(props().getByRole("heading", { name: "Label" })).toBeVisible();
  await expect(props().getByText(/changes here apply to this instance only/)).toBeVisible();

  const content = props().getByRole("textbox", { name: "Content" });
  await content.fill("Sell");
  await content.blur();
  await until(() => node(ids.inst).props[`o:${ids.label}:content`] === "Sell");
  expect(node(ids.label).props.content).toBe("Buy"); // the component is untouched

  await props().getByRole("button", { name: "Reset overrides" }).click();
  await until(() => !(`o:${ids.label}:content` in node(ids.inst).props));
});

/** Gives the Button a size axis and a text property for its label. */
const variantsAndProperty = () =>
  agent.apply(doc, "Sizes", [
    {
      op: "set",
      id: ids.btn,
      props: { axes: { size: ["md", "sm"] }, properties: { label: { type: "text", node: ids.label } } },
    },
  ]);
const field = async (label: string, value: string | number) => {
  const f = props().getByLabel(label, { exact: true });
  await f.fill(String(value));
  await f.press("Enter");
};

test("an instance picks its variant and sets a text property", async () => {
  await variantsAndProperty();
  await open();
  await page.getByRole("treeitem", { name: /^Buy button/ }).click();
  await props().getByLabel("Variant size", { exact: true }).selectOption("sm");
  await until(() => (node(ids.inst).props.variant as Record<string, string>)?.size === "sm");
  await field("Property label", "Sell");
  await until(() => (node(ids.inst).props.properties as Record<string, string>)?.label === "Sell");
});

test("the component section edits axes and a variant; Base goes back to the base", async () => {
  await variantsAndProperty();
  await open();
  await page.getByRole("treeitem", { name: /^Button/ }).click();
  await field("New axis", "tone: plain, loud");
  await until(() => (node(ids.btn).props.axes as Record<string, string[]>)?.tone?.join() === "plain,loud");

  await props().getByLabel("Edit size", { exact: true }).selectOption("sm");
  await expect(props().getByRole("status")).toContainText("Editing the variant size=sm of Button");
  await field("Corner radius", 4);
  await until(
    () =>
      (node(ids.btn).props.variants as Record<string, Record<string, unknown>>)?.["size=sm"]?.radius === 4,
  );
  expect(node(ids.btn).props.radius).toBeUndefined(); // the base is untouched

  // a layer inside the component writes to the same variant, by its address
  await page.getByRole("treeitem", { name: /^Button/ }).press("ArrowRight");
  await page.getByRole("treeitem", { name: /^Label/ }).click();
  await field("Font size", 12);
  await until(
    () =>
      (node(ids.btn).props.variants as Record<string, Record<string, unknown>>)?.["size=sm"]?.[
        `o:${ids.label}:size`
      ] === 12,
  );
  await props().getByRole("button", { name: "Back to base" }).click();
  await field("Font size", 20);
  await until(() => node(ids.label).props.size === 20);
});

test("a width axis adds a breakpoint: an instance at that width beside the component", async () => {
  await agent.apply(doc, "Responsive", [{ op: "set", id: ids.btn, props: { axes: { width: ["160"] } } }]);
  await open();
  await page.getByRole("treeitem", { name: /^Button/ }).click();
  await field("Breakpoint width", 120);
  await until((all) =>
    all.some(
      (n) =>
        n.kind === "instance" &&
        (n.props.variant as Record<string, string>)?.width === "120" &&
        n.props.w === 120,
    ),
  );
  expect((node(ids.btn).props.axes as Record<string, string[]>).width).toEqual(["160", "120"]);
  // the field empties once it is written, so leaving it again makes no second breakpoint
  const width = props().getByLabel("Breakpoint width");
  await expect(width).toHaveValue("");
  await width.focus();
  await width.blur();
  const atWidth = () => nodes().filter((n) => (n.props.variant as Record<string, string>)?.width === "120");
  await expect.poll(() => atWidth().length).toBe(1);
});

test("a collection with light and dark: a value per mode, and a frame shown in dark", async () => {
  await open();
  await props().getByRole("button", { name: "Add collection" }).click();
  await until((all) => all.some((n) => n.kind === "collection"));
  const collection = nodes().find((n) => n.kind === "collection") as FileNode;
  expect(collection.props.modes).toEqual(["light", "dark"]);
  await props()
    .getByRole("button", { name: `Add colour variable to ${collection.name}` })
    .click();
  await until((all) => all.some((n) => n.kind === "variable"));
  const variable = nodes().find((n) => n.kind === "variable") as FileNode;
  await field(`${variable.name} dark hex`, "101214");
  await until(() => (node(variable.id).props.values as Record<string, string>)?.dark === "#101214");

  await page.getByRole("treeitem", { name: /^Home/ }).click();
  await props().getByLabel("Mode", { exact: true }).selectOption("dark");
  await until(() => node("n_home").props.mode === "dark");
});

test("a text style made from a text, applied to another, listed with nothing selected, and detached", async () => {
  await agent.apply(doc, "Bigger title", [{ op: "set", id: "n_title", props: { size: 28, weight: 700 } }]);
  await open();
  await page.getByRole("treeitem", { name: /^Home/ }).press("ArrowRight");
  await page.getByRole("treeitem", { name: /^Title/ }).click();
  await props().getByRole("button", { name: "Create text style" }).click();
  await until((all) => all.some((n) => n.kind === "style"));
  const style = nodes().find((n) => n.kind === "style") as FileNode;
  expect(style.props).toMatchObject({ size: 28, weight: 700, font: "Hanken Grotesk" });
  expect(node("n_title").props.textStyle).toBe(style.id);

  // the button's label takes it too
  await page.getByRole("treeitem", { name: /^Button/ }).press("ArrowRight");
  await page.getByRole("treeitem", { name: /^Label/ }).click();
  await props().getByLabel("Text style", { exact: true }).selectOption(style.name);
  await until(() => node(ids.label).props.textStyle === style.id);
  await props().getByLabel("Text style", { exact: true }).selectOption("No style");
  await until(() => node(ids.label).props.textStyle === undefined && node(ids.label).props.size === 28);

  await page.locator("canvas").first().focus();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(props().getByRole("textbox", { name: `Name of ${style.name}` })).toBeVisible();
});

test("layout primitives: a max width, an absolute child, letter spacing, and a page background", async () => {
  await open();
  await props().getByRole("button", { name: "Add background" }).click();
  await until(() => node("p1").props.background === "#FFFFFF");

  await page.getByRole("treeitem", { name: /^Home/ }).press("ArrowRight");
  await page.getByRole("treeitem", { name: /^Title/ }).click();
  await field("Max width", 200); // a text hugs its words: a bound on that size is shown
  await until(() => node("n_title").props.maxW === 200);
  await props().getByRole("radio", { name: "Absolute" }).click();
  await until(() => node("n_title").props.absolute === true);
  await field("Letter spacing", 1.5);
  await until(() => node("n_title").props.letterSpacing === 1.5);
});

test("Ctrl+B and Ctrl+U while typing write runs over the selected characters, and the canvas draws them", async () => {
  await open();
  const width = () => page.evaluate(() => window.__klein.screenRect("n_title")?.w ?? 0);
  const before = await width();
  const at = await middle("n_title");
  await page.mouse.dblclick(at.x, at.y);
  const typing = page.getByRole("textbox", { name: "Text of Title" });
  await expect(typing).toBeFocused();
  await page.keyboard.press("End");
  for (let i = 0; i < 3; i++) await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("ControlOrMeta+b");
  await expect.poll(width).toBeGreaterThan(before); // drawn bold while still typing
  await page.keyboard.press("ControlOrMeta+u");
  await page.keyboard.press("End");
  await page.keyboard.type("!"); // typed at the end of the run: it takes the run's style
  await page.keyboard.press("Escape");
  await until(() => node("n_title").props.content === "Hello!");
  expect(node("n_title").props.runs).toEqual([{ start: 2, end: 6, weight: 700, underline: true }]);
});

test("Ctrl+I while typing makes an italic run; the inspector colours the selected characters", async () => {
  await open();
  const at = await middle("n_title");
  await page.mouse.dblclick(at.x, at.y);
  await expect(page.getByRole("textbox", { name: "Text of Title" })).toBeFocused();
  await page.keyboard.press("End");
  for (let i = 0; i < 3; i++) await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("ControlOrMeta+i");
  await page.keyboard.press("Escape");
  await until(() => node("n_title").props.runs !== undefined);
  expect(node("n_title").props.runs).toEqual([{ start: 2, end: 5, italic: true }]);

  // the characters stay chosen after the typing: a colour goes on them alone
  await field("Selected text hex", "FF0000");
  await until(() => (node("n_title").props.runs as { color?: string }[])?.[0]?.color === "#FF0000");
  expect(node("n_title").props.runs).toEqual([{ start: 2, end: 5, italic: true, color: "#FF0000" }]);
});

test("an instance's overrides are pushed into the variant it shows, and come off the instance", async () => {
  await variantsAndProperty();
  await agent.apply(doc, "Overrides", [
    { op: "set", id: ids.inst, props: { variant: { size: "sm" }, [`o:${ids.label}:size`]: 12, radius: 8 } },
  ]);
  await open();
  await page.getByRole("treeitem", { name: /^Buy button/ }).click();
  await props().getByRole("button", { name: "Push overrides to variant" }).click();
  const layer = () => (node(ids.btn).props.variants as Record<string, Record<string, unknown>>)?.["size=sm"];
  await until(() => layer()?.radius === 8);
  expect(layer()).toEqual({ radius: 8, [`o:${ids.label}:size`]: 12 });
  expect(node(ids.inst).props).not.toHaveProperty("radius");
  expect(node(ids.inst).props).not.toHaveProperty(`o:${ids.label}:size`);
  expect(node(ids.inst).props.variant).toEqual({ size: "sm" });
});
