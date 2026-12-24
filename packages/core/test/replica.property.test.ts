import * as fc from "fast-check";
import { serialize } from "../src/codec.ts";
import { openReplica, type ReplicaMessage, snapshotOf, txOf } from "../src/replica.ts";
import { type Logged, loggedOf, openSession } from "../src/session.ts";
import type { Id } from "../src/types.ts";
import { actors, arbIntent, base, bot, me, toOps, tx } from "./intents.ts";

/** What the socket does to a message. */
const wire = (m: ReplicaMessage) => JSON.parse(JSON.stringify(m)) as ReplicaMessage;

const arbStep = fc.oneof(
  { weight: 6, arbitrary: arbIntent.map((intent) => ({ do: "apply" as const, intent })) },
  {
    weight: 2,
    arbitrary: fc.record({ do: fc.constantFrom("undo" as const, "redo" as const), actor: fc.nat(1) }),
  },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("restore" as const), back: fc.nat(5) }) },
);

test("a replica fed the session's messages in order equals the session after any sequence of transactions", () =>
  fc.assert(
    fc.property(fc.array(arbStep, { maxLength: 40 }), fc.nat(40), (steps, joinAt) => {
      const s = openSession(base());
      const replica = openReplica();
      let joined = false;
      s.subscribe((e) => {
        if (joined) expect(replica.apply(wire(txOf(e)))).toBe("ok");
      });
      const same = () => {
        expect(serialize(replica.doc!)).toBe(serialize(s.doc));
        expect(replica.rev).toBe(s.rev);
        expect(replica.history).toEqual(s.history());
      };
      steps.forEach((step, i) => {
        if (!joined && i >= joinAt % (steps.length + 1)) {
          // a tab that opens in the middle of the session
          expect(replica.apply(wire(snapshotOf(s)))).toBe("ok");
          joined = true;
        }
        if (step.do === "apply") s.apply(tx(actors[step.intent.actor]!, toOps(s.doc, step.intent)));
        else if (step.do === "restore") s.restore(me, Math.max(0, s.rev - step.back));
        else s[step.do](actors[step.actor]!);
        if (joined) same();
      });
    }),
    { numRuns: 200 },
  ));

test("history entries name the nodes each transaction touched", () => {
  const s = openSession(base());
  const r = s.apply(
    tx(bot, [
      { op: "create", ref: "$a", kind: "rect", at: { parent: "n_home" as Id } },
      { op: "set", id: "$a", props: { x: 4, y: 5 } },
    ]),
  );
  if (!r.ok) throw new Error("apply failed");
  const [entry] = s.history();
  expect(entry).toMatchObject({ rev: 1, actor: bot, label: "t", ids: [r.refs.$a] });
  expect(typeof entry?.at).toBe("number");
});

test("a message that is not the next revision is not applied", () => {
  const s = openSession(base());
  const messages: ReplicaMessage[] = [];
  s.subscribe((e) => messages.push(txOf(e)));
  const replica = openReplica();
  expect(
    replica.apply(
      messages[0] ?? wire(txOf({ rev: 1, actor: me, label: "", at: 0, changes: [], ops: [], inverse: [] })),
    ),
  ).toBe("gap"); // nothing to apply to yet
  replica.apply(snapshotOf(s));
  for (const v of [1, 2, 3]) s.apply(tx(me, [{ op: "set", id: "n_title" as Id, props: { x: v } }]));
  const before = serialize(replica.doc!);
  expect(replica.apply(messages[1]!)).toBe("gap"); // revision 2 after 0
  expect(serialize(replica.doc!)).toBe(before);
  expect(replica.apply(messages[0]!)).toBe("ok");
  expect(replica.apply(messages[0]!)).toBe("ok"); // seen already: ignored
  expect(replica.rev).toBe(1);
  expect(replica.apply(snapshotOf(s))).toBe("ok");
  expect(serialize(replica.doc!)).toBe(serialize(s.doc));
});

test("a transaction's tag is told with it and kept nowhere: not in the history, the log, a replica or the file", () => {
  const s = openSession(base());
  const told: ReplicaMessage[] = [];
  const logged: Logged[] = [];
  s.subscribe((e) => {
    told.push(wire(txOf(e)));
    logged.push(loggedOf(e));
  });
  const replica = openReplica();
  replica.apply(snapshotOf(s));
  s.apply({ ...tx(me, [{ op: "set", id: "n_title" as Id, props: { x: 1 } }]), tag: "t1:7" });
  s.apply(tx(bot, [{ op: "set", id: "n_title" as Id, props: { x: 2 } }]));
  expect(told.map((m) => m.type === "tx" && m.tag)).toEqual(["t1:7", undefined]);
  for (const m of told) expect(replica.apply(m)).toBe("ok");
  expect(replica.history).toEqual(s.history());
  expect(JSON.stringify([s.history(), logged, replica.history, serialize(s.doc)])).not.toContain("t1:7");
});

test("a snapshot that is not a document is refused and changes nothing", () => {
  const replica = openReplica();
  replica.apply(snapshotOf(openSession(base())));
  const doc = replica.doc;
  expect(replica.apply({ type: "snapshot", rev: 9, doc: "{nope", history: [] })).toBe("bad");
  expect(replica.apply({ type: "snapshot", rev: 9, doc: '{"format":"other"}', history: [] })).toBe("bad");
  expect(replica.apply({ nonsense: true } as unknown as ReplicaMessage)).toBe("bad");
  expect(replica.doc).toBe(doc);
});
