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
