/**
 * React + Tailwind (v4) from a frame of a Klein document (architecture §9). It walks the document, not the resolved
 * scene: auto-layout becomes flex, variables become theme CSS variables (one block per mode), components become
 * React components with typed props for their variants, properties, overrides and slots, and a frame with a width
 * axis (a responsive set) gets breakpoint classes.
 *
 * The document is untrusted input. Text reaches JSX only as a string literal or an attribute without markup
 * characters; identifiers and CSS names are built from letters and digits only; every number is finite and
 * rounded; colours, path data and links were checked against the schema when written and are checked again here.
 */
import {
  BIND_PATH,
  childrenOf,
  DEFAULTS,
  type Doc,
  type Env,
  type Id,
  layersOf,
  layout,
  type Node,
  OVERRIDE,
  type Paint,
  pathScale,
  type Rect,
  resolveDoc,
  type Shadow,
  slotsOf,
  variantOf,
} from "@klein/core";
import { type BundledFont, type FontExt, fontFaces } from "./fonts.ts";
import { type MotionTarget, motionCss, motionOf, motionReact, sceneAsFrame, sceneMotion } from "./motion.ts";

export interface CodeFile {
  path: string;
  text: string;
  /** A file that is an asset's bytes (a font), by hash: the writer copies them in place of `text`. */
  asset?: string;
  /** A file of a font Klein ships (a font file or its licence), by name: the writer copies it in place of `text`. */
  bundled?: string;
}
export interface Options {
  /** Puts `data-klein="<NodeAddr>"` on every element, so a test can match each one to its layer. */
  trace?: boolean;
  /** Receives what the code does not carry over as designed (absolute layout, dashes, text that changes by width). */
  warnings?: string[];
  /** What kind of font file a document font's asset is; without it, document fonts are named but not copied. */
  fontExt?: (asset: string) => FontExt | undefined;
  /** The fonts Klein ships; a family the code uses that no document font gives is copied from these, with its licence. */
  bundled?: readonly BundledFont[];
  /**
   * Instances drawn as their layers and component frames as plain frames: one screen file, no components (HTML
   * export, and markup import's round trip). An instance with a state axis keeps its hover, pressed and focus looks.
   */
  expand?: boolean;
  /** A scene's blocks as code (motion.ts): CSS keyframes, Web Animations, or Framer Motion (React only). */
  motion?: "none" | MotionTarget;
}
const MAX_WARNINGS = 50;
/** At most this many variant combinations of one component are written as class tables; past it, the base only. */
const MAX_COMBOS = 64;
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
    "Map Set Promise Error Date Math JSON Function Infinity NaN ReactNode disabled v Motion"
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
    // names become file names: Card.tsx and CARD.tsx are one file on macOS and Windows
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base}${i}`;
    taken.add(name.toLowerCase());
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
/** A number in the unit box (a gradient's points and stops), to the thousandth as render/src/svg.ts writes it. */
const unit = (n: number) => (Number.isFinite(n) ? String(Math.round(n * 1000) / 1000 + 0) : "0");
const HEX = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const hex = (c: unknown) => (typeof c === "string" && HEX.test(c) ? c.toUpperCase() : "#000000");
const SAFE_FONT = /^[A-Za-z0-9 -]{1,64}$/;
const PATH_DATA = /^[MmLlHhVvCcSsQqTtAaZz0-9eE+\-.,\s]*$/;
/** Mode names, axis values and property names as the schema allows them; anything else is dropped. */
const LABEL = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/;
const LINK = /^(https?:|mailto:)[^\s"<>`\\]*$/;
const BLEND = /^[a-z]+(?:-[a-z]+)?$/;

/** Path data with every absolute point moved by dx, dy; relative commands move with their start. */
export function moved(d: string, dx: number, dy: number): string {
  if (!dx && !dy) return d;
  const out: string[] = [];
  // the commands and their numbers; PATH_DATA has been checked, so nothing else is in d
  for (const [, cmd = "", args = ""] of d.matchAll(/([MmLlHhVvCcSsQqTtAaZz])([^MmLlHhVvCcSsQqTtAaZz]*)/g)) {
    const v = (args.match(/-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? []).map(Number);
    const shift = (i: number) => {
      if (cmd === "H") return dx;
      if (cmd === "V") return dy;
      if (cmd === "A") return i % 7 === 5 ? dx : i % 7 === 6 ? dy : 0;
      return i % 2 ? dy : dx;
    };
    const abs = cmd === cmd.toUpperCase() && cmd !== "Z";
    out.push(`${cmd}${v.map((x, i) => num(abs ? x + shift(i) : x)).join(" ")}`);
  }
  return out.join(" ");
}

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
/** How each state shows in CSS: on the element itself, and on a descendant of it (through `group`). */
const STATES: Record<string, { self: string; group: string; buttonSelf?: string; buttonGroup?: string }> = {
  hover: { self: "hover:", group: "group-hover:" },
  pressed: { self: "active:", group: "group-active:" },
  focus: { self: "focus-visible:", group: "group-focus-visible:" },
  disabled: {
    self: "data-disabled:",
    group: "group-data-disabled:",
    buttonSelf: "disabled:",
    buttonGroup: "group-disabled:",
  },
};

/** `v`, a property's value, without what is at `path` inside it, a binding's path such as `fills[0].color`. */
const drop = (v: unknown, path: string): unknown => {
  const [, ...steps] = path.match(/[A-Za-z]+|\d+/g) ?? [];
  if (!steps.length) return v;
  const out = structuredClone(v);
  let at: unknown = out;
  for (const k of steps.slice(0, -1)) at = (at as Record<string, unknown> | undefined)?.[k];
  if (at && typeof at === "object") delete (at as Record<string, unknown>)[steps.at(-1) as string];
  return out;
};
/** The property a binding's path is in: `padding` for `padding[1]`, `fills` for `fills[0].color`. */
const baseOf = (path: string) => /^[a-z][A-Za-z]*/.exec(path)?.[0] ?? path;
const record = (v: unknown): Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const axesOf = (n: Node | undefined): [string, string[]][] =>
  Object.entries(record(n?.props.axes)).filter(
    (e): e is [string, string[]] =>
      e[0] !== "__proto__" &&
      Array.isArray(e[1]) &&
      e[1].length > 0 &&
      e[1].every((v) => typeof v === "string" && LABEL.test(v)),
  );

/**
 * A frame, an instance or a scene as code. A scene is written as a frame of its size and background; with
 * `motion`, its blocks come too (in React: theme.css for css, Motion.tsx for waapi and framer-motion; HTML export
 * writes its own).
 */
export function generate(source: Doc, target: Id, env: Env, opts: Options = {}): CodeFile[] {
  const motion = opts.motion && opts.motion !== "none" ? opts.motion : undefined;
  const warn = (message: string) => {
    const list = opts.warnings;
    if (list && list.length < MAX_WARNINGS && !list.includes(message)) list.push(message);
  };
  const isScene = source.nodes.get(target)?.kind === "scene";
  // a frame's motion: the scene whose blocks move its own layers (its load motion)
  const from = isScene ? target : motion && !opts.expand ? motionOf(source, target) : undefined;
  if (!isScene && motion && !opts.expand && !from)
    warn(`no scene's blocks move a layer of "${source.nodes.get(target)?.name}": it is written still`);
  if (!from) return generateFrame(source, target, env, opts);
  const files = generateFrame(isScene ? sceneAsFrame(source, target, warn) : source, target, env, {
    ...opts,
    trace: opts.trace || !!motion, // the motion finds its layers by data-klein
  });
  if (!motion || opts.expand) return files;
  const m = sceneMotion(source, from, warn, motion, isScene ? undefined : target);
  if (motion !== "css") return [...files, { path: "Motion.tsx", text: motionReact(m, motion) }];
  return files.map((f) => (f.path === "theme.css" ? { ...f, text: `${f.text}\n${motionCss(m)}\n` } : f));
}

function generateFrame(source: Doc, target: Id, env: Env, opts: Options): CodeFile[] {
  const topSource = source.nodes.get(target);
  if (!topSource || !["frame", "instance"].includes(topSource.kind))
    throw new Error(`"${target}" is not a frame or an instance`);
  const trace = opts.trace === true;
  const expand = opts.expand === true;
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

  // --- variables: every colour and number one (aliases followed for the type), with a value per mode ------
  type Var = { css: string; type: "color" | "number"; node: Node; used: boolean };
  const vars = new Map<Id, Var>();
  const typeOf = (v: Node, seen: Id[] = []): "color" | "number" | undefined => {
    const value = v.props.value;
    if (typeof value === "number") return "number";
    if (typeof value === "string") return HEX.test(value) ? "color" : undefined;
    const to = source.nodes.get(record(value).alias as Id);
    return to?.kind === "variable" && !seen.includes(to.id) && seen.length < 16
      ? typeOf(to, [...seen, v.id])
      : undefined;
  };
  for (const n of source.nodes.values()) {
    if (n.kind !== "variable") continue;
    const type = typeOf(n);
    if (type)
      vars.set(n.id, {
        css:
          type === "number" ? cssName(n.name, "size") : cssName(n.name.replace(/^colou?rs+/i, ""), "color"),
        type,
        node: n,
        used: false,
      });
  }
  const fonts = new Map<string, string>();
  const fontClass = (font: string) => {
    if (!SAFE_FONT.test(font)) return;
    const name = fonts.get(font) ?? `${words(font).join("-").toLowerCase()}`;
    if (!/^[a-z][a-z0-9-]*$/.test(name)) return;
    fonts.set(font, name);
    return `font-${name}`;
  };

  // --- components, found before anything is resolved, so their variants can be drawn too -------------------
  /**
   * A prop an override makes; `variant`: an axis of a nested instance, passed to its call as that axis's prop.
   * `loose`, on a slot or an axis: a component that holds this one passes it on, given or not, so it takes undefined.
   */
  type Slot = {
    kind: "class" | "content" | "d" | "variant";
    prop: string;
    groups: Set<string>;
    via?: string;
    axis?: string;
    values?: string[];
    loose?: boolean;
  };
  type Hole = { slot: Id; prop: string };
  type Property = { name: string; prop: string; type: "text" | "boolean" | "swap"; node: string };
  type Axis = { axis: string; prop: string; values: string[]; loose?: boolean };
  type Combo = { values: Record<string, string>; inst: Id };
  type Component = {
    id: Id;
    name: string;
    /** Override-made props, by the node path they change (`label`, or `card/label` through a nested instance). */
    slots: Map<string, Slot[]>;
    props: Map<string, Slot>;
    axes: Axis[];
    states: string[];
    properties: Property[];
    holes: Hole[];
    combos: Combo[];
  };
  const components = new Map<Id, Component>();
  const isComponent = (id: unknown) => {
    const c = source.nodes.get(id as Id);
    return c?.kind === "frame" && c.props.component === true;
  };
  /** An instance is a call of its component when the component is still there. */
  const callable = (raw: Node) => !expand && isComponent(raw.props.component);
  /** The overrides of one instance by the node path they change: the component root for the instance's own look. */
  // a prototype link, or lint codes a layer is meant to have, are not looks: an instance with one overrides nothing
  const NOT_LOOKS = new Set(["swapTo", "variant", "properties", "inSlot", "mode", "link", "intended"]);
  const overridesOf = (raw: Node, comp: Id) => {
    const out = new Map<string, Set<string>>();
    // what properties set is passed as those properties
    for (const key of Object.keys(raw.props)) {
      const m = OVERRIDE.exec(key);
      const [node, prop] = m
        ? [m[1] as string, m[2] as string]
        : ["component", "x", "y", "w", "h", "visible", "variant", "properties", "inSlot", "mode"].includes(
              key,
            )
          ? [undefined, ""]
          : [comp as string, key];
      // a nested instance's variant is one prop per axis it picks; its properties or slot are not classes: as a
      // class slot they passed "" and wiped its look
      // a binding changes the properties it binds; the instance's own place and size are its call's
      const picks =
        m && prop === "variant"
          ? Object.keys(record(raw.props[key])).map((a) => `variant.${a}`)
          : prop === "bind" && Object.keys(record(raw.props[key])).length
            ? // by path, so a binding of part of a property leaves a state's change to the rest of it lost
              Object.keys(record(raw.props[key])).filter(
                (b) => m || !["x", "y", "w", "h"].includes(baseOf(b)),
              )
            : [prop];
      // a nested instance's text property is a content override of the text it sets
      if (m && prop === "properties") {
        const inner = source.nodes.get(m[1]?.split("/").at(-1) as Id)?.props.component;
        const defs = record(source.nodes.get(inner as Id)?.props.properties);
        for (const name of Object.keys(record(raw.props[key]))) {
          const d = record(defs[name]);
          if (d.type === "text") {
            const path = `${m[1]}/${d.node}`;
            out.set(path, new Set([...(out.get(path) ?? []), "content"]));
          } else if (d.type)
            // shortcut: boolean and swap properties stop here, until a design needs them passed on
            warn(`"${raw.name}" sets "${name}" on an instance inside it; code shows the component's own`);
        }
      }
      if (node && picks.length && (!NOT_LOOKS.has(prop) || prop === "variant"))
        out.set(node, new Set([...(out.get(node) ?? []), ...picks]));
    }
    return out;
  };
  const uniqueProp = (c: Component, wanted: string) => {
    let base = /^[a-z][A-Za-z0-9]*$/.test(wanted) && !RESERVED.has(wanted) ? wanted : `part${cap(wanted)}`;
    if (!/^[a-z][A-Za-z0-9]*$/.test(base) || RESERVED.has(base)) base = "part";
    let name = base;
    for (
      let i = 2;
      c.props.has(name) ||
      c.axes.some((a) => a.prop === name) ||
      c.properties.some((p) => p.prop === name) ||
      c.holes.some((h) => h.prop === name);
      i++
    )
      name = `${base}${i}`;
    return name;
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
      axes: [],
      states: [],
      properties: [],
      holes: [],
      combos: [],
    };
    components.set(id, c);
    // a width axis is a prop too: an instance placed in a frame shows the width it picks (only the frame exported,
    // when it is a responsive set, is written with breakpoints)
    for (const [axis, values] of axesOf(node)) {
      if (axis === "state") c.states = values.filter((v) => v !== values[0]);
      else c.axes.push({ axis, prop: uniqueProp(c, axis), values });
    }
    for (const s of c.states)
      if (!STATES[s]) warn(`"${node.name}" has a state "${s}" that code has no selector for`);
    for (const [name, def] of Object.entries(record(node.props.properties))) {
      const d = record(def);
      if (typeof d.node !== "string" || !["text", "boolean", "swap"].includes(String(d.type))) continue;
      const p: Property = { name, prop: uniqueProp(c, name), type: d.type as Property["type"], node: d.node };
      c.properties.push(p);
      if (p.type === "text") {
        // a text inside a nested instance: the nested component takes it as a prop too, passed on from this one
        const via = through(p.node);
        const slot: Slot = {
          kind: "content",
          prop: p.prop,
          groups: new Set(),
          ...(via ? { via: p.node } : {}),
        };
        c.slots.set(p.node, [...(c.slots.get(p.node) ?? []), slot]);
        c.props.set(p.prop, slot);
        if (via) {
          const inner = source.nodes.get(via[0]) as Node;
          need(componentOf(inner.props.component as Id), new Map([[via[1], new Set(["content"])]]));
        }
      }
    }
    const slots = slotsOf(source, id);
    slots.forEach((s, i) => {
      const name = i === 0 ? "children" : uniqueProp(c, camel(source.nodes.get(s)?.name ?? "") || "slot");
      c.holes.push({ slot: s, prop: name });
    });
    return c;
  };
  /**
   * The nested instance an override path goes through, and the path inside its component: `card/label` is `label`
   * inside card's component, and `card` itself (the instance's own look) is that component's root.
   */
  const through = (path: string): [Id, string] | undefined => {
    const [head, ...rest] = path.split("/");
    const inner = source.nodes.get(head as Id);
    if (inner?.kind !== "instance" || !callable(inner)) return;
    return [inner.id, rest.length ? rest.join("/") : (inner.props.component as string)];
  };
  /** Makes the props a component needs for an instance's overrides; through a nested instance, on both. */
  const need = (c: Component, overrides: Map<string, Set<string>>) => {
    for (const [path, props] of overrides) {
      const [head, ...rest] = path.split("/");
      const leaf = source.nodes.get((rest.at(-1) ?? head) as Id);
      if (!leaf) continue;
      const slots = c.slots.get(path) ?? [];
      c.slots.set(path, slots);
      for (const prop of props) {
        const axis = prop.startsWith("variant.") ? prop.slice(8) : undefined;
        const values =
          axis === undefined || leaf.kind !== "instance"
            ? undefined
            : axesOf(source.nodes.get(leaf.props.component as Id)).find(([a]) => a === axis)?.[1];
        if (axis !== undefined && !values) continue; // an axis the nested component does not have
        const kind =
          prop === "content" && leaf.kind === "text"
            ? "content"
            : prop === "d" && leaf.kind === "path"
              ? "d"
              : values
                ? "variant"
                : "class";
        let slot = slots.find((s) => s.kind === kind && s.axis === axis);
        if (!slot) {
          const via = through(path) ? path : undefined;
          const base =
            camel(rest.length ? `${source.nodes.get(head as Id)?.name ?? ""} ${leaf.name}` : leaf.name) ||
            "part";
          const name = uniqueProp(
            c,
            kind === "class"
              ? `${base}Class`
              : kind === "d"
                ? `${base}Path`
                : kind === "variant"
                  ? `${base}${cap(axis as string)}`
                  : base,
          );
          slot = {
            kind,
            prop: name,
            groups: new Set(),
            ...(via ? { via } : {}),
            ...(values && axis !== undefined ? { axis, values } : {}),
          };
          slots.push(slot);
          c.props.set(name, slot);
        }
        if (kind === "class") for (const g of groupsOf(prop)) slot.groups.add(g);
      }
      // the nested instance passes it on to its own component; its own variant is a prop that component has
      const via = through(path);
      const on = rest.length ? props : new Set([...props].filter((x) => !x.startsWith("variant.")));
      if (via && on.size) {
        const inner = source.nodes.get(via[0]) as Node;
        need(componentOf(inner.props.component as Id), new Map([[via[1], on]]));
      }
    }
  };
  /**
   * The class groups an overridden property changes: a binding changes whatever can be bound, and a text's size
   * its line height, which is written in pixels.
   */
  const groupsOf = (path: string): string[] => {
    const prop = baseOf(path);
    // strokes on some sides only are drawn as inset shadows
    return prop === "strokes" || prop === "strokeWidth" || prop === "strokeWidths" || prop === "strokeDash"
      ? ["strokes", "shadows"]
      : prop === "bind"
        ? ["fills", "strokes", "shadows", "radius", "gap", "padding", "size", "lineHeight", "opacity"]
        : prop === "size"
          ? ["size", "lineHeight"]
          : prop === "textStyle"
            ? ["font", "size", "weight", "lineHeight", "letterSpacing"]
            : prop === "effectStyle"
              ? ["shadows", "blur"]
              : [prop];
  };

  /** Finds every instance that will be a call, so each component knows its props before any is written. */
  const survey = (id: Id) => {
    for (const child of childrenOf(source, id)) {
      if (child.props.visible === false && child.kind !== "instance") continue;
      if (child.kind === "instance" && callable(child)) {
        const comp = child.props.component as Id;
        const first = !components.has(comp);
        need(componentOf(comp), overridesOf(child, comp));
        if (first) survey(comp);
        for (const s of Object.values(record(child.props.properties)))
          if (isComponent(s) && !components.has(s as Id)) {
            componentOf(s as Id);
            survey(s as Id);
          }
        survey(child.id); // its slot content
      } else if (child.kind === "frame" && child.props.component === true) {
        const first = !components.has(child.id);
        componentOf(child.id);
        if (first) survey(child.id);
      } else if (child.kind !== "instance") survey(child.id);
    }
  };
  if (expand) {
    // nothing is a component call
  } else if (topSource.kind === "instance" && callable(topSource)) {
    need(
      componentOf(topSource.props.component as Id),
      overridesOf(topSource, topSource.props.component as Id),
    );
    survey(topSource.props.component as Id);
  } else survey(target);
  // the swap defaults: a component a property may swap is drawn by its own component
  for (const c of [...components.values()])
    for (const p of c.properties)
      if (p.type === "swap") {
        const n = source.nodes.get(p.node as Id);
        if (n?.kind === "instance" && callable(n) && !components.has(n.props.component as Id)) {
          componentOf(n.props.component as Id);
          survey(n.props.component as Id);
        }
      }
  // a class slot passed on to a nested instance stands for the whole slot it reaches there, which other instances
  // may have given more groups: it carries them all, or what it passes wipes the rest
  for (let more = true; more; ) {
    more = false;
    for (const c of components.values())
      for (const list of c.slots.values())
        for (const s of list) {
          const via = s.kind === "class" && s.via ? through(s.via) : undefined;
          if (!via) continue;
          const reached = components.get(source.nodes.get(via[0])?.props.component as Id);
          for (const g of reached?.slots.get(via[1])?.find((x) => x.kind === "class")?.groups ?? [])
            if (!s.groups.has(g)) {
              s.groups.add(g);
              more = true;
            }
        }
  }

  // --- every variant drawn once, off the page, so its classes can be read like any node's -------------
  const extra = new Map(source.nodes);
  let serial = 0;
  const fresh = () => {
    let id: Id;
    do id = `zzv${serial++}` as Id;
    while (source.nodes.has(id));
    return id;
  };
  const shelf = fresh();
  extra.set(shelf, {
    id: shelf,
    kind: "page",
    name: "variants",
    parent: source.root,
    order: "zzzz",
    props: {},
  });
  const drawAt = (component: Id, values: Record<string, string>, w?: number): Id => {
    const inst = fresh();
    extra.set(inst, {
      id: inst,
      kind: "instance",
      name: "variant",
      parent: shelf,
      order: `a${serial}`,
      props: { component, variant: values, ...(w === undefined ? {} : {}) },
    });
    return inst;
  };
  /** How many variants the axes make, counted before anything is listed: the product of many is too big to list. */
  const count = (axes: readonly [string, string[]][]) =>
    axes.reduce((n, [, values]) => Math.min(n * values.length, MAX_COMBOS + 1), 1);
  for (const c of components.values()) {
    const node = source.nodes.get(c.id) as Node;
    let axes = axesOf(node);
    const narrow = axes.filter(([a]) => a !== "width");
    if (count(axes) > MAX_COMBOS && narrow.length < axes.length && count(narrow) <= MAX_COMBOS) {
      axes = narrow;
      c.axes = c.axes.filter((a) => a.axis !== "width");
      warn(
        `"${node.name}" has more than ${MAX_COMBOS} variants with its widths; code draws it at its first width`,
      );
    }
    if (count(axes) > MAX_COMBOS) {
      warn(`"${node.name}" has more than ${MAX_COMBOS} variants; only the base is written`);
      continue;
    }
    let combos: Record<string, string>[] = [{}];
    for (const [axis, values] of axes)
      combos = combos.flatMap((k) => values.map((v) => ({ ...k, [axis]: v })));
    if (axes.length) c.combos = combos.map((values) => ({ values, inst: drawAt(c.id, values) }));
  }
  /** A responsive set: the target's breakpoints, widest first after the base, each drawn as an instance. */
  type Level = { width: number; inst: Id; max: number };
  const levels: Level[] = [];
  const widthAxis = axesOf(topSource).find(([a]) => a === "width")?.[1];
  if (topSource.kind === "frame" && topSource.props.component === true && widthAxis && widthAxis.length > 1) {
    const [base, ...rest] = widthAxis.map(Number);
    let wider = base as number;
    for (const w of rest.filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => b - a)) {
      levels.push({ width: w, inst: drawAt(target, { width: String(w) }), max: wider });
      wider = w;
    }
  }
  /**
   * Expanded: each instance whose component has a state axis, drawn again in each other state, so its looks there
   * become `hover:` (and `group-hover:` inside it) classes.
   */
  const stateCopies = new Map<Id, [string, Id][]>();
  if (expand) {
    const seen = new Set<Id>();
    const walk = (id: Id) => {
      for (const c of childrenOf(source, id)) {
        const comp = c.kind === "instance" ? source.nodes.get(c.props.component as Id) : undefined;
        if (comp?.kind === "frame" && comp.props.component === true) {
          const states = axesOf(comp).find(([a]) => a === "state")?.[1] ?? [];
          // a disabled one does not react
          if (states.length > 1 && record(c.props.variant).state !== "disabled")
            stateCopies.set(
              c.id,
              states.slice(1).map((s) => {
                const copy = fresh();
                const props = { ...c.props, variant: { ...record(c.props.variant), state: s } };
                // shortcut: a copy has no slot content, and a nested instance's copy misses its outer instance's overrides
                extra.set(copy, { ...c, id: copy, parent: shelf, order: `b${serial}`, props });
                return [s, copy] as [string, Id];
              }),
            );
          if (!seen.has(comp.id)) {
            seen.add(comp.id);
            walk(comp.id);
          }
        }
        walk(c.id);
      }
    };
    walk(target);
  }
  /** The innermost instance with states an address is in, and that instance's address. */
  const stateRoot = (addr: string): { at: string; copies: [string, Id][] } | undefined => {
    const segs = addr.split("/");
    for (let k = segs.length; k > 0; k--) {
      const copies = stateCopies.get(segs[k - 1] as Id);
      if (copies) return { at: segs.slice(0, k).join("/"), copies };
    }
    return;
  };
  const doc = resolveDoc({ ...source, nodes: extra });
  const top = doc.nodes.get(target) as Node;

  // --- boxes, for what CSS cannot size by itself ---------------------------------------------------------
  const boxes = new Map<string, Rect>();
  const boxOf = (id: string): Rect | undefined => {
    if (!boxes.has(id)) for (const [k, b] of layout(doc, id as Id, env)) if (!boxes.has(k)) boxes.set(k, b);
    return boxes.get(id);
  };

  const propsOf = (n: Node): Props => ({ ...DEFAULTS[n.kind], ...n.props }) as Props;
  const parentOf = (n: Node) => (n.parent === null ? undefined : doc.nodes.get(n.parent));
  const isFlex = (n: Node | undefined) =>
    n?.kind === "frame" && (n.props.layout === "row" || n.props.layout === "column");
  const placeOf = (n: Node, root: string): Place => {
    if (n.id === root) return "root";
    const parent = parentOf(n);
    if (parent?.kind !== "frame") return "none";
    const l = propsOf(parent).layout;
    return (l === "row" || l === "column") && n.props.absolute !== true ? l : "none";
  };

  /** A bound length: `(--name)`, else the number as `[Npx]`. */
  const length = (n: Node, path: string, value: number) => {
    const v = variable(n, path, "number");
    return v ? `(--${v})` : `[${px(value)}]`;
  };
  /** A bound colour: the theme name, else the colour as `[#hex]`. */
  const colour = (n: Node, path: string, value: unknown) => variable(n, path, "color") ?? `[${hex(value)}]`;
  const variable = (n: Node, path: string, type: "number" | "color") => {
    const id = (n.props.bind as Record<string, string> | undefined)?.[path];
    const v = id === undefined ? undefined : vars.get(id as Id);
    if (!v || v.type !== type || !BIND_PATH.test(path)) return;
    v.used = true;
    return v.css;
  };

  // --- classes ------------------------------------------------------------------------------------------
  /**
   * `svg`: whether the element draws the strokes as SVG, which its base look decides for its variants', states' and
   * breakpoints' looks too, as an element draws them one way.
   */
  function classes(n: Node, place: Place, svg = strokesAsSvg(n)): Classes {
    const p = propsOf(n);
    const out: Classes = new Map();
    const add = (key: string, ...cs: string[]) => out.set(key, [...(out.get(key) ?? []), ...cs]);
    const isText = n.kind === "text";
    const flexBox = isFlex(n);
    const parent = parentOf(n);

    if (place === "none") {
      // a child of a frame without auto layout keeps its place against the edges its constraints name
      const pb = parent ? boxOf(parent.id) : undefined;
      const me = boxOf(n.id);
      const c = record(p.constraints);
      const fixed = (side: "w" | "h") => typeof p[side] === "number";
      const horiz = parent?.kind === "frame" && pb && me && !isFlex(parent) ? String(c.h ?? "left") : "left";
      const vert = parent?.kind === "frame" && pb && me && !isFlex(parent) ? String(c.v ?? "top") : "top";
      add("x", "absolute");
      const W = pb?.w ?? 0;
      const H = pb?.h ?? 0;
      const [x, y, w, h] = me ? [me.x, me.y, me.w, me.h] : [p.x, p.y, 0, 0];
      if (horiz === "right") add("x", `right-[${px(W - x - w)}]`);
      else if (horiz === "center") add("x", `left-[calc(50%+${px(x + w / 2 - W / 2)})]`, "-translate-x-1/2");
      else if (horiz === "stretch" && fixed("w")) add("x", `left-[${px(x)}]`, `right-[${px(W - x - w)}]`);
      else if (horiz === "scale" && W > 0) add("x", `left-[${num((x / W) * 100)}%]`);
      else add("x", `left-[${px(x)}]`);
      if (vert === "bottom") add("x", `bottom-[${px(H - y - h)}]`);
      else if (vert === "center") add("x", `top-[calc(50%+${px(y + h / 2 - H / 2)})]`, "-translate-y-1/2");
      else if (vert === "stretch" && fixed("h")) add("x", `top-[${px(y)}]`, `bottom-[${px(H - y - h)}]`);
      else if (vert === "scale" && H > 0) add("x", `top-[${num((y / H) * 100)}%]`);
      else add("x", `top-[${px(y)}]`);
      if ((horiz === "stretch" && fixed("w")) || (horiz === "scale" && W > 0 && fixed("w")))
        p.w = horiz === "scale" ? p.w : ("hug" as const); // the edges size it
      if (horiz === "scale" && W > 0 && fixed("w")) add("w", `w-[${num((w / W) * 100)}%]`);
      if (vert === "scale" && H > 0 && fixed("h")) add("h", `h-[${num((h / H) * 100)}%]`);
      if ((horiz === "scale" && fixed("w")) || (horiz === "stretch" && fixed("w"))) p.w = "hug";
      if ((vert === "scale" && fixed("h")) || (vert === "stretch" && fixed("h"))) p.h = "hug";
    }
    // Yoga's items do not shrink; a "fill" item grows from nothing and may shrink below its content
    // shortcut: in a row that hugs its width, Klein sizes fill items from their content and CSS shares the row
    // equally; write them as hugging there when a design needs it (an instance may resize a component's root)
    for (const side of ["w", "h"] as const) {
      const v = p[side];
      const main = (place === "row" && side === "w") || (place === "column" && side === "h");
      if ((place === "row" || place === "column") && v === "fill")
        add(
          side,
          ...(main
            ? ["flex-1", ...basis(parent, side), side === "w" ? "min-w-0" : "min-h-0"]
            : ["self-stretch"]),
        );
      else if (typeof v === "number") add(side, `${side}-${length(n, side, v)}`);
      else if (n.kind === "frame" && !flexBox && n.id !== target && !out.has(side)) {
        const box = boxOf(n.id); // a frame without auto-layout cannot hug in CSS: it gets its laid-out size
        if (box && (place !== "none" || v !== "hug" || !n.props.constraints))
          add(side, `${side}-[${px(side === "w" ? box.w : box.h)}]`);
      } else if (isText && side === "w" && v === "hug")
        add(side, SPACED.test(String(p.content)) ? "whitespace-pre" : "whitespace-nowrap");
    }
    for (const [key, cls] of [
      ["minW", "min-w"],
      ["maxW", "max-w"],
      ["minH", "min-h"],
      ["maxH", "max-h"],
    ] as const)
      if (typeof p[key] === "number") add(key, `${cls}-[${px(p[key] as number)}]`);
    if ((place === "row" || place === "column") && !out.get(place === "row" ? "w" : "h")?.includes("flex-1"))
      add("x", "shrink-0");
    // a negative gap: every item after the first is pulled back over the one before, as Klein lays it out
    if ((place === "row" || place === "column") && parent && (parent.props.gap as number) < 0) {
      const flowing = childrenOf(doc, parent.id).filter(
        (c) => c.props.visible !== false && c.props.absolute !== true,
      );
      if (flowing.indexOf(n) > 0)
        add("x", `${place === "row" ? "-ml" : "-mt"}-[${px(-(parent.props.gap as number))}]`);
    }
    if (n.kind === "frame") {
      const kids = childrenOf(doc, n.id);
      // the box its absolute children are placed from: what is placed absolutely is one already, and with both
      // classes Tailwind's relative wins. It is placement, so a component's call writes it (OUTER)
      if (place !== "none" && (flexBox ? kids.some((c) => c.props.absolute === true) : kids.length > 0))
        add("x", "relative");
      if (flexBox) {
        add("layout", p.layout === "column" ? "flex flex-col" : "flex");
        if (p.wrap) add("layout", "flex-wrap");
        const gap = p.gap as number;
        if (gap > 0 || variable(n, "gap", "number")) add("gap", `gap-${length(n, "gap", gap)}`);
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
          `items-${{ start: "start", center: "center", end: "end", baseline: p.layout === "row" ? "baseline" : "start" }[p.crossAlign as string] ?? "start"}`,
        );
      }
      if (p.clip) add("clip", "overflow-hidden");
    }
    // half each side, an ellipse at any size; rounded-full gives a box that is not square straight sides
    if (n.kind === "ellipse") add("radius", "rounded-[50%]");
    else if (typeof p.radius === "number" && (p.radius || variable(n, "radius", "number")))
      add("radius", `rounded-${length(n, "radius", p.radius)}`);

    const fills = n.kind === "path" ? paintsOf(n, "fills") : ((p.fills ?? []) as Paint[]);
    if (fills.length) {
      const one = fills[0] as Paint;
      const prefix = isText ? "text" : n.kind === "path" ? "fill" : "bg";
      if (fills.length === 1 && one.kind === "solid")
        add("fills", `${prefix}-${colour(n, "fills[0].color", one.color)}`);
      else if (!isText && n.kind !== "path") add("fills", `bg-[${backgrounds(n, fills)}]`);
      else if (isText && one.kind === "solid")
        add("fills", `${prefix}-${colour(n, "fills[0].color", one.color)}`);
    } else if (n.kind === "path") add("fills", "fill-none");
    // strokes drawn as SVG (strokeOverlay, a path's shapes or its gradient): a path keeps its width here, for them;
    // else CSS draws the first solid one
    const strokes = svg ? [] : ((p.strokes ?? []) as Paint[]).filter((s) => s.kind === "solid");
    const width = (p.strokeWidth ?? 0) as number;
    if (n.kind === "path" && width > 0 && !strokes.length && paintsOf(n, "strokes").length)
      add("strokes", `stroke-[${num(width)}]`);
    // the overlay is placed from the box; element() gives it the stacking context it is drawn in
    if (svg && n.kind !== "path" && place !== "none" && !out.get("x")?.includes("relative"))
      add("x", "relative");
    const sides = Array.isArray(p.strokeWidths) ? (p.strokeWidths as number[]) : undefined;
    const dashed = Array.isArray(p.strokeDash) && (p.strokeDash as number[]).some((d) => d > 0);
    const inset: string[] = [];
    if (strokes.length && sides && n.kind !== "path") {
      // per side, inside the box, as Klein draws them: inset shadows, so nothing moves
      const c = variable(n, "strokes[0].color", "color");
      const col = c ? `var(--color-${c})` : hex((strokes[0] as { color: string }).color);
      const [t, r, b, l] = sides as [number, number, number, number];
      if (t) inset.push(`inset_0_${px(t)}_0_0_${col}`);
      if (r) inset.push(`inset_${px(-r)}_0_0_0_${col}`);
      if (b) inset.push(`inset_0_${px(-b)}_0_0_${col}`);
      if (l) inset.push(`inset_${px(l)}_0_0_0_${col}`);
    } else if (strokes.length && width > 0) {
      const c = colour(n, "strokes[0].color", (strokes[0] as { color: string }).color);
      if (n.kind === "path") add("strokes", `stroke-${c}`, `stroke-[${num(width)}]`);
      // Klein centres a stroke on the edge; an outline drawn half inside does the same without moving anything
      else {
        if (dashed) warn(`"${n.name}" has a dashed stroke: CSS outlines draw their own dash lengths`);
        add(
          "strokes",
          dashed ? "outline-dashed" : "outline-solid",
          `outline-[${px(width)}]`,
          `-outline-offset-[${px(width / 2)}]`,
          `outline-${c}`,
        );
      }
    }
    const shadows = (p.shadows ?? []) as Shadow[];
    const drop = shadows.map((s, i) => `${px(s.x)}_${px(s.y)}_${px(s.blur)}_${shadowColour(n, i, s.color)}`);
    if (drop.length || inset.length) add("shadows", `shadow-[${[...inset, ...drop].join(",")}]`);
    if (p.blur) add("blur", `blur-[${px((p.blur as number) / 2)}]`);
    if (p.opacity !== 1 || variable(n, "opacity", "number")) add("opacity", `opacity-[${num(p.opacity)}]`);
    if (p.rotation) add("rotation", `rotate-[${num(p.rotation)}deg]`);
    if (typeof p.blend === "string" && p.blend !== "normal" && BLEND.test(p.blend))
      add("blend", `mix-blend-${p.blend}`);
    const cut = maskOn(n);
    if (cut) add("mask", cut);
    if (!p.visible) add("visible", "hidden");
    if (n.kind === "image")
      add(
        "fit",
        { cover: "object-cover", contain: "object-contain", stretch: "object-fill" }[String(p.fit)] ??
          "object-cover",
      );
    if (isText) {
      const f = fontClass(String(p.font));
      if (f) add("font", f);
      add(
        "size",
        `text-${variable(n, "size", "number") ? `(length:--${variable(n, "size", "number")})` : `[${px(p.size as number)}]`}`,
      );
      add("weight", `font-[${num(p.weight as number)}]`);
      add("lineHeight", `leading-[${leading(n, p)}]`);
      if (p.letterSpacing) add("letterSpacing", `tracking-[${px(p.letterSpacing as number)}]`);
      if (p.italic === true) add("italic", "italic");
      if (p.align !== "left") add("align", `text-${p.align === "center" ? "center" : "right"}`);
      if (p.w !== "hug" && SPACED.test(String(p.content))) add("content", "whitespace-pre-wrap");
    }
    return out;
  }
  /**
   * The clip-path a mask sibling before `n` puts on it, in `n`'s own box: CSS cuts an element, not the siblings
   * after a shape, so each one carries the mask's outline moved by the difference of the two boxes.
   */
  function maskOn(n: Node): string | undefined {
    const parent = parentOf(n);
    if (!parent || n.props.mask === true) return;
    const before = childrenOf(doc, parent.id).filter(
      (c) => c.order < n.order && c.props.mask === true && c.props.visible !== false,
    );
    const m = before.at(-1);
    const [mb, nb] = [m && boxOf(m.id), boxOf(n.id)];
    if (!m || !mb || !nb) return;
    if (before.length > 1)
      warn(`"${n.name}" is under ${before.length} masks; code cuts it by the last one only`);
    if (m.props.rotation || n.props.rotation)
      warn(`"${m.name}" is a turned mask: code cuts with it unturned`);
    const [dx, dy] = [mb.x - nb.x, mb.y - nb.y];
    const sp = (...v: string[]) => v.join("_");
    if (m.kind === "ellipse")
      return `[clip-path:ellipse(${sp(px(mb.w / 2), px(mb.h / 2), "at", px(dx + mb.w / 2), px(dy + mb.h / 2))})]`;
    if (m.kind === "path") {
      const d = String(m.props.d ?? "");
      if (!PATH_DATA.test(d)) return;
      const rule = m.props.fillRule === "evenodd" ? "evenodd,_" : "";
      return `[clip-path:path(${rule}'${moved(d, dx, dy).trim().replace(/\s+/g, "_")}')]`;
    }
    const r = typeof m.props.radius === "number" && m.props.radius ? sp("", "round", px(m.props.radius)) : "";
    return `[clip-path:xywh(${sp(px(dx), px(dy), px(mb.w), px(mb.h))}${r})]`;
  }
  /**
   * What a parent's fill items grow from. CSS starts an item at its own padding when that is more than its basis, so
   * items with different padding would share the room unequally: they all start from the largest one. A column's
   * items keep flex-1's own basis, 0%: while the column's height is not decided (a row that hugs measures the cards
   * it stretches), CSS sizes them from their content, as Yoga does. A row's width is decided before its items are
   * laid out, so there 0% is 0 anyway.
   */
  function basis(parent: Node | undefined, side: "w" | "h"): string[] {
    const pads = (parent ? childrenOf(doc, parent.id) : [])
      .map(propsOf)
      .filter((p) => p[side] === "fill" && p.visible !== false && p.absolute !== true)
      .map((p) => {
        const [t, r, b, l] = (p.layout && p.layout !== "none" ? p.padding : [0, 0, 0, 0]) as number[];
        return side === "w" ? (r as number) + (l as number) : (t as number) + (b as number);
      });
    // shortcut: a length is never sized from content, so these items are 0 tall in a column whose height is not
    // decided; give them a content basis there too when a design has both
    if (new Set(pads).size > 1) return [`basis-[${px(Math.max(...pads))}]`];
    return side === "h" ? [] : ["basis-0"];
  }
  const shadowColour = (n: Node, i: number, c: string) => {
    const v = variable(n, `shadows[${i}].color`, "color");
    return v ? `var(--color-${v})` : hex(c);
  };
  /**
   * The line height each line is laid out at, in pixels: Skia rounds every line's height to a whole pixel, so a
   * multiple (1.3 of 15 px is 19.5) drifts half a pixel a line from what Klein draws.
   */
  function leading(n: Node, p: Props): string {
    // a size a mode changes: CSS rounds each line to a whole pixel as Skia does (12.5 to 13, as round() does)
    const bound = variable(n, "size", "number");
    if (bound) return `round(calc(var(--${bound})*${num(p.lineHeight as number)}),1px)`;
    const run = {
      content: String(p.content),
      font: String(p.font),
      size: p.size as number,
      weight: p.weight as number,
      align: p.align as "left" | "center" | "right",
      lineHeight: p.lineHeight as number,
      ...(p.letterSpacing ? { letterSpacing: p.letterSpacing as number } : {}),
    };
    const m = env.text.measure(run, p.w === "hug" ? null : (boxOf(n.id)?.w ?? null));
    return m.lines.length ? px(m.h / m.lines.length) : num(run.lineHeight);
  }
  /** Paints as CSS background layers, top first; a solid is a gradient of one colour so it can be a layer. */
  const backgrounds = (n: Node, fills: readonly Paint[]) =>
    fills
      .map((f, i) => {
        const stops = (s: readonly { at: number; color: string }[]) =>
          s
            .map((x, j) => {
              const v = variable(n, `fills[${i}].stops[${j}].color`, "color");
              return `${v ? `var(--color-${v})` : hex(x.color)}_${num(x.at * 100)}%`;
            })
            .join(",");
        if (f.kind === "solid") return [`linear-gradient(${hex(f.color)},${hex(f.color)})`];
        if (f.kind === "linear") {
          const deg = (Math.atan2(f.to[0] - f.from[0], -(f.to[1] - f.from[1])) * 180) / Math.PI;
          return [`linear-gradient(${num(deg)}deg,${stops(f.stops)})`];
        }
        // Klein's circle is in the unit box, scaled to the layer's: an ellipse of radius% of each side
        if (f.kind === "radial")
          return [
            `radial-gradient(${num(f.radius * 100)}%_${num(f.radius * 100)}%_at_${num(f.center[0] * 100)}%_${num(f.center[1] * 100)}%,${stops(f.stops)})`,
          ];
        return [];
      })
      .toReversed()
      .flat()
      .join(",");

  /** A stroke's caps and joins, and its dashes, as SVG attributes, where they are not SVG's defaults. */
  const capOf = (p: Record<string, unknown>) =>
    (["round", "square"].includes(String(p.strokeCap)) ? ` strokeLinecap="${p.strokeCap}"` : "") +
    (["round", "bevel"].includes(String(p.strokeJoin)) ? ` strokeLinejoin="${p.strokeJoin}"` : "");
  const dashOf = (p: Record<string, unknown>) =>
    Array.isArray(p.strokeDash) && p.strokeDash.length
      ? ` strokeDasharray="${(p.strokeDash as number[]).map(num).join(" ")}"`
      : "";
  /** A node's fills or strokes that can be drawn (an image paint is a fill of its own); no strokes without a width. */
  const paintsOf = (n: Node, k: "fills" | "strokes") => {
    const p = propsOf(n);
    if (k === "strokes" && !(Number(p.strokeWidth) > 0) && !Array.isArray(p.strokeWidths)) return [];
    return ((p[k] ?? []) as Paint[]).filter((x) => x.kind !== "image");
  };
  /** Strokes CSS cannot draw: a gradient, or several. */
  const pastCss = (n: Node) => {
    const s = paintsOf(n, "strokes");
    return s.length > 1 || s.some((x) => x.kind !== "solid");
  };
  /** Those of a path, drawn as its shapes, or of a box or a line, drawn as an svg in it (strokeOverlay). */
  const svgStrokes = (n: Node) => n.kind !== "text" && n.kind !== "image" && pastCss(n);
  /** A path with several fills or strokes is one shape per paint, each painted itself, as Klein draws it. */
  const layered = (n: Node) => paintsOf(n, "fills").length > 1 || paintsOf(n, "strokes").length > 1;
  /**
   * Strokes a class cannot draw: a box's that CSS cannot, drawn in an svg of its own, or a path's shapes, one per
   * paint. A path's one gradient is an attribute of its svg, which a solid class wins over.
   */
  const strokesAsSvg = (n: Node) => (n.kind === "path" ? layered(n) : svgStrokes(n));
  /** A node's first fill when it is a gradient: the one paint of a path that a CSS fill class cannot be. */
  const gradientFill = (n: Node) => {
    const f = paintsOf(n, "fills")[0];
    return f?.kind === "linear" || f?.kind === "radial" ? f : undefined;
  };
  /** A node's paints as code writes them: a colour bound to a variable is that variable, in whatever mode. */
  const paintsAsWritten = (n: Node, k: "fills" | "strokes") => {
    const bind = (n.props.bind ?? {}) as Record<string, string>;
    const all = (propsOf(n)[k] ?? []) as Paint[];
    return paintsOf(n, k).map((f) => {
      const at = `${k}[${all.indexOf(f)}]`;
      if (f.kind === "solid") return { ...f, color: bind[`${at}.color`] ?? f.color };
      if (f.kind !== "linear" && f.kind !== "radial") return f;
      return {
        ...f,
        stops: f.stops.map((x, j) => ({ ...x, color: bind[`${at}.stops[${j}].color`] ?? x.color })),
      };
    });
  };
  const paintKey = (n: Node) => JSON.stringify([paintsAsWritten(n, "fills"), paintsAsWritten(n, "strokes")]);
  /**
   * Whether classes draw a path's look over its base's drawing. Shapes, one per paint, keep their own paints. Else
   * its gradients are attributes of its svg: a solid class wins over one (fill-none too), and a gradient no class is.
   */
  const classDraws = (base: Node, look: Node) => {
    if (layered(base) || layered(look)) return paintKey(base) === paintKey(look);
    return (["fills", "strokes"] as const).every((k) => {
      const [b, l] = [paintsAsWritten(base, k)[0], paintsAsWritten(look, k)[0]];
      if (l?.kind === "solid" || (!l && k === "fills")) return true;
      // a solid stroke a look takes away stays drawn, as on any layer (no class undoes one); a gradient one too
      return JSON.stringify(l) === JSON.stringify(b) || (!l && b?.kind === "solid");
    });
  };
  /** What code draws of a box's strokes as SVG, which a class cannot change: a change to it is one code cannot draw. */
  const svgKey = (n: Node | undefined) => {
    if (!n || n.kind === "path" || !svgStrokes(n)) return "";
    const p = propsOf(n);
    // a bound width or corner is its variable, in whatever mode; bands are cut by the box's corners, whatever they
    // are; an edge's stroke is drawn round its own
    const bind = (n.props.bind ?? {}) as Record<string, string>;
    const corner = Array.isArray(p.strokeWidths) ? undefined : (bind.radius ?? p.radius);
    return JSON.stringify([
      paintsAsWritten(n, "strokes"),
      bind.strokeWidth ?? p.strokeWidth,
      p.strokeWidths,
      p.strokeDash,
      p.strokeCap,
      p.strokeJoin,
      corner,
    ]);
  };
  const blending = (k: Node): boolean =>
    (typeof k.props.blend === "string" && k.props.blend !== "normal") || blends(k);
  /** Whether anything a layer holds blends with what is under it. */
  const blends = (n: Node): boolean => childrenOf(doc, n.id as Id).some(blending);
  /**
   * The same, in a component's file, where what instances put in a slot inside the layer counts too: true when
   * every instance's does, else the instances whose does.
   */
  const blendsIn = (n: Node, scope: Scope): boolean | Node[] => {
    const c = scope.comp;
    if (blends(n) || !c) return blends(n);
    const inside = (id: string) => {
      for (let x = doc.nodes.get(id as Id); x; x = x.parent ? doc.nodes.get(x.parent) : undefined)
        if (x.id === n.id) return true;
      return false;
    };
    const holes = c.holes.filter((h) => inside(h.slot));
    const all = [...source.nodes.values()].filter((i) => i.kind === "instance" && i.props.component === c.id);
    const some = all.filter((i) =>
      childrenOf(source, i.id as Id).some((k) => {
        const drawn = doc.nodes.get(k.id);
        const hole = c.holes.find((h) => drawn?.parent === `${i.id}/${h.slot}`) ?? c.holes[0];
        return !!drawn && !!hole && holes.includes(hole) && blending(drawn);
      }),
    );
    return some.length > 0 && some.length === all.length ? true : some;
  };
  /**
   * An svg definition's id, unique per drawing: with React.useId in a component, by the target's name in a page. A
   * breakpoint's copy of an instance draws what it holds again, in the same drawing, so its ids end with the copy's.
   */
  function svgId(name: string, scope: Scope) {
    const local = `${name}${scope.copy ?? ""}`.replace(/[^a-z0-9_]/g, "-");
    scope.ids.push(local);
    const at = `kg-${target.replace(/[^a-z0-9_]/g, "-")}-${local}`;
    return expand
      ? { id: `id="${at}"`, url: `"url(#${at})"` }
      : { id: `id={\`\${_uid}-${local}\`}`, url: `{\`url(#\${_uid}-${local})\`}` };
  }
  /**
   * A gradient paint, laid over `box` (a layer's design size) as Klein lays it; with no box, over the shape it paints
   * (SVG's objectBoundingBox), which is the same when the shape is the layer's box and fits it at any size.
   */
  function svgGradient(
    n: Node,
    f: Paint,
    field: string,
    name: string,
    pad: string,
    scope: Scope,
    box?: { w: number; h: number },
  ) {
    if (f.kind !== "linear" && f.kind !== "radial") return;
    const { id, url } = svgId(name, scope);
    const tag = f.kind === "linear" ? "linearGradient" : "radialGradient";
    const where =
      f.kind === "linear"
        ? `x1="${unit(f.from[0])}" y1="${unit(f.from[1])}" x2="${unit(f.to[0])}" y2="${unit(f.to[1])}"`
        : `cx="${unit(f.center[0])}" cy="${unit(f.center[1])}" r="${unit(f.radius)}"`;
    const stops = f.stops.map((s, j) => {
      const v = variable(n, `${field}.stops[${j}].color`, "color");
      if (v) return `${pad}      <stop offset="${unit(s.at)}" className="[stop-color:var(--color-${v})]" />`;
      const c = hex(s.color);
      const alpha = Number.parseInt(c.slice(7, 9) || "FF", 16) / 255;
      return `${pad}      <stop offset="${unit(s.at)}" stopColor="${c.slice(0, 7)}"${alpha < 1 ? ` stopOpacity="${unit(alpha)}"` : ""} />`;
    });
    return {
      url,
      defs: [
        `${pad}    <${tag} ${id}${box ? ` gradientUnits="userSpaceOnUse" gradientTransform="scale(${num(box.w || 1)} ${num(box.h || 1)})"` : ""} ${where}>`,
        ...stops,
        `${pad}    </${tag}>`,
      ],
    };
  }
  /**
   * A box's or a line's strokes when CSS cannot draw them, a gradient or several: an svg in it, under what it holds,
   * each stroke as Klein draws it (render/src/svg.ts), on the edge or, when the sides differ, in bands inside. It is
   * sized by the box, so it fits one that is not its design size; a line's gradient is laid along its design length.
   */
  function strokeOverlay(n: Node, scope: Scope, pad: string, under: boolean): string[] {
    const p = propsOf(n);
    const strokes = paintsOf(n, "strokes");
    const defs: string[] = [];
    const paint = (s: Paint, i: number, prop: "fill" | "stroke", box?: { w: number; h: number }) => {
      const g = svgGradient(n, s, `strokes[${i}]`, `${n.id}-s${i}`, pad, scope, box);
      if (!g)
        return ` className="${prop}-${colour(n, `strokes[${i}].color`, (s as { color: string }).color)}"`;
      defs.push(...g.defs);
      return ` ${prop}=${g.url}`;
    };
    let shapes: string[];
    const banded = Array.isArray(p.strokeWidths) && (n.kind === "frame" || n.kind === "rect");
    if (banded) {
      // the bands clip each stroke, which paints the whole box, so a gradient spans the box as in Klein
      const [t, r, b, l] = p.strokeWidths as [number, number, number, number];
      const clip = svgId(`${n.id}-sides`, scope);
      const bands = [
        t > 0 && `<rect width="100%" height="${num(t)}" />`,
        r > 0 && `<rect x="100%" width="${num(r)}" height="100%" transform="translate(${num(-r)} 0)" />`,
        b > 0 && `<rect y="100%" width="100%" height="${num(b)}" transform="translate(0 ${num(-b)})" />`,
        l > 0 && `<rect width="${num(l)}" height="100%" />`,
      ].filter((x) => typeof x === "string");
      defs.push(
        `${pad}    <clipPath ${clip.id}>`,
        ...bands.map((x) => `${pad}      ${x}`),
        `${pad}    </clipPath>`,
      );
      shapes = strokes.map(
        (s, i) => `${pad}  <rect width="100%" height="100%" clipPath=${clip.url}${paint(s, i, "fill")} />`,
      );
    } else {
      if (p.clip)
        warn(`"${n.name}" clips what it holds, and in code that clips the outer half of its strokes too`);
      const shape =
        n.kind === "ellipse"
          ? `<ellipse cx="50%" cy="50%" rx="50%" ry="50%"`
          : n.kind === "line"
            ? `<line x2="100%"`
            : `<rect width="100%" height="100%"${typeof p.radius === "number" && p.radius > 0 ? ` rx="${num(p.radius)}"` : ""}`;
      // a line has no height for a gradient to span, so it spans the line's design length, as Klein's does
      const box =
        n.kind === "line" ? { w: typeof p.w === "number" ? p.w : (boxOf(n.id)?.w ?? 0), h: 0 } : undefined;
      // a bound corner or width follows its variable, in every mode, as the box's own corners do
      const corner = n.kind === "frame" || n.kind === "rect" ? variable(n, "radius", "number") : undefined;
      const wide = variable(n, "strokeWidth", "number");
      const bound = [corner && `[rx:var(--${corner})]`, wide && `[stroke-width:var(--${wide})]`]
        .filter(Boolean)
        .join(" ");
      shapes = strokes.map((s, i) => {
        const drawn = paint(s, i, "stroke", box);
        const painted = !bound
          ? drawn
          : drawn.startsWith(" className=")
            ? drawn.replace('className="', `className="${bound} `)
            : `${drawn} className="${bound}"`;
        return `${pad}  ${shape} fill="none"${painted} strokeWidth="${num(Number(p.strokeWidth) || 0)}"${capOf(p)}${dashOf(p)} />`;
      });
    }
    // under what the box holds, in the box's stacking context; with none, a blend in it blends with what is behind
    // the box, and the strokes are drawn over what the box holds that is not placed itself
    if (!under) warn(`"${n.name}" holds a layer that blends; code draws its strokes over what it holds`);
    return [
      // bands are inside the box, cut by its corners (shortcut: their inner corners stay square, where Klein rounds
      // them by the radius less the widest side); an svg with no height is not drawn, and a line has none
      `${pad}<svg className="absolute inset-0${under ? " -z-1" : ""} ${banded ? "overflow-hidden rounded-[inherit]" : "overflow-visible"} pointer-events-none" width="100%" height="${n.kind === "line" ? 1 : "100%"}" aria-hidden="true">`,
      ...(defs.length ? [`${pad}  <defs>`, ...defs, `${pad}  </defs>`] : []),
      ...shapes,
      `${pad}</svg>`,
    ];
  }

  // --- elements -------------------------------------------------------------------------------------------
  /**
   * `ids`: the gradients drawn in it, each id made unique per drawing with React.useId (a component draws many
   * times). `open`: the class props with no default, which show the variant's and the state's classes when not given.
   * `stages`: in a breakpoint's copy of an instance, the stages (the base, then each breakpoint) it shows at, where
   * what it holds is drawn; `copy` ends the ids of what it holds.
   */
  type Scope = {
    comp?: Component;
    root: string;
    button: boolean;
    tables: string[];
    ids: string[];
    open: Set<string>;
    stages?: boolean[];
    copy?: string;
  };
  const tagOf = (n: Node, scope: Scope) => {
    const p = propsOf(n);
    if (n.kind === "text") {
      if (/\b(title|heading)\b/i.test(n.name)) return (p.size as number) >= 24 ? "h1" : "h2";
      return p.w === "hug" ? "span" : "p";
    }
    if (n.kind === "image") return "img";
    if (n.kind === "path") return "svg";
    // expanded, an instance is named for what it is by its component too
    const from = expand ? source.nodes.get(n.id.split("/").at(-1) as Id) : undefined;
    const name =
      from?.kind === "instance"
        ? `${n.name} ${source.nodes.get(from.props.component as Id)?.name ?? ""}`
        : n.name;
    for (const [re, tag] of ELEMENTS) if (re.test(name) && !(tag === "button" && scope.button)) return tag;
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
  const prefixed = (prefix: string, cs: string) =>
    cs
      .split(" ")
      .filter(Boolean)
      .map((x) => `${prefix}${x}`)
      .join(" ");
  /** The groups whose classes differ between two class maps, with `b`'s classes (a removed `hidden` shows again). */
  const diff = (a: Classes, b: Classes, display: string) => {
    const out: string[] = [];
    for (const k of new Set([...a.keys(), ...b.keys()])) {
      const x = (a.get(k) ?? []).join(" ");
      const y = (b.get(k) ?? []).join(" ");
      if (x === y) continue;
      if (y) out.push(y);
      else if (k === "visible") out.push(display);
      else out.push(...(a.get(k) ?? []).map(undo).filter((s): s is string => !!s));
    }
    return out.join(" ");
  };
  /** A class that puts back what `cls` changed, where one exists. */
  const undo = (cls: string): string | undefined =>
    cls === "flex-wrap"
      ? "flex-nowrap"
      : cls === "overflow-hidden"
        ? "overflow-visible"
        : cls.startsWith("opacity-")
          ? "opacity-100"
          : cls.startsWith("shadow-")
            ? "shadow-none"
            : cls.startsWith("rounded-")
              ? "rounded-none"
              : cls.startsWith("bg-")
                ? "bg-transparent"
                : undefined;
  const display = (n: Node) =>
    isFlex(n) ? "flex" : n.kind === "text" && n.props.w === "hug" ? "inline" : "block";

  /** A text's words, split where its runs change weight, size, colour, font, underline or link. */
  function textBody(n: Node, content: string): string {
    const runs = (Array.isArray(n.props.runs) ? n.props.runs : []) as Record<string, unknown>[];
    if (!runs.length) return jsxText(content);
    const cuts = new Set([0, content.length]);
    for (const r of runs) {
      cuts.add(Math.max(0, Math.min(content.length, Number(r.start))));
      cuts.add(Math.max(0, Math.min(content.length, Number(r.end))));
    }
    const at = [...cuts].sort((a, b) => a - b);
    const parts: string[] = [];
    for (let i = 0; i + 1 < at.length; i++) {
      const [a, b] = [at[i] as number, at[i + 1] as number];
      const words = content.slice(a, b);
      if (!words) continue;
      const on = runs.filter((r) => Number(r.start) <= a && Number(r.end) >= b);
      const cls: string[] = [];
      let link: string | undefined;
      for (const r of on) {
        if (typeof r.weight === "number") cls.push(`font-[${num(r.weight)}]`);
        if (typeof r.size === "number") cls.push(`text-[${px(r.size)}]`);
        if (typeof r.color === "string" && HEX.test(r.color)) cls.push(`text-[${hex(r.color)}]`);
        if (typeof r.font === "string") {
          const f = fontClass(r.font);
          if (f) cls.push(f);
        }
        if (r.italic === true) cls.push("italic");
        if (r.italic === false) cls.push("not-italic");
        if (r.underline === true) cls.push("underline");
        if (typeof r.link === "string" && LINK.test(r.link)) link = r.link;
      }
      const body = jsxText(words);
      const c = cls.length ? ` ${attr("className", cls.join(" "))}` : "";
      parts.push(
        link ? `<a ${attr("href", link)}${c}>${body}</a>` : cls.length ? `<span${c}>${body}</span>` : body,
      );
    }
    return parts.join("");
  }

  /** One node and what is inside it, as JSX lines. `addr` is the node's id in `doc`. */
  function element(n: Node, scope: Scope, depth: number, bare = false): string[] {
    const pad = "  ".repeat(depth);
    const p = propsOf(n);
    const raw = source.nodes.get(n.id as Id);
    const place = placeOf(n, scope.root);
    // an instance that is a call of its component, or a component drawn where it was made
    const comp =
      raw?.kind === "instance" && callable(raw)
        ? (raw.props.component as Id)
        : !expand && raw?.kind === "frame" && raw.props.component === true && n.id !== scope.root
          ? raw.id
          : undefined;
    if (place === "none" && p.visible && n.parent !== null) {
      const parent = parentOf(n);
      if (parent?.kind === "frame" && !isFlex(parent) && !n.props.constraints)
        warn(`"${parent.name}" has no auto layout: its children are placed absolutely and will not reflow`);
    }
    // inside a component, a node a boolean property shows or hides, or an instance a property swaps
    const wraps = bare
      ? []
      : (scope.comp?.properties.filter((q) => q.node === n.id && q.type !== "text") ?? []);
    if (wraps.length) {
      let inner = element({ ...n, props: { ...n.props, visible: true } }, scope, depth + 1, true);
      if (!inner.length) inner = [`${pad}  null`];
      for (const q of wraps.toReversed())
        if (q.type === "boolean" || raw?.kind === "instance")
          inner = [`${pad}${q.prop} ${q.type === "boolean" ? "&&" : "??"} (`, ...inner, `${pad})`];
      return [`${pad}{${(inner[0] as string).trimStart()}`, ...inner.slice(1, -1), `${inner.at(-1)}}`];
    }
    if (comp && raw) return call(n, raw, comp, scope, depth, place);
    if (n.props.mask === true && n.kind !== "frame") return []; // a mask is drawn as its siblings' clip-path
    const variants = scope.comp?.combos ?? [];
    // breakpoints are the exported page's: a component's own file has none, and its calls are sized by the page
    const lv = scope.comp ? [] : levels;
    const shownSomewhere =
      p.visible ||
      !!scope.comp?.slots.get(n.id)?.some((s) => s.groups.has("visible")) ||
      variants.some((v) => vnode(v.inst, n, scope)?.props.visible !== false) ||
      lv.some((l) => vnode(l.inst, n, scope)?.props.visible !== false);
    if (!shownSomewhere) return [];

    const tag = tagOf(n, scope);
    const svg = strokesAsSvg(n);
    // strokes in an svg of the box's own are drawn under what it holds, as Klein draws them: in a stacking context
    // of the box's, unless something in it blends, which would then blend with the box alone
    const overlay = n.kind !== "path" && svgStrokes(n);
    const blend = overlay ? blendsIn(n, scope) : false;
    const under = overlay && blend !== true;
    if (under && Array.isArray(blend))
      for (const i of blend)
        warn(`"${i.name}" puts a layer that blends in "${n.name}"; code blends it with that box alone`);
    const all = classes(n, place);
    const isRoot = n.id === scope.root;
    const slots = scope.comp?.slots.get(n.id) ?? [];
    const slotted = new Set(slots.flatMap((s) => (s.kind === "class" ? [...s.groups] : [])));
    if (isRoot && scope.comp) for (const k of OUTER) slotted.add(k);
    if (booleanNode(n, scope)) slotted.add("visible");
    const extra: string[] = [];
    // variants: the groups that differ by variant come from a table keyed by the variant's values
    let constant = all;
    let contentTable: string | undefined;
    let heldTable: string | undefined;
    if (scope.comp && variants.length > 1) {
      const c = scope.comp;
      const rest = (v: Combo) => c.axes.map((a) => v.values[a.axis]).join(" ");
      const plain = variants.filter((v) => !c.states.includes(v.values.state as string));
      const at = new Map(variants.map((v) => [v, vnode(v.inst, n, scope)]));
      const cls = new Map(
        variants.map((v) => {
          const m = at.get(v);
          return [v, m ? classes(m, placeOf(m, v.inst), svg) : new Map()] as const;
        }),
      );
      const groups = new Set(plain.flatMap((v) => [...(cls.get(v)?.keys() ?? [])]));
      const varying = new Set(
        [...groups].filter(
          (g) => new Set(plain.map((v) => (cls.get(v)?.get(g) ?? []).join(" "))).size > 1 && !slotted.has(g),
        ),
      );
      constant = new Map([...all].filter(([g]) => !varying.has(g)));
      /** A variant's states as classes, for the groups `keep` takes. */
      const stated = (v: Combo, keep: (g: string) => boolean) => {
        const only = (m: Classes) => new Map([...m].filter(([g]) => keep(g)));
        const out: string[] = [];
        for (const s of c.states) {
          const sv = variants.find(
            (o) => o.values.state === s && c.axes.every((a) => o.values[a.axis] === v.values[a.axis]),
          );
          const theirs = sv && cls.get(sv);
          const how = STATES[s];
          if (!theirs || !how) continue;
          const button =
            (scope.comp && tagOf(doc.nodes.get(scope.root as Id) as Node, { ...scope, button: false })) ===
            "button";
          const prefix = isRoot
            ? (button && how.buttonSelf) || how.self
            : (button && how.buttonGroup) || how.group;
          const d = diff(only(cls.get(v) as Classes), only(theirs), display(n));
          if (d) out.push(prefixed(prefix, d));
        }
        return out;
      };
      const table = new Map<string, string>();
      for (const v of plain)
        table.set(
          rest(v),
          [pick(cls.get(v) as Classes, varying), ...stated(v, (g) => !slotted.has(g))]
            .filter(Boolean)
            .join(" "),
        );
      if (new Set(table.values()).size > 1 || [...table.values()].some(Boolean))
        extra.push(`\${${tableOf(scope, table)}[v] ?? ""}`);
      // a layer an instance overrides: that instance passes its own classes, which Klein lays over every variant
      // and state; an instance that does not shows the component's, which may differ by variant and state
      const held = slots.find((s) => s.kind === "class");
      if (held) {
        const own = new Map<string, string>();
        for (const v of plain)
          own.set(
            rest(v),
            [pick(cls.get(v) as Classes, held.groups), ...stated(v, (g) => held.groups.has(g))]
              .filter(Boolean)
              .join(" "),
          );
        if ([...own.values()].some((x) => x !== pick(all, held.groups))) {
          heldTable = tableOf(scope, own);
          scope.open.add(held.prop);
        }
      }
      const texts = n.kind === "text" ? variantTexts(c, n) : undefined;
      if (texts) contentTable = tableOf(scope, texts);
    }
    // a responsive set: each narrower breakpoint's differences under max-[width]:
    let previous = all;
    for (const l of lv) {
      const m = vnode(l.inst, n, scope);
      if (!m) continue;
      const mine = classes(m, placeOf(m, l.inst), svg);
      const d = diff(previous, mine, display(n));
      if (d) extra.push(prefixed(`max-[${px(l.max)}]:`, d));
      if (n.kind === "text" && m.props.content !== p.content)
        warn(`"${n.name}" says something else at ${l.width} px; code keeps the widest breakpoint's text`);
      previous = mine;
    }
    const states = expand ? stateRoot(n.id) : undefined;
    const own = states?.at === n.id;
    const copies = (states?.copies ?? []).map(([s, copy]) => {
      const at = own ? copy : `${copy}/${n.id.slice((states?.at.length ?? 0) + 1)}`;
      return [s, copy, doc.nodes.get(at as Id)] as const;
    });
    if (states) {
      const outer = (c: Classes) => new Map([...c].filter(([g]) => !OUTER.has(g)));
      for (const [s, copy, m] of copies) {
        const how = STATES[s];
        if (!how || s === "disabled" || !m) continue;
        const d = diff(outer(all), outer(classes(m, placeOf(m, copy), svg)), display(n));
        if (d) extra.push(prefixed(own ? how.self : how.group, d));
      }
      if (own) extra.unshift("group");
    }
    // the variants', the states' and the breakpoints' looks of the node
    const looks = [...[...variants, ...lv].map((v) => vnode(v.inst, n, scope)), ...copies.map((c) => c[2])];
    if (
      !svg &&
      n.kind !== "path" &&
      looks.some((m) => m && (svgStrokes(m) || (m.kind === "image" && pastCss(m))))
    )
      warn(
        `"${n.name}" gets a gradient stroke or several in a variant, a state or at a width; code draws only its first solid stroke there`,
      );
    const base = joinClasses(constant, slotted);
    const extras = [
      ...(isRoot && scope.comp?.states.length ? ["group"] : []),
      ...(under ? ["isolate"] : []),
      ...slots
        .filter((s) => s.kind === "class")
        .map((s) => (heldTable ? `\${${s.prop} ?? ${heldTable}[v] ?? ""}` : `\${${s.prop}}`)),
      ...extra,
      ...(isRoot && scope.comp ? [`\${className}`] : []),
    ];
    const dynamic = extras.some((e) => e.startsWith("${"));
    const joined = [base, ...extras].filter(Boolean).join(" ");
    const className = dynamic ? `className={\`${joined}\`}` : joined ? attr("className", joined) : "";
    const attrs = [
      className,
      ...(trace && isRoot && scope.comp ? ["data-klein={klein}"] : traceAttr(n.id, scope)),
    ].filter(Boolean);
    if (typeof n.props.mode === "string" && LABEL.test(n.props.mode))
      attrs.push(attr("data-mode", n.props.mode));
    if (tag === "button") attrs.unshift('type="button"');
    if (
      expand &&
      tag === "button" &&
      raw?.kind === "instance" &&
      record(raw.props.variant).state === "disabled"
    )
      attrs.push("disabled");
    if (isRoot && scope.comp?.states.includes("disabled"))
      attrs.push(tag === "button" ? "disabled={disabled}" : 'data-disabled={disabled ? "" : undefined}');

    if (n.kind === "text") {
      const slot = slots.find((s) => s.kind === "content");
      // Klein's order: a property's or an override's words, else the variant's, else the component's own
      const content = contentTable
        ? `{${[slot?.prop, `${contentTable}[v]`, JSON.stringify(String(p.content))].filter(Boolean).join(" ?? ")}}`
        : slot
          ? `{${slot.prop}}`
          : textBody(n, String(p.content));
      return [`${pad}<${tag} ${attrs.join(" ")}>${content}</${tag}>`];
    }
    if (n.kind === "path") {
      // the outline's own units: its w and h when it scales with its box (a resized instance, a scale or stretch
      // constraint), stretched to fill it; else the box it is laid out in, drawn as written (core's pathScale)
      const box = boxOf(n.id);
      const c = record(p.constraints);
      const stretches = [c.h, c.v].some((k) => k === "scale" || k === "stretch");
      const scales = !!box && !!pathScale(p, box);
      const own = typeof p.w === "number" && typeof p.h === "number" && (scales || (stretches && !box));
      const w = own ? (p.w as number) : (box?.w ?? (typeof p.w === "number" ? p.w : 0));
      const h = own ? (p.h as number) : (box?.h ?? (typeof p.h === "number" ? p.h : 0));
      const fit =
        own || (stretches && !scales && box?.w === p.w && box?.h === p.h)
          ? ` preserveAspectRatio="none"`
          : "";
      const slot = slots.find((s) => s.kind === "d");
      const d = slot ? `d={${slot.prop}}` : attr("d", PATH_DATA.test(String(p.d)) ? String(p.d) : "");
      const cap = capOf(p) + (p.fillRule === "evenodd" ? ` fillRule="evenodd"` : "");
      const dash = dashOf(p);
      const fills = paintsOf(n, "fills");
      const strokes = paintsOf(n, "strokes");
      const defs: string[] = [];
      /** A paint as an attribute that names its gradient, or as its class when it is a colour. */
      const paint = (f: Paint, field: string, name: string, prop: "fill" | "stroke") => {
        const g = svgGradient(n, f, field, name, pad, scope, { w, h });
        if (!g) return ` className="${prop}-${colour(n, `${field}.color`, (f as { color: string }).color)}"`;
        defs.push(...g.defs);
        return ` ${prop}=${g.url}`;
      };
      let paintOwn = "";
      let shapes = [`${pad}  <path ${d}${cap}${dash} />`];
      if (layered(n))
        shapes = [
          ...fills.map(
            (f, i) => `${pad}  <path ${d}${cap}${paint(f, `fills[${i}]`, `${n.id}-f${i}`, "fill")} />`,
          ),
          ...strokes.map((s, i) => {
            const drawn = paint(s, `strokes[${i}]`, `${n.id}-s${i}`, "stroke");
            const none = drawn.startsWith(" className=")
              ? drawn.replace('className="', 'className="fill-none ')
              : ` fill="none"${drawn}`;
            return `${pad}  <path ${d}${cap}${dash}${none} />`;
          }),
        ];
      else {
        // on the svg, which the path inherits from: a solid class there (an override's, a state's) wins over it
        const f = fills[0] && gradientFill(n) ? paint(fills[0], "fills[0]", n.id, "fill") : "";
        const s =
          strokes[0] && strokes[0].kind !== "solid"
            ? paint(strokes[0], "strokes[0]", `${n.id}-s0`, "stroke")
            : "";
        paintOwn = f + s;
      }
      const image = (m: Node | undefined) =>
        !!m && ((propsOf(m).fills ?? []) as Paint[]).some((f) => f.kind === "image");
      if (image(n)) warn(`"${n.name}" is a path filled with an image; code draws no image in a path`);
      else if (looks.some(image))
        warn(
          `"${n.name}" is a path that a variant, a state or a width fills with an image; code draws no image in a path`,
        );
      if (looks.some((m) => m && !classDraws(n, m)))
        warn(
          layered(n) || looks.some((m) => m && layered(m))
            ? `"${n.name}" is a path with several fills or strokes that a variant, a state or a width changes; code cannot draw the change`
            : `"${n.name}" is a path that a variant, a state or a width gives another gradient; code cannot draw it`,
        );
      return [
        `${pad}<svg ${attrs.join(" ")}${paintOwn} viewBox="0 0 ${num(w)} ${num(h)}"${fit} overflow="visible" aria-hidden="true">`,
        ...(defs.length ? [`${pad}  <defs>`, ...defs, `${pad}  </defs>`] : []),
        ...shapes,
        `${pad}</svg>`,
      ];
    }
    if (n.kind === "image") {
      if (pastCss(n))
        warn(
          `"${n.name}" is an image with a gradient stroke or several; code draws only its first solid stroke`,
        );
      const asset = /^[0-9a-f]{64}$/.test(String(p.asset)) ? String(p.asset) : "";
      // shortcut: the image is referred to by its hash; copy the document's .assets folder beside the code
      return [`${pad}<img ${[...attrs, attr("src", `./assets/${asset}`), attr("alt", n.name)].join(" ")} />`];
    }
    const inner = { ...scope, button: scope.button || tag === "button" };
    let kids = childrenOf(doc, n.id as Id).flatMap((child) => element(child, inner, depth + 1));
    // a slot of the component being written: what an instance passes, else its own content
    const hole = scope.comp?.holes.find((h) => h.slot === n.id);
    if (hole)
      kids = kids.length
        ? [
            `${pad}  {${hole.prop} ?? (`,
            `${pad}    <>`,
            ...kids.map((l) => `    ${l}`),
            `${pad}    </>`,
            `${pad}  )}`,
          ]
        : [`${pad}  {${hole.prop}}`];
    if (overlay) {
      if (looks.some((m) => m && svgKey(m) !== svgKey(n)))
        warn(
          `"${n.name}" has strokes CSS cannot draw, which a variant, a state or a width changes; code cannot draw the change`,
        );
      kids = [...strokeOverlay(n, scope, `${pad}  `, under), ...kids];
    }
    const open = attrs.length ? `<${tag} ${attrs.join(" ")}` : `<${tag}`;
    return kids.length ? [`${pad}${open}>`, ...kids, `${pad}</${tag}>`] : [`${pad}${open} />`];
  }
  /** The node at the same place in a variant's or a breakpoint's drawing. */
  function vnode(inst: Id, n: Node, scope: Scope): Node | undefined {
    if (n.id === scope.root) return doc.nodes.get(inst);
    // inside the target, a node's address is its own; under the drawing, it is <instance>/<addr>
    return doc.nodes.get(`${inst}/${n.id}` as Id);
  }
  /** What a component's node is in each variant it is drawn in, keyed as its tables are read, where they differ. */
  function byVariant(
    c: Component,
    path: string,
    of: (m: Node | undefined, inst: Id, values: Record<string, string>) => string,
  ) {
    const values = new Map(
      c.combos
        // shortcut: state variants are left out, until a state changes a nested instance or a text
        .filter((v) => !c.states.includes(v.values.state as string))
        .map((v) => [
          c.axes.map((a) => v.values[a.axis]).join(" "),
          of(doc.nodes.get(`${v.inst}/${path}` as Id), v.inst, v.values),
        ]),
    );
    return new Set(values.values()).size > 1 ? values : undefined;
  }
  /** A boolean property's node is shown by the property, laid over the variant; its default follows the variant. */
  const booleanNode = (n: Node, scope: Scope) =>
    !!scope.comp?.properties.some((q) => q.node === n.id && q.type === "boolean");
  /** Adds a table by variant to the component's file, and gives its name. */
  const tableOf = (scope: Scope, values: Map<string, string>) => {
    const name = `t${scope.tables.length}`;
    scope.tables.push(
      `  const ${name}: Record<string, string> = ${JSON.stringify(Object.fromEntries(values))};`,
    );
    return name;
  };
  const variantTexts = (c: Component, n: Node) =>
    byVariant(c, n.id, (m) => String(m?.props.content ?? propsOf(n).content));
  /** Inside a component: a nested instance's place, size and visibility by variant (one shows a button, one hides it). */
  function variantTable(n: Node, scope: Scope): string | undefined {
    const c = scope.comp;
    const groups = new Set([...OUTER, ...(booleanNode(n, scope) ? [] : ["visible"])]);
    const values =
      c && byVariant(c, n.id, (m, inst) => (m ? pick(classes(m, placeOf(m, inst)), groups) : ""));
    return values && tableOf(scope, values);
  }

  /**
   * The components whose states draw the layer at `path` in `c`, with its path in each and the variant picked
   * there: `c`, as the instance `raw` picks it, and each one that an instance on the way calls.
   */
  const owners = (
    c: Component,
    path: string,
    raw: Node,
    pick: unknown = raw.props.variant,
    around: [Node, string][] = [],
  ): [Component, string, unknown][] => {
    const [head, ...tail] = path.split("/");
    const inner = tail.length ? source.nodes.get(head as Id) : undefined;
    if (inner?.kind !== "instance" || !isComponent(inner.props.component)) return [[c, path, pick]];
    // the variant the nested instance shows: its own, under what each instance around it picks, the outermost last
    const outer = [...around, [raw, ""] as [Node, string]].map(([o, p]): [Node, string] => [
      o,
      p ? `${p}/${head}` : (head as string),
    ]);
    const shown = Object.assign(
      {},
      record(inner.props.variant),
      ...outer.toReversed().map(([o, p]) => record(o.props[`o:${p}:variant`])),
    );
    return [
      [c, path, pick],
      ...owners(componentOf(inner.props.component as Id), tail.join("/"), inner, shown, outer),
    ];
  };
  /**
   * An instance written as a call of its component, with its variant, properties, overrides and slot content. In a
   * responsive page, `shown` is where this call of it shows: one call for each variant it picks across breakpoints.
   */
  function call(
    n: Node,
    raw: Node,
    comp: Id,
    scope: Scope,
    depth: number,
    place: Place,
    shown?: string,
    from: Node = n,
  ): string[] {
    const pad = "  ".repeat(depth);
    const p = propsOf(n);
    const c = componentOf(comp);
    // placed as the component draws its root: strokes it draws in an svg are placed from it, whatever this
    // instance's own strokes are
    const root = doc.nodes.get(comp);
    const svg = root && strokesAsSvg(root);
    const own = classes(n, place, svg);
    let outer = pick(own, OUTER);
    // a responsive screen: where the call sits and how big it is, per breakpoint
    const lv = scope.comp ? [] : levels;
    let previous = own;
    for (const l of lv) {
      const m = vnode(l.inst, n, scope);
      if (!m) continue;
      const mine = classes(m, placeOf(m, l.inst), svg);
      const d = diff(
        new Map([...previous].filter(([g]) => OUTER.has(g))),
        new Map([...mine].filter(([g]) => OUTER.has(g))),
        "block",
      );
      if (d) outer = `${outer} ${prefixed(`max-[${px(l.max)}]:`, d)}`.trim();
      previous = mine;
    }
    if (lv.length && shown === undefined) {
      // where it shows, and the variant it picks there: a breakpoint's layers may pick another, replacing it whole
      const stages = [n, ...lv.map((l) => vnode(l.inst, n, scope))];
      const page = topSource as Node; // levels exist only for a responsive set exported itself
      const layers = lv.map((l) => layersOf(page, variantOf(page, { width: String(l.width) })));
      const picks = [
        raw.props.variant,
        ...layers.map((ls) => ls.reduce<unknown>((v, l) => l[`o:${n.id}:variant`] ?? v, raw.props.variant)),
      ];
      const component = source.nodes.get(comp) as Node;
      // what it shows at each stage: a variant, or nothing; where a copy holding it does not show, either will do
      const keys = stages.map((m, i) =>
        scope.stages?.[i] === false
          ? null
          : m && m.props.visible !== false
            ? JSON.stringify(variantOf(component, picks[i]))
            : undefined,
      );
      const carried = new Set(["variant", "x", "y", "w", "h", "absolute", "visible"]);
      // a component made here: its own layers are the page's, which a breakpoint may change too
      const within = (id: Id): Id[] =>
        childrenOf(source, id).flatMap((k) => [k.id as Id, ...within(k.id as Id)]);
      const made = raw.kind === "instance" ? [] : within(raw.id as Id);
      lv.forEach((l, i) => {
        const more = (layers[i] ?? []).some((layer) =>
          Object.keys(layer).some(
            (k) =>
              k.startsWith(`o:${n.id}/`) ||
              (k.startsWith(`o:${n.id}:`) && !carried.has(k.slice(`o:${n.id}:`.length))) ||
              made.some((d) => k.startsWith(`o:${d}:`) || k.startsWith(`o:${d}/`)),
          ),
        );
        if (more)
          warn(
            `"${page.name}" changes "${raw.name}" at ${l.width} px beyond its variant, place and size; code draws those changes as at the widest breakpoint`,
          );
      });
      const cared = keys.flatMap((k, i) => (k === null ? [] : [i]));
      const visibility = (key: string) => {
        let on = keys[cared[0] as number] === key;
        const out = on ? [] : ["hidden"];
        for (const i of cared.slice(1)) {
          const now = keys[i] === key;
          if (now !== on)
            out.push(`max-[${px((lv[i - 1] as Level).max)}]:${now ? display(stages[i] as Node) : "hidden"}`);
          on = now;
        }
        return out.join(" ");
      };
      // a copy per variant it shows, each where it shows it, drawn as at the first of those stages
      const distinct = [...new Set(keys.filter((k): k is string => typeof k === "string"))];
      return distinct.flatMap((key, j) => {
        const i = keys.indexOf(key);
        const copy = `${scope.copy ?? ""}${distinct.length > 1 ? `-${j}` : ""}`;
        return call(
          n,
          { ...raw, props: { ...raw.props, variant: picks[i] } },
          comp,
          { ...scope, stages: keys.map((k) => k === key), copy },
          depth,
          place,
          visibility(key),
          stages[i] as Node,
        );
      });
    }
    if (shown) outer = `${outer} ${shown}`.trim();
    const table = variantTable(n, scope);
    const args = [table ? `className={${table}[v] ?? ""}` : attr("className", outer)];
    if (trace) args.push(scope.comp ? `klein={k(${JSON.stringify(n.id)})}` : attr("klein", n.id));
    const picked = record(raw.props.variant);
    for (const a of c.axes) {
      const v = picked[a.axis];
      const own = typeof v === "string" && a.values.includes(v) ? v : (a.values[0] as string);
      // inside a component, a variant of it may pick another variant of this one (a featured card's button)
      // a resolved instance keeps no pick of its own, so it is read from the variant layers: a layer's replaces it whole
      const outer = scope.comp && source.nodes.get(scope.comp.id);
      const byOuter =
        scope.comp &&
        outer &&
        byVariant(scope.comp, n.id, (_m, _inst, values) => {
          const chosen = layersOf(outer, values).reduce<unknown>(
            (p, l) => l[`o:${n.id}:variant`] ?? p,
            raw.props.variant,
          );
          const x = record(chosen)[a.axis];
          return typeof x === "string" && a.values.includes(x) ? x : (a.values[0] as string);
        });
      if (byOuter)
        args.push(
          `${a.prop}={(${tableOf(scope, byOuter)}[v] ?? ${JSON.stringify(own)}) as ${a.values.map((x) => JSON.stringify(x)).join(" | ")}}`,
        );
      else if (own !== a.values[0]) args.push(attr(a.prop, own));
    }
    const state = picked.state;
    if (state === "disabled" && c.states.includes("disabled")) args.push("disabled");
    else if (typeof state === "string" && c.states.includes(state))
      warn(
        `"${raw.name}" shows "${source.nodes.get(comp)?.name}" in its ${state} state; in code it is shown on ${state}`,
      );
    for (const q of c.properties) {
      const v = record(raw.props.properties)[q.name];
      if (q.type === "boolean" && typeof v === "boolean") args.push(`${q.prop}={${v}}`);
      if (q.type === "text" && typeof v === "string") args.push(attr(q.prop, v));
      if (q.type === "swap" && typeof v === "string" && isComponent(v)) {
        const target = doc.nodes.get(`${n.id}/${q.node}` as Id);
        const cls = target ? pick(classes(target, placeOf(target, "")), OUTER) : "";
        // the swapped-in component stands where the swapped node is, so it carries that node's address
        const at = `${n.id}/${q.node}`;
        const mark = !trace ? "" : ` ${scope.comp ? `klein={k(${JSON.stringify(at)})}` : attr("klein", at)}`;
        args.push(`${q.prop}={<${componentOf(v as Id).name} ${attr("className", cls)}${mark} />}`);
      }
    }
    const overrides = raw.kind === "instance" ? overridesOf(raw, comp) : new Map<string, Set<string>>();
    // a property's value wins over an override of the same text
    const given = new Set(
      c.properties.filter((q) => record(raw.props.properties)[q.name] !== undefined).map((q) => q.prop),
    );
    for (const [path, props] of overrides)
      for (const slot of c.slots.get(path) ?? []) {
        if (given.has(slot.prop)) continue;
        const target = doc.nodes.get((path === comp ? from.id : `${from.id}/${path}`) as Id);
        if (!target) continue;
        if (slot.kind === "content" && props.has("content"))
          args.push(attr(slot.prop, String(propsOf(target).content)));
        else if (slot.kind === "d" && props.has("d") && PATH_DATA.test(String(propsOf(target).d)))
          args.push(attr(slot.prop, String(propsOf(target).d)));
        else if (slot.kind === "variant" && props.has(`variant.${slot.axis}`)) {
          const v = record(raw.props[`o:${path}:variant`])[slot.axis as string];
          if (typeof v !== "string" || !slot.values?.includes(v)) continue;
          args.push(attr(slot.prop, v));
        } else if (slot.kind === "class" && [...props].some((x) => x !== "content" && x !== "d")) {
          // the component's own drawing of that path is at the same address inside it
          const drawn = doc.nodes.get(path as Id);
          const whose = path === comp ? "its own strokes" : `the strokes of "${target.name}"`;
          if (
            drawn &&
            (target.kind === "path" ? !classDraws(drawn, target) : svgKey(target) !== svgKey(drawn))
          )
            warn(
              target.kind !== "path"
                ? `"${raw.name}" changes ${whose}, which code draws as SVG; code cannot pass them into a component`
                : layered(target) || layered(drawn)
                  ? `"${raw.name}" changes paints of "${target.name}" that code draws as SVG; code cannot pass them into a component`
                  : `"${raw.name}" gives the path "${target.name}" a gradient; code cannot pass one into a component`,
            );
          // the whole slot, not only what this instance overrides: the slot replaces every group in it, drawn the
          // way the component draws the layer
          const where = placeOf(target, path === comp ? from.id : "");
          args.push(attr(slot.prop, pick(classes(target, where, drawn && strokesAsSvg(drawn)), slot.groups)));
          // so a state's change to anything in those groups this instance does not override is lost for it: a state
          // of this component, or of one that an instance on the way to that layer calls, in the variant picked
          const lost = new Set<string>();
          for (const [k, at, pick] of owners(c, path, raw)) {
            const node = (v: Combo) => doc.nodes.get((at === k.id ? v.inst : `${v.inst}/${at}`) as Id);
            const picked = (v: Combo) =>
              k.axes.every((a) => v.values[a.axis] === (record(pick)[a.axis] ?? a.values[0]));
            for (const v of k.combos) {
              if (!k.states.includes(v.values.state as string) || !picked(v)) continue;
              const o = k.combos.find(
                (x) =>
                  !k.states.includes(x.values.state as string) &&
                  k.axes.every((a) => x.values[a.axis] === v.values[a.axis]),
              );
              const [m, b] = [node(v), o && node(o)];
              if (!m || !b) continue;
              const differ = (x: Record<string, unknown>, y: Record<string, unknown>) =>
                [...new Set([...Object.keys(x), ...Object.keys(y)])].filter(
                  (k) => JSON.stringify(x[k]) !== JSON.stringify(y[k]),
                );
              const binds = props.has("bind") ? [] : differ(record(m.props.bind), record(b.props.bind));
              // a difference only in what this instance binds is no loss: its binding wins in every state
              const unbound = (key: string, v: unknown) =>
                JSON.stringify([...props].filter((p) => p !== key && baseOf(p) === key).reduce(drop, v));
              for (const key of [...differ(m.props, b.props).filter((k) => k !== "bind"), ...binds])
                if (
                  unbound(key, m.props[key]) !== unbound(key, b.props[key]) &&
                  !props.has(key) &&
                  !props.has(baseOf(key)) &&
                  groupsOf(key).some((g) => slot.groups.has(g))
                )
                  lost.add(baseOf(key));
            }
          }
          if (lost.size)
            warn(
              `"${raw.name}" overrides ${path === comp ? "its own look" : `"${target.name}"`}, so code keeps its ${[...lost].join(", ")} as this instance shows them, in every state`,
            );
        } else continue;
        given.add(slot.prop);
      }
    const around = scope.comp && source.nodes.get(scope.comp.id);
    if (scope.comp && around) {
      // what the call already carries by variant: its place, size and visibility from the variant table, and the
      // visibility a boolean property gives
      const carried = new Set(["variant", ...(table ? ["x", "y", "w", "h", "absolute", "visible"] : [])]);
      if (booleanNode(n, scope)) carried.add("visible");
      // the state a variant picks is a CSS state in code, which a call cannot pass on
      const states = Object.values(record(around.props.variants)).some(
        (l) => "state" in record(record(l)[`o:${n.id}:variant`]),
      );
      if (states) carried.delete("variant");
      const varies = Object.values(record(around.props.variants)).some((l) =>
        Object.keys(record(l)).some(
          (k) =>
            k.startsWith(`o:${n.id}/`) ||
            (k.startsWith(`o:${n.id}:`) && !carried.has(k.slice(`o:${n.id}:`.length))),
        ),
      );
      // shortcut: a variant's overrides of a nested instance stay out of its call, until call props vary by variant
      if (varies)
        warn(`"${around.name}" changes "${raw.name}" in a variant; code draws "${raw.name}" as in the base`);
    }
    // inside a component: what it passes on to this nested instance from its own props
    if (scope.comp)
      for (const list of scope.comp.slots.values())
        for (const s of list) {
          const via = s.via ? through(s.via) : undefined;
          if (!via || via[0] !== n.id) continue;
          // a variant for this very instance is its component's axis prop
          const inner =
            s.kind === "variant" && s.via === n.id
              ? c.axes.find((a) => a.axis === s.axis)
              : c.slots.get(via[1])?.find((x) => x.kind === s.kind && x.axis === s.axis);
          if (!inner) continue;
          // given nothing, the nested call shows what it would: its own value (the prop's default, or under the prop
          // when it is by variant); with none, what its component shows itself
          const i = args.findIndex((x) => x.startsWith(`${inner.prop}=`));
          const mine = i < 0 ? undefined : (args.splice(i, 1)[0] as string).slice(inner.prop.length + 1);
          const byVariant = mine !== undefined && !/^\{?"/.test(mine);
          if (mine === undefined || byVariant) scope.open.add(s.prop);
          if (mine === undefined) inner.loose = true;
          args.push(`${inner.prop}={${s.prop}${byVariant ? ` ?? (${mine.slice(1, -1)})` : ""}}`);
        }
    if (typeof n.props.mode === "string" && LABEL.test(n.props.mode))
      warn(
        `"${raw.name}" picks the mode "${n.props.mode}": wrap the call in an element with data-mode="${n.props.mode}"`,
      );
    if (!p.visible && !table && shown === undefined) return [];
    // slot content: the instance's own children, by the slot each went into
    const bySlot = new Map<string, Node[]>();
    for (const k of raw.kind === "instance" ? childrenOf(source, raw.id) : []) {
      const at = doc.nodes.get(k.id)?.parent ?? "";
      const hole = c.holes.find((h) => at === `${n.id}/${h.slot}`) ?? c.holes[0];
      if (!hole) {
        warn(`"${raw.name}" holds layers, and its component has no slot for them`);
        continue;
      }
      bySlot.set(hole.prop, [...(bySlot.get(hole.prop) ?? []), k]);
    }
    const jsx = (list: Node[], d: number) =>
      list.flatMap((k) => {
        const kn = doc.nodes.get(k.id);
        return kn ? element(kn, { ...scope }, d) : [];
      });
    const named: string[] = [];
    for (const [prop, list] of bySlot)
      if (prop !== "children")
        named.push(
          `${pad}  ${prop}={`,
          `${pad}    <>`,
          ...jsx(list, depth + 3),
          `${pad}    </>`,
          `${pad}  }`,
        );
    const children = bySlot.get("children") ?? [];
    if (!named.length && !children.length) return [`${pad}<${c.name} ${args.join(" ")} />`];
    return [
      `${pad}<${c.name}`,
      ...args.map((a) => `${pad}  ${a}`),
      ...named,
      ...(children.length ? [`${pad}>`, ...jsx(children, depth + 1), `${pad}</${c.name}>`] : [`${pad}/>`]),
    ];
  }

  // --- files ----------------------------------------------------------------------------------------------
  const files: CodeFile[] = [];
  const screenName = componentName(pascal(top.name), "Screen");
  const importsOf = (lines: readonly string[], self?: string) =>
    [...components.values()]
      .filter(
        (c) =>
          c.name !== self &&
          lines.some(
            (l) => l.includes(`<${c.name} `) || l.includes(`<${c.name}\n`) || l.trim() === `<${c.name}`,
          ),
      )
      .map((c) => `import { ${c.name} } from "${self ? "./" : "./components/"}${c.name}";`);

  const screenScope: Scope = { root: top.id, button: false, tables: [], ids: [], open: new Set() };
  const screenLines = element(top, screenScope, 2);
  if (levels.length && top.props.component === true)
    warn(
      `"${top.name}" is written as a page with breakpoints for ${levels.map((l) => l.width).join(", ")} px`,
    );
  // components written while writing others may add props to ones written before: write until nothing changes
  const written = new Map<Id, string>();
  for (let round = 0; round < 4; round++) {
    let changed = false;
    for (const c of [...components.values()]) {
      const node = doc.nodes.get(c.id) as Node;
      const scope: Scope = { comp: c, root: c.id, button: false, tables: [], ids: [], open: new Set() };
      const body = element(node, scope, 2);
      const text = componentFile(c, body, scope.tables, scope.ids.length > 0, scope.open);
      if (written.get(c.id) !== text) {
        written.set(c.id, text);
        changed = true;
      }
    }
    if (!changed) break;
  }
  for (const c of components.values())
    files.push({ path: `components/${c.name}.tsx`, text: written.get(c.id) as string });
  /** What a nested instance picks on an axis where no override picks for it: its own pick, else the base. */
  function variantDefault(path: string, s: Slot): string {
    const leaf = source.nodes.get(path.split("/").at(-1) as Id);
    const v = record(leaf?.props.variant)[s.axis as string];
    return typeof v === "string" && s.values?.includes(v) ? v : (s.values?.[0] ?? "");
  }
  function componentFile(
    c: Component,
    body: string[],
    tables: string[],
    ids: boolean,
    open: Set<string>,
  ): string {
    const props = [...c.props.values()];
    const defaults = props.map((s) => {
      const [path] = [...c.slots].find(([, list]) => list.includes(s)) ?? [];
      const target = doc.nodes.get(path as Id) as Node | undefined;
      const value = !target
        ? ""
        : s.kind === "variant"
          ? variantDefault(path as string, s)
          : s.kind === "content"
            ? String(propsOf(target).content)
            : s.kind === "d"
              ? String(propsOf(target).d)
              : pick(classes(target, placeOf(target, c.id)), s.groups);
      // a text a variant changes has no default: given no words, it says the variant's
      if (target && s.kind === "content" && !s.via && variantTexts(c, target)) return s.prop;
      if (open.has(s.prop)) return s.prop;
      return `${s.prop} = ${JSON.stringify(value)}`;
    });
    const typeName = `${c.name}Props`;
    const usesNode = c.properties.some((q) => q.type === "swap") || c.holes.length > 0;
    const imports = importsOf([...body, ...tables], c.name);
    const variantDefaults = c.axes.map((a) => `${a.prop} = ${JSON.stringify(a.values[0])}`);
    // with no value given, Klein shows the node as the variant does (variant layers, then properties)
    // shortcut: state variants are left out, the default is read at the base state; until a state hides a node
    const plain = c.combos.filter((v) => !c.states.includes(v.values.state as string));
    const booleans = c.properties
      .filter((q) => q.type === "boolean")
      .map((q) => {
        const base = source.nodes.get(q.node as Id)?.props.visible !== false;
        const shown = plain.filter(
          (v) => doc.nodes.get(`${v.inst}/${q.node}` as Id)?.props.visible !== false,
        );
        if (!plain.length || shown.length === 0 || shown.length === plain.length)
          return `${q.prop} = ${plain.length ? shown.length > 0 : base}`;
        const values = shown.map((v) => c.axes.map((a) => v.values[a.axis]).join(" "));
        const key =
          c.axes.length === 1
            ? c.axes.map((a) => a.prop).join("")
            : `[${c.axes.map((a) => a.prop).join(", ")}].join(" ")`;
        return `${q.prop} = ${JSON.stringify(values)}.includes(${key})`;
      });
    const lines = [
      ...(usesNode ? ['import type { ReactNode } from "react";'] : []),
      ...(ids ? ['import * as React from "react";'] : []),
      ...imports,
      ...(imports.length || usesNode || ids ? [""] : []),
      `type ${typeName} = {`,
      "  className?: string;",
      ...(trace ? ["  klein?: string;"] : []),
      ...c.axes.map(
        (a) =>
          `  ${a.prop}?: ${a.values.map((v) => JSON.stringify(v)).join(" | ")}${a.loose ? " | undefined" : ""};`,
      ),
      ...(c.states.includes("disabled") ? ["  disabled?: boolean;"] : []),
      ...c.properties.filter((q) => q.type === "boolean").map((q) => `  ${q.prop}?: boolean;`),
      ...c.properties.filter((q) => q.type === "swap").map((q) => `  ${q.prop}?: ReactNode;`),
      ...c.holes.map((h) => `  ${h.prop}?: ReactNode;`),
      ...props.map(
        (s) =>
          `  ${s.prop}?: ${s.kind === "variant" ? (s.values ?? []).map((v) => JSON.stringify(v)).join(" | ") : "string"}${s.loose ? " | undefined" : ""};`,
      ),
      "};",
      "",
      `export function ${c.name}({ ${[
        'className = ""',
        ...(trace ? [`klein = ${JSON.stringify(c.id)}`] : []),
        ...variantDefaults,
        ...(c.states.includes("disabled") ? ["disabled = false"] : []),
        ...booleans,
        ...c.properties.filter((q) => q.type === "swap").map((q) => q.prop),
        ...c.holes.map((h) => h.prop),
        ...defaults,
      ].join(", ")} }: ${typeName}) {`,
      ...(trace
        ? [`  const k = (id: string) => (klein === ${JSON.stringify(c.id)} ? id : \`\${klein}/\${id}\`);`]
        : []),
      ...(ids ? ["  const _uid = React.useId();"] : []),
      ...(tables.length
        ? [`  const v = ${c.axes.length ? `[${c.axes.map((a) => a.prop).join(", ")}].join(" ")` : '""'};`]
        : []),
      ...tables,
      "  return (",
      ...body,
      "  );",
      "}",
      "",
    ];
    return lines.join("\n");
  }
  files.unshift({
    path: `${screenName}.tsx`,
    text: [
      ...(screenScope.ids.length ? ['import * as React from "react";'] : []),
      ...importsOf(screenLines),
      ...(importsOf(screenLines).length || screenScope.ids.length ? [""] : []),
      `export function ${screenName}() {`,
      ...(screenScope.ids.length ? ["  const _uid = React.useId();"] : []),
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

  // --- theme.css: variables as CSS variables, one block per mode; tokens.json in DTCG form -------------------
  const valueIn = (v: Node, mode: string | undefined): unknown => {
    const values = record(v.props.values);
    return mode !== undefined && Object.hasOwn(values, mode) ? values[mode] : v.props.value;
  };
  const cssValue = (v: Var, value: unknown): string | undefined => {
    const alias = record(value).alias;
    const to = typeof alias === "string" ? vars.get(alias as Id) : undefined;
    if (to) {
      to.used = true;
      return `var(--${to.type === "color" ? "color-" : ""}${to.css})`;
    }
    if (v.type === "color" && typeof value === "string" && HEX.test(value)) return hex(value);
    if (v.type === "number" && typeof value === "number") return px(value);
    return;
  };
  // aliases reach other variables: mark them used before writing
  for (let again = true; again; ) {
    again = false;
    for (const v of vars.values())
      if (v.used)
        for (const value of [v.node.props.value, ...Object.values(record(v.node.props.values))]) {
          const to = vars.get(record(value).alias as Id);
          if (to && !to.used) {
            to.used = true;
            again = true;
          }
        }
  }
  const used = [...vars.values()].filter((v) => v.used);
  const modes = new Set<string>();
  for (const v of used)
    for (const m of Object.keys(record(v.node.props.values))) if (LABEL.test(m)) modes.add(m);
  const line = (v: Var, value: unknown) => {
    const css = cssValue(v, value);
    return css ? [`  --${v.type === "color" ? "color-" : ""}${v.css}: ${css};`] : [];
  };
  const faces = fontFaces(source, new Set(fonts.keys()), opts.fontExt, warn, opts.bundled);
  files.push(...faces.files);
  files.push({
    path: "theme.css",
    text: [
      '@import "tailwindcss";',
      "",
      ...(faces.css.length ? [...faces.css, ""] : []),
      "@theme {",
      ...[...fonts].map(([family, name]) => `  --font-${name}: "${family}", sans-serif;`),
      ...used.filter((v) => v.type === "color").flatMap((v) => line(v, v.node.props.value)),
      "}",
      ...(used.some((v) => v.type === "number")
        ? [
            "",
            ":root {",
            ...used.filter((v) => v.type === "number").flatMap((v) => line(v, v.node.props.value)),
            "}",
          ]
        : []),
      ...[...modes].flatMap((m) => {
        const lines = used
          .filter((v) => Object.hasOwn(record(v.node.props.values), m))
          .flatMap((v) => line(v, valueIn(v.node, m)));
        return lines.length ? ["", `[data-mode="${m}"] {`, ...lines, "}"] : [];
      }),
      "",
    ].join("\n"),
  });
  files.push({ path: "tokens.json", text: `${JSON.stringify(tokens(source), null, 2)}\n` });
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/**
 * Every variable of the document as Design Tokens (DTCG format): a group per collection, `$type` and `$value`
 * for the first mode, aliases as `{group.name}`, and the other modes under `$extensions["studio.klein.modes"]`.
 */
export function tokens(doc: Doc): Record<string, unknown> {
  const out: Record<string, Record<string, unknown>> = {};
  const key = (s: string) => words(s).join("-").toLowerCase() || "token";
  const groupOf = (v: Node) => {
    const parent = v.parent ? doc.nodes.get(v.parent) : undefined;
    return parent?.kind === "collection" ? key(parent.name) : "variables";
  };
  const ref = (value: unknown): unknown => {
    const alias = record(value).alias;
    const to = typeof alias === "string" ? doc.nodes.get(alias as Id) : undefined;
    if (to?.kind === "variable") return `{${groupOf(to)}.${key(to.name)}}`;
    if (typeof value === "number") return `${num(value)}px`;
    return typeof value === "string" && HEX.test(value) ? value.toUpperCase() : value;
  };
  for (const v of doc.nodes.values()) {
    if (v.kind !== "variable") continue;
    const value = v.props.value;
    const type =
      typeof value === "number"
        ? "dimension"
        : typeof value === "string" && HEX.test(value)
          ? "color"
          : typeof value === "string"
            ? "string"
            : undefined;
    const group = groupOf(v);
    const values = record(v.props.values);
    const modes = Object.fromEntries(
      Object.entries(values)
        .filter(([m]) => LABEL.test(m))
        .map(([m, x]) => [m, ref(x)]),
    );
    out[group] ??= {};
    (out[group] as Record<string, unknown>)[key(v.name)] = {
      ...(type ? { $type: type } : {}),
      $value: ref(value),
      ...(Object.keys(modes).length ? { $extensions: { "studio.klein.modes": modes } } : {}),
    };
  }
  return out;
}
export { classCss, cssRules } from "./css.ts";
export { canCopy, type FontExt } from "./fonts.ts";
export { generateHtml } from "./html.ts";
export { MARKUP_LIMITS, type MarkupVar, markupOps } from "./markup.ts";
export type { MotionTarget } from "./motion.ts";
