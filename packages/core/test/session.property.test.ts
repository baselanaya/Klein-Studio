import * as fc from "fast-check";
import { applyResolved, deepEqual } from "../src/apply.ts";
import { parse, serialize } from "../src/codec.ts";
import { openSession } from "../src/session.ts";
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
      let botLeft = s.doc; // the document as bot's last transaction left it, and the nodes it touched
      let botTouched = new Set<Id>();
      for (const it of intents) {
        const r = s.apply(tx(actors[it.actor]!, toOps(s.doc, it)));
        if (!r.ok) continue;
        for (const c of r.changes) if (c.change === "set") lastWriter.set(`${c.id}/${c.prop}`, it.actor);
        if (it.actor !== 1) continue;
        botLeft = s.doc;
        botTouched = new Set(r.changes.map((c) => c.id));
      }
      const before = s.doc;
      s.undo(bot);
      expectValid(s.doc);
      for (const [cell, who] of lastWriter) {
        const [id, prop] = cell.split("/") as [Id, string];
        const value = before.nodes.get(id)?.props[prop];
        if (who !== 0 || !before.nodes.has(id)) continue;
        // Undo compares values, so a cell that was written back to exactly what bot's transaction left
        // (A, then B, then A again) cannot be told from an untouched one. See Deviations in the M0 plan.
        if (botTouched.has(id) && deepEqual(value, botLeft.nodes.get(id)?.props[prop])) continue;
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
