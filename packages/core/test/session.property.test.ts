import * as fc from "fast-check";
import { applyResolved } from "../src/apply.ts";
import { parse, serialize } from "../src/codec.ts";
import { type Logged, openSession } from "../src/session.ts";
import type { Doc, Id } from "../src/types.ts";
import { actors, arbIntent, base, bot, me, toOps, tx } from "./intents.ts";

/** Invariants 1 and 4: the document is a valid tree and survives a round trip through its file form. */
const expectValid = (doc: Doc) => {
  const again = parse(JSON.parse(serialize(doc)));
  expect(again.ok).toBe(true);
  if (again.ok) expect(serialize(again.doc)).toBe(serialize(doc));
};

test("invariants hold after any sequence of batches", () =>
  fc.assert(
    fc.property(fc.array(arbIntent, { maxLength: 40 }), (intents) => {
      const s = openSession(base());
      const start = serialize(s.doc);
      for (const it of intents) {
        const before = serialize(s.doc);
        const r = s.apply(tx(actors[it.actor]!, toOps(s.doc, it)));
        if (!r.ok) expect(serialize(s.doc)).toBe(before); // atomic
        expectValid(s.doc);
      }
      if (intents.every((i) => i.actor === 0)) {
        // single actor: undo all restores the start
        for (let i = 0; i <= intents.length && s.undo(me); i++) {}
        expect(serialize(s.doc)).toBe(start);
      }
    }),
    { numRuns: 200 },
  ));

test("one actor: undoing everything restores the start, redoing everything restores the end", () =>
  fc.assert(
    fc.property(fc.array(arbIntent, { maxLength: 40 }), (intents) => {
      const s = openSession(base());
      const start = serialize(s.doc);
      for (const it of intents) s.apply(tx(me, toOps(s.doc, it)));
      const end = serialize(s.doc);
      for (let u = s.undo(me); u; u = s.undo(me)) expect(u.skipped).toEqual([]);
      expect(serialize(s.doc)).toBe(start);
      for (let r = s.redo(me); r; r = s.redo(me)) expect(r.skipped).toEqual([]);
      expect(serialize(s.doc)).toBe(end);
    }),
    { numRuns: 200 },
  ));

test("undo by one actor never changes a cell the other wrote later", () =>
  fc.assert(
    fc.property(fc.array(arbIntent, { maxLength: 30 }), (intents) => {
      const s = openSession(base());
      const lastWriter = new Map<string, 0 | 1>(); // "id/prop" -> actor
      for (const it of intents) {
        const r = s.apply(tx(actors[it.actor]!, toOps(s.doc, it)));
        if (!r.ok) continue;
        for (const c of r.changes) if (c.change === "set") lastWriter.set(`${c.id}/${c.prop}`, it.actor);
      }
      const before = s.doc;
      s.undo(bot);
      expectValid(s.doc);
      for (const [cell, who] of lastWriter) {
        const [id, prop] = cell.split("/") as [Id, string];
        const value = before.nodes.get(id)?.props[prop];
        if (who !== 0 || !before.nodes.has(id)) continue;
        expect(s.doc.nodes.get(id)?.props[prop]).toEqual(value);
      }
    }),
    { numRuns: 200 },
  ));

test("any interleaving of two actors' undo and redo keeps the document valid", () =>
  fc.assert(
    fc.property(
      fc.array(fc.tuple(arbIntent, fc.constantFrom("apply", "apply", "undo", "redo")), { maxLength: 40 }),
      (steps) => {
        const s = openSession(base());
        for (const [it, what] of steps) {
          const actor = actors[it.actor]!;
          if (what === "apply") s.apply(tx(actor, toOps(s.doc, it)));
          else s[what as "undo" | "redo"](actor);
          expectValid(s.doc);
        }
      },
    ),
    { numRuns: 200 },
  ));

test("replaying each event's resolved ops keeps a replica equal to the document", () =>
  fc.assert(
    fc.property(
      fc.array(fc.tuple(arbIntent, fc.constantFrom("apply", "apply", "undo", "redo")), { maxLength: 40 }),
      (steps) => {
        const s = openSession(base());
        let replica = s.doc;
        s.subscribe((e) => {
          replica = applyResolved(replica, e.ops);
        });
        for (const [it, what] of steps) {
          const actor = actors[it.actor]!;
          if (what === "apply") s.apply(tx(actor, toOps(s.doc, it)));
          else s[what as "undo" | "redo"](actor);
          expect(serialize(replica)).toBe(serialize(s.doc));
        }
      },
    ),
    { numRuns: 200 },
  ));

test("restore returns the document to any earlier revision, and undo takes the restore back", () =>
  fc.assert(
    fc.property(
      fc.array(fc.tuple(arbIntent, fc.constantFrom("apply", "apply", "undo", "redo")), { maxLength: 30 }),
      fc.nat(),
      (steps, pick) => {
        const s = openSession(base());
        const at = [serialize(s.doc)]; // at[rev]
        s.subscribe((e) => {
          at[e.rev] = serialize(s.doc);
        });
        for (const [it, what] of steps) {
          const actor = actors[it.actor]!;
          if (what === "apply") s.apply(tx(actor, toOps(s.doc, it)));
          else s[what as "undo" | "redo"](actor);
        }
        const to = pick % (s.rev + 1);
        const before = serialize(s.doc);
        const r = s.restore(bot, to);
        expect(r.ok).toBe(true);
        expect(serialize(s.doc)).toBe(at[to]);
        if (r.ok && r.applied) {
          expect(s.undo(bot)).toMatchObject({ skipped: [] });
          expect(serialize(s.doc)).toBe(before);
        }
      },
    ),
    { numRuns: 200 },
  ));

test("at(rev) is the document that revision left, for every revision the session has", () =>
  fc.assert(
    fc.property(
      fc.array(fc.tuple(arbIntent, fc.constantFrom("apply", "apply", "undo", "redo", "revert")), {
        maxLength: 30,
      }),
      (steps) => {
        const s = openSession(base());
        const at = [serialize(s.doc)];
        s.subscribe((e) => {
          at[e.rev] = serialize(s.doc);
        });
        for (const [it, what] of steps) {
          const actor = actors[it.actor]!;
          if (what === "apply") s.apply(tx(actor, toOps(s.doc, it)));
          else if (what === "revert") s.revert(actor, s.rev ? (it.a % s.rev) + 1 : 1);
          else s[what as "undo" | "redo"](actor);
          expectValid(s.doc);
        }
        for (let rev = 0; rev <= s.rev; rev++) expect(serialize(s.at(rev)!)).toBe(at[rev]);
      },
    ),
    { numRuns: 200 },
  ));

test("reverting any transaction never changes a cell someone wrote after it", () =>
  fc.assert(
    fc.property(fc.array(arbIntent, { minLength: 1, maxLength: 30 }), fc.nat(), (intents, pick) => {
      const s = openSession(base());
      const wroteAt = new Map<string, number>(); // "id/prop" -> the revision that set it last
      for (const it of intents) {
        const r = s.apply(tx(actors[it.actor]!, toOps(s.doc, it)));
        if (r.ok && r.applied)
          for (const c of r.changes) if (c.change === "set") wroteAt.set(`${c.id}/${c.prop}`, r.rev);
      }
      if (!s.rev) return;
      const target = (pick % s.rev) + 1;
      const before = s.doc;
      s.revert(me, target);
      expectValid(s.doc);
      for (const [cell, rev] of wroteAt) {
        const [id, prop] = cell.split("/") as [Id, string];
        if (rev <= target || !before.nodes.has(id) || !s.doc.nodes.has(id)) continue;
        expect(s.doc.nodes.get(id)?.props[prop]).toEqual(before.nodes.get(id)?.props[prop]);
      }
    }),
    { numRuns: 200 },
  ));

test("a session restored from its log behaves as the one that wrote it (M10 fix 5)", () =>
  fc.assert(
    fc.property(
      fc.array(fc.tuple(arbIntent, fc.constantFrom("apply", "apply", "undo", "redo", "revert")), {
        maxLength: 30,
      }),
      fc.array(fc.tuple(arbIntent, fc.constantFrom("apply", "undo", "redo", "revert")), { maxLength: 10 }),
      (before, after) => {
        // ids are minted alike: the restored session goes on from where the first one's count stood
        let sn = 0;
        const s = openSession(base(), { rev: 7, mint: () => `t${++sn}` as Id });
        const log: Logged[] = [];
        s.subscribe(({ changes: _, skipped: __, ...e }) => log.push(e));
        const run = (x: ReturnType<typeof openSession>, [it, what]: (typeof before)[number]) => {
          const actor = actors[it.actor]!;
          if (what === "apply") x.apply(tx(actor, toOps(x.doc, it)));
          else if (what === "undo") x.undo(actor);
          else if (what === "redo") x.redo(actor);
          else {
            const lane = x.history().filter((h) => h.reverts === undefined && h.unreverts === undefined);
            const pick = lane[it.actor === 0 ? lane.length - 1 : 0];
            if (pick) x.revert(actor, pick.rev);
          }
        };
        for (const step of before) run(s, step);
        let rn = sn;
        const r = openSession(s.doc, { rev: s.rev, history: log, mint: () => `t${++rn}` as Id });
        expect(r.rev).toBe(s.rev);
        expect(r.history()).toEqual(s.history());
        for (const step of after) {
          run(s, step);
          run(r, step);
          expect(serialize(r.doc)).toBe(serialize(s.doc));
        }
      },
    ),
    { numRuns: 200 },
  ));
