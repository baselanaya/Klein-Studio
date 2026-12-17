// Rebuilding the M2 settings screen by hand (roadmap M5): the steps a person takes, scripted and counted.
// The owner times the same steps with a stopwatch; this run proves they exist and says how many there are.
// It builds the screen's body: the title and the three sections with their cards, rows, labels and values, and
// compares them with fixtures/settings.klein. What it leaves out is listed at the end.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { painted, startKlein } from "./harness.ts";

type N = {
  id: string;
  kind: string;
  name: string;
  parent: string | null;
  order: string;
  props: Record<string, unknown>;
};
const kids = (all: N[], id: string) =>
  all.filter((n) => n.parent === id).sort((a, b) => (a.order < b.order ? -1 : 1));
const first = (all: N[], id: string, kind: string) => kids(all, id).find((n) => n.kind === kind);
/** The sections of a settings screen as they read: heading, then the label and value of each row. */
function read(all: N[], content: N) {
  // 400 is the weight a text has when none is written
  const style = (n?: N) =>
    n && {
      content: n.props.content,
      size: n.props.size,
      weight: n.props.weight ?? 400,
      fills: n.props.fills,
    };
  return kids(all, content.id)
    .filter((section) => section.kind === "frame" && section.props.layout === "column")
    .map((section) => {
      const [headed, card] = kids(all, section.id) as [N, N];
      const heading = headed.kind === "text" ? headed : first(all, headed.id, "text");
      const rows = kids(all, card.id).filter((r) => kids(all, r.id).some((n) => n.kind === "text"));
      return {
        gap: section.props.gap,
        heading: style(heading),
        card: { layout: card.props.layout, radius: card.props.radius, fills: card.props.fills },
        rows: rows.map((row) => {
          const texts = kids(all, row.id).filter((n) => n.kind === "text");
          const { gap, h, padding, crossAlign, layout, w } = row.props;
          return {
            frame: { gap, h, padding, crossAlign, layout, w },
            label: { ...style(texts[0]), w: texts[0]?.props.w },
            value: style(texts[1]),
          };
        }),
      };
    });
}

test("the settings screen's body is rebuilt by hand, step by step", async ({ page }) => {
  test.setTimeout(180_000);
  const klein = await startKlein("fixtures/blank.klein");
  const agent = await klein.agent("claude-code");
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(String(e)));
  await page.goto(await agent.open("blank.klein"));
  await page.waitForFunction(painted);
  const started = Date.now();
  const nodes = (): N[] => JSON.parse(readFileSync(join(klein.root, "blank.klein"), "utf8")).nodes;
  const canvas = page.locator("canvas");
  const panel = page.getByRole("complementary", { name: "Properties" });
  const box = await canvas.boundingBox();
  if (!box) throw new Error("no canvas");

  // --- the hand: every call is one thing a person does, and is counted ---
  let steps = 0;
  const quiet = () => page.waitForFunction(() => window.__klein.drag === null);
  const key = async (k: string) => {
    steps++;
    await canvas.press(k);
  };
  const drag = async (x0: number, y0: number, x1: number, y1: number) => {
    steps++;
    await page.mouse.move(box.x + x0, box.y + y0);
    await page.mouse.down();
    await page.mouse.move(box.x + x1, box.y + y1, { steps: 6 });
    await page.mouse.up();
    await quiet();
  };
  const click = async (x: number, y: number, shift = false) => {
    steps++;
    if (shift) await page.keyboard.down("Shift");
    await page.mouse.click(box.x + x, box.y + y);
    if (shift) await page.keyboard.up("Shift");
    await quiet();
  };
  /** Typing a value into a field of the panel and pressing Enter. */
  const field = async (label: string, value: string | number) => {
    steps++;
    const f = panel.getByLabel(label, { exact: true });
    await f.fill(String(value));
    await f.press("Enter");
  };
  const choose = async (label: string, option: string) => {
    steps++;
    await panel.getByLabel(label, { exact: true }).selectOption(option);
  };
  const radio = async (group: string, name: string) => {
    steps++;
    await panel.getByRole("radiogroup", { name: group }).getByRole("radio", { name }).click();
  };
  /** Typing into the text being edited on the canvas, then Escape. */
  const type = async (words: string) => {
    steps += 2;
    await expect(page.getByRole("textbox", { name: /^Text of / })).toBeFocused();
    await page.keyboard.type(words);
    await page.keyboard.press("Escape");
  };
  /** Where a text that says this is on the canvas; the `nth` from the top when several say it. */
  const where = async (words: string, nth = 0) => {
    const ids = nodes()
      .filter((n) => n.kind === "text" && n.props.content === words)
      .map((n) => n.id);
    // two frames on: the canvas has drawn what the file already says
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const rects = (await page.evaluate((ids) => ids.map((id) => window.__klein.screenRect(id)), ids)).flatMap(
      (r) => (r ? [r] : []),
    );
    const r = rects.sort((a, b) => a.y - b.y)[nth];
    if (!r) throw new Error(`no text says ${words} (${nth})`);
    return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
  };
  /** Wait until the file says so: the next step starts from what the last one did. */
  const until = (check: (all: N[]) => unknown) => expect.poll(() => !!check(nodes())).toBe(true);
  const count = (kind: string) => nodes().filter((n) => n.kind === kind).length;
  /** A new text at a point, with its words, size, weight and colour. */
  const text = async (x: number, y: number, words: string, size: number, weight: string, hex: string) => {
    const before = count("text");
    await key("t");
    await click(x, y);
    await type(words);
    await until(
      (all) =>
        all.filter((n) => n.kind === "text").length === before + 1 &&
        all.some((n) => n.props.content === words),
    );
    await field("Font size", size);
    if (weight !== "400") await choose("Weight", weight);
    await field("Fill hex", hex);
  };
  /** Says something else: double-click the words, select them all, type. */
  const retype = async (was: string, nth: number, words: string) => {
    const at = await where(was, nth);
    steps++;
    await page.mouse.dblclick(box.x + at.x, box.y + at.y);
    steps++;
    await page.keyboard.press("Control+a");
    await type(words);
    await until((all) => all.some((n) => n.props.content === words));
  };
  /** Selects what a text is in: click the text, then Escape once for each level out. */
  const around = async (words: string, nth: number, levels: number) => {
    const at = await where(words, nth);
    await click(at.x, at.y);
    for (let i = 0; i < levels; i++) await key("Escape");
  };
  /** Waits until a layer of this kind that was not there before is in the file and the panel shows it: the
   * selection moves to a new layer only once the daemon has said it exists, and the next field is for it. */
  const shown = async (kind: string, before: Set<string>) => {
    let made: N | undefined;
    await until((all) => (made = all.find((n) => n.kind === kind && !before.has(n.id))));
    await expect(panel.getByRole("heading", { level: 2 })).toHaveText(made?.name ?? "");
  };
  const ids = () => new Set(nodes().map((n) => n.id));
  /** Draws a layer with the tool already chosen. */
  const draw = async (kind: string, x0: number, y0: number, x1: number, y1: number) => {
    const before = ids();
    await drag(x0, y0, x1, y1);
    await shown(kind, before);
  };
  const wrap = async () => {
    const before = ids();
    await key("Shift+A");
    await shown("frame", before);
  };

  // 1. the screen
  await key("f");
  await draw("frame", 300, 20, 690, 420);
  await field("Height", 844);
  await field("Fill hex", "F6F7F9");

  // 2. one row: an icon tile, a label, a value; then the row around them
  await key("r");
  await draw("rect", 320, 150, 348, 178);
  await field("Corner radius", 8);
  await field("Fill hex", "002FA71A");
  await text(372, 155, "Appearance", 15, "500", "14161A");
  await text(560, 155, "Light", 15, "400", "4A505C");
  await click(334, 164);
  await click((await where("Appearance")).x, (await where("Appearance")).y, true);
  await click((await where("Light")).x, (await where("Light")).y, true);
  await wrap();
  await field("Gap", 12);
  steps++; // the two sides differ here, so the four fields are asked for
  await panel.getByRole("button", { name: "Padding per side" }).click();
  await field("Padding left", 12);
  await field("Padding right", 16);
  await field("Height", 52);

  // 3. the card around the row; the row and its label fill it
  await wrap();
  await radio("Layout", "Column");
  await field("Width", 358);
  await field("Corner radius", 12);
  steps++;
  await panel.getByRole("button", { name: "Add fill" }).click();
  await field("Fill hex", "FFFFFF");
  await around("Appearance", 0, 1);
  await choose("Horizontal sizing", "fill");
  await around("Appearance", 0, 0);
  await choose("Horizontal sizing", "fill");

  // 4. two more rows: duplicate, and say what they say
  await around("Appearance", 0, 1);
  await key("Control+d");
  await key("Control+d");
  await until((all) => all.filter((n) => n.props.content === "Appearance").length === 3);
  await retype("Appearance", 1, "Notifications");
  await retype("Appearance", 1, "Language");
  await retype("Light", 2, "English");
  // Notifications has a switch, not a value
  await around("Light", 1, 0);
  await key("Delete");

  // 5. the heading over the card, the two as a section; the title; all of it as the content column
  await text(324, 110, "Preferences", 13, "600", "636A77");
  await around("Appearance", 0, 2);
  await click((await where("Preferences")).x, (await where("Preferences")).y, true);
  await wrap();
  await field("Gap", 8);
  await text(324, 60, "Settings", 32, "700", "14161A");
  await around("Preferences", 0, 1);
  await click((await where("Settings")).x, (await where("Settings")).y, true);
  await wrap();
  await field("Gap", 20);
  await field("Padding top", 8);
  await field("Padding left", 16);
  await field("Padding right", 16);
  await field("X", 0);
  await field("Y", 47);

  // 6. the other two sections: duplicate the first, retype, drop what they do not have
  await around("Preferences", 0, 1);
  await key("Control+d");
  await key("Control+d");
  await until((all) => all.filter((n) => n.props.content === "Preferences").length === 3);
  await retype("Preferences", 1, "Agents");
  await retype("Preferences", 1, "Account");
  await retype("Appearance", 1, "Let agents edit");
  await retype("Notifications", 1, "Ask before deleting");
  await retype("Appearance", 1, "Storage");
  await retype("Notifications", 1, "Sign out");
  await field("Fill hex", "A82015"); // the text just typed is still selected
  await retype("Light", 2, "2.4 of 5 GB");
  await around("Light", 1, 0); // Let agents edit has a switch
  await key("Delete");
  for (let i = 0; i < 2; i++) {
    // neither has a third row
    await around("Language", 1, 1);
    await key("Delete");
  }
  await until((all) => all.filter((n) => n.props.content === "Language").length === 1);

  // --- what was built, against the fixture ---
  const built = nodes();
  const fixture: N[] = JSON.parse(readFileSync("fixtures/settings.klein", "utf8")).nodes;
  const content = (all: N[]) => {
    const title = all.find((n) => n.kind === "text" && n.props.content === "Settings" && n.props.size === 32);
    for (let n = title; n; n = all.find((x) => x.id === n?.parent))
      if (n.kind === "frame" && n.props.layout === "column") return n;
    throw new Error("no content column");
  };
  const [mine, theirs] = [content(built), content(fixture)];
  // not an empty likeness: three sections, of three, two and two rows
  expect(read(built, mine).map((section) => [section.heading?.content, section.rows.length])).toEqual([
    ["Preferences", 3],
    ["Agents", 2],
    ["Account", 2],
  ]);
  expect(read(built, mine)).toEqual(read(fixture, theirs));
  await canvas.press("Escape");
  await canvas.press("Escape");
  await canvas.press("Escape");
  await canvas.press("Shift+1");
  await page.waitForTimeout(600);
  if (process.env.REBUILD_SHOT) await page.screenshot({ path: process.env.REBUILD_SHOT });
  expect({ gap: mine.props.gap, padding: mine.props.padding }).toEqual({
    gap: theirs.props.gap,
    padding: theirs.props.padding,
  });
  const screen = built.find((n) => n.id === mine.parent);
  expect(screen?.props).toMatchObject({ w: 390, h: 844, fills: [{ kind: "solid", color: "#F6F7F9" }] });

  const report = {
    steps,
    seconds_scripted: Math.round((Date.now() - started) / 1000),
    layers_built: built.length - 2,
    layers_in_fixture: fixture.length - 2,
    left_out:
      "status bar, profile card, footer, footnote, dividers, switches, and the 11 icon glyphs (paths cannot be drawn by hand yet)",
  };
  console.log(`rebuild: ${JSON.stringify(report)}`);
  test.info().annotations.push({ type: "rebuild", description: JSON.stringify(report) });
  await klein.stop();
  expect(problems).toEqual([]);
});
