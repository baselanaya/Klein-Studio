import type { Id } from "@klein/core";
import { sceneOf, type T } from "../../core/test/env.ts";
import { sceneLottie } from "../src/lottie.ts";
import { drawing } from "../src/still.ts";

type Layer = {
  nm: string;
  ks: { o: { a: number; k: unknown } };
  shapes: { it: { ty: string; c: { k: unknown } }[] }[];
};
const solid = (color: string) => [{ kind: "solid", color }];
const layerOf = async (name: string, props: Record<string, unknown>, ...top: T[]) => {
  const doc = sceneOf(props, ...top);
  const { json, warnings } = await sceneLottie(doc, "s1" as Id, await drawing("/nonexistent", doc));
  const layer = (json.layers as Layer[]).find((l) => l.nm === name);
  if (!layer) throw new Error(`no layer ${name}`);
  return { layer, warnings };
};

test("a layer whose shape changes during the scene stays drawn, as the warning says", async () => {
  const { layer, warnings } = await layerOf(
    "box",
    { w: 200, h: 200, duration: 1, fps: 10 },
    [
      "rect",
      "box",
      { x: 10, y: 10, w: 100, h: 100, fills: solid("#FF0000"), strokes: solid("#000000"), strokeWidth: 0 },
    ],
    ["block", "b1", { target: "box", prop: "strokeWidth", to: 4, t0: 0, t1: 1 }],
  );
  expect(warnings.some((w) => w.includes("a change of shape over time"))).toBe(true);
  expect(layer.ks.o).toMatchObject({ a: 0, k: 100 });
});
