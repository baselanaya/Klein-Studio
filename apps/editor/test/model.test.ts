import { readFileSync } from "node:fs";
import {
  type Actor,
  childrenOf,
  type Doc,
  emptyDoc,
  type HistoryEntry,
  type Id,
  type Mat2D,
  openSession,
  parse,
  resolveDoc,
} from "@klein/core";
import {
  agentPlace,
  agents,
  bindWithout,
  chips,
  collapsed,
  diffTarget,
  dropTarget,
  keyMove,
  monogram,
  moveTo,
  pageOf,
  present,
  replayed,
  rows,
  statusOf,
  touchedBy,
  treeKey,
  undoable,
  WORKING_MS,
} from "../src/model.ts";
import { type Activity, LINGER_MS } from "../src/presence.ts";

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
      state: "applied",
      kept: [],
    },
    {
      rev: 3,
      label: "Tighten",
      count: 1,
      agent: 1,
      mono: "CO",
      name: "Codex",
      first: true,
      ids: ["n_home"],
      state: "applied",
      kept: [],
    },
    {
      rev: 4,
      label: "Set fill",
      count: 1,
      agent: 0,
      mono: "CC",
      name: "Claude Code",
      first: true,
      ids: ["n_card"],
      state: "applied",
      kept: [],
    },
  ]);
  expect(chips([entry(1, cc, "a"), entry(2, cc, "b")]).map((c) => c.first)).toEqual([true, false]);
});

test("a chip made by a script carries its source and seed, for the person to read", () => {
  const script = { src: "emit({ op: 'delete', id: snapshot.id })", seed: 3 };
  expect(chips([{ ...entry(1, cc, "a"), script }, entry(2, cc, "b")]).map((c) => c.script)).toEqual([
    script,
    undefined,
  ]);
});

test("a layer is marked with the agent that changed it last, until a person changes it", () => {
  expect(Object.fromEntries(touchedBy(history))).toEqual({ n_card: 0, n_home: 1 }); // n_title is the person's again
  // accepting a change makes what it touched the person's: rose marks only what still waits
  const rev = history.findLast((h) => h.ids.includes("n_card" as Id))?.rev as number;
  expect(Object.fromEntries(touchedBy(history, new Set([rev])))).toEqual({ n_home: 1 });
});

test("old accepted chips fold into one, and a chip that waits is never folded", () => {
  const list = (states: string) =>
    chips(
      [...states].map((_, i) => entry(i + 1, cc, `c${i}`)),
      new Set([...states].flatMap((s, i) => (s === "a" ? [i + 1] : []))),
    );
  expect(collapsed(list("aaaaaaaa"))).toBe(2); // eight accepted: the newest six stay
  expect(collapsed(list("aaaaaa"))).toBe(0);
  expect(collapsed(list("apaaaaaaaa"))).toBe(0); // one before a waiting chip is not worth folding
  expect(collapsed(list("aaapaaaaaaaa"))).toBe(3); // up to the one that waits, no further
  expect(collapsed(list("pppppppppp"))).toBe(0);
  expect(collapsed([])).toBe(0);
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
  const you = { kind: "user" as const, id: "editor", name: "Owner" };
  const bot = { kind: "agent" as const, id: "a", name: "bot" };
  const guest = { kind: "user" as const, id: "guest:sam", name: "Sam" };
  const h = (actor: typeof you | typeof bot | typeof guest, label: string, rev: number) => ({
    rev,
    actor,
    label,
    at: 0,
    ids: [],
  });
  test("counts the person's own steps and nobody else's", () => {
    expect(undoable([], you.id)).toEqual({ undo: 0, redo: 0 });
    const list = [h(you, "Move A", 1), h(bot, "Recolour", 2), h(you, "Move B", 3)];
    expect(undoable(list, you.id)).toEqual({ undo: 2, redo: 0 });
    list.push(h(you, "Undo: Move B", 4));
    expect(undoable(list, you.id)).toEqual({ undo: 1, redo: 1 });
    list.push(h(bot, "Undo: Recolour", 5)); // an agent's undo is not the person's
    expect(undoable(list, you.id)).toEqual({ undo: 1, redo: 1 });
    list.push(h(you, "Redo: Move B", 6));
    expect(undoable(list, you.id)).toEqual({ undo: 2, redo: 0 });
    list.push(h(you, "Undo: Move B", 7), h(you, "Draw frame", 8)); // a new change ends what could be redone
    expect(undoable(list, you.id)).toEqual({ undo: 2, redo: 0 });
  });

  test("another person's steps are theirs: each tab counts its own person's, and none before it knows who", () => {
    const list = [h(you, "Move A", 1), h(guest, "Round", 2), h(guest, "Undo: Round", 3)];
    expect(undoable(list, you.id)).toEqual({ undo: 1, redo: 0 });
    expect(undoable(list, guest.id)).toEqual({ undo: 0, redo: 1 });
    expect(undoable(list, undefined)).toEqual({ undo: 0, redo: 0 });
  });
});

describe("moving layers in the tree", () => {
  // page: A (frame: r1, r2, G (group: t1)), B (frame, empty), r3
  const session = openSession(doc);
  const page = "p1" as Id;
  const made = session.apply({
    actor: me,
    label: "make",
    ops: [
      { op: "delete", id: "n_home" as Id },
      { op: "create", ref: "$a", kind: "frame", name: "A", at: { parent: page }, props: { x: 100, y: 50 } },
      { op: "create", ref: "$r1", kind: "rect", name: "r1", at: { parent: "$a" }, props: { x: 10, y: 20 } },
      { op: "create", ref: "$r2", kind: "rect", name: "r2", at: { parent: "$a" } },
      { op: "create", ref: "$g", kind: "group", name: "G", at: { parent: "$a" } },
      { op: "create", ref: "$t1", kind: "text", name: "t1", at: { parent: "$g" } },
      { op: "create", ref: "$b", kind: "frame", name: "B", at: { parent: page }, props: { x: 400, y: 0 } },
      { op: "create", ref: "$r3", kind: "rect", name: "r3", at: { parent: page } },
    ],
  });
  if (!made.ok) throw new Error("fixture");
  const d = session.doc;
  const id = (name: string) => [...d.nodes.values()].find((x) => x.name === name)?.id as Id;
  const [A, r1, r2, G, t1, B, r3] = ["A", "r1", "r2", "G", "t1", "B", "r3"].map(id) as [
    Id,
    Id,
    Id,
    Id,
    Id,
    Id,
    Id,
  ];
  const list = rows(d, page, new Set([A, G]), new Map()); // A r1 r2 G t1 B r3
  const at = (x: Id) => list.findIndex((r) => r.id === x);

  test("a row that can hold layers has three zones; one that cannot has two", () => {
    expect(list.map((r) => r.name)).toEqual(["A", "r1", "r2", "G", "t1", "B", "r3"]);
    expect(dropTarget(d, list, [r3], at(B), 0.1)).toEqual({
      parent: page,
      before: B,
      line: at(B),
      inside: false,
    });
    expect(dropTarget(d, list, [r3], at(B), 0.5)).toEqual({
      parent: B,
      before: null,
      line: at(B),
      inside: true,
    });
    expect(dropTarget(d, list, [r1], at(B), 0.9)).toEqual({
      parent: page,
      before: r3,
      line: at(B) + 1,
      inside: false,
    });
    expect(dropTarget(d, list, [r3], at(r1), 0.4)).toEqual({
      parent: A,
      before: r1,
      line: at(r1),
      inside: false,
    });
    expect(dropTarget(d, list, [r3], at(r1), 0.6)).toEqual({
      parent: A,
      before: r2,
      line: at(r2),
      inside: false,
    });
    // below an open row is the top of what is inside it
    expect(dropTarget(d, list, [r3], at(A), 0.9)).toEqual({
      parent: A,
      before: r1,
      line: at(r1),
      inside: false,
    });
    // below the last row of all
    expect(dropTarget(d, list, [r1], at(r3), 0.9)).toEqual({
      parent: page,
      before: null,
      line: list.length,
      inside: false,
    });
  });
  test("a layer does not go into itself, into what is inside it, or into a layer that holds nothing", () => {
    expect(dropTarget(d, list, [A], at(A), 0.5)).toBeUndefined();
    expect(dropTarget(d, list, [A], at(G), 0.5)).toBeUndefined();
    expect(dropTarget(d, list, [A], at(t1), 0.2)).toBeUndefined();
    expect(dropTarget(d, list, [r3], at(r1), 0.5)).toMatchObject({ inside: false }); // a rectangle is never a parent
    expect(dropTarget(d, list, [r1], at(r1), 0.2)).toBeUndefined(); // where it already is
    expect(dropTarget(d, list, [r1], at(r2), 0.2)).toBeUndefined();
    expect(dropTarget(d, list, [r1, r3], at(B), 0.5)).toMatchObject({ parent: B, inside: true });
  });
  test("the keys: up and down among siblings, in to the layer above when it holds layers, out to after the parent", () => {
    expect(keyMove(d, r2, "up")).toEqual({ parent: A, before: r1 });
    expect(keyMove(d, r1, "up")).toBeUndefined();
    expect(keyMove(d, r1, "down")).toEqual({ parent: A, after: r2 });
    expect(keyMove(d, G, "down")).toBeUndefined();
    expect(keyMove(d, r3, "in")).toEqual({ parent: B });
    expect(keyMove(d, r2, "in")).toBeUndefined(); // r1 is a rectangle
    expect(keyMove(d, t1, "out")).toEqual({ parent: A, after: G });
    expect(keyMove(d, A, "out")).toBeUndefined(); // already on the page
  });
  test("a layer moved to another parent stays where it was on the page", () => {
    const origin: Record<string, Mat2D> = {
      [A]: [1, 0, 0, 1, 100, 50],
      [r1]: [1, 0, 0, 1, 110, 70],
      [B]: [1, 0, 0, 1, 400, 0],
    };
    const ops = moveTo(d, [r1], { parent: B }, (x) => origin[x]);
    expect(ops).toEqual([
      { op: "move", id: r1, at: { parent: B } },
      { op: "set", id: r1, props: { x: -290, y: 70 } },
    ]);
    expect(moveTo(d, [r1], { parent: page }, (x) => origin[x])[1]).toEqual({
      op: "set",
      id: r1,
      props: { x: 110, y: 70 },
    });
    // the same parent: only the order changes
    expect(moveTo(d, [r2], { parent: A, before: r1 }, (x) => origin[x])).toEqual([
      { op: "move", id: r2, at: { parent: A, before: r1 } },
    ]);
    const moved = session.apply({ actor: me, label: "move", ops }, { dryRun: true });
    expect(moved.ok && moved.preview && childrenOf(moved.preview, B).map((x) => x.id)).toEqual([r1]);
  });
});

test("a chip is applied until the person accepts it or its transaction is taken back; taking back can be undone", () => {
  const me = { kind: "user" as const, id: "editor" };
  const kept = [{ id: "n_card" as Id, prop: "x", reason: "it has been changed since" }];
  const list = [
    entry(1, cc, "a"),
    entry(2, cc, "b"),
    { ...entry(3, me, "Revert: a"), reverts: 1, skipped: kept },
  ];
  const states = (h: typeof list, accepted: number[] = []) =>
    chips(h, new Set(accepted)).map((c) => [c.rev, c.state, c.kept.length]);
  expect(states(list)).toEqual([
    [1, "reverted", 1],
    [2, "applied", 0],
  ]);
  expect(states(list, [1, 2])).toEqual([
    [1, "reverted", 1], // taken back wins over accepted
    [2, "accepted", 0],
  ]);
  expect(states([...list, { ...entry(4, me, "Undo: Revert: a"), unreverts: 1 }])).toEqual([
    [1, "applied", 0],
    [2, "applied", 0],
  ]);
  // an agent's own undo is a chip too, and marks the chip it took back
  const undone = chips([entry(1, cc, "a"), { ...entry(2, cc, "Undo: a"), reverts: 1 }]);
  expect(undone.map((c) => c.state)).toEqual(["reverted", "applied"]);
});

test("a chip's comparison shows the screen it changed: the node on the page, or the scene, holding the change", () => {
  const ids = (...list: string[]) => list as Id[];
  expect(diffTarget(doc, doc, ids("n_card"))).toBe("n_home");
  expect(diffTarget(doc, doc, ids("n_home"))).toBe("n_home");
  expect(diffTarget(doc, doc, ids("gone", "n_title"))).toBe("n_home");
  // a page, the document or nothing that exists: no single screen
  expect(diffTarget(doc, doc, ids("p1"))).toBeNull();
  expect(diffTarget(doc, doc, ids("doc"))).toBeNull();
  expect(diffTarget(doc, doc, ids("gone"))).toBeNull();
  // a node deleted by the change is found in the document before it
  const without = { ...doc, nodes: new Map([...doc.nodes].filter(([id]) => id !== "n_card")) };
  expect(diffTarget(doc, without, ids("n_card"))).toBe("n_home");
});

test("removing a paint drops its bindings and moves the ones above it down, so each colour keeps its variable", () => {
  const bind = { "fills[0].color": "v0", "fills[2].color": "v2", "strokes[0].color": "s0", content: "t" };
  expect(bindWithout(bind, "fills", 0)).toEqual({
    "fills[1].color": "v2",
    "strokes[0].color": "s0",
    content: "t",
  });
  expect(bindWithout({ "fills[1].color": "v" }, "fills", 1)).toBeNull();

  // the op the Remove button sends: a rect whose first fill is bound to red, its second green
  const s = openSession(emptyDoc("d"));
  const actor = { kind: "user" as const, id: "u" };
  const made = s.apply({
    actor,
    label: "make",
    ops: [
      {
        op: "create",
        ref: "$v",
        kind: "variable",
        name: "Brand",
        at: { parent: s.doc.root },
        props: { value: "#FF0000" },
      },
      {
        op: "create",
        ref: "$r",
        kind: "rect",
        at: { parent: "p1" as Id },
        props: {
          fills: [
            { kind: "solid", color: "#111111" },
            { kind: "solid", color: "#00FF00" },
          ],
          bind: { "fills[0].color": "$v" },
        },
      },
    ],
  });
  if (!made.ok) throw new Error(JSON.stringify(made.problems));
  const id = made.refs.$r as Id;
  const node = s.doc.nodes.get(id);
  const r = s.apply({
    actor,
    label: "Remove fill",
    ops: [
      {
        op: "set",
        id,
        props: {
          fills: [{ kind: "solid", color: "#00FF00" }],
          bind: bindWithout((node?.props.bind ?? {}) as Record<string, string>, "fills", 0),
        },
      },
    ],
  });
  expect(r.ok).toBe(true);
  expect(resolveDoc(s.doc).nodes.get(id)?.props.fills).toEqual([{ kind: "solid", color: "#00FF00" }]);
});

test("agents that have only read take the next tints, and the top bar says what each is doing", () => {
  const history = [entry(1, cc, "Add card", "a")];
  const reading = {
    agent: "agent:codex:2",
    name: "codex",
    tool: "klein_get_outline",
    last: null,
    refused: false,
    ids: [],
    near: [],
    job: null,
    at: 5000,
    ended: 0,
  };
  const list = present(history, [reading]);
  expect(list.map((a) => [a.name, a.index, a.changes])).toEqual([
    [agents(history)[0]?.name, 0, 1],
    ["Codex", 1, 0],
  ]);
  const [first, second] = list;
  if (!first || !second) throw new Error("two agents");
  const at = history[0]?.at ?? 0;
  // a change just made reads "working"; then nothing was heard of this agent, so it is idle
  expect(statusOf(first, at + 100)).toEqual({ text: "working", until: at + WORKING_MS });
  expect(statusOf(first, at + WORKING_MS).text).toBe("idle");
  // a call in flight is said for as long as it runs
  expect(statusOf(second, 9e9)).toEqual({ text: "reading the outline", until: Number.POSITIVE_INFINITY });
  // between calls, what it last did, until its cursor leaves the canvas
  const rested = { ...second, activity: { ...reading, tool: null, last: "klein_get_outline" } };
  expect(statusOf(rested, 6000)).toEqual({ text: "read the outline", until: 5000 + LINGER_MS });
  expect(statusOf(rested, 5000 + LINGER_MS).text).toBe("idle");
  // an agent the daemon tells of reads as its cursor does, even just after a change of its own: never "working"
  const applied = { ...first, activity: { ...reading, tool: null, last: "klein_apply", at } };
  expect(statusOf(applied, at + 100).text).toBe("applied changes");
  expect(statusOf({ ...applied, activity: { ...applied.activity, refused: true } }, at + 100).text).toBe(
    "was refused",
  );
  // an export in flight does not go quiet
  const exporting = { ...applied, activity: { ...applied.activity, job: { frame: 52, frames: 270 } } };
  expect(statusOf(exporting, at + 9e9)).toEqual({
    text: "exporting, 52 of 270 frames",
    until: Number.POSITIVE_INFINITY,
  });
});

test("an agent is on the page its call names, else the one it last changed", () => {
  const session = openSession(emptyDoc("d"));
  const made = session.apply({
    actor: cc,
    label: "Two pages",
    ops: [
      { op: "create", ref: "$a", kind: "page", name: "A", at: { parent: session.doc.root } },
      { op: "create", ref: "$b", kind: "page", name: "B", at: { parent: session.doc.root } },
      { op: "create", ref: "$x", kind: "rect", name: "X", at: { parent: "$a" }, props: { w: 10, h: 10 } },
      { op: "create", ref: "$y", kind: "rect", name: "Y", at: { parent: "$b" }, props: { w: 10, h: 10 } },
    ],
  });
  if (!made.ok) throw new Error("not made");
  const [a, b, x, y] = (["$a", "$b", "$x", "$y"] as const).map((r) => made.refs[r]);
  if (!a || !b || !x || !y) throw new Error("no refs");
  const doc = session.doc;
  expect([pageOf(doc, x), pageOf(doc, y), pageOf(doc, a), pageOf(doc, "nope" as Id)]).toEqual([
    a,
    b,
    a,
    undefined,
  ]);
  const quiet: Activity = {
    agent: cc.id,
    name: "claude-code",
    tool: null,
    last: "klein_get_schema",
    refused: false,
    ids: [],
    near: [],
    job: null,
    at: 0,
    ended: 0,
  };
  const who = (activity: Activity, history: HistoryEntry[]) => {
    const [p] = present(history, [activity]);
    if (!p) throw new Error("nobody");
    return agentPlace(doc, history, p);
  };
  // nothing it did was about a page
  expect(who(quiet, [])).toEqual({ page: null, ids: [] });
  // its last change, where that still exists; one whose layers are gone says nothing
  const history = [entry(1, cc, "On B", y), entry(2, me, "Mine", x), entry(3, cc, "Gone", "deleted")];
  expect(who(quiet, history)).toEqual({ page: b, ids: [y] });
  // the call that just ended, and before all the call in flight; a layer inside an instance is where the instance is
  expect(who({ ...quiet, near: [x] }, history).page).toBe(a);
  expect(who({ ...quiet, near: [x], ids: [`${y}/inner`] }, history).page).toBe(b);
});

test("a step forward while looking back replays the one agent transaction it passes", () => {
  const history = [
    entry(1, cc, "Add card", "a"),
    entry(2, me, "Move card", "a"),
    entry(3, cc, "Add badge", "b"),
    entry(4, cc, "Add tag", "c"),
  ];
  // from before 1 to before 3: the agent's change and the person's after it
  expect(replayed(history, 1, 3)).toEqual({ tx: history[0], ids: ["a"] });
  expect(replayed(history, 3, 4)).toEqual({ tx: history[2], ids: ["b"] });
  // from before the newest to now
  expect(replayed(history, 4, undefined)).toEqual({ tx: history[3], ids: ["c"] });
  // two of an agent's at once, a person's first, or a step from before what the tab remembers: no replay
  expect(replayed(history, 3, undefined)).toBeNull();
  expect(replayed(history, 2, 3)).toBeNull();
  expect(replayed(history.slice(1), 1, 3)).toBeNull();
});
