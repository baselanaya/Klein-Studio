// Reviewing agent work (roadmap M5): revert one chip out of order, and approval of destructive transactions.
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { WebSocket } from "ws";
import { type Klein, ready, startKlein } from "./harness.ts";

let klein: Klein;
test.beforeEach(async () => {
  klein = await startKlein("fixtures/hello.klein");
});
test.afterEach(() => klein.stop());

const doc = "hello.klein";
type Agent = Awaited<ReturnType<Klein["agent"]>>;
const show = async (page: Page, agent: Agent) => {
  await page.goto(await agent.open(doc));
  await page.waitForFunction(ready);
};
const card = async (agent: Agent) =>
  (await agent.call("klein_get_nodes", { doc, ids: ["n_card"] })).nodes[0].props;
const pageNames = async (agent: Agent) =>
  (await agent.call("klein_get_outline", { doc, depth: 1 })).nodes
    .filter((n: { kind: string }) => n.kind === "page")
    .map((n: { name: string }) => n.name);
const axe = async (page: Page, include: string) =>
  (await new AxeBuilder({ page }).include(include).analyze()).violations.map((v) => `${v.id}: ${v.help}`);

test("reverting a chip removes that transaction's effects and nothing a later edit wrote; the lane shows what was kept", async ({
  page,
}) => {
  const agent = await klein.agent("claude-code");
  await show(page, agent);
  // earlier chips, so the one reverted below sits mid-lane: its menu then opens where the toast is
  for (const gap of [13, 14, 15])
    await agent.apply(doc, `Tune the spacing to ${gap}`, [{ op: "set", id: "n_home", props: { gap } }]);
  await agent.apply(doc, "Restyle card", [{ op: "set", id: "n_card", props: { x: 300, radius: 20 } }]);
  await agent.apply(doc, "Add badge", [
    { op: "create", kind: "rect", name: "Badge", at: { parent: "n_home" }, props: { w: 40, h: 20 } },
  ]);
  const lane = page.getByLabel("Agent lane");
  await expect(lane.getByRole("button", { name: /Add badge/ })).toBeVisible();

  // the person nudges the card: x is now theirs, written after the agent's
  await page.getByRole("treeitem", { name: "Home" }).press("ArrowRight");
  await page.getByRole("treeitem", { name: "Card" }).press("Space");
  await page.locator("canvas").focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await card(agent)).x).toBe(301);

  const chip = lane.getByRole("button", { name: /Restyle card/ });
  await expect(chip).toHaveAccessibleName(/applied/);
  await chip.click();
  await page.getByRole("menuitem", { name: /^Revert/ }).click();

  await expect(chip).toHaveAccessibleName(/reverted, kept 1/);
  const after = await card(agent);
  expect(after.radius).toBeUndefined(); // the agent's radius is gone
  expect(after.x).toBe(301); // the person's later move is not
  expect((await agent.call("klein_find_nodes", { doc, where: { name: "Badge" } })).matches).toHaveLength(1); // nor the later chip
  await expect(lane.getByRole("button", { name: /Add badge/ })).toHaveAccessibleName(/applied/);

  // what was kept, and why, is one click away
  await chip.click();
  await expect(page.getByRole("menu")).toContainText("Card · position"); // the panel's word, not the key "x"
  await expect(page.getByRole("menu")).toContainText("changed since");
  // the toast that said so is still up, and the open menu does not cover it, nor it the menu
  const toast = page.locator(".ed-notice");
  await expect(toast).toContainText("was kept");
  const [a, b] = [await page.getByRole("menu").boundingBox(), await toast.boundingBox()];
  if (!a || !b) throw new Error("no menu or no toast");
  const apart =
    a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
  expect(apart, `menu ${JSON.stringify(a)} and toast ${JSON.stringify(b)}`).toBe(true);
  expect(b.y).toBeGreaterThan(40); // under the top bar
  expect(b.y + b.height).toBeLessThan(900);
  await expect(page.getByRole("menu")).toHaveCSS("opacity", "1"); // it has faded in
  expect(await axe(page, '[role="menu"]')).toEqual([]);
  await page.keyboard.press("Escape");
  expect(await axe(page, ".ed-lane")).toEqual([]);

  // reverting is the person's, so the person can undo it
  await page.locator("canvas").focus();
  await page.keyboard.press("Control+z");
  await expect(chip).toHaveAccessibleName(/applied/);
  expect((await card(agent)).radius).toBe(20);
});

test("accepting a chip makes it the person's; before shows the document as it was", async ({ page }) => {
  const agent = await klein.agent("claude-code");
  await show(page, agent);
  await agent.apply(doc, "Add badge", [
    { op: "create", kind: "rect", name: "Badge", at: { parent: "n_home" }, props: { w: 40, h: 20 } },
  ]);
  const lane = page.getByLabel("Agent lane");
  const chip = lane.getByRole("button", { name: /Add badge/ });
  await chip.focus();
  await page.keyboard.press("b");
  await expect(page.getByRole("status").filter({ hasText: "before" })).toContainText("Add badge");
  await page.waitForFunction(() => window.__klein.layers === 3); // the badge is not in the picture
  await page.keyboard.press("b");
  await page.waitForFunction(() => window.__klein.layers === 4);
  await page.keyboard.press("Enter");
  await expect(chip).toHaveAccessibleName(/accepted/);
  await expect(lane.getByRole("button", { name: "Accept all" })).toBeHidden();
});

test("a chip that adds brand issues is marked with their count", async ({ page }) => {
  const agent = await klein.agent("claude-code");
  await show(page, agent);
  await agent.apply(doc, "Brand rules", [
    { op: "set", id: "doc", props: { brand: { palette: ["#FFFFFF", "#0F2A33"], grid: 8 } } },
  ]);
  await agent.apply(doc, "Off brand badge", [
    {
      op: "create",
      kind: "rect",
      name: "Badge",
      at: { parent: "n_home" },
      props: { w: 41, h: 20, fills: [{ kind: "solid", color: "#C2410C" }] },
    },
  ]);
  const lane = page.getByLabel("Agent lane");
  const chip = lane.getByRole("button", { name: /Off brand badge/ });
  await expect(chip).toHaveAccessibleName(/applied, 2 off brand/);
  await expect(chip.getByText("2 off brand")).toBeVisible();
  await expect(lane.getByRole("button", { name: /Brand rules/ })).not.toHaveAccessibleName(/off brand/);
});

test("a chip's menu shows its transaction compared: before, after and what changed", async ({ page }) => {
  const agent = await klein.agent("claude-code");
  await show(page, agent);
  await agent.apply(doc, "Paint card", [
    { op: "set", id: "n_card", props: { fills: [{ kind: "solid", color: "#C2410C" }] } },
  ]);
  await page
    .getByLabel("Agent lane")
    .getByRole("button", { name: /Paint card/ })
    .click();
  const thumb = page.getByRole("menu").getByRole("img", { name: /Paint card.*before, after/ });
  await expect(thumb).toBeVisible();
  expect(await thumb.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(100);
});

test("a transaction deleting a page waits for approval and fails cleanly on denial", async ({ page }) => {
  const agent = await klein.agent("claude-code");
  await show(page, agent);
  const made = await agent.apply(doc, "Add archive", [
    { op: "create", ref: "$p", kind: "page", name: "Archive", at: { parent: "doc" } },
    { op: "create", kind: "rect", name: "Old", at: { parent: "$p" } },
  ]);
  const remove = [{ op: "delete", id: made.refs.$p }];
  const began = Date.now();
  const refused = agent.apply(doc, "Tidy up", remove).then(
    () => "applied",
    (e: Error) => e.message,
  );
  const prompt = page.getByRole("dialog");
  await expect(prompt).toContainText("Claude Code");
  await expect(prompt).toContainText("Tidy up");
  await expect(prompt).toContainText("Delete page Archive (1 layer)");
  await expect(prompt.getByRole("button", { name: "Deny" })).toBeFocused(); // the safe answer has the focus
  expect(await pageNames(agent)).toContain("Archive"); // it has not happened yet
  await expect(prompt).toHaveCSS("opacity", "1");
  expect(await axe(page, "dialog")).toEqual([]);

  // nobody but the person's tab can answer: no cookie, no socket; and the tool takes no such argument
  const key = new URL(page.url()).searchParams.get("doc");
  const status = await new Promise((done) => {
    const ws = new WebSocket(`ws://127.0.0.1:${new URL(page.url()).port}/ws?doc=${key}`, {
      headers: { origin: new URL(page.url()).origin }, // even saying it comes from the editor's own page
    });
    ws.on("unexpected-response", (_, res) => done(res.statusCode));
    ws.on("open", () => done("open"));
    ws.on("error", () => {});
  });
  expect(status).toBe(401);
  // an argument that claims approval is not one: arguments the tool does not take are refused, nothing applied
  const claimed = agent.call("klein_apply", { doc, label: "Tidy up", ops: remove, approve: true }).then(
    () => "applied",
    (e: Error) => e.message,
  );
  await page.waitForTimeout(300);
  expect(await pageNames(agent)).toContain("Archive");

  await prompt.getByRole("button", { name: "Deny" }).click();
  const message = await refused;
  expect(message).toContain("approval-denied");
  expect(message).toContain("refused");
  expect(await claimed).toMatch(/bad-value.*Unrecognized key: \\"approve\\"/);
  expect(Date.now() - began).toBeLessThan(20_000);
  await expect(prompt).toBeHidden();
  expect(await pageNames(agent)).toContain("Archive");

  // asked again and allowed, it goes through
  const allowed = agent.apply(doc, "Tidy up", remove);
  await page.getByRole("dialog").getByRole("button", { name: "Allow change" }).click();
  expect((await allowed).applied).toBe(true);
  expect(await pageNames(agent)).not.toContain("Archive");
});

test("with the setting on auto a destructive transaction applies without asking", async ({ page }) => {
  const agent = await klein.agent("claude-code");
  await show(page, agent);
  const made = await agent.apply(doc, "Add archive", [
    { op: "create", ref: "$p", kind: "page", name: "Archive", at: { parent: "doc" } },
  ]);
  await page.getByRole("button", { name: /^View/ }).click();
  await page.getByRole("menuitemcheckbox", { name: "Ask before destructive changes" }).click();
  await agent.apply(doc, "Tidy up", [{ op: "delete", id: made.refs.$p }]);
  expect(await pageNames(agent)).not.toContain("Archive");
  await expect(page.getByRole("dialog")).toBeHidden();
  // the setting is the person's and outlives the page
  await page.reload();
  await page.waitForFunction(ready);
  await page.getByRole("button", { name: /^View/ }).click();
  await expect(
    page.getByRole("menuitemcheckbox", { name: "Ask before destructive changes" }),
  ).not.toBeChecked();
});

test("an agent's comment is a chip in the lane, and neither a page nor a layer", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const agent = await klein.agent("claude-code");
  await show(page, agent);
  const open = { kind: "comment", prop: { name: "resolved", equals: false } };
  await agent.apply(doc, "Ask for a red card", [
    { op: "create", kind: "comment", at: { parent: "doc" }, props: { text: "Make it red", on: "n_card" } },
  ]);
  const chip = page.getByLabel("Agent lane").getByRole("button", { name: /Ask for a red card/ });
  await expect(chip).toHaveAccessibleName(/applied/);
  await expect(page.getByRole("navigation", { name: "Pages" })).toBeHidden(); // still one page
  await expect(page.getByRole("treeitem", { name: /comment/i })).toHaveCount(0);

  await chip.click();
  await page.getByRole("menuitem", { name: /^Revert/ }).click();
  await expect(chip).toHaveAccessibleName(/reverted/);
  expect((await agent.call("klein_find_nodes", { doc, where: open })).matches).toEqual([]);
  expect(errors).toEqual([]);
});
