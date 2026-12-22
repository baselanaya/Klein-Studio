/**
 * The session replay film (v1-product §13.2): a node as each transaction left it, one step per transaction (or per
 * group of them, so a long session stays inside the export limit), each step captioned with who did it and what
 * they called it. Painted by the daemon's own renderer (CanvasKit on the CPU), so two exports of one history give
 * the same frames; the captions are burned in under the picture and written as WebVTT beside the video.
 */
import { type Actor, type Doc, evaluate, type HistoryEntry, type Id, type Node } from "@klein/core";
import type { drawing } from "./still.ts";
import { MAX_VIDEO_SECONDS } from "./video.ts";

type Drawing = Awaited<ReturnType<typeof drawing>>;
/** One step of the film: the revision it shows and its caption. */
export type ReplayStep = { rev: number; caption: string };
export type ReplayPlan = {
  steps: ReplayStep[];
  fps: number;
  /** The first frame of each step, and one past the last frame of the film. */
  starts: number[];
  w: number;
  h: number;
  /** The picture's height above the caption bar. */
  picture: number;
  scale: number;
};

export const REPLAY_FPS = 30;
/** Seconds a step is shown: at least 3 frames, so no step rounds away. */
export const MIN_STEP = 0.1;
export const MAX_STEP = 10;
/** The caption bar under the picture, in pixels. */
const BAR = 64;
const CANVAS = "#18191CFF"; // a node with no background of its own sits on the editor's canvas colour
const MAX_CAPTION = 200;

const who = (a: Actor) => a.name ?? (a.kind === "user" ? "Person" : a.id);
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * The steps between two revisions (from exclusive, to inclusive), grouped so the film is at most the export limit
 * long; where they start, in frames; and the picture's size, from the node at `to`, fitted to 1920 x 1080.
 */
export function replayPlan(
  entries: readonly HistoryEntry[],
  from: number,
  to: number,
  seconds: number,
  size: { w: number; h: number },
): ReplayPlan {
  const picked = entries.filter((e) => e.rev > from && e.rev <= to).sort((a, b) => a.rev - b.rev);
  const per = Math.max(1, Math.ceil((picked.length * seconds) / MAX_VIDEO_SECONDS));
  const steps: ReplayStep[] = [];
  for (let k = 0; k < picked.length; k += per) {
    const group = picked.slice(k, k + per);
    const last = group.at(-1) as HistoryEntry;
    const names = [...new Set(group.map((e) => who(e.actor)))];
    const label = (group[0] as HistoryEntry).label;
    const more = group.length > 1 ? ` and ${group.length - 1} more` : "";
    steps.push({
      rev: last.rev,
      caption: cut(`${names.length > 1 ? "Several" : names[0]}: ${label}${more}`, MAX_CAPTION),
    });
  }
  // a step begins on the frame nearest its time, so the film is steps x seconds long within a frame
  const starts = steps.map((_, k) => Math.round(k * seconds * REPLAY_FPS));
  starts.push(Math.round(steps.length * seconds * REPLAY_FPS));
  const even = (n: number) => 2 * Math.ceil(n / 2);
  const scale = Math.min(1920 / size.w, (1080 - BAR) / size.h, 2);
  const [w, picture] = [even(Math.ceil(size.w * scale)), even(Math.ceil(size.h * scale))];
  return { steps, fps: REPLAY_FPS, starts, w, h: picture + BAR, picture, scale };
}

/** A caption as a one-frame document: the bar, and the text cut to one line that fits. */
function captionDoc(d: Drawing, text: string, w: number): { doc: Doc; root: Id } {
  const run = {
    content: text,
    font: "Hanken Grotesk",
    size: 22,
    weight: 500,
    align: "left" as const,
    lineHeight: 1.2,
  };
  const room = w - 48;
  let content = text;
  // the longest start of the text that fits on the line, with an ellipsis if cut
  if (d.env.text.measure(run, null).w > room) {
    let [lo, hi] = [0, text.length];
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (d.env.text.measure({ ...run, content: `${text.slice(0, mid)}…` }, null).w <= room) lo = mid;
      else hi = mid - 1;
    }
    content = `${text.slice(0, lo)}…`;
  }
  const node = (
    id: string,
    kind: Node["kind"],
    parent: string | null,
    props: Record<string, unknown>,
  ): Node => ({
    id: id as Id,
    kind,
    name: id,
    parent: parent as Id | null,
    order: "a",
    props,
  });
  const nodes = new Map<Id, Node>(
    [
      node("doc", "document", null, {}),
      node("p", "page", "doc", {}),
      node("bar", "frame", "p", { w, h: BAR, fills: [{ kind: "solid", color: "#0B0C0E" }] }),
      node("t", "text", "bar", {
        ...run,
        content,
        x: 24,
        y: (BAR - run.size * run.lineHeight) / 2,
        fills: [{ kind: "solid", color: "#F4F4F5" }],
      }),
    ].map((n) => [n.id, n]),
  );
  return { doc: { version: 1, root: "doc" as Id, nodes }, root: "bar" as Id };
}

/** One step's picture: the node at that revision above its caption, as RGBA rows (w x h). */
export function replayFrame(
  d: Drawing,
  doc: Doc | null,
  target: Id,
  step: ReplayStep,
  plan: ReplayPlan,
): Uint8Array {
  const out = new Uint8Array(plan.w * plan.h * 4);
  const [r, g, b] = [0x18, 0x19, 0x1c];
  for (let i = 0; i < plan.w * plan.picture * 4; i += 4) out.set([r, g, b, 255], i);
  // a node not made yet, or deleted by then, is the empty canvas
  // shortcut: a step shows a scene at t = 0, not playing; play it if replays of motion work are asked for
  if (doc?.nodes.has(target)) {
    const scene = evaluate(doc, target, 0, d.env);
    const opaque = /^#[0-9A-F]{6}(FF)?$/i.test(scene.background);
    const fitted = { ...scene, background: opaque ? scene.background : CANVAS };
    // one scale for the whole film, from the top left, so a node that grows does not seem to zoom out
    const sw = Math.max(1, Math.min(plan.w, Math.ceil(scene.size.w * plan.scale)));
    const sh = Math.max(1, Math.min(plan.picture, Math.ceil(scene.size.h * plan.scale)));
    const part = d.renderer.toFrame(fitted, sw, sh);
    for (let y = 0; y < sh; y++) out.set(part.subarray(y * sw * 4, (y + 1) * sw * 4), y * plan.w * 4);
  }
  const cap = captionDoc(d, step.caption, plan.w);
  out.set(d.renderer.toFrame(evaluate(cap.doc, cap.root, 0, d.env), plan.w, BAR), plan.w * plan.picture * 4);
  return out;
}

const stamp = (frame: number) => {
  const ms = Math.round((frame / REPLAY_FPS) * 1000);
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)}.${p(ms % 1000, 3)}`;
};
/** The captions as WebVTT: one cue per step, timed to the frames it covers. Cue text is escaped, never markup. */
export function replayVtt(plan: ReplayPlan): string {
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\s+/g, " ");
  const cues = plan.steps.map(
    (s, k) =>
      `${k + 1}\n${stamp(plan.starts[k] as number)} --> ${stamp(plan.starts[k + 1] as number)}\n${esc(s.caption)}`,
  );
  return `WEBVTT\n\n${cues.join("\n\n")}\n`;
}
