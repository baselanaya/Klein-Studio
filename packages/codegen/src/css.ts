/**
 * The class table: the Tailwind (v4) classes codegen writes, and the common ones people write by hand, as CSS
 * declarations; and CSS values read back into Klein's terms (colours, lengths, shadows). HTML export writes a
 * page's classes as real CSS rules from here; markup import reads `className`, `class` and `style` through it.
 * Unknown classes and properties are the caller's warnings, never errors.
 *
 * Every value that reaches CSS text is checked by `safe`: no braces, semicolons, comments, at-rules, escapes or
 * url(), so a class from a document or a pasted page cannot end a rule or fetch anything.
 */

export type Decl = [property: string, value: string];
export type ClassCss = { decls: Decl[]; variants: string[] };

// --- the theme as data (Tailwind v4's defaults; the palette as its sRGB hex values) --------------------------

const SHADES = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
const HUES: Record<string, string> = {
  slate: "f8fafc f1f5f9 e2e8f0 cbd5e1 94a3b8 64748b 475569 334155 1e293b 0f172a 020617",
  gray: "f9fafb f3f4f6 e5e7eb d1d5db 9ca3af 6b7280 4b5563 374151 1f2937 111827 030712",
  zinc: "fafafa f4f4f5 e4e4e7 d4d4d8 a1a1aa 71717a 52525b 3f3f46 27272a 18181b 09090b",
  neutral: "fafafa f5f5f5 e5e5e5 d4d4d4 a3a3a3 737373 525252 404040 262626 171717 0a0a0a",
  stone: "fafaf9 f5f5f4 e7e5e4 d6d3d1 a8a29e 78716c 57534e 44403c 292524 1c1917 0c0a09",
  red: "fef2f2 fee2e2 fecaca fca5a5 f87171 ef4444 dc2626 b91c1c 991b1b 7f1d1d 450a0a",
  orange: "fff7ed ffedd5 fed7aa fdba74 fb923c f97316 ea580c c2410c 9a3412 7c2d12 431407",
  amber: "fffbeb fef3c7 fde68a fcd34d fbbf24 f59e0b d97706 b45309 92400e 78350f 451a03",
  yellow: "fefce8 fef9c3 fef08a fde047 facc15 eab308 ca8a04 a16207 854d0e 713f12 422006",
  lime: "f7fee7 ecfccb d9f99d bef264 a3e635 84cc16 65a30d 4d7c0f 3f6212 365314 1a2e05",
  green: "f0fdf4 dcfce7 bbf7d0 86efac 4ade80 22c55e 16a34a 15803d 166534 14532d 052e16",
  emerald: "ecfdf5 d1fae5 a7f3d0 6ee7b7 34d399 10b981 059669 047857 065f46 064e3b 022c22",
  teal: "f0fdfa ccfbf1 99f6e4 5eead4 2dd4bf 14b8a6 0d9488 0f766e 115e59 134e4a 042f2e",
  cyan: "ecfeff cffafe a5f3fc 67e8f9 22d3ee 06b6d4 0891b2 0e7490 155e75 164e63 083344",
  sky: "f0f9ff e0f2fe bae6fd 7dd3fc 38bdf8 0ea5e9 0284c7 0369a1 075985 0c4a6e 082f49",
  blue: "eff6ff dbeafe bfdbfe 93c5fd 60a5fa 3b82f6 2563eb 1d4ed8 1e40af 1e3a8a 172554",
  indigo: "eef2ff e0e7ff c7d2fe a5b4fc 818cf8 6366f1 4f46e5 4338ca 3730a3 312e81 1e1b4b",
  violet: "f5f3ff ede9fe ddd6fe c4b5fd a78bfa 8b5cf6 7c3aed 6d28d9 5b21b6 4c1d95 2e1065",
  purple: "faf5ff f3e8ff e9d5ff d8b4fe c084fc a855f7 9333ea 7e22ce 6b21a8 581c87 3b0764",
  fuchsia: "fdf4ff fae8ff f5d0fe f0abfc e879f9 d946ef c026d3 a21caf 86198f 701a75 4a044e",
  pink: "fdf2f8 fce7f3 fbcfe8 f9a8d4 f472b6 ec4899 db2777 be185d 9d174d 831843 500724",
  rose: "fff1f2 ffe4e6 fecdd3 fda4af fb7185 f43f5e e11d48 be123c 9f1239 881337 4c0519",
};
/** `slate-900` → `#0F172A`; white, black and transparent too. */
export const PALETTE: ReadonlyMap<string, string> = new Map([
  ["white", "#FFFFFF"],
  ["black", "#000000"],
  ["transparent", "#00000000"],
  ...Object.entries(HUES).flatMap(([hue, list]) =>
    list.split(" ").map((h, i) => [`${hue}-${SHADES[i]}`, `#${h.toUpperCase()}`] as [string, string]),
  ),
]);
/** Font size and line height in px. */
const TEXT: Record<string, [number, number]> = {
  xs: [12, 16],
  sm: [14, 20],
  base: [16, 24],
  lg: [18, 28],
  xl: [20, 28],
  "2xl": [24, 32],
  "3xl": [30, 36],
  "4xl": [36, 40],
  "5xl": [48, 48],
  "6xl": [60, 60],
  "7xl": [72, 72],
  "8xl": [96, 96],
  "9xl": [128, 128],
};
const WEIGHTS: Record<string, number> = {
  thin: 100,
  extralight: 200,
  light: 300,
  normal: 400,
  medium: 500,
  semibold: 600,
  bold: 700,
  extrabold: 800,
  black: 900,
};
const RADII: Record<string, string> = {
  "": "4px",
  none: "0",
  xs: "2px",
  sm: "4px",
  md: "6px",
  lg: "8px",
  xl: "12px",
  "2xl": "16px",
  "3xl": "24px",
  "4xl": "32px",
  full: "9999px",
};
const SHADOWS: Record<string, string> = {
  "2xs": "0 1px #0000000D",
  xs: "0 1px 2px 0 #0000000D",
  sm: "0 1px 3px 0 #0000001A, 0 1px 2px -1px #0000001A",
  "": "0 1px 3px 0 #0000001A, 0 1px 2px -1px #0000001A",
  md: "0 4px 6px -1px #0000001A, 0 2px 4px -2px #0000001A",
  lg: "0 10px 15px -3px #0000001A, 0 4px 6px -4px #0000001A",
  xl: "0 20px 25px -5px #0000001A, 0 8px 10px -6px #0000001A",
  "2xl": "0 25px 50px -12px #00000040",
  none: "none",
};
const TRACKING: Record<string, string> = {
  tighter: "-0.05em",
  tight: "-0.025em",
  normal: "0",
  wide: "0.025em",
  wider: "0.05em",
  widest: "0.1em",
};
const LEADING: Record<string, string> = {
  none: "1",
  tight: "1.25",
  snug: "1.375",
  normal: "1.5",
  relaxed: "1.625",
  loose: "2",
};
const BLURS: Record<string, string> = {
  xs: "4px",
  sm: "8px",
  "": "8px",
  md: "12px",
  lg: "16px",
  xl: "24px",
  "2xl": "40px",
  "3xl": "64px",
  none: "0",
};
const BREAKPOINTS: Record<string, string> = {
  sm: "40rem",
  md: "48rem",
  lg: "64rem",
  xl: "80rem",
  "2xl": "96rem",
};

/** Classes that are one fixed set of declarations. */
const STATIC: Record<string, Decl[]> = {
  flex: [["display", "flex"]],
  "inline-flex": [["display", "inline-flex"]],
  block: [["display", "block"]],
  "inline-block": [["display", "inline-block"]],
  inline: [["display", "inline"]],
  hidden: [["display", "none"]],
  grid: [["display", "grid"]],
  "flex-row": [["flex-direction", "row"]],
  "flex-col": [["flex-direction", "column"]],
  "flex-wrap": [["flex-wrap", "wrap"]],
  "flex-nowrap": [["flex-wrap", "nowrap"]],
  "flex-1": [["flex", "1 1 0%"]],
  "flex-auto": [["flex", "1 1 auto"]],
  "flex-none": [["flex", "none"]],
  grow: [["flex-grow", "1"]],
  "grow-0": [["flex-grow", "0"]],
  shrink: [["flex-shrink", "1"]],
  "shrink-0": [["flex-shrink", "0"]],
  "basis-0": [["flex-basis", "0px"]],
  absolute: [["position", "absolute"]],
  relative: [["position", "relative"]],
  static: [["position", "static"]],
  fixed: [["position", "fixed"]],
  isolate: [["isolation", "isolate"]],
  "overflow-hidden": [["overflow", "hidden"]],
  "overflow-visible": [["overflow", "visible"]],
  "overflow-clip": [["overflow", "clip"]],
  "whitespace-nowrap": [["white-space", "nowrap"]],
  "whitespace-pre": [["white-space", "pre"]],
  "whitespace-pre-wrap": [["white-space", "pre-wrap"]],
  "whitespace-normal": [["white-space", "normal"]],
  truncate: [
    ["overflow", "hidden"],
    ["text-overflow", "ellipsis"],
    ["white-space", "nowrap"],
  ],
  italic: [["font-style", "italic"]],
  "not-italic": [["font-style", "normal"]],
  underline: [["text-decoration-line", "underline"]],
  "no-underline": [["text-decoration-line", "none"]],
  "line-through": [["text-decoration-line", "line-through"]],
  uppercase: [["text-transform", "uppercase"]],
  lowercase: [["text-transform", "lowercase"]],
  capitalize: [["text-transform", "capitalize"]],
  "text-left": [["text-align", "left"]],
  "text-center": [["text-align", "center"]],
  "text-right": [["text-align", "right"]],
  "text-start": [["text-align", "left"]],
  "text-end": [["text-align", "right"]],
  "text-justify": [["text-align", "justify"]],
  "items-start": [["align-items", "flex-start"]],
  "items-center": [["align-items", "center"]],
  "items-end": [["align-items", "flex-end"]],
  "items-baseline": [["align-items", "baseline"]],
  "items-stretch": [["align-items", "stretch"]],
  "justify-start": [["justify-content", "flex-start"]],
  "justify-center": [["justify-content", "center"]],
  "justify-end": [["justify-content", "flex-end"]],
  "justify-between": [["justify-content", "space-between"]],
  "justify-around": [["justify-content", "space-around"]],
  "justify-evenly": [["justify-content", "space-evenly"]],
  "self-start": [["align-self", "flex-start"]],
  "self-center": [["align-self", "center"]],
  "self-end": [["align-self", "flex-end"]],
  "self-stretch": [["align-self", "stretch"]],
  "self-auto": [["align-self", "auto"]],
  "mx-auto": [
    ["margin-left", "auto"],
    ["margin-right", "auto"],
  ],
  "object-cover": [["object-fit", "cover"]],
  "object-contain": [["object-fit", "contain"]],
  "object-fill": [["object-fit", "fill"]],
  "fill-none": [["fill", "none"]],
  "stroke-none": [["stroke", "none"]],
  "outline-solid": [["outline-style", "solid"]],
  "outline-dashed": [["outline-style", "dashed"]],
  "outline-none": [["outline-style", "none"]],
  "border-solid": [["border-style", "solid"]],
  "border-dashed": [["border-style", "dashed"]],
  "bg-transparent": [["background-color", "transparent"]],
  "cursor-pointer": [["cursor", "pointer"]],
  "select-none": [["user-select", "none"]],
  "pointer-events-none": [["pointer-events", "none"]],
  "sr-only": [
    ["position", "absolute"],
    ["width", "1px"],
    ["height", "1px"],
    ["overflow", "hidden"],
  ],
  // markers with no style of their own
  group: [],
  peer: [],
  antialiased: [],
};

/** Utilities whose value is a length, by their root: the CSS properties the value goes to. */
const SIDES: Record<string, string[]> = {
  "": [""],
  x: ["-left", "-right"],
  y: ["-top", "-bottom"],
  t: ["-top"],
  r: ["-right"],
  b: ["-bottom"],
  l: ["-left"],
  s: ["-left"],
  e: ["-right"],
};
const LENGTH_ROOTS: Record<string, string[]> = {
  w: ["width"],
  h: ["height"],
  size: ["width", "height"],
  "min-w": ["min-width"],
  "max-w": ["max-width"],
  "min-h": ["min-height"],
  "max-h": ["max-height"],
  basis: ["flex-basis"],
  gap: ["gap"],
  "gap-x": ["column-gap"],
  "gap-y": ["row-gap"],
  left: ["left"],
  right: ["right"],
  top: ["top"],
  bottom: ["bottom"],
  inset: ["top", "right", "bottom", "left"],
  "inset-x": ["left", "right"],
  "inset-y": ["top", "bottom"],
  "space-x": ["--space-x"],
  "space-y": ["--space-y"],
  ...Object.fromEntries(
    Object.entries(SIDES).flatMap(([k, s]) => [
      [`p${k}`, s.map((x) => `padding${x}`)],
      [`m${k}`, s.map((x) => `margin${x}`)],
    ]),
  ),
};
const MAX_W: Record<string, string> = {
  xs: "20rem",
  sm: "24rem",
  md: "28rem",
  lg: "32rem",
  xl: "36rem",
  "2xl": "42rem",
  "3xl": "48rem",
  "4xl": "56rem",
  "5xl": "64rem",
  "6xl": "72rem",
  "7xl": "80rem",
  prose: "65ch",
};

const ROOTS = [
  ...Object.keys(LENGTH_ROOTS),
  ..."translate-x translate-y rounded bg text font leading tracking opacity rotate blur shadow outline outline-offset border border-t border-r border-b border-l border-x border-y fill stroke mix-blend z aspect".split(
    " ",
  ),
];

/** A value safe to put in a declaration: nothing that ends it, comments it, escapes from it or fetches. */
export function safe(v: string): boolean {
  if (v.length > 2000 || !/^[^;{}<>\\"`@\n\r\t]*$/.test(v)) return false;
  if (v.includes("/*") || /\b(?:url|image|image-set|expression|src)\s*\(/i.test(v)) return false;
  let depth = 0;
  let quotes = 0;
  for (const ch of v) {
    if (ch === "(") depth++;
    else if (ch === ")" && --depth < 0) return false;
    else if (ch === "'") quotes++;
  }
  return depth === 0 && quotes % 2 === 0;
}

/** `a:b:c` at the top level: brackets and parentheses keep their colons. */
function splitVariants(cls: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < cls.length; i++) {
    const ch = cls[i];
    if (ch === "[" || ch === "(") depth++;
    else if (ch === "]" || ch === ")") depth--;
    else if (ch === ":" && depth === 0) {
      out.push(cls.slice(start, i));
      start = i + 1;
    }
  }
  out.push(cls.slice(start));
  return out;
}

/** The text of an arbitrary value: `_` is a space, `\_` an underscore. */
const arbitrary = (v: string) => spaced(v.replace(/\\_|_/g, (m) => (m === "_" ? " " : "_")));
/**
 * A calc() needs spaces around + and -, which Tailwind adds to an arbitrary value: `calc(50%+-72px)` is invalid
 * CSS, so a browser drops the property (a centred layer then sat at its parent's left).
 */
const spaced = (v: string) => {
  if (!v.includes("calc(")) return v;
  const vars: string[] = [];
  const held = v.replace(/var\([^)]*\)/g, (m) => `\uE000${vars.push(m) - 1}\uE000`);
  return held
    .replace(/(?<=[\d%)a-z\uE000])([+-])(?=[-+]?[\d.(\uE000])/gi, " $1 ")
    .replace(/\uE000(\d+)\uE000/g, (_, k) => vars[Number(k)] as string);
};

/** A length from the spacing scale (`4` → 16px), a fraction, or a named size; undefined if it is none. */
function spacing(v: string, root: string): string | undefined {
  if (/^\d{1,4}(?:\.25|\.5|\.75)?$/.test(v)) return v === "0" ? "0" : `${Number(v) * 4}px`;
  if (v === "px") return "1px";
  if (v === "full") return "100%";
  if (v === "auto") return "auto";
  const frac = /^(\d{1,2})\/(\d{1,2})$/.exec(v);
  if (frac && Number(frac[2]) > 0) return `${(Number(frac[1]) / Number(frac[2])) * 100}%`;
  if (root === "w" || root === "min-w" || root === "max-w") {
    if (v === "screen") return "100vw";
    if (root === "max-w" && MAX_W[v]) return MAX_W[v];
  }
  if (root === "h" || root === "min-h" || root === "max-h") if (v === "screen") return "100vh";
  if (v === "min") return "min-content";
  if (v === "max") return "max-content";
  if (v === "fit") return "fit-content";
  return;
}

const isColor = (v: string) =>
  /^(?:#|rgba?\(|hsla?\(|oklch\(|oklab\(|var\(--color-)/i.test(v) || v === "transparent";

/** A colour name: the document's theme first (as a CSS variable), then the palette; `/50` is an alpha. */
function color(v: string, theme: ReadonlySet<string>): string | undefined {
  const [name, alpha] = v.split("/") as [string, string | undefined];
  const a = alpha !== undefined && /^\d{1,3}$/.test(alpha) ? Math.min(100, Number(alpha)) / 100 : undefined;
  if (alpha !== undefined && a === undefined) return;
  let base: string | undefined;
  if (theme.has(name)) base = `var(--color-${name})`;
  else if (name === "current") base = "currentColor";
  else base = PALETTE.get(name);
  if (!base) return;
  if (a === undefined) return base;
  if (base.startsWith("#") && base.length === 7)
    return `${base}${Math.round(a * 255)
      .toString(16)
      .padStart(2, "0")
      .toUpperCase()}`;
  return `color-mix(in srgb, ${base} ${a * 100}%, transparent)`;
}

/**
 * One class as CSS: its declarations and its variants (`hover`, `max-[390px]`), outermost first. `theme`: the
 * names of the document's colour variables (`bg-sea` is `var(--color-sea)`). Undefined if the class is unknown.
 */
export function classCss(cls: string, theme: ReadonlySet<string> = new Set()): ClassCss | undefined {
  if (cls.length > 2000) return;
  const parts = splitVariants(cls.startsWith("!") ? cls.slice(1) : cls);
  const utility = parts.pop() as string;
  const variants = parts;
  if (variants.some((v) => !variantOk(v))) return;
  const decls = utilityCss(utility, theme);
  if (!decls?.every(([p, v]) => /^-{0,2}[a-z][a-z-]*$/.test(p) && safe(v))) return;
  return { decls, variants };
}

function utilityCss(u: string, theme: ReadonlySet<string>): Decl[] | undefined {
  if (Object.hasOwn(STATIC, u)) return STATIC[u];
  // an arbitrary property: [clip-path:ellipse(...)]
  const prop = /^\[([a-z][a-z-]*):(.+)\]$/.exec(u);
  if (prop) return [[prop[1] as string, arbitrary(prop[2] as string)]];
  const neg = u.startsWith("-");
  const body = neg ? u.slice(1) : u;
  const negate = (v: string) =>
    !neg ? v : v.startsWith("-") ? v.slice(1) : /^[\d.]/.test(v) ? `-${v}` : `calc(${v} * -1)`;
  // the longest root the class starts with; the rest is its value
  const root = ROOTS.filter((r) => body === r || body.startsWith(`${r}-`)).reduce(
    (a, b) => (b.length > a.length ? b : a),
    "",
  );
  if (!root) return;
  const raw = body === root ? undefined : body.slice(root.length + 1);
  if (
    raw !== undefined &&
    (raw.startsWith("[") !== raw.endsWith("]") || raw.startsWith("(") !== raw.endsWith(")"))
  )
    return;
  const kind = raw?.startsWith("[") ? "arbitrary" : raw?.startsWith("(") ? "var" : "named";
  let value = raw === undefined ? "" : kind === "arbitrary" ? arbitrary(raw.slice(1, -1)) : raw;
  let hint: string | undefined;
  if (kind === "var") {
    const v = /^\((?:([a-z-]+):)?(--[A-Za-z0-9-]+)\)$/.exec(raw as string);
    if (!v) return;
    hint = v[1];
    value = `var(${v[2]})`;
  }
  const named = kind === "named";

  if (Object.hasOwn(LENGTH_ROOTS, root) && raw !== undefined) {
    const len = named ? spacing(value, root) : value;
    if (len === undefined) return;
    return (LENGTH_ROOTS[root] as string[]).map((p) => [p, negate(len)]);
  }
  switch (root) {
    case "translate-x":
    case "translate-y": {
      const len = named ? spacing(value, "w") : value;
      if (len === undefined) return;
      return [
        [`--tw-${root}`, negate(len)],
        ["translate", "var(--tw-translate-x, 0) var(--tw-translate-y, 0)"],
      ];
    }
    case "rounded": {
      const r = named ? RADII[value] : value;
      return r === undefined ? undefined : [["border-radius", r]];
    }
    case "bg": {
      if (!named && (kind === "var" || isColor(value))) return [["background-color", value]];
      if (!named) return [["background-image", value]];
      const c = color(value, theme);
      return c ? [["background-color", c]] : undefined;
    }
    case "text": {
      if (named) {
        const [size, lh] = value.split("/") as [string, string | undefined];
        const t = TEXT[size];
        if (t) {
          const leading = lh === undefined ? `${t[1]}px` : spacing(lh, "leading");
          if (leading === undefined) return;
          return [
            ["font-size", `${t[0]}px`],
            ["line-height", `var(--tw-leading, ${leading})`],
          ];
        }
        const c = color(value, theme);
        return c ? [["color", c]] : undefined;
      }
      if (hint === "length" || (hint === undefined && kind === "arbitrary" && !isColor(value)))
        return [["font-size", value]];
      return [["color", value]];
    }
    case "font": {
      if (named && WEIGHTS[value]) return [["font-weight", String(WEIGHTS[value])]];
      if (kind === "arbitrary" && /^\d{3}$/.test(value)) return [["font-weight", value]];
      if (named && /^[a-z][a-z0-9-]*$/.test(value)) return [["font-family", `var(--font-${value})`]];
      if (!named) return [["font-family", value]];
      return;
    }
    case "leading": {
      const v = named ? (LEADING[value] ?? spacing(value, "leading")) : value;
      return v === undefined
        ? undefined
        : [
            ["--tw-leading", v],
            ["line-height", v],
          ];
    }
    case "tracking": {
      const v = named ? TRACKING[value] : value;
      return v === undefined ? undefined : [["letter-spacing", negate(v)]];
    }
    case "opacity": {
      const v = named ? (/^\d{1,3}$/.test(value) ? String(Number(value) / 100) : undefined) : value;
      return v === undefined ? undefined : [["opacity", v]];
    }
    case "rotate": {
      const v = named ? (/^\d{1,3}$/.test(value) ? `${value}deg` : undefined) : value;
      return v === undefined ? undefined : [["rotate", negate(v)]];
    }
    case "blur": {
      const v = named ? BLURS[value] : value;
      return v === undefined ? undefined : [["filter", `blur(${v})`]];
    }
    case "shadow": {
      if (named && SHADOWS[value] !== undefined) return [["box-shadow", SHADOWS[value] as string]];
      if (named) {
        const c = color(value, theme);
        return c ? [["--tw-shadow-color", c]] : undefined;
      }
      return [["box-shadow", value]];
    }
    case "outline": {
      if (raw === undefined)
        return [
          ["outline-style", "solid"],
          ["outline-width", "1px"],
        ];
      if (named && /^\d{1,2}$/.test(value)) return [["outline-width", `${value}px`]];
      if (named) {
        const c = color(value, theme);
        return c ? [["outline-color", c]] : undefined;
      }
      return isColor(value) || hint === "color" ? [["outline-color", value]] : [["outline-width", value]];
    }
    case "outline-offset": {
      const v = named ? (/^\d{1,2}$/.test(value) ? `${value}px` : undefined) : value;
      return v === undefined ? undefined : [["outline-offset", negate(v)]];
    }
    case "border":
    case "border-t":
    case "border-r":
    case "border-b":
    case "border-l":
    case "border-x":
    case "border-y": {
      const sides = (SIDES[root.slice(7)] ?? [""]).map((s) => `border${s}`);
      const width = raw === undefined ? "1px" : named && /^\d{1,2}$/.test(value) ? `${value}px` : undefined;
      const w = width ?? (!named && !isColor(value) && hint !== "color" ? value : undefined);
      if (w !== undefined)
        return [
          ...sides.map((s): Decl => [`${s}-width`, w]),
          ...sides.map((s): Decl => [`${s}-style`, "solid"]),
        ];
      const c = named ? color(value, theme) : value;
      return c === undefined ? undefined : sides.map((s): Decl => [`${s}-color`, c]);
    }
    case "fill":
    case "stroke": {
      if (root === "stroke" && ((named && /^\d{1,2}$/.test(value)) || (!named && !isColor(value) && !hint)))
        return [["stroke-width", value]];
      const c = named ? color(value, theme) : value;
      return c === undefined ? undefined : [[root, c]];
    }
    case "mix-blend":
      return /^[a-z]+(?:-[a-z]+)?$/.test(value) ? [["mix-blend-mode", value]] : undefined;
    case "z":
      return /^-?\d{1,4}$/.test(value) || !named ? [["z-index", negate(value)]] : undefined;
    case "aspect":
      return value === "square"
        ? [["aspect-ratio", "1 / 1"]]
        : !named
          ? [["aspect-ratio", value]]
          : undefined;
  }
  return;
}

/** A variant this table can write as a selector or a media query. */
const SELF: Record<string, string> = {
  hover: ":hover",
  active: ":active",
  focus: ":focus",
  "focus-visible": ":focus-visible",
  disabled: ":disabled",
  "data-disabled": "[data-disabled]",
  first: ":first-child",
  last: ":last-child",
};
function variantOk(v: string): boolean {
  if (Object.hasOwn(SELF, v) || Object.hasOwn(BREAKPOINTS, v)) return true;
  if (v.startsWith("group-") && Object.hasOwn(SELF, v.slice(6))) return true;
  return /^max-\[\d{1,5}(?:\.\d{1,2})?px\]$/.test(v);
}

/** A class name as a CSS selector: everything but letters, digits, `-` and `_` escaped. */
export const selector = (cls: string) =>
  `.${[...cls].map((ch) => (/[A-Za-z0-9_-]/.test(ch) ? ch : ch.charCodeAt(0) <= 32 || ch.charCodeAt(0) === 127 ? "" : `\\${ch}`)).join("")}`;

/**
 * The CSS rules for a set of classes: plain ones first (shorthands before the sides they set, `hidden` last),
 * then states, then media queries. The classes it has no rule for are returned as `unknown`.
 */
export function cssRules(
  classes: Iterable<string>,
  theme: ReadonlySet<string> = new Set(),
): { css: string; unknown: string[] } {
  const unknown: string[] = [];
  const rules: { order: number; text: string }[] = [];
  for (const cls of new Set(classes)) {
    const c = classCss(cls, theme);
    if (!c) {
      unknown.push(cls);
      continue;
    }
    if (!c.decls.length) continue;
    let sel = selector(cls);
    const media: string[] = [];
    let order =
      c.decls[0]?.[0] === "display" && c.decls[0][1] === "none"
        ? 2
        : /^(padding|margin|border-width|inset)$/.test(c.decls[0]?.[0] ?? "")
          ? 0
          : 1;
    for (const v of c.variants.toReversed()) {
      if (Object.hasOwn(SELF, v)) sel += SELF[v];
      else if (v.startsWith("group-")) sel = `.group${SELF[v.slice(6)]} ${sel}`;
      else if (Object.hasOwn(BREAKPOINTS, v)) media.push(`(width >= ${BREAKPOINTS[v]})`);
      else media.push(`(width < ${v.slice(5, -1)})`);
      order = Math.max(order, media.length ? 10 : 5);
    }
    const body = `${sel} { ${c.decls.map(([p, v]) => `${p}: ${v};`).join(" ")} }`;
    rules.push({ order, text: media.length ? `@media ${media.join(" and ")} { ${body} }` : body });
  }
  const css = rules
    .map((r, i) => ({ ...r, i }))
    .sort((a, b) => a.order - b.order || a.i - b.i)
    .map((r) => r.text)
    .join("\n");
  return { css, unknown };
}

// --- CSS values read back ------------------------------------------------------------------------------

const NAMED_COLORS: Record<string, string> = {
  white: "#FFFFFF",
  black: "#000000",
  transparent: "#00000000",
  red: "#FF0000",
  green: "#008000",
  blue: "#0000FF",
  gray: "#808080",
  grey: "#808080",
  silver: "#C0C0C0",
  orange: "#FFA500",
  yellow: "#FFFF00",
  purple: "#800080",
  navy: "#000080",
  teal: "#008080",
};
const h2 = (n: number) =>
  Math.round(Math.max(0, Math.min(255, n)))
    .toString(16)
    .padStart(2, "0")
    .toUpperCase();

/** A CSS colour as Klein's #RRGGBB or #RRGGBBAA; undefined for what it does not read (hsl, oklch, variables). */
export function parseColor(v: string): string | undefined {
  const s = v.trim().toLowerCase();
  if (Object.hasOwn(NAMED_COLORS, s)) return NAMED_COLORS[s];
  if (/^#[0-9a-f]{3,4}$/.test(s))
    return `#${[...s.slice(1)]
      .map((c) => c + c)
      .join("")
      .toUpperCase()}`;
  if (/^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/.test(s)) return s.toUpperCase();
  const rgb = /^rgba?\(([^()]*)\)$/.exec(s);
  if (rgb) {
    const parts = (rgb[1] as string).split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3 || parts.length > 4) return;
    const ch = parts
      .slice(0, 3)
      .map((p) => (p.endsWith("%") ? (Number.parseFloat(p) * 255) / 100 : Number(p)));
    const a =
      parts[3] === undefined
        ? 1
        : parts[3].endsWith("%")
          ? Number.parseFloat(parts[3]) / 100
          : Number(parts[3]);
    if (![...ch, a].every(Number.isFinite)) return;
    return `#${ch.map(h2).join("")}${a < 1 ? h2(a * 255) : ""}`;
  }
  return;
}

/** A CSS length in px: px, rem, em (of `em`), unitless 0; undefined for %, auto and what it cannot know. */
export function parseLength(v: string, em = 16): number | undefined {
  const m = /^(-?(?:\d+(?:\.\d*)?|\.\d+))(px|rem|em)?$/.exec(v.trim());
  if (!m) return;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return;
  if (!m[2]) return n === 0 ? 0 : undefined;
  return m[2] === "px" ? n : m[2] === "rem" ? n * 16 : n * em;
}

/** Splits at top-level commas (or spaces): parentheses keep theirs. */
export function splitTop(v: string, sep: "," | " "): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of v) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (depth === 0 && (sep === "," ? ch === "," : /\s/.test(ch))) {
      if (cur.trim()) out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export type ParsedShadow = {
  inset: boolean;
  x: number;
  y: number;
  blur: number;
  spread: number;
  color: string;
};
/** A box-shadow list; undefined if any part of it is not read. */
export function parseShadows(v: string, em = 16): ParsedShadow[] | undefined {
  if (v.trim() === "none") return [];
  const out: ParsedShadow[] = [];
  for (const one of splitTop(v, ",")) {
    const words = splitTop(one, " ");
    const inset = words.includes("inset");
    const rest = words.filter((w) => w !== "inset");
    const lengths: number[] = [];
    let color = "#000000";
    for (const w of rest) {
      const l = parseLength(w, em);
      if (l !== undefined) lengths.push(l);
      else {
        const c = parseColor(w);
        if (!c) return;
        color = c;
      }
    }
    if (lengths.length < 2 || lengths.length > 4) return;
    const [x = 0, y = 0, blur = 0, spread = 0] = lengths;
    out.push({ inset, x, y, blur, spread, color });
  }
  return out;
}

/**
 * The declarations of a `style` attribute (`a: b; c: d`), lower-cased names; a value with quotes or parentheses
 * may hold a semicolon. Whatever is not a declaration is skipped.
 */
export function parseStyle(text: string): Decl[] {
  const out: Decl[] = [];
  let depth = 0;
  let quote = "";
  let start = 0;
  const take = (end: number) => {
    const d = text.slice(start, end);
    const colon = d.indexOf(":");
    if (colon > 0) {
      const name = d.slice(0, colon).trim().toLowerCase();
      const value = d
        .slice(colon + 1)
        .replace(/!important\s*$/i, "")
        .trim();
      if (/^-{0,2}[a-z][a-z0-9-]*$/.test(name) && value) out.push([name, value]);
    }
    start = end + 1;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    if (quote) {
      if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (ch === ";" && depth === 0) take(i);
  }
  take(text.length);
  return out;
}
