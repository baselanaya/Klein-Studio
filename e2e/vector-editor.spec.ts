// Blend modes, masks and booleans in the inspector (roadmap M13). The file on disk is the witness.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Klein, painted, startKlein } from "./harness.ts";

let klein: Klein;
let agent: Awaited<ReturnType<Klein["agent"]>>;
let problems: string[];
let page: Page;
const doc = "blank.klein";
test.beforeEach(async ({ page: p }) => {
  page = p;
  klein = await startKlein(`fixtures/${doc}`);
  agent = await klein.agent("claude-code");
  problems = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(String(e)));
});
test.afterEach(async () => {
  await klein.stop();
  expect(problems).toEqual([]);
});

type FileNode = { id: string; kind: string; name: string; props: Record<string, unknown> };
const nodes = (): FileNode[] => JSON.parse(readFileSync(join(klein.root, doc), "utf8")).nodes;
const node = (id: string) => nodes().find((n) => n.id === id);
const props = () => page.getByRole("complementary", { name: "Properties" });
const square = (ref: string, x: number) => ({
  op: "create",
  ref,
  kind: "rect",
  name: ref.slice(1),
  at: { parent: "p1" },
  props: { x, y: 100, w: 100, h: 100, fills: [{ kind: "solid", color: "#3358F0" }] },
});
async function open() {
  await page.goto(await agent.open(doc));
  await page.waitForFunction(painted);
  await expect(page.getByRole("status").first()).toHaveText(`Saved to ${doc}`);
}

test("a layer's blend mode, and a shape used as a mask", async () => {
  const { refs } = await agent.apply(doc, "Two squares", [square("$a", 100), square("$b", 150)]);
  await open();
  await page.getByRole("treeitem", { name: /^b/ }).click();
  await props().getByLabel("Blend mode", { exact: true }).selectOption("multiply");
  await expect.poll(() => node(refs.$b)?.props.blend).toBe("multiply");
  await props().getByLabel("Blend mode", { exact: true }).selectOption("normal");
  await expect.poll(() => node(refs.$b)?.props.blend).toBeUndefined();

  await page.getByRole("treeitem", { name: /^a/ }).click();
  await props().getByRole("radio", { name: "Use as mask" }).click();
  await expect.poll(() => node(refs.$a)?.props.mask).toBe(true);
  await props().getByRole("radio", { name: "Off" }).click();
  await expect.poll(() => node(refs.$a)?.props.mask).toBeUndefined();
});

test("two squares selected become one path with Union; a stroke is outlined and a shape flattened", async () => {
  const { refs } = await agent.apply(doc, "Shapes", [
    square("$a", 100),
    square("$b", 150),
    {
      ...square("$c", 400),
      props: { ...square("$c", 400).props, strokes: [{ kind: "solid", color: "#000000" }], strokeWidth: 4 },
    },
  ]);
  await open();
  await page.getByRole("treeitem", { name: /^a/ }).click();
  await page.getByRole("treeitem", { name: /^b/ }).click({ modifiers: ["Shift"] });
  await props().getByRole("toolbar", { name: "Boolean" }).getByRole("button", { name: "Union" }).click();
  await expect.poll(() => nodes().filter((n) => n.kind === "path").length).toBe(1);
  expect(node(refs.$a)).toBeUndefined();
  expect(node(refs.$b)).toBeUndefined();
  const union = nodes().find((n) => n.kind === "path") as FileNode;
  expect(union.props).toMatchObject({ x: 100, y: 100, w: 150, h: 100 });

  await page.getByRole("treeitem", { name: /^c/ }).click();
  await props().getByRole("button", { name: "Outline stroke" }).click();
  await expect.poll(() => nodes().filter((n) => n.kind === "path").length).toBe(2);

  // a rect flattened: a path where it was
  const { refs: more } = await agent.apply(doc, "One more", [square("$d", 700)]);
  await page.getByRole("treeitem", { name: /^d/ }).click();
  await props().getByRole("button", { name: "Flatten" }).click();
  await expect.poll(() => node(more.$d)).toBeUndefined();
  expect(nodes().filter((n) => n.kind === "path").length).toBe(3);
});
