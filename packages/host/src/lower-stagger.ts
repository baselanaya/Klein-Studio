import {
  childrenOf,
  DEFAULTS,
  type Ease,
  evaluate,
  type Id,
  type Node,
  type Op,
  resolveDoc,
  splitTextOps,
  staggerOps,
  type TextPart,
} from "@klein/core";
import { LOWERINGS, type LowerCtx, type LowerResult } from "./lower.ts";
import { extra, nodeOf, problem } from "./lower-path.ts";

/** A layer by id or $ref, or inside an instance by its address (instance/…/layer), as a block's target takes it. */
function layerOf(name: unknown, path: string, ctx: LowerCtx): Node | string {
  if (typeof name !== "string" || !name.includes("/")) return nodeOf(name, path, ctx);
  const [head, ...rest] = name.split("/");
  const instance = nodeOf(head, path, ctx);
  if (typeof instance === "string") return instance;
  return (
    resolveDoc(ctx.doc).nodes.get([instance.id, ...rest].join("/") as Id) ?? `node "${name}" does not exist`
  );
}

/** More layers than this is no stagger anyone watches, and each is up to three nodes. */
const MAX_TARGETS = 200;
const FIELDS = ["targets", "children_of", "by", "prop", "from", "to", "start", "step", "length", "ease"];
const tooMany = (n: number) => `${n} parts; a stagger takes at most ${MAX_TARGETS}`;

const sceneAbove = (node: Node, ctx: LowerCtx): Node | undefined => {
  for (let n: Node | undefined = node; n?.parent; n = ctx.doc.nodes.get(n.parent))
    if (n.kind === "scene") return n;
  return;
};
/**
 * The scene of a device whose screen shows a page holding `node`: that scene's blocks reach the layer (M14 Task 3).
 * shortcut: the first such device, in document order, when several show the page.
 */
const deviceShowing = (node: Node, ctx: LowerCtx): { scene: Node } | undefined => {
  const chain = new Set<string>();
  for (let n: Node | undefined = node; n; n = n.parent ? ctx.doc.nodes.get(n.parent) : undefined)
    chain.add(n.id);
  for (const device of ctx.doc.nodes.values()) {
    if (device.kind !== "device" || !chain.has(String(device.props.screen))) continue;
    const scene = sceneAbove(device, ctx);
    if (scene) return { scene };
  }
  return;
};

/** The text's laid-out lines, or its letters each at its place, as parts of its content. */
function partsOf(text: Node, by: "line" | "character", ctx: LowerCtx) {
  const layer = evaluate(ctx.doc, text.id, 0, ctx.env).layers[0];
  if (!layer?.text) throw new Error(`"${text.name}" has no text to split`);
  const { lines, content, runs = [], ...run } = layer.text;
  const measure = (from: number, to: number) => {
    const styled = runs
      .filter((r) => r.start < to && r.end > from)
      .map((r) => ({ ...r, start: Math.max(r.start, from) - from, end: Math.min(r.end, to) - from }));
    const piece = { ...run, align: "left" as const, content: content.slice(from, to) };
    return ctx.env.text.measure(styled.length ? { ...piece, runs: styled } : piece, null);
  };
  const parts: TextPart[] = [];
  let at = 0;
  for (const line of lines) {
    const words = line.text.trim();
    if (!words) continue;
    const start = content.indexOf(words, at);
    if (start < 0) throw new Error(`"${text.name}" cannot be split: its lines are not its content`);
    at = start + words.length;
    if (by === "line") {
      parts.push({ text: words, start });
      continue;
    }
    for (const { segment, index } of new Intl.Segmenter().segment(words)) {
      if (!segment.trim()) continue;
      const end = start + index + segment.length;
      const alone = measure(end - segment.length, end).lines[0];
      const upTo = measure(start, end).lines[0];
      if (!alone || !upTo) continue;
      // up to and with this letter, less the letter: so a kerned pair stays as close as it was
      const x = line.x + upTo.w - alone.w - alone.x;
      const y = line.baseline - alone.baseline;
      parts.push({ text: segment, start: start + index, at: { x, y } });
    }
  }
  return { parts, size: layer.size };
}

/**
 * `{op:"stagger", targets: [...] | children_of, by?, prop?, from?, to?, start?, step?, length?, ease?}`: blocks that
 * bring layers in one after another. `children_of` a text takes it apart, by line or by character.
 */
LOWERINGS.stagger = (op, ctx): LowerResult => {
  const bad = extra(op, FIELDS);
  if (bad) return problem(bad, `stagger has no field "${bad}" (it has: ${FIELDS.join(", ")})`);
  for (const key of ["start", "step", "length"]) {
    const v = op[key];
    if (v !== undefined && !(typeof v === "number" && v >= 0 && v <= 3600))
      return problem(key, `${key} is a number of seconds, 0 or more`);
  }
  if (op.prop !== undefined && typeof op.prop !== "string") return problem("prop", "prop is a property name");
  if (op.prop === undefined && (op.from !== undefined || op.to !== undefined))
    return problem("prop", "from and to need prop; without prop each layer fades in and rises");
  if ((op.targets === undefined) === (op.children_of === undefined))
    return problem("targets", "give exactly one of targets (a list of ids) and children_of (an id)");

  let nodes: Node[] = [];
  let text: Node | undefined;
  if (op.children_of !== undefined) {
    const of = nodeOf(op.children_of, "children_of", ctx);
    if (typeof of === "string") return problem("children_of", of);
    if (of.kind === "text") text = of;
    else nodes = childrenOf(ctx.doc, of.id).filter((n) => n.kind !== "block" && n.kind !== "stage");
    if (!text && !nodes.length) return problem("children_of", `"${of.name}" has no layers in it`);
  } else {
    if (!Array.isArray(op.targets) || !op.targets.length)
      return problem("targets", "targets is a list of ids");
    for (const [i, name] of op.targets.entries()) {
      const n = layerOf(name, `targets[${i}]`, ctx);
      if (typeof n === "string") return problem(`targets[${i}]`, n);
      if (nodes.includes(n)) return problem(`targets[${i}]`, `"${n.name}" is named twice`);
      nodes.push(n);
    }
  }
  if (nodes.length > MAX_TARGETS)
    return problem(op.targets ? "targets" : "children_of", tooMany(nodes.length));
  if (op.by !== undefined && op.by !== "line" && op.by !== "character")
    return problem("by", 'by is "line" or "character"');
  if (op.by !== undefined && !text) return problem("by", "by splits a text: name one in children_of");
  if (op.ref !== undefined && !text)
    return problem("ref", "a stagger makes a layer only when it splits a text");
  // a layer inside an instance is where its instance is
  const first = text ?? ctx.doc.nodes.get((nodes[0] as Node).id.split("/")[0] as Id) ?? (nodes[0] as Node);
  const shown = sceneAbove(first, ctx) ? undefined : deviceShowing(first, ctx);
  const scene = sceneAbove(first, ctx) ?? shown?.scene;
  if (!scene)
    return problem(
      op.targets ? "targets" : "children_of",
      "a stagger needs layers inside a scene, or on a page a device in a scene shows",
    );
  if (shown && text)
    return problem("by", "a text on a device's page is not split: stagger the layers around it instead");

  const made: Op[] = [];
  let targets: (Id | `$${string}`)[] = nodes.map((n) => n.id);
  // a layer inside an instance is not a node of the document: it rests where the instance shows it
  let rest: Record<string, unknown>[] | undefined = nodes.map((n) => ({ ...DEFAULTS[n.kind], ...n.props }));
  if (text) {
    const { id, name, props } = text;
    if ((props.bind as Record<string, unknown> | undefined)?.content)
      return problem("children_of", `"${name}" shows a variable: split, it would no longer follow it`);
    const by = op.by === "character" ? "character" : "line";
    // each letter is measured with all before it on its line, so a long text is refused before that
    const long = String(props.content ?? "").length;
    if (by === "character" && long > MAX_TARGETS * 10) return problem("by", tooMany(long));
    const { parts, size } = partsOf(text, by, ctx);
    if (parts.length > MAX_TARGETS) return problem("by", tooMany(parts.length));
    if (childrenOf(ctx.doc, scene.id).some((b) => b.kind === "block" && b.props.target === id))
      ctx.warn(`"${name}" was animated: its own blocks went with it when it was split`);
    const whole = typeof op.ref === "string" ? op.ref : `$_${id}`;
    const split = splitTextOps(
      text,
      parts,
      (i) => (i === "" ? whole : `$_${id}_${i}`) as `$${string}`,
      by === "character" ? size : undefined,
    );
    made.push(...split.ops);
    targets = split.parts;
    rest = split.ops.flatMap((o) =>
      o.op === "create" && o.kind === "text" ? [{ ...DEFAULTS.text, ...o.props }] : [],
    );
  }
  const start = (op.start as number | undefined) ?? 0;
  const options = {
    step: op.step as number | undefined,
    length: op.length as number | undefined,
    ease: op.ease as Ease | undefined,
    prop: op.prop as string | undefined,
    from: op.from,
    to: op.to,
    rest,
  };
  const blocks = staggerOps(ctx.doc, scene.id, targets, start, options);
  // without to a layer ends at its own value; one made in this call, or with none set, has no value to end at
  if (blocks.some((b) => b.op === "create" && b.props && "to" in b.props && b.props.to === undefined))
    return problem(
      "to",
      `a layer has no "${String(op.prop)}" of its own to end at: give to, as in "prop":"opacity","from":0,"to":1`,
    );
  return { ops: [...made, ...blocks] };
};
