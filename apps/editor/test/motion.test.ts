import { readFileSync } from "node:fs";
import {
  type Doc,
  type Id,
  type Node,
  type Op,
  openSession,
  parse,
  sampleScene,
  snapTime,
  staggerOps,
  tracksOf,
} from "@klein/core";
import {
  minorTicks,
  recordOps,
  restOps,
  retime,
  splitLinesOps,
  timelineGroups,
  timelineRows,
} from "../src/motion.ts";

const base = ((): Doc => {
  const r = parse(JSON.parse(readFileSync("fixtures/hello.klein", "utf8")));
  if (!r.ok) throw new Error("fixture");
  return r.doc;
})();
/** A scene `$s` with a title and a list of two rows, plus whatever blocks are asked for. */
const make = (...blocks: Record<string, unknown>[]) => {
  const session = openSession(base);
  const ops: Op[] = [
    {
      op: "create",
      ref: "$s",
      kind: "scene",
      name: "Launch",
      at: { parent: "doc" as Id },
      props: { duration: 2, fps: 50 },
    },
    {
      op: "create",
      ref: "$title",
      kind: "text",
      name: "Title",
      at: { parent: "$s" },
      props: { content: "Hi" },
    },
    {
      op: "create",
      ref: "$list",
      kind: "frame",
      name: "List",
      at: { parent: "$s" },
      props: { layout: "column" },
    },
    { op: "create", ref: "$one", kind: "rect", name: "One", at: { parent: "$list" } },
    { op: "create", ref: "$two", kind: "rect", name: "Two", at: { parent: "$list" } },
    ...blocks.map(
      (props, i): Op => ({ op: "create", ref: `$b${i}`, kind: "block", at: { parent: "$s" }, props }),
    ),
  ];
  const r = session.apply({ actor: { kind: "user", id: "me" }, label: "make", ops });
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  const refs = r.refs as Record<string, Id>;
  /** Applies more ops as the person would, and gives the document after. */
  const then = (more: Op[]) => {
    const next = session.apply({ actor: { kind: "user", id: "me" }, label: "then", ops: more });
    if (!next.ok) throw new Error(JSON.stringify(next.problems));
    return session.doc;
  };
  return { doc: session.doc, refs, then };
};
/** What the scene shows for a layer's property at t. */
const shown = (doc: Doc, scene: Id, id: Id, prop: string, t: number) =>
  ((sampleScene(doc, scene, t).doc.nodes.get(id) as Node).props as Record<string, unknown>)[prop];
const scene = { duration: 2, fps: 50 };

test("rows: one per layer and property, layers in the order of the layer list, however the blocks are ordered", () => {
  const { doc, refs } = make(
    { target: "$two", prop: "opacity", from: 0, to: 1, t0: 0.2, t1: 0.7 },
    { target: "$title", prop: "y", from: 24, to: 0, t0: 0.5, t1: 1 },
    { target: "$title", prop: "opacity", from: 0, to: 1, t0: 0, t1: 0.5 },
    { target: "$one", prop: "opacity", from: 0, to: 1, t0: 0, t1: 0.5 },
    { target: "$title", prop: "y", to: 10, t0: 0, t1: 0.4 },
  );
  const rows = timelineRows(doc, refs.$s as Id);
  expect(rows.map((r) => [r.name, r.label, r.blocks.map((b) => b.id)])).toEqual([
    ["Title", "position y", [refs.$b4, refs.$b1]], // by start
    ["Title", "opacity", [refs.$b2]],
    ["One", "opacity", [refs.$b3]],
    ["Two", "opacity", [refs.$b0]],
  ]);
  expect(rows[0]).toMatchObject({ target: refs.$title, prop: "y" });
  expect(timelineRows(doc, "p1" as Id)).toEqual([]); // a page has no timeline
});

test("timelineGroups names a layer once and keeps its properties under it, in order", () => {
  const row = (target: string, prop: string, name = target) => ({
    target: target as Id,
    name,
    prop,
    label: prop,
    blocks: [],
  });
  const groups = timelineGroups([row("a", "opacity"), row("a", "y"), row("b", "opacity")]);
  expect(groups.map((g) => [g.name, g.rows.map((r) => r.prop)])).toEqual([
    ["a", ["opacity", "y"]],
    ["b", ["opacity"]],
  ]);
  // a track whose layer has gone still has a row to delete its blocks from
  expect(timelineGroups([row("gone", "x", "")])).toMatchObject([{ name: "", rows: [{ prop: "x" }] }]);
  expect(timelineGroups([])).toEqual([]);
});

test("minorTicks divides a ruler step into round amounts", () => {
  expect([0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 60, 300].map(minorTicks)).toEqual([5, 5, 5, 5, 4, 5, 5, 3, 4, 3]);
});

test("snapTime lands on the scene's frames", () => {
  expect(snapTime(0.333, 60)).toBe(20 / 60);
  expect(snapTime(0.26, 50)).toBe(0.26);
  expect(snapTime(-0.2, 50)).toBe(-0.2);
});

describe("retime", () => {
  const { doc, refs } = make({ target: "$title", prop: "opacity", from: 0, to: 1, t0: 0.5, t1: 1 });
  const block = doc.nodes.get(refs.$b0 as Id) as Node;
  const set = (how: "move" | "start" | "end", dt: number) =>
    (retime(block, how, dt, scene)[0] as { props?: unknown } | undefined)?.props;

  test("moving keeps the length and stays inside the scene", () => {
    expect(set("move", 0.24)).toEqual({ t0: 0.74, t1: 1.24 });
    expect(set("move", 5)).toEqual({ t0: 1.5, t1: 2 });
    expect(set("move", -5)).toEqual({ t0: 0, t1: 0.5 });
    expect(set("move", 0.013)).toEqual({ t0: 0.52, t1: 1.02 }); // to the nearest frame of 50
  });
  test("trimming an end leaves the other alone and never makes it shorter than a frame", () => {
    expect(set("start", -0.24)).toEqual({ t0: 0.26 });
    expect(set("start", 5)).toEqual({ t0: 0.98 });
    expect(set("start", -5)).toEqual({ t0: 0 });
    expect(set("end", 0.5)).toEqual({ t1: 1.5 });
    expect(set("end", 5)).toEqual({ t1: 2 });
    expect(set("end", -5)).toEqual({ t1: 0.52 });
  });
  test("nothing to do is no op at all", () => {
    expect(retime(block, "move", 0.004, scene)).toEqual([]);
    expect(retime(block, "end", 0, scene)).toEqual([]);
  });
});

test("restOps: with Record off, a drag from what the scene shows moves the rest value by the same distance", () => {
  const { doc, refs, then } = make({ target: "$title", prop: "x", to: 500, t0: 0, t1: 1 });
  const [s, title] = [refs.$s as Id, refs.$title as Id];
  expect(shown(doc, s, title, "x", 1.5)).toBe(500);
  // the canvas took hold of the title at 500 and dragged it 10 right and 7 down
  const ops = restOps(doc, s, 1.5, [{ op: "set", id: title, props: { x: 510, y: 7 } }]);
  expect(ops).toEqual([{ op: "set", id: title, props: { x: 10, y: 7 } }]);
  const after = then(ops);
  expect(shown(after, s, title, "x", 0)).toBe(10);
  expect(shown(after, s, title, "x", 1.5)).toBe(500);
});

describe("recordOps: a change at the playhead becomes a pose there", () => {
  const moveTo = (id: Id, x: number): Op[] => [{ op: "set", id, props: { x } }];

  test("the first pose away from the start is a block from the start to the playhead; the rest value stays", () => {
    const { doc, refs, then } = make();
    const ops = recordOps(doc, refs.$s as Id, 0.5, moveTo(refs.$title as Id, 200));
    expect(ops).toEqual([
      {
        op: "create",
        ref: "$pose0",
        kind: "block",
        name: "Pose",
        at: { parent: refs.$s },
        props: { target: refs.$title, prop: "x", to: 200, t0: 0, t1: 0.5, ease: { spring: { bounce: 0 } } },
      },
    ]);
    const after = then(ops);
    expect(((after.nodes.get(refs.$title as Id) as Node).props as { x?: number }).x ?? 0).toBe(0);
    expect(shown(after, refs.$s as Id, refs.$title as Id, "x", 0)).toBe(0);
    expect(shown(after, refs.$s as Id, refs.$title as Id, "x", 0.5)).toBe(200);
  });
  test("a camera's position, a list of numbers, is posed like a number: two poses are a two-shot move", () => {
    const { refs, then } = make();
    const staged = then([
      { op: "create", ref: "$stage", kind: "stage", at: { parent: refs.$s as Id } },
      { op: "create", ref: "$cam", kind: "camera", at: { parent: "$stage" } },
    ]);
    const cam = [...staged.nodes.values()].find((n) => n.kind === "camera")?.id as Id;
    const ops = recordOps(staged, refs.$s as Id, 1, [
      { op: "set", id: cam, props: { position: [10, 0, 40] } },
    ]);
    expect(ops).toMatchObject([
      { op: "create", kind: "block", props: { target: cam, prop: "position", to: [10, 0, 40], t1: 1 } },
    ]);
    const after = then(ops);
    expect(shown(after, refs.$s as Id, cam, "position", 1)).toEqual([10, 0, 40]);
  });
  test("at the start with nothing animated it is the rest value, as if not recording", () => {
    const { doc, refs } = make();
    const ops = moveTo(refs.$title as Id, 200);
    expect(recordOps(doc, refs.$s as Id, 0, ops)).toEqual(ops);
  });
  test("the next pose runs from the end of the last one", () => {
    const { doc, refs } = make({ target: "$title", prop: "x", to: 200, t0: 0, t1: 0.5 });
    const [op] = recordOps(doc, refs.$s as Id, 1.2, moveTo(refs.$title as Id, 50));
    expect(op).toMatchObject({ op: "create", props: { to: 50, t0: 0.5, t1: 1.2 } });
  });
  test("where a block ends, the pose is that block's end", () => {
    const { doc, refs } = make({ target: "$title", prop: "x", to: 200, t0: 0, t1: 0.5 });
    expect(recordOps(doc, refs.$s as Id, 0.5, moveTo(refs.$title as Id, 80))).toEqual([
      { op: "set", id: refs.$b0, props: { to: 80 } },
    ]);
  });
  test("where a block starts, the pose is what it starts from", () => {
    const { doc, refs } = make({ target: "$title", prop: "x", to: 200, t0: 0.5, t1: 1 });
    expect(recordOps(doc, refs.$s as Id, 0.5, moveTo(refs.$title as Id, 80))).toEqual([
      { op: "set", id: refs.$b0, props: { from: 80 } },
    ]);
    // and before a first block that says where it starts, that is what shows, so that is what changes
    const explicit = make({ target: "$title", prop: "x", from: 10, to: 200, t0: 0.5, t1: 1 });
    expect(
      recordOps(explicit.doc, explicit.refs.$s as Id, 0.2, moveTo(explicit.refs.$title as Id, 80)),
    ).toEqual([{ op: "set", id: explicit.refs.$b0, props: { from: 80 } }]);
  });
  test("inside a block the pose splits it: it arrives at the pose, then goes on to where it was going", () => {
    const { doc, refs, then } = make({ target: "$title", prop: "x", to: 200, t0: 0, t1: 1, ease: "linear" });
    const ops = recordOps(doc, refs.$s as Id, 0.4, moveTo(refs.$title as Id, 20));
    expect(ops).toEqual([
      { op: "set", id: refs.$b0, props: { to: 20, t1: 0.4 } },
      {
        op: "create",
        ref: "$pose0",
        kind: "block",
        name: "Move",
        at: { parent: refs.$s },
        props: { target: refs.$title, prop: "x", to: 200, t0: 0.4, t1: 1, ease: "linear" },
      },
    ]);
    const after = then(ops);
    expect(shown(after, refs.$s as Id, refs.$title as Id, "x", 0.4)).toBe(20);
    expect(shown(after, refs.$s as Id, refs.$title as Id, "x", 1)).toBe(200);
  });
  test("only what can move is recorded: words, names and other pages go through as they are", () => {
    const { doc, refs } = make();
    const ops: Op[] = [
      { op: "set", id: refs.$title as Id, name: "Headline", props: { content: "Hello", opacity: 0.5 } },
      { op: "set", id: "p1" as Id, props: { name: "x" } as never },
      { op: "delete", id: refs.$one as Id },
    ];
    const out = recordOps(doc, refs.$s as Id, 1, ops);
    expect(out[0]).toEqual({ op: "set", id: refs.$title, name: "Headline", props: { content: "Hello" } });
    expect(out[1]).toMatchObject({ op: "create", kind: "block", props: { prop: "opacity", to: 0.5 } });
    expect(out.slice(2)).toEqual(ops.slice(1));
  });
});

test("staggerOps: each layer fades in and rises to its place, one after another", () => {
  const { doc, refs, then } = make();
  const scene = refs.$s as Id;
  const ops = staggerOps(doc, scene, [refs.$one as Id, refs.$two as Id], 0.2);
  expect(ops).toHaveLength(4);
  const after = then(ops);
  expect(tracksOf(after, scene).map((t) => [t.target, t.prop, t.blocks[0]?.props.t0])).toEqual([
    [refs.$one, "opacity", 0.2],
    [refs.$one, "y", 0.2],
    [refs.$two, "opacity", 0.26],
    [refs.$two, "y", 0.26],
  ]);
  expect(shown(after, scene, refs.$one as Id, "opacity", 0)).toBe(0); // hidden before its turn
  expect(shown(after, scene, refs.$two as Id, "opacity", 0.23)).toBe(0);
  expect(shown(after, scene, refs.$two as Id, "y", 0.26)).toBe(24);
  expect(shown(after, scene, refs.$two as Id, "opacity", 0.76)).toBe(1);
  expect(shown(after, scene, refs.$two as Id, "y", 0.76)).toBe(0);
});

test("splitLinesOps: a text of several lines becomes a column of one-line texts that look the same", () => {
  const { doc, refs, then } = make();
  expect(splitLinesOps(doc, refs.$title as Id)).toBeNull(); // one line: nothing to split
  const two = then([
    { op: "set", id: refs.$title as Id, props: { content: "Fast\nQuiet\nYours", x: 40, y: 60, size: 48 } },
  ]);
  const split = splitLinesOps(two, refs.$title as Id);
  expect(split?.lines).toEqual(["$line0", "$line1", "$line2"]);
  const after = then([...(split?.ops ?? []), ...staggerOps(two, refs.$s as Id, split?.lines ?? [], 0)]);
  expect(after.nodes.has(refs.$title as Id)).toBe(false);
  const frame = [...after.nodes.values()].find((n) => n.kind === "frame" && n.name === "Title");
  expect(frame?.props).toMatchObject({ x: 40, y: 60, layout: "column", fills: [] });
  const lines = [...after.nodes.values()].filter((n) => n.parent === frame?.id);
  expect(
    lines.map((n) => [n.kind, (n.props as { content: string }).content, (n.props as { size: number }).size]),
  ).toEqual([
    ["text", "Fast", 48],
    ["text", "Quiet", 48],
    ["text", "Yours", 48],
  ]);
  expect(tracksOf(after, refs.$s as Id)).toHaveLength(6);
});
