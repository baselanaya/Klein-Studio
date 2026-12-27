import {
  BACK,
  type Doc,
  type Env,
  type Id,
  type Link,
  linkedFrames,
  linkMotion,
  resolveDoc,
} from "@klein/core";
import { cssRules } from "./css.ts";
import { type CodeFile, generate, type Options } from "./index.ts";
import { type MElement, type MNode, parseMarkup } from "./markup.ts";
import { motionCss, motionOf, motionScript, sceneMotion } from "./motion.ts";

/** JSX attribute names that are spelt otherwise in HTML. */
const HTML_NAMES: Record<string, string> = {
  class: "class",
  strokeLinecap: "stroke-linecap",
  strokeLinejoin: "stroke-linejoin",
  strokeDasharray: "stroke-dasharray",
  fillRule: "fill-rule",
  stopColor: "stop-color",
  stopOpacity: "stop-opacity",
  clipPath: "clip-path",
  strokeWidth: "stroke-width",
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

/** The screens of a prototype, stacked in one grid cell so the box is the largest screen's; a move is clipped to it. */
const SCREENS_CSS = `.klein-screens { display: grid; width: max-content; overflow: hidden; }
.klein-screens > [data-screen] { grid-area: 1 / 1; }
[data-link] { cursor: pointer; }`;
/** Plays a link's keyframes (core's linkMotion, as the editor's Present mode does). */
const PROTOTYPE_JS = `// Klein prototype: an element with data-link shows another screen, coming in as the design says.
const screens = new Map([...document.querySelectorAll("[data-screen]")].map((s) => [s.dataset.screen, s]));
let current = document.querySelector("[data-screen]:not([hidden])");
let moving = false;
const before = []; // the screens shown before, for a link to "back"
function go(link) {
  const back = link.to === "back";
  const next = back ? before.at(-1) : screens.get(link.to);
  if (!next || next === current || moving) return;
  if (back) before.pop();
  else before.push(current);
  const from = current;
  current = next;
  next.hidden = false;
  next.style.zIndex = "1";
  from.style.zIndex = "0";
  const done = () => {
    from.hidden = true;
    for (const s of [from, next]) for (const a of s.getAnimations()) a.cancel();
    moving = false;
  };
  if (!link.duration) return done();
  moving = true;
  const timing = { duration: link.duration, easing: link.easing, fill: "both" };
  if (link.out) from.animate(link.out, timing);
  next.animate(link.in, timing).finished.then(done, done);
}
for (const el of document.querySelectorAll("[data-link]")) {
  const link = JSON.parse(el.dataset.link);
  el.addEventListener(link.on === "hover" ? "mouseenter" : "click", (e) => {
    e.stopPropagation();
    go(link);
  });
}
`;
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
  // a prototype: the frame and every frame its links reach, one screen each, stacked; the first shown
  const screens = linkedFrames(doc, target);
  const prototype = screens.length > 1;
  const motion = opts.motion && opts.motion !== "none" ? opts.motion : undefined;
  if (motion === "framer-motion")
    throw new Error("framer-motion is React: export react, or html with css or waapi");
  // each screen's motion: a scene's own blocks, or a frame's load motion (motionOf); a screen plays it when shown
  const warn = (w: string) => opts.warnings?.push(w);
  const motions = motion
    ? screens.flatMap((id) => {
        if (doc.nodes.get(id)?.kind === "scene") return [sceneMotion(doc, id, warn, motion)];
        const from = motionOf(doc, id);
        return from ? [sceneMotion(doc, from, warn, motion, id)] : [];
      })
    : [];
  if (motion && !motions.length)
    warn(`no scene's blocks move a layer of "${doc.nodes.get(target)?.name}": it is written still`);
  const traced = opts.trace || motions.length > 0; // the motion finds its layers by data-klein
  const classes: string[] = [];
  const lines: string[] = [];
  const assets = new Map<string, CodeFile>(); // the font files of every screen
  const themes = new Set<string>(); // each screen's theme holds the variables and fonts it uses
  for (const [i, frame] of screens.entries()) {
    // the motion is written here, per screen, so a screen's own export does not add it again
    const files = generate(doc, frame, env, {
      ...opts,
      expand: true,
      trace: traced || prototype,
      motion: "none" as const,
    });
    for (const f of files) if (f.asset !== undefined || f.bundled !== undefined) assets.set(f.path, f);
    themes.add(files.find((f) => f.path === "theme.css")?.text ?? "");
    const screen = files.find((f) => f.path.endsWith(".tsx") && !f.path.includes("/")) as CodeFile;
    const parsed = parseMarkup(screen.text, "jsx", () => {}, OWN);
    if ("problem" in parsed) throw new Error(`html export: ${parsed.problem}`);
    if (prototype) lines.push(`\n  <section data-screen="${frame}"${i ? " hidden" : ""}>`);
    for (const root of parsed.roots) write(root, prototype ? 2 : 1);
    if (prototype) lines.push("\n  </section>");
  }
  const themeCss = [...themes].join("\n");

  function write(node: MNode, depth: number) {
    if (typeof node === "string") {
      lines.push(escapeText(node));
      return;
    }
    // an element of a linked node plays the link; the trace that found it stays only if it was asked for
    const linked = prototype
      ? (resolveDoc(doc).nodes.get(node.attrs.get("data-klein") as Id)?.props.link as Link | undefined)
      : undefined;
    const attrs = [
      ...node.attrs,
      ...(linked && (linked.to === BACK || screens.includes(linked.to as Id))
        ? [["data-link", JSON.stringify(linkMotion(linked))] as const]
        : []),
    ]
      .filter(([k]) => /^[A-Za-z][A-Za-z0-9-]*$/.test(k) && (k !== "data-klein" || traced))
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
  }

  const theme = new Set([...themeCss.matchAll(/--color-([a-z0-9-]+):/g)].map((m) => m[1] as string));
  const { css, unknown } = cssRules(classes, theme);
  for (const u of unknown.slice(0, 10))
    opts.warnings?.push(`the class "${u}" has no CSS rule; it is left out`);
  const variables = themeCss
    .split("\n")
    .filter((l) => !l.startsWith("@import"))
    .join("\n")
    .replaceAll("@theme {", ":root {")
    .trim();
  const title = escapeText(doc.nodes.get(target)?.name ?? "Klein");
  const moving = motions.length > 0;
  // a hidden screen's CSS animations start when it is shown; its @property rules are said once
  const said = new Set<string>();
  const motionStyles = motions
    .flatMap((m) => motionCss(m).split("\n"))
    .filter((l) => !l.startsWith("@property") || (!said.has(l) && !!said.add(l)))
    .join("\n");
  const motionScripts = motions.map((m) => `{\n${motionScript(m)}}`).join("\n");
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
<body>${moving && motion === "waapi" ? `\n<script src="motion.js" defer></script>` : ""}${prototype ? `\n<main class="klein-screens">${lines.join("")}\n</main>\n<script src="prototype.js"></script>` : lines.join("")}
</body>
</html>
`,
    },
    {
      path: "styles.css",
      text: `${RESET}\n\n${variables}\n\n${css}\n${prototype ? `\n${SCREENS_CSS}\n` : ""}${moving && motion === "css" ? `\n${motionStyles}\n` : ""}`,
    },
    ...(moving && motion === "waapi" ? [{ path: "motion.js", text: motionScripts }] : []),
    ...(prototype ? [{ path: "prototype.js", text: PROTOTYPE_JS }] : []),
    // the document's font files codegen may copy, named by the @font-face rules in styles.css
    ...assets.values(),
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
