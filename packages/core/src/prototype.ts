/**
 * Prototype links: which frame a click shows, and how the new screen comes in. The editor's Present mode and the
 * HTML export both play `linkMotion`'s keyframes, with the spring sampled from the same `ease` blocks use, so what
 * is previewed is what is exported.
 */
import { childrenOf } from "./index-derived.ts";
import { layout } from "./layout.ts";
import { ease } from "./motion.ts";
import { resolveDoc } from "./resolve.ts";
import type { Env, Rect } from "./scene.ts";
import type { Ease, Link } from "./schema.ts";
import type { Doc, Id, Node } from "./types.ts";

export type Keyframe = { transform?: string; opacity?: number };
/** A link ready to play with the Web Animations API: milliseconds and a CSS easing. */
export type LinkMotion = {
  to: Id;
  on: "click" | "hover";
  duration: number;
  easing: string;
  /** The new screen, over the old. */
  in: Keyframe[];
  /** The old screen, for a push. */
  out?: Keyframe[];
};

const OFF = {
  left: "translateX(-100%)",
  right: "translateX(100%)",
  top: "translateY(-100%)",
  bottom: "translateY(100%)",
};
const AWAY = {
  left: "translateX(100%)",
  right: "translateX(-100%)",
  top: "translateY(100%)",
  bottom: "translateY(-100%)",
};
const STILL = "translate(0, 0)";

/** An ease as CSS: a spring or a curve sampled 40 times into `linear()`, which may pass 1 as a spring does. */
export function easeCss(e: Ease): string {
  if (e === "linear") return "linear";
  const n = 40;
  const at = Array.from({ length: n + 1 }, (_, i) => Math.round(ease(e, i / n) * 1e4) / 1e4);
  return `linear(${at.join(", ")})`;
}

/** A link's `to` that goes back to the screen shown before this one (an overlay's close, a back arrow). */
export const BACK = "back";

export function linkMotion(link: Link): LinkMotion {
  const transition = link.transition ?? "dissolve";
  const side = link.from ?? "right";
  const base = {
    to: link.to as Id,
    on: link.on ?? "click",
    duration: transition === "instant" ? 0 : Math.round((link.duration ?? 0.3) * 1000),
    easing: easeCss({ spring: { bounce: link.bounce ?? 0 } }),
  };
  if (transition === "instant") return { ...base, in: [] };
  if (transition === "dissolve") return { ...base, in: [{ opacity: 0 }, { opacity: 1 }] };
  const enter = [{ transform: OFF[side] }, { transform: STILL }];
  return transition === "slide"
    ? { ...base, in: enter }
    : { ...base, in: enter, out: [{ transform: STILL }, { transform: AWAY[side] }] };
}

/** What is wrong with a node's link, if anything: it shows a frame. */
export function linkIssues(nodes: ReadonlyMap<Id, Node>, node: Node): { path: string; message: string }[] {
  const link = node.props.link as Link | undefined;
  if (!link) return [];
  return link.to === BACK || nodes.get(link.to as Id)?.kind === "frame"
    ? []
    : [
        {
          path: "link.to",
          message: `"${link.to}" is not a frame: a link shows a frame, or "back" goes to the screen before`,
        },
      ];
}

/**
 * Every link in frame `target` whose frame exists, with its box in the frame's own units (from its top left), in
 * the order drawn: a later one is over an earlier one, so a link inside a linked card is over the card's.
 * A layer inside an instance plays its link too (a nav bar's links on every page), by its address.
 * shortcut: boxes are taken unrotated; follow rotation if prototypes need it.
 */
export function linksIn(source: Doc, target: Id, env: Env): { id: Id; link: Link; box: Rect }[] {
  const doc = resolveDoc(source);
  const boxes = layout(doc, target, env);
  const found: { id: Id; link: Link; box: Rect }[] = [];
  const walk = (id: Id, ox: number, oy: number) => {
    for (const n of childrenOf(doc, id)) {
      const b = boxes.get(n.id);
      if (!b || n.props.visible === false) continue;
      const box = { x: ox + b.x, y: oy + b.y, w: b.w, h: b.h };
      const link = n.props.link as Link | undefined;
      if (link && (link.to === BACK || doc.nodes.get(link.to as Id)?.kind === "frame"))
        found.push({ id: n.id, link, box });
      walk(n.id, box.x, box.y);
    }
  };
  walk(target, 0, 0);
  return found;
}

/** The link under a point of frame `target`, in its own units: the topmost there; a node without one passes through. */
export function linkAt(
  doc: Doc,
  target: Id,
  env: Env,
  x: number,
  y: number,
): { id: Id; link: Link } | undefined {
  return linksIn(doc, target, env).findLast(
    ({ box: b }) => x >= b.x && y >= b.y && x < b.x + b.w && y < b.y + b.h,
  );
}

/** Frame `start` and every frame its links reach, in the order they are reached. */
export function linkedFrames(source: Doc, start: Id): Id[] {
  const doc = resolveDoc(source);
  const seen = [start];
  for (let i = 0; i < seen.length; i++) {
    const stack = [...childrenOf(doc, seen[i] as Id)];
    for (let n = stack.pop(); n; n = stack.pop()) {
      const to = (n.props.link as Link | undefined)?.to as Id | undefined;
      if (to && doc.nodes.get(to)?.kind === "frame" && !seen.includes(to)) seen.push(to);
      stack.push(...childrenOf(doc, n.id));
    }
  }
  return seen;
}
