// biome-ignore-all lint/suspicious/noTemplateCurlyInString: hostile text is meant to look like code
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { type Doc, evaluate, type Id, parse } from "@klein/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { docOf, fakeEnv } from "../../core/test/env.ts";
import { type CodeFile, generate } from "../src/index.ts";

const repo = resolve(import.meta.dirname, "../../..");
const load = (file: string): Doc => {
  const r = parse(JSON.parse(readFileSync(join(repo, file), "utf8")));
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  return r.doc;
};
const SCREEN = "n_6lxnp4" as Id;
const byPath = (files: readonly CodeFile[]) => Object.fromEntries(files.map((f) => [f.path, f.text]));
const write = (files: readonly CodeFile[]) => {
  const dir = mkdtempSync(join(tmpdir(), "klein-codegen-"));
  for (const f of files) {
    mkdirSync(dirname(join(dir, f.path)), { recursive: true });
    writeFileSync(join(dir, f.path), f.text);
  }
  return dir;
};
/** `tsc --noEmit` on the files in a project of their own: strict, react-jsx, the repository's React types. */
const compile = (files: readonly CodeFile[]) => {
  const dir = write(files);
  const types = join(repo, "node_modules/@types/react");
  writeFileSync(
    join(dir, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        noUncheckedIndexedAccess: true,
        exactOptionalPropertyTypes: true,
        jsx: "react-jsx",
        module: "esnext",
        moduleResolution: "bundler",
        target: "es2022",
        noEmit: true,
        skipLibCheck: true,
        types: [],
        paths: { react: [types], "react/*": [`${types}/*`] },
      },
      include: ["**/*.ts", "**/*.tsx"],
    }),
  );
  try {
    execFileSync(process.execPath, [join(repo, "node_modules/typescript/bin/tsc"), "-p", dir], {
      encoding: "utf8",
      stdio: "pipe",
    });
    return "";
  } catch (e) {
    return String((e as { stdout?: string }).stdout ?? e);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};
/** The screen rendered to HTML on the server, through the generated modules. */
const render = async (files: readonly CodeFile[], name: string) => {
  const dir = write(files);
  try {
    const mod = (await import(join(dir, `${name}.tsx`))) as Record<string, () => unknown>;
    return renderToStaticMarkup(createElement(mod[name] as () => null));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

describe("settings.klein", () => {
  const files = generate(load("fixtures/settings.klein"), SCREEN, fakeEnv);
  test("snapshot", () => {
    expect(byPath(files)).toMatchSnapshot();
  });
  test("auto-layout becomes flex, sizes become widths, semantics follow names", () => {
    const screen = byPath(files)["Settings.tsx"] as string;
    expect(screen).toContain(
      'className="w-[390px] h-[844px] flex flex-col items-start overflow-hidden bg-[#1E2024]"',
    );
    expect(screen).toContain('<h1 className="');
    expect(screen).toContain("justify-between");
    expect(screen).toContain("flex-1 basis-0");
  });
  test("it compiles", () => {
    expect(compile(files)).toBe("");
  }, 60_000);
});

describe("settings-system.klein: components and variables", () => {
  const files = generate(load("fixtures/settings-system.klein"), SCREEN, fakeEnv);
  const text = byPath(files);
  test("snapshot", () => {
    expect(text).toMatchSnapshot();
  });
  test("variables are theme colours and CSS lengths; components are React components with their overrides as props", () => {
    expect(text["theme.css"]).toContain("--color-surface: #282A30;");
    expect(text["theme.css"]).toContain("--radius-card: 12px;");
    expect(text["Settings.tsx"]).toContain("bg-surface");
    expect(text["Settings.tsx"]).toContain('import { SettingRow } from "./components/SettingRow";');
    expect(text["Settings.tsx"]).toMatch(
      /<SettingRow className="self-stretch h-\[52px\] shrink-0" [^\n]*label="Language"/,
    );
    expect(text["Settings.tsx"]).toMatch(/<SettingRow [^\n]*value="English"/);
    // an instance that changes only the colour still passes the whole slot: the slot replaces its alignment too
    expect(text["Settings.tsx"]).toContain('toggleClass="p-[2px] justify-end rounded-[13px] bg-[#E0447C]"');
    expect(text["components/Toggle.tsx"]).toContain(
      'toggleClass = "p-[2px] justify-end rounded-[13px] bg-accent"',
    );
    expect(text["components/SettingRow.tsx"]).toMatch(/export function SettingRow\(/);
    expect(text["components/Toggle.tsx"]).toBeDefined();
    expect(Object.keys(text).sort()).toEqual([
      "Settings.tsx",
      "components/SettingRow.tsx",
      "components/Toggle.tsx",
      "index.ts",
      "theme.css",
    ]);
  });
  test("it compiles", () => {
    expect(compile(files)).toBe("");
  }, 60_000);
  test("traced, every element names its layer, and it still compiles", async () => {
    const traced = generate(load("fixtures/settings-system.klein"), SCREEN, fakeEnv, { trace: true });
    expect(compile(traced)).toBe("");
    const html = await render(traced, "Settings");
    const addrs = [...html.matchAll(/data-klein="([^"]+)"/g)].map((m) => m[1]);
    const doc = load("fixtures/settings-system.klein");
    const layers = evaluate(doc, SCREEN, 0, fakeEnv).layers.map((l) => l.addr);
    expect(addrs.sort()).toEqual([...layers].sort());
  }, 60_000);
  test("it renders the same words as Klein draws", async () => {
    const html = await render(files, "Settings");
    for (const words of ["Appearance", "Language", "English", "2.4 of 5 GB", "Ask before deleting"])
      expect(html).toContain(words);
  });
});

describe("the document is untrusted input", () => {
  const nasty = docOf([
    "frame",
    "root",
    { w: 300, h: 200, layout: "column", component: false },
    [
      [
        "text",
        "t1",
        { content: '{"} ${x} </p><script>alert(1)</script> {alert(2)}', font: "'];@import url(x)" },
      ],
      ["frame", "comp", { component: true, w: 50, h: 20 }, [["text", "t2", { content: "a&amp;b" }]]],
      ["instance", "i1", { component: "comp", "o:t2:content": "`${process.exit()}`" }],
    ],
  ]);
  const names = new Map([
    ["root", "</script>{alert(1)}"],
    ["comp", "default"],
    ["t2", "class"],
  ]);
  const doc: Doc = {
    ...nasty,
    nodes: new Map(
      [...nasty.nodes].map(([id, n]) => [id, names.has(id) ? { ...n, name: names.get(id) as string } : n]),
    ),
  };
  const files = generate(doc, "root" as Id, fakeEnv);
  test("names become safe identifiers and file names", () => {
    for (const f of files) expect(f.path).toMatch(/^(components\/)?[A-Za-z][A-Za-z0-9]*\.(tsx|ts|css)$/);
    expect(files.map((f) => f.text).join("\n")).not.toContain("@import url");
  });
  test("it compiles, and text comes out as the words it is", async () => {
    expect(compile(files)).toBe("");
    const name = (
      files.find((f) => f.path.endsWith(".tsx") && !f.path.startsWith("components"))?.path ?? ""
    ).slice(0, -4);
    const html = await render(files, name);
    expect(html).not.toContain("<script>");
    expect(html).toContain("{&quot;} ${x} &lt;/p&gt;&lt;script&gt;alert(1)&lt;/script&gt; {alert(2)}");
    expect(html).toContain("`${process.exit()}`");
    expect(html).toContain("a&amp;amp;b");
  });
});

describe("boxes match the render (eval bug 6)", () => {
  /** Lines laid out as Skia does: each line's height is rounded up to a whole pixel. */
  const skiaLike = {
    ...fakeEnv,
    text: {
      ...fakeEnv.text,
      measure: (run: Parameters<typeof fakeEnv.text.measure>[0], max: number | null) => {
        const m = fakeEnv.text.measure(run, max);
        const line = Math.ceil(run.size * run.lineHeight);
        return {
          ...m,
          h: m.lines.length * line,
          lines: m.lines.map((l, i) => ({ ...l, baseline: i * line + run.size })),
        };
      },
    },
  };
  const text = (props: Record<string, unknown>) =>
    byPath(
      generate(
        docOf(["frame", "f", { w: 300, h: 600, layout: "column" }, [["text", "t", { w: "fill", ...props }]]]),
        "f" as Id,
        skiaLike,
      ),
    )["F.tsx"] as string;

  test("repeated, leading and trailing spaces are kept", () => {
    expect(text({ content: "a  ·  b" })).toMatch(
      /whitespace-pre-wrap[^"]*">\{"a {2}· {2}b"\}|whitespace-pre-wrap[^"]*">a {2}· {2}b</,
    );
    expect(text({ content: "plain words" })).not.toMatch(/whitespace-pre/);
    expect(
      byPath(
        generate(
          docOf(["frame", "f", { layout: "row" }, [["text", "t", { content: " x  y" }]]]),
          "f" as Id,
          skiaLike,
        ),
      )["F.tsx"],
    ).toMatch(/whitespace-pre[ "]/);
  });
  test("the line height is the one each line is laid out at, so 20 lines end where Klein's do", () => {
    const content = Array.from({ length: 20 }, (_, i) => `line${i}`).join("\n");
    // 15 px × 1.3 is 19.5 px; Skia lays each line at 20 px, so line 20 starts 9.5 px lower than 1.3 would put it
    expect(text({ content, size: 15, lineHeight: 1.3 })).toMatch(/leading-\[20px\]/);
  });
  test("an instance that overrides a text's size passes the line height for that size too (run 1's nav button)", () => {
    const files = byPath(
      generate(
        docOf([
          "frame",
          "f",
          { w: 300, h: 200, layout: "column" },
          [
            [
              "frame",
              "btn",
              { component: true, layout: "row" },
              [["text", "label", { content: "Go", size: 16 }]],
            ],
            ["instance", "nav", { component: "btn", "o:label:size": 15 }],
          ],
        ]),
        "f" as Id,
        skiaLike,
      ),
    );
    // 16 × 1.3 lays out at 21 px; 15 × 1.3 at 20 px
    expect(files["components/Btn.tsx"]).toMatch(/leading-\[21px\]/);
    expect(files["F.tsx"]).toMatch(/text-\[15px\][^"]*leading-\[20px\]|leading-\[20px\][^"]*text-\[15px\]/);
  });
  test("hidden layers are not exported", () => {
    const files = generate(
      docOf(["frame", "f", { layout: "column" }, [["text", "gone", { content: "secret", visible: false }]]]),
      "f" as Id,
      fakeEnv,
    );
    expect(byPath(files)["F.tsx"]).not.toMatch(/secret/);
  });
  test("an instance written out in full is a warning; run 1's PricingCard is listed", () => {
    const warnings: string[] = [];
    generate(load("docs/evaluation/samples/run1-landing.klein"), "n_kafkhj" as Id, fakeEnv, { warnings });
    expect(warnings.some((w) => /Pricing Card/.test(w) && /in full/.test(w))).toBe(true);
  });
});
