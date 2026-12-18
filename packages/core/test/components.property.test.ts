import * as fc from "fast-check";
import { evaluate } from "../src/evaluate.ts";
import type { ResolvedLayer } from "../src/scene.ts";
import type { Doc, Id, Node } from "../src/types.ts";
import { docOf, fakeEnv, type T } from "./env.ts";

type Look = { color: string; w: number; opacity: number };
type Prop = keyof Look;
const hex = fc
  .integer({ min: 0, max: 0xffffff })
  .map((n) => `#${n.toString(16).padStart(6, "0").toUpperCase()}`);
const look: fc.Arbitrary<Look> = fc.record({
  color: hex,
  w: fc.integer({ min: 1, max: 80 }),
  opacity: fc.integer({ min: 0, max: 100 }).map((n) => n / 100),
});
const PROPS: readonly Prop[] = ["color", "w", "opacity"];
const raw = (p: Prop, l: Look): [string, unknown] =>
  p === "color" ? ["fills", [{ kind: "solid", color: l.color }]] : [p, l[p]];
const shown = (p: Prop, l: ResolvedLayer): unknown =>
  p === "color"
    ? (l.style.fills[0] as { color: string }).color.slice(0, 7)
    : p === "w"
      ? l.size.w
      : l.opacity;
const plain = (p: Prop, l: Look): unknown => l[p];

/** A component of 1–6 rects in a row; 1–3 instances, each overriding some props of some children. */
const world = fc
  .record({
    layout: fc.constantFrom("row", "none"),
    kids: fc.array(look, { minLength: 1, maxLength: 6 }),
    instances: fc.array(fc.array(fc.tuple(fc.nat(5), fc.constantFrom(...PROPS), look), { maxLength: 4 }), {
      minLength: 1,
      maxLength: 3,
    }),
    change: fc.tuple(fc.nat(5), fc.constantFrom(...PROPS), look),
  })
  .map((w) => ({
    ...w,
    instances: w.instances.map((list) => list.map(([k, p, l]) => [k % w.kids.length, p, l] as const)),
    change: [w.change[0] % w.kids.length, w.change[1], w.change[2]] as const,
  }));

const build = (
  layout: string,
  kids: readonly Look[],
  instances: readonly (readonly (readonly [number, Prop, Look])[])[],
) =>
  docOf(
    [
      "frame",
      "comp",
      { component: true, w: 600, h: 100, layout },
      kids.map(
        (l, i): T => [
          "rect",
          `k${i}`,
          { h: 10, x: i * 90, ...Object.fromEntries(PROPS.map((p) => raw(p, l))) },
        ],
      ),
    ],
    ...instances.map(
      (list, j): T => [
        "instance",
        `i${j}`,
        {
          component: "comp",
          y: 200 * (j + 1),
          ...Object.fromEntries(
            list.map(([k, p, l]) => {
              const [prop, value] = raw(p, l);
              return [`o:k${k}:${prop}`, value];
            }),
          ),
        },
      ],
    ),
  );
const layersOf = (doc: Doc) => new Map(evaluate(doc, "p1" as Id, 0, fakeEnv).layers.map((l) => [l.addr, l]));
/** The last override of each (child, prop) wins, as later keys do in an object. */
const overridden = (list: readonly (readonly [number, Prop, Look])[]) =>
  new Map(list.map(([k, p, l]) => [`k${k} ${p}`, plain(p, l)]));

test("every instance shows its component, except what it overrides", () => {
  fc.assert(
    fc.property(world, ({ layout, kids, instances }) => {
      const layers = layersOf(build(layout, kids, instances));
      instances.forEach((list, j) => {
        const over = overridden(list);
        kids.forEach((_, k) => {
          const mine = layers.get(`i${j}/k${k}`) as ResolvedLayer;
          const comp = layers.get(`k${k}`) as ResolvedLayer;
          for (const p of PROPS) {
            const want = over.has(`k${k} ${p}`) ? over.get(`k${k} ${p}`) : shown(p, comp);
            expect(shown(p, mine)).toEqual(want);
          }
        });
      });
    }),
  );
});

test("a change to the component reaches every instance; every override survives it", () => {
  fc.assert(
    fc.property(world, ({ layout, kids, instances, change: [k, p, l] }) => {
      const doc = build(layout, kids, instances);
      const node = doc.nodes.get(`k${k}` as Id) as Node;
      const [prop, value] = raw(p, l);
      const changed: Doc = {
        ...doc,
        nodes: new Map(doc.nodes).set(node.id, { ...node, props: { ...node.props, [prop]: value } }),
      };
      const layers = layersOf(changed);
      instances.forEach((list, j) => {
        const over = overridden(list);
        const want = over.has(`k${k} ${p}`) ? over.get(`k${k} ${p}`) : plain(p, l);
        expect(shown(p, layers.get(`i${j}/k${k}`) as ResolvedLayer)).toEqual(want);
      });
    }),
  );
});
