// The two ops a theme is made of (M18): a mode's values for many variables at once, and binding the colours a
// subtree already shows to the variables that hold them. Before them a dark theme was one `set` per variable
// and one per node.
import { childrenOf, type Id, type Node, type Op } from "@klein/core";
import { LOWERINGS, type LowerCtx, type LowerResult } from "./lower.ts";
import { extra, nodeOf, problem } from "./lower-path.ts";

/** A collection of more variables than this is given its mode in several ops. */
const MAX_VALUES = 200;
/** A subtree of more nodes than this is bound frame by frame. */
const MAX_BOUND = 2000;
const COLOUR = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const MODE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/;
/** The paints whose colour a variable can hold. */
const PAINTS = ["fills", "strokes", "shadows"];

const kindOf = (v: unknown) =>
  typeof v === "number"
    ? "number"
    : typeof v === "string"
      ? COLOUR.test(v)
        ? "colour"
        : "string"
      : typeof v === "object" && v !== null && "alias" in v
        ? "alias"
        : "other";
/** #RRGGBB and #RRGGBBFF are one colour, in either case. */
const colourKey = (v: string) => (v.length === 9 && /ff$/i.test(v) ? v.slice(0, 7) : v).toLowerCase();

/** The collection named, or undefined where none is: variables need not be in one. */
function collectionOf(name: unknown, path: string, ctx: LowerCtx): Node | string | undefined {
  if (name === undefined) return;
  const c = nodeOf(name, path, ctx);
  if (typeof c === "string") return c;
  return c.kind === "collection" ? c : `"${c.name}" is a ${c.kind}, not a collection`;
}

/** The variables of a collection, or with none named every variable of the document. */
const variablesOf = (collection: Node | undefined, ctx: LowerCtx) =>
  collection
    ? childrenOf(ctx.doc, collection.id).filter((n) => n.kind === "variable")
    : [...ctx.doc.nodes.values()].filter((n) => n.kind === "variable");
const where = (collection: Node | undefined) => (collection ? `"${collection.name}"` : "the document");

/**
 * `{op:"mode", name, values, collection?}`: many variables' values in one mode. With a collection, the mode is
 * made if it has none of that name and only its variables are meant.
 */
LOWERINGS.mode = (op, ctx): LowerResult => {
  const bad = extra(op, ["collection", "values"]);
  if (bad) return problem(bad, `mode has no field "${bad}" (it has: collection, name, values)`);
  const collection = collectionOf(op.collection, "collection", ctx);
  if (typeof collection === "string") return problem("collection", collection);
  if (typeof op.name !== "string" || !MODE.test(op.name))
    return problem("name", 'name is the mode\'s name, as in "dark": letters, digits, . _ -, at most 32');
  const mode = op.name;
  const values = op.values;
  if (typeof values !== "object" || values === null || Array.isArray(values))
    return problem("values", "values is an object: a variable's id or name, then its value in this mode");
  const entries = Object.entries(values);
  if (!entries.length) return problem("values", "values names no variable");
  if (entries.length > MAX_VALUES)
    return problem("values", `${entries.length} variables; a mode op takes at most ${MAX_VALUES}`);

  const variables = variablesOf(collection, ctx);
  const made: Op[] = [];
  const modes = Array.isArray(collection?.props.modes) ? (collection.props.modes as string[]) : ["Default"];
  if (collection && !modes.includes(mode))
    made.push({ op: "set", id: collection.id, props: { modes: [...modes, mode] } });
  const seen = new Set<Id>();
  for (const [key, value] of entries) {
    const path = `values.${key}`;
    const id = key.startsWith("$") ? ctx.ref(key) : (key as Id);
    const named = variables.filter((v) => v.name === key);
    const variable = variables.find((v) => v.id === id) ?? (named.length === 1 ? named[0] : undefined);
    if (!variable) {
      if (named.length > 1) return problem(path, `${named.length} variables are named "${key}": use an id`);
      const elsewhere = id && ctx.doc.nodes.get(id);
      return problem(
        path,
        elsewhere?.kind === "variable"
          ? `the variable "${elsewhere.name}" is in another collection, not ${where(collection)}`
          : `${where(collection)} has no variable "${key}" (it has: ${variables
              .slice(0, 20)
              .map((v) => v.name)
              .join(", ")})`,
      );
    }
    if (seen.has(variable.id)) return problem(path, `"${variable.name}" is given twice`);
    seen.add(variable.id);
    const [is, was] = [kindOf(value), kindOf(variable.props.value)];
    if (is === "other")
      return problem(path, "a value is a colour, a number, a string or { alias: <variable> }");
    // an alias stands for any type; core checks what it names
    if (is !== "alias" && was !== "alias" && was !== "other" && is !== was)
      return problem(
        path,
        `"${variable.name}" holds a ${was} (${JSON.stringify(variable.props.value)}); ${JSON.stringify(value)} is a ${is}`,
      );
    const before = (variable.props.values as Record<string, unknown> | undefined) ?? {};
    made.push({ op: "set", id: variable.id, props: { values: { ...before, [mode]: value } } });
  }
  return { ops: made };
};

/**
 * `{op:"bind", within, collection?}`: each plain colour in the subtree that one variable (of the collection) holds
 * (its default value) now follows that variable. A colour two variables hold is left alone and named in a
 * warning, since which one is meant is not ours to guess; so is a property that is bound already.
 */
LOWERINGS.bind = (op, ctx): LowerResult => {
  const bad = extra(op, ["within", "collection"]);
  if (bad) return problem(bad, `bind has no field "${bad}" (it has: within, collection)`);
  const within = nodeOf(op.within, "within", ctx);
  if (typeof within === "string") return problem("within", within);
  const collection = collectionOf(op.collection, "collection", ctx);
  if (typeof collection === "string") return problem("collection", collection);

  const holders = new Map<string, Node[]>();
  for (const v of variablesOf(collection, ctx)) {
    if (kindOf(v.props.value) !== "colour") continue;
    const key = colourKey(String(v.props.value));
    holders.set(key, [...(holders.get(key) ?? []), v]);
  }
  if (!holders.size) return problem("collection", `${where(collection)} has no colour variables`);

  const made: Op[] = [];
  const unsure = new Set<string>();
  const todo = [within];
  let seen = 0;
  for (let node = todo.pop(); node; node = todo.pop()) {
    if (++seen > MAX_BOUND)
      return problem("within", `more than ${MAX_BOUND} nodes; bind one frame at a time`);
    todo.push(...childrenOf(ctx.doc, node.id));
    const bound = (node.props.bind as Record<string, unknown> | undefined) ?? {};
    const more: Record<string, Id> = {};
    for (const prop of PAINTS) {
      const paints: unknown = node.props[prop];
      if (!Array.isArray(paints)) continue;
      for (const [i, paint] of paints.entries()) {
        const colour = (paint as { color?: unknown } | null)?.color;
        const path = `${prop}[${i}].color`;
        if (typeof colour !== "string" || !COLOUR.test(colour) || bound[path] != null) continue;
        const held = holders.get(colourKey(colour)) ?? [];
        if (held.length > 1) unsure.add(`${colour} (${held.map((v) => v.name).join(", ")})`);
        if (held.length === 1) more[path] = (held[0] as Node).id;
      }
    }
    if (Object.keys(more).length)
      made.push({ op: "set", id: node.id, props: { bind: { ...bound, ...more } } });
  }
  if (unsure.size)
    ctx.warn(`bind left colours that several variables hold: ${[...unsure].slice(0, 8).join("; ")}`);
  if (!made.length)
    return problem(
      "within",
      `no plain colour in "${within.name}" is the value of one variable of ${where(collection)}`,
    );
  return { ops: made };
};
