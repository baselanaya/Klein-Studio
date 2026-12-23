import { rewire } from "./apply.ts";
import { emptyDoc } from "./codec.ts";
import { childrenOf } from "./index-derived.ts";
import { orderBetween } from "./order.ts";
import { OVERRIDE } from "./schema.ts";
import type { Doc, Id, Node } from "./types.ts";

const SYSTEM = new Set(["variable", "collection", "style", "font"]);
const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

/**
 * A new document named `name` with one empty page, then a brand kit's design system under new ids: its
 * collections and variables with their modes, styles and fonts; every component with the frames, pages or scenes
 * around it (but none of their other layers); and every frame named "logos" placed directly on a page, whole. The
 * kit's root props come too, for its brand rules. Every reference names the copy, and nothing names the kit.
 * `whole`: every node of the kit and no empty page (a template). `mint`: the new ids, random by default.
 */
export function fromKit(kit: Doc, name: string, opts: { whole?: boolean; mint?: () => Id } = {}): Doc {
  const keep = new Set<Id>();
  const whole = (n: Node) => {
    keep.add(n.id);
    for (const c of childrenOf(kit, n.id)) whole(c);
  };
  const withParents = (n: Node) => {
    whole(n);
    for (let up = n.parent; up !== null && up !== kit.root; up = kit.nodes.get(up)?.parent ?? null)
      keep.add(up);
  };
  for (const n of childrenOf(kit, kit.root)) if (opts.whole || SYSTEM.has(n.kind)) whole(n);
  for (const n of opts.whole ? [] : kit.nodes.values()) {
    if (n.kind === "frame" && n.props.component === true) withParents(n);
    const parent = n.parent === null ? undefined : kit.nodes.get(n.parent);
    if (n.kind === "frame" && parent?.kind === "page" && n.name.toLowerCase() === "logos") withParents(n);
  }

  const base = emptyDoc(name);
  const page = base.nodes.get("p1" as Id) as Node;
  const twins = new Map<Id, Id>([[kit.root, base.root]]);
  const taken = new Set<Id>(opts.whole ? [base.root] : base.nodes.keys());
  const next =
    opts.mint ??
    (() => `n_${Array.from({ length: 6 }, () => BASE32[Math.floor(Math.random() * 32)]).join("")}` as Id);
  const mint = (): Id => {
    for (;;) {
      const id = next();
      if (kit.nodes.has(id) || taken.has(id)) continue;
      taken.add(id);
      return id;
    }
  };
  for (const id of keep) twins.set(id, mint());

  const nodes = new Map(base.nodes);
  if (opts.whole) nodes.delete(page.id);
  const root = base.nodes.get(base.root) as Node;
  // the root's props are its brand rules, which name no node, so they come whole
  nodes.set(root.id, { ...root, props: rewire(kit.nodes.get(kit.root)?.props ?? {}, twins) });
  // the kit's top-level nodes keep their order, after the new first page
  const top = new Map<Id, string>();
  let last = opts.whole ? null : page.order;
  for (const n of childrenOf(kit, kit.root)) {
    last = orderBetween(last, null);
    top.set(n.id, last);
  }
  for (const id of keep) {
    const n = kit.nodes.get(id) as Node;
    const parent = twins.get(n.parent as Id) as Id;
    const props = rewire(n.props, twins);
    nodes.set(twins.get(id) as Id, {
      id: twins.get(id) as Id,
      kind: n.kind,
      name: n.name,
      parent,
      order: top.get(id) ?? n.order,
      props: withoutLinksOut(props, taken),
    });
  }
  return { version: base.version, root: base.root, nodes };
}

/** Props without the prototype links (own, overridden or in a variant) to a screen the kit kept back. */
function withoutLinksOut(props: Record<string, unknown>, kept: ReadonlySet<Id>): Record<string, unknown> {
  const out = (v: unknown) =>
    !!v && typeof v === "object" && "to" in v && !kept.has(String(v.to).split("/")[0] as Id);
  const clean = (o: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries(o).filter(([k, v]) => !((k === "link" || OVERRIDE.exec(k)?.[2] === "link") && out(v))),
    );
  const cleaned = clean(props);
  const variants = cleaned.variants as Record<string, Record<string, unknown>> | undefined;
  if (variants)
    cleaned.variants = Object.fromEntries(Object.entries(variants).map(([k, l]) => [k, clean(l)]));
  return cleaned;
}

/** Every asset hash the document's nodes name: fonts, images, image fills, clips and sounds. */
export function assetsOf(doc: Doc): string[] {
  const found = new Set<string>();
  const walk = (v: unknown, key?: string) => {
    if (key === "asset" && typeof v === "string" && /^[0-9a-f]{64}$/.test(v)) found.add(v);
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  for (const n of doc.nodes.values()) walk(n.props);
  return [...found];
}
