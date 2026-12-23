import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import {
  importSvg,
  type LayoutHint,
  parseXml,
  SVG_BUDGET,
  type SvgLayer,
  type SvgSpent,
  svgSize,
} from "../src/svg-import.ts";
import { ck } from "./ck.ts";

const read = (svg: string, hints?: Map<string, LayoutHint>) => {
  const warnings: string[] = [];
  const spent = {} as SvgSpent;
  const t = performance.now();
  const frame = importSvg(ck, parseXml(svg), {
    warn: (m) => warnings.includes(m) || warnings.push(m),
    spent,
    ...(hints ? { hints } : {}),
  });
  const ms = performance.now() - t;
  if (process.env.SVG_MS) console.log(`import ${ms.toFixed(1)} ms`, spent);
  return { frame, warnings, spent, ms, kids: frame.children as SvgLayer[] };
};
const uses = (n: number, href: string, extra = (_i: number) => "") =>
  Array.from({ length: n }, (_, i) => `<use href="#${href}" ${extra(i)}/>`).join("");

describe("importSvg", () => {
  test("size from width, height and viewBox", () => {
    expect(svgSize(parseXml(`<svg width="24" height="24"/>`))).toEqual({ width: 24, height: 24 });
    expect(svgSize(parseXml(`<svg viewBox="0 0 40 20"/>`))).toEqual({ width: 40, height: 20 });
    expect(svgSize(parseXml(`<svg width="80" viewBox="0 0 40 20"/>`))).toEqual({ width: 80, height: 40 });
    expect(svgSize(parseXml(`<svg/>`))).toEqual({ width: 300, height: 150 });
    expect(svgSize(parseXml(`<svg width="1in" height="72pt"/>`))).toEqual({ width: 96, height: 96 });
  });

  test("a rect and a circle under a plain transform stay a rect and an ellipse; viewBox scales them", () => {
    const { frame, kids } = read(
      `<svg width="48" height="48" viewBox="0 0 24 24"><title>Badge</title>` +
        `<rect x="2" y="3" width="10" height="8" rx="2" fill="#f00" fill-opacity="0.5"/>` +
        `<circle cx="18" cy="18" r="4" style="fill: rgb(0, 0, 255); stroke: #000; stroke-width: 1"/></svg>`,
    );
    expect(frame).toMatchObject({ kind: "frame", name: "Badge", props: { w: 48, h: 48 } });
    expect(kids[0]).toMatchObject({
      kind: "rect",
      props: {
        x: 4,
        y: 6,
        w: 20,
        h: 16,
        radius: 4,
        fills: [{ kind: "solid", color: "#FF000080" }],
        strokes: [],
      },
    });
    expect(kids[1]).toMatchObject({
      kind: "ellipse",
      props: { x: 28, y: 28, w: 16, h: 16, strokeWidth: 2, fills: [{ color: "#0000FF" }] },
    });
  });

  test("a turned rect becomes a path whose box is its bounds", () => {
    const { kids } = read(
      `<svg width="100" height="100"><rect x="0" y="0" width="10" height="10" transform="translate(50 50) rotate(45)"/></svg>`,
    );
    const p = kids[0] as SvgLayer;
    expect(p.kind).toBe("path");
    expect(p.props.x).toBeCloseTo(50 - Math.SQRT2 * 5, 2);
    expect(p.props.y).toBeCloseTo(50, 2);
    expect(p.props.w).toBeCloseTo(Math.SQRT2 * 10, 2);
    expect(String(p.props.d)).toMatch(/^M/);
    // the path starts at its own box's top left
    const path = ck.Path.MakeFromSVGString(String(p.props.d))!;
    const [l, t] = path.computeTightBounds();
    expect([l, t]).toEqual([0, 0]);
    path.delete();
  });

  test("arcs come out as cubics, strokes as Klein strokes", () => {
    const { kids } = read(
      `<svg width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">` +
        `<path d="M4 12a8 8 0 0 1 16 0" stroke-dasharray="2 1 3"/><polyline points="4 4 8 8 12 4"/></svg>`,
    );
    expect(kids[0]?.props).toMatchObject({
      fills: [],
      strokes: [{ kind: "solid", color: "#000000" }],
      strokeWidth: 2,
      strokeCap: "round",
      strokeJoin: "round",
      strokeDash: [2, 1, 3, 2, 1, 3],
    });
    expect(String(kids[0]?.props.d)).toMatch(/C/);
    expect(String(kids[0]?.props.d)).not.toMatch(/[AQ]/);
    expect(kids[1]).toMatchObject({ kind: "path", props: { x: 4, y: 4, w: 8, h: 4 } });
  });

  test("groups start at what they hold; opacity and evenodd carry", () => {
    const { kids } = read(
      `<svg width="100" height="100"><g id="pair" opacity="0.5" transform="translate(10 20)">` +
        `<rect x="5" y="5" width="10" height="10"/><path d="M30 30h10v10h-10zM32 32h4v4h-4z" fill-rule="evenodd"/></g></svg>`,
    );
    const g = kids[0] as SvgLayer;
    expect(g).toMatchObject({ kind: "group", name: "pair", props: { x: 15, y: 25, opacity: 0.5 } });
    expect(g.children?.[0]?.props).toMatchObject({ w: 10, h: 10 });
    expect(g.children?.[0]?.props.x).toBeUndefined();
    expect(g.children?.[1]?.props).toMatchObject({ x: 25, y: 25, fillRule: "evenodd" });
  });

  test("gradients map into the layer's unit box, through href", () => {
    const { kids } = read(
      `<svg width="200" height="100"><defs>` +
        `<linearGradient id="base"><stop offset="0" stop-color="#fff"/><stop offset="100%" stop-color="#000" stop-opacity=".5"/></linearGradient>` +
        `<linearGradient id="g" href="#base" x1="0" y1="0" x2="0" y2="1"/>` +
        `<radialGradient id="r" gradientUnits="userSpaceOnUse" cx="150" cy="50" r="25"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></radialGradient>` +
        `</defs><rect width="100" height="100" fill="url(#g)"/><rect x="100" width="100" height="100" fill="url('#r')"/></svg>`,
    );
    expect(kids[0]?.props.fills).toEqual([
      {
        kind: "linear",
        from: [0, 0],
        to: [0, 1],
        stops: [
          { at: 0, color: "#FFFFFF" },
          { at: 1, color: "#00000080" },
        ],
      },
    ]);
    expect(kids[1]?.props.fills).toEqual([
      {
        kind: "radial",
        center: [0.5, 0.5],
        radius: 0.25,
        stops: [
          { at: 0, color: "#FF0000" },
          { at: 1, color: "#0000FF" },
        ],
      },
    ]);
  });

  test("a clip-path is a group with a mask path first", () => {
    const { kids } = read(
      `<svg width="50" height="50"><defs><clipPath id="c"><circle cx="25" cy="25" r="20"/></clipPath></defs>` +
        `<g clip-path="url(#c)"><rect width="50" height="50" fill="#0f0"/></g></svg>`,
    );
    const g = kids[0] as SvgLayer;
    expect(g.kind).toBe("group");
    expect(g.children?.[0]).toMatchObject({ kind: "path", props: { mask: true, w: 40, h: 40 } });
    expect(g.children?.[1]?.kind).toBe("group");
  });

  test("use is followed inside the file only; a use bomb stops at the cap", () => {
    const { kids, warnings } = read(
      `<svg width="50" height="50"><defs><rect id="dot" width="4" height="4"/></defs>` +
        `<use href="#dot" x="10" y="10"/><use xlink:href="#dot" x="20"/><use href="https://example.com/x.svg#a"/>` +
        `<use href="#self" id="self"/></svg>`,
    );
    expect(kids.map((k) => [k.kind, k.props.x, k.props.y])).toEqual([
      ["rect", 10, 10],
      ["rect", 20, undefined],
    ]);
    expect(warnings).toContain("links and external references are dropped; nothing is fetched");
    expect(warnings).toContain("a <use> that holds itself is dropped");

    let bomb = `<svg width="10" height="10"><defs><rect id="l0" width="1" height="1"/>`;
    for (let i = 1; i <= 12; i++)
      bomb += `<g id="l${i}">${Array.from({ length: 10 }, () => `<use href="#l${i - 1}"/>`).join("")}</g>`;
    bomb += `</defs><use href="#l12"/></svg>`;
    const t = performance.now();
    const blown = read(bomb);
    expect(performance.now() - t).toBeLessThan(2000);
    expect(blown.warnings.some((w) => w.includes("the rest is dropped"))).toBe(true);
  });

  test("text: baseline to top, anchor, tspans that move", () => {
    const { kids } = read(
      `<svg width="200" height="100" font-family="Inter, sans-serif"><text x="10" y="40" font-size="20" font-weight="bold" fill="#333">Hello <tspan x="10" y="70" font-style="italic">world</tspan></text>` +
        `<text x="100" y="90" text-anchor="middle">Mid</text></svg>`,
    );
    expect(kids[0]).toMatchObject({
      kind: "text",
      props: {
        content: "Hello ",
        x: 10,
        y: 24,
        size: 20,
        weight: 700,
        font: "Inter",
        fills: [{ color: "#333333" }],
      },
    });
    expect(kids[1]?.props).toMatchObject({ content: "world", y: 54, italic: true });
    expect(kids[2]?.props).toMatchObject({ content: "Mid", x: 100 });
  });

  test("dropped things are warned about once each and nothing of them is kept", () => {
    const { kids, warnings } = read(
      `<svg width="10" height="10" onload="alert(1)"><script>alert(1)</script><style>rect{fill:red}</style>` +
        `<foreignObject><div/></foreignObject><image href="file:///etc/passwd" width="5" height="5"/>` +
        `<a href="javascript:alert(1)"><rect width="5" height="5" filter="url(#f)" onclick="x()"/></a>` +
        `<animate attributeName="x"/><blink/></svg>`,
    );
    expect(kids).toHaveLength(1);
    expect(JSON.stringify(kids)).not.toMatch(/alert|passwd|javascript/);
    expect(warnings.sort()).toEqual(
      [
        "CSS style sheets (<style>) are dropped; style attributes are read",
        "animation is dropped",
        "event handlers (onload, onclick …) are dropped",
        "filters are dropped",
        "foreignObject is dropped",
        "images are dropped",
        "links and external references are dropped; nothing is fetched",
        "scripts are dropped",
        "unknown elements are dropped (<blink>)",
      ].sort(),
    );
  });

  test("a hinted group is an auto-layout frame; its background rect is its fill; children keep their sizing", () => {
    const hints = new Map<string, LayoutHint>([
      [
        "Row",
        {
          x: 10,
          y: 10,
          width: 120,
          height: 40,
          layout: "row",
          gap: 8,
          padding: [4, 4, 4, 4],
          crossAlign: "center",
        },
      ],
      ["Grow", { x: 62, y: 14, width: 64, height: 32, w: "fill" }],
    ]);
    const { kids } = read(
      `<svg width="140" height="60"><g id="Row"><rect x="10" y="10" width="120" height="40" fill="#eee"/>` +
        `<rect id="A" x="14" y="14" width="40" height="32" fill="#f00"/><rect id="Grow" x="62" y="14" width="64" height="32" fill="#00f"/></g></svg>`,
      hints,
    );
    expect(kids[0]).toMatchObject({
      kind: "frame",
      props: {
        x: 10,
        y: 10,
        w: 120,
        h: 40,
        layout: "row",
        gap: 8,
        padding: [4, 4, 4, 4],
        crossAlign: "center",
        fills: [{ color: "#EEEEEE" }],
      },
    });
    expect(kids[0]?.children?.map((c) => c.props.w)).toEqual([40, "fill"]);
  });
});

describe("one work budget for the whole import", () => {
  // shared CI runners are slower and noisier; a scan that is not linear still takes seconds there
  const bound = process.env.CI ? 600 : 200;
  const longPath = `M0 0${" L1 1 L2 0".repeat(9_000)}`; // just under the longest path Klein keeps

  test("a long path drawn by many <use>s is read once and stops at the character budget", () => {
    const r = read(
      `<svg width="10" height="10"><defs><path id="p" d="${longPath}"/></defs>${uses(2_000, "p")}</svg>`,
    );
    expect(r.ms).toBeLessThan(bound);
    expect(r.spent.chars).toBeLessThanOrEqual(SVG_BUDGET.chars + longPath.length + 16);
    expect(r.warnings.some((w) => w.includes("(chars); the rest is dropped"))).toBe(true);
    // a path past the longest Klein keeps is never parsed
    const long = read(`<svg width="10" height="10"><path d="M0 0${" L1 1".repeat(30_000)}"/></svg>`);
    expect(long.kids).toEqual([]);
    expect(long.ms).toBeLessThan(bound);
    expect(long.warnings).toContain("a path longer than 100000 characters is dropped");
  });

  test("clip work counts: a big clipPath under many transforms", () => {
    const shapes = Array.from({ length: 300 }, (_, i) => `<rect x="${i}" width="1" height="1"/>`).join("");
    const r = read(
      `<svg width="10" height="10"><defs><clipPath id="c">${shapes}</clipPath></defs>` +
        Array.from(
          { length: 3_000 },
          (_, i) => `<rect width="1" height="1" clip-path="url(#c)" transform="translate(${i} 0)"/>`,
        ).join("") +
        `</svg>`,
    );
    expect(r.ms).toBeLessThan(bound);
    expect(r.warnings).toContain("a clipPath keeps its first 256 shapes");
    expect(r.warnings.some((w) => w.includes("the rest is dropped"))).toBe(true);
    expect(r.spent.visits).toBeLessThanOrEqual(SVG_BUDGET.visits + 4);
  });

  test("a long text is cut before it is shaped", () => {
    const r = read(`<svg width="10" height="10"><text>${"word ".repeat(200_000)}</text></svg>`);
    expect(r.ms).toBeLessThan(bound);
    expect(r.warnings).toContain("text longer than 10000 characters is cut there");
    expect(String(r.kids[0]?.props.content).length).toBeLessThanOrEqual(10_000);
  });

  test("a chain of url() fallbacks is not followed", () => {
    const chain = Array.from({ length: 20_000 }, (_, i) => `url(#g${i})`).join(" ");
    const r = read(
      `<svg width="10" height="10"><rect width="5" height="5" fill="${chain}"/><rect width="5" height="5" fill="url(#none) url(#x) red"/></svg>`,
    );
    expect(r.ms).toBeLessThan(bound);
    expect(r.warnings).toContain("a fill or stroke longer than 200 characters is dropped");
    expect(r.kids[1]?.props.fills).toEqual([]);
  });

  test("gradient stops are capped per gradient and counted in all", () => {
    const stops = Array.from(
      { length: 5_000 },
      (_, i) => `<stop offset="${i / 5_000}" stop-color="#${(i % 4096).toString(16).padStart(3, "0")}"/>`,
    ).join("");
    const r = read(
      `<svg width="10" height="10"><defs><linearGradient id="g">${stops}</linearGradient></defs>` +
        Array.from({ length: 2_000 }, () => `<rect width="5" height="5" fill="url(#g)"/>`).join("") +
        `</svg>`,
    );
    expect(r.ms).toBeLessThan(bound);
    expect(r.warnings).toContain("gradients keep their first 64 stops");
    expect((r.kids[0]!.props.fills as { stops: unknown[] }[])[0]!.stops).toHaveLength(64);
    expect(r.spent.stops).toBeLessThanOrEqual(SVG_BUDGET.stops + 64);
    expect(r.warnings.some((w) => w.includes("(stops); the rest is dropped"))).toBe(true);
  });

  test("random nests of g, use and clipPath never spend past the budgets", () => {
    const doc = fc
      .array(
        fc.oneof(
          fc.constant(`<rect width="2" height="2"/>`),
          fc.constant(`<path d="M0 0h3v3z"/>`),
          fc.integer({ min: 0, max: 5 }).map((i) => `<use href="#e${i}"/>`),
          fc.integer({ min: 0, max: 5 }).map((i) => `<g id="e${i}">`),
          fc
            .integer({ min: 0, max: 5 })
            .map((i) => `<clipPath id="c${i}"><use href="#e${i}"/><rect width="1" height="1"/></clipPath>`),
          fc.integer({ min: 0, max: 5 }).map((i) => `<g clip-path="url(#c${i})" id="e${i}">`),
        ),
        { maxLength: 40 },
      )
      .map((parts) => {
        // close every <g> that was opened
        const open = parts.filter((p) => p.startsWith("<g")).length;
        return `<svg width="20" height="20">${parts.join("")}${"</g>".repeat(open)}</svg>`;
      });
    fc.assert(
      fc.property(doc, (svg) => {
        const r = read(svg);
        expect(r.spent.visits).toBeLessThanOrEqual(SVG_BUDGET.visits + 4);
        expect(r.spent.layers).toBeLessThanOrEqual(SVG_BUDGET.layers + 1);
        expect(r.spent.chars).toBeLessThanOrEqual(SVG_BUDGET.chars + 100);
        expect(r.ms).toBeLessThan(2_000);
      }),
      { numRuns: 150 },
    );
  });
});
