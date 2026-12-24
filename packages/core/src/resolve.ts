/**
 * The first stages of `evaluate` (architecture §6): expand every instance into a copy of its component's subtree
 * (its variant layers, property values, overrides and slot children laid over it), apply text and effect styles,
 * then write each bound property's variable value, in the mode of its subtree, over its plain value. The result is
 * an ordinary `Doc` whose copied nodes have NodeAddr ids (`instance/…/source`) and kind `frame` for an instance,
 * so layout, the sampler and the flattener need nothing new.
 */
import { childrenOf } from "./index-derived.ts";
import { limitProblem, MAX_DEPTH, MAX_NODES } from "./limits.ts";
import { BIND_PATH, DEFAULTS, OVERRIDE, validateProps } from "./schema.ts";
import type { Doc, Id, Kind, Node } from "./types.ts";

/** Something that points at what is no longer there: lint reports these. `id` is a NodeAddr. */
export type Orphan = { id: string; message: string };

type Props = Record<string, unknown>;

/** Props resolve adds for layout only (an instance's design size); never written back to a document. */
export const withoutInternal = (props: Readonly<Record<string, unknown>>): Record<string, unknown> => {
  const { baseW: _w, baseH: _h, ...rest } = props;
  return rest;
};

/** The node an address was copied from: its last segment. */
export const sourceOf = (addr: string): Id => addr.slice(addr.lastIndexOf("/") + 1) as Id;

const fits = (kind: Kind, prop: string, value: unknown) => validateProps(kind, { [prop]: value }).ok;

type Bind = Record<string, string | null>;
/**
 * An override's bind map over the one it overrides, per path (eval bug 3: it used to replace the whole map). An
 * empty map still drops every inherited binding, as it did before, so files that unbind that way keep their look.
 */
const overlay = (base: unknown, over: unknown): unknown =>
  base && over && Object.keys(over).length ? { ...(base as Bind), ...(over as Bind) } : (over ?? base);

/** `top` over `base`, merging bind maps (own and per override key) per path. */
const layer = (base: Props, top: Props): Props => {
  const out = { ...base };
  for (const [k, v] of Object.entries(top))
    if (k !== "__proto__") out[k] = k === "bind" || k.endsWith(":bind") ? overlay(base[k], v) : v;
  return out;
};

/** A plain object's own entries, or none: a Doc built without parse may hold anything. */
const record = (v: unknown): Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** A component's own props that an instance does not take: what makes it a component, not how it looks. */
const DEFINING = new Set(["x", "y", "component", "axes", "variants", "properties", "slot"]);

/** The axis values a variant picks, each axis's first value where it picks none (or one the axis lacks). */
export function variantOf(component: Node, picked: unknown): Record<string, string> {
  // a Doc may be built without parse: only entries that are a non-empty list of names count
  const axes = record(component.props.axes);
  const want = record(picked);
  const out: Record<string, string> = {};
  for (const [axis, values] of Object.entries(axes)) {
    if (
      axis === "__proto__" ||
      !Array.isArray(values) ||
      !values.length ||
      !values.every((v) => typeof v === "string")
    )
      continue;
    const w = Object.hasOwn(want, axis) ? want[axis] : undefined;
    out[axis] = typeof w === "string" && values.includes(w) ? w : (values[0] as string);
  }
  return out;
}

/**
 * The variant layers that apply to these axis values, lowest first: single-axis layers in axis order, then
 * combinations, fewer axes first. A layer naming an axis or value the component lacks never applies.
 */
export function layersOf(component: Node, values: Record<string, string>): Props[] {
  const variants = record(component.props.variants);
  const axes = Object.keys(values);
  const hits: { rank: number; order: number; props: Props }[] = [];
  for (const [key, props] of Object.entries(variants)) {
    if (typeof props !== "object" || props === null || Array.isArray(props)) continue;
    const pairs = key.split(",").map((p) => p.split("=") as [string, string]);
    if (!pairs.every(([a, v]) => Object.hasOwn(values, a) && values[a] === v)) continue;
    hits.push({ rank: pairs.length, order: axes.indexOf(pairs[0]?.[0] as string), props: props as Props });
  }
  return hits.sort((a, b) => a.rank - b.rank || a.order - b.order).map((h) => h.props);
}

/** The overrides an instance's property values stand for, as `o:<path>:<prop>` keys. */
function propertyOverrides(component: Node, values: unknown): Props {
  const defs = record(component.props.properties);
  const out: Props = {};
  for (const [name, value] of Object.entries(record(values))) {
    const def = (Object.hasOwn(defs, name) ? defs[name] : undefined) as
      | { type?: unknown; node?: unknown }
      | undefined;
    if (
      typeof def !== "object" ||
      def === null ||
      typeof def.node !== "string" ||
      typeof def.type !== "string"
    )
      continue;
    // a swap is its own key, so an override of `component` (which the schema refuses) can never swap anything
    const prop = ({ text: "content", boolean: "visible", swap: "swapTo" } as Record<string, string>)[
      def.type
    ];
    const ok =
      def.type === "text"
        ? typeof value === "string"
        : def.type === "boolean"
          ? typeof value === "boolean"
          : typeof value === "string";
    if (prop && ok) out[`o:${def.node}:${prop}`] = value;
  }
  return out;
}

/** The slots of a component, in tree order: the frames inside it with slot: true. */
export function slotsOf(doc: Doc, component: Id): Id[] {
  const out: Id[] = [];
  const walk = (id: Id) => {
    for (const c of childrenOf(doc, id)) {
      if (c.kind === "frame" && c.props.slot === true) out.push(c.id);
      if (c.kind !== "instance") walk(c.id);
    }
  };
  walk(component);
  return out;
}

const memo = new WeakMap<Doc, { doc: Doc; orphans: Orphan[] }>();

/** The document with instances expanded, styles applied and variables bound. The same `Doc` when there is nothing to do. */
export function resolveDoc(doc: Doc): Doc {
  return resolved(doc).doc;
}

/** What `resolveDoc` could not follow: overrides, components, variables, styles and slots that are gone. */
export function orphansOf(doc: Doc): readonly Orphan[] {
  return resolved(doc).orphans;
}

function resolved(doc: Doc): { doc: Doc; orphans: Orphan[] } {
  const known = memo.get(doc);
  if (known) return known;
  let work = false;
  for (const n of doc.nodes.values())
    if (n.kind === "instance" || n.props.bind || n.props.textStyle || n.props.effectStyle) work = true;
  const orphans: Orphan[] = [];
  if (!work) {
    const same = { doc, orphans };
    memo.set(doc, same);
    return same;
  }
  // parse and apply refuse a document that expands past the limits; one built some other way is refused here,
  // before any work, and the counts below stop expansion at the limits whatever the estimate said
  const over = limitProblem(doc.nodes);
  if (over) throw new Error(over);
  const nodes = new Map<Id, Node>(doc.nodes);
  const report = (id: string, message: string) => orphans.push({ id, message });
  /** Real children of an instance, moved into a slot: their new parent, applied once everything is expanded. */
  const moved = new Map<Id, { parent: Id; order: string }>();

  /** The level of a node as expanded so far: what slot content goes under. */
  const levelIn = (id: Id) => {
    let l = 0;
    for (
      let n = nodes.get(id);
      n && l <= MAX_DEPTH + 1;
      n = n.parent === null ? undefined : nodes.get(n.parent)
    )
      l++;
    return l;
  };
  const level = (id: Id) => {
    let l = 0;
    for (let n = doc.nodes.get(id); n; n = n.parent === null ? undefined : doc.nodes.get(n.parent)) l++;
    return l;
  };
  /**
   * Puts `addr`, an instance with these props (its overrides included), and its copied subtree into `nodes`.
   * `kids` are the instance's own children; it returns the address each one goes under (its slot).
   */
  const expand = (
    addr: string,
    source: Node,
    given: Props,
    parent: Id,
    stack: readonly Id[],
    depth: number,
    kids: readonly Node[],
  ): Map<Id, string> => {
    const placed = new Map<Id, string>();
    const component = doc.nodes.get(given.component as Id);
    const usable =
      component?.kind === "frame" &&
      component.props.component === true &&
      !stack.includes(component.id) &&
      stack.length < MAX_DEPTH;
    // variant layers, then property values, then the instance's own props and overrides
    let props = given;
    if (usable) {
      const values = variantOf(component, given.variant);
      props = layersOf(component, values).reduce(layer, {} as Props);
      props = layer(props, propertyOverrides(component, given.properties));
      props = layer(props, given);
      for (const [axis, value] of Object.entries(record(given.variant)))
        if (values[axis] !== value)
          report(addr.split("/")[0] as string, `its variant ${axis}=${value} is not in its component`);
    }
    const own: Props = {};
    const overrides = new Map<string, Props>();
    for (const [key, value] of Object.entries(props)) {
      const m = OVERRIDE.exec(key);
      if (m) {
        const path = m[1] as string;
        overrides.set(path, { ...overrides.get(path), [m[2] as string]: value });
      } else if (key !== "component" && key !== "variant" && key !== "properties") own[key] = value;
    }
    const put = (id: string, from: Node, kind: Kind, p: Props, under: Id, at: number, order = from.order) => {
      if (at > MAX_DEPTH)
        throw new Error(
          `a document is at most ${MAX_DEPTH} levels deep; inside "${addr}" it reaches level ${at}`,
        );
      nodes.set(id as Id, { id: id as Id, kind, name: from.name, parent: under, order, props: p });
      if (nodes.size > MAX_NODES)
        throw new Error(`a document holds at most ${MAX_NODES} nodes, counting what instances expand to`);
    };
    if (!usable) {
      if (component?.kind !== "frame" || component.props.component !== true)
        report(addr.split("/")[0] as string, `its component "${String(given.component)}" is gone`);
      put(addr, source, "frame", own, parent, depth);
      for (const k of kids) placed.set(k.id, addr);
      return placed;
    }
    const shared: Props = {};
    for (const [k, v] of Object.entries(component.props)) if (!DEFINING.has(k)) shared[k] = v;
    const bind = overlay(shared.bind, own.bind);
    // the component's own size, which children with constraints were placed against (layout.ts)
    const design = {
      baseW: component.props.w ?? DEFAULTS.frame.w,
      baseH: component.props.h ?? DEFAULTS.frame.h,
    };
    put(addr, source, "frame", { ...shared, ...own, ...(bind ? { bind } : {}), ...design }, parent, depth);

    // where the instance's children go: the slot each names, else the first; the component itself if it has none
    const slots = slotsOf(doc, component.id);
    const filled = new Set<Id>();
    for (const k of kids) {
      const wanted = k.props.inSlot as Id | undefined;
      const slot = wanted && slots.includes(wanted) ? wanted : slots[0];
      if (wanted && !slots.includes(wanted))
        report(k.id, `its slot "${wanted}" is not a slot of "${component.name}"`);
      if (slot) filled.add(slot);
      placed.set(k.id, slot ? `${addr}/${slot}` : addr);
    }

    const used = new Set<string>();
    const copy = (n: Node, under: Id, at: number) => {
      const id = `${addr}/${n.id}`;
      const plain: Props = {};
      const deeper: Props = {};
      for (const [path, values] of overrides)
        if (path === n.id) {
          used.add(path);
          Object.assign(plain, values);
        } else if (path.startsWith(`${n.id}/`) && n.kind === "instance") {
          used.add(path);
          for (const [prop, value] of Object.entries(values)) {
            const key = `o:${path.slice(n.id.length + 1)}:${prop}`;
            deeper[key] = prop === "bind" ? overlay(n.props[key], value) : value;
          }
        }
      const props = { ...n.props };
      for (const [prop, value] of Object.entries(plain))
        if (prop === "swapTo" && n.kind === "instance") {
          // a swap, which only an instance-swap property makes: to another component, never one being expanded
          const to = doc.nodes.get(value as Id);
          if (to?.kind === "frame" && to.props.component === true) props.component = value;
          else
            report(
              addr.split("/")[0] as string,
              `it swaps "${n.name}" for "${String(value)}", which is not a component`,
            );
        } else if (prop !== "component" && fits(n.kind, prop, value))
          props[prop] = prop === "bind" ? overlay(n.props.bind, value) : value;
        else report(addr.split("/")[0] as string, `the override of ${prop} on "${n.name}" does not fit it`);
      if (n.kind === "instance") {
        const inner = expand(
          id,
          n,
          { ...props, ...deeper },
          under,
          [...stack, component.id],
          at,
          childrenOf(doc, n.id),
        );
        for (const child of childrenOf(doc, n.id)) copy(child, (inner.get(child.id) ?? id) as Id, at + 1);
        return;
      }
      put(id, n, n.kind, props, under, at);
      if (filled.has(n.id)) {
        // the instance's children take the place of the slot's own, which are still in the component
        const keep = (m: Id) => {
          for (const k of childrenOf(doc, m)) {
            used.add(k.id);
            keep(k.id);
          }
        };
        keep(n.id);
        return;
      }
      for (const child of childrenOf(doc, n.id)) copy(child, id as Id, at + 1);
    };
    for (const child of childrenOf(doc, component.id)) copy(child, addr as Id, depth + 1);
    for (const path of overrides.keys())
      if (!used.has(path) && !path.includes("/"))
        report(addr.split("/")[0] as string, `it overrides "${path}", which is no longer in its component`);
    return placed;
  };

  for (const n of doc.nodes.values())
    if (n.kind === "instance" && n.parent !== null && doc.nodes.get(n.parent)?.kind !== "instance") {
      // an instance inside another instance is a slot child: expanded with its new parent, below
      const top = (inst: Node, parent: Id, depth: number) => {
        nodes.delete(inst.id);
        const kids = childrenOf(doc, inst.id);
        const slots = expand(inst.id, inst, inst.props, parent, [], depth, kids);
        for (const k of kids) {
          const under = (slots.get(k.id) ?? inst.id) as Id;
          // after the slot's own children, if it kept any (an instance whose component has no slot)
          const order = under === inst.id ? `~${k.order}` : k.order;
          if (k.kind === "instance") top(k, under, levelIn(under) + 1);
          moved.set(k.id, { parent: under, order });
        }
      };
      top(n, n.parent, level(n.id));
    }
  for (const [id, to] of moved) {
    const n = nodes.get(id);
    if (n) nodes.set(id, { ...n, parent: to.parent, order: to.order });
  }
  // slot content is now deeper than it was written; limitProblem allows for that, and this is the backstop
  if (moved.size) {
    const levels = new Map<Id, number>();
    const at = (id: Id): number => {
      const known = levels.get(id);
      if (known !== undefined) return known;
      const n = nodes.get(id);
      const l = n?.parent ? at(n.parent) + 1 : 1;
      levels.set(id, l);
      return l;
    };
    for (const id of nodes.keys())
      if (at(id) > MAX_DEPTH)
        throw new Error(
          `a document is at most ${MAX_DEPTH} levels deep; "${id}" reaches level ${at(id)} in its slot`,
        );
  }

  // text and effect styles: the style's values win over the node's own, which stay as the fallback
  for (const [id, n] of nodes) {
    const refs = [n.props.textStyle, n.props.effectStyle].filter((s): s is string => typeof s === "string");
    if (!refs.length) continue;
    let props = { ...n.props };
    for (const ref of refs) {
      const style = doc.nodes.get(ref as Id);
      if (style?.kind !== "style") {
        if (!id.includes("/")) report(id, `its style "${ref}" is gone`);
        continue;
      }
      const isText = ref === n.props.textStyle;
      const keys = isText ? ["font", "size", "weight", "lineHeight", "letterSpacing"] : ["shadows", "blur"];
      for (const k of keys)
        if (Object.hasOwn(style.props, k) && fits(n.kind, k, style.props[k])) props[k] = style.props[k];
      const sb = style.props.bind as Bind | undefined;
      if (sb) {
        const mine = Object.fromEntries(Object.entries(sb).filter(([p]) => keys.includes(p)));
        if (Object.keys(mine).length) props = { ...props, bind: { ...(props.bind as Bind), ...mine } };
      }
    }
    nodes.set(id, { ...n, props });
  }

  // modes: a node's is the nearest `mode` at or above it, in the expanded tree
  const modes = new Map<Id, string | undefined>();
  const modeOf = (id: Id): string | undefined => {
    if (modes.has(id)) return modes.get(id);
    const n = nodes.get(id);
    const m = typeof n?.props.mode === "string" ? n.props.mode : n?.parent ? modeOf(n.parent) : undefined;
    modes.set(id, m);
    return m;
  };
  /** A variable's value in a mode, through aliases; undefined when it, or an alias it follows, is gone or loops. */
  const valueIn = (variable: Node, mode: string | undefined, seen: Id[] = []): unknown => {
    if (seen.includes(variable.id) || seen.length > 16) return;
    const collection = variable.parent ? doc.nodes.get(variable.parent) : undefined;
    const names =
      collection?.kind === "collection" ? ((collection.props.modes ?? ["Default"]) as string[]) : [];
    const values = (variable.props.values ?? {}) as Record<string, unknown>;
    const first = collection?.kind === "collection" && mode === names[0];
    const own =
      mode !== undefined && !first && Object.hasOwn(values, mode) ? values[mode] : variable.props.value;
    if (typeof own === "object" && own !== null && "alias" in own) {
      const to = doc.nodes.get((own as { alias: Id }).alias);
      return to?.kind === "variable" ? valueIn(to, mode, [...seen, variable.id]) : undefined;
    }
    return own;
  };

  for (const [id, n] of nodes) {
    const bind = n.props.bind as Record<string, string> | undefined;
    if (!bind) continue;
    const props = { ...n.props };
    for (const [path, variable] of Object.entries(bind)) {
      if (variable === null) continue; // an inherited binding dropped by an override
      const v = doc.nodes.get(variable as Id);
      const value = v?.kind === "variable" ? valueIn(v, modeOf(id)) : undefined;
      if (value === undefined) {
        if (!id.includes("/"))
          report(id, `its ${path} is bound to "${variable}", which is gone or aliases in a loop`);
        continue;
      }
      const m = BIND_PATH.exec(path);
      if (!m) continue;
      const [, key, index, stop, color] = m as unknown as [string, string, string?, string?, string?];
      const next = put(
        Object.hasOwn(props, key) ? props[key] : DEFAULTS[n.kind][key],
        index,
        stop,
        !!color,
        value,
      );
      if (next !== undefined && fits(n.kind, key, next)) props[key] = next;
    }
    nodes.set(id, { ...n, props });
  }

  const out = { doc: { ...doc, nodes }, orphans };
  memo.set(doc, out);
  memo.set(out.doc, { doc: out.doc, orphans });
  return out;
}

/** `base` with the value written at `[index]`, `.stops[stop]` and `.color`, if it has the same type there; else undefined. */
function put(
  base: unknown,
  index: string | undefined,
  stop: string | undefined,
  color: boolean,
  value: unknown,
): unknown {
  if (index === undefined)
    return (typeof base === "number" || typeof base === "string" || base === undefined) &&
      typeof value === typeof (base ?? value) &&
      !color
      ? value
      : undefined;
  if (!Array.isArray(base)) return;
  const i = Number(index);
  const at = base[i];
  let next: unknown;
  if (stop !== undefined) {
    const stops = (at as { stops?: unknown[] } | undefined)?.stops;
    const s = Number(stop);
    if (!color || !Array.isArray(stops) || typeof stops[s] !== "object" || typeof value !== "string") return;
    next = { ...at, stops: stops.map((x, j) => (j === s ? { ...(x as object), color: value } : x)) };
  } else if (color) {
    if (typeof at !== "object" || at === null || typeof value !== "string" || !("color" in at)) return;
    next = { ...at, color: value };
  } else if (typeof at === "number" && typeof value === "number") next = value;
  else return;
  return base.map((x, j) => (j === i ? next : x));
}
