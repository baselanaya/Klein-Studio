import * as fc from "fast-check";
import { deepEqual } from "../src/apply.ts";
import { type Conflict, mergeBranch, mergeOps, openBranch, type Prefer } from "../src/branch.ts";
import { parse, serialize } from "../src/codec.ts";
import { openSession } from "../src/session.ts";
import type { Doc, Id } from "../src/types.ts";
import { actors, arbIntent, base, bot, type Intent, me, toOps, tx } from "./intents.ts";

const counter = (prefix: string) => {
  let n = 0;
  return () => `${prefix}${++n}` as Id;
};

/** Main after `pre`, a branch forked there that runs `onBranch`, then main runs `onMain`. Ids never collide. */
function sides(pre: Intent[], onBranch: Intent[], onMain: Intent[]) {
  const main = openSession(base(), { mint: counter("m") });
  for (const it of pre) main.apply(tx(actors[it.actor], toOps(main.doc, it)));
  const fork = main.rev;
  const branch = openBranch(main.doc, fork, [], { mint: counter("b") });
  for (const it of onBranch) branch.apply(tx(bot, toOps(branch.doc, it)));
  for (const it of onMain) main.apply(tx(me, toOps(main.doc, it)));
  return { main, branch, fork, from: { session: branch, fork } };
}

/** Every cell of a document: "<id> node" (its kind), "<id> name", "<id> place", "<id> p/<prop>". */
function cells(doc: Doc): Map<string, unknown> {
  const out = new Map<string, unknown>();
  for (const n of doc.nodes.values()) {
    out.set(`${n.id} node`, n.kind);
    out.set(`${n.id} name`, n.name);
    out.set(`${n.id} place`, [n.parent, n.order]);
    for (const [k, v] of Object.entries(n.props)) out.set(`${n.id} p/${k}`, v);
  }
  return out;
}

const expectValid = (doc: Doc) => {
  const again = parse(JSON.parse(serialize(doc)));
  expect(again.ok).toBe(true);
};

const ancestors = (docs: Doc[], id: Id): Set<Id> => {
  const out = new Set<Id>([id]);
  for (const doc of docs)
    for (let n = doc.nodes.get(id); n?.parent; n = doc.nodes.get(n.parent)) out.add(n.parent);
  return out;
};

/**
 * Checks a merge's result cell by cell against the three sides. A cell is accounted for by a conflict on it, or by
 * a "node" conflict on its node or on one holding it (a deletion kept or a node that could not be placed).
 */
function checkCells(b: Doc, o: Doc, t: Doc, r: Doc, conflicts: readonly Conflict[], prefer?: Prefer) {
  const [B, O, T, R] = [b, o, t, r].map(cells) as [
    Map<string, unknown>,
    Map<string, unknown>,
    Map<string, unknown>,
    Map<string, unknown>,
  ];
  const keys = new Set([...B.keys(), ...O.keys(), ...T.keys(), ...R.keys()]);
  for (const key of keys) {
    const [id, cell] = key.split(" ") as [Id, string];
    const up = ancestors([b, o, t, r], id);
    const on = conflicts.filter(
      (c) => (c.id === id && c.cell === cell) || (c.cell === "node" && up.has(c.id)),
    );
    const [bv, ov, tv, rv] = [B.get(key), O.get(key), T.get(key), R.get(key)];
    const theirs = !deepEqual(tv, bv);
    const ours = !deepEqual(ov, bv);
    if (theirs && ours && !deepEqual(ov, tv)) expect(on.length, `${key} changed on both`).toBeGreaterThan(0);
    if (on.some((c) => c.reason)) continue; // not writable: ours stays, and the conflict says why
    if (prefer === "theirs" && theirs) expect(rv, key).toEqual(tv);
    else if (prefer === "ours" && ours) expect(rv, key).toEqual(ov);
    else if (on.length) continue;
    else expect(rv, key).toEqual(theirs ? tv : ov);
  }
}

const runs = { numRuns: 200 };
const intents = (max: number) => fc.array(arbIntent, { maxLength: max });

test("with no change on main, merging gives exactly the branch's document; undo takes it back", () =>
  fc.assert(
    fc.property(intents(10), intents(25), (pre, onBranch) => {
      const { main, branch, from } = sides(pre, onBranch, []);
      const before = serialize(main.doc);
      const r = mergeBranch(main, me, from, { name: "b" });
      expect(r).toMatchObject({ ok: true, conflicts: [] });
      expect(serialize(main.doc)).toBe(serialize(branch.doc));
      if (r.ok && r.applied) {
        expect(main.undo(me)).toMatchObject({ ok: true, skipped: [] });
        expect(serialize(main.doc)).toBe(before);
      }
    }),
    runs,
  ));

test("with no change on main, cherry-picking every transaction in order is the merge", () =>
  fc.assert(
    fc.property(intents(10), intents(15), (pre, onBranch) => {
      const { main, branch, fork, from } = sides(pre, onBranch, []);
      if (branch.rev === fork) return;
      const pick = Array.from({ length: branch.rev - fork }, (_, i) => fork + i + 1);
      const r = mergeBranch(main, me, from, { name: "b", pick });
      expect(r).toMatchObject({ ok: true, conflicts: [] });
      expect(serialize(main.doc)).toBe(serialize(branch.doc));
    }),
    runs,
  ));

test("with changes on both sides, every cell changed on both is a conflict and every other is the side that changed it", () =>
  fc.assert(
    fc.property(
      intents(8),
      intents(20),
      intents(20),
      fc.constantFrom(undefined, "ours", "theirs"),
      (pre, onBranch, onMain, prefer) => {
        const { main, branch, fork, from } = sides(pre, onBranch, onMain);
        const b = branch.at(fork) as Doc;
        const o = main.doc;
        const before = serialize(o);
        const r = mergeBranch(main, me, from, { name: "b", ...(prefer ? { prefer } : {}) });
        expect(r.ok).toBe(true); // the result always validates
        expectValid(main.doc);
        checkCells(b, o, branch.doc, main.doc, r.conflicts, prefer);
        if (r.ok && r.applied) {
          expect(main.undo(me)).toMatchObject({ ok: true, skipped: [] });
          expect(serialize(main.doc)).toBe(before);
        }
      },
    ),
    runs,
  ));

test("a merge is deterministic, and merging a branch into itself or an unchanged branch is no change", () =>
  fc.assert(
    fc.property(
      intents(8),
      intents(15),
      intents(15),
      fc.constantFrom(undefined, "ours", "theirs"),
      (pre, onBranch, onMain, prefer) => {
        const one = sides(pre, onBranch, onMain);
        const two = sides(pre, onBranch, onMain);
        const b = one.branch.at(one.fork) as Doc;
        const first = mergeOps(b, one.main.doc, one.branch.doc, prefer);
        expect(mergeOps(b, one.main.doc, one.branch.doc, prefer)).toEqual(first);
        expect(mergeOps(two.branch.at(two.fork) as Doc, two.main.doc, two.branch.doc, prefer)).toEqual(first);
        expect(mergeOps(b, one.branch.doc, one.branch.doc, prefer)).toEqual({ ops: [], conflicts: [] });
        expect(mergeOps(b, one.main.doc, b, prefer)).toEqual({ ops: [], conflicts: [] });
      },
    ),
    runs,
  ));
