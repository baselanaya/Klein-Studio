/** Staggered motion: the blocks that bring layers in one after another, and a text taken apart so its parts can move. */
import type { Op } from "./apply.ts";
import { DEFAULTS, type Ease, propsOf } from "./schema.ts";
import type { Doc, Id, Node } from "./types.ts";

/** The nearest instant a frame is drawn at: frame / fps exactly, as the canvas and an export count it. */
export const snapTime = (t: number, fps: number) => Math.round(t * fps) / fps;
/** The ease of a pose and of an entrance: a spring that does not overshoot. */
export const POSE_EASE: Ease = { spring: { bounce: 0 } };
export const STAGGER = { step: 0.06, length: 0.5, rise: 24 };

export type StaggerOptions = {
  step?: number | undefined;
  length?: number | undefined;
  ease?: Ease | undefined;
  /** One property instead of the entrance (fade in and rise). Without `to` each layer ends at its own value. */
  prop?: string | undefined;
  from?: unknown;
  to?: unknown;
  /** The props of targets that are not in the document yet, in the order of the targets: where they rest. */
  rest?: readonly Record<string, unknown>[] | undefined;
};

/**
 * Blocks that move each layer a little after the one before. By default an entrance: each fades in and rises to its
 * place. A `$ref` is a layer made earlier in the same batch; it rests where `rest` says, else at y 0.
 */
export function staggerOps(
  doc: Doc,
  scene: Id,
  targets: readonly (Id | `$${string}`)[],
  t0: number,
  {
    step = STAGGER.step,
    length = STAGGER.length,
    ease = POSE_EASE,
    prop,
    from,
    to,
    rest: made,
  }: StaggerOptions = {},
): Op[] {
  const { fps } = { ...DEFAULTS.scene, ...doc.nodes.get(scene)?.props } as { fps: number };
  return targets.flatMap((target, i) => {
    const node = doc.nodes.get(target as Id);
    const rest: Record<string, unknown> = node ? propsOf(node) : (made?.[i] ?? {});
    const start = snapTime(t0 + i * step, fps);
    const block = (what: string, a: unknown, b: unknown, name?: string): Op => ({
      op: "create",
      kind: "block",
      ...(name ? { name } : {}),
      at: { parent: scene },
      props: {
        target,
        prop: what,
        ...(a === undefined ? {} : { from: a }),
        to: b,
        t0: start,
        t1: snapTime(start + length, fps),
        ease,
      },
    });
    if (prop !== undefined) return [block(prop, from, to === undefined ? rest[prop] : to)];
    // in an auto layout the layout decides y and the block is how far from there, which comes to the same
    const y = (rest.y as number | undefined) ?? 0;
    return [block("opacity", 0, 1, "Fade in"), block("y", y + STAGGER.rise, y, "Rise")];
  });
}

/** A piece of a text's content: where it starts (UTF-16), and its place in the text's box if it keeps one. */
export type TextPart = { text: string; start: number; at?: { x: number; y: number } };

/** What belongs to the text as a whole goes on the frame that takes its place; the rest is each part's look. */
const PLACE = "x y w h minW maxW minH maxH rotation opacity visible absolute constraints inSlot blend".split(
  " ",
);
const CROSS = { left: "start", center: "center", right: "end" } as const;

/**
 * A text as a frame of texts, one per part, so each can move by itself. Parts without a place make a column of
 * lines; parts with one keep it, in a frame of the size `box`. `ref` names the frame ("") and each part (its number).
 */
export function splitTextOps(
  node: Node,
  parts: readonly TextPart[],
  ref: (part: number | "") => `$${string}`,
  box?: { w: number; h: number },
): { ops: Op[]; parts: `$${string}`[] } {
  const { content: _, runs, bind, ...own } = node.props as Record<string, unknown>;
  const place = Object.fromEntries(Object.entries(own).filter(([k]) => PLACE.includes(k)));
  const look = Object.fromEntries(Object.entries(own).filter(([k]) => !PLACE.includes(k)));
  const bound = Object.entries((bind ?? {}) as Record<string, Id>).filter(([path]) => path !== "content");
  const binds = (whole: boolean) => {
    const mine = bound.filter(([path]) => PLACE.includes(path) === whole);
    return mine.length ? { bind: Object.fromEntries(mine) } : {};
  };
  const refs = parts.map((_, i) => ref(i));
  const size = box ?? { w: place.w ?? "hug", h: "hug" };
  const align = (own.align ?? "left") as keyof typeof CROSS;
  return {
    parts: refs,
    ops: [
      {
        op: "create",
        ref: ref(""),
        kind: "frame",
        name: node.name,
        at: { parent: node.parent as Id, before: node.id },
        props: {
          ...place,
          ...binds(true),
          ...(box ? {} : { layout: "column", crossAlign: CROSS[align] }),
          fills: [],
          ...size,
        },
      },
      ...parts.map(({ text, start, at }, i): Op => {
        const end = start + text.length;
        const styled = ((runs ?? []) as { start: number; end: number }[])
          .filter((r) => r.start < end && r.end > start)
          .map((r) => ({ ...r, start: Math.max(r.start, start) - start, end: Math.min(r.end, end) - start }));
        return {
          op: "create",
          ref: refs[i] as `$${string}`,
          kind: "text",
          name: text.slice(0, 40).trim() || node.name,
          at: { parent: ref("") },
          props: {
            ...look,
            ...binds(false),
            ...at,
            content: text,
            ...(styled.length ? { runs: styled } : {}),
          },
        };
      }),
      { op: "delete", id: node.id },
    ],
  };
}
