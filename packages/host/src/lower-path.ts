import { childrenOf, type Doc, type Id, layout, type Node, type Op } from "@klein/core";
import { type BooleanOp, type Outline, type Placed, pathOps } from "@klein/render";
import { LOWERINGS, type LowerCtx, type LowerResult } from "./lower.ts";

const SHAPES = new Set(["rect", "ellipse", "line", "path"]);
const BOOLEANS: readonly BooleanOp[] = ["union", "subtract", "intersect", "exclude"];
/** What a path made from a shape keeps of the shape's look; geometry and layout stay behind. */
const LOOK = [
  "fills",
  "strokes",
  "strokeWidth",
  "strokeCap",
  "strokeJoin",
  "strokeDash",
  "shadows",
  "blur",
  "blend",
  "opacity",
  "visible",
  "effectStyle",
];
export const problem = (path: string, message: string): LowerResult => ({ problems: [{ path, message }] });

/** The node an id or $ref names, or why there is none that may be used. */
export function nodeOf(name: unknown, path: string, ctx: LowerCtx): Node | string {
  if (typeof name !== "string") return `${path} must be a node id`;
  const id = name.startsWith("$") ? ctx.ref(name) : (name as Id);
  const node = id && ctx.doc.nodes.get(id);
  if (!node) return `node "${name}" does not exist`;
  return node;
}

/** The node's outline in its parent's coordinates, laid out as it is drawn. */
function outlineOf(doc: Doc, node: Node, ctx: LowerCtx): Outline {
  const box = layout(doc, node.id, ctx.env).get(node.id);
  if (!box) throw new Error(`"${node.name}" is hidden: show it first`);
  const p = node.props;
  return {
    kind: node.kind as Outline["kind"],
    ...box,
    ...(typeof p.rotation === "number" ? { rotation: p.rotation } : {}),
    ...(typeof p.radius === "number" ? { radius: p.radius } : {}),
    ...(typeof p.d === "string" ? { d: p.d } : {}),
    ...(p.fillRule === "evenodd" ? { evenOdd: true } : {}),
  };
}

let unnamed = 0;
/** A path node for `placed`, with `look`, after `where` among its siblings. */
function pathCreate(
  op: Record<string, unknown>,
  where: Node,
  placed: Placed,
  look: Record<string, unknown>,
): Op {
  const ref = typeof op.ref === "string" ? op.ref : `$_path${++unnamed}`; // one batch may lower several
  return {
    op: "create",
    ref: ref as `$${string}`,
    kind: "path",
    name: typeof op.name === "string" ? op.name : where.name,
    at: { parent: where.parent as Id, after: where.id },
    props: {
      ...look,
      d: placed.d,
      x: placed.x,
      y: placed.y,
      w: placed.w,
      h: placed.h,
      ...(placed.evenOdd ? { fillRule: "evenodd" } : {}),
    },
  };
}
const lookOf = (n: Node) => Object.fromEntries(Object.entries(n.props).filter(([k]) => LOOK.includes(k)));
export const extra = (op: Record<string, unknown>, allowed: string[]) =>
  Object.keys(op).find((k) => !["op", "ref", "name", ...allowed].includes(k));

/** `{op:"boolean", ids, operation}`: the shapes, in order, as one path in place of the first; they are deleted. */
LOWERINGS.boolean = (op, ctx) => {
  const bad = extra(op, ["ids", "operation"]);
  if (bad) return problem(bad, `boolean has no field "${bad}"`);
  if (!BOOLEANS.includes(op.operation as BooleanOp))
    return problem("operation", `operation is one of ${BOOLEANS.join(", ")}`);
  if (!Array.isArray(op.ids) || op.ids.length < 2 || op.ids.length > 50)
    return problem("ids", "a boolean takes 2 to 50 shape ids");
  const nodes: Node[] = [];
  for (const [i, name] of op.ids.entries()) {
    const n = nodeOf(name, `ids[${i}]`, ctx);
    if (typeof n === "string") return problem(`ids[${i}]`, n);
    if (!SHAPES.has(n.kind))
      return problem(
        `ids[${i}]`,
        `"${n.name}" is a ${n.kind}; a boolean takes rects, ellipses, lines and paths`,
      );
    if (n.parent !== nodes[0]?.parent && nodes.length)
      return problem(`ids[${i}]`, "the shapes of a boolean share one parent");
    if (nodes.includes(n)) return problem(`ids[${i}]`, `"${n.name}" is named twice`);
    nodes.push(n);
  }
  const first = nodes[0] as Node;
  const placed = pathOps(ctx.ck).boolean(
    nodes.map((n) => outlineOf(ctx.doc, n, ctx)),
    op.operation as BooleanOp,
  );
  // the result takes the place of the top-most shape, and the look of the first
  const top = childrenOf(ctx.doc, first.parent as Id)
    .filter((c) => nodes.includes(c))
    .at(-1) as Node;
  return {
    ops: [
      pathCreate({ ...op, name: op.name ?? first.name }, top, placed, lookOf(first)),
      ...nodes.map((n): Op => ({ op: "delete", id: n.id })),
    ],
  };
};

/** `{op:"outline", id}`: the stroke as a filled path above the shape; the shape keeps its fill, if it has one. */
LOWERINGS.outline = (op, ctx) => {
  const bad = extra(op, ["id"]);
  if (bad) return problem(bad, `outline has no field "${bad}"`);
  const n = nodeOf(op.id, "id", ctx);
  if (typeof n === "string") return problem("id", n);
  if (!SHAPES.has(n.kind))
    return problem("id", `"${n.name}" is a ${n.kind}; outline takes a shape with a stroke`);
  const strokes = (n.props.strokes ??
    (n.kind === "line" ? [{ kind: "solid", color: "#000000" }] : [])) as unknown[];
  const width = typeof n.props.strokeWidth === "number" ? n.props.strokeWidth : 1;
  if (!strokes.length || !(width > 0)) return problem("id", `"${n.name}" has no stroke to outline`);
  const placed = pathOps(ctx.ck).outline(outlineOf(ctx.doc, n, ctx), {
    width,
    ...(typeof n.props.strokeCap === "string" ? { cap: n.props.strokeCap as "round" } : {}),
    ...(typeof n.props.strokeJoin === "string" ? { join: n.props.strokeJoin as "round" } : {}),
  });
  if (n.props.strokeDash) ctx.warn(`"${n.name}" has a dashed stroke: its outline is solid`);
  const look = { ...lookOf(n), fills: strokes, strokes: [] };
  const fills = (n.props.fills ?? []) as unknown[];
  const keepShape = n.kind !== "line" && fills.length > 0;
  return {
    ops: [
      pathCreate({ ...op, name: op.name ?? `${n.name} stroke` }, n, placed, look),
      keepShape ? { op: "set", id: n.id, props: { strokes: [] } } : { op: "delete", id: n.id },
    ],
  };
};

/** `{op:"flatten", id}`: a shape, or a group of shapes, as one path in its place. */
LOWERINGS.flatten = (op, ctx) => {
  const bad = extra(op, ["id"]);
  if (bad) return problem(bad, `flatten has no field "${bad}"`);
  const n = nodeOf(op.id, "id", ctx);
  if (typeof n === "string") return problem("id", n);
  const parts = n.kind === "group" ? childrenOf(ctx.doc, n.id) : [n];
  const odd = parts.find((c) => !SHAPES.has(c.kind));
  if (odd || !parts.length)
    return problem(
      "id",
      odd
        ? `"${odd.name}" is a ${odd.kind}; flatten takes shapes and groups of shapes`
        : `"${n.name}" is empty`,
    );
  if (n.kind === "group" && n.props.rotation)
    ctx.warn(`"${n.name}" is turned: its shapes are flattened unturned`);
  // a group's children are laid out inside it: their outlines move by the group's own place
  const shift =
    n.kind === "group" ? (layout(ctx.doc, n.id, ctx.env).get(n.id) ?? { x: 0, y: 0 }) : { x: 0, y: 0 };
  const placed = pathOps(ctx.ck).flatten(
    parts.map((c) => {
      const o = outlineOf(ctx.doc, c, ctx);
      return { ...o, x: o.x + shift.x, y: o.y + shift.y };
    }),
  );
  return {
    ops: [pathCreate(op, n, placed, lookOf(parts[0] as Node)), { op: "delete", id: n.id }],
  };
};
