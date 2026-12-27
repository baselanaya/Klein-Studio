import { readFileSync } from "node:fs";
import { applyBatch, type Op } from "../src/apply.ts";
import { parse } from "../src/codec.ts";
import { evaluate } from "../src/evaluate.ts";
import { lint } from "../src/lint.ts";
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

/** Where a point lands in the picture: -1 to 1 across and up when it is in frame (16:9, the camera's fov, roll 0). */
const project = (
  cam: { position: readonly number[]; lookAt: readonly number[]; fov: number },
  p: number[],
) => {
  const sub = (a: readonly number[], b: readonly number[]) => a.map((v, i) => v - (b[i] as number));
  const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * (b[i] as number), 0);
  const norm = (a: number[]) => a.map((v) => v / Math.hypot(...a));
  const cross = ([a = 0, b = 0, c = 0]: number[], [d = 0, e = 0, f = 0]: number[]) => [
    b * f - c * e,
    c * d - a * f,
    a * e - b * d,
  ];
  const forward = norm(sub(cam.lookAt, cam.position));
  const right = norm(cross(forward, [0, 1, 0]));
  const up = cross(right, forward);
  const d = sub(p, cam.position);
  const half = Math.tan((cam.fov * Math.PI) / 360);
  return [dot(d, right) / (dot(d, forward) * half * (16 / 9)), dot(d, up) / (dot(d, forward) * half)];
};

test("an orbit from hero-left to hero-right keeps the phone in frame at every one of 60 times; a straight move does not", () => {
  const { doc, scene, cam, phone } = built();
  const stage = evaluate(doc, scene, 0, fakeEnv).stage;
  if (!stage) throw new Error("no stage");
  const [left, right] = (["hero-left", "hero-right"] as const).map((v) =>
    suggestCamera(stage, phone, v, 0.9),
  );
  const { body } = deviceSize("phone", 390 / 844);
  const corners = [-1, 1].flatMap((x) =>
    [-1, 1].flatMap((y) => [-1, 1].map((z) => [(x * body[0]) / 2, (y * body[1]) / 2, (z * body[2]) / 2])),
  );
  const framed = (way: Record<string, unknown>) => {
    const moved = apply(
      [
        { op: "set", id: cam, props: { ...left } },
        {
          op: "create",
          kind: "block",
          at: { parent: scene },
          props: { target: cam, prop: "position", to: right?.position, t0: 0, t1: 1, ...way },
        },
      ],
      doc,
    ).doc;
    return Array.from({ length: 60 }, (_, i) => {
      const c = evaluate(moved, scene, i / 59, fakeEnv).stage?.camera;
      if (!c) throw new Error("no camera");
      return corners.every((p) => project(c, p).every((v) => Math.abs(v) <= 1));
    });
  };
  expect(framed({ orbit: { around: left?.lookAt } }).every(Boolean)).toBe(true);
  expect(framed({}).every(Boolean)).toBe(false);
});

test("through-points: the camera passes each one, and starts and ends where the block says", () => {
  const { doc, scene, cam } = built();
  const moved = apply(
    [
      {
        op: "create",
        kind: "block",
        at: { parent: scene },
        props: {
          target: cam,
          prop: "position",
          from: [0, 0, 50],
          through: [
            [30, 10, 40],
            [0, 20, 30],
          ],
          to: [-30, 10, 40],
          t0: 0,
          t1: 3,
          ease: "linear",
        },
      },
      { op: "set", id: cam, props: { roll: 12 } },
    ],
    doc,
  ).doc;
  const at = (t: number) => evaluate(moved, scene, t, fakeEnv).stage?.camera;
  for (const [t, p] of [
    [0, [0, 0, 50]],
    [1, [30, 10, 40]],
    [2, [0, 20, 30]],
    [3, [-30, 10, 40]],
  ] as const)
    for (const [k, v] of (at(t)?.position ?? []).entries()) expect(v).toBeCloseTo(p[k] as number);
  expect(at(0)?.roll).toBe(12);
  expect(
    codes([
      ...STAGE,
      {
        op: "create",
        kind: "block",
        at: { parent: "$scene" as Id },
        props: { target: "$cam", prop: "fov", to: 40, through: [[1, 2, 3]] },
      },
    ]),
  ).toEqual([["bad-value", "props.through"]]);
});

test("check: a device slipping off the picture's edge for a while is named with when; whole or close up is not", () => {
  const { doc, scene, cam, phone } = built();
  const framing = (d: Doc) => lint(d, scene, fakeEnv, { advisory: true }).filter((i) => i.code === "framing");
  // a phone at 50 cm, face on: whole in the picture
  expect(framing(doc)).toEqual([]);
  // the camera pans right over 2 s and stays: the phone is left half out past the left edge
  const panned = apply(
    [
      {
        op: "create",
        kind: "block",
        at: { parent: scene },
        props: { target: cam, prop: "lookAt", from: [0, 0, 0], to: [28, 0, 0], t0: 0, t1: 2 },
      },
    ],
    doc,
  ).doc;
  const [cut] = framing(panned);
  expect(cut?.id).toBe(phone);
  expect(cut?.message).toMatch(/out of the picture at 2–5 s/);
  // so close that the phone is taller than the picture: a close-up, meant
  const close = apply([{ op: "set", id: cam, props: { position: [0, 0, 12] } }], doc).doc;
  expect(framing(close)).toEqual([]);
});
