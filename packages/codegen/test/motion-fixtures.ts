import type { Doc } from "@klein/core";
import { sceneOf, type T } from "../../core/test/env.ts";

const solid = (color: string) => [{ kind: "solid", color }];
const SCENE = { w: 640, h: 360, duration: 2, background: "#101114" };
const box = (id: string, props: Record<string, unknown> = {}): T => [
  "rect",
  id,
  { x: 40, y: 40, w: 120, h: 80, fills: solid("#3B82F6"), ...props },
];
const block = (id: string, props: Record<string, unknown>): T => ["block", id, props];
const SMOOTH = { cubic: [0.4, 0, 0.2, 1] };

/** v1-product §13.3's five scenes: fade, move, spring, stagger, colour. */
export const MOTION_FIXTURES: Record<string, Doc> = {
  fade: sceneOf(
    SCENE,
    box("r"),
    block("b1", { target: "r", prop: "opacity", from: 0, to: 1, t0: 0.2, t1: 1.2, ease: SMOOTH }),
    block("b2", { target: "r", prop: "opacity", to: 0.3, t0: 1.4, t1: 1.8 }),
  ),
  move: sceneOf(
    SCENE,
    box("r"),
    block("b1", { target: "r", prop: "x", from: 20, to: 400, t0: 0, t1: 1 }),
    // takes over before the first ends: the move turns back from wherever it is at 0.6 s
    block("b2", { target: "r", prop: "x", to: 100, t0: 0.6, t1: 1.4, ease: SMOOTH }),
    block("b3", { target: "r", prop: "y", to: 200, t0: 0.5, t1: 1.5, ease: SMOOTH }),
    block("b4", { target: "r", prop: "rotation", from: 0, to: 90, t0: 0.2, t1: 1.6 }),
  ),
  spring: sceneOf(
    SCENE,
    box("r"),
    block("b1", {
      target: "r",
      prop: "x",
      from: 20,
      to: 420,
      t0: 0.1,
      t1: 1.3,
      ease: { spring: { bounce: 0.4 } },
    }),
    block("b2", { target: "r", prop: "w", to: 200, t0: 0.4, t1: 1.6, ease: { spring: { bounce: 0 } } }),
  ),
  stagger: sceneOf(
    SCENE,
    ...[0, 1, 2, 3].map((i) => box(`r${i}`, { x: 40 + i * 140 })),
    ...[0, 1, 2, 3].flatMap((i) => [
      block(`o${i}`, { target: `r${i}`, prop: "opacity", from: 0, to: 1, t0: i * 0.15, t1: i * 0.15 + 0.5 }),
      block(`y${i}`, {
        target: `r${i}`,
        prop: "y",
        from: 120,
        to: 40,
        t0: i * 0.15,
        t1: i * 0.15 + 0.5,
        ease: SMOOTH,
      }),
    ]),
  ),
  colour: sceneOf(
    SCENE,
    box("r"),
    block("b1", { target: "r", prop: "fills", from: solid("#FF0000"), to: solid("#0000FF"), t0: 0, t1: 1.5 }),
    block("b2", { target: "r", prop: "radius", from: 0, to: 40, t0: 0.5, t1: 1.5, ease: SMOOTH }),
  ),
};
