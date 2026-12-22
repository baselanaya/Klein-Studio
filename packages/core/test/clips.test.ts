import { readFileSync } from "node:fs";
import { applyBatch } from "../src/apply.ts";
import { parse } from "../src/codec.ts";
import { evaluate } from "../src/evaluate.ts";
import type { Doc, Id } from "../src/types.ts";
import { fakeEnv, HASH } from "./env.ts";

let n = 0;
const mint = () => `c${++n}` as Id;
const sceneWith = (clip: Record<string, unknown>) => {
  const r0 = parse(JSON.parse(readFileSync("fixtures/hello.klein", "utf8")));
  if (!r0.ok) throw new Error("fixture does not parse");
  const r = applyBatch(
    r0.doc as Doc,
    [
      {
        op: "create",
        ref: "$s",
        kind: "scene",
        at: { parent: "doc" as Id },
        props: { w: 320, h: 180, duration: 4, fps: 30 },
      },
      {
        op: "create",
        ref: "$v",
        kind: "video",
        at: { parent: "$s" },
        props: { w: 320, h: 180, ...("asset" in clip ? {} : { asset: HASH }), ...clip },
      },
    ],
    mint,
  );
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  return { doc: r.doc, scene: r.refs.$s as Id };
};
/** The image a clip paints at t: `<hash>@<seconds into its file>`, or null when it shows nothing. */
const shown = (clip: Record<string, unknown>, t: number) => {
  const { doc, scene } = sceneWith(clip);
  const fill = evaluate(doc, scene, t, fakeEnv).layers[0]?.style.fills[0];
  return fill?.kind === "image" ? fill.asset : null;
};

test("a clip shows its file from in, from its start in the scene, until out", () => {
  const clip = { start: 1, in: 2, out: 3.5 };
  expect(shown(clip, 0.99)).toBeNull();
  expect(shown(clip, 1)).toBe(`${HASH}@2`);
  expect(shown(clip, 1 + 1 / 30)).toBe(`${HASH}@2.033333`);
  expect(shown(clip, 2.49)).toBe(`${HASH}@3.49`);
  expect(shown(clip, 2.5)).toBeNull(); // in + 1.5 s is out
  expect(shown({}, 3)).toBe(`${HASH}@3`); // without out, to the end of the scene
});

test("a clip is a scene's child only, and draws nothing without a file", () => {
  expect(shown({ asset: null }, 1)).toBeNull();
  const r0 = parse(JSON.parse(readFileSync("fixtures/hello.klein", "utf8")));
  if (!r0.ok) throw new Error("fixture does not parse");
  const onPage = applyBatch(
    r0.doc,
    [{ op: "create", kind: "video", at: { parent: "p1" as Id }, props: {} }],
    mint,
  );
  expect(onPage.ok ? [] : onPage.problems.map((p) => p.code)).not.toEqual([]);
});
