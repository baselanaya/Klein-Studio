import { z } from "zod";
import { childrenOf } from "./index-derived.ts";
import { limitProblem, MAX_NODES } from "./limits.ts";
import { isOrder, orderBetween } from "./order.ts";
import { CHILD_KINDS, isId, KINDS, pathOf, validateProps } from "./schema.ts";
import type { Doc, Id, Node, Problem, ProblemCode } from "./types.ts";

export const FORMAT_VERSION = 3;

type Raw = Record<string, unknown>;
/** `migrations[n]` lifts a file of version n + 1 to version n + 2. */
const migrations: readonly ((file: Raw) => Raw)[] = [
  // 1 → 2 (M12): only kinds and props were added, so a version 1 file means the same. The bump makes a build that
  // reads only version 1 refuse a newer file by its version, instead of by the first prop it does not know.
  (file) => ({ ...file, version: 2 }),
  // 2 → 3 (M13): the font kind and the blend, mask, fill rule, join and italic props were added; nothing changed.
  (file) => ({ ...file, version: 3 }),
];

const isRecord = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);

const NodeShape = z.strictObject({
  id: z.string().refine(isId, "expected an id: a lowercase letter, then up to 31 of a-z, 0-9 and _"),
  kind: z.enum(KINDS),
  name: z.string(),
  parent: z.string().nullable(),
  order: z.string().refine(isOrder, "not a valid order key"),
  props: z.record(z.string(), z.unknown()),
});

/** Migrates, then validates. Lists every problem it can find; never throws on bad input. */
export function parse(json: unknown): { ok: true; doc: Doc } | { ok: false; problems: Problem[] } {
  const problems: Problem[] = [];
  const bad = (path: string, message: string, code: ProblemCode = "bad-file") =>
    problems.push({ opIndex: -1, code, path, message });
  const fail = (path: string, message: string) => {
    bad(path, message);
    return { ok: false as const, problems };
  };

  if (!isRecord(json) || json.format !== "klein")
    return fail("format", 'not a Klein document: "format" must be "klein"');
  const version = json.version;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1)
    return fail("version", '"version" must be a positive integer');
  if (version > FORMAT_VERSION)
    return fail(
      "version",
      `this file is version ${version}, and this build of Klein reads up to version ${FORMAT_VERSION}`,
    );
  let file: Raw = json;
  for (const migrate of migrations.slice(version - 1)) file = migrate(file);
  if (!Array.isArray(file.nodes)) return fail("nodes", '"nodes" must be an array');
  if (file.nodes.length > MAX_NODES) {
    bad("nodes", `a document holds at most ${MAX_NODES} nodes; this file has ${file.nodes.length}`, "limit");
    return { ok: false, problems };
  }

  const nodes = new Map<Id, Node>();
  const indexOf = new Map<Id, number>();
  for (const [i, raw] of (file.nodes as unknown[]).entries()) {
    const r = NodeShape.safeParse(raw);
    if (!r.success) {
      for (const issue of r.error.issues) bad(pathOf([`nodes[${i}]`, ...issue.path]), issue.message);
      continue;
    }
    const { id, kind, name, parent, order } = r.data;
    if (nodes.has(id)) {
      bad(`nodes[${i}].id`, `duplicate id "${id}"`);
      continue;
    }
    const props = (raw as { props: Raw }).props; // as read; zod's copy could drop a "__proto__" key
    const checked = validateProps(kind, props);
    if (!checked.ok)
      for (const issue of checked.issues)
        bad(pathOf([`nodes[${i}].props`, ...(issue.path ? [issue.path] : [])]), issue.message, issue.code);
    nodes.set(id, { id, kind, name, parent: parent as Id | null, order, props });
    indexOf.set(id, i);
  }

  const root = typeof file.root === "string" ? nodes.get(file.root as Id) : undefined;
  if (root?.kind !== "document" || root.parent !== null)
    bad("root", '"root" must be the id of a document node that has no parent');
  for (const [id, node] of nodes) {
    if (node === root) continue;
    const path = `nodes[${indexOf.get(id)}].parent`;
    const parent = node.parent === null ? undefined : nodes.get(node.parent);
    if (node.parent === null) bad(path, "only the root has no parent", "bad-parent");
    else if (!parent) bad(path, `parent "${node.parent}" does not exist`, "bad-parent");
    else if (!CHILD_KINDS[parent.kind].includes(node.kind))
      bad(path, `a ${node.kind} cannot be inside a ${parent.kind}`, "bad-parent");
    // on a cycle if walking up comes back here; the step limit ends walks that enter someone else's cycle
    let up = parent;
    for (let steps = nodes.size; up && up !== node && steps > 0; steps--)
      up = up.parent === null ? undefined : nodes.get(up.parent);
    if (up === node) bad(path, `"${id}" is its own ancestor`, "cycle");
  }

  const over = problems.length ? undefined : limitProblem(nodes);
  if (over) bad("nodes", over, "limit");
  if (problems.length || !root) return { ok: false, problems };
  return { ok: true, doc: { version: FORMAT_VERSION, root: root.id, nodes } };
}

// Sorted keys at every level. A colour is written in upper case. "color" is also a name a person gives an axis, a
// text property or a mode, and those values stay as typed: only a hex colour under that key is changed.
const HEX = /^#[0-9a-f]{3,8}$/i;
const canon = (v: unknown, key?: string): string =>
  Array.isArray(v)
    ? `[${v.map((x) => canon(x)).join(",")}]`
    : isRecord(v)
      ? `{${Object.keys(v)
          .sort()
          .map((k) => `${JSON.stringify(k)}:${canon(v[k], k)}`)
          .join(",")}}`
      : JSON.stringify(key === "color" && typeof v === "string" && HEX.test(v) ? v.toUpperCase() : v);

/** Each node's line, by the node: nodes are never changed in place, and a save rewrites the few that are new. */
const lineOf = new WeakMap<Node, string>();

/** Canonical text: tree order, one node per line, each line after the first starting with its comma. */
export function serialize(doc: Doc): string {
  const lines: string[] = [];
  const stack = [doc.root];
  for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
    const n = doc.nodes.get(id);
    if (!n) continue;
    let line = lineOf.get(n);
    if (line === undefined) {
      const head = [n.id, n.kind, n.name, n.parent, n.order].map((v) => JSON.stringify(v));
      line = `{"id":${head[0]},"kind":${head[1]},"name":${head[2]},"parent":${head[3]},"order":${head[4]},"props":${canon(n.props)}}`;
      // as one flat string: joining the pieces a template left costs twice as much on every save after
      line = JSON.parse(JSON.stringify(line)) as string;
      lineOf.set(n, line);
    }
    lines.push(line);
    const kids = childrenOf(doc, id);
    for (let i = kids.length - 1; i >= 0; i--) stack.push((kids[i] as Node).id);
  }
  return `{"format":"klein","version":${doc.version},"root":${JSON.stringify(doc.root)},\n"nodes":[\n${lines.join("\n,")}\n]}\n`;
}

/** A document named `name` with one empty page. */
export function emptyDoc(name: string): Doc {
  const order = orderBetween(null, null);
  const doc: Node = { id: "doc" as Id, kind: "document", name, parent: null, order, props: {} };
  const page: Node = { id: "p1" as Id, kind: "page", name: "Page 1", parent: doc.id, order, props: {} };
  return { version: FORMAT_VERSION, root: doc.id, nodes: new Map([doc, page].map((n) => [n.id, n])) };
}
