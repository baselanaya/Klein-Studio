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
