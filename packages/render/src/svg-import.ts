// SVG in: a bounded XML tokenizer (no DOCTYPE, no entities but the five predefined and numeric ones, nothing
// fetched or opened) and a translator from the documented subset to Klein layers. The tokenizer needs no CanvasKit,
// so the host can check a file before it keeps it.

/** At most this many bytes of SVG: the asset store's cap. */
export const MAX_SVG_BYTES = 4 * 2 ** 20;
export const MAX_SVG_ELEMENTS = 10_000;
export const MAX_SVG_DEPTH = 64;
/** One attribute value, and all path data and point lists together. */
export const MAX_SVG_ATTR = 2 ** 20;
export const MAX_SVG_PATH_DATA = 2 * 2 ** 20;

export type XmlEl = { name: string; attrs: Map<string, string>; children: (XmlEl | string)[] };

/** Why a file is not read: a plain message, never a stack of parser state. */
export class SvgRefused extends Error {}
const refuse = (why: string): never => {
  throw new SvgRefused(why);
};

const NAME_START = /[A-Za-z_:]/;
const isNameChar = (c: string) => /[A-Za-z0-9_:.-]/.test(c);
const isSpace = (c: string | undefined) => c === " " || c === "\t" || c === "\n" || c === "\r";
const PREDEFINED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** Text with its character and entity references replaced; any other entity is refused. */
function decode(s: string): string {
  if (!s.includes("&")) return s;
  let out = "";
  let i = 0;
  while (i < s.length) {
    const amp = s.indexOf("&", i);
    if (amp < 0) break;
    out += s.slice(i, amp);
    const semi = s.indexOf(";", amp);
    if (semi < 0 || semi - amp > 12) refuse("a bare & in text or an attribute");
    const ref = s.slice(amp + 1, semi);
    let ch: string | undefined;
    if (ref.startsWith("#x") || ref.startsWith("#X")) ch = codePoint(Number.parseInt(ref.slice(2), 16), ref);
    else if (ref.startsWith("#")) ch = codePoint(Number.parseInt(ref.slice(1), 10), ref);
    else ch = Object.hasOwn(PREDEFINED, ref) ? PREDEFINED[ref] : undefined;
    if (ch === undefined)
      refuse(`the entity &${ref.slice(0, 12)}; is not one of XML's five; entities are not read`);
    out += ch;
    i = semi + 1;
  }
  return out + s.slice(i);
}
const codePoint = (n: number, ref: string) => {
  if (!Number.isInteger(n) || n < 1 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff))
    refuse(`&${ref}; is not a character`);
  return String.fromCodePoint(n);
};

/**
 * The element tree of an SVG document. Throws SvgRefused for anything past the caps, a DOCTYPE or an entity
 * declaration, a reference to an entity other than the predefined five, or malformed markup. Each character is
 * looked at a bounded number of times: no regular expression runs over more than one character of the input.
 */
export function parseXml(text: string): XmlEl {
  if (text.length > MAX_SVG_BYTES) refuse(`larger than ${MAX_SVG_BYTES / 2 ** 20} MiB`);
  const n = text.length;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const stack: XmlEl[] = [];
  let root: XmlEl | undefined;
  let elements = 0;
  let pathData = 0;
  const skipTo = (end: string, what: string) => {
    const at = text.indexOf(end, i);
    if (at < 0) refuse(`an unclosed ${what}`);
    i = at + end.length;
  };
  const readName = () => {
    const start = i;
    if (!NAME_START.test(text[i] ?? "")) refuse("malformed markup: expected a name");
    while (i < n && isNameChar(text[i] as string)) i++;
    return text.slice(start, i);
  };
  const skipSpace = () => {
    while (isSpace(text[i])) i++;
  };

  while (i < n) {
    const lt = text.indexOf("<", i);
    const end = lt < 0 ? n : lt;
    if (end > i) {
      const raw = text.slice(i, end);
      const top = stack.at(-1);
      if (top) top.children.push(decode(raw));
      else if (raw.trim()) refuse("text outside the <svg> element");
      i = end;
      continue;
    }
    // at a "<"
    if (text.startsWith("<!--", i)) skipTo("-->", "comment");
    else if (text.startsWith("<![CDATA[", i)) {
      const start = i + 9;
      skipTo("]]>", "CDATA section");
      const top = stack.at(-1);
      if (!top) refuse("text outside the <svg> element");
      else top.children.push(text.slice(start, i - 3));
    } else if (text.startsWith("<!", i))
      refuse("declares a DOCTYPE or entities; SVG with declarations is not read");
    else if (text.startsWith("<?", i)) skipTo("?>", "processing instruction");
    else if (text.startsWith("</", i)) {
      i += 2;
      const name = readName();
      skipSpace();
      if (text[i] !== ">") refuse(`malformed markup at </${name}`);
      i++;
      const open = stack.pop();
      if (!open || open.name !== name) refuse(`</${name}> closes nothing open`);
      if (!stack.length) break;
    } else {
      i++;
      const name = readName();
      if (root && !stack.length) refuse("more than one root element");
      if (++elements > MAX_SVG_ELEMENTS) refuse(`more than ${MAX_SVG_ELEMENTS} elements`);
      if (stack.length >= MAX_SVG_DEPTH) refuse(`nested more than ${MAX_SVG_DEPTH} deep`);
      const el: XmlEl = { name, attrs: new Map(), children: [] };
      for (;;) {
        const before = i;
        skipSpace();
        const c = text[i];
        if (c === undefined) refuse(`an unclosed <${name}>`);
        if (c === ">" || c === "/") break;
        if (i === before) refuse(`malformed markup in <${name}>`);
        const key = readName();
        skipSpace();
        if (text[i] !== "=") refuse(`malformed attribute ${key} in <${name}>`);
        i++;
        skipSpace();
        const q = text[i];
        if (q !== '"' && q !== "'") refuse(`attribute ${key} in <${name}> is not quoted`);
        const close = text.indexOf(q as string, i + 1);
        if (close < 0) refuse(`attribute ${key} in <${name}> is not closed`);
        const raw = text.slice(i + 1, close);
        if (raw.length > MAX_SVG_ATTR) refuse(`attribute ${key} is longer than ${MAX_SVG_ATTR} characters`);
        if (raw.includes("<")) refuse(`attribute ${key} in <${name}> holds a <`);
        if (key === "d" || key === "points") {
          pathData += raw.length;
          if (pathData > MAX_SVG_PATH_DATA) refuse(`more than ${MAX_SVG_PATH_DATA} characters of path data`);
        }
        if (el.attrs.has(key)) refuse(`attribute ${key} repeats in <${name}>`);
        el.attrs.set(key, decode(raw));
        i = close + 1;
      }
      const top = stack.at(-1);
      if (top) top.children.push(el);
      else root = el;
      if (text[i] === "/") {
        if (text[i + 1] !== ">") refuse(`malformed markup in <${name}>`);
        i += 2;
        if (!stack.length) break;
      } else {
        i++;
        stack.push(el);
      }
    }
  }
  if (stack.length) refuse(`an unclosed <${stack.at(-1)?.name}>`);
  if (!root) refuse("no <svg> element");
  // after the root: only comments, processing instructions and space
  for (; i < n; ) {
    skipSpace();
    if (i >= n) break;
    if (text.startsWith("<!--", i)) skipTo("-->", "comment");
    else if (text.startsWith("<?", i)) skipTo("?>", "processing instruction");
    else if (text.startsWith("<!", i))
      refuse("declares a DOCTYPE or entities; SVG with declarations is not read");
    else refuse("content after the root element");
  }
  if ((root as XmlEl).name !== "svg") refuse(`the root element is <${(root as XmlEl).name}>, not <svg>`);
  return root as XmlEl;
}
