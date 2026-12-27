import type { Doc, Id, Node } from "@klein/core";
import { fakeEnv, sceneOf } from "../../core/test/env.ts";
import { generate, generateHtml } from "../src/index.ts";
import { byPath, compile } from "./helpers.ts";
import { MOTION_FIXTURES } from "./motion-fixtures.ts";

const S1 = "s1" as Id;

test("motion as each target: css keyframes in the stylesheet, a script, or Motion.tsx; none without motion", () => {
  const doc = MOTION_FIXTURES.fade as never;
  const css = byPath(generateHtml(doc, S1, fakeEnv, { motion: "css" }));
  expect(css["styles.css"]).toMatch(
    /@keyframes k-r-opacity \{\n {2}0% \{ opacity: 0; animation-timing-function: linear; \}/,
  );
  expect(css["styles.css"]).toContain("cubic-bezier(0.4, 0, 0.2, 1)");
  expect(css["styles.css"]).toContain('[data-klein="r"] { animation: k-r-opacity 2s linear both; }');
  const waapi = byPath(generateHtml(doc, S1, fakeEnv, { motion: "waapi" }));
  expect(Object.keys(waapi).sort()).toEqual(["index.html", "motion.js", "styles.css"]);
  expect(waapi["index.html"]).toContain('<script src="motion.js" defer></script>');
  const react = byPath(generate(doc, S1, fakeEnv, { motion: "framer-motion" }));
  expect(react["Motion.tsx"]).toMatch(/from "framer-motion"/);
  const still = byPath(generateHtml(doc, S1, fakeEnv));
  expect(Object.keys(still).sort()).toEqual(["index.html", "styles.css"]);
  expect(still["index.html"]).not.toContain("data-klein");
  expect(still["styles.css"]).not.toContain("@keyframes");
});

test("a spring is one keyframe pair on Klein's own curve; a block cut short by the next is sampled", () => {
  const spring = byPath(generateHtml(MOTION_FIXTURES.spring as never, S1, fakeEnv, { motion: "css" }))[
    "styles.css"
  ];
  const left = (spring as string).split("@keyframes k-r-left")[1]?.split("\n}")[0] ?? "";
  expect(left.match(/left:/g)).toHaveLength(4); // rest, start, end, held
  expect(left).toMatch(/linear\(0, [\d.]+, /);
  const move = byPath(generateHtml(MOTION_FIXTURES.move as never, S1, fakeEnv, { motion: "css" }))[
    "styles.css"
  ];
  expect(((move as string).split("@keyframes k-r-left")[1]?.match(/left:/g) ?? []).length).toBeGreaterThan(
    30,
  );
});

test("what code cannot play is named in warnings, and the rest still plays", () => {
  const warnings: string[] = [];
  const doc = sceneOf(
    { w: 200, h: 100, duration: 1 },
    ["rect", "r", { x: 0, y: 0, w: 50, h: 50, shadows: [] }],
    ["block", "b1", { target: "r", prop: "blur", to: 4 }],
    ["block", "b2", { target: "r", prop: "x", to: 100 }],
    ["stage", "st", {}, [["camera", "cam", {}]]],
    ["frame", "f", { w: 10, h: 10 }],
  );
  const css = byPath(generateHtml(doc, S1, fakeEnv, { motion: "css", warnings }))["styles.css"];
  expect(warnings.join("\n")).toMatch(/"r": blur is not animated in code/);
  expect(warnings.join("\n")).toMatch(/3D stage/);
  expect(css).toContain("@keyframes k-r-left");
  expect(() => generateHtml(doc, S1, fakeEnv, { motion: "framer-motion" })).toThrow(/React/);
  const frame: string[] = [];
  generate(doc, "f" as Id, fakeEnv, { motion: "css", warnings: frame });
  expect(frame).toEqual([expect.stringMatching(/no scene.s blocks move a layer of "f"/)]);
});

test("a scene named Motion does not take the motion file's name", () => {
  const fade = MOTION_FIXTURES.fade as Doc;
  const scene = fade.nodes.get(S1) as Node;
  const doc: Doc = { ...fade, nodes: new Map(fade.nodes).set(S1, { ...scene, name: "Motion" }) };
  const paths = generate(doc, S1, fakeEnv, { motion: "waapi" }).map((f) => f.path);
  expect(new Set(paths).size).toBe(paths.length);
});

test("a block on a layer inside an instance plays in code, found by its address", () => {
  const doc = sceneOf(
    { duration: 1 },
    ["frame", "card", { x: 300, w: 40, h: 40, component: true }, [["rect", "dot", { w: 10, h: 10 }]]],
    ["instance", "i", { component: "card", w: 40, h: 40 }],
    ["block", "b", { target: "i/dot", prop: "opacity", from: 0, to: 1, t0: 0, t1: 1 }],
  );
  const warnings: string[] = [];
  const files = byPath(generateHtml(doc, S1, fakeEnv, { motion: "css", warnings }));
  expect(warnings.filter((w) => w.includes("outside the scene"))).toEqual([]);
  expect(files["styles.css"]).toContain(
    '[data-klein="i/dot"] { animation: k-i-dot-opacity 1s linear both; }',
  );
  expect(files["index.html"]).toContain('data-klein="i/dot"');
});

test("a move on a layer an auto layout places is an offset from its place, as a translate (a card that rises)", () => {
  const doc = sceneOf(
    { duration: 1 },
    [
      "frame",
      "col",
      { w: 200, h: 200, layout: "column", padding: [20, 20, 20, 20] },
      [["rect", "card", { w: 50, h: 50 }]],
    ],
    ["block", "b", { target: "card", prop: "y", from: 40, to: 0, t0: 0, t1: 1 }],
  );
  const warnings: string[] = [];
  const css = byPath(generateHtml(doc, S1, fakeEnv, { motion: "css", warnings }))["styles.css"] as string;
  expect(warnings.filter((w) => w.includes("card"))).toEqual([]);
  expect(css).toContain('@property --klein-y { syntax: "<length>"; inherits: false; initial-value: 0px; }');
  expect(css).toMatch(/0% \{ --klein-y: 40px;/);
  expect(css).toMatch(/100% \{ --klein-y: 0px;/);
  expect(css).toContain("translate: var(--klein-x) var(--klein-y);");
  const framer = byPath(generate(doc, S1, fakeEnv, { motion: "framer-motion" }))["Motion.tsx"] as string;
  expect(framer).toContain('"key":"y","values":[40,');
  const waapi = byPath(generate(doc, S1, fakeEnv, { motion: "waapi" }));
  expect(waapi["Motion.tsx"]).toContain('el.style.translate = "var(--klein-x) var(--klein-y)"');
  compile(Object.entries(waapi).map(([path, text]) => ({ path, text })));
});

test("a page's load motion is a scene whose devices show the page, with blocks on its own layers: no copy", () => {
  const doc = sceneOf(
    { duration: 1 },
    [
      "stage",
      "st",
      {},
      [
        ["device", "d1", { screen: "home" }],
        ["device", "d2", { screen: "about" }],
      ],
    ],
    ["block", "rise", { target: "title", prop: "opacity", from: 0, to: 1, t0: 0, t1: 1 }],
    ["block", "in", { target: "more", prop: "opacity", from: 0, to: 1, t0: 0, t1: 1 }],
  );
  const node = (id: string, kind: string, parent: string, props: object) =>
    ({ id, kind, name: id, parent, order: "a", props: { w: 100, h: 100, ...props } }) as unknown as Node;
  const nodes = new Map(doc.nodes);
  for (const n of [
    node("home", "frame", "p1", {}),
    node("title", "rect", "home", { link: { to: "about", transition: "instant" } }),
    node("about", "frame", "p1", { x: 200 }),
    node("more", "rect", "about", {}),
  ])
    nodes.set(n.id, n);
  const site: Doc = { ...doc, nodes };
  const warnings: string[] = [];
  const html = byPath(generateHtml(site, "home" as Id, fakeEnv, { motion: "css", warnings }));
  expect(warnings.filter((w) => !w.includes("no auto layout"))).toEqual([]);
  // both screens: Home's on load, About's when a click shows it (a hidden screen's animation starts then)
  expect(html["styles.css"]).toContain('[data-klein="title"] { animation: k-title-opacity 1s linear both; }');
  expect(html["styles.css"]).toContain('[data-klein="more"] { animation: k-more-opacity 1s linear both; }');
  const react = byPath(generate(site, "home" as Id, fakeEnv, { motion: "waapi" }));
  expect(react["Motion.tsx"]).toContain('[data-klein=\\"title\\"]');
  expect(react["Motion.tsx"]).not.toContain("more");
});
