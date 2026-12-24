/** What the panels show, computed from the document and its history. Pure: no DOM, no state. */
import {
  CHILD_KINDS,
  childrenOf,
  type Doc,
  type HistoryEntry,
  type Id,
  type Kind,
  type Mat2D,
  type Op,
  type Place,
  type Script,
  type Skipped,
} from "@klein/core";
import { type Activity, busy, doing, LINGER_MS } from "./presence.ts";
import { apply, invert } from "./view.ts";

/** Two letters that stand for an agent or a person wherever its colour alone would not say which one it is. */
export function monogram(name: string): string {
  const words = name.split(/[^\p{L}\p{M}\p{N}]+|(?<=\p{Ll})(?=\p{Lu})/u).filter(Boolean);
  const [first, second] = words;
  if (!first) return "AG";
  return (second ? `${first[0]}${second[0]}` : first.slice(0, 2)).toUpperCase();
}
/** "claude-code" as people write it: Claude Code. */
export const displayName = (name: string) =>
  name
    .split(/[^\p{L}\p{M}\p{N}'’]+/u)
    .filter(Boolean)
    .map((w) => `${w[0]?.toUpperCase()}${w.slice(1)}`)
    .join(" ") || "Agent";

export type Agent = { id: string; name: string; mono: string; index: number; changes: number; last: number };
/** The agents that have changed the document, numbered in the order they first did; the number picks the tint. */
export function agents(history: readonly HistoryEntry[]): Agent[] {
  const found = new Map<string, Agent>();
  for (const h of history) {
    if (h.actor.kind !== "agent") continue;
    const name = h.actor.name ?? h.actor.id;
    const a = found.get(h.actor.id) ?? {
      id: h.actor.id,
      name: displayName(name),
      mono: monogram(name),
      index: found.size,
      changes: 0,
      last: 0,
    };
    a.changes++;
    a.last = h.at;
    found.set(h.actor.id, a);
  }
  return [...found.values()];
}

/** An agent there is something to say about, and what the daemon last told of it, if it told anything. */
export type Present = Agent & { activity?: Activity };
/**
 * The agents that changed the document, as `agents` numbers them, then those that have only read it so far: each
 * of those takes the next tint, which is the one its first change will give it.
 */
export function present(history: readonly HistoryEntry[], activity: readonly Activity[]): Present[] {
  const out: Present[] = agents(history).map((a) => {
    const heard = activity.find((x) => x.agent === a.id);
    return heard ? { ...a, activity: heard } : a;
  });
  for (const x of activity)
    if (!out.some((a) => a.id === x.agent))
      out.push({
        id: x.agent,
        name: displayName(x.name),
        mono: monogram(x.name),
        index: out.length,
        changes: 0,
        last: 0,
        activity: x,
      });
  return out;
}
/** An agent that changed something this recently is "working", where the daemon has told nothing of it. */
export const WORKING_MS = 4000;
/**
 * What the top bar says of an agent: what its cursor says (`doing`), word for word, for as long as the cursor
 * says it. Only an agent the daemon has told nothing of (a tab opened after its last call) is "working" for a
 * moment after a change of its own. `until`: when that will next read differently.
 */
export function statusOf(a: Present, now: number): { text: string; until: number } {
  if (a.activity) {
    const said = doing(a.activity, now);
    const rests = busy(a.activity) || !said ? Number.POSITIVE_INFINITY : a.activity.at + LINGER_MS;
    return { text: said || "idle", until: rests };
  }
  if (now - a.last < WORKING_MS) return { text: "working", until: a.last + WORKING_MS };
  return { text: "idle", until: Number.POSITIVE_INFINITY };
}

/** The page or scene a layer is on. Undefined: it is not in the document, or not on a page. */
export function pageOf(doc: Doc, id: Id): Id | undefined {
  for (let n = doc.nodes.get(id); n; n = n.parent ? doc.nodes.get(n.parent) : undefined)
    if ((n.kind === "page" || n.kind === "scene") && n.parent === doc.root) return n.id;
  return undefined;
}
/**
 * Where an agent is working: the page its call in flight names, else the one its last call named, else the one
 * it last changed, and the layers that say so. No page: nothing it did so far was about one (it read the schema,
 * or the outline).
 * shortcut: a call that names no layer falls back to the last change, not to an earlier read; keep the page
 * with the activity if agents start reading one page while editing another.
 */
export function agentPlace(
  doc: Doc,
  history: readonly HistoryEntry[],
  a: Present,
): { page: Id | null; ids: readonly string[] } {
  // an address inside an instance starts with the instance, which is on the page
  const on = (ids: readonly string[] | undefined) => {
    for (const id of ids ?? []) {
      const page = pageOf(doc, id.split("/")[0] as Id);
      if (page) return { page, ids: ids ?? [] };
    }
    return undefined;
  };
  for (const ids of [a.activity?.ids, a.activity?.near]) {
    const place = on(ids);
    if (place) return place;
  }
  for (let i = history.length - 1; i >= 0; i--) {
    const place = history[i]?.actor.id === a.id ? on(history[i]?.ids) : undefined;
    if (place) return place;
  }
  return { page: null, ids: [] };
}

/**
 * Looking back, a step forward: the canvas showed the document before revision `from` and now shows the one
 * before `to` (undefined: the live one). When the step passes over one agent's transaction and it comes first,
 * the canvas replays it: that transaction, and every id the step changed. Null: the step is simply shown.
 */
export function replayed(
  history: readonly HistoryEntry[],
  from: number,
  to: number | undefined,
): { tx: HistoryEntry; ids: Id[] } | null {
  const passed = history.filter((h) => h.rev >= from && (to === undefined || h.rev < to));
  const [first, ...rest] = passed;
  // the history a tab holds is the latest few hundred changes: a step from before them has nothing to replay
  if (first?.rev !== from || first.actor.kind !== "agent") return null;
  if (rest.some((h) => h.actor.kind === "agent")) return null;
  return { tx: first, ids: [...new Set(passed.flatMap((h) => h.ids))] };
}

export type Chip = {
  rev: number;
  label: string;
  /** Layers it touched. */
  count: number;
  ids: readonly Id[];
  agent: number;
  mono: string;
  name: string;
  /** The first chip of a run by one agent: the lane shows the monogram here. */
  first: boolean;
  /** Applied: in the document, waiting for the person. Accepted: theirs now. Reverted: taken back. */
  state: "applied" | "accepted" | "reverted";
  /** What taking it back left alone, because something else wrote there since. */
  kept: readonly Skipped[];
  /** The script that made it: the lane shows its source. */
  script?: Script;
  /** How many brand issues it added. */
  brand?: number;
};
/**
 * What a chip's comparison draws: the screen holding the first changed node that exists after the change (or,
 * for a deletion, before it): its ancestor directly on a page, or its scene. Null when a change has no one
 * screen, such as a page, a variable or the document itself.
 */
export function diffTarget(before: Doc, after: Doc, ids: readonly Id[]): Id | null {
  for (const doc of [after, before])
    for (const id of ids) {
      let n = doc.nodes.get(id);
      if (n?.kind === "block") n = doc.nodes.get(n.props.target as Id);
      while (n?.parent) {
        const up = doc.nodes.get(n.parent);
        if (up?.kind === "page") return n.id;
        if (n.kind === "scene") return n.id;
        n = up;
      }
    }
  return null;
}

/** One chip per transaction an agent made, oldest first. What a person did is theirs and is not in the lane. */
export function chips(history: readonly HistoryEntry[], accepted: ReadonlySet<number> = new Set()): Chip[] {
  const who = new Map(agents(history).map((a) => [a.id, a]));
  // the latest word on each revision: taken back (and what that kept), or put back again
  const back = new Map<number, readonly Skipped[] | null>();
  for (const h of history) {
    if (h.reverts !== undefined) back.set(h.reverts, h.skipped ?? []);
    if (h.unreverts !== undefined) back.set(h.unreverts, null);
  }
  const out: Chip[] = [];
  for (const h of history) {
    const a = who.get(h.actor.id);
    if (h.actor.kind !== "agent" || !a) continue;
    const before = out.at(-1);
    const kept = back.get(h.rev);
    out.push({
      rev: h.rev,
      label: h.label,
      count: h.ids.length,
      ids: h.ids,
      agent: a.index,
      mono: a.mono,
      name: a.name,
      first: before?.agent !== a.index,
      state: kept ? "reverted" : accepted.has(h.rev) ? "accepted" : "applied",
      kept: kept ?? [],
      ...(h.script ? { script: h.script } : {}),
      ...(h.brand ? { brand: h.brand } : {}),
    });
  }
  return out;
}

/**
 * How many of the oldest chips fold into one "+N accepted": the accepted ones before the first chip that still
 * needs the person, never the newest `keep`. Fewer than two is not worth a fold.
 */
export function collapsed(list: readonly Chip[], keep = 6): number {
  let n = 0;
  while (n < list.length - keep && list[n]?.state === "accepted") n++;
  return n < 2 ? 0 : n;
}

/**
 * For each layer an agent changed last and the person has not yet accepted: which agent. A later change by a
 * person, or accepting the agent's, makes the layer theirs again.
 */
export function touchedBy(
  history: readonly HistoryEntry[],
  accepted: ReadonlySet<number> = new Set(),
): Map<Id, number> {
  const who = new Map(agents(history).map((a) => [a.id, a.index]));
  const touched = new Map<Id, number>();
  for (const h of history)
    for (const id of h.ids) {
      const agent = h.actor.kind === "agent" && !accepted.has(h.rev) ? who.get(h.actor.id) : undefined;
      touched.delete(id); // so the map stays in the order of the latest change
      if (agent !== undefined) touched.set(id, agent);
    }
  return touched;
}

export type Row = {
  id: Id;
  name: string;
  kind: Kind;
  /** 1 for a layer directly on the page. */
  level: number;
  /** Undefined: it has nothing inside. */
  expanded: boolean | undefined;
  setsize: number;
  posinset: number;
  agent?: number;
};
/** The visible rows of the layers tree: a page's layers in order, going into the ones that are open. */
export function rows(doc: Doc, page: Id, expanded: ReadonlySet<Id>, touched: ReadonlyMap<Id, number>): Row[] {
  const out: Row[] = [];
  const walk = (parent: Id, level: number) => {
    const kids = childrenOf(doc, parent).filter((n) => n.kind !== "block" && n.kind !== "audio"); // on the timeline
    kids.forEach((n, i) => {
      const has = childrenOf(doc, n.id).length > 0;
      const agent = touched.get(n.id);
      out.push({
        id: n.id,
        name: n.name,
        kind: n.kind,
        level,
        expanded: has ? expanded.has(n.id) : undefined,
        setsize: kids.length,
        posinset: i + 1,
        ...(agent === undefined ? {} : { agent }),
      });
      if (has && expanded.has(n.id)) walk(n.id, level + 1);
    });
  };
  walk(page, 1);
  return out;
}

/** What a key does in the tree when row `at` has focus (the ARIA tree pattern). Empty: nothing, let it through. */
export function treeKey(
  list: readonly Row[],
  at: number,
  key: string,
): { focus?: number; expand?: Id; collapse?: Id } {
  const row = list[at];
  if (!row) return {};
  const to = (i: number) => (i >= 0 && i < list.length && i !== at ? { focus: i } : {});
  if (key === "ArrowDown") return to(at + 1);
  if (key === "ArrowUp") return to(at - 1);
  if (key === "Home") return to(0);
  if (key === "End") return to(list.length - 1);
  if (key === "ArrowRight")
    return row.expanded === false ? { expand: row.id } : row.expanded ? to(at + 1) : {};
  if (key === "ArrowLeft") {
    if (row.expanded) return { collapse: row.id };
    return to(list.findLastIndex((r, i) => i < at && r.level === row.level - 1));
  }
  if (key.length === 1 && /\S/.test(key)) {
    // the next row whose name starts with the letter, wrapping round
    const starts = (r: Row) => r.name.toLowerCase().startsWith(key.toLowerCase());
    const after = list.findIndex((r, i) => i > at && starts(r));
    return to(after >= 0 ? after : list.findIndex(starts));
  }
  return {};
}

/**
 * How many of the person's own changes can be undone and redone, read from the history: the daemon keeps the
 * stacks, the tab only needs to know whether the buttons do anything. `me`: the tab's own actor id, as the
 * daemon said; nobody's steps while it has not.
 * shortcut: the history a tab holds is the latest few hundred changes, so a very long session undercounts
 * (the button greys out early; the daemon still has the steps); send the counts with each result if it matters.
 */
export function undoable(
  history: readonly HistoryEntry[],
  me: string | undefined,
): { undo: number; redo: number } {
  let undo = 0;
  let redo = 0;
  for (const h of history) {
    if (h.actor.id !== me) continue;
    if (h.label.startsWith("Undo: ")) {
      undo = Math.max(0, undo - 1);
      redo++;
    } else if (h.label.startsWith("Redo: ")) {
      undo++;
      redo = Math.max(0, redo - 1);
    } else {
      undo++;
      redo = 0;
    }
  }
  return { undo, redo };
}

/** Where dragged rows would land. `line`: the row boundary the marker sits on; `inside`: the row is the new parent. */
export type Drop = { parent: Id; before: Id | null; line: number; inside: boolean };
const nextOf = (doc: Doc, id: Id): Id | null => {
  const parent = doc.nodes.get(id)?.parent;
  const beside = parent ? childrenOf(doc, parent) : [];
  return beside[beside.findIndex((n) => n.id === id) + 1]?.id ?? null;
};
const within = (doc: Doc, id: Id, ancestor: Id): boolean => {
  for (let n = doc.nodes.get(id); n; n = n.parent ? doc.nodes.get(n.parent) : undefined)
    if (n.id === ancestor) return true;
  return false;
};
/**
 * Where the dragged layers would land with the pointer `frac` (0..1) of the way down row `over`. On a row that
 * can hold layers the middle half means "inside it"; otherwise the top half is before and the bottom half after.
 * Undefined: not there (into itself, into a kind that cannot hold it, or where it already is).
 */
export function dropTarget(
  doc: Doc,
  list: readonly Row[],
  dragged: readonly Id[],
  over: number,
  frac: number,
): Drop | undefined {
  const row = list[over];
  const node = row && doc.nodes.get(row.id);
  if (!row || !node?.parent) return undefined;
  const holds = CHILD_KINDS[node.kind].length > 0;
  const edge = holds ? 0.25 : 0.5;
  const drop: Drop =
    frac < edge
      ? { parent: node.parent, before: node.id, line: over, inside: false }
      : holds && frac <= 0.75
        ? { parent: node.id, before: null, line: over, inside: true }
        : row.expanded
          ? { parent: node.id, before: list[over + 1]?.id ?? null, line: over + 1, inside: false }
          : { parent: node.parent, before: nextOf(doc, node.id), line: over + 1, inside: false };
  const parent = doc.nodes.get(drop.parent);
  if (!parent || (drop.before && dragged.includes(drop.before))) return undefined;
  for (const id of dragged) {
    const moving = doc.nodes.get(id);
    if (!moving || within(doc, drop.parent, id) || !CHILD_KINDS[parent.kind].includes(moving.kind))
      return undefined;
  }
  const only = dragged.length === 1 ? doc.nodes.get(dragged[0] as Id) : undefined;
  if (only?.parent === drop.parent && nextOf(doc, only.id) === drop.before) return undefined;
  return drop;
}

/** Where Alt and an arrow key take a layer: up or down among its siblings, into the layer above it, or out of its parent. */
export function keyMove(doc: Doc, id: Id, key: "up" | "down" | "in" | "out"): Place | undefined {
  const node = doc.nodes.get(id);
  const parent = node?.parent ? doc.nodes.get(node.parent) : undefined;
  if (!node || !parent) return undefined;
  const beside = childrenOf(doc, parent.id);
  const at = beside.findIndex((n) => n.id === id);
  const above = beside[at - 1];
  const below = beside[at + 1];
  if (key === "up") return above && { parent: parent.id, before: above.id };
  if (key === "down") return below && { parent: parent.id, after: below.id };
  if (key === "in")
    return above && CHILD_KINDS[above.kind].includes(node.kind) ? { parent: above.id } : undefined;
  const outer = parent.parent ? doc.nodes.get(parent.parent) : undefined;
  return outer && outer.kind !== "document" && CHILD_KINDS[outer.kind].includes(node.kind)
    ? { parent: outer.id, after: parent.id }
    : undefined;
}

/**
 * The ops that put layers at a place in the tree, in the order given. A layer that changes parent keeps its place
 * on the page: `transformOf` is where a layer's own box is on the page (the page itself needs none).
 * shortcut: only the position is kept, so a layer moved into or out of a turned frame turns with it; and a
 * group, which has no box of its own, is taken to be at the page's origin. Carry rotation when that is noticed.
 */
export function moveTo(
  doc: Doc,
  ids: readonly Id[],
  place: Place,
  transformOf: (id: Id) => Mat2D | undefined,
): Op[] {
  const to = transformOf(place.parent as Id);
  return ids.flatMap((id): Op[] => {
    const move: Op = { op: "move", id, at: place };
    const from = transformOf(id);
    if (doc.nodes.get(id)?.parent === place.parent || !from) return [move];
    const p = to ? apply(invert(to), { x: from[4], y: from[5] }) : { x: from[4], y: from[5] };
    return [move, { op: "set", id, props: { x: Math.round(p.x), y: Math.round(p.y) } }];
  });
}

/**
 * A layer's bindings once paint `i` of its `list` (fills, strokes) is removed. Bindings name a paint by its
 * place, so the removed one's go and the ones above it move down one. Null when none are left.
 */
export function bindWithout(
  bind: Readonly<Record<string, string | null>>,
  list: string,
  i: number,
): Record<string, string | null> | null {
  const out: Record<string, string | null> = {};
  for (const [path, to] of Object.entries(bind)) {
    const m = /^(\w+)\[(\d+)\](.*)$/.exec(path);
    const j = m?.[1] === list ? Number(m[2]) : -1;
    if (j < 0) out[path] = to;
    else if (j !== i) out[`${list}[${j > i ? j - 1 : j}]${m?.[3] ?? ""}`] = to;
  }
  return Object.keys(out).length ? out : null;
}
