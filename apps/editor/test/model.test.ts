import { readFileSync } from "node:fs";
import { type Actor, type Doc, type HistoryEntry, type Id, parse } from "@klein/core";
import { agents, chips, monogram, rows, touchedBy, treeKey, undoable } from "../src/model.ts";

const doc = ((): Doc => {
  const r = parse(JSON.parse(readFileSync("fixtures/hello.klein", "utf8")));
  if (!r.ok) throw new Error("fixture");
  return r.doc;
})();
const cc: Actor = { kind: "agent", id: "agent:claude-code:1", name: "claude-code" };
const cx: Actor = { kind: "agent", id: "agent:codex:2", name: "codex" };
const me: Actor = { kind: "user", id: "user:klein-cli:3", name: "klein-cli" };
const entry = (rev: number, actor: Actor, label: string, ...ids: string[]): HistoryEntry => ({
  rev,
  actor,
  label,
  at: rev * 1000,
  ids: ids as Id[],
});
const history = [
  entry(1, cc, "Add card", "n_card", "n_title"),
  entry(2, me, "klein apply", "n_title"),
  entry(3, cx, "Tighten", "n_home"),
  entry(4, cc, "Set fill", "n_card"),
];

test("a monogram is two letters: the initials of two words, or the first two letters of one", () => {
  expect(["claude-code", "klein-demo", "codex", "Cursor Agent", "x", "", "gemini_cli"].map(monogram)).toEqual(
    ["CC", "KD", "CO", "CA", "X", "AG", "GC"],
  );
});

test("agents are numbered in the order they first changed the document; people are not agents", () => {
  expect(agents(history)).toEqual([
    { id: cc.id, name: "Claude Code", mono: "CC", index: 0, changes: 2, last: 4000 },
    { id: cx.id, name: "Codex", mono: "CO", index: 1, changes: 1, last: 3000 },
  ]);
});

test("one chip per agent transaction, oldest first, marked where the agent changes", () => {
  expect(chips(history)).toEqual([
    {
      rev: 1,
      label: "Add card",
      count: 2,
      agent: 0,
      mono: "CC",
      name: "Claude Code",
      first: true,
      ids: ["n_card", "n_title"],
    },
    { rev: 3, label: "Tighten", count: 1, agent: 1, mono: "CO", name: "Codex", first: true, ids: ["n_home"] },
    {
      rev: 4,
      label: "Set fill",
      count: 1,
      agent: 0,
      mono: "CC",
      name: "Claude Code",
      first: true,
      ids: ["n_card"],
    },
  ]);
  expect(chips([entry(1, cc, "a"), entry(2, cc, "b")]).map((c) => c.first)).toEqual([true, false]);
});

test("a layer is marked with the agent that changed it last, until a person changes it", () => {
  expect(Object.fromEntries(touchedBy(history))).toEqual({ n_card: 0, n_home: 1 }); // n_title is the person's again
});

test("rows are the page's layers in order, with what a tree needs to say about each", () => {
  const all = rows(doc, "p1" as Id, new Set(["n_home" as Id]), touchedBy(history));
  expect(all).toEqual([
    {
      id: "n_home",
      name: "Home",
      kind: "frame",
      level: 1,
      expanded: true,
      setsize: 1,
      posinset: 1,
      agent: 1,
    },
    { id: "n_title", name: "Title", kind: "text", level: 2, expanded: undefined, setsize: 2, posinset: 1 },
    {
      id: "n_card",
      name: "Card",
      kind: "rect",
      level: 2,
      expanded: undefined,
      setsize: 2,
      posinset: 2,
      agent: 0,
    },
  ]);
  expect(rows(doc, "p1" as Id, new Set(), new Map())).toMatchObject([{ id: "n_home", expanded: false }]);
});

test("the tree's keys: up and down move, right opens then enters, left closes then goes to the parent", () => {
  const open = rows(doc, "p1" as Id, new Set(["n_home" as Id]), new Map());
  const shut = rows(doc, "p1" as Id, new Set(), new Map());
  expect(treeKey(open, 0, "ArrowDown")).toEqual({ focus: 1 });
  expect(treeKey(open, 2, "ArrowDown")).toEqual({});
  expect(treeKey(open, 0, "ArrowUp")).toEqual({});
  expect(treeKey(open, 2, "ArrowUp")).toEqual({ focus: 1 });
  expect(treeKey(open, 1, "End")).toEqual({ focus: 2 });
  expect(treeKey(open, 2, "Home")).toEqual({ focus: 0 });
  expect(treeKey(shut, 0, "ArrowRight")).toEqual({ expand: "n_home" });
  expect(treeKey(open, 0, "ArrowRight")).toEqual({ focus: 1 });
  expect(treeKey(open, 1, "ArrowRight")).toEqual({});
  expect(treeKey(open, 0, "ArrowLeft")).toEqual({ collapse: "n_home" });
  expect(treeKey(open, 2, "ArrowLeft")).toEqual({ focus: 0 });
  expect(treeKey(shut, 0, "ArrowLeft")).toEqual({});
  expect(treeKey(open, 0, "c")).toEqual({ focus: 2 }); // typing a name jumps to it
  expect(treeKey(open, 0, "Tab")).toEqual({});
});

describe("what the person can undo and redo, read from the history", () => {
  const you = { kind: "user" as const, id: "editor", name: "You" };
  const bot = { kind: "agent" as const, id: "a", name: "bot" };
  const h = (actor: typeof you | typeof bot, label: string, rev: number) => ({
    rev,
    actor,
    label,
    at: 0,
    ids: [],
  });
  test("counts the person's own steps and nobody else's", () => {
    expect(undoable([])).toEqual({ undo: 0, redo: 0 });
    const list = [h(you, "Move A", 1), h(bot, "Recolour", 2), h(you, "Move B", 3)];
    expect(undoable(list)).toEqual({ undo: 2, redo: 0 });
    list.push(h(you, "Undo: Move B", 4));
    expect(undoable(list)).toEqual({ undo: 1, redo: 1 });
    list.push(h(bot, "Undo: Recolour", 5)); // an agent's undo is not the person's
    expect(undoable(list)).toEqual({ undo: 1, redo: 1 });
    list.push(h(you, "Redo: Move B", 6));
    expect(undoable(list)).toEqual({ undo: 2, redo: 0 });
    list.push(h(you, "Undo: Move B", 7), h(you, "Draw frame", 8)); // a new change ends what could be redone
    expect(undoable(list)).toEqual({ undo: 2, redo: 0 });
  });
});
