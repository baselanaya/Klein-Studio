// The MCP App preview in Chrome under a fake host: the page is put in a sandboxed iframe as hosts do, and the
// host's side of the postMessage JSON-RPC is played here. packages/mcp/test/preview.test.ts covers the server.
import { expect, type Page, test } from "@playwright/test";
import { PREVIEW_HTML } from "../packages/mcp/src/preview.ts";

// a 2 × 2 PNG, so an image that loaded has a width
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFElEQVR4nGP4z8DAAMIM/////w8AH+4F+7C4l8kAAAAASUVORK5CYII=";
const image = { type: "image", data: PNG, mimeType: "image/png" };
const text = (value: unknown) => ({ type: "text", text: JSON.stringify(value) });

// a page of its own origin, as a host's is: Chrome fails a sandboxed srcdoc frame in about:blank
const HOST = "http://host.test/";
test.beforeEach(({ page }) =>
  page.route(HOST, (r) =>
    r.fulfill({
      contentType: "text/html",
      body: '<!doctype html><iframe sandbox="allow-scripts" style="width:800px;height:700px"></iframe>',
    }),
  ),
);

/**
 * Loads the preview in a host page that answers ui/initialize, then posts the call's input and result; every
 * tools/call the page makes is kept in `window.calls` and answered from `answers` by tool name.
 */
async function host(page: Page, input: unknown, result: unknown, answers: Record<string, unknown> = {}) {
  await page.goto(HOST);
  await page.evaluate(
    ({ html, input, result, answers }) => {
      const frame = document.querySelector("iframe") as HTMLIFrameElement;
      const w = window as unknown as { calls: unknown[]; protocol: string[] };
      w.calls = [];
      w.protocol = [];
      window.addEventListener("message", (e) => {
        if (e.source !== frame.contentWindow) return;
        const m = e.data;
        const reply = (value: unknown) =>
          frame.contentWindow?.postMessage({ jsonrpc: "2.0", id: m.id, result: value }, "*");
        const post = (method: string, params: unknown) =>
          frame.contentWindow?.postMessage({ jsonrpc: "2.0", method, params }, "*");
        if (m.method !== "ui/notifications/size-changed") w.protocol.push(m.method);
        if (m.method === "ui/initialize")
          reply({
            protocolVersion: "2026-01-26",
            hostInfo: { name: "test-host", version: "1" },
            hostCapabilities: {},
          });
        else if (m.method === "ui/notifications/initialized") {
          post("ui/notifications/tool-input", { arguments: input });
          post("ui/notifications/tool-result", result);
        } else if (m.method === "tools/call") {
          w.calls.push(m.params);
          reply(answers[m.params.name] ?? { isError: true, content: [{ type: "text", text: "no answer" }] });
        }
      });
      frame.srcdoc = html;
    },
    { html: PREVIEW_HTML, input, result, answers },
  );
  return page.frameLocator("iframe");
}
const calls = (page: Page) => page.evaluate(() => (window as unknown as { calls: unknown[] }).calls);
const loaded = (img: ReturnType<ReturnType<Page["frameLocator"]>["locator"]>) =>
  img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0);

test("a change: the label as text, before and after from the server, and revert through klein_revert", async ({
  page,
}) => {
  const label = '<img src=x onerror="parent.hacked=1"> Add pricing card';
  const applied = {
    rev: 7,
    applied: true,
    refs: { $card: "n9" },
    summary: { created: 3, updated: 1, moved: 0, deleted: 0 },
    changes: [],
    changes_truncated: false,
    issues: [],
  };
  const app = await host(
    page,
    { doc: "design/app.klein", label, ops: [], render: "$card" },
    { content: [image, text(applied)], structuredContent: applied },
    {
      klein_render_image: { content: [image, text({ width: 2, height: 2, rev: 7, changed: [] })] },
      klein_get_history: { content: [text({ rev: 7, entries: [{ rev: 7, mine: true }] })] },
      klein_revert: { content: [text({ rev: 8, reverted: [{ rev: 7, label }], skipped: [] })] },
    },
  );
  await expect(app.locator("h1")).toHaveText(label);
  await expect(app.getByText("revision 7 · 3 created, 1 updated, 0 moved, 0 deleted")).toBeVisible();
  // the after came with the result; the before beside it is asked of the server, for the node the change rendered
  const both = app.getByRole("img", { name: "Before, after and what changed" });
  await expect(both).toBeVisible();
  expect(await loaded(both)).toBe(true);
  expect(await app.locator("img").count()).toBe(1); // the label made no element
  expect(await page.evaluate(() => (window as unknown as { hacked?: number }).hacked)).toBeUndefined();
  expect(await calls(page)).toEqual([
    { name: "klein_render_image", arguments: { doc: "design/app.klein", target: "n9", compare_to: 6 } },
  ]);

  await app.getByRole("button", { name: "Revert" }).click();
  await expect(app.getByRole("status")).toHaveText("Reverted.");
  expect((await calls(page)).slice(1)).toEqual([
    { name: "klein_get_history", arguments: { doc: "design/app.klein" } },
    { name: "klein_revert", arguments: { doc: "design/app.klein", steps: 1 } },
  ]);
  await expect(app.getByRole("button", { name: "Approve" })).toBeDisabled();
  expect(
    await page.evaluate(() => (window as unknown as { protocol: string[] }).protocol.slice(0, 2)),
  ).toEqual(["ui/initialize", "ui/notifications/initialized"]);
});

test("a revert is refused once the change is not the agent's newest, or when the server says no", async ({
  page,
}) => {
  const applied = {
    rev: 3,
    applied: true,
    refs: {},
    summary: { created: 0, updated: 1, moved: 0, deleted: 0 },
  };
  const refusal = {
    problems: [{ code: "not-allowed", message: "klein_revert is not one of this persona's tools" }],
  };
  const history = (rev: number) => ({ content: [text({ rev, entries: [{ rev, mine: true }] })] });
  let app = await host(
    page,
    { doc: "a.klein", label: "Tweak", ops: [] },
    { content: [text(applied)] },
    { klein_get_history: history(3), klein_revert: { isError: true, content: [text(refusal)] } },
  );
  await expect(app.getByRole("figure")).toHaveCount(0); // no render asked: no picture, and no call for one
  await app.getByRole("button", { name: "Revert" }).click();
  await expect(app.getByRole("status")).toHaveText(
    "Not reverted: klein_revert is not one of this persona's tools",
  );

  // the agent changed the document again since: undoing its newest would undo the wrong change
  app = await host(
    page,
    { doc: "a.klein", label: "Tweak", ops: [] },
    { content: [text(applied)] },
    {
      klein_get_history: history(4),
    },
  );
  await app.getByRole("button", { name: "Revert" }).click();
  await expect(app.getByRole("status")).toContainText("no longer this agent's newest change");
  expect((await calls(page)).map((c) => (c as { name: string }).name)).toEqual(["klein_get_history"]);

  app = await host(page, { doc: "a.klein", label: "Tweak", ops: [] }, { content: [text(applied)] });
  await app.getByRole("button", { name: "Approve" }).click();
  await expect(app.getByRole("status")).toHaveText("Approved.");
  await expect(app.getByRole("button", { name: "Revert" })).toBeDisabled();
  expect(await calls(page)).toEqual([]);
});

test("a filmstrip of a scene shows with its times; a render has nothing to approve or revert", async ({
  page,
}) => {
  const strip = { width: 2, height: 2, rev: 5, times: [0, 0.5, 1], duration: 1, fps: 60 };
  const app = await host(
    page,
    { doc: "a.klein", target: "s1", frames: 3 },
    { content: [image, text(strip)], structuredContent: strip },
  );
  const img = app.getByRole("img", { name: "Filmstrip" });
  await expect(img).toBeVisible();
  expect(await loaded(img)).toBe(true);
  await expect(app.getByText("0 s, 0.5 s, 1 s")).toBeVisible();
  await expect(app.getByRole("button")).toHaveCount(0);
});
