import type { Doc, Env, Id } from "@klein/core";
import { cssRules } from "./css.ts";
import { type CodeFile, generate, type Options } from "./index.ts";
import { type MElement, type MNode, parseMarkup } from "./markup.ts";

/** JSX attribute names that are spelt otherwise in HTML. */
const HTML_NAMES: Record<string, string> = {
  class: "class",
  strokeLinecap: "stroke-linecap",
  strokeLinejoin: "stroke-linejoin",
  strokeDasharray: "stroke-dasharray",
  fillRule: "fill-rule",
};
const VOID = new Set(["img", "br", "hr", "input"]);
/** Codegen's own output is read back: as big as a document can be, and no deeper than one. */
const OWN = { bytes: 256 * 1024 * 1024, elements: 200_000, depth: 256, attributes: 64 };

/** The parts of Tailwind's reset that the exported classes rely on. */
const RESET = `*, ::before, ::after { box-sizing: border-box; margin: 0; padding: 0; border: 0 solid; }
html { line-height: 1.5; -webkit-text-size-adjust: 100%; }
h1, h2, h3, h4, h5, h6 { font-size: inherit; font-weight: inherit; }
a { color: inherit; text-decoration: inherit; }
button { font: inherit; color: inherit; letter-spacing: inherit; background-color: transparent; border-radius: 0; }
img, svg, video { display: block; vertical-align: middle; }
img, video { max-width: 100%; height: auto; }`;

const escapeText = (s: string) =>
  s.replace(/[&<>]/g, (c) => (c === "&" ? "&amp;" : c === "<" ? "&lt;" : "&gt;"));
const escapeAttr = (s: string) => escapeText(s).replace(/"/g, "&quot;");

/**
 * A frame as plain HTML and CSS, no build step: index.html and styles.css. Codegen writes the frame with its
 * instances drawn as their layers (HTML has no components); the classes it writes become real CSS rules from the
 * class table, with the theme's variables on :root and one block per mode, breakpoints as media queries and
 * states as :hover, :active and :focus-visible. A document font whose licence allows it is copied beside the CSS, as
 * React export copies it. Every document string is escaped.
 */
export function generateHtml(doc: Doc, target: Id, env: Env, opts: Options = {}): CodeFile[] {
  const files = generate(doc, target, env, { ...opts, expand: true });
  const screen = files.find((f) => f.path.endsWith(".tsx") && !f.path.includes("/")) as CodeFile;
  const themeCss = files.find((f) => f.path === "theme.css")?.text ?? "";
  const parsed = parseMarkup(screen.text, "jsx", () => {}, OWN);
  if ("problem" in parsed) throw new Error(`html export: ${parsed.problem}`);
  const classes: string[] = [];
  const lines: string[] = [];
  const write = (node: MNode, depth: number) => {
    if (typeof node === "string") {
      lines.push(escapeText(node));
      return;
    }
    const attrs = [...node.attrs]
      .filter(([k]) => /^[A-Za-z][A-Za-z0-9-]*$/.test(k))
      .map(([k, v]) => {
        if (k === "class") classes.push(...v.split(/\s+/).filter(Boolean));
        const name = HTML_NAMES[k] ?? k;
        return v === "" && k === "disabled" ? ` ${name}` : ` ${name}="${escapeAttr(v)}"`;
      })
      .join("");
    const pad = "  ".repeat(depth);
    const open = `<${node.tag}${attrs}>`;
    if (VOID.has(node.tag)) {
      lines.push(`\n${pad}${open}`);
      return;
    }
    // whitespace only between elements: inside a text, a space would show
    const blocks =
      node.children.length > 0 && node.children.every((c) => typeof c !== "string" && !isText(c));
    lines.push(`\n${pad}${open}`);
    for (const c of node.children) {
      if (blocks) write(c, depth + 1);
      else lines.push(inline(c, classes));
    }
    lines.push(blocks ? `\n${pad}</${node.tag}>` : `</${node.tag}>`);
  };
  for (const root of parsed.roots) write(root, 1);

  const theme = new Set([...themeCss.matchAll(/--color-([a-z0-9-]+):/g)].map((m) => m[1] as string));
  const { css, unknown } = cssRules(classes, theme);
  for (const u of unknown.slice(0, 10))
    opts.warnings?.push(`the class "${u}" has no CSS rule; it is left out`);
  const variables = themeCss
    .split("\n")
    .filter((l) => !l.startsWith("@import"))
    .join("\n")
    .replace("@theme {", ":root {")
    .trim();
  const title = escapeText(doc.nodes.get(target)?.name ?? "Klein");
  return [
    {
      path: "index.html",
      text: `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <link rel="stylesheet" href="styles.css">
</head>
<body>${lines.join("")}
</body>
</html>
`,
    },
    { path: "styles.css", text: `${RESET}\n\n${variables}\n\n${css}\n` },
    // the document's font files codegen may copy, named by the @font-face rules in styles.css
    ...files.filter((f) => f.asset !== undefined),
  ];
}

const TEXT_TAGS = new Set(["p", "span", "h1", "h2", "a"]);
const isText = (el: MElement) => TEXT_TAGS.has(el.tag);

/** An element and what is inside it on one line, as a text's runs are. */
function inline(node: MNode, classes: string[]): string {
  if (typeof node === "string") return escapeText(node);
  let attrs = "";
  for (const [k, v] of node.attrs) {
    if (!/^[A-Za-z][A-Za-z0-9-]*$/.test(k)) continue;
    if (k === "class") classes.push(...v.split(/\s+/).filter(Boolean));
    attrs += ` ${HTML_NAMES[k] ?? k}="${escapeAttr(v)}"`;
  }
  if (VOID.has(node.tag)) return `<${node.tag}${attrs}>`;
  return `<${node.tag}${attrs}>${node.children.map((c) => inline(c, classes)).join("")}</${node.tag}>`;
}
