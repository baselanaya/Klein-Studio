// Components and variables in the editor (roadmap M9): a person makes a component, places an instance, binds a
// colour to a variable and changes it; the file on disk is the witness and the canvas shows the result.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Klein, painted, startKlein } from "./harness.ts";

let klein: Klein;
let agent: Awaited<ReturnType<Klein["agent"]>>;
let problems: string[];
const doc = "hello.klein";
test.beforeEach(async ({ page }) => {
  klein = await startKlein("fixtures/hello.klein");
  agent = await klein.agent("claude-code");
  problems = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(String(e)));
});
test.afterEach(async () => {
  await klein.stop();
  expect(problems).toEqual([]);
});

type FileNode = {
  id: string;
  kind: string;
  name: string;
  parent: string | null;
  props: Record<string, unknown>;
};
const nodes = (): FileNode[] => JSON.parse(readFileSync(join(klein.root, doc), "utf8")).nodes;
const until = (check: (all: FileNode[]) => unknown) => expect.poll(() => !!check(nodes())).toBe(true);
const props = () => page.getByRole("complementary", { name: "Properties" });
let page: Page;

async function open(p: Page) {
  page = p;
  await page.goto(await agent.open(doc));
  await page.waitForFunction(painted);
  await expect(page.getByRole("status").first()).toHaveText(`Saved to ${doc}`);
}
/** The fill the canvas painted for a layer, as the editor's test hook reports it. */
const fillOf = (addr: string) => page.evaluate((a) => window.__klein.fill(a), addr);

test("a frame becomes a component; its instance follows it; detaching leaves plain layers", async ({
  page: p,
}) => {
  await open(p);
  await page.getByRole("treeitem", { name: "Home" }).click();
  await page.locator("canvas").first().focus(); // the action keys are the canvas's
  await page.keyboard.press("Control+Alt+K");
  await until((all) => all.find((n) => n.id === "n_home")?.props.component === true);
  await expect(props().getByText("Component", { exact: true })).toBeVisible();

  await props().getByRole("button", { name: "Create instance" }).click();
  await until((all) => all.some((n) => n.kind === "instance" && n.props.component === "n_home"));
  const instance = nodes().find((n) => n.kind === "instance") as FileNode;
  await expect(props().getByText(/Instance of Home/)).toBeVisible();
  await expect(page.getByRole("treeitem", { name: /Home/ }).first()).toBeVisible();

  // the component changes; the instance draws the change
  await agent.apply(doc, "Card goes rose", [
    { op: "set", id: "n_card", props: { fills: [{ kind: "solid", color: "#E0306A" }] } },
  ]);
  await expect.poll(() => fillOf(`${instance.id}/n_card`)).toBe("#E0306AFF");

  await props().getByRole("button", { name: "Go to component" }).click();
  await expect(page.getByRole("treeitem", { name: "Home" }).first()).toHaveAttribute("aria-selected", "true");

  await page.getByRole("treeitem", { name: instance.name }).last().click();
  await page.locator("canvas").first().focus();
  await page.keyboard.press("Control+Alt+B");
  await until((all) => !all.some((n) => n.kind === "instance"));
  const copies = nodes().filter((n) => n.name === "Card");
  expect(copies).toHaveLength(2);
});

test("variables: add a colour, bind a fill to it, change it, and detach", async ({ page: p }) => {
  await open(p);
  await props().getByRole("button", { name: "Add colour variable" }).click();
  await until((all) => all.some((n) => n.kind === "variable"));
  const variable = nodes().find((n) => n.kind === "variable") as FileNode;
  // variables are not pages
  await expect(page.getByRole("navigation", { name: "Pages" }).getByText(variable.name)).toHaveCount(0);

  await page.getByRole("treeitem", { name: "Home" }).press("ArrowRight");
  await page.getByRole("treeitem", { name: "Card" }).click();
  await props().getByRole("button", { name: "Add fill" }).click();
  await props().getByRole("button", { name: "Apply variable to fill" }).click();
  await page.getByRole("menuitem", { name: variable.name }).click();
  await until(
    (all) =>
      (all.find((n) => n.id === "n_card")?.props.bind as Record<string, string>)?.["fills[0].color"] ===
      variable.id,
  );
  await expect(props().getByRole("button", { name: `Detach ${variable.name}` })).toBeVisible();

  await page.locator("canvas").first().focus();
  await page.keyboard.press("Escape"); // out to the frame
  await page.keyboard.press("Escape"); // and out of the selection: the variables show
  const swatch = props().getByRole("textbox", { name: `${variable.name} hex` });
  await swatch.fill("E0306A");
  await swatch.press("Enter");
  await until(
    (all) =>
      all.find((n) => n.id === variable.id)?.props.value === "#E0306AFF" ||
      all.find((n) => n.id === variable.id)?.props.value === "#E0306A",
  );
  await expect.poll(() => fillOf("n_card")).toBe("#E0306AFF");

  await page.getByRole("treeitem", { name: "Card" }).click();
  await props()
    .getByRole("button", { name: `Detach ${variable.name}` })
    .click();
  await until(
    (all) =>
      !(all.find((n) => n.id === "n_card")?.props.bind as Record<string, string> | undefined)?.[
        "fills[0].color"
      ],
  );
  await expect.poll(() => fillOf("n_card")).toBe("#E0306AFF"); // it keeps the colour it showed
});
