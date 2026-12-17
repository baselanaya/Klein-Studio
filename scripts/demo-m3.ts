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
// a harbour ferry's winter timetable: a chalk poster, and the departures board beside it
const CHALK = "#DCE5E8FF";
const INK = "#13232EFF";
const SLATE = "#4F6470FF";
const BOARD = "#13232EFF";
const CARD = "#1C3240FF";
const MUTED = "#9FB4BFFF";
const BUOY = "#D2412CFF";
const MONO = "Commit Mono";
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
  const doc = "ferry-timetable.klein";
  const { page: p1 } = await agent.call("klein_create_document", { doc, name: "Ferry timetable" });
  await agent.apply(doc, "Name the page", [{ op: "set", id: p1, name: "Winter" }]);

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
  await step("Add frame Poster", [
    frame("$poster", p1, "Poster", {
      x: 0,
      y: 0,
      w: 1440,
      h: 900,
      fills: solid(CHALK),
      layout: "column",
      padding: [40, 96, 96, 96],
      gap: 28,
      clip: true,
    }),
  ]);
  await page.waitForFunction(ready);
  await step("Add header", [
    frame("$nav", "$poster", "Header", { w: "fill", h: "hug", layout: "row", gap: 40, crossAlign: "center" }),
    text("$route", "$nav", "Route", "Route 3  ·  North Quay to Island Pier", 18, 600, INK, { w: "fill" }),
    text("$n1", "$nav", "Timetable", "Timetable", 16, 500, SLATE),
    text("$n2", "$nav", "Fares", "Fares", 16, 500, SLATE),
    text("$n3", "$nav", "Closures", "Closures", 16, 500, SLATE),
  ]);
  await step("Add headline", [
    frame("$gap", "$poster", "Spacer", { w: "fill", h: "fill" }), // a poster: the words sit at the foot
    text("$headline", "$poster", "Headline", "Fourteen minutes\nacross the bay.", 136, 600, INK, {
      lineHeight: 1,
    }),
    text(
      "$sub",
      "$poster",
      "Subhead",
      "The winter timetable runs from 1 November to 31 March. Boats leave North Quay every forty minutes from 06:40; bikes ride free.",
      22,
      400,
      SLATE,
      { w: 640, lineHeight: 1.45 },
    ),
  ]);
  await step("Add departures button", [
    frame("$cta", "$poster", "Departures button", {
      w: "hug",
      h: 56,
      radius: 28,
      fills: solid(INK),
      layout: "row",
      padding: [0, 28, 0, 28],
      crossAlign: "center",
    }),
    text("$ctaLabel", "$cta", "Label", "Today's departures", 18, 600, CHALK),
  ]);
  await step("Add frame Board", [
    frame("$board", p1, "Board", {
      x: 1560,
      y: 0,
      w: 960,
      h: 900,
      fills: solid(BOARD),
      layout: "column",
      padding: [72, 64, 72, 64],
      gap: 40,
    }),
    text("$from", "$board", "Title", "First boats from\nNorth Quay", 52, 600, CHALK, { lineHeight: 1.05 }),
    frame("$days", "$board", "Days", { w: "fill", h: "hug", layout: "row", gap: 20 }),
  ]);
  const day = (i: number, name: string, first: string, every: string, last: string): Op[] => [
    frame(`$day${i}`, "$days", name, {
      w: "fill",
      h: 360,
      radius: 16,
      fills: solid(CARD),
      strokes: solid("#FFFFFF1F"),
      strokeWidth: 1,
      layout: "column",
      padding: [24, 24, 24, 24],
      gap: 8,
    }),
    text(`$day${i}n`, `$day${i}`, "Day", name, 18, 500, MUTED),
    text(`$day${i}t`, `$day${i}`, "First boat", first, 56, 400, CHALK, { font: MONO }),
    text(`$day${i}d`, `$day${i}`, "Then", every, 15, 400, MUTED, { w: "fill", lineHeight: 1.45 }),
    frame(`$day${i}s`, `$day${i}`, "Spacer", { w: "fill", h: "fill" }),
    text(`$day${i}l`, `$day${i}`, "Last label", "Last boat back", 13, 500, MUTED),
    text(`$day${i}b`, `$day${i}`, "Last boat", last, 28, 400, CHALK, { font: MONO }),
  ];
  await step(
    "Add days",
    [
      ...day(1, "Weekdays", "06:40", "Then every 40 minutes.", "22:20"),
      ...day(2, "Saturday", "07:20", "Every 40 minutes, and two late boats for the night market.", "23:40"),
      ...day(3, "Sunday", "08:00", "Once an hour. No boats on 25 December.", "20:00"),
    ],
    250,
  );
  await shot("m3-2-live"); // mid-edit: the rose edge and label on what was just added, the chips, "working"
  await sleep(900);
  await step("Tighten headline", [{ op: "set", id: "$headline", props: { size: 148, lineHeight: 0.94 } }]);
  await step("Buoy red button", [{ op: "set", id: "$cta", props: { fills: solid(BUOY) } }]);
  await step("Mark Saturday", [
    { op: "set", id: "$day2", props: { fills: solid(BUOY), strokes: [] } },
    ...["$day2n", "$day2d", "$day2l"].map((id) => ({ op: "set", id, props: { fills: solid(CHALK) } })),
  ]);
  await step("Add fares", [
    frame("$push", "$board", "Spacer", { w: "fill", h: "fill" }),
    frame("$fares", "$board", "Fares", { w: "fill", h: "hug", layout: "row", gap: 32 }),
    ...[
      ["Adult", "3.20"],
      ["Child", "1.60"],
      ["Bike", "free"],
    ].flatMap(([who, fare], i) => [
      frame(`$fare${i}`, "$fares", who as string, { w: "fill", h: "hug", layout: "column", gap: 4 }),
      text(`$fare${i}w`, `$fare${i}`, "Who", who as string, 15, 500, MUTED),
      text(`$fare${i}f`, `$fare${i}`, "Fare", fare as string, 28, 400, CHALK, { font: MONO }),
    ]),
  ]);

  await sleep(1800); // the last edits fade

  // the lane is a record: pointing at a chip shows what that transaction touched
  await page
    .getByLabel("Agent lane")
    .getByRole("button", { name: /Add days/ })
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

  const numbers = await page.evaluate(() => ({ gl: window.__klein.gl, latencies: window.__klein.latencies }));
  console.log(`renderer: ${numbers.gl}`);
  console.log(`edit to screen, ms: ${numbers.latencies.join(" ")}`);
  await context.close(); // finishes the video
  const video = readdirSync(videos).find((f) => f.endsWith(".webm"));
  if (video) cpSync(join(videos, video), `${out}/m3-live.webm`);
  cpSync(join(klein.root, doc), "fixtures/ferry-timetable.klein");
} finally {
  await browser.close();
  await klein.stop();
  rmSync(videos, { recursive: true, force: true });
}
