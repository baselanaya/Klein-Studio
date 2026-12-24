// M12 accessibility lint: a fixture with known failures reports exactly them, and nothing it cannot know.
import { contrast, luminance } from "../src/a11y.ts";
import { lint } from "../src/lint.ts";
import type { Doc, Id, Node } from "../src/types.ts";
import { docOf, fakeEnv, sceneOf, type T } from "./env.ts";

const solid = (color: string) => [{ kind: "solid", color }];
/** The document with `frame` in its code manifest: it ships as React. */
const asCode = (doc: Doc, frame = "s1"): Doc => {
  const root = doc.nodes.get(doc.root) as Node;
  const code = [{ frame, target: "react", options: {} }];
  return { ...doc, nodes: new Map([...doc.nodes, [doc.root, { ...root, props: { ...root.props, code } }]]) };
};
const text = (id: string, color: string, props: Record<string, unknown> = {}): T => [
  "text",
  id,
  { content: "Words", fills: solid(color), ...props },
];

test("contrast and luminance are WCAG's (checked against the spec's own examples)", () => {
  const c = (h: string) =>
    [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16) / 255).concat(1) as never;
  expect(luminance(c("#FFFFFF"))).toBeCloseTo(1, 5);
  expect(contrast(c("#000000"), c("#FFFFFF"))).toBeCloseTo(21, 5);
  expect(contrast(c("#777777"), c("#FFFFFF"))).toBeCloseTo(4.48, 2); // the well-known near miss
  expect(contrast(c("#747B88"), c("#FFFFFF"))).toBeCloseTo(4.26, 2);
});

test("a page with known failures reports exactly them", () => {
  const doc = docOf([
    "frame",
    "page",
    { w: 600, h: 600, layout: "column", gap: 8, padding: [8, 8, 8, 8], fills: solid("#FFFFFF") },
    [
      text("low", "#999999"), // 2.85:1: fails
      text("fine", "#595959"), // 7:1
      text("bigOk", "#949494", { size: 24 }), // 3.03:1, large: passes
      text("smallFail", "#949494", { size: 16 }), // the same colour, small: fails
      text("boldOk", "#949494", { size: 19, weight: 700 }), // large because bold
      [
        "frame",
        "dark",
        { w: 200, h: 40, fills: solid("#1E2024"), layout: "row" },
        [text("onDark", "#3A3D44")], // dark on dark: fails
      ],
      [
        "frame",
        "grad",
        {
          w: 200,
          h: 40,
          layout: "row",
          fills: [
            {
              kind: "linear",
              from: [0, 0],
              to: [1, 0],
              stops: [
                { at: 0, color: "#FFFFFF" },
                { at: 1, color: "#EEEEEE" },
              ],
            },
          ],
        },
        [text("onGradient", "#F0F0F0")], // unknown under a gradient: not reported
      ],
      [
        "frame",
        "veil",
        { w: 200, h: 40, fills: solid("#000000"), layout: "row" },
        [
          [
            "frame",
            "glass",
            { w: 200, h: 40, fills: solid("#FFFFFF80"), layout: "row" },
            [text("onGlass", "#FFFFFF")],
          ],
        ],
      ], // white on 50 % white over black (#808080): 3.95:1, fails
      [
        "frame",
        "pill",
        { w: "hug", h: "hug", radius: 999, padding: [2, 8, 2, 8], layout: "row", fills: solid("#1F6F6B") },
        [text("onPill", "#FFFFFF")], // 6:1 on the pill, whose round ends still cover the text: passes
      ],
      ["frame", "tinyButton", { w: 20, h: 20, fills: solid("#3358F0"), link: { to: "page" } }], // under 24: fails
      ["frame", "okButton", { w: 32, h: 32, fills: solid("#3358F0"), link: { to: "page" } }], // under 44: advisory
      ["frame", "bigButton", { w: 48, h: 48, fills: solid("#3358F0"), link: { to: "page" } }],
      ["frame", "box", { w: 10, h: 10 }], // not a target
      text("tiny", "#000000", { size: 10 }), // advisory
    ],
  ]);
  const found = (advisory: boolean) =>
    lint(doc, "page" as Id, fakeEnv, { advisory })
      .filter((i) => ["contrast", "target-size", "small-text"].includes(i.code))
      .map((i) => [i.id, i.code, i.advisory === true]);
  expect(found(true)).toEqual([
    ["low", "contrast", false],
    ["smallFail", "contrast", false],
    ["onDark", "contrast", false],
    ["onGlass", "contrast", false],
    ["tinyButton", "target-size", false],
    ["okButton", "target-size", true],
    ["tiny", "small-text", true],
  ]);
  expect(found(false).map(([id]) => id)).toEqual(["low", "smallFail", "onDark", "onGlass", "tinyButton"]);
});

test("a scene: flashing more than three times a second fails; moving without a calmer scene is advisory", () => {
  const flashes = Array.from({ length: 8 }, (_, i) => [
    "block",
    `b${i}`,
    { target: "dot", prop: "opacity", to: i % 2 ? 1 : 0, t0: i * 0.1, t1: i * 0.1 + 0.05 },
  ]);
  const doc = asCode(
    sceneOf(
      { duration: 2 },
      ["rect", "dot", { w: 40, h: 40, fills: solid("#FFFFFF") }],
      ...(flashes as never[]),
    ),
  );
  const codes = lint(doc, "s1" as Id, fakeEnv, { advisory: true }).map((i) => [
    i.id,
    i.code,
    i.advisory === true,
  ]);
  expect(codes).toContainEqual(["dot", "flashing", false]);
  expect(codes).toContainEqual(["s1", "reduced-motion", true]);
  const slow = sceneOf(
    { duration: 8, reducedMotion: "s2" },
    ["rect", "dot", { w: 40, h: 40, fills: solid("#FFFFFF") }],
    ...(flashes.map(([k, id, p]) => [
      k,
      id,
      { ...(p as object), t0: (p as { t0: number }).t0 * 10, t1: (p as { t0: number }).t0 * 10 + 0.5 },
    ]) as never[]),
  );
  expect(
    lint(slow, "s1" as Id, fakeEnv, { advisory: true }).filter((i) =>
      ["flashing", "reduced-motion"].includes(i.code),
    ),
  ).toEqual([]);
});

test("reduced motion is advised only for a scene that ships as code: a video cannot honour it (M19)", () => {
  const moving = sceneOf(
    { duration: 2 },
    ["rect", "dot", { w: 40, h: 40, fills: solid("#FFFFFF") }],
    ["block", "go", { target: "dot", prop: "x", to: 100 }],
  );
  const advised = (doc: ReturnType<typeof sceneOf>) =>
    lint(doc, "s1" as Id, fakeEnv, { advisory: true })
      .filter((i) => i.code === "reduced-motion")
      .map((i) => i.id);
  expect(advised(moving)).toEqual([]);
  expect(advised(asCode(moving))).toEqual(["s1"]);
  expect(advised(asCode(moving, "other"))).toEqual([]);
});

test("target size is for what acts as a control: a link, a control's state, a button with a label (M19)", () => {
  const doc = docOf([
    "frame",
    "page",
    { w: 600, h: 600, fills: solid("#FFFFFF") },
    [
      // not controls, whatever their names say: a section's empty content, a chart bar with states of its own
      ["frame", "content button", { w: 400, h: 0 }],
      [
        "frame",
        "bar",
        { component: true, w: 16, h: 80, x: 100, fills: solid("#1F6F6B"), axes: { state: ["met", "today"] } },
      ],
      ["instance", "fri", { component: "bar", x: 200 }],
      ["frame", "close", { w: 16, h: 16, y: 200, fills: solid("#1F6F6B"), link: { to: "page" } }],
      [
        "frame",
        "chip",
        {
          component: true,
          w: 60,
          h: 20,
          y: 300,
          fills: solid("#EEEEEE"),
          axes: { state: ["default", "hover"] },
        },
      ],
      ["instance", "tag", { component: "chip", y: 400 }],
      // what the code export makes a <button>: by its name, or its component's, once it holds a label
      [
        "frame",
        "button",
        { component: true, w: 60, h: 20, y: 500, layout: "row" },
        [["text", "go", { content: "Go" }]],
      ],
      ["instance", "nav", { component: "button", x: 200, y: 500 }],
      // a value a person sets: a switch
      ["frame", "switch", { component: true, w: 40, h: 20, x: 400, axes: { state: ["off", "on"] } }],
    ],
  ]);
  const targets = lint(doc, "page" as Id, fakeEnv)
    .filter((i) => i.code === "target-size")
    .map((i) => i.id);
  expect(targets).toEqual(["close", "chip", "tag", "button", "nav", "switch"]);
});

test("a11yUpTo skips the accessibility checks on a frame with more layers (an apply on a big board)", () => {
  const doc = docOf([
    "frame",
    "f",
    { w: 100, h: 40, fills: solid("#FFFFFF"), layout: "row" },
    [text("low", "#999999")],
  ]);
  expect(lint(doc, "f" as Id, fakeEnv).map((i) => i.code)).toEqual(["contrast"]);
  expect(lint(doc, "f" as Id, fakeEnv, { a11yUpTo: 1 })).toEqual([]);
});

test("a layer clipped away from a text is not its background; one a clip may cut makes it unknown", () => {
  const page = (ink: string, clipper: Record<string, unknown>) =>
    docOf([
      "frame",
      "page",
      { w: 1200, h: 1200, fills: solid("#FFFFFF") },
      [
        [
          "frame",
          "clipper",
          { w: 100, h: 100, clip: true, ...clipper },
          [["rect", "black", { w: 1100, h: 1100, fills: solid("#000000") }]],
        ],
        text("t", ink, { x: 500, y: 500 }),
      ],
    ]);
  const contrastOf = (ink: string, clipper: Record<string, unknown> = {}) =>
    lint(page(ink, clipper), "page" as Id, fakeEnv)
      .filter((i) => i.code === "contrast")
      .map((i) => i.message);
  expect(contrastOf("#000000")).toEqual([]); // black on the white page, the black cut away
  expect(contrastOf("#FFFFFF")).toEqual(["text #FFFFFF on #FFFFFF is 1.00:1; text needs 4.5:1 (WCAG AA)"]);
  // the clip reaches the text's middle only: what is under it is not one colour
  expect(contrastOf("#000000", { w: 510, h: 510 })).toEqual([]);
  // the clip holds the whole text: the black is under it
  expect(contrastOf("#000000", { w: 1100, h: 1100 })).toEqual([
    "text #000000 on #000000 is 1.00:1; text needs 4.5:1 (WCAG AA)",
  ]);
});

test("a text a clip hides whole is not seen; on a page, one an auto layout places is checked still (M19)", () => {
  const page = (layout: string) =>
    docOf([
      "frame",
      "page",
      { w: 400, h: 300, fills: solid("#FFFFFF") },
      [
        [
          "frame",
          "box",
          { w: 400, h: 100, clip: true, layout },
          [
            ["frame", "top", { w: 400, h: 100, fills: solid("#EEEEEE") }],
            text("t", "#FFFFFF", { x: 0, y: 200 }),
          ],
        ],
      ],
    ]);
  const issues = (layout: string) =>
    lint(page(layout), "page" as Id, fakeEnv, { advisory: true }).map((i) => [i.id, i.code]);
  expect(issues("none")).toEqual([]); // placed by hand out of the clip: hidden on purpose
  // pushed out of the clip by the column: lost content, or content to scroll to, so it is read as if seen
  expect(issues("column")).toEqual([
    ["t", "overflow"],
    ["t", "contrast"],
  ]);
});

test("an instance is a control by its component's state axis, and disabled by its variant", () => {
  // names that say nothing: only the component's state axis marks these as controls
  const page = (w: number, h: number) =>
    docOf([
      "frame",
      "page",
      { w: 600, h: 600, fills: solid("#FFFFFF") },
      [
        [
          "frame",
          "Pill",
          {
            component: true,
            w,
            h,
            x: 300,
            fills: solid("#EEEEEE"),
            axes: { state: ["default", "disabled"] },
          },
          [text("lbl", "#BBBBBB", { size: 12 })],
        ],
        ["instance", "Save", { component: "Pill", y: 100 }],
        ["instance", "Saved", { component: "Pill", y: 200, variant: { state: "disabled" } }],
      ],
    ]);
  const found = (w: number, h: number, code: string) =>
    lint(page(w, h), "page" as Id, fakeEnv)
      .filter((i) => i.code === code)
      .map((i) => i.id);
  expect(found(20, 20, "target-size")).toEqual(["Pill", "Save", "Saved"]);
  expect(found(200, 60, "contrast")).toEqual(["lbl", "Save/lbl"]); // a disabled control's text is exempt
});
