// A brand font (Noto Serif, imported as WOFF2) end to end: the exported React page draws it, its text box as wide
// as Klein lays it out; the video's frames are painted in it by the daemon's headless browser.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { evaluate, type Id, parse } from "@klein/core";
import { stillEnv } from "@klein/host";
import { expect, test } from "@playwright/test";
import { serveApp } from "./codegen-app.ts";
import { type Klein, startKlein } from "./harness.ts";

const doc = "hello.klein";
const WORDS = "Hamburgefonstiv";
let klein: Klein;
let server: Awaited<ReturnType<typeof serveApp>> | undefined;
test.beforeEach(async () => {
  klein = await startKlein("fixtures/hello.klein", "fixtures/fonts/NotoSerif-Regular.woff2");
});
test.afterEach(async () => {
  await server?.close();
  server = undefined;
  await klein.stop();
});

async function brandAgent() {
  const agent = await klein.agent();
  const font = await agent.call("klein_import_asset", { doc, path: "NotoSerif-Regular.woff2" });
  expect(font).toMatchObject({ kind: "font", family: "Noto Serif", licence: "OFL-1.1" });
  return { agent, font };
}
/** The width Klein lays the text out at, in `font`, from the saved file. */
async function kleinWidth(id: string, font: string) {
  const parsed = parse(JSON.parse(readFileSync(join(klein.root, doc), "utf8")));
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems));
  const nodes = new Map(parsed.doc.nodes);
  const node = nodes.get(id as Id);
  if (!node) throw new Error(`no ${id}`);
  nodes.set(id as Id, { ...node, props: { ...node.props, font } });
  const d = { ...parsed.doc, nodes };
  return evaluate(d, id as Id, 0, await stillEnv(join(klein.root, `${doc}.assets`), d)).size.w;
}

test("the exported page draws the brand font, its text as wide as Klein lays it out", async ({ page }) => {
  test.setTimeout(120_000);
  const { agent, font } = await brandAgent();
  await agent.apply(doc, "Serif title", [
    { op: "set", id: "n_title", props: { content: WORDS, font: "Noto Serif", size: 40 } },
  ]);
  const r = await agent.call("klein_export", { doc, target: "n_home", format: "react", save_as: "app" });
  const out = join(klein.root, "klein-out", "app");
  expect(r.files).toContain(`fonts/${font.hash}.woff2`);
  const files = (r.files as string[]).map((path) => {
    const bytes = readFileSync(join(out, path));
    if (path.startsWith("fonts/")) return { path, text: new Uint8Array(bytes) };
    // the screen is Home; the app's entry renders <Settings />
    const text = bytes.toString("utf8");
    return {
      path,
      text: path === "index.ts" ? `${text}\nexport { Home as Settings } from "./Home";\n` : text,
    };
  });
  server = await serveApp(files);
  await page.goto(server.url);
  const title = page.getByText(WORDS);
  await title.waitFor();
  const loaded = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts]
      .filter((f) => f.family.replace(/"/g, "") === "Noto Serif")
      .map((f) => f.status);
  });
  expect(loaded).toEqual(["loaded"]);
  const width = (await title.boundingBox())?.width ?? 0;
  const brand = await kleinWidth("n_title", "Noto Serif");
  const fallback = await kleinWidth("n_title", "Hanken Grotesk");
  console.log(JSON.stringify({ browser: width, klein: brand, fallback }));
  expect(Math.abs(brand - fallback)).toBeGreaterThan(5);
  expect(Math.abs(width - brand)).toBeLessThanOrEqual(1);
});

test("the video's frames are drawn in the brand font", async () => {
  test.setTimeout(180_000);
  const { agent } = await brandAgent();
  const text = (font: string) => ({
    op: "create",
    ref: "$title",
    kind: "text",
    at: { parent: "$scene" },
    props: { x: 20, y: 40, content: WORDS, font, size: 96, fills: [{ kind: "solid", color: "#111111" }] },
  });
  const { refs } = await agent.apply(doc, "A serif title card", [
    {
      op: "create",
      ref: "$scene",
      kind: "scene",
      name: "Card",
      at: { parent: "doc" },
      props: { w: 800, h: 200, duration: 0.1, fps: 10, background: "#FFFFFF" },
    },
    text("Noto Serif"),
  ]);
  const { $scene: scene, $title: title } = refs as { $scene: string; $title: string };
  const started = await agent.call("klein_export", {
    doc,
    target: scene,
    format: "mp4",
    save_as: "card.mp4",
  });
  let job: { state: string; error?: string } | undefined;
  for (const end = Date.now() + 150_000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    job = await agent.call("klein_job", { id: started.job });
    if (job && !["queued", "running"].includes(job.state)) break;
  }
  expect(job, job?.error).toMatchObject({ state: "done" });
  const rgb = (args: string[], input?: Buffer) =>
    execFileSync("ffmpeg", ["-v", "error", ...args, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], {
      maxBuffer: 1 << 26,
      ...(input ? { input } : {}),
    });
  const frame = rgb(["-i", join(klein.root, "klein-out", "card.mp4"), "-frames:v", "1"]);
  const still = async () => {
    const r = await agent.raw("klein_render_image", { doc, target: scene, t: 0, max_px: 800 });
    const png = Buffer.from(r.content.find((c: { type: string }) => c.type === "image").data, "base64");
    return rgb(["-f", "png_pipe", "-i", "-"], png);
  };
  const psnr = (a: Buffer, b: Buffer) => {
    expect(a.length).toBe(b.length);
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += ((a[i] as number) - (b[i] as number)) ** 2;
    return sum === 0 ? Infinity : 10 * Math.log10((255 * 255) / (sum / a.length));
  };
  const brand = psnr(frame, await still());
  // the same card in the fallback font: what the frame would be had the browser not loaded the brand font
  await agent.apply(doc, "Sans title", [{ op: "set", id: title, props: { font: "Hanken Grotesk" } }]);
  const fallback = psnr(frame, await still());
  console.log(JSON.stringify({ brand, fallback }));
  expect(brand).toBeGreaterThanOrEqual(35);
  expect(fallback).toBeLessThan(brand - 5);
});
