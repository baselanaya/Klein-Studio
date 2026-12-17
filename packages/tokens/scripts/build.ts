// Generates dist/tokens.css, dist/tokens.js and docs/design-system/contrast.md from src/index.ts, and fails if the
// token contract is broken. No dependencies: `node scripts/build.ts` (Node 24+ runs .ts directly).
// `--check` writes nothing and also fails if the generated files are stale.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as t from "../src/index.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outCss = resolve(root, "dist/tokens.css");
const outReport = resolve(root, "../../docs/design-system/contrast.md");
const themeNames = ["light", "dark"] as const;

// --- helpers --------------------------------------------------------------------------------

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const isHex = (v: unknown): v is t.Hex => typeof v === "string" && /^#([0-9A-F]{6}|[0-9A-F]{8})$/.test(v);

/** Leaves of a token object as [path, value]. Array items are keyed by their `name`. */
function leaves(obj: unknown, path: string[] = []): [string[], unknown][] {
  if (Array.isArray(obj))
    return obj.flatMap((item) => leaves({ ...item, name: undefined }, [...path, item.name]));
  if (obj && typeof obj === "object")
    return Object.entries(obj).flatMap(([k, v]) => (v === undefined ? [] : leaves(v, [...path, k])));
  return [[path, obj]];
}

function get(scheme: t.ColorScheme, path: string): t.Hex {
  const v = path
    .split(".")
    .reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], scheme);
  assert(isHex(v), `token path "${path}" does not resolve to a colour`);
  return v;
}

type RGBA = [number, number, number, number];
const rgba = (h: t.Hex): RGBA =>
  [1, 3, 5, 7].map((i) => (i === 7 && h.length === 7 ? 1 : parseInt(h.slice(i, i + 2), 16) / 255)) as RGBA;
const over = (fg: RGBA, bg: RGBA): RGBA =>
  [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3])).concat(1) as RGBA;
const toHex = (c: RGBA) =>
  `#${c
    .slice(0, 3)
    .map((v) =>
      Math.round(v * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")
    .toUpperCase()}`;

/** WCAG 2.x relative luminance and contrast ratio. */
const lum = (c: RGBA) => {
  const [r, g, b] = c.slice(0, 3).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: RGBA, b: RGBA) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

// --- self-check: shape ----------------------------------------------------------------------

const primitiveSet = new Set(leaves(t.primitives).map(([, v]) => v));
const paths = (n: (typeof themeNames)[number]) =>
  leaves(t.themes[n])
    .map(([p]) => p.join("."))
    .sort();
assert.deepEqual(paths("light"), paths("dark"), "light and dark must define the same tokens");
for (const name of themeNames)
  for (const [path, v] of leaves(t.themes[name])) {
    assert(isHex(v), `${name}.${path.join(".")} is not #RRGGBB or #RRGGBBAA: ${v}`);
    assert(primitiveSet.has(v.slice(0, 7)), `${name}.${path.join(".")} = ${v} is not built from a primitive`);
  }
for (const [k, s] of Object.entries(t.textStyles)) {
  assert(s.size >= 11, `text style ${k} is below the 11px floor`);
  assert(s.line % 4 === 0, `text style ${k} line height is off the 4px grid`);
  if (s.size < 14) assert(s.tracking >= 0, `text style ${k}: small text never gets negative tracking`);
  if (s.size >= 20) assert(s.tracking < 0, `text style ${k}: display sizes are tracked tight`);
}
for (const v of Object.values(t.space)) assert(v % 2 === 0, `space ${v} is off the grid`);
for (const [k, s] of Object.entries(t.springs))
  if (s.dampingRatio >= 1)
    for (let x = 0; x < 2; x += 0.01)
      assert(t.springValue(s, x) <= 1, `spring ${k} is meant not to overshoot`);
assert.equal(t.agentTint(0, "light").name, "rose");
assert.equal(t.agentTint(4, "dark").name, "rose", "agent tints wrap");
assert(t.size.controlSm >= t.size.hitMin, "smallest control is below the minimum hit target");
assert(
  t.canvasMetrics.handleSize + 2 * t.canvasMetrics.handleHitSlop >= t.size.hitMin,
  "handle target too small",
);

// --- contrast contract ----------------------------------------------------------------------

interface Row {
  theme: string;
  use: string;
  fg: string;
  bg: string;
  fgHex: string;
  bgHex: string;
  ratio: number;
  min: number;
  pass: boolean;
}
const rows: Row[] = [];
for (const name of themeNames) {
  const scheme = t.themes[name];
  for (const pair of t.contrastPairs) {
    const base = rgba(get(scheme, pair.over ?? "surface.panel"));
    const bg = over(rgba(get(scheme, pair.bg)), base);
    const fg = over(rgba(get(scheme, pair.fg)), bg);
    const r = ratio(fg, bg);
    const translucent = get(scheme, pair.bg).length === 9;
    rows.push({
      theme: name,
      use: pair.use,
      fg: pair.fg,
      fgHex: toHex(fg),
      bgHex: toHex(bg),
      ratio: r,
      min: pair.min,
      pass: r >= pair.min,
      bg: translucent ? `${pair.bg} over ${pair.over ?? "surface.panel"}` : pair.bg,
    });
  }
}
const failures = rows.filter((r) => !r.pass);

const table = (rs: Row[]) =>
  ["| Use | Foreground | Background | Ratio | Needs | Result |", "|---|---|---|---:|---:|---|"]
    .concat(
      rs.map(
        (r) =>
          `| ${r.use} | \`${r.fg}\` ${r.fgHex} | \`${r.bg}\` ${r.bgHex} | ${r.ratio.toFixed(2)} | ${r.min} | ${r.pass ? "pass" : "**FAIL**"} |`,
      ),
    )
    .join("\n");
const summary = themeNames.map((n) => {
  const rs = rows.filter((r) => r.theme === n);
  const worst = rs.reduce((a, b) => (a.ratio / a.min < b.ratio / b.min ? a : b));
  return `- ${n}: ${rs.filter((r) => r.pass).length} of ${rs.length} pass. Tightest: ${worst.use}, ${worst.ratio.toFixed(2)} against ${worst.min}.`;
});
const report = `# Contrast report

Generated by \`packages/tokens/scripts/build.ts\`. Do not edit by hand.

WCAG 2.2 contrast ratio for every text/background and UI/background pair in the contract
(\`contrastPairs\` in \`packages/tokens/src/index.ts\`). Text needs 4.5:1 (1.4.3); large text and the parts that
identify a control or its state need 3:1 (1.4.11). Translucent colours are composited over the surface named
in the Background column before measuring. Disabled controls and decorative hairlines are exempt and not listed.

${summary.join("\n")}

${themeNames.map((n) => `## ${n[0].toUpperCase()}${n.slice(1)}\n\n${table(rows.filter((r) => r.theme === n))}`).join("\n\n")}
`;

// --- CSS ------------------------------------------------------------------------------------

const cssColor = (h: t.Hex) =>
  h.length === 9
    ? `rgb(${rgba(h)
        .slice(0, 3)
        .map((v) => Math.round(v * 255))
        .join(" ")} / ${+rgba(h)[3].toFixed(2)})`
    : h;
const decl = (name: string, value: string | number) => `  --k-${name}: ${value};`;

function themeDecls(name: (typeof themeNames)[number]): string[] {
  const colours = leaves(t.themes[name]).map(([p, v]) => decl(p.map(kebab).join("-"), cssColor(v as t.Hex)));
  const shadows = Object.entries(t.shadows[name]).map(([k, layers]) =>
    decl(
      `shadow-${k}`,
      layers.map((l) => `${l.x}px ${l.y}px ${l.blur}px ${l.spread}px ${cssColor(l.color)}`).join(", "),
    ),
  );
  return [...colours, ...shadows];
}

/** Bakes a spring into a CSS linear() easing plus the time it takes to settle. */
function bake(s: t.Spring): { easing: string; ms: number } {
  let settle = 0;
  for (let x = 0; x < 3; x += 0.005) if (Math.abs(1 - t.springValue(s, x)) > 0.002) settle = x + 0.005;
  const steps = 24;
  const points = Array.from({ length: steps + 1 }, (_, i) =>
    i === steps ? 1 : +t.springValue(s, (settle * i) / steps).toFixed(3),
  );
  return { easing: `linear(${points.join(", ")})`, ms: Math.round(settle * 1000) };
}

const px = (v: number) => (v === 0 ? "0" : `${v}px`);
const staticDecls: string[] = [
  ...Object.entries(t.fontFamily).map(([k, v]) => decl(`font-${k}`, v)),
  ...Object.entries(t.textStyles).flatMap(([k, s]) => [
    decl(`text-${kebab(k)}`, `${s.weight} ${s.size}px/${s.line}px var(--k-font-${s.family})`),
    decl(`text-${kebab(k)}-tracking`, s.tracking === 0 ? "0" : `${s.tracking}em`),
  ]),
  ...Object.entries(t.space).map(([k, v]) => decl(`space-${k.replace(".", "_")}`, px(v))),
  ...Object.entries(t.size).map(([k, v]) => decl(`size-${kebab(k)}`, px(v))),
  ...Object.entries(t.radius).map(([k, v]) => decl(`radius-${k}`, px(v))),
  ...Object.entries(t.borderWidth).map(([k, v]) => decl(`border-width-${k}`, px(v))),
  decl("focus-ring-width", px(t.focusRing.width)),
  decl("focus-ring-offset", px(t.focusRing.offset)),
  ...Object.entries(t.zIndex).map(([k, v]) => decl(`z-${kebab(k)}`, v)),
  ...Object.entries(t.springs).flatMap(([k, s]) => {
    const b = bake(s);
    return [decl(`spring-${kebab(k)}`, b.easing), decl(`spring-${kebab(k)}-duration`, `${b.ms}ms`)];
  }),
  decl("duration-fast", `${t.motion.durationFast}ms`),
  decl("duration-base", `${t.motion.durationBase}ms`),
  decl("ease-out", t.motion.easeOut),
  decl("press-scale", t.motion.pressScale),
  decl("motion-scale", 1),
  decl("icon-size", px(t.icon.size)),
  decl("icon-stroke", t.icon.strokeWidth),
];
const reducedDecls = [
  ...Object.keys(t.springs).flatMap((k) => [
    decl(`spring-${kebab(k)}`, "linear"),
    decl(`spring-${kebab(k)}-duration`, `${t.motion.durationReduced}ms`),
  ]),
  decl("press-scale", 1),
  decl("motion-scale", 0),
];
const indent = (lines: string[]) => lines.map((l) => `  ${l}`);
const css = `/* Klein Studio tokens. Generated from packages/tokens/src/index.ts by scripts/build.ts. Do not edit. */

:root {
  color-scheme: light dark;
${staticDecls.join("\n")}
}

/* Light is the base. [data-theme] pins a theme on any subtree and beats the system preference. */
:root,
[data-theme='light'] {
${themeDecls("light").join("\n")}
}
[data-theme='light'] {
  color-scheme: light;
}

@media (prefers-color-scheme: dark) {
  :root:not([data-theme='light']) {
${indent(themeDecls("dark")).join("\n")}
  }
}
[data-theme='dark'] {
  color-scheme: dark;
${themeDecls("dark").join("\n")}
}

/* Springs become short cross-fades; multiply any translate or scale distance by --k-motion-scale. */
@media (prefers-reduced-motion: reduce) {
  :root {
${indent(reducedDecls).join("\n")}
  }
}

/* No translucency: the modal scrim becomes opaque. The system uses no blur, so nothing else changes. */
@media (prefers-reduced-transparency: reduce) {
  :root,
  [data-theme] {
    --k-surface-scrim: var(--k-surface-canvas);
  }
}

/* More contrast: hairlines become control borders, tertiary text becomes secondary. */
@media (prefers-contrast: more) {
  :root,
  [data-theme] {
    --k-border-subtle: var(--k-border-control);
    --k-border-default: var(--k-border-control);
    --k-text-tertiary: var(--k-text-secondary);
  }
}
`;

// For static pages that cannot import TypeScript (docs/design-system/preview.html).
const shadowCss = Object.fromEntries(
  themeNames.map((n) => [
    n,
    Object.fromEntries(Object.keys(t.shadows[n]).map((k) => [k, `var(--k-shadow-${k})`])),
  ]),
);
const {
  primitives,
  themes,
  textStyles,
  fontFamily,
  space,
  size,
  radius,
  zIndex,
  springs,
  motion,
  icon,
  canvasMetrics,
  focusRing,
} = t;
const js = `// Generated from packages/tokens/src/index.ts by scripts/build.ts. Do not edit.
globalThis.KLEIN_TOKENS = ${JSON.stringify({ primitives, themes, textStyles, fontFamily, space, size, radius, shadows: shadowCss, zIndex, springs, motion, icon, canvasMetrics, focusRing })};
`;
const outJs = resolve(root, "dist/tokens.js");

// --- output ---------------------------------------------------------------------------------

const check = process.argv.includes("--check");
if (check) {
  assert.equal(
    readFileSync(outCss, "utf8"),
    css,
    "dist/tokens.css is stale: run `npm run build -w @klein/tokens`",
  );
  assert.equal(readFileSync(outJs, "utf8"), js, "dist/tokens.js is stale: run the build");
  assert.equal(readFileSync(outReport, "utf8"), report, "contrast.md is stale: run the build");
} else {
  mkdirSync(dirname(outCss), { recursive: true });
  mkdirSync(dirname(outReport), { recursive: true });
  writeFileSync(outCss, css);
  writeFileSync(outJs, js);
  writeFileSync(outReport, report);
}
for (const f of failures)
  console.error(
    `FAIL ${f.theme}: ${f.use}: ${f.fg} ${f.fgHex} on ${f.bg} ${f.bgHex} = ${f.ratio.toFixed(2)} (needs ${f.min})`,
  );
console.log(summary.join("\n"));
assert.equal(failures.length, 0, `${failures.length} contrast pair(s) fail`);
console.log(
  check ? "tokens: contract holds, generated files are current" : `tokens: wrote ${outCss} and ${outReport}`,
);
