/** The design system's pure parts in the editor: where an edit goes while a variant is edited. No DOM. */
import type { Doc, Id, Node, Op } from "@klein/core";
import type { ClientGesture, DocClient } from "./doc-client.ts";

type Props = Record<string, unknown>;

/** The component a node is, or is inside, without going through an instance on the way up. */
export function componentOf(doc: Doc, id: Id): Node | undefined {
  for (let n = doc.nodes.get(id); n; n = n.parent ? doc.nodes.get(n.parent) : undefined) {
    if (n.kind === "frame" && n.props.component === true) return n;
    if (n.id !== id && n.kind === "instance") return undefined; // a slot child is the instance's, not this one's
  }
  return undefined;
}

/** The variant key ("size=sm,style=ghost") for picked axis values: the axes not at their base value. "" is the base. */
export function variantKey(
  axes: Readonly<Record<string, readonly string[]>>,
  picked: Readonly<Props>,
): string {
  return Object.entries(axes)
    .filter(
      ([a, values]) => typeof picked[a] === "string" && values.includes(picked[a]) && picked[a] !== values[0],
    )
    .map(([a]) => `${a}=${picked[a]}`)
    .join(",");
}

/** Where a set on `id` goes while variant `key` of `component` is edited: its variant address, or `id` itself. */
export function variantAddr(doc: Doc, component: Node, key: string, id: string): string {
  if (!key || id.includes("/")) return id;
  if (id === component.id) return `${component.id}@${key}`;
  return componentOf(doc, id as Id)?.id === component.id ? `${component.id}@${key}/${id}` : id;
}

/** What variant `key` of `component` sets on `id` (the component or a node inside it), in the node's own props. */
export function variantProps(component: Node, key: string, id: string): Props {
  const layer = ((component.props.variants ?? {}) as Record<string, Props>)[key] ?? {};
  if (id === component.id)
    return Object.fromEntries(Object.entries(layer).filter(([k]) => !k.startsWith("o:")));
  const prefix = `o:${id}:`;
  return Object.fromEntries(
    Object.entries(layer)
      .filter(([k]) => k.startsWith(prefix))
      .map(([k, v]) => [k.slice(prefix.length), v]),
  );
}

/** The same client, with every `set` sent to `to(id)` instead: how the inspector writes into a variant. */
export function retargeted(client: DocClient, to: (id: string) => string): DocClient {
  const map = (ops: readonly Op[]): Op[] =>
    ops.map((op) => (op.op === "set" ? { ...op, id: to(op.id) as Id } : op));
  return Object.assign(Object.create(client) as DocClient, {
    apply: (label: string, ops: readonly Op[]) => client.apply(label, map(ops)),
    gesture(label: string): ClientGesture {
      const g = client.gesture(label);
      return { ...g, preview: (ops) => g.preview(map(ops)) };
    },
  });
}

/** A component property's name from a layer's name: "Main label" is mainLabel. */
export function propertyName(layer: string, taken: readonly string[] = []): string {
  const words = layer.split(/[^A-Za-z0-9]+/).filter(Boolean);
  let name = words.map((w, i) => (i ? w[0]?.toUpperCase() + w.slice(1) : w.toLowerCase())).join("");
  if (!/^[a-z]/.test(name)) name = `p${name}`;
  name = name.slice(0, 28);
  let n = 1;
  let out = name;
  while (taken.includes(out)) out = `${name}${++n}`;
  return out;
}

/** An instance's props that say where and what it is, not how it looks: they stay when its overrides are pushed. */
const OWN = new Set([
  ...["x", "y", "rotation", "visible", "absolute", "constraints", "inSlot", "mode"],
  ...["w", "h", "minW", "maxW", "minH", "maxH", "component", "variant", "properties"],
]);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * "Push overrides": what an instance changes (its `o:<path>:<prop>` overrides, and the look it sets on itself)
 * goes into the variant it shows, or into the component and its layers when it shows the base, and comes off
 * the instance. Its place, size and picked variant stay its own. One transaction; no ops when there is nothing.
 */
export function pushOps(doc: Doc, instance: Node): Op[] {
  const component = doc.nodes.get(instance.props.component as Id);
  if (!component) return [];
  const axes = (component.props.axes ?? {}) as Record<string, string[]>;
  const key = variantKey(axes, (instance.props.variant ?? {}) as Props);
  const looks = { ...component.props, ...variantProps(component, key, component.id) };
  const mine = Object.entries(instance.props).filter(([k]) => k.startsWith("o:") || !OWN.has(k));
  // a look the component already has is only taken off
  const moved = mine.filter(([k, v]) => k.startsWith("o:") || !same(v, looks[k]));
  if (!mine.length) return [];
  const clear: Op = { op: "set", id: instance.id, props: Object.fromEntries(mine.map(([k]) => [k, null])) };
  const own = Object.fromEntries(moved.filter(([k]) => !k.startsWith("o:")));
  if (key)
    return [{ op: "set", id: `${component.id}@${key}` as Id, props: Object.fromEntries(moved) }, clear];
  // the base: each override is set on the layer it names; through a nested instance that is an override on it
  const byPath = new Map<string, Props>();
  for (const [k, v] of moved) {
    const m = /^o:(.+):([^:]+)$/.exec(k);
    if (m) byPath.set(m[1] as string, { ...byPath.get(m[1] as string), [m[2] as string]: v });
  }
  return [
    ...(Object.keys(own).length ? [{ op: "set" as const, id: component.id, props: own }] : []),
    ...[...byPath].map(([path, props]): Op => ({ op: "set", id: path as Id, props })),
    clear,
  ];
}
