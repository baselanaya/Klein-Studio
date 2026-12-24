// Writes packages/host/src/icons/lucide.json from an unpacked lucide-static package (ISC; not a dependency):
// per icon its outline as one SVG path in 24 × 24 units (Lucide draws them stroked: width 2, round caps and joins,
// no fill) and its search tags, and the old names of renamed icons (Lucide's aliases) with the icon each is now.
// Lucide's LICENSE is copied beside it by hand (packages/host/src/icons/LICENSE). Run biome format on it after.
//
//   npm pack lucide-static@<version> in an empty folder outside the repository, untar it, then
//   node scripts/make-icons.ts <that folder>/package
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const TAGS = 8; // tags kept per icon: the first ones are the closest synonyms

type Attrs = Record<string, string>;
const num = (n: number) => String(+n.toFixed(3));

/** One SVG element of an icon as path data. */
function toPath(el: string, a: Attrs): string {
  const n = (k: string) => Number(a[k] ?? 0);
  switch (el) {
    case "path": {
      // a leading "m" is absolute only at the start of the whole path; after another element it is relative to
      // that element's end, so pin it to the origin (Skia drops the empty subpath "M0 0" makes)
      const d = (a.d ?? "").trim();
      return d.startsWith("m") ? `M0 0${d}` : d;
    }
    case "line":
      return `M${num(n("x1"))} ${num(n("y1"))}L${num(n("x2"))} ${num(n("y2"))}`;
    case "polyline":
    case "polygon": {
      const p = (a.points ?? "")
        .trim()
        .split(/[\s,]+/)
        .map(Number);
      const pairs = [];
      for (let i = 0; i + 1 < p.length; i += 2)
        pairs.push(`${num(p[i] as number)} ${num(p[i + 1] as number)}`);
      return `M${pairs.join("L")}${el === "polygon" ? "Z" : ""}`;
    }
    case "circle":
    case "ellipse": {
      const [cx, cy] = [n("cx"), n("cy")];
      // a few dots are filled circles of r ≤ 1: stroked at width 2 they cover the same disc
      const [rx, ry] = el === "circle" ? [n("r"), n("r")] : [n("rx"), n("ry")];
      const arc = (dx: number) => `a${num(rx)} ${num(ry)} 0 1 0 ${num(dx)} 0`;
      return `M${num(cx - rx)} ${num(cy)}${arc(2 * rx)}${arc(-2 * rx)}Z`;
    }
    case "rect": {
      const [x, y, w, h] = [n("x"), n("y"), n("width"), n("height")];
      const rx = Math.min(w / 2, a.rx !== undefined ? n("rx") : n("ry"));
      const ry = Math.min(h / 2, a.ry !== undefined ? n("ry") : rx);
      if (!rx || !ry) return `M${num(x)} ${num(y)}h${num(w)}v${num(h)}h${num(-w)}Z`;
      const c = (dx: number, dy: number) => `a${num(rx)} ${num(ry)} 0 0 1 ${num(dx)} ${num(dy)}`;
      return (
        `M${num(x + rx)} ${num(y)}h${num(w - 2 * rx)}${c(rx, ry)}v${num(h - 2 * ry)}${c(-rx, ry)}` +
        `h${num(2 * rx - w)}${c(-rx, -ry)}v${num(2 * ry - h)}${c(rx, -ry)}Z`
      );
    }
    default:
      throw new Error(`unknown element ${el}`);
  }
}

const dir = process.argv[2];
if (!dir) {
  console.error("usage: node scripts/make-icons.ts <lucide-static package folder>");
  process.exit(2);
}
const nodes: Record<string, [string, Attrs][]> = JSON.parse(
  readFileSync(join(dir, "icon-nodes.json"), "utf8"),
);
const tags: Record<string, string[]> = JSON.parse(readFileSync(join(dir, "tags.json"), "utf8"));
const version = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).version;
const icons: Record<string, [string, string]> = {};
for (const name of Object.keys(nodes).sort())
  icons[name] = [
    (nodes[name] ?? []).map(([el, a]) => toPath(el, a)).join(""),
    (tags[name] ?? []).slice(0, TAGS).join(","),
  ];
// an alias has an SVG of its own name, and is exported under its PascalCase name beside the icon it is now
const exported = new Map<string, string>();
for (const line of readFileSync(join(dir, "dist/esm/lucide-static.mjs"), "utf8").split("\n")) {
  const file = line.match(/from '\.\/icons\/([a-z0-9-]+)\.mjs'/)?.[1];
  if (file) for (const [, name] of line.matchAll(/default as (\w+)/g)) exported.set(name as string, file);
}
const pascal = (kebab: string) => kebab.replace(/(?:^|-)(\w)/g, (_, c: string) => c.toUpperCase());
const aliases: Record<string, string> = {};
for (const svg of readdirSync(join(dir, "icons")).sort()) {
  const name = svg.slice(0, -".svg".length);
  if (!svg.endsWith(".svg") || name in nodes) continue;
  const now = exported.get(pascal(name));
  if (!now || !(now in nodes)) throw new Error(`${svg} is no icon, nor an alias of one`);
  aliases[name] = now;
}
const out = "packages/host/src/icons/lucide.json";
writeFileSync(out, `${JSON.stringify({ source: `lucide-static ${version} (ISC)`, icons, aliases })}\n`);
console.log(`${out}: ${Object.keys(icons).length} icons, ${Object.keys(aliases).length} aliases`);
