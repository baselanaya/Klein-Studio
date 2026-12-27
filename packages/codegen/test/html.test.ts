import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Doc, type Id, parse } from "@klein/core";
import { docOf, fakeEnv } from "../../core/test/env.ts";
import { generateHtml } from "../src/index.ts";
import { byPath, repo } from "./helpers.ts";

const load = (file: string): Doc => {
  const r = parse(JSON.parse(readFileSync(join(repo, file), "utf8")));
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  return r.doc;
};
const solid = (color: string) => [{ kind: "solid", color }];

test("a frame as index.html and styles.css: no components, no build step, no class without a rule", () => {
  const warnings: string[] = [];
  const files = generateHtml(load("fixtures/settings-system.klein"), "n_6lxnp4" as Id, fakeEnv, { warnings });
  const text = byPath(files);
  expect(Object.keys(text).sort()).toEqual(["index.html", "styles.css"]);
  const html = text["index.html"] as string;
  expect(html).toMatch(/^<!doctype html>/);
  expect(html).toContain('<link rel="stylesheet" href="styles.css">');
  expect(html).not.toMatch(/className|<SettingRow|<Toggle|import |\{/);
  expect(html).not.toMatch(/https?:\/\/|src="\/\//);
  const css = text["styles.css"] as string;
  expect(css).toContain(":root {");
  expect(css).toContain("--color-surface: #282A30;");
  expect(css).toContain(".bg-surface { background-color: var(--color-surface); }");
  expect(css).toContain(".w-\\[390px\\] { width: 390px; }");
  expect(warnings.filter((w) => /no CSS rule/.test(w))).toEqual([]);
  // every class in the page has a rule
  const classes = new Set([...html.matchAll(/class="([^"]*)"/g)].flatMap((m) => (m[1] as string).split(" ")));
  for (const c of classes)
    if (c !== "group") expect(css, c).toContain(`.${c.replace(/[^A-Za-z0-9_-]/g, (x) => `\\${x}`)}`);
});

test("states and modes: :hover and :active rules, a disabled button, [data-mode]", () => {
  const doc = docOf([
    "frame",
    "screen",
    {
      w: 400,
      h: 200,
      layout: "row",
      gap: 16,
      padding: [20, 20, 20, 20],
      fills: solid("#16171B"),
      mode: "dark",
    },
    [
      [
        "frame",
        "button",
        {
          component: true,
          layout: "row",
          padding: [10, 16, 10, 16],
          fills: solid("#3358F0"),
          axes: { state: ["default", "hover", "pressed", "disabled"] },
          variants: {
            "state=hover": { fills: solid("#5577FF") },
            "state=pressed": { fills: solid("#1A3DC8") },
            "state=disabled": { opacity: 0.4 },
          },
        },
        [["text", "label", { content: "Save", fills: solid("#FFFFFF") }]],
      ],
      ["instance", "on", { component: "button" }],
      ["instance", "off", { component: "button", variant: { state: "disabled" } }],
    ],
  ]);
  const text = byPath(generateHtml(doc, "screen" as Id, fakeEnv));
  const html = text["index.html"] as string;
  expect(html).toContain('data-mode="dark"');
  expect(html).toMatch(
    /<button type="button" class="[^"]*\bgroup [^"]*hover:bg-\[#5577FF\][^"]*active:bg-\[#1A3DC8\]/,
  );
  expect(html).toMatch(/<button type="button" class="[^"]*opacity-\[0\.4\][^"]*" disabled>/);
  const css = text["styles.css"] as string;
  expect(css).toContain(".hover\\:bg-\\[\\#5577FF\\]:hover { background-color: #5577FF; }");
  expect(css).toContain(".active\\:bg-\\[\\#1A3DC8\\]:active { background-color: #1A3DC8; }");
});

test("every document string is escaped", () => {
  const doc = docOf([
    "frame",
    "f",
    { w: 200, h: 100, layout: "column" },
    [
      ["text", "t", { content: '</p><script>alert("x")</script>&amp;' }],
      [
        "text",
        "r",
        { content: "go <there>", runs: [{ start: 0, end: 2, link: 'https://e.com/"><script>' }] },
      ],
    ],
  ]);
  const html = byPath(generateHtml(doc, "f" as Id, fakeEnv))["index.html"] as string;
  expect(html).not.toContain("<script>");
  expect(html).toContain('&lt;/p&gt;&lt;script&gt;alert("x")&lt;/script&gt;&amp;amp;');
  expect(html).toContain("go &lt;there&gt;");
});

test("a frame with links: every frame they reach, one screen each, the first shown, and a script that plays them", () => {
  const doc = docOf(
    [
      "frame",
      "home",
      { w: 200, h: 300, fills: solid("#FFFFFF") },
      [
        [
          "rect",
          "go",
          { w: 100, h: 40, fills: solid("#2B50E0"), link: { to: "detail", transition: "push" } },
        ],
      ],
    ],
    [
      "frame",
      "detail",
      { x: 300, w: 200, h: 300, fills: solid("#101114") },
      [["rect", "back", { w: 100, h: 40, fills: solid("#E0402B"), link: { to: "home", on: "hover" } }]],
    ],
    ["frame", "elsewhere", { x: 600, w: 10, h: 10 }],
  );
  const text = byPath(generateHtml(doc, "home" as Id, fakeEnv));
  expect(Object.keys(text).sort()).toEqual(["index.html", "prototype.js", "styles.css"]);
  const html = text["index.html"] as string;
  expect(html).toContain('<section data-screen="home">');
  expect(html).toContain('<section data-screen="detail" hidden>');
  expect(html).not.toContain("elsewhere");
  expect(html).not.toContain("data-klein"); // the trace that placed the links is not left behind
  expect(html).toContain('<script src="prototype.js"></script>');
  const links = [...html.matchAll(/data-link="([^"]*)"/g)].map((m) =>
    JSON.parse((m[1] as string).replaceAll("&quot;", '"')),
  );
  expect(links).toMatchObject([
    { to: "detail", on: "click", duration: 300, out: [{}, { transform: "translateX(-100%)" }] },
    { to: "home", on: "hover", in: [{ opacity: 0 }, { opacity: 1 }] },
  ]);
  expect(text["styles.css"]).toContain(".klein-screens > [data-screen] { grid-area: 1 / 1; }");
  // a frame without links exports as it did
  expect(Object.keys(byPath(generateHtml(doc, "elsewhere" as Id, fakeEnv))).sort()).toEqual([
    "index.html",
    "styles.css",
  ]);
});

test("an empty frame as a screen is its element alone, with none of the code around its JSX", () => {
  const html = byPath(generateHtml(docOf(["frame", "b", { w: 100, h: 100 }, []]), "b" as Id, fakeEnv))[
    "index.html"
  ];
  expect(html).toContain('<div class="w-[100px] h-[100px]"></div>\n</body>');
});

test("a link on a layer of a component is played by each instance's element (a nav bar's links on every page)", () => {
  const doc = docOf(
    [
      "frame",
      "nav",
      { w: 100, h: 20, component: true },
      [["rect", "go", { w: 20, h: 20, link: { to: "b" } }]],
    ],
    ["frame", "f", { w: 100, h: 100 }, [["instance", "i", { component: "nav", w: 100, h: 20 }]]],
    ["frame", "b", { x: 300, w: 100, h: 100 }, []],
  );
  const files = byPath(generateHtml(doc, "f" as Id, fakeEnv));
  expect(files["index.html"]).toContain('<section data-screen="b" hidden>');
  expect(files["index.html"]).toMatch(
    /<div class="[^"]*w-\[20px\][^"]*" data-link="\{&quot;to&quot;:&quot;b&quot;/,
  );
  expect(files["prototype.js"]).toBeDefined();
});
