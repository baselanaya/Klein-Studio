// The M9 acceptance demo: the settings screen rebuilt on components and variables (fixtures/settings-system.klein).
// An instance with its overrides, a card bound to variables, the variables panel, the accent changed once and
// rippling through the canvas and the 3D phone, and the exported React + Tailwind code built and shown next to
// Klein's own render. Scripted so it can be re-run: its own daemon in a temp dir, everything it started stopped.
//
//   npm run build && node scripts/demo-m9.ts
//   writes docs/demo/m9-*.png and docs/demo/m9-export/
import { cpSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { CodeFile } from "@klein/codegen";
import { chromium, type Page } from "@playwright/test";
import { serveApp } from "../e2e/codegen-app.ts";
import { painted, startKlein } from "../e2e/harness.ts";

const out = "docs/demo";
const doc = "settings-system.klein";
const SCREEN = "n_6lxnp4";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const klein = await startKlein(`fixtures/${doc}`);
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--use-angle=vulkan", "--ignore-gpu-blocklist", "--enable-gpu"],
});
let app: Awaited<ReturnType<typeof serveApp>> | undefined;
try {
  const agent = await klein.agent("claude-code");
  await agent.apply(doc, "Settings on a phone", [
    {
      op: "create",
      ref: "$scene",
      kind: "scene",
      name: "On a phone",
      at: { parent: "doc" },
      props: { background: "#0E0F12" },
    },
    { op: "create", ref: "$stage", kind: "stage", name: "Stage", at: { parent: "$scene" } },
    {
      op: "create",
      kind: "camera",
      name: "Camera",
      at: { parent: "$stage" },
      props: { position: [9, 3, 30], lookAt: [0, 0, 0] },
    },
    {
      op: "create",
      kind: "device",
      name: "Phone",
      at: { parent: "$stage" },
      props: { model: "phone", screen: SCREEN },
    },
  ]);

  // the exported code, as an agent asks for it, committed as the example
  const exported = await agent.call("klein_export", {
    doc,
    target: SCREEN,
    format: "react",
    save_as: "settings",
  });
  console.log(JSON.stringify(exported));
  rmSync(`${out}/m9-export`, { recursive: true, force: true });
  cpSync(join(klein.root, exported.path), `${out}/m9-export`, { recursive: true });

  // built with Vite and Tailwind and shown beside Klein's own render of the same frame
  const still = await agent.raw("klein_render_image", { doc, target: SCREEN, scale: 2, max_px: 1688 });
  const png = Buffer.from(still.content.find((c: { type: string }) => c.type === "image").data, "base64");
  const files: CodeFile[] = (exported.files as string[]).map((path) => ({
    path,
    text: readFileSync(join(klein.root, exported.path, path), "utf8"),
  }));
  app = await serveApp(
    files,
    `<div className="flex gap-16 p-12 min-h-screen bg-[#0E0F12] font-hanken-grotesk text-[#B3B7BF] text-[15px]">
  <figure className="flex flex-col gap-3"><img src="/klein.png" width={390} height={844} /><figcaption>Klein</figcaption></figure>
  <figure className="flex flex-col gap-3"><Settings /><figcaption>Exported React + Tailwind, in Chrome</figcaption></figure>
</div>`,
    { "klein.png": png },
  );
  const side = await browser.newPage({ viewport: { width: 1000, height: 1000 }, deviceScaleFactor: 2 });
  await side.goto(app.url);
  await side.evaluate(() => document.fonts.ready);
  await sleep(300);
  await side.screenshot({ path: `${out}/m9-5-export-side-by-side.png` });

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await page.goto(await agent.open(doc));
  await page.waitForFunction(painted);
  await sleep(1500); // the view fits the frame with a glide; points are read once it rests
  /** A point on the screen frame, as fractions of its 390 x 844 at the page's origin. */
  const at = async (p: Page, fx: number, fy: number) => {
    const v = await p.evaluate(() => window.__klein.view);
    const box = await p.locator("canvas").first().boundingBox();
    if (!box) throw new Error("no canvas");
    return { x: box.x + (fx * 390 - v.x) * v.zoom, y: box.y + (fy * 844 - v.y) * v.zoom };
  };
  const click = async (fx: number, fy: number) => {
    const p = await at(page, fx, fy);
    await page.mouse.click(p.x, p.y);
    await sleep(300);
  };

  // 1: an instance of the setting row, its label and value overridden
  await click(0.5, 0.437); // the Language row: an instance of Setting row
  await page.screenshot({ path: `${out}/m9-1-instance.png` });

  // 2: a card bound to the Surface, Border and Radius variables, and the menu that binds a field
  await page.keyboard.press("Escape");
  await click(0.045, 0.179); // the profile card, beside its avatar
  await sleep(300);
  await page.screenshot({ path: `${out}/m9-2-binding.png` });
  await page.keyboard.press("Escape");

  // 3: nothing selected: the variables; the accent changes once, and every toggle that is on follows
  await page.locator("canvas").first().focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press("Escape");
  const hex = page.getByRole("textbox", { name: "Accent hex" });
  await hex.fill("E0447C");
  await hex.press("Enter");
  await sleep(600);
  await page.screenshot({ path: `${out}/m9-3-variable-ripple.png` });

  // 4: and on the 3D phone
  await page
    .getByRole("navigation", { name: "Pages" })
    .getByRole("button", { name: /On a phone/ })
    .click();
  await page.waitForFunction(() => window.__klein.scene !== null && window.__klein.stage.renders > 0);
  await page.locator("canvas").first().focus();
  await page.keyboard.press("Shift+1"); // fit the scene
  await sleep(2500);
  await page.screenshot({ path: `${out}/m9-4-variable-on-phone.png` });
} finally {
  await app?.close();
  await browser.close();
  await klein.stop();
}
