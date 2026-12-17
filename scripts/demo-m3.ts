// The M3 acceptance demo: an agent designs a screen while the editor is open, and the editor shows each
// change as it lands. Scripted so it can be re-run: it starts its own daemon in a temp dir, plays the agent
// over MCP (`klein mcp` on stdio, the same way Claude Code would), drives real Chrome with Playwright and
// stops everything it started.
//
//   npm run build && node scripts/demo-m3.ts     writes docs/demo/m3-*.png and docs/demo/m3-live.webm
import { cpSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { ready, startKlein } from "../e2e/harness.ts";

const out = "docs/demo";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const solid = (color: string) => [{ kind: "solid", color }];
const DEEP = "#10362FFF";
const FOAM = "#EAF4EFFF";
const MIST = "#9DBDB1FF";
const SUN = "#F2B84BFF";
const INK = "#14161AFF";
type Op = Record<string, unknown>;
const text = (
  ref: string,
  parent: string,
  name: string,
  content: string,
  size: number,
  weight: number,
  color: string,
  more = {},
) =>
  ({
    op: "create",
    ref,
    kind: "text",
    name,
    at: { parent },
    props: { content, size, weight, fills: solid(color), ...more },
  }) as Op;
const frame = (ref: string, parent: string, name: string, props: Record<string, unknown>) =>
  ({ op: "create", ref, kind: "frame", name, at: { parent }, props }) as Op;

const klein = await startKlein();
const videos = mkdtempSync(join(tmpdir(), "klein-demo-video-"));
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"],
});
try {
  const agent = await klein.agent("claude-code");
  const doc = "tide-launch.klein";
  const { page: p1 } = await agent.call("klein_create_document", { doc, name: "Tide launch" });
  await agent.apply(doc, "Name the page", [{ op: "set", id: p1, name: "Landing" }]);

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    recordVideo: { dir: videos, size: { width: 1440, height: 900 } },
  });
  const page = await context.newPage();
  await page.goto(await agent.open(doc));
  await page.waitForFunction(() => !!window.__klein);
  await sleep(600);
  const shot = (name: string) => page.screenshot({ path: `${out}/${name}.png` });
  await shot("m3-1-before");

  // each step is one transaction: one chip in the lane
  const ids: Record<string, string> = {};
  const step = async (label: string, ops: Op[], pause = 900) => {
    // refs from earlier steps are ids by now
    const resolved = JSON.parse(JSON.stringify(ops), (_k, v) =>
      typeof v === "string" && ids[v] ? ids[v] : v,
    );
    const r = await agent.apply(doc, label, resolved);
    Object.assign(ids, r.refs);
    await sleep(pause);
  };
  await step("Add frame Hero", [
    frame("$hero", p1, "Hero", {
      x: 0,
      y: 0,
      w: 1440,
      h: 900,
      fills: solid(DEEP),
      layout: "column",
      padding: [40, 96, 96, 96],
      gap: 28,
      clip: true,
    }),
  ]);
  await page.waitForFunction(ready);
  await step("Add nav", [
    frame("$nav", "$hero", "Nav", { w: "fill", h: "hug", layout: "row", gap: 40, crossAlign: "center" }),
    text("$brand", "$nav", "Brand", "Tide", 24, 700, FOAM, { w: "fill" }),
    text("$n1", "$nav", "Sampler", "Sampler", 16, 500, MIST),
    text("$n2", "$nav", "Sounds", "Sounds", 16, 500, MIST),
    text("$n3", "$nav", "Support", "Support", 16, 500, MIST),
  ]);
  await step("Add headline", [
    frame("$gap", "$hero", "Spacer", { w: "fill", h: 96 }),
    text("$headline", "$hero", "Headline", "Sample\nthe room.", 136, 600, FOAM, { lineHeight: 1 }),
    text(
      "$sub",
      "$hero",
      "Subhead",
      "A pocket sampler with eight pads, one knob and a microphone that is always listening.",
      24,
      400,
      MIST,
      { w: 620, lineHeight: 1.4 },
    ),
  ]);
  await step("Add pre-order button", [
    frame("$cta", "$hero", "Pre-order button", {
      w: "hug",
      h: 56,
      radius: 28,
      fills: solid(FOAM),
      layout: "row",
      padding: [0, 28, 0, 28],
      crossAlign: "center",
    }),
    text("$ctaLabel", "$cta", "Label", "Pre-order for $249", 18, 600, DEEP),
  ]);
  await step("Add frame Pricing", [
    frame("$pricing", p1, "Pricing", {
      x: 1560,
      y: 0,
      w: 960,
      h: 900,
      fills: solid("#F6F4EEFF"),
      layout: "column",
      padding: [72, 64, 72, 64],
      gap: 40,
    }),
    text("$pick", "$pricing", "Pick your Tide", "Pick your Tide", 56, 600, INK),
    frame("$plans", "$pricing", "Plans", { w: "fill", h: "hug", layout: "row", gap: 20 }),
  ]);
  const plan = (i: number, name: string, price: string, note: string): Op[] => [
    frame(`$plan${i}`, "$plans", name, {
      w: "fill",
      h: 320,
      radius: 16,
      fills: solid("#FFFFFFFF"),
      strokes: solid("#14161A1F"),
      strokeWidth: 1,
      layout: "column",
      padding: [24, 24, 24, 24],
      gap: 8,
    }),
    text(`$plan${i}n`, `$plan${i}`, "Name", name, 18, 500, "#4A4F5AFF"),
    text(`$plan${i}p`, `$plan${i}`, "Price", price, 44, 600, INK),
    text(`$plan${i}d`, `$plan${i}`, "Note", note, 15, 400, "#6B7280FF", { w: "fill", lineHeight: 1.4 }),
  ];
  await step(
    "Add plans",
    [
      ...plan(1, "Tide", "$249", "The sampler, a cable and a strap."),
      ...plan(2, "Tide + case", "$289", "With the felt case that doubles as a stand."),
      ...plan(3, "Studio pair", "$449", "Two samplers that sync over one cable."),
    ],
    250,
  );
  await shot("m3-2-live"); // mid-edit: the rose edge and label on what was just added, the chips, "working"
  await sleep(900);
  await step("Tighten headline", [{ op: "set", id: "$headline", props: { size: 148, lineHeight: 0.94 } }]);
  await step("Warm the button", [
    { op: "set", id: "$cta", props: { fills: solid(SUN) } },
    { op: "set", id: "$ctaLabel", props: { fills: solid(INK) } },
  ]);
  await step("Feature the middle plan", [
    { op: "set", id: "$plan2", props: { fills: solid(DEEP), strokes: [] } },
    { op: "set", id: "$plan2n", props: { fills: solid(MIST) } },
    { op: "set", id: "$plan2p", props: { fills: solid(FOAM) } },
    { op: "set", id: "$plan2d", props: { fills: solid(MIST) } },
  ]);
  await sleep(1800); // the last edits fade

  // the lane is a record: pointing at a chip shows what that transaction touched
  await page
    .getByLabel("Agent lane")
    .getByRole("button", { name: /Add plans/ })
    .hover();
  await sleep(400);
  await shot("m3-3-chip-hover");
  await page.mouse.move(720, 300);

  // after: the person looks around. Select the button; the tree opens to it and the inspector reads it.
  const at = await page.evaluate((id) => window.__klein.screenRect(id), ids.$cta as string);
  const box = await page.locator("canvas").boundingBox();
  if (at && box) await page.mouse.click(box.x + at.x + 8, box.y + at.y + at.h / 2);
  await sleep(500);
  await shot("m3-4-after");
  await page.emulateMedia({ colorScheme: "dark" });
  await sleep(400);
  await shot("m3-5-dark");

  const numbers = await page.evaluate(() => ({ gl: window.__klein.gl, latencies: window.__klein.latencies }));
  console.log(`renderer: ${numbers.gl}`);
  console.log(`edit to screen, ms: ${numbers.latencies.join(" ")}`);
  await context.close(); // finishes the video
  const video = readdirSync(videos).find((f) => f.endsWith(".webm"));
  if (video) cpSync(join(videos, video), `${out}/m3-live.webm`);
  cpSync(join(klein.root, doc), "fixtures/tide-launch.klein");
} finally {
  await browser.close();
  await klein.stop();
  rmSync(videos, { recursive: true, force: true });
}
