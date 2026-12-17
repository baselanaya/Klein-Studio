/** What the panels show, computed from the document and its history. Pure: no DOM, no state. */
import { childrenOf, type Doc, type HistoryEntry, type Id, type Kind } from "@klein/core";

/** Two letters that stand for an agent wherever its colour alone would not say which one it is. */
export function monogram(name: string): string {
  const words = name.split(/[^A-Za-z0-9]+|(?<=[a-z])(?=[A-Z])/).filter(Boolean);
  const [first, second] = words;
  if (!first) return "AG";
  return (second ? `${first[0]}${second[0]}` : first.slice(0, 2)).toUpperCase();
}
/** "claude-code" as people write it: Claude Code. */
const displayName = (name: string) =>
  name
    .split(/[^A-Za-z0-9]+/)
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
};
/** One chip per transaction an agent made, oldest first. What a person did is theirs and is not in the lane. */
export function chips(history: readonly HistoryEntry[]): Chip[] {
  const who = new Map(agents(history).map((a) => [a.id, a]));
  const out: Chip[] = [];
  for (const h of history) {
    const a = who.get(h.actor.id);
    if (h.actor.kind !== "agent" || !a) continue;
    const before = out.at(-1);
    out.push({
      rev: h.rev,
      label: h.label,
      count: h.ids.length,
      ids: h.ids,
      agent: a.index,
      mono: a.mono,
      name: a.name,
      first: before?.agent !== a.index,
    });
  }
  return out;
}

/** For each layer an agent changed last: which agent. A later change by a person makes the layer theirs again. */
export function touchedBy(history: readonly HistoryEntry[]): Map<Id, number> {
  const who = new Map(agents(history).map((a) => [a.id, a.index]));
  const touched = new Map<Id, number>();
  for (const h of history)
    for (const id of h.ids) {
      const agent = h.actor.kind === "agent" ? who.get(h.actor.id) : undefined;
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
    const kids = childrenOf(doc, parent);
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
 * stacks, the tab only needs to know whether the buttons do anything.
 * shortcut: the history a tab holds is the latest few hundred changes, so a very long session undercounts
 * (the button greys out early; the daemon still has the steps); send the counts with each result if it matters.
 */
export function undoable(history: readonly HistoryEntry[], actor = "editor"): { undo: number; redo: number } {
  let undo = 0;
  let redo = 0;
  for (const h of history) {
    if (h.actor.id !== actor) continue;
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
