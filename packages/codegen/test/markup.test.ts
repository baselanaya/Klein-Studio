import * as fc from "fast-check";
import { MARKUP_LIMITS, markupOps, parseMarkup } from "../src/markup.ts";

type Op = { ref: string; kind: string; name: string; at: { parent: string }; props: Record<string, unknown> };
const run = (text: string, syntax: "jsx" | "html" = "jsx", extra: Record<string, unknown> = {}) => {
  const warnings: string[] = [];
  const r = markupOps(text, syntax, { at: { parent: "p1" }, warn: (m) => warnings.push(m), ...extra });
  return { ...r, warnings, ops: "ops" in r ? (r.ops as Op[]) : [] };
};

test("JSX + Tailwind: auto layout, sizes, padding, gap, fills, radius and text with runs", () => {
  const { ops, warnings } = run(
    `export function Card() {
      return (
        <div className="flex flex-col gap-4 p-6 bg-slate-900 rounded-xl w-[320px]" data-name="Card">
          <h1 className="text-2xl font-bold text-white">Hello <em>there</em></h1>
          <div className="flex items-center justify-between">
            <span className="text-sm text-slate-400 whitespace-nowrap">{"Plan"}</span>
            <button className="px-4 py-2 bg-blue-500 text-white rounded-lg">Save</button>
          </div>
        </div>
      );
    }`,
    "jsx",
    { ref: "$card" },
  );
  expect(warnings).toEqual(["only the JSX elements are read; the code around them is ignored"]);
  const [card, title, row, label, button, save] = ops as [Op, Op, Op, Op, Op, Op];
  expect(card).toMatchObject({
    ref: "$card",
    name: "Card",
    kind: "frame",
    at: { parent: "p1" },
    props: { layout: "column", gap: 16, padding: [24, 24, 24, 24], radius: 12, w: 320, h: "hug" },
  });
  expect(card.props.fills).toEqual([{ kind: "solid", color: "#0F172A" }]);
  expect(title).toMatchObject({
    kind: "text",
    at: { parent: "$card" },
    props: {
      content: "Hello there",
      size: 24,
      weight: 700,
      w: "fill",
      runs: [{ start: 6, end: 11, italic: true }],
    },
  });
  expect(title.props.lineHeight).toBeCloseTo(32 / 24, 3);
  expect(row.props).toMatchObject({
    layout: "row",
    crossAlign: "center",
    mainAlign: "space-between",
    w: "fill",
  });
  expect(label.props).toMatchObject({ content: "Plan", w: "hug", size: 14 });
  expect(button.props).toMatchObject({ padding: [8, 16, 8, 16], radius: 8 });
  expect(save).toMatchObject({ kind: "text", at: { parent: button.ref }, props: { content: "Save" } });
});

test("HTML + inline CSS: entities, line breaks, bold and links as runs, borders as strokes inside the padding", () => {
  const { ops, warnings } = run(
    `<!doctype html><html><head><title>x</title><style>p{color:red}</style></head><body>
      <section style="display:flex; flex-direction:column; padding:10px 20px; border:2px solid #333; background:#fff">
        <p style="font-size:20px; line-height:30px; color:rgb(255 0 0)">Fish &amp; chips<br>are <b>hot</b> at <a href="https://example.com">us</a>&nbsp;now</p>
      </section></body></html>`,
    "html",
  );
  expect(warnings).toEqual([]);
  const [section, p] = ops as [Op, Op];
  expect(section.props).toMatchObject({
    layout: "column",
    padding: [12, 22, 12, 22],
    strokes: [{ kind: "solid", color: "#333333" }],
    strokeWidths: [2, 2, 2, 2],
    fills: [{ kind: "solid", color: "#FFFFFF" }],
  });
  expect(p.props).toMatchObject({
    content: "Fish & chips\nare hot at us now",
    size: 20,
    lineHeight: 1.5,
    fills: [{ kind: "solid", color: "#FF0000" }],
    runs: [
      { start: 17, end: 20, weight: 700 },
      { start: 24, end: 26, underline: true, link: "https://example.com" },
    ],
  });
});

test("the document's variables are bound by their CSS names", () => {
  const vars = new Map([
    ["sea", { id: "v_sea", value: "#123456" }],
    ["space-md", { id: "v_md", value: 12 }],
  ]);
  const { ops, warnings } = run(
    `<div className="flex gap-(--space-md) bg-sea"><span className="text-sea">a</span></div>`,
    "jsx",
    {
      vars,
    },
  );
  expect(warnings).toEqual([]);
  expect(ops[0]?.props).toMatchObject({
    gap: 12,
    fills: [{ kind: "solid", color: "#123456" }],
    bind: { gap: "v_md", "fills[0].color": "v_sea" },
  });
  expect(ops[1]?.props).toMatchObject({ bind: { "fills[0].color": "v_sea" } });
});

test("absolute children of a frame without flex keep their place; an unknown class is a warning", () => {
  const { ops, warnings } = run(
    `<div className="relative w-[200px] h-[100px] wobble"><div className="absolute left-[10px] top-[20px] w-[30px] h-[40px] bg-[#FF0000]" /></div>`,
  );
  expect(warnings).toEqual(['the class "wobble" is not one Klein knows; skipped']);
  expect(ops[0]?.props).toMatchObject({ layout: "none", w: 200, h: 100 });
  expect(ops[1]?.props).toMatchObject({ x: 10, y: 20, w: 30, h: 40 });
  expect(ops[1]?.props.absolute).toBeUndefined();
});

test("hostile markup is inert: no code runs, nothing is fetched, scripts and handlers are dropped", () => {
  const { ops, warnings } = run(
    `<div onClick={() => fetch("https://evil")} dangerouslySetInnerHTML={{ __html: "<img src=x onerror=alert(1)>" }} {...props}>
      {alert(1)}
      <script>{"alert(1)"}</script>
      <a href="javascript:alert(1)">x</a>
      <img src="https://tracker.example/p.gif" alt="Logo" className="w-[10px] h-[10px]" />
      <svg viewBox="0 0 10 10"><path d="M0 0L10 10" /></svg>
      <Card>{"inside"}</Card>
    </div>`,
  );
  const text = JSON.stringify(ops);
  expect(text).not.toMatch(/evil|alert|tracker|javascript|onerror/);
  expect(warnings.join("\n")).toMatch(/onClick is code/);
  expect(warnings.join("\n")).toMatch(/dangerouslySetInnerHTML/);
  expect(warnings.join("\n")).toMatch(/spread/);
  expect(warnings.join("\n")).toMatch(/\{alert\(1\)\} is code/);
  expect(warnings.join("\n")).toMatch(/<script> is not drawn/);
  expect(warnings.join("\n")).toMatch(/javascript:alert\(1\)" is not an https/);
  expect(warnings.join("\n")).toMatch(
    /<img> is imported as an empty frame of its size; the image is not fetched/,
  );
  expect(warnings.join("\n")).toMatch(/<Card> is a component/);
  expect(ops.find((o) => o.name === "Logo")?.props).toMatchObject({ w: 10, h: 10 });
  expect(text).toContain('"content":"inside"');
});

test("the svg the export lays over a box to draw its strokes is left out, and said, not read as a layer", () => {
  const { ops, warnings } = run(
    `<section className="w-[120px] h-[80px] relative flex isolate" data-name="card">
      <svg className="absolute inset-0 -z-1 overflow-visible pointer-events-none" width="100%" height="100%" aria-hidden="true">
        <rect width="100%" height="100%" fill="none" stroke="#FF0000" strokeWidth="4" />
      </svg>
      <div className="w-[20px] h-[20px]" data-name="dot" />
    </section>`,
  );
  expect(ops.map((o) => o.name)).toEqual(["card", "dot"]);
  expect(warnings).toContain("an <svg> laid over its whole box draws that box's strokes; they are not read");
});

test("what cannot be read at all is a problem: too big, too deep, too many elements, a DOCTYPE with entities", () => {
  const problem = (text: string, syntax: "jsx" | "html" = "html") => {
    const r = markupOps(text, syntax, { at: { parent: "p1" }, warn: () => {} });
    return "problems" in r ? r.problems[0]?.message : "ok";
  };
  expect(problem("<div>".padEnd(MARKUP_LIMITS.bytes + 1, "a"))).toMatch(/over 262144 bytes/);
  expect(problem("<div>".repeat(100))).toMatch(/nested more than 48 deep/);
  expect(problem("<br>".repeat(6000))).toMatch(/more than 5000 elements/);
  expect(problem('<!DOCTYPE x [<!ENTITY a "aaaa">]><p>&a;</p>')).toMatch(/DOCTYPE with declarations/);
  expect(problem("<div>{1 + </div>", "jsx")).toMatch(/not closed/);
  expect(problem("   ")).toMatch(/no elements or text/);
});

test("crafted repeats finish in well under 50 ms each", () => {
  const cases = [
    "<!--".repeat(50_000),
    "<".repeat(50_000),
    "<a ".repeat(50_000),
    "&".repeat(50_000),
    "&#".repeat(50_000),
    "{".repeat(50_000),
    "<div>{'".repeat(5_000),
    `<div style="${"(".repeat(50_000)}">`,
    `<div className="${"[".repeat(50_000)}">x</div>`,
    `<div className="${"p-4 ".repeat(20_000)}">x</div>`,
    `<p>${"<b>".repeat(40)}${" a".repeat(20_000)}</p>`,
    "<!".repeat(50_000),
    `<div style={{${"a:'x',".repeat(20_000)}}} />`,
  ];
  // a shared CI runner is several times slower (64 ms on Windows for what takes 12 ms here); a quadratic scan
  // would still take seconds
  const bound = process.env.CI ? 250 : 50;
  for (const c of cases)
    for (const syntax of ["jsx", "html"] as const) {
      run(c, syntax); // warmed up: the bound is on the work, not on compiling the scanner
      const t = performance.now();
      run(c, syntax);
      expect(performance.now() - t, `${syntax} ${c.slice(0, 20)}`).toBeLessThan(bound);
    }
});

test("random tag soup never throws and never hangs: ops or plain problems", () => {
  const piece = fc.oneof(
    fc.constantFrom(
      "<div>",
      "</div>",
      "<span",
      ">",
      "/>",
      "<>",
      "</>",
      "{",
      "}",
      '"',
      "'",
      "`",
      "<!--",
      "-->",
      "<p class='flex gap-2 p-4'>",
      'className="bg-[#fff] w-[10px]"',
      "style={{color:'red'}}",
      'style="color:red;padding:1px 2px"',
      "&amp;",
      "&#x;",
      "<br>",
      "<script>",
      "<svg>",
      "=",
      "{/*",
      "*/}",
      "\n",
    ),
    fc.string({ maxLength: 8 }),
  );
  fc.assert(
    fc.property(fc.array(piece, { maxLength: 60 }), fc.constantFrom("jsx", "html"), (parts, syntax) => {
      const r = markupOps(parts.join(""), syntax as "jsx" | "html", { at: { parent: "p1" }, warn: () => {} });
      expect("ops" in r || ("problems" in r && r.problems.every((p) => typeof p.message === "string"))).toBe(
        true,
      );
    }),
    { numRuns: 600 },
  );
});

test("a tag named like an Object key is a tag like any other, not a crash (the fuzz above, M19)", () => {
  const at = { at: { parent: "p1" }, warn: () => {} };
  for (const syntax of ["jsx", "html"] as const)
    for (const src of [
      "<valueOf<div>",
      "<valueOf>x</valueOf>",
      "<constructor><p>x</p></constructor>",
      "<toString/>",
    ]) {
      const r = markupOps(src, syntax, at);
      expect("ops" in r || ("problems" in r && r.problems.every((p) => typeof p.message === "string"))).toBe(
        true,
      );
    }
});

test("JSX string literals keep their escapes, as codegen writes them", () => {
  const r = parseMarkup(`<p>{"a \\"b\\"\\n\\u00e9"}</p>`, "jsx", () => {});
  expect(r).toEqual({ roots: [{ tag: "p", attrs: new Map(), style: [], children: ['a "b"\né'] }] });
});

test("long runs of digits in a number, a length or a line height are read in linear time", () => {
  const digits = "1".repeat(200_000);
  for (const text of [
    `<div tabIndex={${digits}x} />`,
    `<div style="width:${digits}x" />`,
    `<p style="line-height:${digits}x">a</p>`,
  ]) {
    const t = performance.now();
    const r = run(text, text.includes("{") ? "jsx" : "html");
    expect(performance.now() - t, text.slice(0, 30)).toBeLessThan(200);
    expect(r.warnings.length + ("problems" in r ? 1 : 0)).toBeGreaterThan(0);
  }
});

test("a var() with a long fallback is read in linear time", () => {
  const t = performance.now();
  const r = run(`<div style="width: var(--w,${" ".repeat(100_000)}x" />`, "html");
  expect(performance.now() - t).toBeLessThan(200);
  expect(r.warnings.length).toBeGreaterThan(0);
});

test("warnings are bounded in number and length", () => {
  const long = "x".repeat(60_000);
  const text = `<div ${long}={a} style={{${long.slice(0, 60)}: b}}>${Array.from(
    { length: 1_000 },
    (_, i) =>
      `<p className="${long.slice(0, 60)}${i}" style={{ display: "flex", justifyContent: "${long.slice(0, 60)}" }}>{f(${i})}</p>`,
  ).join("")}</div>`;
  const t = performance.now();
  const r = run(text);
  expect(performance.now() - t).toBeLessThan(200);
  expect("problems" in r).toBe(false);
  expect(r.warnings.length).toBeLessThanOrEqual(50);
  for (const w of r.warnings) expect(w.length).toBeLessThanOrEqual(200);
});
