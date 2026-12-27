/**
 * Markup import: a restricted JSX + Tailwind subset, or HTML + inline CSS, as Klein create ops (the inverse of
 * codegen). Pure: no CanvasKit, no DOM, nothing fetched.
 *
 * The text is untrusted. It is read by a hand-written scanner with a byte cap, an element cap, a depth cap and an
 * explicit stack (no recursion on its nesting); no regex with overlapping quantifiers runs over it. A JSX
 * expression is never evaluated: a string literal, a template without `${`, a number, or a `style={{...}}` object
 * of those is read as data, and anything else is dropped with a warning. Event handlers, scripts,
 * `dangerouslySetInnerHTML` and every URL but a text link are dropped; an image or inline SVG becomes an empty
 * frame of its size, and nothing it names is opened.
 */
import { classCss, type Decl, parseColor, parseLength, parseShadows, parseStyle, splitTop } from "./css.ts";

/** At most this many bytes of markup, elements, nesting levels and attributes per element. */
export const MARKUP_LIMITS = { bytes: 262_144, elements: 5_000, depth: 48, attributes: 64 };
/** At most this many warnings from one import. */
const MAX_WARNINGS = 50;

export type MElement = { tag: string; attrs: Map<string, string>; style: Decl[]; children: MNode[] };
export type MNode = MElement | string;
export type Syntax = "jsx" | "html";

const VOID = new Set("area base br col embed hr img input link meta param source track wbr".split(" "));
const RAW = new Set(["script", "style", "textarea", "title", "xmp", "noscript", "template", "iframe"]);
const BLOCK_CLOSES_P = new Set(
  "address article aside blockquote div dl fieldset footer form h1 h2 h3 h4 h5 h6 header hr main nav ol p pre section table ul".split(
    " ",
  ),
);
const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  copy: "©",
  reg: "®",
  trade: "™",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  bull: "•",
  middot: "·",
  times: "×",
  rarr: "→",
  larr: "←",
  deg: "°",
  euro: "€",
};

/** `&amp;`, `&#38;`, `&#x26;`; an unknown name stays as written. */
export function decodeEntities(s: string): string {
  if (!s.includes("&")) return s;
  let out = "";
  let i = 0;
  while (i < s.length) {
    const amp = s.indexOf("&", i);
    if (amp < 0) break;
    out += s.slice(i, amp);
    // a name is at most 12 characters: never a search to the end of the text from every &
    const near = s.slice(amp + 1, amp + 14).indexOf(";");
    const semi = near < 0 ? -1 : amp + 1 + near;
    const name = semi > amp ? s.slice(amp + 1, semi) : "";
    let ch: string | undefined;
    if (/^#\d{1,7}$/.test(name)) ch = code(Number(name.slice(1)));
    else if (/^#[xX][0-9a-fA-F]{1,6}$/.test(name)) ch = code(Number.parseInt(name.slice(2), 16));
    else if (Object.hasOwn(ENTITIES, name)) ch = ENTITIES[name];
    if (ch === undefined) {
      out += "&";
      i = amp + 1;
    } else {
      out += ch;
      i = semi + 1;
    }
  }
  return out + s.slice(i);
}
const code = (n: number) =>
  n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "�";

/** A JavaScript string literal's text (quotes included in `lit`); undefined if it is not one whole literal. */
function jsString(lit: string): string | undefined {
  const q = lit[0];
  if ((q !== '"' && q !== "'" && q !== "`") || lit.length < 2 || lit.at(-1) !== q) return;
  let out = "";
  for (let i = 1; i < lit.length - 1; i++) {
    const ch = lit[i] as string;
    if (ch === q) return; // ends early: not one literal
    if (q === "`" && ch === "$" && lit[i + 1] === "{") return; // a template with an expression
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const e = lit[++i] ?? "";
    const simple: Record<string, string> = {
      n: "\n",
      t: "\t",
      r: "\r",
      b: "\b",
      f: "\f",
      v: "\v",
      "0": "\0",
    };
    if (Object.hasOwn(simple, e)) out += simple[e];
    else if (e === "x" && /^[0-9a-fA-F]{2}$/.test(lit.slice(i + 1, i + 3))) {
      out += String.fromCharCode(Number.parseInt(lit.slice(i + 1, i + 3), 16));
      i += 2;
    } else if (e === "u" && lit[i + 1] === "{") {
      const end = lit.indexOf("}", i);
      const hex = end > 0 ? lit.slice(i + 2, end) : "";
      if (!/^[0-9a-fA-F]{1,6}$/.test(hex)) return;
      out += code(Number.parseInt(hex, 16));
      i = end;
    } else if (e === "u" && /^[0-9a-fA-F]{4}$/.test(lit.slice(i + 1, i + 5))) {
      out += String.fromCharCode(Number.parseInt(lit.slice(i + 1, i + 5), 16));
      i += 4;
    } else if (e === "\n") continue;
    else out += e;
  }
  return out;
}

/**
 * Where a JSX expression that starts at `{` (index `at`) ends: after its matching `}`, skipping strings, templates
 * and comments. -1 if it never ends.
 */
function expressionEnd(s: string, at: number): number {
  let depth = 0;
  for (let i = at; i < s.length; i++) {
    const ch = s[i];
    if (ch === "{") depth++;
    else if (ch === "}") {
      if (--depth === 0) return i + 1;
    } else if (ch === '"' || ch === "'" || ch === "`") {
      for (i++; i < s.length && s[i] !== ch; i++) if (s[i] === "\\") i++;
    } else if (ch === "/" && s[i + 1] === "/") {
      const nl = s.indexOf("\n", i);
      i = nl < 0 ? s.length : nl;
    } else if (ch === "/" && s[i + 1] === "*") {
      const end = s.indexOf("*/", i + 2);
      i = end < 0 ? s.length : end + 1;
    }
  }
  return -1;
}
/** The inner text of `{ ... }` without comments. */
const withoutComments = (s: string) => {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i] as string;
    if (ch === '"' || ch === "'" || ch === "`") {
      const start = i;
      for (i++; i < s.length && s[i] !== ch; i++) if (s[i] === "\\") i++;
      out += s.slice(start, i + 1);
    } else if (ch === "/" && s[i + 1] === "/") {
      const nl = s.indexOf("\n", i);
      i = nl < 0 ? s.length : nl - 1;
    } else if (ch === "/" && s[i + 1] === "*") {
      const end = s.indexOf("*/", i + 2);
      i = end < 0 ? s.length : end + 1;
    } else out += ch;
  }
  return out.trim();
};
/** What a JSX expression is as data: a string, a number as text, or undefined if it is code. */
function literal(expr: string): string | undefined {
  const e = expr.trim();
  if (/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(e)) return e;
  if (e === "true" || e === "false") return e;
  return jsString(e);
}
const UNITLESS = new Set([
  "opacity",
  "font-weight",
  "line-height",
  "z-index",
  "flex",
  "flex-grow",
  "flex-shrink",
  "order",
]);
const kebab = (k: string) => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
/** `{ key: "value", other: 12 }` as declarations; a key whose value is code is dropped. */
function styleObject(expr: string, warn: (m: string) => void): Decl[] {
  const e = withoutComments(expr);
  if (!e.startsWith("{") || !e.endsWith("}")) {
    warn("style={...} is read only as an object of literal values");
    return [];
  }
  const out: Decl[] = [];
  for (const entry of splitEntries(e.slice(1, -1))) {
    const colon = entryColon(entry);
    if (colon < 0) {
      if (entry.trim()) warn("style={{...}}: an entry that is not key: value was dropped");
      continue;
    }
    const rawKey = entry.slice(0, colon).trim();
    const key = jsString(rawKey) ?? (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(rawKey) ? rawKey : undefined);
    const value = literal(entry.slice(colon + 1));
    if (key === undefined || value === undefined) {
      warn(`style={{...}}: "${rawKey.slice(0, 40)}" is not a literal value; dropped`);
      continue;
    }
    const prop = key.startsWith("--") ? key : kebab(key);
    out.push([prop, /^-?[\d.]+$/.test(value) && !UNITLESS.has(prop) && value !== "0" ? `${value}px` : value]);
  }
  return out;
}
/** The index of the quote that closes the string opening at `i`. */
function stringEnd(s: string, i: number): number {
  const q = s[i];
  let k = i + 1;
  while (k < s.length && s[k] !== q) k += s[k] === "\\" ? 2 : 1;
  return k;
}
/** Top-level commas of an object body, strings kept whole. */
function splitEntries(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"' || ch === "'" || ch === "`") i = stringEnd(s, i);
    else if (ch === "{" || ch === "(" || ch === "[") depth++;
    else if (ch === "}" || ch === ")" || ch === "]") depth--;
    else if (ch === "," && depth === 0) {
      out.push(s.slice(start, i));
      start = i + 1;
    }
  }
  out.push(s.slice(start));
  return out;
}
function entryColon(s: string): number {
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"' || ch === "'") i = stringEnd(s, i);
    else if (ch === ":") return i;
  }
  return -1;
}

/** JSX text: lines trimmed, blank lines dropped, the rest joined by a space (as Babel does). */
function jsxText(raw: string): string {
  if (!/[\n\r]/.test(raw)) return raw;
  const lines = raw.split(/\r\n|\n|\r/);
  const kept: string[] = [];
  lines.forEach((line, i) => {
    let l = line;
    if (i > 0) l = l.trimStart();
    if (i < lines.length - 1) l = l.trimEnd();
    if (l) kept.push(l);
  });
  return kept.join(" ");
}

export type Parsed = { roots: MNode[] } | { problem: string };

/** The markup as a tree. Problems are for what cannot be read at all (too big, too deep, a DOCTYPE with declarations). */
export function parseMarkup(
  text: string,
  syntax: Syntax,
  warn: (m: string) => void,
  limits = MARKUP_LIMITS,
): Parsed {
  if (text.length > limits.bytes || new TextEncoder().encode(text).length > limits.bytes)
    return { problem: `the ${syntax} is over ${limits.bytes} bytes` };
  const jsx = syntax === "jsx";
  const root: MElement = { tag: "", attrs: new Map(), style: [], children: [] };
  const stack: MElement[] = [root];
  let elements = 0;
  let i = 0;
  const n = text.length;
  const top = () => stack.at(-1) as MElement;
  let lower: string | undefined;
  const addText = (s: string) => {
    if (!s) return;
    const kids = top().children;
    const last = kids.at(-1);
    if (typeof last === "string") kids[kids.length - 1] = last + s;
    else kids.push(s);
  };
  // in JSX, everything before the first element (an import, `return (`) is code around it
  if (jsx) {
    const first = findTagStart(text, 0);
    if (first < 0) return { roots: [] };
    if (text.slice(0, first).trim() && !/^[\s(]*$/.test(text.slice(0, first)))
      warn("only the JSX elements are read; the code around them is ignored");
    i = first;
  }
  while (i < n) {
    const ch = text[i];
    if (ch === "<") {
      if (text.startsWith("<!--", i)) {
        const end = text.indexOf("-->", i + 4);
        i = end < 0 ? n : end + 3;
        continue;
      }
      if (text.startsWith("<!", i) || text.startsWith("<?", i)) {
        const end = text.indexOf(">", i);
        const decl = text.slice(i, end < 0 ? n : end + 1);
        if (/[[]|ENTITY/i.test(decl))
          return { problem: "a DOCTYPE with declarations or entities is refused" };
        i = end < 0 ? n : end + 1;
        continue;
      }
      if (text[i + 1] === "/") {
        const end = text.indexOf(">", i);
        const name = text.slice(i + 2, end < 0 ? n : end).trim();
        i = end < 0 ? n : end + 1;
        const tag = jsx ? name : name.toLowerCase();
        let at = -1;
        for (let k = stack.length - 1; k > 0; k--)
          if ((stack[k] as MElement).tag === tag) {
            at = k;
            break;
          }
        if (at < 0) warn(`a closing </${tag.slice(0, 40)}> with no element open was skipped`);
        else {
          if (at < stack.length - 1 && jsx) warn(`<${top().tag.slice(0, 40)}> was not closed`);
          stack.length = at;
          if (jsx && stack.length === 1) {
            if (/<[A-Za-z>]/.test(text.slice(i)) && findTagStart(text, i) >= 0)
              warn("only the first JSX element is read; the code after it is ignored");
            break;
          }
        }
        continue;
      }
      const next = text[i + 1] ?? "";
      if (/[A-Za-z]/.test(next) || (jsx && next === ">")) {
        const tag = readTag(text, i, jsx, warn, limits.attributes);
        if ("problem" in tag) return tag;
        i = tag.end;
        const el = tag.el;
        if (++elements > limits.elements) return { problem: `more than ${limits.elements} elements` };
        if (!jsx) {
          // an open <p> or <li> ends where a block or another item starts
          if (top().tag === "p" && BLOCK_CLOSES_P.has(el.tag)) stack.pop();
          else if (el.tag === "li" && top().tag === "li") stack.pop();
        }
        top().children.push(el);
        if (!jsx && RAW.has(el.tag) && !tag.selfClosing) {
          lower ??= text.toLowerCase();
          const close = lower.indexOf(`</${el.tag}`, i);
          const end = close < 0 ? n : text.indexOf(">", close);
          i = end < 0 ? n : end + 1;
          continue;
        }
        if (tag.selfClosing || (!jsx && VOID.has(el.tag))) {
          if (jsx && stack.length === 1) break; // a root that closes itself ends the JSX, as its closing tag would
          continue;
        }
        if (stack.length > limits.depth) return { problem: `nested more than ${limits.depth} deep` };
        stack.push(el);
        continue;
      }
      addText("<");
      i++;
      continue;
    }
    if (jsx && ch === "{") {
      const end = expressionEnd(text, i);
      if (end < 0) return { problem: "a JSX expression {…} is not closed" };
      const inner = withoutComments(text.slice(i + 1, end - 1));
      i = end;
      if (!inner) continue;
      const value = literal(inner);
      if (value === undefined)
        warn(`the expression {${inner.slice(0, 40)}} is code; it was not run and is left out`);
      else top().children.push(value); // a literal keeps its spaces exactly
      continue;
    }
    let end = i;
    while (end < n && text[end] !== "<" && !(jsx && text[end] === "{")) end++;
    const raw = text.slice(i, end);
    addText(decodeEntities(jsx ? jsxText(raw) : raw));
    i = end;
  }
  if (stack.length > 1 && jsx) warn(`<${top().tag.slice(0, 40)}> was not closed`);
  return { roots: root.children };
}

/** The next `<` that starts an element or a fragment, from `from`; -1 if none. */
function findTagStart(s: string, from: number): number {
  for (let i = s.indexOf("<", from); i >= 0; i = s.indexOf("<", i + 1)) {
    const next = s[i + 1] ?? "";
    if (/[A-Za-z>]/.test(next)) return i;
  }
  return -1;
}

type Tag = { el: MElement; end: number; selfClosing: boolean };
/** An opening tag at `at` (`<`): its name and attributes. */
function readTag(
  s: string,
  at: number,
  jsx: boolean,
  warn: (m: string) => void,
  maxAttributes: number,
): Tag | { problem: string } {
  let i = at + 1;
  let name = "";
  while (i < s.length && /[A-Za-z0-9.:_-]/.test(s[i] as string)) name += s[i++];
  if (name.length > 64) return { problem: "a tag name is over 64 characters" };
  const el: MElement = { tag: jsx ? name : name.toLowerCase(), attrs: new Map(), style: [], children: [] };
  let count = 0;
  for (;;) {
    while (i < s.length && /\s/.test(s[i] as string)) i++;
    if (i >= s.length) return { problem: `<${el.tag}> is not closed with >` };
    if (s[i] === ">") return { el, end: i + 1, selfClosing: false };
    if (s[i] === "/" && s[i + 1] === ">") return { el, end: i + 2, selfClosing: true };
    if (++count > maxAttributes) return { problem: `<${el.tag}> has more than ${maxAttributes} attributes` };
    if (jsx && s[i] === "{") {
      const end = expressionEnd(s, i);
      if (end < 0) return { problem: "a JSX expression {…} is not closed" };
      warn("a spread {...props} is code; it was not run and is left out");
      i = end;
      continue;
    }
    let attr = "";
    while (i < s.length && !/[\s=/>{"']/.test(s[i] as string)) attr += s[i++];
    if (!attr) {
      i++; // a stray character
      continue;
    }
    while (i < s.length && /\s/.test(s[i] as string)) i++;
    let value: string | undefined = "";
    if (s[i] === "=") {
      i++;
      while (i < s.length && /\s/.test(s[i] as string)) i++;
      const q = s[i];
      if (q === '"' || q === "'") {
        const end = s.indexOf(q, i + 1);
        if (end < 0) return { problem: `an attribute of <${el.tag}> is not closed` };
        value = decodeEntities(s.slice(i + 1, end));
        i = end + 1;
      } else if (jsx && q === "{") {
        const end = expressionEnd(s, i);
        if (end < 0) return { problem: "a JSX expression {…} is not closed" };
        const inner = s.slice(i + 1, end - 1);
        i = end;
        if (attr === "style") {
          el.style.push(...styleObject(inner, warn));
          continue;
        }
        value = literal(withoutComments(inner));
        if (value === undefined && !/^on[A-Z]/.test(attr))
          warn(
            `${attr.slice(0, 40)}={${withoutComments(inner).slice(0, 40)}} is code; it was not run and is left out`,
          );
      } else {
        let v = "";
        while (i < s.length && !/[\s>]/.test(s[i] as string)) v += s[i++];
        value = decodeEntities(v);
      }
    }
    const key = jsx ? attr : attr.toLowerCase();
    if (/^on/i.test(key) || key === "dangerouslysetinnerhtml" || key === "dangerouslySetInnerHTML") {
      warn(`${key.slice(0, 40)} is code or raw markup; it is left out`);
      continue;
    }
    if (value === undefined) continue;
    if (key === "style" && !jsx) el.style.push(...parseStyle(value));
    else if (key === "style") warn("style is read only as style={{...}}");
    else el.attrs.set(key === "className" ? "class" : key, value);
  }
}

// --- the tree as ops -----------------------------------------------------------------------------------

/** A variable the markup may name by its CSS name (`bg-sea`, `gap-(--space-md)`). */
export type MarkupVar = { id: string; value: string | number };
export type MarkupOptions = {
  /** Where the root goes, and its ref. */
  at: unknown;
  ref?: string;
  /** The start of the refs of the layers made (`$_m`): each import of one batch needs its own. */
  prefix?: string;
  /** The parent's layout: a root that is a block fills an auto-layout parent. */
  parentLayout?: "row" | "column" | "none";
  /** The document's variables by their CSS name: `sea` (a colour, from --color-sea) or `space-md`. */
  vars?: ReadonlyMap<string, MarkupVar>;
  /** The font families that can be drawn; the first is the default. */
  families?: readonly string[];
  warn: (message: string) => void;
};
type CreateOp = {
  op: "create";
  ref: string;
  kind: string;
  name: string;
  at: unknown;
  props: Record<string, unknown>;
};

const INLINE = new Set(
  "span a b strong em i u s small code label sub sup mark abbr time kbd q cite br del ins var bdi data".split(
    " ",
  ),
);
/** Metadata of a page: left out without a word. */
const SILENT = new Set(["head", "title", "meta", "link", "base"]);
const SKIP = new Set([
  "script",
  "style",
  "head",
  "title",
  "meta",
  "link",
  "template",
  "noscript",
  "iframe",
  "object",
  "embed",
  "base",
]);
const PLACEHOLDER = new Set(["img", "svg", "video", "audio", "canvas", "picture"]);
const TRANSPARENT = new Set(["html", "body", ""]);
/** User-agent looks HTML keeps and Tailwind's reset does not undo. */
const ALWAYS: Record<string, Decl[]> = {
  b: [["font-weight", "bolder"]],
  strong: [["font-weight", "bolder"]],
  em: [["font-style", "italic"]],
  i: [["font-style", "italic"]],
  u: [["text-decoration-line", "underline"]],
  small: [["font-size", "80%"]],
  code: [["font-family", "monospace"]],
  kbd: [["font-family", "monospace"]],
};
/** What only a page without Tailwind's reset has (plain HTML): headings big and bold, links underlined. */
const HTML_ONLY: Record<string, Decl[]> = {
  h1: [
    ["font-size", "2em"],
    ["font-weight", "bold"],
  ],
  h2: [
    ["font-size", "1.5em"],
    ["font-weight", "bold"],
  ],
  h3: [
    ["font-size", "1.17em"],
    ["font-weight", "bold"],
  ],
  h4: [["font-weight", "bold"]],
  h5: [
    ["font-size", "0.83em"],
    ["font-weight", "bold"],
  ],
  h6: [
    ["font-size", "0.67em"],
    ["font-weight", "bold"],
  ],
  a: [["text-decoration-line", "underline"]],
  th: [["font-weight", "bold"]],
};
/** Properties read as layout or looks; the rest are reported once each. */
const QUIET = new Set(
  "cursor transition transition-property transition-duration transition-timing-function user-select pointer-events box-sizing outline-offset text-overflow list-style list-style-type z-index -webkit-font-smoothing -moz-osx-font-smoothing border-style border-top-style border-right-style border-bottom-style border-left-style outline-style flex-shrink flex-basis fill stroke stroke-width margin margin-top margin-right margin-bottom margin-left translate content".split(
    " ",
  ),
);

/** Properties the import reads. */
const READ = new Set(
  "display flex-direction flex-wrap flex flex-grow align-items align-self justify-content gap row-gap column-gap padding padding-top padding-right padding-bottom padding-left width height min-width max-width min-height max-height position left top right bottom opacity rotate transform mix-blend-mode visibility background background-color background-image border-radius border-width border-top-width border-right-width border-bottom-width border-left-width border-color border-top-color border-right-color border-bottom-color border-left-color outline-width outline-color box-shadow overflow filter clip-path color font-size font-weight font-family font-style line-height letter-spacing text-align white-space text-decoration text-decoration-line text-transform".split(
    " ",
  ),
);
/** Text styles as CSS inherits them, in px and Klein terms. */
type TextStyle = {
  color: string;
  colorVar?: string | undefined;
  font: string;
  size: number;
  weight: number;
  italic: boolean;
  lineHeight: string; // as written: a multiple, px, or normal
  letterSpacing: number;
  align: "left" | "center" | "right";
  whiteSpace: string;
  underline: boolean;
  link?: string | undefined;
  transform: string;
};

/** The markup as create ops under `opts.at`; problems only for what cannot be read at all. */
export function markupOps(
  text: string,
  syntax: Syntax,
  opts: MarkupOptions,
): { ops: CreateOp[] } | { problems: { path: string; message: string }[] } {
  // each warning once, and only so many: a page of unknown classes is one answer, not thousands
  const said = new Set<string>();
  const warn = (m: string) => {
    if (said.size < MAX_WARNINGS && !said.has(m)) {
      said.add(m);
      opts.warn(m.slice(0, 200));
    }
  };
  const parsed = parseMarkup(text, syntax, warn);
  if ("problem" in parsed) return { problems: [{ path: syntax, message: parsed.problem }] };
  const vars = opts.vars ?? new Map<string, MarkupVar>();
  const families = opts.families?.length ? opts.families : ["Hanken Grotesk"];
  const theme = new Set([...vars.keys()].filter((k) => typeof vars.get(k)?.value === "string"));
  const ops: CreateOp[] = [];
  let serial = 0;
  const base: TextStyle = {
    color: "#000000",
    font: families[0] as string,
    size: 16,
    weight: 400,
    italic: false,
    lineHeight: syntax === "jsx" ? "1.5" : "normal",
    letterSpacing: 0,
    align: "left",
    whiteSpace: "normal",
    underline: false,
    transform: "none",
  };

  // the roots, with <html> and <body> and fragments opened and what is not drawn dropped
  const roots: MNode[] = [];
  const open: MNode[] = [...parsed.roots];
  while (open.length) {
    const r = open.shift() as MNode;
    if (typeof r !== "string" && TRANSPARENT.has(r.tag) && r.attrs.size === 0 && !r.style.length)
      open.unshift(...r.children);
    else if (typeof r !== "string" && SKIP.has(r.tag)) {
      if (!SILENT.has(r.tag)) warn(`<${r.tag}> is not drawn; it was left out`);
    } else if (typeof r === "string" && !r.trim()) continue;
    else roots.push(r);
  }
  if (!roots.length)
    return { problems: [{ path: syntax, message: `the ${syntax} has no elements or text` }] };
  const top: MElement =
    roots.length === 1 && typeof roots[0] !== "string"
      ? (roots[0] as MElement)
      : { tag: "div", attrs: new Map(), style: [], children: roots };
  if (roots.length > 1) warn("there is more than one top element; they are put in one frame");

  /** The cascaded declarations of an element: its tag's looks, its classes, then its style attribute. */
  const cascaded = new Map<MElement, Map<string, string>>();
  const declsOf = (el: MElement): Map<string, string> => {
    const known = cascaded.get(el);
    if (known) return known;
    const out = new Map<string, string>();
    cascaded.set(el, out);
    // a tag is the author's text: "valueOf" names no entry, though every object answers to it
    const by = (table: Record<string, Decl[]>) => (Object.hasOwn(table, el.tag) ? (table[el.tag] ?? []) : []);
    for (const [p, v] of [...by(ALWAYS), ...(syntax === "html" ? by(HTML_ONLY) : [])]) out.set(p, v);
    const cls = el.attrs.get("class") ?? "";
    let classes = 0;
    for (const c of cls.split(/\s+/)) {
      if (!c) continue;
      if (++classes > 200) {
        warn("an element has more than 200 classes; the rest were skipped");
        break;
      }
      const css = classCss(c, theme);
      if (!css) warn(`the class "${c.slice(0, 60)}" is not one Klein knows; skipped`);
      else if (css.variants.length) warn(`"${c.slice(0, 60)}": states and breakpoints are not imported`);
      else for (const [p, v] of css.decls) setDecl(out, p, v);
    }
    for (const [p, v] of el.style) setDecl(out, p, v);
    for (const p of out.keys())
      if (!READ.has(p) && !QUIET.has(p) && !p.startsWith("--"))
        warn(`the CSS property ${p.slice(0, 40)} is not imported`);
    return out;
  };

  /** Resolves `var(--x, fallback)` against the element's own custom properties, then the document's variables. */
  const resolve = (style: Map<string, string>, v: string): { value: string; bind?: string } => {
    const m = /^var\((--[A-Za-z0-9-]+)(?:,([^()]*))?\)$/.exec(v.trim());
    if (!m) return { value: v };
    const own = style.get(m[1] as string);
    if (own !== undefined) return { value: own };
    const name = (m[1] as string).slice(2);
    const known = vars.get(name.replace(/^color-/, "")) ?? vars.get(name);
    if (known)
      return { value: typeof known.value === "number" ? `${known.value}px` : known.value, bind: known.id };
    if (name === "font-sans") return { value: families[0] as string };
    if (name === "font-mono") return { value: "monospace" };
    const font = name.startsWith("font-") ? families.find((f) => words(f) === name.slice(5)) : undefined;
    if (font) return { value: font };
    if (m[2] !== undefined) return { value: m[2].trim() };
    warn(`var(--${name.slice(0, 40)}) names no variable of the document; skipped`);
    return { value: "" };
  };

  const textOf = (style: Map<string, string>, parent: TextStyle, tag: string): TextStyle => {
    const t: TextStyle = { ...parent, link: tag === "a" ? undefined : parent.link };
    const get = (p: string) => {
      const v = style.get(p);
      return v === undefined ? undefined : resolve(style, v);
    };
    const size = get("font-size");
    if (size) {
      const v = size.value.trim();
      const px = v.endsWith("%") ? (parent.size * Number.parseFloat(v)) / 100 : parseLength(v, parent.size);
      if (px !== undefined && px > 0) t.size = px;
      else warn(`font-size: ${v.slice(0, 40)} is not read`);
    }
    const color = get("color");
    if (color) {
      const c = parseColor(color.value);
      if (c) {
        t.color = c;
        t.colorVar = color.bind;
      } else if (color.value) warn(`color: ${color.value.slice(0, 40)} is not read`);
    }
    const weight = get("font-weight")?.value;
    if (weight) {
      const w =
        weight === "bold"
          ? 700
          : weight === "normal"
            ? 400
            : weight === "bolder"
              ? Math.min(900, parent.weight + 300)
              : weight === "lighter"
                ? Math.max(100, parent.weight - 300)
                : Number(weight);
      if (Number.isFinite(w) && w >= 100 && w <= 900) t.weight = w;
    }
    const family = get("font-family")?.value;
    if (family) {
      const names = splitTop(family, ",").map((f) => f.replace(/^['"]|['"]$/g, "").trim());
      const found = names
        .map((f) =>
          f === "monospace"
            ? families.find((x) => /mono/i.test(x))
            : families.find((x) => x.toLowerCase() === f.toLowerCase()),
        )
        .find(Boolean);
      if (found) t.font = found;
      else if (names[0] && !/^(sans-serif|serif|system-ui|ui-sans-serif|inherit)$/.test(names[0]))
        warn(`the font "${names[0].slice(0, 40)}" is not installed; ${t.font} is used`);
    }
    const style2 = get("font-style")?.value;
    if (style2) t.italic = style2 === "italic" || style2 === "oblique";
    const lh = get("line-height")?.value;
    if (lh) t.lineHeight = lh.trim();
    const ls = get("letter-spacing")?.value;
    if (ls) t.letterSpacing = ls === "normal" ? 0 : (parseLength(ls, t.size) ?? t.letterSpacing);
    const align = get("text-align")?.value;
    if (align)
      t.align = align === "center" ? "center" : align === "right" || align === "end" ? "right" : "left";
    const ws = get("white-space")?.value;
    if (ws) t.whiteSpace = ws;
    const deco = get("text-decoration-line")?.value ?? get("text-decoration")?.value;
    if (deco) t.underline = /\bunderline\b/.test(deco);
    const tt = get("text-transform")?.value;
    if (tt) t.transform = tt;
    return t;
  };
  const lineHeightOf = (t: TextStyle): number => {
    const v = t.lineHeight;
    if (v === "normal") return 1.2;
    if (/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(v)) return Number(v);
    if (v.endsWith("%")) return Number.parseFloat(v) / 100 || 1.3;
    const px = parseLength(v, t.size);
    if (px !== undefined && px > 0) return Math.round((px / t.size) * 10_000) / 10_000;
    warn(`line-height: ${v.slice(0, 40)} is not read`);
    return 1.3;
  };

  const isBoxy = (style: Map<string, string>) => {
    for (const [p, v] of style) {
      if (
        /^(background|padding|box-shadow|gap|row-gap|column-gap)/.test(p) &&
        !/^(0|0px|none|transparent)$/.test(v)
      )
        return true;
      if (/^border(-(top|right|bottom|left))?-width$/.test(p) && parseLength(v) !== 0) return true;
      if (p === "outline-width" && parseLength(v) !== 0) return true;
      if (p === "display" && /flex|grid/.test(v)) return true;
      if (p === "border-radius" && style.has("overflow")) return true;
    }
    return false;
  };
  const isBlockTag = (tag: string) =>
    !INLINE.has(tag) && tag !== "button" && !PLACEHOLDER.has(tag) && tag !== "input";
  /** An element drawn as one text: no box of its own, and only text and plain inline elements inside. */
  const isText = new Map<MElement, boolean>();
  const textual = (el: MElement, style: Map<string, string>): boolean => {
    const known = isText.get(el);
    if (known !== undefined) return known;
    const answer = textualNow(el, style);
    isText.set(el, answer);
    return answer;
  };
  const textualNow = (el: MElement, style: Map<string, string>): boolean => {
    if (PLACEHOLDER.has(el.tag) || el.tag === "input" || isBoxy(style)) return false;
    if (!el.children.length) return false;
    const work = [...el.children];
    let seen = 0;
    while (work.length) {
      const c = work.pop() as MNode;
      if (typeof c === "string") continue;
      if (++seen > 2000) return false;
      if (!INLINE.has(c.tag) || isBoxy(declsOf(c))) return false;
      work.push(...c.children);
    }
    return true;
  };

  const nameOf = (el: MElement, fallback: string) =>
    (
      el.attrs.get("data-name") ??
      el.attrs.get("id") ??
      el.attrs.get("aria-label") ??
      el.attrs.get("alt") ??
      fallback
    )
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 200) || fallback;

  const emit = (kind: string, name: string, at: unknown, props: Record<string, unknown>, ref?: string) => {
    const r = ref ?? `${opts.prefix ?? "$_m"}${serial++}`;
    ops.push({ op: "create", ref: r, kind, name, at, props });
    return r;
  };

  /** A text node from segments (text with the style it is in); offsets of runs follow the collapsed text. */
  const emitText = (
    segments: { text: string; style: TextStyle; br?: boolean }[],
    own: TextStyle,
    at: unknown,
    size: Record<string, unknown>,
    name: string | undefined,
    ref?: string,
  ) => {
    const pre = /^pre/.test(own.whiteSpace);
    let content = "";
    const pieces: { start: number; end: number; style: TextStyle }[] = [];
    for (const s of segments) {
      const start = content.length;
      let body =
        s.style.transform === "uppercase"
          ? s.text.toUpperCase()
          : s.style.transform === "lowercase"
            ? s.text.toLowerCase()
            : s.text;
      if (s.br) {
        content = content.replace(/ $/, "");
        content += "\n";
        continue;
      }
      if (!pre) {
        let out = "";
        // the last character kept, held aside: reading it back from a string built by += copies it every time
        let prev = content.at(-1);
        for (const ch of body) {
          // a no-break space is not collapsed
          if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f") {
            if (prev === undefined || prev === " " || prev === "\n") continue;
            out += " ";
            prev = " ";
          } else {
            out += ch;
            prev = ch;
          }
        }
        body = out;
      }
      content += body;
      pieces.push({ start: Math.min(start, content.length), end: content.length, style: s.style });
    }
    if (!pre) content = content.replace(/ $/, "");
    if (!content) return;
    const runs: Record<string, unknown>[] = [];
    for (const p of pieces) {
      const end = Math.min(p.end, content.length);
      if (end <= p.start) continue;
      const r: Record<string, unknown> = {};
      if (p.style.weight !== own.weight) r.weight = p.style.weight;
      if (p.style.size !== own.size) r.size = p.style.size;
      if (p.style.color !== own.color) r.color = p.style.color;
      if (p.style.font !== own.font) r.font = p.style.font;
      if (p.style.italic !== own.italic) r.italic = p.style.italic;
      if (p.style.underline) r.underline = true;
      if (p.style.link) r.link = p.style.link;
      if (Object.keys(r).length) runs.push({ start: p.start, end, ...r });
    }
    const props: Record<string, unknown> = {
      content,
      fills: [{ kind: "solid", color: own.color }],
      font: own.font,
      size: round(own.size),
      weight: own.weight,
      lineHeight: lineHeightOf(own),
      ...size,
    };
    if (own.colorVar) props.bind = { "fills[0].color": own.colorVar };
    if (own.letterSpacing) props.letterSpacing = Math.max(-100, Math.min(100, round(own.letterSpacing)));
    if (own.italic) props.italic = true;
    if (own.align !== "left") props.align = own.align;
    if (runs.length) props.runs = runs.slice(0, 1000);
    return emit("text", name ?? content.slice(0, 40), at, props, ref);
  };

  /** Sizes, placement and looks of an element in its parent, as props. */
  const placeProps = (
    el: MElement,
    style: Map<string, string>,
    parent: { layout: "row" | "column" | "none"; stretch: boolean; flex: boolean; root: boolean },
    isText: boolean,
    block: boolean,
    textSize: number,
  ): Record<string, unknown> => {
    const p: Record<string, unknown> = {};
    const get = (k: string) => {
      const v = style.get(k);
      return v === undefined ? undefined : resolve(style, v);
    };
    const len = (k: string) => {
      const v = get(k);
      return v ? parseLength(v.value, textSize) : undefined;
    };
    const binds: Record<string, string> = {};
    const absolute = get("position")?.value === "absolute" || get("position")?.value === "fixed";
    const main = parent.layout === "row" ? "w" : "h";
    for (const side of ["w", "h"] as const) {
      const v = get(side === "w" ? "width" : "height");
      const px = v ? parseLength(v.value, textSize) : undefined;
      const flex = get("flex")?.value ?? "";
      const grow = get("flex-grow")?.value;
      const self = get("align-self")?.value;
      if (px !== undefined && px >= 0) {
        p[side] = round(px);
        if (v?.bind) binds[side] = v.bind;
      } else if (v && /^100(\.0+)?%$/.test(v.value.trim()) && parent.layout !== "none") p[side] = "fill";
      else if (
        !absolute &&
        parent.flex &&
        side === main &&
        (/^[1-9]/.test(flex) || (grow !== undefined && Number(grow) > 0))
      )
        p[side] = "fill";
      else if (
        !absolute &&
        parent.flex &&
        side !== main &&
        (self === "stretch" || ((self === undefined || self === "auto") && parent.stretch))
      )
        p[side] = "fill";
      else if (
        !absolute &&
        !parent.flex &&
        parent.layout === "column" &&
        side === "w" &&
        block &&
        !/nowrap|pre$/.test(get("white-space")?.value ?? "")
      )
        p[side] = parent.root ? "hug" : "fill";
      else if (!isText || side === "w" || side === "h") p[side] = "hug";
      if (v && p[side] === "hug" && !/^(auto|fit-content|max-content)$/.test(v.value.trim()))
        warn(`${side === "w" ? "width" : "height"}: ${v.value.slice(0, 40)} is not read; it hugs`);
    }
    for (const [k, css] of [
      ["minW", "min-width"],
      ["maxW", "max-width"],
      ["minH", "min-height"],
      ["maxH", "max-height"],
    ] as const) {
      const v = len(css);
      if (v !== undefined && v > 0) p[k] = round(v);
    }
    if (absolute) {
      const [x, y] = [len("left"), len("top")];
      if (x === undefined || y === undefined)
        warn(
          `"${nameOf(el, el.tag).slice(0, 40)}" is placed by right, bottom or a calc(); only left and top in px are read`,
        );
      p.x = round(x ?? 0);
      p.y = round(y ?? 0);
      if (parent.layout !== "none") p.absolute = true;
    }
    const opacity = get("opacity")?.value;
    if (opacity !== undefined) {
      const o = opacity.endsWith("%") ? Number.parseFloat(opacity) / 100 : Number(opacity);
      if (Number.isFinite(o)) p.opacity = Math.max(0, Math.min(1, o));
    }
    const rotate = get("rotate")?.value ?? /rotate\(([^()]*)\)/.exec(get("transform")?.value ?? "")?.[1];
    if (rotate) {
      const m = /^(-?[\d.]+)(deg|turn|rad)?$/.exec(rotate.trim());
      if (m) p.rotation = round(Number(m[1]) * (m[2] === "turn" ? 360 : m[2] === "rad" ? 180 / Math.PI : 1));
    }
    const blend = get("mix-blend-mode")?.value;
    if (blend && blend !== "normal") p.blend = blend;
    if (get("display")?.value === "none" || get("visibility")?.value === "hidden") p.visible = false;
    if (Object.keys(binds).length) p.bind = binds;
    return p;
  };

  /** A frame's own looks and auto layout. */
  const frameProps = (
    style: Map<string, string>,
    textSize: number,
    children: MNode[],
    layoutOf: (c: MElement) => boolean,
  ) => {
    const p: Record<string, unknown> = {};
    const binds: Record<string, string> = {};
    const get = (k: string) => {
      const v = style.get(k);
      return v === undefined ? undefined : resolve(style, v);
    };
    const display = get("display")?.value ?? "";
    const flex = /flex/.test(display);
    const els = children.filter((c): c is MElement => typeof c !== "string");
    const allAbsolute = !flex && els.length > 0 && els.every(layoutOf);
    const layout = flex
      ? /column/.test(get("flex-direction")?.value ?? "")
        ? "column"
        : "row"
      : allAbsolute
        ? "none"
        : "column";
    if (/grid/.test(display)) warn("a grid is imported as a column");
    p.layout = layout;
    // a border is inside the box in CSS: it takes room as padding does
    const border = (["top", "right", "bottom", "left"] as const).map((s) => {
      const w = get(`border-${s}-width`)?.value ?? get("border-width")?.value;
      return w ? (parseLength(w, textSize) ?? 0) : 0;
    });
    const pad = (["top", "right", "bottom", "left"] as const).map((s, i) => {
      const v = get(`padding-${s}`) ?? sidesOf(get("padding"), i);
      if (!v) return 0;
      const n = parseLength(v.value, textSize) ?? 0;
      if (v.bind) binds[`padding[${i}]`] = v.bind;
      return round(Math.max(0, n));
    });
    const padding = pad.map((v, i) => round(v + (border[i] ?? 0)));
    if (padding.some((v) => v > 0)) p.padding = padding;
    if (layout !== "none") {
      const g = get(layout === "row" ? "column-gap" : "row-gap") ?? get("gap");
      const first = g
        ? splitTop(g.value, " ")[layout === "row" && splitTop(g.value, " ").length > 1 ? 1 : 0]
        : undefined;
      const gv = first ? parseLength(first, textSize) : undefined;
      if (gv) p.gap = round(gv);
      if (g?.bind && gv !== undefined) binds.gap = g.bind;
      if (flex) {
        const j = get("justify-content")?.value;
        const main =
          j === "center"
            ? "center"
            : j === "flex-end" || j === "end"
              ? "end"
              : j === "space-between"
                ? "space-between"
                : undefined;
        if (main) p.mainAlign = main;
        else if (j && !/^(flex-start|start|normal|left)$/.test(j))
          warn(`justify-content: ${j.slice(0, 40)} is imported as start`);
        const a = get("align-items")?.value;
        const cross =
          a === "center"
            ? "center"
            : a === "flex-end" || a === "end"
              ? "end"
              : a === "baseline"
                ? "baseline"
                : undefined;
        if (cross) p.crossAlign = cross;
        if (get("flex-wrap")?.value === "wrap") p.wrap = true;
      }
    }
    const bg = get("background-color") ?? get("background");
    const fills: unknown[] = [];
    if (bg && bg.value !== "transparent" && bg.value !== "none") {
      const c = parseColor(bg.value);
      if (c) {
        fills.push({ kind: "solid", color: c });
        if (bg.bind) binds["fills[0].color"] = bg.bind;
      } else {
        const g = gradient(bg.value);
        if (g) fills.push(g);
        else warn(`background: ${bg.value.slice(0, 60)} is not read`);
      }
    }
    const image = get("background-image")?.value;
    if (image && image !== "none") {
      const read = splitTop(image, ",").map(gradient);
      if (read.every(Boolean) && read.length) fills.push(...read.toReversed());
      else warn(`background-image: ${image.slice(0, 60)} is not read`);
    }
    if (fills.length) p.fills = fills;
    const radius = get("border-radius");
    if (radius) {
      const first = splitTop(radius.value, " ")[0] ?? "";
      const r = first.endsWith("%")
        ? Number.parseFloat(first) >= 50
          ? 9999
          : undefined
        : parseLength(first, textSize);
      if (r !== undefined) {
        p.radius = round(Math.min(r, 9999));
        if (radius.bind) binds.radius = radius.bind;
      } else warn(`border-radius: ${radius.value.slice(0, 40)} is not read`);
      if (splitTop(radius.value, " ").length > 1)
        warn("a border-radius per corner is imported as one radius");
    }
    const strokes: { color: string; bind?: string | undefined } | undefined = (() => {
      const oc = get("outline-color");
      const ow = get("outline-width");
      const os = get("outline-style")?.value;
      if (ow && os !== "none") {
        const w = parseLength(ow.value, textSize);
        const c = oc ? parseColor(oc.value) : "#000000";
        if (w && c) {
          p.strokeWidth = round(w);
          if (os === "dashed") p.strokeDash = [w * 2, w * 2];
          return { color: c, bind: oc?.bind };
        }
      }
      if (border.some((b) => b > 0)) {
        const bc =
          get("border-color") ??
          get("border-top-color") ??
          get("border-bottom-color") ??
          get("border-left-color") ??
          get("border-right-color");
        const c = bc ? parseColor(bc.value) : "#000000";
        if (c) {
          p.strokeWidths = border.map(round);
          return { color: c, bind: bc?.bind };
        }
      }
      return;
    })();
    const shadow = get("box-shadow")?.value;
    let insetSides: number[] | undefined;
    let insetColor: string | undefined;
    if (shadow) {
      const list = parseShadows(shadow, textSize);
      if (!list) warn(`box-shadow: ${shadow.slice(0, 60)} is not read`);
      else {
        const drops = list.filter((s) => !s.inset);
        if (drops.length)
          p.shadows = drops.map((s) => ({
            x: round(s.x),
            y: round(s.y),
            blur: round(Math.max(0, s.blur)),
            color: s.color,
          }));
        if (drops.some((s) => s.spread)) warn("a shadow's spread is not imported");
        // codegen's strokes per side are inset shadows of one side each
        for (const s of list.filter((x) => x.inset)) {
          if (s.blur || s.spread || (s.x && s.y)) {
            warn("an inset shadow is not imported");
            continue;
          }
          insetSides ??= [0, 0, 0, 0];
          if (s.y > 0) insetSides[0] = s.y;
          if (s.x < 0) insetSides[1] = -s.x;
          if (s.y < 0) insetSides[2] = -s.y;
          if (s.x > 0) insetSides[3] = s.x;
          insetColor = s.color;
        }
      }
    }
    if (strokes) {
      p.strokes = [{ kind: "solid", color: strokes.color }];
      if (strokes.bind) binds["strokes[0].color"] = strokes.bind;
    } else if (insetSides && insetColor) {
      p.strokes = [{ kind: "solid", color: insetColor }];
      p.strokeWidths = insetSides.map(round);
    }
    if (/hidden|clip/.test(get("overflow")?.value ?? "")) p.clip = true;
    const blur = /blur\(([^()]*)\)/.exec(get("filter")?.value ?? "")?.[1];
    if (blur) {
      const b = parseLength(blur, textSize);
      if (b !== undefined) p.blur = round(b * 2);
    }
    if (get("clip-path")) warn("clip-path is not imported");
    if (Object.keys(binds).length) p.bind = binds;
    return p;
  };

  // --- the walk: an explicit stack of elements still to write, each with its parent's ref and layout ----------
  type Job = {
    el: MElement;
    at: unknown;
    parentText: TextStyle;
    parent: { layout: "row" | "column" | "none"; stretch: boolean; flex: boolean; root: boolean };
    ref?: string;
  };
  const jobs: Job[] = [
    {
      el: top,
      at: opts.at,
      parentText: base,
      parent: {
        layout: opts.parentLayout ?? "none",
        stretch: false,
        flex: opts.parentLayout === "row" || opts.parentLayout === "column",
        root: true,
      },
      ...(opts.ref ? { ref: opts.ref } : {}),
    },
  ];
  for (let next = 0; next < jobs.length; next++) {
    const job = jobs[next] as Job;
    const { el } = job;
    if (SKIP.has(el.tag)) {
      if (!SILENT.has(el.tag)) warn(`<${el.tag}> is not drawn; it was left out`);
      continue;
    }
    if (/^[A-Z]/.test(el.tag) || el.tag.includes("."))
      warn(
        `<${el.tag.slice(0, 40)}> is a component the import cannot see inside; it is read as a frame of its children`,
      );
    const style = declsOf(el);
    // Klein's export draws a box's strokes CSS cannot draw as an svg over the whole box, which holds no layer
    const edges = ["top", "right", "bottom", "left"].every((k) => /^0(px)?$/.test(style.get(k) ?? ""));
    if (
      el.tag === "svg" &&
      edges &&
      style.get("position") === "absolute" &&
      style.get("pointer-events") === "none"
    ) {
      warn("an <svg> laid over its whole box draws that box's strokes; they are not read");
      continue;
    }
    const text = textOf(style, job.parentText, el.tag);
    if (el.tag === "a") text.link = linkOf(el, warn);
    const block = isBlockTag(el.tag) && !/inline/.test(style.get("display") ?? "");
    const ref = job.ref;
    if (textual(el, style)) {
      const segments = flatten(el.children, text, declsOf, textOf, warn);
      const size = placeProps(el, style, job.parent, true, block, text.size);
      emitText(segments, text, job.at, size, nameOf(el, "") || undefined, ref);
      continue;
    }
    const placeholder = PLACEHOLDER.has(el.tag);
    if (placeholder)
      warn(
        `<${el.tag}> is imported as an empty frame of its size; ${el.tag === "img" ? "the image is not fetched" : "its content is not read"}`,
      );
    const isAbs = (c: MElement) => /absolute|fixed/.test(declsOf(c).get("position") ?? "");
    const look = frameProps(style, text.size, placeholder ? [] : el.children, isAbs);
    const place = placeProps(el, style, job.parent, false, block, text.size);
    const props: Record<string, unknown> = { ...look, ...place };
    if (look.bind || place.bind) props.bind = { ...(look.bind as object), ...(place.bind as object) };
    const me = emit("frame", nameOf(el, el.tag || "frame"), job.at, props, ref);
    if (placeholder) continue;
    const layout = props.layout as "row" | "column" | "none";
    const flex = /flex/.test(style.get("display") ?? "");
    const align = style.get("align-items");
    const childParent = {
      layout,
      flex,
      stretch: flex && (align === undefined || align === "stretch" || align === "normal"),
      root: false,
    };
    // runs of text and plain inline elements between blocks are anonymous texts
    let run: MNode[] = [];
    const flush = () => {
      if (!run.some((r) => (typeof r === "string" ? r.trim() : true))) {
        run = [];
        return;
      }
      const segments = flatten(run, text, declsOf, textOf, warn);
      emitText(
        segments,
        text,
        { parent: me },
        flex ? { w: "hug" } : { w: layout === "column" ? "fill" : "hug" },
        undefined,
      );
      run = [];
    };
    for (const c of el.children) {
      // in a block, inline content flows into one text; in a flex box each element is an item of its own
      const inline =
        typeof c === "string" || (!flex && (c.tag === "br" || (INLINE.has(c.tag) && textual(c, declsOf(c)))));
      if (inline) {
        if (typeof c === "string" || c.tag !== "br" || !flex) run.push(c);
        continue;
      }
      flush();
      jobs.push({ el: c, at: { parent: me }, parentText: text, parent: childParent });
    }
    flush();
  }
  return { ops };
}

/** An `<a>`'s link, if it is an https:, http: or mailto: one. */
function linkOf(el: MElement, warn: (m: string) => void): string | undefined {
  const href = el.attrs.get("href");
  if (href && href.length <= 2000 && /^(https?:|mailto:)[^\s"<>`\\]*$/.test(href)) return href;
  if (href) warn(`the link "${href.slice(0, 40)}" is not an https:, http: or mailto: link; left out`);
  return;
}

/** The text pieces of inline content, each in its own style; `<br>` is a line break. */
function flatten(
  nodes: MNode[],
  base: TextStyle,
  declsOf: (el: MElement) => Map<string, string>,
  textOf: (s: Map<string, string>, p: TextStyle, tag: string) => TextStyle,
  warn: (m: string) => void,
): { text: string; style: TextStyle; br?: boolean }[] {
  const out: { text: string; style: TextStyle; br?: boolean }[] = [];
  const work: { n: MNode; style: TextStyle }[] = nodes.map((n) => ({ n, style: base })).reverse();
  while (work.length) {
    const { n, style } = work.pop() as { n: MNode; style: TextStyle };
    if (typeof n === "string") {
      out.push({ text: n, style });
      continue;
    }
    if (n.tag === "br") {
      out.push({ text: "\n", style, br: true });
      continue;
    }
    const s = textOf(declsOf(n), style, n.tag);
    if (n.tag === "a") s.link = linkOf(n, warn);
    for (const k of [...n.children].reverse()) work.push({ n: k, style: s });
  }
  return out;
}

/** A side of a CSS shorthand of one to four values (top, right, bottom, left). */
function sidesOf(
  v: { value: string; bind?: string } | undefined,
  i: number,
): { value: string; bind?: string } | undefined {
  if (!v) return;
  const parts = splitTop(v.value, " ");
  const pick = [
    [0, 0, 0, 0],
    [0, 1, 0, 1],
    [0, 1, 2, 1],
    [0, 1, 2, 3],
  ][parts.length - 1]?.[i];
  if (pick === undefined) return;
  return { value: parts[pick] as string, ...(v.bind && parts.length === 1 ? { bind: v.bind } : {}) };
}

/** Sets a declaration, expanding the shorthands import reads by their parts. */
function setDecl(out: Map<string, string>, p: string, v: string) {
  if (p === "padding") for (const s of ["top", "right", "bottom", "left"]) out.delete(`padding-${s}`);
  if (p === "border") {
    const parts = splitTop(v, " ");
    const w = parts.find((x) => parseLength(x) !== undefined);
    const c = parts.find((x) => parseColor(x) !== undefined);
    if (w) out.set("border-width", w);
    if (c) out.set("border-color", c);
    for (const s of ["top", "right", "bottom", "left"]) out.delete(`border-${s}-width`);
    return;
  }
  if (p === "border-width")
    for (const s of ["top", "right", "bottom", "left"]) out.delete(`border-${s}-width`);
  if (p === "outline") {
    const parts = splitTop(v, " ");
    const w = parts.find((x) => parseLength(x) !== undefined);
    const c = parts.find((x) => parseColor(x) !== undefined);
    const s = parts.find((x) => /^(solid|dashed|dotted|none)$/.test(x));
    if (w) out.set("outline-width", w);
    if (c) out.set("outline-color", c);
    out.set("outline-style", s ?? "solid");
    return;
  }
  if (p === "flex-flow") {
    for (const x of splitTop(v, " ")) out.set(/wrap/.test(x) ? "flex-wrap" : "flex-direction", x);
    return;
  }
  out.set(p, v);
}

/** A linear gradient as a Klein paint in the unit box; undefined for anything else. */
function gradient(v: string): Record<string, unknown> | undefined {
  const m = /^linear-gradient\((.*)\)$/.exec(v.trim());
  if (!m) return;
  const parts = splitTop(m[1] as string, ",");
  let angle = 180;
  const head = parts[0] ?? "";
  if (/^-?[\d.]+deg$/.test(head)) {
    angle = Number.parseFloat(head);
    parts.shift();
  } else if (/^to /.test(head)) {
    angle = { "to top": 0, "to right": 90, "to bottom": 180, "to left": 270 }[head] ?? 180;
    parts.shift();
  }
  const stops = parts.map((s, i) => {
    const [c = "", at] = splitTop(s, " ");
    const color = parseColor(c);
    const pos = at?.endsWith("%") ? Number.parseFloat(at) / 100 : i / Math.max(1, parts.length - 1);
    return color && Number.isFinite(pos) ? { at: Math.max(0, Math.min(1, pos)), color } : undefined;
  });
  if (stops.length < 2 || !stops.every(Boolean)) return;
  const rad = (angle * Math.PI) / 180;
  const [dx, dy] = [Math.sin(rad) / 2, -Math.cos(rad) / 2];
  return {
    kind: "linear",
    from: [round(0.5 - dx), round(0.5 - dy)],
    to: [round(0.5 + dx), round(0.5 + dy)],
    stops,
  };
}

const round = (n: number) => Math.round(n * 100) / 100;
/** A family's CSS name as codegen writes it: `Hanken Grotesk` → `hanken-grotesk`. */
const words = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .toLowerCase()
    .split(" ")
    .filter(Boolean)
    .join("-");
