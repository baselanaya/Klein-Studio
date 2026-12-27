import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Doc, type Id, parse } from "@klein/core";
import { fakeEnv } from "../../core/test/env.ts";
import {
  classCss,
  cssRules,
  parseColor,
  parseLength,
  parseShadows,
  parseStyle,
  selector,
} from "../src/css.ts";
import { generate } from "../src/index.ts";
import { repo } from "./helpers.ts";

const load = (file: string): Doc => {
  const r = parse(JSON.parse(readFileSync(join(repo, file), "utf8")));
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  return r.doc;
};
const decls = (cls: string, theme?: Set<string>) => classCss(cls, theme)?.decls;

test("every class codegen writes for the fixtures and the eval's samples has CSS", () => {
  const cases: [string, string][] = [
    ["fixtures/settings.klein", "n_6lxnp4"],
    ["fixtures/settings-system.klein", "n_6lxnp4"],
    ["docs/evaluation/samples/run1-landing.klein", "n_kafkhj"],
    ["docs/evaluation/samples/run2-app.klein", "n_eogfmi"],
    ["docs/evaluation/samples/run4-system.klein", ""],
  ];
  for (const [file, id] of cases) {
    const doc = load(file);
    const targets = id
      ? [id]
      : [...doc.nodes.values()]
          .filter((n) => n.kind === "frame" && doc.nodes.get(n.parent as Id)?.kind === "page")
          .map((n) => n.id);
    for (const target of targets) {
      const files = generate(doc, target as Id, fakeEnv);
      const theme = new Set(
        [...(files.find((f) => f.path === "theme.css")?.text ?? "").matchAll(/--color-([a-z0-9-]+):/g)].map(
          (m) => m[1] as string,
        ),
      );
      const classes = files
        .filter((f) => f.path.endsWith(".tsx"))
        .flatMap((f) => [...f.text.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)])
        .flatMap((m) => (m[1] ?? m[2] ?? "").replace(/\$\{[^}]*\}/g, " ").split(/\s+/))
        .filter(Boolean);
      expect(classes.length, `${file} ${target}`).toBeGreaterThan(0);
      expect(cssRules(classes, theme).unknown, `${file} ${target}`).toEqual([]);
    }
  }
}, 60_000);

test("codegen's classes, as CSS", () => {
  expect(decls("w-[390px]")).toEqual([["width", "390px"]]);
  expect(decls("px-[16px]")).toEqual([
    ["padding-left", "16px"],
    ["padding-right", "16px"],
  ]);
  expect(decls("gap-(--space-md)")).toEqual([["gap", "var(--space-md)"]]);
  expect(decls("bg-[#1E2024]")).toEqual([["background-color", "#1E2024"]]);
  expect(decls("bg-sea", new Set(["sea"]))).toEqual([["background-color", "var(--color-sea)"]]);
  expect(decls("bg-sea")).toBeUndefined();
  expect(decls("text-[15px]")).toEqual([["font-size", "15px"]]);
  expect(decls("text-[#ECEEF1]")).toEqual([["color", "#ECEEF1"]]);
  expect(decls("text-(length:--size-h1)")).toEqual([["font-size", "var(--size-h1)"]]);
  expect(decls("font-[600]")).toEqual([["font-weight", "600"]]);
  expect(decls("font-hanken-grotesk")).toEqual([["font-family", "var(--font-hanken-grotesk)"]]);
  expect(decls("leading-[19.5px]")).toEqual([
    ["--tw-leading", "19.5px"],
    ["line-height", "19.5px"],
  ]);
  // a size a mode changes: each line rounded to a whole pixel, as Klein lays it out
  expect(decls("leading-[round(calc(var(--size-body)*1.6),1px)]")).toEqual([
    ["--tw-leading", "round(calc(var(--size-body)*1.6),1px)"],
    ["line-height", "round(calc(var(--size-body)*1.6),1px)"],
  ]);
  expect(decls("-outline-offset-[1px]")).toEqual([["outline-offset", "-1px"]]);
  expect(decls("outline-[2px]")).toEqual([["outline-width", "2px"]]);
  expect(decls("outline-[#FFFFFF]")).toEqual([["outline-color", "#FFFFFF"]]);
  expect(decls("shadow-[0px_4px_12px_#00000033]")).toEqual([["box-shadow", "0px 4px 12px #00000033"]]);
  expect(decls("[clip-path:ellipse(10px_10px_at_5px_5px)]")).toEqual([
    ["clip-path", "ellipse(10px 10px at 5px 5px)"],
  ]);
  expect(decls("left-[calc(50%+4px)]")).toEqual([["left", "calc(50% + 4px)"]]);
  expect(decls("-translate-x-1/2")?.[0]).toEqual(["--tw-translate-x", "-50%"]);
  expect(decls("rotate-[45deg]")).toEqual([["rotate", "45deg"]]);
  expect(decls("mix-blend-multiply")).toEqual([["mix-blend-mode", "multiply"]]);
  expect(decls("opacity-[0.4]")).toEqual([["opacity", "0.4"]]);
  expect(decls("-ml-[8px]")).toEqual([["margin-left", "-8px"]]);
  expect(decls("-z-1")).toEqual([["z-index", "-1"]]);
  expect(decls("isolate")).toEqual([["isolation", "isolate"]]);
  expect(classCss("max-[390px]:hidden")).toEqual({ decls: [["display", "none"]], variants: ["max-[390px]"] });
  expect(classCss("group-hover:bg-[#FFFFFF]")?.variants).toEqual(["group-hover"]);
});

test("common hand-written classes", () => {
  expect(decls("p-4")).toEqual([["padding", "16px"]]);
  expect(decls("gap-2.5")).toEqual([["gap", "10px"]]);
  expect(decls("w-full")).toEqual([["width", "100%"]]);
  expect(decls("w-1/2")).toEqual([["width", "50%"]]);
  expect(decls("text-sm")).toEqual([
    ["font-size", "14px"],
    ["line-height", "var(--tw-leading, 20px)"],
  ]);
  expect(decls("font-semibold")).toEqual([["font-weight", "600"]]);
  expect(decls("rounded-lg")).toEqual([["border-radius", "8px"]]);
  expect(decls("rounded")).toEqual([["border-radius", "4px"]]);
  expect(decls("bg-slate-900")).toEqual([["background-color", "#0F172A"]]);
  expect(decls("bg-black/50")).toEqual([["background-color", "#00000080"]]);
  expect(decls("text-white")).toEqual([["color", "#FFFFFF"]]);
  expect(decls("border")).toEqual([
    ["border-width", "1px"],
    ["border-style", "solid"],
  ]);
  expect(decls("border-b-2")).toEqual([
    ["border-bottom-width", "2px"],
    ["border-bottom-style", "solid"],
  ]);
  expect(decls("border-gray-200")).toEqual([["border-color", "#E5E7EB"]]);
  expect(decls("shadow-md")?.[0]?.[0]).toBe("box-shadow");
  expect(decls("tracking-tight")).toEqual([["letter-spacing", "-0.025em"]]);
  expect(decls("max-w-md")).toEqual([["max-width", "28rem"]]);
  for (const unknown of ["bg-nope-500", "frobnicate", "text-[16px]:x", "p-", "dark:bg-black"])
    expect(classCss(unknown), unknown).toBeUndefined();
});

test("nothing from a class ends a rule, comments, escapes or fetches", () => {
  for (const evil of [
    "bg-[red;}body{display:none]",
    "w-[1px}*{color:red]",
    "bg-[url(https://example.com/x.png)]",
    "[background:url(//e.com)]",
    "w-[1px/*]",
    "font-['a\"]",
    "w-[calc(1px]",
    "[x:y\\]",
    "bg-[image-set(x)]",
    "[--x:@import]",
  ])
    expect(classCss(evil), evil).toBeUndefined();
  expect(cssRules(["bg-[red;}body{display:none]"]).css).toBe("");
});

test("rules: escaped selectors, states and media after the plain ones, hidden last", () => {
  const { css, unknown } = cssRules(["max-[390px]:flex", "hidden", "hover:bg-[#FFFFFF]", "p-[4px]", "flex"]);
  expect(unknown).toEqual([]);
  expect(css.split("\n")).toEqual([
    ".p-\\[4px\\] { padding: 4px; }",
    ".flex { display: flex; }",
    ".hidden { display: none; }",
    ".hover\\:bg-\\[\\#FFFFFF\\]:hover { background-color: #FFFFFF; }",
    "@media (width < 390px) { .max-\\[390px\\]\\:flex { display: flex; } }",
  ]);
  expect(cssRules(["group-hover:opacity-[0.5]"]).css).toBe(
    ".group:hover .group-hover\\:opacity-\\[0\\.5\\] { opacity: 0.5; }",
  );
  expect(selector("a b\nc")).toBe(".abc");
});

test("CSS values read back", () => {
  expect(parseColor("#abc")).toBe("#AABBCC");
  expect(parseColor("#1e2024")).toBe("#1E2024");
  expect(parseColor("rgb(255 0 0 / 0.5)")).toBe("#FF000080");
  expect(parseColor("rgba(0, 0, 0, 0.1)")).toBe("#0000001A");
  expect(parseColor("white")).toBe("#FFFFFF");
  expect(parseColor("hsl(0 0% 0%)")).toBeUndefined();
  expect(parseLength("12px")).toBe(12);
  expect(parseLength("1.5rem")).toBe(24);
  expect(parseLength("0.5em", 20)).toBe(10);
  expect(parseLength("50%")).toBeUndefined();
  expect(parseShadows("0px 4px 12px #00000033, inset 0 -1px 0 0 #FFFFFF")).toEqual([
    { inset: false, x: 0, y: 4, blur: 12, spread: 0, color: "#00000033" },
    { inset: true, x: 0, y: -1, blur: 0, spread: 0, color: "#FFFFFF" },
  ]);
  expect(parseStyle("color: red; background: url('a;b'); --x: 1 !important;; bad")).toEqual([
    ["color", "red"],
    ["background", "url('a;b')"],
    ["--x", "1"],
  ]);
});

test("a calc in an arbitrary value gets the spaces CSS needs around + and -, as Tailwind gives it", () => {
  expect(decls("left-[calc(50%+-72px)]")).toEqual([["left", "calc(50% + -72px)"]]);
  expect(decls("top-[calc(50%+16px)]")).toEqual([["top", "calc(50% + 16px)"]]);
  expect(decls("w-[calc(100%-var(--space-8))]")).toEqual([["width", "calc(100% - var(--space-8))"]]);
  expect(decls("w-[calc(var(--a)+4px)]")).toEqual([["width", "calc(var(--a) + 4px)"]]);
});
