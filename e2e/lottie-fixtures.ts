import type { Doc } from "@klein/core";
import { sceneOf, type T } from "../packages/core/test/env.ts";

const solid = (color: string) => [{ kind: "solid", color }];
const SCENE = { w: 320, h: 180, duration: 2, fps: 30, background: "#101114" };
const SMOOTH = { cubic: [0.4, 0, 0.2, 1] };
const rect = (id: string, props: Record<string, unknown> = {}, kind = "rect"): T => [
  kind as T[0],
  id,
  { x: 30, y: 40, w: 90, h: 60, fills: solid("#3B82F6"), ...props },
];
const block = (id: string, props: Record<string, unknown>): T => ["block", id, props];
const STAR =
  "M50 0 L61 35 L98 35 L68 57 L79 91 L50 70 L21 91 L32 57 L2 35 L39 35 Z M50 30 C60 30 66 40 60 50 C55 58 45 58 40 50 C34 40 40 30 50 30 Z";

/** v1-product §12.3's ten scenes: what Lottie export carries, each moving. */
export const LOTTIE_FIXTURES: Record<string, Doc> = {
  fade: sceneOf(
    SCENE,
    rect("r"),
    block("b1", { target: "r", prop: "opacity", from: 0, to: 1, t0: 0.2, t1: 1.2, ease: SMOOTH }),
  ),
  move: sceneOf(
    SCENE,
    rect("r"),
    block("b1", { target: "r", prop: "x", from: 10, to: 200, t0: 0, t1: 1 }),
    block("b2", { target: "r", prop: "x", to: 60, t0: 0.6, t1: 1.4, ease: SMOOTH }),
    block("b3", { target: "r", prop: "rotation", from: 0, to: 270, t0: 0.2, t1: 1.8 }),
  ),
  spring: sceneOf(
    SCENE,
    rect("r", { radius: 12 }),
    block("b1", {
      target: "r",
      prop: "x",
      from: 10,
      to: 200,
      t0: 0.1,
      t1: 1.3,
      ease: { spring: { bounce: 0.4 } },
    }),
    block("b2", { target: "r", prop: "h", to: 110, t0: 0.4, t1: 1.6, ease: { spring: { bounce: 0 } } }),
  ),
  stagger: sceneOf(
    SCENE,
    ...[0, 1, 2, 3].map((i) => rect(`r${i}`, { x: 20 + i * 75, w: 60 })),
    ...[0, 1, 2, 3].flatMap((i) => [
      block(`o${i}`, { target: `r${i}`, prop: "opacity", from: 0, to: 1, t0: i * 0.15, t1: i * 0.15 + 0.5 }),
      block(`y${i}`, {
        target: `r${i}`,
        prop: "y",
        from: 100,
        to: 40,
        t0: i * 0.15,
        t1: i * 0.15 + 0.5,
        ease: SMOOTH,
      }),
    ]),
  ),
  colour: sceneOf(
    SCENE,
    rect("r"),
    block("b1", { target: "r", prop: "fills", from: solid("#FF0000"), to: solid("#00C0FF"), t0: 0, t1: 1.5 }),
    block("b2", { target: "r", prop: "radius", from: 0, to: 30, t0: 0.5, t1: 1.5, ease: SMOOTH }),
  ),
  strokes: sceneOf(
    SCENE,
    rect("e", { fills: solid("#F59E0B80"), strokes: solid("#FFFFFF"), strokeWidth: 2 }, "ellipse"),
    rect("d", { x: 170, strokes: solid("#22C55E"), strokeWidth: 4, strokeDash: [10, 6], fills: [] }),
    rect(
      "l",
      {
        x: 30,
        y: 140,
        w: 260,
        h: 0,
        strokes: solid("#E5E7EB"),
        strokeWidth: 3,
        strokeCap: "round",
        fills: [],
      },
      "line",
    ),
    block("b1", { target: "e", prop: "strokeWidth", to: 10, t0: 0, t1: 1.5 }),
    block("b2", { target: "d", prop: "w", to: 120, t0: 0.3, t1: 1.3, ease: SMOOTH }),
  ),
  path: sceneOf(
    SCENE,
    ["path", "p", { x: 40, y: 40, w: 100, h: 91, d: STAR, fillRule: "evenodd", fills: solid("#E11D48") }],
    block("b1", { target: "p", prop: "x", to: 180, t0: 0, t1: 1.5, ease: SMOOTH }),
    block("b2", { target: "p", prop: "rotation", to: -120, t0: 0.5, t1: 2 }),
  ),
  gradients: sceneOf(
    SCENE,
    rect("g", {
      w: 140,
      fills: [
        {
          kind: "linear",
          from: [0, 0],
          to: [1, 1],
          stops: [
            { at: 0, color: "#6366F1" },
            { at: 1, color: "#EC489900" },
          ],
        },
      ],
    }),
    rect("c", {
      x: 190,
      w: 100,
      h: 100,
      fills: [
        {
          kind: "radial",
          center: [0.5, 0.5],
          radius: 0.5,
          stops: [
            { at: 0, color: "#FDE047" },
            { at: 1, color: "#0EA5E9" },
          ],
        },
      ],
    }),
    block("b1", { target: "c", prop: "y", to: 70, t0: 0, t1: 1.2 }),
  ),
  text: sceneOf(
    SCENE,
    [
      "text",
      "t1",
      {
        x: 20,
        y: 30,
        content: "Ship it today",
        size: 32,
        weight: 700,
        fills: solid("#F8FAFC"),
        runs: [{ start: 8, end: 13, color: "#38BDF8" }],
      },
    ],
    [
      "text",
      "t2",
      {
        x: 20,
        y: 100,
        content: "klein --export lottie",
        font: "Commit Mono",
        size: 16,
        fills: solid("#A3E635"),
      },
    ],
    block("b1", { target: "t1", prop: "opacity", from: 0, to: 1, t0: 0, t1: 0.8 }),
    block("b2", {
      target: "t2",
      prop: "x",
      from: -200,
      to: 20,
      t0: 0.4,
      t1: 1.4,
      ease: { spring: { bounce: 0.2 } },
    }),
  ),
  clip: sceneOf(
    SCENE,
    [
      "frame",
      "f",
      { x: 40, y: 30, w: 240, h: 120, radius: 16, clip: true, fills: solid("#1F2937") },
      [
        rect("in", { x: 20, y: 30, w: 80, h: 60, fills: solid("#F472B6") }),
        [
          "frame",
          "row",
          { x: 0, y: 90, w: "hug", h: 24, layout: "row", gap: 6, fills: [] },
          [0, 1, 2].map((i): T => ["rect", `c${i}`, { w: 30, h: 24, fills: solid("#A78BFA") }]),
        ],
      ],
    ],
    block("b1", { target: "in", prop: "x", to: 200, t0: 0, t1: 1.6, ease: SMOOTH }),
    block("b2", { target: "c0", prop: "w", to: 90, t0: 0.2, t1: 1.2 }),
  ),
};
