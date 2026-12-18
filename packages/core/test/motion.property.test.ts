import * as fc from "fast-check";
import { type Ease, type Span, sampleScene, valueAt } from "../src/motion.ts";
import type { Id } from "../src/types.ts";
import { sceneOf, type T } from "./env.ts";

const easing: fc.Arbitrary<Ease> = fc.oneof(
  fc.constant("linear" as const),
  fc.record({ spring: fc.record({ bounce: fc.double({ min: 0, max: 0.8, noNaN: true }) }) }),
  fc.record({
    cubic: fc.tuple(
      fc.double({ min: 0, max: 1, noNaN: true }),
      fc.double({ min: -1, max: 2, noNaN: true }),
      fc.double({ min: 0, max: 1, noNaN: true }),
      fc.double({ min: -1, max: 2, noNaN: true }),
    ),
  }),
);
const num = fc.integer({ min: -1000, max: 1000 });
const span: fc.Arbitrary<Span> = fc
  .record({
    t0: fc.integer({ min: 0, max: 40 }),
    len: fc.integer({ min: 1, max: 40 }),
    to: num,
    from: fc.option(num, { nil: undefined }),
    ease: easing,
  })
  // quarter seconds are exact in binary, so "at t0" is at t0
  .map(({ t0, len, to, from, ease }) => ({
    t0: t0 / 4,
    t1: (t0 + len) / 4,
    to,
    ease,
    ...(from === undefined ? {} : { from }),
  }));
const spans = fc.array(span, { minLength: 1, maxLength: 6 }).map((list) =>
  list
    .map((s, i) => [s, i] as const)
    .sort(([a, i], [b, j]) => a.t0 - b.t0 || i - j)
    .map(([s]) => s),
);
const close = (a: unknown, b: unknown) => Math.abs((a as number) - (b as number)) < 1e-6;

test("continuity: a block's value at t0 is its start, and at t1 is its to unless a later block has begun", () => {
  fc.assert(
    fc.property(spans, num, (list, rest) => {
      list.forEach((s, i) => {
        const later = list.slice(i + 1);
        // the last block that starts at this t0 is the one in charge there
        if (!later.some((o) => o.t0 === s.t0)) {
          const start = s.from ?? valueAt(list.slice(0, i), rest, s.t0);
          expect(close(valueAt(list, rest, s.t0), start)).toBe(true);
        }
        if (!later.some((o) => o.t0 <= s.t1)) expect(valueAt(list, rest, s.t1)).toBe(s.to);
      });
    }),
  );
});

test("continuity: a block without from does not jump at its t0", () => {
  fc.assert(
    fc.property(spans, num, (list, rest) => {
      list.forEach((s, i) => {
        if (s.from !== undefined || list.some((o, j) => j !== i && o.t0 === s.t0)) return;
        const before = valueAt(list, rest, s.t0 - 1e-9) as number;
        const at = valueAt(list, rest, s.t0) as number;
        // The earlier blocks move by themselves over those 1e-9 s: a cubic with a vertical end moves more than
        // 1e-3 in that time, which is their own motion and not a jump. That motion is measured exactly, on the
        // earlier blocks alone, and allowed; what is left is the jump at t0.
        const earlier = list.filter((o) => o.t0 < s.t0);
        const own = Math.abs((valueAt(earlier, rest, s.t0) as number) - before);
        expect(Math.abs(at - before)).toBeLessThan(1e-3 + own * (1 + 1e-9));
      });
    }),
  );
});

test("determinism: the same scene at the same t is the same document, whatever was sampled in between", () => {
  const blocks = fc.array(
    fc.record({
      prop: fc.constantFrom("x", "opacity", "w", "fills"),
      span,
    }),
    { maxLength: 8 },
  );
  const time = fc.double({ min: -1, max: 12, noNaN: true });
  fc.assert(
    fc.property(blocks, time, fc.array(time, { maxLength: 4 }), (list, t, others) => {
      const colour = (n: number) => [{ kind: "solid", color: n > 0 ? "#FF0000" : "#0000FF80" }];
      const value = (prop: string, n: number) =>
        prop === "fills"
          ? colour(n)
          : prop === "opacity"
            ? Math.abs(n) / 1000
            : prop === "w"
              ? Math.abs(n)
              : n;
      const nodes: T[] = list.map(({ prop, span: s }, i) => [
        "block",
        `b${i}`,
        {
          target: "box",
          prop,
          t0: s.t0,
          t1: s.t1,
          ease: s.ease,
          to: value(prop, s.to as number),
          ...(s.from === undefined ? {} : { from: value(prop, s.from as number) }),
        },
      ]);
      const doc = sceneOf({}, ["rect", "box", { x: 5 }], ...nodes);
      const first = sampleScene(doc, "s1" as Id, t);
      for (const other of others) sampleScene(doc, "s1" as Id, other);
      const again = sampleScene(structuredClone(doc), "s1" as Id, t);
      expect([...again.doc.nodes]).toEqual([...first.doc.nodes]);
      expect([...again.shift]).toEqual([...first.shift]);
    }),
  );
});
