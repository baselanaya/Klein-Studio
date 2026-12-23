// M16 brand guard: a fixture with known violations reports exactly them.
import { deltaE, labOf } from "../src/brand.ts";
import { brandLint, lint } from "../src/lint.ts";
import type { Brand } from "../src/schema.ts";
import type { Id } from "../src/types.ts";
import { docOf, fakeEnv, sceneOf } from "./env.ts";

test("deltaE is CIEDE2000 (Sharma, Wu and Dalal's test pairs)", () => {
  expect(deltaE([50, 2.6772, -79.7751], [50, 0, -82.7485])).toBeCloseTo(2.0425, 4);
  expect(deltaE([50, 0, 0], [50, -1, 2])).toBeCloseTo(2.3669, 4);
  expect(deltaE([50, 2.5, 0], [73, 25, -18])).toBeCloseTo(27.1492, 4);
  expect(deltaE([60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387])).toBeCloseTo(1.2644, 4);
  expect(labOf("#FFFFFF")[0]).toBeCloseTo(100, 3);
});

const solid = (color: string) => [{ kind: "solid", color }];
const RULES: Brand = {
  palette: ["#FFFFFF", "#1F6F6B", "#0F2A33", "#999999", "#767676", "#000000"],
  sizes: [12, 16, 24],
  weights: [400, 700],
  grid: 8,
  contrast: "AAA",
};
/** The fixture: every layer is named for what it should report. */
function fixture(rules: Brand | null) {
  const doc = docOf(
    [
      "frame",
      "Comp",
      { component: true, x: 800, w: 64, h: 32, fills: solid("#FF8800") }, // off-palette, so each instance is too
      [["rect", "compDot", { x: 8, y: 8, w: 8, h: 8, fills: solid("#1F6F6B") }]],
    ],
    [
      "frame",
      "screen",
      { x: 3, y: 5, w: 640, h: 800, fills: solid("#FFFFFF") }, // on the canvas: x and y are not the grid's
      [
        ["rect", "onPalette", { x: 8, y: 8, w: 16, h: 16, fills: solid("#1F6F6B") }],
        ["rect", "nearPalette", { x: 8, y: 8, w: 16, h: 16, fills: solid("#1F6F6C80") }], // ΔE < 1, alpha aside
        ["rect", "offFill", { x: 8, y: 8, w: 16, h: 16, fills: solid("#FF0000") }],
        [
          "ellipse",
          "offStroke",
          { x: 8, y: 8, w: 16, h: 16, fills: solid("#FFFFFF"), strokes: solid("#00FF00") },
        ],
        [
          "rect",
          "offGradient",
          {
            x: 8,
            y: 8,
            w: 16,
            h: 16,
            fills: [
              {
                kind: "linear",
                from: [0, 0],
                to: [1, 0],
                stops: [
                  { at: 0, color: "#FFFFFF" },
                  { at: 1, color: "#123456" },
                ],
              },
            ],
          },
        ],
        [
          "rect",
          "shadowOk",
          {
            x: 8,
            y: 8,
            w: 16,
            h: 16,
            fills: solid("#FFFFFF"),
            shadows: [{ x: 0, y: 2, blur: 4, color: "#FF00FF" }],
          },
        ],
        [
          "rect",
          "boundOk", // drawn in the variable's palette colour, not its own fallback
          { x: 8, y: 8, w: 16, h: 16, fills: solid("#FF0000"), bind: { "fills[0].color": "v_sea" } },
        ],
        ["rect", "offX", { x: 5, y: 8, w: 16, h: 16, fills: solid("#FFFFFF") }],
        ["rect", "offSizes", { x: 8, y: 8, w: 13, h: 7.5, fills: solid("#FFFFFF") }],
        [
          "frame",
          "row",
          { x: 0, y: 200, w: 320, h: 40, layout: "row", gap: 3, padding: [5, 5, 5, 5] }, // its gap moves the children
          [
            ["rect", "inRowOk", { w: 16, h: 16, fills: solid("#FFFFFF") }],
            ["rect", "inRowWide", { w: 12, h: 16, fills: solid("#FFFFFF") }], // w is still its own
            ["rect", "inRowAbsolute", { absolute: true, x: 4, y: 0, w: 16, h: 16, fills: solid("#FFFFFF") }],
          ],
        ],
        [
          "frame",
          "texts",
          { x: 0, y: 304, w: 640, h: 400, layout: "column" },
          [
            ["text", "textOk", { content: "Fine", size: 16, fills: solid("#000000") }],
            ["text", "textSize", { content: "Big", size: 15, fills: solid("#000000") }],
            ["text", "textWeight", { content: "Heavy", size: 16, weight: 800, fills: solid("#000000") }],
            [
              "text",
              "textRun", // a run in a size and a colour the brand does not have
              {
                content: "Some words",
                size: 16,
                fills: solid("#000000"),
                runs: [{ start: 0, end: 4, size: 13, color: "#ABCDEF" }],
              },
            ],
            ["text", "lowContrast", { content: "Grey", size: 16, fills: solid("#999999") }], // 2.85:1: AA too
            ["text", "aaOnly", { content: "Grey", size: 16, fills: solid("#767676") }], // 4.54:1: AA, not AAA
          ],
        ],
        ["instance", "Badge", { component: "Comp", x: 16, y: 720 }],
      ],
    ],
  );
  const nodes = new Map(doc.nodes);
  const root = nodes.get(doc.root);
  if (!root) throw new Error("no root");
  nodes.set(root.id, { ...root, props: rules ? { brand: rules } : {} });
  nodes.set("v_sea" as Id, {
    id: "v_sea" as Id,
    kind: "variable",
    name: "sea",
    parent: root.id,
    order: "z",
    props: { value: "#1F6F6B" },
  });
  return { ...doc, nodes };
}
const brandOnly = (issues: readonly { code: string; id: string }[]) =>
  issues.filter((i) => i.code.startsWith("brand-")).map((i) => `${i.id} ${i.code}`);

test("a fixture with known violations reports exactly them, one per node per code", () => {
  const expected = [
    "offFill brand-colour",
    "offStroke brand-colour",
    "offGradient brand-colour",
    "offX brand-grid",
    "offSizes brand-grid",
    "inRowWide brand-grid",
    "inRowAbsolute brand-grid",
    "textSize brand-type",
    "textWeight brand-type",
    "textRun brand-colour",
    "textRun brand-type",
    "textRun brand-contrast", // its run's #ABCDEF on white
    "lowContrast brand-contrast",
    "aaOnly brand-contrast",
    "Badge brand-colour", // the instance, by its NodeAddr, from its component's fill
  ];
  const issues = lint(fixture(RULES), "screen" as Id, fakeEnv);
  expect(brandOnly(issues).toSorted()).toEqual(expected.toSorted());
  expect(
    brandLint(fixture(RULES), "screen" as Id, fakeEnv)
      .map((i) => `${i.id} ${i.code}`)
      .toSorted(),
  ).toEqual(expected.toSorted());
  const said = (id: string, code: string) => issues.find((i) => i.id === id && i.code === code)?.message;
  expect(said("offFill", "brand-colour")).toMatch(
    /^#FF0000 is not in the palette \(ΔE \d+\.\d from the nearest; at most 2\)$/,
  );
  expect(said("offSizes", "brand-grid")).toBe("w 13, h 7.5 are off the 8px grid");
  expect(said("textRun", "brand-type")).toBe("size 13px is not one of 12, 16, 24");
  expect(said("aaOnly", "brand-contrast")).toMatch(/4\.54:1; the brand asks for 7:1 \(AAA\)$/);
  // the WCAG AA check is unchanged beside it
  expect(issues.filter((i) => i.code === "contrast").map((i) => i.id)).toEqual(["textRun", "lowContrast"]);
  // the component on the page reports its own fill too
  expect(brandOnly(lint(fixture(RULES), "Comp" as Id, fakeEnv))).toEqual(["Comp brand-colour"]);
});

test("without rules nothing is reported; each rule can stand alone; AA asks no more than WCAG", () => {
  expect(brandOnly(lint(fixture(null), "screen" as Id, fakeEnv))).toEqual([]);
  expect(brandLint(fixture(null), "screen" as Id, fakeEnv)).toEqual([]);
  expect(brandOnly(lint(fixture({}), "screen" as Id, fakeEnv))).toEqual([]);
  expect(brandOnly(lint(fixture({ weights: [400] }), "screen" as Id, fakeEnv))).toEqual([
    "textWeight brand-type",
  ]);
  expect(brandOnly(lint(fixture({ contrast: "AA" }), "screen" as Id, fakeEnv))).toEqual([
    "textRun brand-contrast",
    "lowContrast brand-contrast",
  ]);
  // a wider tolerance lets a near colour pass: #ABCDEF is about 14 from white
  const wide = brandOnly(lint(fixture({ palette: RULES.palette, tolerance: 20 }), "screen" as Id, fakeEnv));
  expect(wide).not.toContain("textRun brand-colour");
});

test("a parent that turns its auto layout off is read again: the child's x and y count from then on", () => {
  const rules: Brand = { grid: 8 };
  const withRules = (doc: ReturnType<typeof docOf>) => {
    const nodes = new Map(doc.nodes);
    const root = nodes.get(doc.root);
    if (root) nodes.set(root.id, { ...root, props: { brand: rules } });
    return { ...doc, nodes };
  };
  // the row places its child where the child's own x and y would, so the child's layer need not change
  const row = withRules(
    docOf([
      "frame",
      "screen",
      { w: 64, h: 64, layout: "row", padding: 3 },
      [["rect", "child", { x: 3, y: 3, w: 8, h: 8 }]],
    ]),
  );
  expect(brandLint(row, "screen" as Id, fakeEnv)).toEqual([]);
  const nodes = new Map(row.nodes);
  const screen = nodes.get("screen" as Id);
  if (!screen) throw new Error("no screen");
  nodes.set(screen.id, { ...screen, props: { ...screen.props, layout: "none" } });
  const free = { ...row, nodes };
  expect(brandLint(free, "screen" as Id, fakeEnv).map((i) => `${i.id} ${i.code}`)).toEqual([
    "child brand-grid",
  ]);
});

test("a scene is read at its blocks' ends too: a fill or a size moved off brand later counts, a tween does not", () => {
  const rules: Brand = { palette: ["#FFFFFF", "#1F6F6B", "#0F2A33"], sizes: [16, 24], grid: 8 };
  const doc = sceneOf(
    { w: 320, h: 240, duration: 4 },
    ["rect", "box", { x: 8, y: 8, w: 16, h: 16, fills: solid("#FFFFFF") }],
    ["text", "title", { x: 8, y: 40, w: 160, h: 40, content: "Hi", size: 16, fills: solid("#0F2A33") }],
    ["rect", "calm", { x: 8, y: 80, w: 16, h: 16, fills: solid("#FFFFFF") }],
    ["rect", "late", { x: 8, y: 120, w: 16, h: 16, fills: solid("#FFFFFF") }],
    ["block", "goesRed", { target: "box", prop: "fills", to: solid("#E0447C"), t0: 1, t1: 2 }],
    ["block", "shrinks", { target: "title", prop: "size", to: 15, t0: 2, t1: 3 }],
    // white to dark sea: halfway it is a blend that is in no palette, and that is how a tween looks
    ["block", "tween", { target: "calm", prop: "fills", to: solid("#0F2A33"), t0: 0, t1: 4 }],
    // its end lies past the scene's: nearly all of the way there is still seen
    ["block", "past", { target: "late", prop: "fills", to: solid("#00FF00"), t0: 3, t1: 4.1 }],
  );
  const nodes = new Map(doc.nodes);
  const root = nodes.get(doc.root);
  if (!root) throw new Error("no root");
  nodes.set(root.id, { ...root, props: { brand: rules } });
  const ruled = { ...doc, nodes };
  const expected = ["box brand-colour", "title brand-type", "late brand-colour"].toSorted();
  expect(brandOnly(brandLint(ruled, "s1" as Id, fakeEnv)).toSorted()).toEqual(expected);
  expect(brandOnly(lint(ruled, "s1" as Id, fakeEnv)).toSorted()).toEqual(expected);
  expect(brandOnly(lint(ruled, "title" as Id, fakeEnv))).toEqual(["title brand-type"]);
});

test("a block's own ends are read: a later block cannot hide one, nor can a device's screen", () => {
  const rules: Brand = { palette: ["#FFFFFF", "#1F6F6B", "#0F2A33"], grid: 8 };
  const doc = sceneOf(
    { w: 320, h: 240, duration: 4 },
    ["rect", "box", { x: 8, y: 8, w: 16, h: 16, fills: solid("#FFFFFF") }],
    ["block", "goesRed", { target: "box", prop: "fills", to: solid("#E0447C"), t0: 1, t1: 2 }],
    // starts as the first ends, from white: at t = 2 the box is white, yet it was red just before
    [
      "block",
      "backToWhite",
      { target: "box", prop: "fills", from: solid("#FFFFFF"), to: solid("#FFFFFF"), t0: 2, t1: 3 },
    ],
    ["stage", "stage", {}, [["device", "phone", { screen: "app" }]]],
    ["block", "appGreen", { target: "dot", prop: "fills", to: solid("#00FF00"), t0: 1, t1: 2 }],
  );
  const nodes = new Map(doc.nodes);
  const root = nodes.get(doc.root);
  if (!root) throw new Error("no root");
  nodes.set(root.id, { ...root, props: { brand: rules } });
  const app = {
    id: "app" as Id,
    kind: "frame" as const,
    name: "app",
    parent: "p1" as Id,
    order: "a",
    props: { w: 64, h: 64, fills: solid("#FFFFFF") },
  };
  nodes.set(app.id, app);
  nodes.set("dot" as Id, {
    id: "dot" as Id,
    kind: "rect",
    name: "dot",
    parent: app.id,
    order: "a",
    props: { x: 8, y: 8, w: 8, h: 8, fills: solid("#FFFFFF") },
  });
  const ruled = { ...doc, nodes };
  const expected = ["box brand-colour", "dot brand-colour"];
  expect(brandOnly(brandLint(ruled, "s1" as Id, fakeEnv)).toSorted()).toEqual(expected);
  expect(brandOnly(lint(ruled, "s1" as Id, fakeEnv)).toSorted()).toEqual(expected);
});

test("contrast is read where a block's own end is drawn, even when a later block takes the track over", () => {
  const doc = sceneOf(
    { w: 320, h: 240, duration: 4, background: "#FFFFFF" },
    ["text", "title", { x: 8, y: 8, w: 160, h: 40, content: "Hi", size: 16, fills: solid("#000000") }],
    ["block", "fades", { target: "title", prop: "fills", to: solid("#FFFFFF"), t0: 1, t1: 2 }],
    [
      "block",
      "back",
      { target: "title", prop: "fills", from: solid("#000000"), to: solid("#000000"), t0: 2, t1: 3 },
    ],
  );
  const nodes = new Map(doc.nodes);
  const root = nodes.get(doc.root);
  if (!root) throw new Error("no root");
  nodes.set(root.id, { ...root, props: { brand: { contrast: "AA" } } });
  expect(brandOnly(brandLint({ ...doc, nodes }, "s1" as Id, fakeEnv))).toEqual(["title brand-contrast"]);
});

test("a text hidden at the start is read for contrast when a block shows it", () => {
  for (const [rest, block] of [
    [{ visible: false }, { prop: "visible", to: true }],
    [{ opacity: 0 }, { prop: "opacity", to: 1 }],
  ] as const) {
    const doc = sceneOf(
      { w: 320, h: 240, duration: 4, background: "#FFFFFF" },
      [
        "text",
        "title",
        { x: 8, y: 8, w: 160, h: 40, content: "Hi", size: 16, fills: solid("#FFFFFF"), ...rest },
      ],
      ["block", "shows", { target: "title", ...block, t0: 1, t1: 2 }],
    );
    const nodes = new Map(doc.nodes);
    const root = nodes.get(doc.root);
    if (!root) throw new Error("no root");
    nodes.set(root.id, { ...root, props: { brand: { contrast: "AA" } } });
    expect(brandOnly(brandLint({ ...doc, nodes }, "s1" as Id, fakeEnv))).toEqual(["title brand-contrast"]);
  }
});
