/** The timeline's arithmetic: rows, the frame grid, moving and trimming a block. Pure; no DOM. */
import { childrenOf, DEFAULTS, type Doc, type Id, type Node, type Op, tracksOf } from "@klein/core";
import { propLabel } from "./labels.ts";

/** A block's own values over the defaults. */
export const blockOf = (block: Node) =>
  ({ ...DEFAULTS.block, ...block.props }) as {
    target: Id;
    prop: string;
    from?: unknown;
    to: unknown;
    t0: number;
    t1: number;
    ease: "linear" | { cubic: [number, number, number, number] } | { spring: { bounce: number } };
  };
/** A scene's own values over the defaults. */
export const sceneOf = (scene: Node) =>
  ({ ...DEFAULTS.scene, ...scene.props }) as {
    w: number;
    h: number;
    duration: number;
    fps: number;
    background: string;
  };

/** On a track x and y are two things, though the panel calls both "position". */
export const trackLabel = (prop: string) =>
  prop === "x" || prop === "y" ? `${propLabel(prop)} ${prop}` : propLabel(prop);

export type Row = { target: Id; name: string; prop: string; label: string; blocks: readonly Node[] };
/** One row per animated property of each layer, layers in the order of the layer list. */
export function timelineRows(doc: Doc, scene: Id): Row[] {
  if (doc.nodes.get(scene)?.kind !== "scene") return [];
  const place = new Map<Id, number>();
  const walk = (id: Id) => {
    for (const n of childrenOf(doc, id)) {
      place.set(n.id, place.size);
      walk(n.id);
    }
  };
  walk(scene);
  return tracksOf(doc, scene)
    .map((t, i) => ({ t, i }))
    .sort((a, b) => (place.get(a.t.target) ?? 0) - (place.get(b.t.target) ?? 0) || a.i - b.i)
    .map(({ t }) => ({
      target: t.target,
      name: doc.nodes.get(t.target)?.name ?? "",
      prop: t.prop,
      label: trackLabel(t.prop),
      blocks: t.blocks,
    }));
}

export type Group = { target: Id; name: string; rows: Row[] };
/** Rows that follow one another on the same layer, as one group: the layer is named once, its properties under it. */
export function timelineGroups(rows: readonly Row[]): Group[] {
  const groups: Group[] = [];
  for (const row of rows) {
    const last = groups.at(-1);
    if (last?.target === row.target) last.rows.push(row);
    else groups.push({ target: row.target, name: row.name, rows: [row] });
  }
  return groups;
}

/** How many unlabelled divisions the ruler draws inside one labelled step, so each is a round amount of time. */
export const minorTicks = (step: number) => {
  const lead = Number(step.toExponential().split("e")[0]); // 0.25 → 2.5, 30 → 3
  return lead === 3 ? 3 : lead === 2 || lead === 6 ? 4 : 5;
};

/** The nearest instant a frame is drawn at: frame / fps exactly, as the canvas and an export count it. */
export const snapTime = (t: number, fps: number) => Math.round(t * fps) / fps;

/**
 * Moves a block by `dt` seconds, or one of its ends: on the frame grid, inside the scene, and never shorter
 * than a frame. No op when that changes nothing.
 */
export function retime(
  block: Node,
  how: "move" | "start" | "end",
  dt: number,
  scene: { duration: number; fps: number },
): Op[] {
  const { t0, t1 } = blockOf(block);
  const frame = 1 / scene.fps;
  const within = (t: number, lo: number, hi: number) => snapTime(Math.min(hi, Math.max(lo, t)), scene.fps);
  const next =
    how === "move"
      ? ((start) => ({ t0: start, t1: snapTime(start + (t1 - t0), scene.fps) }))(
          within(t0 + dt, 0, Math.max(0, scene.duration - (t1 - t0))),
        )
      : how === "start"
        ? { t0: within(t0 + dt, 0, t1 - frame) }
        : { t1: within(t1 + dt, t0 + frame, Math.max(t0 + frame, scene.duration)) };
  const same = Object.entries(next).every(([k, v]) => v === (k === "t0" ? t0 : t1));
  return same ? [] : [{ op: "set", id: block.id, props: next }];
}

// --- recording ------------------------------------------------------------------------------------------

/** The scene a layer is in, if any. */
const sceneAbove = (doc: Doc, id: Id): Id | undefined => {
  for (let n = doc.nodes.get(id); n; n = n.parent ? doc.nodes.get(n.parent) : undefined)
    if (n.kind === "scene") return n.id;
  return undefined;
};
/** What a pose can hold: a number, or a list of paints. Words and modes are not posed, they are changed. */
const posable = (prop: string, value: unknown) =>
  typeof value === "number" ||
  ((prop === "fills" || prop === "strokes") && Array.isArray(value)) ||
  (Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === "number")); // a camera's position
/** How a new pose is arrived at: settling, without a bounce. */
const POSE_EASE = { spring: { bounce: 0 } };

/**
 * Pose to pose: rewrites a change made at time `t` so that the layer has the new value *then*, and keeps the
 * value it rests at. A pose on a block's end moves that end, one in the middle of a block splits it, and one in
 * the open makes a block from the pose before. Whatever is not a pose (words, names, new and deleted layers,
 * anything outside the scene) goes through as it is.
 */
export function recordOps(doc: Doc, scene: Id, t: number, ops: readonly Op[]): Op[] {
  const tracks = tracksOf(doc, scene);
  const out: Op[] = [];
  let made = 0;
  for (const op of ops) {
    const node = op.op === "set" ? doc.nodes.get(op.id as Id) : undefined;
    if (
      op.op !== "set" ||
      !op.props ||
      !node ||
      node.kind === "block" ||
      node.id === scene ||
      sceneAbove(doc, node.id) !== scene
    ) {
      out.push(op);
      continue;
    }
    const rest: Record<string, unknown> = {};
    const poses: Op[] = [];
    for (const [prop, value] of Object.entries(op.props)) {
      const blocks = tracks.find((k) => k.target === node.id && k.prop === prop)?.blocks ?? [];
      /** The block in charge at t (architecture §4.5): the last that has started. */
      const g = blocks.findLast((b) => blockOf(b).t0 <= t);
      const first = blocks[0];
      const create = (props: Record<string, unknown>, name = "Pose"): Op => ({
        op: "create",
        ref: `$pose${made++}`,
        kind: "block",
        name,
        at: { parent: scene },
        props: { target: node.id, prop, ...props },
      });
      if (!posable(prop, value)) rest[prop] = value;
      else if (!g) {
        // before anything moves: what shows is the first block's `from`, or the rest value
        if (first && blockOf(first).from !== undefined)
          poses.push({ op: "set", id: first.id, props: { from: value } });
        else if (t <= 0) rest[prop] = value;
        else poses.push(create({ to: value, t0: 0, t1: t, ease: POSE_EASE }));
      } else {
        const b = blockOf(g);
        if (t === b.t1) poses.push({ op: "set", id: g.id, props: { to: value } });
        else if (t === b.t0) poses.push({ op: "set", id: g.id, props: { from: value } });
        else if (t > b.t1) poses.push(create({ to: value, t0: b.t1, t1: t, ease: POSE_EASE }));
        else
          poses.push(
            { op: "set", id: g.id, props: { to: value, t1: t } },
            create({ to: b.to, t0: t, t1: b.t1, ease: b.ease }, g.name),
          );
      }
    }
    if (op.name !== undefined || Object.keys(rest).length)
      out.push({ op: "set", id: op.id, ...(op.name !== undefined ? { name: op.name } : {}), props: rest });
    out.push(...poses);
  }
  return out;
}

// --- presets --------------------------------------------------------------------------------------------

export const STAGGER = { gap: 0.06, length: 0.5, rise: 24 };
/**
 * A staggered entrance: each layer fades in and rises to its place, each a little after the one before.
 * A `$ref` is a layer made earlier in the same batch; it rests at y 0.
 */
export function staggerOps(doc: Doc, scene: Id, targets: readonly (Id | `$${string}`)[], t0: number): Op[] {
  const { fps } = sceneOf(doc.nodes.get(scene) as Node);
  return targets.flatMap((target, i) => {
    const node = doc.nodes.get(target as Id);
    const y = node ? (({ ...DEFAULTS[node.kind], ...node.props } as { y?: number }).y ?? 0) : 0;
    const start = snapTime(t0 + i * STAGGER.gap, fps);
    const block = (name: string, prop: string, from: number, to: number): Op => ({
      op: "create",
      kind: "block",
      name,
      at: { parent: scene },
      props: {
        target,
        prop,
        from,
        to,
        t0: start,
        t1: snapTime(start + STAGGER.length, fps),
        ease: POSE_EASE,
      },
    });
    // in an auto layout the layout decides y and the block is how far from there, which comes to the same
    return [block("Fade in", "opacity", 0, 1), block("Rise", "y", y + STAGGER.rise, y)];
  });
}

/**
 * A text of several lines as a column of one-line texts, so each line can move by itself.
 * shortcut: only the line breaks that were typed; a line the box wraps stays one layer. Split at the laid-out
 * lines when people stagger paragraphs.
 */
export function splitLinesOps(doc: Doc, id: Id): { ops: Op[]; lines: `$${string}`[] } | null {
  const node = doc.nodes.get(id);
  const {
    content = "",
    x,
    y,
    ...look
  } = (node?.props ?? {}) as Record<string, unknown> & { content?: string };
  const parts = content.split("\n");
  if (node?.kind !== "text" || !node.parent || parts.length < 2) return null;
  const lines = parts.map((_, i) => `$line${i}` as const);
  return {
    lines,
    ops: [
      {
        op: "create",
        ref: "$lines",
        kind: "frame",
        name: node.name,
        at: { parent: node.parent, before: id },
        props: { x, y, layout: "column", fills: [], w: "hug", h: "hug" },
      },
      ...parts.map(
        (line, i): Op => ({
          op: "create",
          ref: lines[i] as `$${string}`,
          kind: "text",
          name: line.slice(0, 40) || node.name,
          at: { parent: "$lines" },
          props: { ...look, content: line },
        }),
      ),
      { op: "delete", id },
    ],
  };
}
