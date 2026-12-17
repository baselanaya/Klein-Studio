import { readFileSync } from "node:fs";
import { type Doc, type Id, type Node, type Op, openSession, parse } from "@klein/core";
import { retime, snapTime, timelineRows } from "../src/motion.ts";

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
  return { doc: session.doc, refs: r.refs as Record<string, Id> };
};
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
