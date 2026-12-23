import type { ResolvedLayer, ResolvedScene } from "@klein/core";
import { toSvg } from "../src/index.ts";

const layer = (
  over: Partial<Omit<ResolvedLayer, "style">> & { style?: Partial<ResolvedLayer["style"]> } = {},
): ResolvedLayer => ({
  addr: "a" as ResolvedLayer["addr"],
  source: "a" as ResolvedLayer["source"],
  kind: "rect",
  transform: [1, 0, 0, 1, 0, 0],
  size: { w: 40, h: 20 },
  rect: { x: 0, y: 0, w: 40, h: 20 },
  clips: [],
  opacity: 1,
  ...over,
  style: {
    fills: [{ kind: "solid", color: "#FF0000FF" }],
    strokes: [],
    strokeWidth: 1,
    radius: 0,
    shadows: [],
    blur: 0,
    ...over.style,
  },
});
const svg = (layers: ResolvedLayer[], images: Parameters<typeof toSvg>[1] = () => null) => {
  const scene: ResolvedScene = {
    size: { w: 100, h: 50 },
    t: 0,
    duration: 0,
    fps: 0,
    background: "#00000000",
    stage: null,
    layers,
  };
  return toSvg(scene, images);
};

test("a standalone document of the scene's size", () => {
  const out = svg([layer({ style: { radius: 8 }, transform: [1, 0, 0, 1, 5, 6], opacity: 0.5 })]);
  expect(out).toMatch(
    /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="100" height="50" viewBox="0 0 100 50">/,
  );
  expect(out.trimEnd()).toMatch(/<\/svg>$/);
  expect(out).toContain('<g transform="matrix(1 0 0 1 5 6)" opacity="0.5">');
  expect(out).toContain('<rect width="40" height="20" rx="8" fill="#FF0000"/>');
  expect(svg([layer()])).toBe(svg([layer()]));
  expect(svg([layer({ style: { fills: [] } })])).not.toContain("<g"); // a layer with nothing to paint with is left out
});

test("shapes, strokes and see-through colours", () => {
  const stroke = { strokes: [{ kind: "solid" as const, color: "#00000080" }], strokeWidth: 2, fills: [] };
  expect(svg([layer({ kind: "ellipse", style: stroke })])).toContain(
    '<ellipse cx="20" cy="10" rx="20" ry="10" fill="none" stroke="#000000" stroke-opacity="0.502" stroke-width="2"/>',
  );
  expect(svg([layer({ kind: "line", size: { w: 40, h: 0 }, style: stroke })])).toContain(
    '<line x2="40" fill="none"',
  );
  expect(svg([layer({ kind: "path", path: "M0 0L5 5Z" })])).toContain('<path d="M0 0L5 5Z" fill="#FF0000"/>');
});

test("gradients are defined once each and referenced", () => {
  const stops = [
    { at: 0, color: "#FF0000FF" },
    { at: 1, color: "#0000FF80" },
  ];
  const out = svg([
    layer({
      style: {
        fills: [
          { kind: "linear", from: [0, 0], to: [1, 0], stops },
          { kind: "radial", center: [0.5, 0.5], radius: 0.5, stops },
        ],
      },
    }),
  ]);
  expect(out).toContain(
    '<linearGradient id="p1" gradientUnits="userSpaceOnUse" gradientTransform="scale(40 20)" x1="0" y1="0" x2="1" y2="0">' +
      '<stop offset="0" stop-color="#FF0000"/><stop offset="1" stop-color="#0000FF" stop-opacity="0.502"/></linearGradient>',
  );
  expect(out).toContain(
    '<radialGradient id="p2" gradientUnits="userSpaceOnUse" gradientTransform="scale(40 20)" cx="0.5" cy="0.5" r="0.5">',
  );
  expect(out).toContain('fill="url(#p1)"');
  expect(out).toContain('fill="url(#p2)"');
});

test("clips nest and are shared between layers", () => {
  const outer = { transform: [1, 0, 0, 1, 0, 0] as const, w: 100, h: 50, radius: 8 };
  const inner = { transform: [1, 0, 0, 1, 10, 10] as const, w: 20, h: 20, radius: 0 };
  const out = svg([layer({ clips: [outer] }), layer({ clips: [outer] }), layer({ clips: [outer, inner] })]);
  expect(out.match(/<clipPath /g)).toHaveLength(2);
  expect(out).toContain(
    '<clipPath id="c1"><rect width="100" height="50" rx="8" transform="matrix(1 0 0 1 0 0)"/></clipPath>',
  );
  expect(out).toContain(
    '<clipPath id="c2" clip-path="url(#c1)"><rect width="20" height="20" transform="matrix(1 0 0 1 10 10)"/></clipPath>',
  );
  expect(out.match(/<g clip-path="url\(#c1\)">/g)).toHaveLength(2);
  expect(out).toContain('<g clip-path="url(#c2)">');
});

test("text is one tspan per line, escaped", () => {
  const text = {
    content: "",
    font: 'Hanken "Grotesk"',
    size: 16,
    weight: 600,
    align: "left" as const,
    lineHeight: 1.3,
  };
  const lines = [
    { text: "a < b & c", x: 0, baseline: 16, w: 60 },
    { text: 'say "hi"', x: 4.5, baseline: 37, w: 50 },
  ];
  const out = svg([layer({ kind: "text", text: { ...text, lines } })]);
  expect(out).toContain(
    `<text font-family="'Hanken &quot;Grotesk&quot;'" font-size="16" font-weight="600" xml:space="preserve" fill="#FF0000">` +
      '<tspan x="0" y="16">a &lt; b &amp; c</tspan><tspan x="4.5" y="37">say &quot;hi&quot;</tspan></text>',
  );
});

test("shadows and blur become a filter; an image is embedded and cut to its shape", () => {
  const out = svg([layer({ style: { blur: 4, shadows: [{ x: 0, y: 2, blur: 6, color: "#00000040" }] } })]);
  expect(out).toMatch(
    /<filter id="f1" filterUnits="userSpaceOnUse" x="-\d+" y="-\d+" width="\d+" height="\d+">/,
  );
  expect(out).toContain('<feGaussianBlur in="SourceAlpha" stdDeviation="3"/><feOffset dx="0" dy="2"/>');
  expect(out).toContain('flood-color="#000000" flood-opacity="0.251"');
  expect(out).toContain('<feGaussianBlur in="all" stdDeviation="2"/>');
  expect(out).toContain('filter="url(#f1)"');
  const image = { kind: "image" as const, asset: "h", fit: "cover" as const };
  const withImage = svg([layer({ kind: "ellipse", style: { fills: [image] } })], () => ({
    mime: "image/png",
    bytes: new Uint8Array([1, 2, 3]),
  }));
  expect(withImage).toContain('<clipPath id="s1"><ellipse cx="20" cy="10" rx="20" ry="10"/></clipPath>');
  expect(withImage).toContain(
    '<image href="data:image/png;base64,AQID" width="40" height="20" preserveAspectRatio="xMidYMid slice" clip-path="url(#s1)"/>',
  );
  expect(svg([layer({ style: { fills: [image] } })])).not.toContain("<image");
});

test("per-side strokes are bands inside the box; caps and dashes are stroke attributes (M12)", () => {
  const blue = { kind: "solid", color: "#0000FFFF" } as const;
  const sided = svg([layer({ style: { fills: [], strokes: [blue], strokeWidths: [0, 0, 2, 0] } })]);
  expect(sided).toContain('<rect x="0" y="18" width="40" height="2" fill="#0000FF"/>');
  expect(sided.match(/<rect /g)?.length).toBe(1);
  const dashed = svg([
    layer({ style: { fills: [], strokes: [blue], strokeCap: "round", strokeDash: [4, 2] } }),
  ]);
  expect(dashed).toContain('stroke-linecap="round" stroke-dasharray="4 2"');
});

test("runs split a line into styled tspans; masks, blend modes, joins and fill rules come through (M13)", () => {
  const text = {
    content: "Buy now today",
    font: "Hanken Grotesk",
    size: 16,
    weight: 400,
    align: "left" as const,
    lineHeight: 1.3,
    runs: [
      { start: 4, end: 7, weight: 700, italic: true },
      { start: 8, end: 13, color: "#00FF00FF", underline: true },
    ],
  };
  const lines = [
    { text: "Buy now", x: 0, baseline: 16, w: 60 },
    { text: "today", x: 0, baseline: 37, w: 40 },
  ];
  const out = svg([layer({ kind: "text", text: { ...text, lines } })]);
  expect(out).toContain(
    '<tspan x="0" y="16">Buy <tspan font-weight="700" font-style="italic">now</tspan></tspan>' +
      '<tspan x="0" y="37"><tspan text-decoration="underline" fill="#00FF00">today</tspan></tspan>',
  );
  const I = [1, 0, 0, 1, 0, 0] as const;
  const masked = svg([
    layer({
      kind: "path",
      path: "M0 0 H9 V9 Z",
      clips: [
        { transform: I, w: 10, h: 10, radius: 0, shape: { kind: "path", d: "M0 0 H5 V5 Z", evenOdd: true } },
      ],
      style: {
        blend: "multiply",
        evenOdd: true,
        strokeJoin: "round",
        strokes: [{ kind: "solid", color: "#000000FF" }],
      },
    }),
  ]);
  expect(masked).toContain('<path d="M0 0 H5 V5 Z" clip-rule="evenodd" transform="matrix(1 0 0 1 0 0)"/>');
  expect(masked).toContain('style="mix-blend-mode:multiply"');
  expect(masked).toContain('fill-rule="evenodd"');
  expect(masked).toContain('stroke-linejoin="round"');
});

test("runs that overlap give each attribute once, the later run's value: the file stays XML", () => {
  const text = {
    content: "hello",
    font: "Hanken Grotesk",
    size: 16,
    weight: 400,
    align: "left" as const,
    lineHeight: 1.3,
    runs: [
      { start: 0, end: 5, weight: 700, italic: true },
      { start: 0, end: 3, weight: 300 },
    ],
    lines: [{ text: "hello", x: 0, baseline: 16, w: 40 }],
  };
  expect(svg([layer({ kind: "text", text })])).toContain(
    '<tspan x="0" y="16"><tspan font-weight="300" font-style="italic">hel</tspan>' +
      '<tspan font-weight="700" font-style="italic">lo</tspan></tspan>',
  );
});
