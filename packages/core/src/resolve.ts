/**
 * The first two stages of `evaluate` (architecture §6): expand every instance into a copy of its component's
 * subtree, then write each bound property's variable value over its plain value. The result is an ordinary `Doc`
 * whose copied nodes have NodeAddr ids (`instance/…/source`) and kind `frame` for an instance, so layout, the
 * sampler and the flattener need nothing new.
 */
import { childrenOf } from "./index-derived.ts";
import { limitProblem, MAX_DEPTH, MAX_NODES } from "./limits.ts";
import { BIND_PATH, DEFAULTS, OVERRIDE, validateProps } from "./schema.ts";
import type { Doc, Id, Kind, Node } from "./types.ts";

/** Something that points at what is no longer there: lint reports these. `id` is a NodeAddr. */
export type Orphan = { id: string; message: string };

type Props = Record<string, unknown>;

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

const memo = new WeakMap<Doc, { doc: Doc; orphans: Orphan[] }>();

/** The document with instances expanded and variables bound. The same `Doc` when there is nothing to do. */
export function resolveDoc(doc: Doc): Doc {
  return resolved(doc).doc;
}

/** What `resolveDoc` could not follow: overrides, components and variables that are gone. */
export function orphansOf(doc: Doc): readonly Orphan[] {
  return resolved(doc).orphans;
}

function resolved(doc: Doc): { doc: Doc; orphans: Orphan[] } {
  const known = memo.get(doc);
  if (known) return known;
  let work = false;
  for (const n of doc.nodes.values()) if (n.kind === "instance" || n.props.bind) work = true;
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

  /** Puts `addr`, an instance with these props (its overrides included), and its copied subtree into `nodes`. */
  // a backstop: parse and apply refuse documents that expand past the limits (limits.ts), so this throws only on
  // a Doc that was built some other way. It stops at the limit instead of drawing part of the document.
  const level = (id: Id) => {
    let l = 0;
    for (let n = doc.nodes.get(id); n; n = n.parent === null ? undefined : doc.nodes.get(n.parent)) l++;
    return l;
  };
  const expand = (
    addr: string,
    source: Node,
    props: Props,
    parent: Id,
    stack: readonly Id[],
    depth: number,
  ) => {
    const own: Props = {};
    const overrides = new Map<string, Props>();
    for (const [key, value] of Object.entries(props)) {
      const m = OVERRIDE.exec(key);
      if (m) {
        const path = m[1] as string;
        overrides.set(path, { ...overrides.get(path), [m[2] as string]: value });
      } else if (key !== "component") own[key] = value;
    }
    const component = doc.nodes.get(props.component as Id);
    const usable =
      component?.kind === "frame" &&
      component.props.component === true &&
      !stack.includes(component.id) &&
      stack.length < MAX_DEPTH;
    const put = (id: string, from: Node, kind: Kind, p: Props, under: Id, at: number) => {
      if (at > MAX_DEPTH)
        throw new Error(
          `a document is at most ${MAX_DEPTH} levels deep; inside "${addr}" it reaches level ${at}`,
        );
      nodes.set(id as Id, {
        id: id as Id,
        kind,
        name: from.name,
        parent: under,
        order: from.order,
        props: p,
      });
      if (nodes.size > MAX_NODES)
        throw new Error(`a document holds at most ${MAX_NODES} nodes, counting what instances expand to`);
    };
    if (!usable) {
      if (component?.kind !== "frame" || component.props.component !== true)
        report(addr.split("/")[0] as string, `its component "${String(props.component)}" is gone`);
      put(addr, source, "frame", own, parent, depth);
      return;
    }
    const { x: _x, y: _y, component: _c, ...shared } = component.props;
    const bind = overlay(shared.bind, own.bind);
    put(addr, source, "frame", { ...shared, ...own, ...(bind ? { bind } : {}) }, parent, depth);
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
        if (prop !== "component" && fits(n.kind, prop, value))
          props[prop] = prop === "bind" ? overlay(n.props.bind, value) : value;
        else report(addr.split("/")[0] as string, `the override of ${prop} on "${n.name}" does not fit it`);
      if (n.kind === "instance")
        return expand(id, n, { ...props, ...deeper }, under, [...stack, component.id], at);
      put(id, n, n.kind, props, under, at);
      for (const child of childrenOf(doc, n.id)) copy(child, id as Id, at + 1);
    };
    for (const child of childrenOf(doc, component.id)) copy(child, addr as Id, depth + 1);
    for (const path of overrides.keys())
      if (!used.has(path) && !path.includes("/"))
        report(addr.split("/")[0] as string, `it overrides "${path}", which is no longer in its component`);
  };

  for (const n of doc.nodes.values())
    if (n.kind === "instance" && n.parent !== null) {
      nodes.delete(n.id);
      expand(n.id, n, n.props, n.parent, [], level(n.id));
    }

  for (const [id, n] of nodes) {
    const bind = n.props.bind as Record<string, string> | undefined;
    if (!bind) continue;
    const props = { ...n.props };
    for (const [path, variable] of Object.entries(bind)) {
      if (variable === null) continue; // an inherited binding dropped by an override
      const v = doc.nodes.get(variable as Id);
      if (v?.kind !== "variable" || v.props.value === undefined) {
        if (!id.includes("/")) report(id, `its ${path} is bound to "${variable}", which is gone`);
        continue;
      }
      const m = BIND_PATH.exec(path);
      if (!m) continue;
      const [, key, index, color] = m as unknown as [string, string, string | undefined, string | undefined];
      const next = put(
        Object.hasOwn(props, key) ? props[key] : DEFAULTS[n.kind][key],
        index,
        !!color,
        v.props.value,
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

/** `base` with the value written at `[index]` and `.color`, if it has the same type there; else undefined. */
function put(base: unknown, index: string | undefined, color: boolean, value: unknown): unknown {
  if (index === undefined) return typeof base === "number" && typeof value === "number" ? value : undefined;
  if (!Array.isArray(base)) return;
  const i = Number(index);
  const at = base[i];
  let next: unknown;
  if (color) {
    if (typeof at !== "object" || at === null || typeof value !== "string" || !("color" in at)) return;
    next = { ...at, color: value };
  } else if (typeof at === "number" && typeof value === "number") next = value;
  else return;
  return base.map((x, j) => (j === i ? next : x));
}
