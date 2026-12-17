import { readFileSync } from "node:fs";
import { applyBatch, type Op } from "../src/apply.ts";
import { parse } from "../src/codec.ts";
import { evaluate } from "../src/evaluate.ts";
import { deviceSize, suggestCamera } from "../src/stage.ts";
import type { Doc, Id } from "../src/types.ts";
import { fakeEnv } from "./env.ts";

const id = (s: string) => s as Id;
const mint = () => {
  let n = 0;
  return () => `t${++n}` as Id;
};
const hello = (): Doc => {
  const r = parse(JSON.parse(readFileSync("fixtures/hello.klein", "utf8")));
  if (!r.ok) throw new Error("fixture does not parse");
  return r.doc;
};
const apply = (ops: Op[], doc = hello()) => {
  const r = applyBatch(doc, ops, mint());
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  return r;
};
const codes = (ops: Op[], doc = hello()) => {
  const r = applyBatch(doc, ops, mint());
  return r.ok ? [] : r.problems.map((p) => [p.code, p.path]);
};
/** A scene with a stage, a camera and a phone whose screen is the page's frame n_home. */
const STAGE: Op[] = [
  { op: "create", ref: "$scene", kind: "scene", at: { parent: id("doc") } },
  { op: "create", ref: "$stage", kind: "stage", at: { parent: "$scene" as Id } },
  {
    op: "create",
    ref: "$cam",
    kind: "camera",
    at: { parent: "$stage" as Id },
    props: { position: [0, 0, 50] },
  },
  {
    op: "create",
    ref: "$phone",
    kind: "device",
    at: { parent: "$stage" as Id },
    props: { model: "phone", screen: "n_home" },
  },
];
const built = () => {
  const r = apply(STAGE);
  const ref = (k: string) => r.refs[k as `$${string}`] as Id;
  return { doc: r.doc, scene: ref("$scene"), cam: ref("$cam"), phone: ref("$phone") };
};

test("a scene with a stage evaluates to its camera and devices; stage kinds draw no 2D layer", () => {
  const { doc, scene, phone } = built();
  const s = evaluate(doc, scene, 0, fakeEnv);
  expect(s.layers).toEqual([]);
  expect(s.stage).toMatchObject({
    environment: "studio",
    camera: { position: [0, 0, 50], lookAt: [0, 0, 0], fov: 30 },
    devices: [{ addr: phone, model: "phone", finish: "graphite", position: [0, 0, 0], rotation: [0, 0, 0] }],
  });
  expect(s.stage?.devices[0]?.screen?.layers[0]?.source).toBe("n_home");
});

test("a block on the camera's position moves it at t", () => {
  const { doc, scene, cam } = built();
  const moved = apply(
    [
      {
        op: "create",
        kind: "block",
        at: { parent: scene },
        props: { target: cam, prop: "position", from: [0, 0, 50], to: [20, 10, 30], t0: 0, t1: 1 },
      },
    ],
    doc,
  ).doc;
  expect(evaluate(moved, scene, 1, fakeEnv).stage?.camera.position).toEqual([20, 10, 30]);
  expect(evaluate(moved, scene, 0.5, fakeEnv).stage?.camera.position).toEqual([10, 5, 40]);
});

test("a frame on a page is the same screen at every time: nothing to upload again", () => {
  const { doc, scene } = built();
  const a = evaluate(doc, scene, 0, fakeEnv).stage?.devices[0]?.screen;
  const b = evaluate(doc, scene, 0.7, fakeEnv).stage?.devices[0]?.screen;
  expect(a).toBeTruthy();
  expect(a).toBe(b);
});

test("a screen that is gone is blank, not an error", () => {
  const { doc, scene } = built();
  const gone = apply([{ op: "delete", id: id("n_home") }], doc).doc;
  expect(evaluate(gone, scene, 0, fakeEnv).stage?.devices[0]?.screen).toBeNull();
});

test("screen takes a $ref and must name a frame", () => {
  const r = apply([
    { op: "create", ref: "$f", kind: "frame", at: { parent: id("p1") }, props: { w: 300, h: 600 } },
    ...STAGE.slice(0, 2),
    { op: "create", ref: "$d", kind: "device", at: { parent: "$stage" as Id }, props: { screen: "$f" } },
  ]);
  expect(r.doc.nodes.get(r.refs.$d as Id)?.props.screen).toBe(r.refs.$f);
  const other = [...hello().nodes.values()].find((n) => n.kind === "rect" || n.kind === "text");
  expect(
    codes([
      ...STAGE.slice(0, 2),
      { op: "create", kind: "device", at: { parent: "$stage" as Id }, props: { screen: other?.id } },
    ]),
  ).toEqual([["bad-value", "props.screen"]]);
});

test("stage kinds go only where they belong", () => {
  expect(codes([{ op: "create", kind: "stage", at: { parent: id("p1") } }])).toEqual([
    ["bad-parent", "at.parent"],
  ]);
});

test("devices are sized in centimetres around their screen", () => {
  expect(deviceSize("phone", 390 / 844).body[1]).toBeCloseTo(15, 5);
  expect(deviceSize("phone", 0.6).body[1]).toBeCloseTo(15, 5);
  expect(deviceSize("laptop", 1440 / 900).screen.w).toBeCloseTo(30, 5);
  const tablet = deviceSize("tablet", 0.75);
  expect(Math.max(tablet.body[0], tablet.body[1])).toBeGreaterThan(20);
  const phone = deviceSize("phone", 0.5);
  expect(phone.screen.w / phone.screen.h).toBeCloseTo(0.5, 5);
});

test("suggestCamera frames a device as asked", () => {
  const { doc, scene, phone } = built();
  const stage = evaluate(doc, scene, 0, fakeEnv).stage;
  if (!stage) throw new Error("no stage");
  const front = suggestCamera(stage, phone, "front", 0.8);
  expect(front.lookAt[0]).toBeCloseTo(0, 5);
  expect(front.position[0]).toBeCloseTo(0, 5);
  // the phone's 15 cm is about 80% of what the camera sees at that distance
  const d = front.position[2] - front.lookAt[2];
  const seen = 2 * d * Math.tan(((front.fov / 2) * Math.PI) / 180);
  expect(15 / seen).toBeGreaterThan(0.7);
  expect(15 / seen).toBeLessThan(0.85);
  const hero = suggestCamera(stage, phone, "hero-left", 0.8);
  const yaw =
    (Math.atan2(hero.position[0] - hero.lookAt[0], hero.position[2] - hero.lookAt[2]) * 180) / Math.PI;
  expect(yaw).toBeCloseTo(-30, 0);
  for (const view of ["top-down", "close-up", "hero-right"] as const)
    expect(
      Object.values(suggestCamera(stage, null, view, 0.8))
        .flat()
        .every(Number.isFinite),
    ).toBe(true);
});
