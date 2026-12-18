/**
 * React + Tailwind (v4) from a frame of a Klein document (architecture §9). It walks the document, not the resolved
 * scene: auto-layout becomes flex, variables become theme CSS variables, components become React components.
 *
 * The document is untrusted input. Text reaches JSX only as a string literal or an attribute without markup
 * characters; identifiers and CSS names are built from letters and digits only; every number is finite and
 * rounded; colours and path data were checked against the schema when written and are checked again here.
 */
import {
  BIND_PATH,
  childrenOf,
  DEFAULTS,
  type Doc,
  type Env,
  type Id,
  layout,
  type Node,
  OVERRIDE,
  type Paint,
  type Rect,
  resolveDoc,
  type Shadow,
} from "@klein/core";

export interface CodeFile {
  path: string;
  text: string;
}
export interface Options {
  /** Puts `data-klein="<NodeAddr>"` on every element, so a test can match each one to its layer. */
  trace?: boolean;
  /** Receives what the code does not carry over as designed (an instance written out in full, absolute layout). */
  warnings?: string[];
}
const MAX_WARNINGS = 50;
/** Text a browser would collapse: runs of spaces, spaces at an end, tabs, line breaks. Skia keeps them all. */
const SPACED = /\s\s|^\s|\s$|[\t\n]/;

type Props = Record<string, unknown> & {
  x: number;
  y: number;
  w: number | "hug" | "fill";
  h: number | "hug" | "fill";
  rotation: number;
  opacity: number;
  visible: boolean;
};
/** How a node sits in its parent. `root`: the top of a screen or a component, placed by whoever uses it. */
type Place = "row" | "column" | "none" | "root";
/** Classes by the property they come from, so the ones an instance overrides can become a prop. */
type Classes = Map<string, string[]>;

const RESERVED = new Set(
  (
    "break case catch class const continue debugger default delete do else enum export extends false finally for " +
    "function if import in instanceof new null return super switch this throw true try typeof var void while with " +
    "yield let static implements interface package private protected public await async of any boolean number " +
    "string symbol never unknown object undefined type from as is keyof readonly declare abstract namespace module " +
    "require global className klein key ref children props React Fragment Object Array String Number Boolean Symbol " +
    "Map Set Promise Error Date Math JSON Function Infinity NaN"
  ).split(" "),
);
const words = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);

/** Hands out names that are valid, not reserved and not already taken. */
function namer() {
  const taken = new Set<string>();
  return (wanted: string, fallback: string) => {
    let base =
      /^[A-Za-z][A-Za-z0-9]*$/.test(wanted) && !RESERVED.has(wanted) ? wanted : `${fallback}${wanted}`;
    if (!/^[A-Za-z][A-Za-z0-9]*$/.test(base) || RESERVED.has(base)) base = fallback;
    let name = base;
    for (let i = 2; taken.has(name); i++) name = `${base}${i}`;
    taken.add(name);
    return name;
  };
}
const pascal = (s: string) => words(s).map(cap).join("");
const camel = (s: string) => {
  const p = pascal(s);
  return p.charAt(0).toLowerCase() + p.slice(1);
};

const num = (n: number) => {
  if (!Number.isFinite(n)) return "0";
  return String(Math.round(n * 100) / 100 + 0);
};
const px = (n: number) => `${num(n)}px`;
const HEX = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const hex = (c: unknown) => (typeof c === "string" && HEX.test(c) ? c.toUpperCase() : "#000000");
const SAFE_FONT = /^[A-Za-z0-9 -]{1,64}$/;
const PATH_DATA = /^[MmLlHhVvCcSsQqTtAaZz0-9eE+\-.,\s]*$/;

/** A JSX attribute: plain quotes when nothing in it means anything to JSX, else a JSON string expression. */
const attr = (name: string, value: string) =>
  /^[^"{}<>&\\\n\r\u2028\u2029]*$/.test(value) ? `${name}="${value}"` : `${name}={${JSON.stringify(value)}}`;
/** JSX text: as it is when it is plain, else a JSON string expression. */
const jsxText = (s: string) =>
  /^[^{}<>&"'`\\\n\r\u2028\u2029]*$/.test(s) && s.trim() === s && s.length > 0 ? s : `{${JSON.stringify(s)}}`;

const ELEMENTS: readonly [RegExp, string][] = [
  [/\bbutton\b/i, "button"],
  [/\bheader\b/i, "header"],
  [/\bfooter\b/i, "footer"],
  [/\b(nav|navigation|tab bar)\b/i, "nav"],
  [/\b(card|section)\b/i, "section"],
];

export function generate(source: Doc, target: Id, env: Env, opts: Options = {}): CodeFile[] {
  const doc = resolveDoc(source);
  const top = doc.nodes.get(target);
  if (!top || !["frame", "instance"].includes(source.nodes.get(target)?.kind ?? ""))
    throw new Error(`"${target}" is not a frame or an instance`);
  const trace = opts.trace === true;
  const warn = (message: string) => {
    const list = opts.warnings;
    if (list && list.length < MAX_WARNINGS && !list.includes(message)) list.push(message);
  };

  // --- names --------------------------------------------------------------------------------------------
  const componentName = namer();
  const cssName = (() => {
    const taken = new Set<string>();
    return (s: string, prefix: string) => {
      let base = words(s).join("-").toLowerCase() || "value";
      if (!/^[a-z]/.test(base)) base = `${prefix}-${base}`;
      let name = base;
      for (let i = 2; taken.has(name); i++) name = `${base}-${i}`;
      taken.add(name);
      return name;
    };
  })();
  const vars = new Map<Id, { css: string; value: string | number; used: boolean }>();
  for (const n of source.nodes.values())
    if (n.kind === "variable" && (typeof n.props.value === "number" || HEX.test(String(n.props.value))))
      vars.set(n.id, {
        css:
          typeof n.props.value === "number"
            ? cssName(n.name, "size")
            : cssName(n.name.replace(/^colou?rs+/i, ""), "color"),
        value: n.props.value as string | number,
        used: false,
      });
  const fonts = new Map<string, string>();

  // --- boxes, for what CSS cannot size by itself ---------------------------------------------------------
  const boxes = new Map<string, Rect>();
  const boxOf = (id: string): Rect | undefined => {
    if (!boxes.has(id)) for (const [k, b] of layout(doc, id as Id, env)) if (!boxes.has(k)) boxes.set(k, b);
    return boxes.get(id);
  };

  const propsOf = (n: Node): Props => ({ ...DEFAULTS[n.kind], ...n.props }) as Props;
  const placeOf = (n: Node, root: string): Place => {
    if (n.id === root) return "root";
    const parent = n.parent === null ? undefined : doc.nodes.get(n.parent);
    if (parent?.kind !== "frame") return "none";
    const l = propsOf(parent).layout;
    return l === "row" || l === "column" ? l : "none";
  };

  /** A bound length: `(--name)`, else the number as `[Npx]`. */
  const length = (n: Node, path: string, value: number) => {
    const v = variable(n, path, "number");
    return v ? `(--${v})` : `[${px(value)}]`;
  };
  /** A bound colour: the theme name, else the colour as `[#hex]`. */
  const colour = (n: Node, path: string, value: unknown) => variable(n, path, "string") ?? `[${hex(value)}]`;
  const variable = (n: Node, path: string, type: "number" | "string") => {
    const id = (n.props.bind as Record<string, string> | undefined)?.[path];
    const v = id === undefined ? undefined : vars.get(id as Id);
    if (!v || typeof v.value !== type || !BIND_PATH.test(path)) return;
    v.used = true;
    return v.css;
  };

  // --- classes ------------------------------------------------------------------------------------------
  function classes(n: Node, place: Place): Classes {
    const p = propsOf(n);
    const out: Classes = new Map();
    const add = (key: string, ...cs: string[]) => out.set(key, [...(out.get(key) ?? []), ...cs]);
    const isText = n.kind === "text";
    const flexBox = n.kind === "frame" && (p.layout === "row" || p.layout === "column");

    if (place === "none") add("x", "absolute", `left-[${px(p.x)}]`, `top-[${px(p.y)}]`);
    // Yoga's items do not shrink; a "fill" item grows from nothing and may shrink below its content
    for (const side of ["w", "h"] as const) {
      const v = p[side];
      const main = (place === "row" && side === "w") || (place === "column" && side === "h");
      if ((place === "row" || place === "column") && v === "fill")
        add(side, ...(main ? ["flex-1", "basis-0", side === "w" ? "min-w-0" : "min-h-0"] : ["self-stretch"]));
      else if (typeof v === "number") add(side, `${side}-${length(n, side, v)}`);
      else if (n.kind === "frame" && !flexBox && n.id !== target) {
        const box = boxOf(n.id); // a frame without auto-layout cannot hug in CSS: it gets its laid-out size
        if (box) add(side, `${side}-[${px(side === "w" ? box.w : box.h)}]`);
      } else if (isText && side === "w" && v === "hug")
        add(side, SPACED.test(String(p.content)) ? "whitespace-pre" : "whitespace-nowrap");
    }
    if ((place === "row" || place === "column") && !out.get(place === "row" ? "w" : "h")?.includes("flex-1"))
      add("x", "shrink-0");
    if (n.kind === "frame") {
      if (flexBox) {
        add("layout", p.layout === "column" ? "flex flex-col" : "flex");
        const gap = p.gap as number;
        if (gap || variable(n, "gap", "number")) add("gap", `gap-${length(n, "gap", gap)}`);
        const pad = (p.padding as number[]).map((v, i) => ({ v, l: length(n, `padding[${i}]`, v) }));
        const [t, r, b, l] = pad as [
          { v: number; l: string },
          { v: number; l: string },
          { v: number; l: string },
          { v: number; l: string },
        ];
        const side = (cls: string, s: { v: number; l: string }) =>
          s.v || s.l.startsWith("(") ? [`${cls}-${s.l}`] : [];
        if (t.l === b.l && l.l === r.l && t.l === l.l) add("padding", ...side("p", t));
        else if (t.l === b.l && l.l === r.l) add("padding", ...side("px", l), ...side("py", t));
        else add("padding", ...side("pt", t), ...side("pr", r), ...side("pb", b), ...side("pl", l));
        const justify = {
          start: "",
          center: "justify-center",
          end: "justify-end",
          "space-between": "justify-between",
        }[p.mainAlign as string];
        if (justify) add("mainAlign", justify);
        add(
          "crossAlign",
          `items-${{ start: "start", center: "center", end: "end" }[p.crossAlign as string] ?? "start"}`,
        );
      } else if (childrenOf(doc, n.id).length) add("layout", "relative");
      if (p.clip) add("clip", "overflow-hidden");
    }
    if (n.kind === "ellipse") add("radius", "rounded-full");
    else if (typeof p.radius === "number" && (p.radius || variable(n, "radius", "number")))
      add("radius", `rounded-${length(n, "radius", p.radius)}`);

    const fills = (p.fills ?? []) as Paint[];
    if (fills.length) {
      const one = fills[0] as Paint;
      const prefix = isText ? "text" : n.kind === "path" ? "fill" : "bg";
      if (fills.length === 1 && one.kind === "solid")
        add("fills", `${prefix}-${colour(n, "fills[0].color", one.color)}`);
      else if (!isText && n.kind !== "path") add("fills", `bg-[${backgrounds(fills)}]`);
      else if (one.kind === "solid") add("fills", `${prefix}-${colour(n, "fills[0].color", one.color)}`);
    } else if (n.kind === "path") add("fills", "fill-none");
    const strokes = ((p.strokes ?? []) as Paint[]).filter((s) => s.kind === "solid");
    const width = (p.strokeWidth ?? 0) as number;
    if (strokes.length && width > 0) {
      const c = colour(n, "strokes[0].color", (strokes[0] as { color: string }).color);
      if (n.kind === "path") add("strokes", `stroke-${c}`, `stroke-[${num(width)}]`);
      // Klein centres a stroke on the edge; an outline drawn half inside does the same without moving anything
      else
        add(
          "strokes",
          "outline-solid",
          `outline-[${px(width)}]`,
          `-outline-offset-[${px(width / 2)}]`,
          `outline-${c}`,
        );
    }
    const shadows = (p.shadows ?? []) as Shadow[];
    if (shadows.length)
      add(
        "shadows",
        `shadow-[${shadows.map((s, i) => `${px(s.x)}_${px(s.y)}_${px(s.blur)}_${shadowColour(n, i, s.color)}`).join(",")}]`,
      );
    if (p.blur) add("blur", `blur-[${px((p.blur as number) / 2)}]`);
    if (p.opacity !== 1) add("opacity", `opacity-[${num(p.opacity)}]`);
    if (p.rotation) add("rotation", `rotate-[${num(p.rotation)}deg]`);
    if (!p.visible) add("visible", "hidden");
    if (n.kind === "image")
      add(
        "fit",
        { cover: "object-cover", contain: "object-contain", stretch: "object-fill" }[String(p.fit)] ??
          "object-cover",
      );
    if (isText) {
      const font = String(p.font);
      if (SAFE_FONT.test(font)) {
        const name = fonts.get(font) ?? `${words(font).join("-").toLowerCase()}`;
        if (/^[a-z][a-z0-9-]*$/.test(name)) {
          fonts.set(font, name);
          add("font", `font-${name}`);
        }
      }
      add(
        "size",
        `text-${variable(n, "size", "number") ? `(length:--${variable(n, "size", "number")})` : `[${px(p.size as number)}]`}`,
      );
      add("weight", `font-[${num(p.weight as number)}]`);
      add("lineHeight", `leading-[${leading(n, p)}]`);
      if (p.align !== "left") add("align", `text-${p.align === "center" ? "center" : "right"}`);
      if (p.w !== "hug" && SPACED.test(String(p.content))) add("content", "whitespace-pre-wrap");
    }
    return out;
  }
  const shadowColour = (n: Node, i: number, c: string) => {
    const v = variable(n, `shadows[${i}].color`, "string");
    return v ? `var(--color-${v})` : hex(c);
  };
  /**
   * The line height each line is laid out at, in pixels: Skia rounds every line's height to a whole pixel, so a
   * multiple (1.3 of 15 px is 19.5) drifts half a pixel a line from what Klein draws. A bound size keeps the multiple.
   */
  function leading(n: Node, p: Props): string {
    if (variable(n, "size", "number")) return num(p.lineHeight as number);
    const run = {
      content: String(p.content),
      font: String(p.font),
      size: p.size as number,
      weight: p.weight as number,
      align: p.align as "left" | "center" | "right",
      lineHeight: p.lineHeight as number,
    };
    const m = env.text.measure(run, p.w === "hug" ? null : (boxOf(n.id)?.w ?? null));
    return m.lines.length ? px(m.h / m.lines.length) : num(run.lineHeight);
  }
  /** Paints as CSS background layers, top first; a solid is a gradient of one colour so it can be a layer. */
  const backgrounds = (fills: readonly Paint[]) =>
    fills
      .toReversed()
      .flatMap((f) => {
        const stops = (s: readonly { at: number; color: string }[]) =>
          s.map((x) => `${hex(x.color)}_${num(x.at * 100)}%`).join(",");
        if (f.kind === "solid") return [`linear-gradient(${hex(f.color)},${hex(f.color)})`];
        if (f.kind === "linear") {
          const deg = (Math.atan2(f.to[0] - f.from[0], -(f.to[1] - f.from[1])) * 180) / Math.PI;
          return [`linear-gradient(${num(deg)}deg,${stops(f.stops)})`];
        }
        if (f.kind === "radial")
          return [
            `radial-gradient(circle_at_${num(f.center[0] * 100)}%_${num(f.center[1] * 100)}%,${stops(f.stops)})`,
          ];
        return [];
      })
      .join(",");
  /**
   * The class groups an overridden property changes: a binding changes whatever can be bound, and a text's size
   * its line height, which is written in pixels.
   */
  const groupsOf = (prop: string): string[] =>
    prop === "strokeWidth"
      ? ["strokes"]
      : prop === "bind"
        ? ["fills", "strokes", "shadows", "radius", "gap", "padding", "size", "lineHeight"]
        : prop === "size"
          ? ["size", "lineHeight"]
          : [prop];

  // --- components -----------------------------------------------------------------------------------------
  type Slot = { kind: "class" | "content" | "d"; prop: string; groups: Set<string> };
  type Component = { id: Id; name: string; slots: Map<Id, Slot[]>; props: Map<string, Slot> };
  const components = new Map<Id, Component>();
  /**
   * Whether an instance can be a call of its component: its overrides reach one level deep. Deeper ones (inside a
   * nested instance) are written out in full instead.
   */
  const callable = (raw: Node) => {
    for (const key of Object.keys(raw.props)) if ((OVERRIDE.exec(key)?.[1] ?? "").includes("/")) return false;
    const c = source.nodes.get(raw.props.component as Id);
    return c?.kind === "frame" && c.props.component === true;
  };
  /** The overrides of one instance by the node they change: the component root for the instance's own look. */
  const overridesOf = (raw: Node, comp: Id) => {
    const out = new Map<Id, Set<string>>();
    for (const key of Object.keys(raw.props)) {
      const m = OVERRIDE.exec(key);
      const [node, prop] = m
        ? [m[1] as Id, m[2] as string]
        : ["component", "x", "y", "w", "h", "visible"].includes(key)
          ? [undefined, ""]
          : [comp, key];
      if (node) out.set(node, new Set([...(out.get(node) ?? []), prop]));
    }
    return out;
  };
  const componentOf = (id: Id): Component => {
    const known = components.get(id);
    if (known) return known;
    const node = source.nodes.get(id) as Node;
    const c: Component = {
      id,
      name: componentName(pascal(node.name), "Component"),
      slots: new Map(),
      props: new Map(),
    };
    components.set(id, c);
    return c;
  };
  /** Makes the slots a component needs for an instance's overrides. */
  const need = (c: Component, overrides: Map<Id, Set<string>>) => {
    for (const [nodeId, props] of overrides) {
      const node = source.nodes.get(nodeId);
      if (!node) continue;
      const slots = c.slots.get(nodeId) ?? [];
      c.slots.set(nodeId, slots);
      for (const prop of props) {
        const kind =
          prop === "content" && node.kind === "text"
            ? "content"
            : prop === "d" && node.kind === "path"
              ? "d"
              : "class";
        let slot = slots.find((s) => s.kind === kind);
        if (!slot) {
          const base = camel(node.name) || "part";
          const prop = uniqueProp(c, kind === "class" ? `${base}Class` : kind === "d" ? `${base}Path` : base);
          slot = { kind, prop, groups: new Set() };
          slots.push(slot);
          c.props.set(prop, slot);
        }
        if (kind === "class") for (const g of groupsOf(prop)) slot.groups.add(g);
      }
    }
  };
  const uniqueProp = (c: Component, wanted: string) => {
    let base = /^[a-z][A-Za-z0-9]*$/.test(wanted) && !RESERVED.has(wanted) ? wanted : `part${cap(wanted)}`;
    if (!/^[a-z][A-Za-z0-9]*$/.test(base) || RESERVED.has(base)) base = "part";
    let name = base;
    for (let i = 2; c.props.has(name); i++) name = `${base}${i}`;
    return name;
  };

  /** Finds every instance that will be a call, so each component knows its props before any is written. */
  const survey = (id: Id) => {
    for (const child of childrenOf(source, id)) {
      if (child.props.visible === false) continue;
      if (child.kind === "instance" && callable(child)) {
        const comp = child.props.component as Id;
        const first = !components.has(comp);
        need(componentOf(comp), overridesOf(child, comp));
        if (first) survey(comp);
      } else if (child.kind === "frame" && child.props.component === true) {
        const first = !components.has(child.id);
        componentOf(child.id);
        if (first) survey(child.id);
      } else if (child.kind !== "instance") survey(child.id);
    }
  };
  const topRaw = source.nodes.get(target) as Node;
  if (topRaw.kind === "instance" && callable(topRaw)) {
    need(componentOf(topRaw.props.component as Id), overridesOf(topRaw, topRaw.props.component as Id));
    survey(topRaw.props.component as Id);
  } else survey(target);

  // --- elements -------------------------------------------------------------------------------------------
  type Scope = { comp?: Component; root: string; button: boolean };
  const tagOf = (n: Node, scope: Scope) => {
    const p = propsOf(n);
    if (n.kind === "text") {
      if (/\b(title|heading)\b/i.test(n.name)) return (p.size as number) >= 24 ? "h1" : "h2";
      return p.w === "hug" ? "span" : "p";
    }
    if (n.kind === "image") return "img";
    if (n.kind === "path") return "svg";
    for (const [re, tag] of ELEMENTS) if (re.test(n.name) && !(tag === "button" && scope.button)) return tag;
    return "div";
  };
  const traceAttr = (addr: string, scope: Scope) =>
    !trace ? [] : scope.comp ? [`data-klein={k(${JSON.stringify(addr)})}`] : [attr("data-klein", addr)];
  const joinClasses = (c: Classes, skip?: Set<string>) =>
    [...c]
      .filter(([k]) => !skip?.has(k) && !skip?.has("*"))
      .flatMap(([, v]) => v)
      .join(" ");
  const pick = (c: Classes, groups: Set<string>) =>
    [...c]
      .filter(([k]) => groups.has(k) || groups.has("*"))
      .flatMap(([, v]) => v)
      .join(" ");
  const OUTER = new Set(["x", "w", "h"]);

  /** One node and what is inside it, as JSX lines. */
  function element(n: Node, scope: Scope, depth: number): string[] {
    const pad = "  ".repeat(depth);
    const p = propsOf(n);
    const raw = source.nodes.get(n.id as Id);
    const place = placeOf(n, scope.root);
    // an instance that is a call of its component, or a component drawn where it was made
    const comp =
      raw?.kind === "instance" && callable(raw)
        ? (raw.props.component as Id)
        : raw?.kind === "frame" && raw.props.component === true && n.id !== scope.root
          ? raw.id
          : undefined;
    if (raw?.kind === "instance" && !comp) {
      const of = source.nodes.get(raw.props.component as Id)?.name ?? "its component";
      warn(
        `"${raw.name}" (an instance of "${of}") is written out in full, not as a component: it overrides nodes inside a nested instance`,
      );
    }
    if (place === "none" && p.visible && n.parent !== null) {
      const parent = doc.nodes.get(n.parent);
      if (parent?.kind === "frame")
        warn(`"${parent.name}" has no auto layout: its children are placed absolutely and will not reflow`);
    }
    if (comp && raw) {
      const c = componentOf(comp);
      const own = classes(n, place);
      const args = [attr("className", pick(own, OUTER))];
      if (trace) args.push(scope.comp ? `klein={k(${JSON.stringify(n.id)})}` : attr("klein", n.id));
      const overrides = raw.kind === "instance" ? overridesOf(raw, comp) : new Map<Id, Set<string>>();
      for (const [nodeId, props] of overrides)
        for (const slot of c.slots.get(nodeId) ?? []) {
          const target = doc.nodes.get((nodeId === comp ? n.id : `${n.id}/${nodeId}`) as Id);
          if (!target) continue;
          if (slot.kind === "content" && props.has("content"))
            args.push(attr(slot.prop, String(propsOf(target).content)));
          else if (slot.kind === "d" && props.has("d") && PATH_DATA.test(String(propsOf(target).d)))
            args.push(attr(slot.prop, String(propsOf(target).d)));
          else if (slot.kind === "class" && [...props].some((x) => x !== "content" && x !== "d")) {
            // the whole slot, not only what this instance overrides: the slot replaces every group in it
            const place = placeOf(target, nodeId === comp ? n.id : "");
            args.push(attr(slot.prop, pick(classes(target, place), slot.groups)));
          }
        }
      if (!p.visible) return [];
      return [`${pad}<${c.name} ${args.join(" ")} />`];
    }
    if (!p.visible && !scope.comp?.slots.get(n.id as Id)?.some((s) => s.groups.has("visible"))) return [];

    const tag = tagOf(n, scope);
    const all = classes(n, place);
    const isRoot = n.id === scope.root;
    const slots = scope.comp?.slots.get(n.id as Id) ?? [];
    const slotted = new Set(slots.flatMap((s) => (s.kind === "class" ? [...s.groups] : [])));
    if (isRoot && scope.comp) for (const k of OUTER) slotted.add(k);
    const base = joinClasses(all, slotted);
    const extra = [
      ...slots.filter((s) => s.kind === "class").map((s) => `\${${s.prop}}`),
      ...(isRoot && scope.comp ? [`\${className}`] : []),
    ];
    const className = extra.length
      ? `className={\`${[base, ...extra].filter(Boolean).join(" ")}\`}`
      : base
        ? attr("className", base)
        : "";
    const attrs = [
      className,
      ...(trace && isRoot && scope.comp ? ["data-klein={klein}"] : traceAttr(n.id, scope)),
    ].filter(Boolean);
    if (tag === "button") attrs.unshift('type="button"');

    if (n.kind === "text") {
      const slot = slots.find((s) => s.kind === "content");
      const content = slot ? `{${slot.prop}}` : jsxText(String(p.content));
      return [`${pad}<${tag} ${attrs.join(" ")}>${content}</${tag}>`];
    }
    if (n.kind === "path") {
      const w = typeof p.w === "number" ? p.w : (boxOf(n.id)?.w ?? 0);
      const h = typeof p.h === "number" ? p.h : (boxOf(n.id)?.h ?? 0);
      const slot = slots.find((s) => s.kind === "d");
      const d = slot ? `d={${slot.prop}}` : attr("d", PATH_DATA.test(String(p.d)) ? String(p.d) : "");
      return [
        `${pad}<svg ${attrs.join(" ")} viewBox="0 0 ${num(w)} ${num(h)}" overflow="visible" aria-hidden="true">`,
        `${pad}  <path ${d} />`,
        `${pad}</svg>`,
      ];
    }
    if (n.kind === "image") {
      const asset = /^[0-9a-f]{64}$/.test(String(p.asset)) ? String(p.asset) : "";
      // shortcut: the image is referred to by its hash; copy the document's .assets folder beside the code
      return [`${pad}<img ${[...attrs, attr("src", `./assets/${asset}`), attr("alt", n.name)].join(" ")} />`];
    }
    const inner = { ...scope, button: scope.button || tag === "button" };
    const kids = childrenOf(doc, n.id as Id).flatMap((child) => element(child, inner, depth + 1));
    const open = attrs.length ? `<${tag} ${attrs.join(" ")}` : `<${tag}`;
    return kids.length ? [`${pad}${open}>`, ...kids, `${pad}</${tag}>`] : [`${pad}${open} />`];
  }

  // --- files ----------------------------------------------------------------------------------------------
  const files: CodeFile[] = [];
  const screenName = componentName(pascal(top.name), "Screen");
  const importsOf = (lines: readonly string[], self?: string) =>
    [...components.values()]
      .filter((c) => c.name !== self && lines.some((l) => l.includes(`<${c.name} `)))
      .map((c) => `import { ${c.name} } from "${self ? "./" : "./components/"}${c.name}";`);

  const screenLines = element(top, { root: top.id, button: false }, 2);
  for (const c of components.values()) {
    const node = doc.nodes.get(c.id) as Node;
    const body = element(node, { comp: c, root: c.id, button: false }, 2);
    const props = [...c.props.values()];
    const defaults = props.map((s) => {
      const [nodeId] = [...c.slots].find(([, list]) => list.includes(s)) ?? [];
      const target = doc.nodes.get(nodeId as Id) as Node;
      const value =
        s.kind === "content"
          ? String(propsOf(target).content)
          : s.kind === "d"
            ? String(propsOf(target).d)
            : pick(classes(target, placeOf(target, c.id)), s.groups);
      return `${s.prop} = ${JSON.stringify(value)}`;
    });
    const typeName = `${c.name}Props`;
    const lines = [
      ...importsOf(body, c.name),
      ...(importsOf(body, c.name).length ? [""] : []),
      `type ${typeName} = {`,
      "  className?: string;",
      ...(trace ? ["  klein?: string;"] : []),
      ...props.map((s) => `  ${s.prop}?: string;`),
      "};",
      "",
      `export function ${c.name}({ ${['className = ""', ...(trace ? [`klein = ${JSON.stringify(c.id)}`] : []), ...defaults].join(", ")} }: ${typeName}) {`,
      ...(trace
        ? [`  const k = (id: string) => (klein === ${JSON.stringify(c.id)} ? id : \`\${klein}/\${id}\`);`]
        : []),
      "  return (",
      ...body,
      "  );",
      "}",
      "",
    ];
    files.push({ path: `components/${c.name}.tsx`, text: lines.join("\n") });
  }
  files.unshift({
    path: `${screenName}.tsx`,
    text: [
      ...importsOf(screenLines),
      ...(importsOf(screenLines).length ? [""] : []),
      `export function ${screenName}() {`,
      "  return (",
      ...screenLines,
      "  );",
      "}",
      "",
    ].join("\n"),
  });
  files.push({
    path: "index.ts",
    text: [
      `export { ${screenName} } from "./${screenName}";`,
      ...[...components.values()].map((c) => `export { ${c.name} } from "./components/${c.name}";`),
      "",
    ].join("\n"),
  });
  const used = [...vars.values()].filter((v) => v.used);
  files.push({
    path: "theme.css",
    text: [
      '@import "tailwindcss";',
      "",
      "@theme {",
      ...[...fonts].map(([family, name]) => `  --font-${name}: "${family}", sans-serif;`),
      ...used.filter((v) => typeof v.value === "string").map((v) => `  --color-${v.css}: ${hex(v.value)};`),
      "}",
      ...(used.some((v) => typeof v.value === "number")
        ? [
            "",
            ":root {",
            ...used
              .filter((v) => typeof v.value === "number")
              .map((v) => `  --${v.css}: ${px(v.value as number)};`),
            "}",
          ]
        : []),
      "",
    ].join("\n"),
  });
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
