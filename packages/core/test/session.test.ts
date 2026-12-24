import type { Op } from "../src/apply.ts";
import { serialize } from "../src/codec.ts";
import { type Logged, openSession } from "../src/session.ts";
import type { Id } from "../src/types.ts";
import { base, bot, me, props, tx } from "./intents.ts";

const id = (s: string) => s as Id;
const setX = (x: number): Op => ({ op: "set", id: id("n_card"), props: { x } });

test("apply, dry run, key, stale rev", () => {
  const s = openSession(base());
  const dry = s.apply(tx(me, [setX(9)], "k1"), { dryRun: true });
  expect(dry).toMatchObject({
    ok: true,
    applied: false,
    rev: 0,
    changes: [{ id: "n_card", prop: "x", after: 9 }],
  });
  expect(s.rev).toBe(0);
  expect(props(s, "n_card")).toEqual({});
  const a = s.apply(tx(me, [setX(9)], "k1")); // the dry run did not consume the key
  expect(a).toMatchObject({ ok: true, applied: true, rev: 1 });
  expect(s.apply(tx(me, [setX(7)], "k1"))).toEqual(a); // seen: the first result, nothing applied
  expect(props(s, "n_card")).toEqual({ x: 9 });
  expect(s.rev).toBe(1);
  s.apply(tx(bot, [setX(3)], "k1"));
  expect(s.rev).toBe(2); // keys are per actor
  s.apply(tx(me, [setX(4)]));
  s.apply(tx(me, [setX(4)]));
  expect(s.rev).toBe(4); // no key, no dedupe
  const stale = s.apply({ ...tx(me, [setX(5)]), baseRev: 0 });
  expect(stale).toMatchObject({ ok: false, problems: [{ opIndex: -1, code: "stale-rev" }] });
  expect(s.apply({ ...tx(me, [setX(5)]), baseRev: 4 }).ok).toBe(true);
});

test("a failed transaction does not consume its key", () => {
  const s = openSession(base());
  expect(s.apply(tx(me, [{ op: "set", id: id("nope"), props: {} }], "k")).ok).toBe(false);
  expect(s.apply(tx(me, [setX(1)], "k"))).toMatchObject({ ok: true, rev: 1 });
});

test("the key memory holds the last 1,000 keys", () => {
  const s = openSession(base());
  for (let i = 0; i <= 1000; i++) s.apply(tx(me, [], `k${i}`));
  expect(s.apply(tx(me, [], "k1")).ok && s.rev).toBe(1001); // still remembered
  expect(s.apply(tx(me, [], "k0")).ok && s.rev).toBe(1002); // forgotten, so applied again
});

test("the default mint makes short ids", () => {
  const s = openSession(base());
  const r = s.apply(tx(me, [{ op: "create", ref: "$a", kind: "rect", at: { parent: id("p1") } }]));
  expect(r.ok && r.refs.$a).toMatch(/^n_[a-z2-7]{6}$/);
});

test("with a seed, a dry run and the apply after it give the same nodes the same ids", () => {
  const s = openSession(base());
  const ops: Op[] = [
    { op: "create", ref: "$a", kind: "frame", at: { parent: id("p1") } },
    { op: "copy", id: id("n_home"), ref: "$b", at: { parent: "$a" } },
  ];
  const dry = s.apply(tx(me, ops), { dryRun: true, seed: 7 });
  const real = s.apply(tx(me, ops), { seed: 7 });
  if (!dry.ok || !real.ok) throw new Error("not applied");
  expect(real.refs).toEqual(dry.refs);
  expect(real.copied).toEqual(dry.copied);
  expect(real.refs.$a).toMatch(/^n_[a-z2-7]{6}$/);
  const other = s.apply(tx(me, ops), { dryRun: true, seed: 8 });
  expect(other.ok && other.refs.$a).not.toBe(real.refs.$a);
  // a seed whose ids are taken goes on to fresh ones: nothing already there is reused
  const again = s.apply(tx(me, ops), { seed: 7 });
  expect(again.ok && Object.values(again.refs).some((n) => Object.values(real.refs).includes(n))).toBe(false);
});

test("undo is per actor", () => {
  const s = openSession(base());
  s.apply(tx(me, [setX(1)]));
  s.apply(tx(bot, [{ op: "set", id: id("n_title"), props: { size: 30 } }]));
  expect(s.undo(bot)).toMatchObject({ ok: true, applied: true, rev: 3, skipped: [] });
  expect(props(s, "n_card")).toEqual({ x: 1 });
  expect(props(s, "n_title")).toEqual({ content: "Hello" });
  expect(s.undo(bot)).toBeNull();
  expect(s.redo(bot)).toMatchObject({ ok: true, rev: 4, skipped: [] });
  expect(props(s, "n_title")).toMatchObject({ size: 30 });
  expect(s.redo(bot)).toBeNull();
});

test("a new transaction clears that actor's redo stack only", () => {
  const s = openSession(base());
  s.apply(tx(me, [setX(1)]));
  s.apply(tx(bot, [{ op: "set", id: id("n_title"), props: { size: 30 } }]));
  s.undo(me);
  s.undo(bot);
  s.apply(tx(me, [setX(2)]));
  expect(s.redo(me)).toBeNull();
  expect(s.redo(bot)).not.toBeNull();
});

test("undo never erases a later edit by someone else", () => {
  const s = openSession(base());
  s.apply(tx(bot, [setX(100)]));
  s.apply(tx(me, [setX(50)]));
  const u = s.undo(bot)!;
  expect(props(s, "n_card")).toEqual({ x: 50 });
  expect(u.ok).toBe(true);
  expect(u.skipped).toEqual([{ id: "n_card", prop: "x", reason: expect.any(String) }]);
  expect(s.undo(bot)).toBeNull(); // an undo that skips everything still consumes the entry
  s.undo(me);
  expect(props(s, "n_card")).toEqual({ x: 100 });
});

test("undo restores the cells nobody touched and skips the rest", () => {
  const s = openSession(base());
  s.apply(tx(bot, [{ op: "set", id: id("n_card"), props: { x: 1, y: 2 } }]));
  s.apply(tx(me, [{ op: "set", id: id("n_card"), props: { y: 3, radius: 4 } }]));
  expect(s.undo(bot)!.skipped).toEqual([{ id: "n_card", prop: "y", reason: expect.any(String) }]);
  expect(props(s, "n_card")).toEqual({ y: 3, radius: 4 });
  s.redo(bot);
  expect(props(s, "n_card")).toEqual({ x: 1, y: 3, radius: 4 }); // redo puts back only what the undo took out
});

test("undo of a create keeps a node someone else built on or changed", () => {
  const s = openSession(base());
  const c = s.apply(tx(bot, [{ op: "create", ref: "$f", kind: "frame", at: { parent: id("n_home") } }]));
  if (!c.ok) throw new Error("create failed");
  const f = c.refs.$f!;
  s.apply(tx(me, [{ op: "create", kind: "text", at: { parent: f } }]));
  expect(s.undo(bot)!.skipped).toEqual([{ id: f, reason: expect.any(String) }]);
  expect(s.doc.nodes.has(f)).toBe(true);

  const c2 = s.apply(tx(bot, [{ op: "create", ref: "$r", kind: "rect", at: { parent: id("p1") } }]));
  if (!c2.ok) throw new Error("create failed");
  s.apply(tx(me, [{ op: "set", id: c2.refs.$r!, props: { x: 1 } }]));
  expect(s.undo(bot)!.skipped).toHaveLength(1);
  expect(s.doc.nodes.has(c2.refs.$r!)).toBe(true);
});

test("undo of a create and of a delete, untouched, restores the bytes", () => {
  const s = openSession(base());
  const start = serialize(s.doc);
  s.apply(
    tx(bot, [
      { op: "create", ref: "$f", kind: "frame", at: { parent: id("p1") }, props: { gap: 2 } },
      { op: "create", kind: "text", at: { parent: "$f" } },
      { op: "set", id: "$f", props: { gap: 3 } },
      { op: "move", id: id("n_card"), at: { parent: "$f" } },
    ]),
  );
  s.apply(tx(bot, [{ op: "delete", id: id("n_home") }]));
  const end = serialize(s.doc);
  expect(s.undo(bot)!.skipped).toEqual([]);
  expect(s.undo(bot)!.skipped).toEqual([]);
  expect(serialize(s.doc)).toBe(start);
  s.redo(bot);
  s.redo(bot);
  expect(serialize(s.doc)).toBe(end);
});

test("undo of a delete is skipped when the former parent is gone", () => {
  const s = openSession(base());
  s.apply(tx(bot, [{ op: "delete", id: id("n_title") }]));
  s.apply(
    tx(me, [
      { op: "create", kind: "page", at: { parent: id("doc") } },
      { op: "delete", id: id("p1") },
    ]),
  );
  const before = serialize(s.doc);
  expect(s.undo(bot)!.skipped).toEqual([{ id: "n_title", reason: expect.any(String) }]);
  expect(serialize(s.doc)).toBe(before);
});

test("undo of a deleted subtree reports one skip, not one per node", () => {
  const s = openSession(base());
  s.apply(
    tx(bot, [
      { op: "create", ref: "$f", kind: "frame", at: { parent: id("n_home") } },
      { op: "move", id: id("n_card"), at: { parent: "$f" } },
    ]),
  );
  s.apply(tx(bot, [{ op: "delete", id: id("n_home") }]));
  s.apply(
    tx(me, [
      { op: "create", kind: "page", at: { parent: id("doc") } },
      { op: "delete", id: id("p1") },
    ]),
  );
  expect(s.undo(bot)!.skipped).toEqual([{ id: "n_home", reason: expect.any(String) }]);
});

test("undo of a move is skipped when the node was moved since, or moving back makes a cycle", () => {
  const s = openSession(base());
  const c = s.apply(
    tx(me, [
      { op: "create", ref: "$b", kind: "frame", at: { parent: id("p1") } },
      { op: "create", ref: "$a", kind: "frame", at: { parent: "$b" } },
    ]),
  );
  if (!c.ok) throw new Error("create failed");
  const a = c.refs.$a!;
  const b = c.refs.$b!;
  s.apply(tx(bot, [{ op: "move", id: id("n_card"), at: { parent: a } }]));
  s.apply(tx(me, [{ op: "move", id: id("n_card"), at: { parent: id("p1") } }]));
  expect(s.undo(bot)!.skipped).toEqual([{ id: "n_card", reason: expect.any(String) }]);
  expect(s.doc.nodes.get(id("n_card"))!.parent).toBe("p1");

  s.apply(tx(bot, [{ op: "move", id: a, at: { parent: id("p1") } }]));
  s.apply(tx(me, [{ op: "move", id: b, at: { parent: a } }])); // a's former parent is now inside a
  expect(s.undo(bot)!.skipped).toEqual([{ id: a, reason: expect.any(String) }]);
  expect(s.doc.nodes.get(a)!.parent).toBe("p1");
});

test("undo will not delete the last page", () => {
  const s = openSession(base());
  s.apply(tx(bot, [{ op: "create", kind: "page", at: { parent: id("doc") } }]));
  s.apply(tx(me, [{ op: "delete", id: id("p1") }]));
  expect(s.undo(bot)!.skipped).toHaveLength(1);
  expect([...s.doc.nodes.values()].filter((n) => n.kind === "page")).toHaveLength(1);
});

test("subscribers get one event per commit and none for dry runs or failures", () => {
  const s = openSession(base());
  const seen: unknown[] = [];
  const off = s.subscribe((e) => seen.push([e.rev, e.actor.id, e.label, e.changes.length]));
  s.apply(tx(me, [{ op: "set", id: id("nope"), props: {} }]));
  s.apply(tx(me, [setX(2)]), { dryRun: true });
  s.apply(tx(me, [setX(2)]));
  s.undo(me);
  s.redo(me);
  off();
  s.apply(tx(me, [setX(3)]));
  expect(seen).toEqual([
    [1, "u1", "t", 1],
    [2, "u1", "Undo: t", 1],
    [3, "u1", "Redo: t", 1],
  ]);
  expect(s.history().map((h) => [h.rev, h.actor.id, h.label])).toEqual([
    [1, "u1", "t"],
    [2, "u1", "Undo: t"],
    [3, "u1", "Redo: t"],
    [4, "u1", "t"],
  ]);
  expect(s.history()[0]!.at).toBeTypeOf("number");
});

test("another actor's A→B→A is not undone over: stamps, not values, decide", () => {
  const s = openSession(base());
  s.apply(tx(bot, [setX(5)]));
  s.apply(tx(me, [setX(7)]));
  s.apply(tx(me, [setX(5)]));
  expect(s.undo(bot)!.skipped).toEqual([{ id: "n_card", prop: "x", reason: expect.any(String) }]);
  expect(props(s, "n_card")).toEqual({ x: 5 });
});

test("a write that was itself undone no longer stands in the way", () => {
  const s = openSession(base());
  s.apply(tx(bot, [setX(5)]));
  s.apply(tx(me, [setX(7)]));
  s.undo(me);
  expect(s.undo(bot)!.skipped).toEqual([]);
  expect(props(s, "n_card")).toEqual({});
});

test("create, set, undo, undo deletes the layer", () => {
  const s = openSession(base());
  const c = s.apply(tx(me, [{ op: "create", ref: "$r", kind: "rect", at: { parent: id("p1") } }]));
  if (!c.ok) throw new Error("create failed");
  s.apply(tx(me, [{ op: "set", id: c.refs.$r!, props: { x: 3 } }]));
  expect(s.undo(me)!.skipped).toEqual([]);
  expect(s.undo(me)!.skipped).toEqual([]);
  expect(s.doc.nodes.has(c.refs.$r!)).toBe(false);
  s.redo(me);
  s.redo(me);
  expect(props(s, c.refs.$r!)).toEqual({ x: 3 });
});

describe("revert: one past transaction, out of order", () => {
  test("takes back that transaction's effects and nothing a later edit wrote, and says what was kept", () => {
    const s = openSession(base());
    const a = s.apply(tx(bot, [{ op: "set", id: id("n_card"), props: { x: 1, y: 2 } }]));
    s.apply(tx(bot, [{ op: "set", id: id("n_card"), props: { radius: 9 } }]));
    s.apply(tx(me, [{ op: "set", id: id("n_card"), props: { y: 3 } }]));
    if (!a.ok) throw new Error("apply failed");
    const r = s.revert(me, a.rev)!;
    expect(r.skipped).toEqual([{ id: "n_card", prop: "y", reason: expect.any(String) }]);
    expect(props(s, "n_card")).toEqual({ radius: 9, y: 3 });
    expect(s.history().at(-1)).toMatchObject({
      actor: me,
      label: "Revert: t",
      reverts: a.rev,
      skipped: [{ id: "n_card", prop: "y" }],
    });
  });

  test("is the reverter's to undo, and no longer the author's", () => {
    const s = openSession(base());
    const a = s.apply(tx(bot, [setX(5)]));
    if (!a.ok) throw new Error("apply failed");
    s.revert(me, a.rev);
    expect(s.undo(bot)).toBeNull();
    expect(props(s, "n_card")).toEqual({});
    s.undo(me);
    expect(props(s, "n_card")).toEqual({ x: 5 });
    expect(s.history().at(-1)).toMatchObject({ unreverts: a.rev });
    s.redo(me);
    expect(s.history().at(-1)).toMatchObject({ reverts: a.rev });
  });

  test("a revision the session does not remember, or one already reverted, is null", () => {
    const s = openSession(base());
    const a = s.apply(tx(bot, [setX(5)]));
    if (!a.ok) throw new Error("apply failed");
    expect(s.revert(me, 99)).toBeNull();
    expect(s.revert(me, a.rev)).not.toBeNull();
    expect(s.revert(me, a.rev)).toBeNull();
  });
});

test("at(rev) is the document as it was, and changes nothing", () => {
  const s = openSession(base());
  const start = serialize(s.doc);
  s.apply(tx(bot, [setX(5)]));
  const one = serialize(s.doc);
  s.apply(tx(me, [{ op: "delete", id: id("n_card") }]));
  expect(serialize(s.at(0)!)).toBe(start);
  expect(serialize(s.at(1)!)).toBe(one);
  expect(s.at(2)).toBe(s.doc);
  expect(s.at(3)).toBeNull();
  expect(s.rev).toBe(2);
});

test("restore: the current revision is a no-op, an unknown one is stale-rev", () => {
  const s = openSession(base());
  s.apply(tx(me, [setX(1)]));
  s.apply(tx(bot, [setX(2)]));
  expect(s.restore(me, 2)).toMatchObject({ ok: true, applied: false, rev: 2 });
  for (const rev of [3, -1, 1.5])
    expect(s.restore(me, rev)).toMatchObject({ ok: false, problems: [{ code: "stale-rev" }] });
  expect(s.restore(me, 0)).toMatchObject({ ok: true, applied: true, rev: 3 });
  expect(props(s, "n_card")).toEqual({});
  expect(s.history().at(-1)).toMatchObject({ rev: 3, label: "Restore revision 0", actor: me });
});

test("a session can start at a given revision, and knows nothing earlier", () => {
  const s = openSession(base(), { rev: 7 });
  expect(s.rev).toBe(7);
  expect(s.apply(tx(me, [setX(1)]))).toMatchObject({ rev: 8 });
  expect(s.restore(me, 7)).toMatchObject({ ok: true, applied: true });
  expect(s.restore(me, 3)).toMatchObject({ ok: false, problems: [{ code: "stale-rev" }] });
});

test("only a dry run carries a preview of the document", () => {
  const s = openSession(base());
  const dry = s.apply(tx(me, [setX(9)]), { dryRun: true });
  expect(dry.ok && dry.preview?.nodes.get(id("n_card"))?.props).toEqual({ x: 9 });
  const real = s.apply(tx(me, [setX(9)]));
  expect(real.ok && "preview" in real).toBe(false);
});

describe("a gesture: many previews, one undo step", () => {
  test("previews make no revision, no history and no event; commit makes exactly one", () => {
    const s = openSession(base());
    const events: number[] = [];
    s.subscribe((e) => events.push(e.rev));
    const g = s.gesture(me, "Move Card");
    for (let x = 1; x <= 30; x++) {
      const r = g.preview([setX(x)]);
      expect(r.ok && r.preview?.nodes.get(id("n_card"))?.props.x).toBe(x);
    }
    expect([s.rev, s.history().length, events.length]).toEqual([0, 0, 0]);
    expect(props(s, "n_card")).toEqual({});
    expect(g.commit()).toMatchObject({ ok: true, rev: 1, applied: true });
    expect(s.history()).toMatchObject([{ rev: 1, actor: me, label: "Move Card" }]);
    expect(props(s, "n_card")).toEqual({ x: 30 });
    s.undo(me); // the whole drag, as one step
    expect(props(s, "n_card")).toEqual({});
    expect(s.undo(me)).toBeNull();
  });

  test("a transaction by someone else during the gesture is kept when it commits", () => {
    const s = openSession(base());
    const g = s.gesture(me, "Move Card");
    g.preview([setX(5)]);
    s.apply(tx(bot, [{ op: "set", id: id("n_card"), props: { radius: 8 } }]));
    s.apply(tx(bot, [{ op: "create", kind: "rect", name: "Badge", at: { parent: id("n_home") } }]));
    g.preview([setX(9)]); // shown on the document as it is now
    g.commit();
    expect(props(s, "n_card")).toEqual({ radius: 8, x: 9 });
    expect([...s.doc.nodes.values()].some((n) => n.name === "Badge")).toBe(true);
    s.undo(me);
    expect(props(s, "n_card")).toEqual({ radius: 8 }); // only the cell the drag wrote goes back
  });

  test("cancel forgets the gesture; a gesture with nothing previewed commits nothing", () => {
    const s = openSession(base());
    const g = s.gesture(me, "Move Card");
    expect(g.commit()).toBeNull();
    g.preview([setX(5)]);
    g.cancel();
    expect(g.commit()).toBeNull();
    expect(s.rev).toBe(0);
    const bad = s.gesture(me, "Move nothing");
    expect(bad.preview([{ op: "set", id: id("nope"), props: { x: 1 } }]).ok).toBe(false);
    expect(bad.commit()).toBeNull(); // a preview that failed is not what the person saw
  });
});

describe("a session restored from its logged history (M10 fix 5)", () => {
  /** A session that logs what it commits, as the workspace does, and one opened from that log. */
  const logged = () => {
    const s = openSession(base(), { rev: 10 });
    const log: Logged[] = [];
    s.subscribe((e) =>
      log.push({
        rev: e.rev,
        actor: e.actor,
        label: e.label,
        at: e.at,
        ops: e.ops,
        inverse: e.inverse,
        ...(e.reverts === undefined ? {} : { reverts: e.reverts }),
        ...(e.unreverts === undefined ? {} : { unreverts: e.unreverts }),
      }),
    );
    return { s, log };
  };
  const reopen = (s: ReturnType<typeof openSession>, log: readonly Logged[]) =>
    openSession(s.doc, { rev: s.rev, history: log });

  test("rev, history, restore, the lane's revert and undo carry over", () => {
    const { s, log } = logged();
    s.apply(tx(me, [setX(1)]));
    s.apply(tx(bot, [{ op: "set", id: id("n_card"), props: { y: 5 } }]));
    s.apply(tx(me, [setX(2)]));
    const r = reopen(s, log);
    expect(r.rev).toBe(13);
    expect(r.history()).toEqual(s.history());
    expect(serialize(r.at(10) as never)).toBe(serialize(base()));
    // the lane reverts the bot's change from before the restart; the person's later x stays
    expect(r.revert(me, 12)?.ok).toBe(true);
    expect(props(r, "n_card")).toEqual({ x: 2 });
    // undo takes back the revert, then the person's last change from before the restart
    expect(r.undo(me)?.ok).toBe(true);
    expect(props(r, "n_card")).toEqual({ x: 2, y: 5 });
    expect(r.undo(me)?.ok).toBe(true);
    expect(props(r, "n_card")).toEqual({ x: 1, y: 5 });
    expect(r.restore(me, 10).ok).toBe(true);
    expect(props(r, "n_card")).toEqual({});
  });

  test("a reverted transaction has no lane entry after the restart; one put back again has", () => {
    const { s, log } = logged();
    s.apply(tx(me, [setX(1)])); // 11
    s.revert(bot, 11); // 12 reverts 11
    s.apply(tx(me, [setX(3)])); // 13
    s.undo(bot); // 14: puts 11 back... onto x=3? compare-and-restore leaves x alone
    const r = reopen(s, log);
    expect(r.history()).toEqual(s.history());
    expect(r.revert(me, 12)).toBeNull(); // a revert is not itself on the lane
    expect(r.revert(me, 13)?.ok).toBe(true);
  });

  test("a log that does not lead to the document is dropped; the revision still counts on", () => {
    const { s, log } = logged();
    s.apply(tx(me, [setX(1)]));
    const other = openSession(base(), { rev: s.rev, history: log }); // the file is not what the log made
    expect(other.rev).toBe(11);
    expect(other.history()).toEqual([]);
    expect(other.at(10)).toBeNull();
  });
});
