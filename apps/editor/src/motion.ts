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
