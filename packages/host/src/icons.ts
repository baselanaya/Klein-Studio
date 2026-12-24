// The Lucide icon set (ISC, notice in icons/LICENSE): `{op:"icon", name, ref?, at, props?}` in klein_apply, and
// the search behind klein://icons?q=, the topic "icons:<word>" and an unknown name's problem. The data is made by
// scripts/make-icons.ts.
import type { Op } from "@klein/core";
import data from "./icons/lucide.json" with { type: "json" };
import { LOWERINGS } from "./lower.ts";

/** Lucide draws in a 24 × 24 box with strokes 2 wide. */
const UNIT = 24;
const STROKE = 2;
/** A query or a name longer than this is cut: they come from an agent. */
export const MAX_QUERY = 64;
const MAX_WORDS = 8;

type Icon = { name: string; d: string; tags: string[] };
/** The old names of each renamed icon (Lucide's aliases): agents learned many of them, so they name it too. */
const aliases = Object.entries(data.aliases);
let all: Icon[] | undefined;
const icons = () =>
  (all ??= Object.entries(data.icons as unknown as Record<string, [string, string]>).map(
    ([name, [d, tags]]) => ({
      name,
      d,
      tags: [
        ...(tags ? tags.split(",") : []),
        ...aliases.filter(([, now]) => now === name).map(([old]) => old),
      ],
    }),
  ));
let byName: Map<string, Icon> | undefined;
function iconNamed(name: string) {
  if (!byName) {
    byName = new Map(icons().map((i) => [i.name, i]));
    for (const [old, now] of aliases) {
      const icon = byName.get(now);
      if (icon) byName.set(old, icon);
    }
  }
  return byName.get(name);
}

/** How well an icon answers a query: 0 is not at all. A name beats a tag, whole beats part. */
function score(icon: Icon, q: string, words: string[]): number {
  if (icon.name === q) return 100;
  if (icon.name.startsWith(q)) return 60;
  if (icon.name.includes(q)) return 40;
  if (icon.tags.includes(q)) return 30;
  if (icon.tags.some((t) => t.includes(q))) return 15;
  // every word somewhere in the name or the tags: "arrow up" finds arrow-big-up
  const hits = words.filter((w) => icon.name.includes(w) || icon.tags.some((t) => t.includes(w))).length;
  return words.length > 1 && hits === words.length ? 10 : 0;
}

/** Icons whose name or tags match the query, best first (case-insensitive; "-", "_" and spaces are alike). */
export function searchIcons(query: string, limit = 20): { name: string; tags: string[] }[] {
  const q = normal(query).replace(/-/g, " ").trim();
  if (!q) return [];
  const dashed = q.replace(/ /g, "-");
  const words = [...new Set(q.split(" "))].slice(0, MAX_WORDS);
  return icons()
    .map((icon) => ({ icon, s: Math.max(score(icon, dashed, words), score(icon, q, words)) }))
    .filter((r) => r.s > 0)
    .sort(
      (a, b) => b.s - a.s || a.icon.name.length - b.icon.name.length || (a.icon.name < b.icon.name ? -1 : 1),
    )
    .slice(0, limit)
    .map(({ icon }) => ({ name: icon.name, tags: icon.tags }));
}

/** The search as klein_get_schema's topic "icons:<word>" answers it, for clients that read no resources. */
export function iconsFor(query: string): string {
  const found = searchIcons(query, 30);
  const head = `# Icons for "${query.slice(0, MAX_QUERY)}"`;
  if (!found.length) return `${head}\nNo icon has a name or tag like it.`;
  return [head, ...found.map((i) => `- ${i.name}${i.tags.length ? ` (${i.tags.join(", ")})` : ""}`)].join(
    "\n",
  );
}

const normal = (s: string) =>
  s
    .slice(0, MAX_QUERY)
    .toLowerCase()
    .replace(/[\s_]+/g, "-");

/** Each parameter of a path command: x, y, a length (scaled, not moved) or a number kept (angle, flag). */
const ROLES: Record<string, string> = {
  M: "xy",
  L: "xy",
  T: "xy",
  H: "x",
  V: "y",
  C: "xyxyxy",
  S: "xyxy",
  Q: "xyxy",
  A: "llkkkxy",
  Z: "",
};
// 4 decimals: an arc whose chord is its diameter moves visibly when its end is rounded to 3
const fmt = (n: number) => String(Math.round(n * 1e4) / 1e4);

/**
 * Path data scaled by k and moved by (dx, dy), exactly (arcs included, which a non-uniform scale would not keep).
 * Only ever run on the checked-in icon data.
 */
export function scalePath(d: string, k: number, dx: number, dy: number): string {
  let out = "";
  for (const [, cmd, args] of d.matchAll(/([A-Za-z])([^A-Za-z]*)/g)) {
    const c = cmd as string;
    const upper = c.toUpperCase();
    const roles = ROLES[upper] ?? "";
    const abs = c === upper;
    const nums = (args as string).match(/-?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?/gi) ?? [];
    const mapped = nums.map((t, i) => {
      const n = Number(t);
      const role = roles[i % roles.length];
      if (role === "k") return t;
      return fmt(n * k + (abs && role === "x" ? dx : abs && role === "y" ? dy : 0));
    });
    out += c + mapped.join(" ");
  }
  return out;
}

LOWERINGS.icon = (op) => {
  const extra = Object.keys(op).filter((k) => !["op", "ref", "name", "at", "props"].includes(k));
  if (extra.length)
    return { problems: [{ path: extra[0] as string, message: `icon has no field "${extra[0]}"` }] };
  if (typeof op.name !== "string" || !op.name)
    return { problems: [{ path: "name", message: 'icon needs a name, e.g. "search"' }] };
  const props = op.props ?? {};
  if (typeof props !== "object" || props === null || Array.isArray(props))
    return { problems: [{ path: "props", message: "props must be an object" }] };
  if (op.name.length > MAX_QUERY)
    return { problems: [{ path: "name", message: `an icon name has at most ${MAX_QUERY} characters` }] };
  const icon = iconNamed(normal(op.name));
  if (!icon) {
    const near = searchIcons(op.name, 8).map((i) => i.name);
    // each word on its own too, a few at most: "search glass" finds search
    const each = [...new Set(op.name.split(/[\s_-]+/))].slice(0, MAX_WORDS);
    const words = each.flatMap((w) => searchIcons(w, 3).map((i) => i.name));
    const names = [...new Set([...near, ...words])].slice(0, 8);
    return {
      problems: [
        {
          path: "name",
          message: `there is no Lucide icon "${op.name.slice(0, MAX_QUERY)}"${names.length ? `; close: ${names.join(", ")}` : ""} (search: klein_get_schema {"topic":"icons:<word>"})`,
        },
      ],
    };
  }
  const p = props as Record<string, unknown>;
  // one number sizes both sides: icons are square. In a box that is not, the icon is as large as fits, centred
  const w = typeof p.w === "number" ? p.w : typeof p.h === "number" ? p.h : UNIT;
  const h = typeof p.h === "number" ? p.h : w;
  const k = Math.min(w, h) / UNIT;
  const d = k === 1 && w === h ? icon.d : scalePath(icon.d, k, (w - UNIT * k) / 2, (h - UNIT * k) / 2);
  return {
    ops: [
      {
        op: "create",
        ...(op.ref === undefined ? {} : { ref: op.ref }),
        kind: "path",
        name: icon.name,
        at: op.at,
        props: {
          strokes: [{ kind: "solid", color: "#000000" }],
          strokeWidth: STROKE * k,
          strokeCap: "round",
          strokeJoin: "round",
          fills: [],
          ...p,
          w,
          h,
          d,
        },
      } as unknown as Op, // its ref and at are the agent's: core checks them as for any create
    ],
  };
};
