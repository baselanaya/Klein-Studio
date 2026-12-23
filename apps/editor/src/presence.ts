/**
 * How an agent's work is shown as it lands: when each part of a transaction builds in, where the agent's cursor
 * goes, and what it says it is doing. Pure: no DOM, no clock of its own.
 */
import type { Rect } from "@klein/core";

export const BUILD = {
  /** One part's own build-in, in milliseconds. */
  unitMs: 320,
  /** The most between one part starting and the next: a short list assembles at a pace the eye can follow. */
  stepMs: 70,
  /** A whole transaction has built in by now, however many layers it made. */
  totalMs: 900,
  /** Past this many, layers build in runs of several: a frame draws at most this many parts apart. */
  maxUnits: 24,
  /** A changed layer's old picture is wiped away in this long. */
  sweepMs: 320,
};

/** `layers` new layers, in document order, as `units` runs of `size`, each starting `step` ms after the last. */
export type Schedule = { size: number; units: number; step: number; total: number };
export function schedule(layers: number): Schedule {
  const size = Math.max(1, Math.ceil(layers / BUILD.maxUnits));
  const units = Math.ceil(layers / size);
  const step = units > 1 ? Math.min(BUILD.stepMs, (BUILD.totalMs - BUILD.unitMs) / (units - 1)) : 0;
  return { size, units, step, total: units ? (units - 1) * step + BUILD.unitMs : 0 };
}

/** Fast at first, then settling: what is placed arrives, it does not drift in. */
export const easeOut = (t: number) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;
/** How far unit `i` has built in `elapsed` ms after its transaction landed: 0 not begun, 1 as it will stay. */
export const progress = (s: Schedule, i: number, elapsed: number) =>
  easeOut((elapsed - i * s.step) / BUILD.unitMs);
/** The unit being placed at `elapsed`: the one the agent's cursor is at. */
export const aimed = (s: Schedule, elapsed: number) =>
  s.step > 0 ? Math.min(s.units - 1, Math.max(0, Math.floor(elapsed / s.step))) : 0;

export type Point = { x: number; y: number };
/**
 * One frame of the cursor's way to where it is wanted: it closes a fixed share of the distance per unit of time,
 * so it leaves quickly, arrives gently, and a target that moves under way bends the path instead of restarting it.
 */
export function glide(from: Point, to: Point, dt: number, tau = 110): Point {
  const k = 1 - Math.exp(-Math.max(0, dt) / tau);
  const next = { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k };
  return Math.hypot(to.x - next.x, to.y - next.y) < 0.25 ? to : next;
}
/** Where the cursor rests on what it placed: the corner a person's drag would have ended at. */
export const corner = (r: Rect): Point => ({ x: r.x + r.w, y: r.y + r.h });

/** What an agent is doing, as the daemon told it (host/activity.ts). */
export type Activity = {
  agent: string;
  name: string;
  /** The tool in flight; null between calls. */
  tool: string | null;
  /** The tool that ended last. */
  last: string | null;
  /** The nodes the call in flight names. */
  ids: readonly string[];
  /** When this was heard, on this tab's clock. */
  at: number;
};
export type ActivityMessage = { agent: string; name: string; state: string; tool?: string; ids?: unknown };
/** What is known after one more message. An agent that left is forgotten. */
export function heard(list: readonly Activity[], m: ActivityMessage, now: number): Activity[] {
  const rest = list.filter((a) => a.agent !== m.agent);
  if (m.state === "gone" || typeof m.agent !== "string") return rest;
  const tool = typeof m.tool === "string" ? m.tool : null;
  const ids = Array.isArray(m.ids) ? m.ids.filter((id): id is string => typeof id === "string") : [];
  const name = String(m.name ?? m.agent);
  return [
    ...rest,
    m.state === "start"
      ? { agent: m.agent, name, tool, last: null, ids, at: now }
      : { agent: m.agent, name, tool: null, last: tool, ids: [], at: now },
  ];
}

/** How long an agent that has gone quiet is still shown where it last was: the gap while it writes its next call. */
export const LINGER_MS = 45_000;

// Each tool as a person would say it: while it runs, and once it has. The past tense is all that is claimed
// between calls: the daemon cannot know whether the agent is thinking or has finished.
const SAID: Record<string, readonly [string, string]> = {
  klein_list_documents: ["looking for documents", "looked for documents"],
  klein_create_document: ["creating a document", "created a document"],
  klein_get_outline: ["reading the outline", "read the outline"],
  klein_get_nodes: ["reading layers", "read layers"],
  klein_find_nodes: ["searching the layers", "searched the layers"],
  klein_get_schema: ["reading the schema", "read the schema"],
  klein_apply: ["applying changes", "applied changes"],
  klein_check: ["checking the design", "checked the design"],
  klein_render_image: ["rendering a still", "rendered a still"],
  klein_export: ["exporting", "exported"],
  klein_job: ["waiting for an export", "checked on an export"],
  klein_get_editor_state: ["looking at your view", "looked at your view"],
  klein_get_history: ["reading the history", "read the history"],
  klein_revert: ["reverting", "reverted"],
  klein_import_asset: ["importing an asset", "imported an asset"],
};
/** What an agent is doing, or last did, in a few words. Empty: nothing to say (it has gone quiet for long). */
export function doing(a: Pick<Activity, "tool" | "last" | "at">, now: number): string {
  if (a.tool !== null) return SAID[a.tool]?.[0] ?? "working";
  if (now - a.at >= LINGER_MS) return "";
  return (a.last !== null && SAID[a.last]?.[1]) || "";
}
