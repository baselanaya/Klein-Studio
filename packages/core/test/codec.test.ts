import { readFileSync } from "node:fs";
import { emptyDoc, parse, serialize } from "../src/codec.ts";
import { childrenOf } from "../src/index-derived.ts";
import type { Id } from "../src/types.ts";

const text = readFileSync("fixtures/hello.klein", "utf8");
// biome-ignore lint/suspicious/noExplicitAny: tests break the file on purpose
const raw = (): any => JSON.parse(text);
const problemsOf = (json: unknown) => {
  const r = parse(json);
  return r.ok ? [] : r.problems;
};

test("round trip is byte-stable", () => {
  const r = parse(JSON.parse(text));
  expect(r.ok).toBe(true);
  if (r.ok) expect(serialize(r.doc)).toBe(text);
});

test("version 1 and 2 files read unchanged as version 3 (M12 and M13 migrations)", () => {
  // hello.klein as version 1 or 2 comes back byte for byte but the version; the eval's samples were written by M9
  for (const old of [1, 2]) {
    const r = parse(JSON.parse(text.replace('"version":3,', `"version":${old},`)));
    expect(r.ok && serialize(r.doc)).toBe(text);
  }
  const files = ["run1-landing", "run2-app", "run3-launch", "run4-system"].map(
    (f) => `docs/evaluation/samples/${f}.klein`,
  );
  for (const f of files) {
    const json = JSON.parse(readFileSync(f, "utf8"));
    expect(json.version, f).toBe(1);
    const r = parse(json);
    expect(r.ok, f).toBe(true);
    if (!r.ok) continue;
    expect(r.doc.version).toBe(3);
    expect(r.doc.nodes.size).toBe(json.nodes.length);
    for (const n of json.nodes) expect(r.doc.nodes.get(n.id)?.props, `${f} ${n.id}`).toEqual(n.props);
  }
  const newer = { ...raw(), version: 4 };
  expect(problemsOf(newer)[0]?.message).toMatch(/version 4.*up to version 3/);
});

test("one node per line, tree order", () => {
  const lines = serialize(emptyDoc("A")).trimEnd().split("\n");
  expect(lines).toHaveLength(5); // header, "nodes":[ , doc, p1, ]}
  expect(lines[2]!.startsWith('{"id":"doc"')).toBe(true);
  expect(lines[3]!.startsWith(',{"id":"p1"')).toBe(true);
  expect(parse(JSON.parse(serialize(emptyDoc("A")))).ok).toBe(true);
});

test("output is canonical whatever order the file was in", () => {
  const j = raw();
  j.nodes.reverse();
  j.nodes[0].props = { fills: [{ color: "#ff00aa", kind: "solid" }], x: 1 };
  const r = parse(j);
  if (!r.ok) throw new Error("parse failed");
  const out = serialize(r.doc);
  expect(out.split("\n")[6]).toBe(
    ',{"id":"n_card","kind":"rect","name":"Card","parent":"n_home","order":"a1","props":{"fills":[{"color":"#FF00AA","kind":"solid"}],"x":1}}',
  );
  const again = parse(JSON.parse(out));
  expect(again.ok && serialize(again.doc)).toBe(out);
});

test("children are sorted by order, then id", () => {
  const j = raw();
  j.nodes[3].order = "a1"; // n_title now ties with n_card
  const r = parse(j);
  if (!r.ok) throw new Error("parse failed");
  expect(childrenOf(r.doc, "n_home" as Id).map((n) => n.id)).toEqual(["n_card", "n_title"]);
  expect(childrenOf(r.doc, "n_card" as Id)).toEqual([]);
});

test("duplicate id is reported", () => {
  const j = raw();
  j.nodes.push({ ...j.nodes[2] });
  const problems = problemsOf(j);
  expect(problems).toHaveLength(1);
  expect(problems[0]).toMatchObject({ opIndex: -1, code: "bad-file", path: "nodes[5].id" });
});

test("missing parent, bad child kind, cycle are reported", () => {
  const cases: [(j: ReturnType<typeof raw>) => void, string, string][] = [
    [(j) => (j.nodes[3].parent = "nope"), "bad-parent", "nodes[3].parent"],
    [
      (j) => ([j.nodes[2].parent, j.nodes[3].parent] = ["n_title", "n_home"]),
      "bad-parent",
      "nodes[2].parent",
    ],
    [(j) => (j.nodes[1].parent = "n_title"), "bad-parent", "nodes[1].parent"], // page under text
    [
      (j) => ([j.nodes[2].kind, j.nodes[2].props, j.nodes[2].parent] = ["frame", {}, "n_home"]),
      "cycle",
      "nodes[2].parent",
    ],
    [(j) => (j.nodes[4].parent = null), "bad-parent", "nodes[4].parent"], // a second root
    [(j) => (j.root = "p1"), "bad-file", "root"],
    [(j) => (j.root = "nope"), "bad-file", "root"],
  ];
  for (const [mutate, code, path] of cases) {
    const j = raw();
    mutate(j);
    expect(problemsOf(j)).toContainEqual(expect.objectContaining({ code, path }));
  }
});

test("a frame that is its own ancestor is a cycle, not a hang", () => {
  const j = raw();
  j.nodes.push({ id: "f1", kind: "frame", name: "", parent: "f2", order: "a0", props: {} });
  j.nodes.push({ id: "f2", kind: "frame", name: "", parent: "f1", order: "a0", props: {} });
  expect(problemsOf(j).map((p) => p.code)).toEqual(["cycle", "cycle"]);
});

test("newer version and non-objects are rejected, all problems listed", () => {
  const newer = problemsOf({ format: "klein", version: 99, root: "doc", nodes: [] });
  expect(newer).toHaveLength(1);
  expect(newer[0]).toMatchObject({ code: "bad-file", path: "version" });
  for (const bad of [
    "nope",
    null,
    [],
    1,
    { format: "figma", version: 1, root: "doc", nodes: [] },
    { format: "klein", version: 0, root: "doc", nodes: [] },
    { format: "klein", version: 1, root: "doc", nodes: {} },
  ])
    expect(problemsOf(bad)[0]?.code).toBe("bad-file");
  const j = raw();
  j.nodes[2].props.w = -1;
  j.nodes[3].props.size = 0;
  j.nodes[4].props.nope = 1;
  expect(problemsOf(j).map((p) => [p.code, p.path])).toEqual([
    ["bad-value", "nodes[2].props.w"],
    ["bad-value", "nodes[3].props.size"],
    ["unknown-prop", "nodes[4].props.nope"],
  ]);
});

test("malformed nodes are reported, never thrown", () => {
  const cases: unknown[] = [
    null,
    "x",
    { id: "n_x", kind: "blob", name: "", parent: "p1", order: "a0", props: {} },
    { id: "N-1", kind: "rect", name: "", parent: "p1", order: "a0", props: {} },
    { id: "n_x", kind: "rect", name: 1, parent: "p1", order: "a0", props: {} },
    { id: "n_x", kind: "rect", name: "", parent: "p1", order: "not an order!", props: {} },
    { id: "n_x", kind: "rect", name: "", parent: "p1", order: "a0", props: [] },
    { id: "n_x", kind: "rect", name: "", parent: "p1", order: "a0", props: {}, extra: 1 },
    { id: "n_x", kind: "rect", name: "", parent: "p1", order: "a0" },
  ];
  for (const node of cases) {
    const j = raw();
    j.nodes.push(node);
    const problems = problemsOf(j);
    expect(problems).toHaveLength(1);
    expect(problems[0]!.path.startsWith("nodes[5]")).toBe(true);
  }
});

test("prototype names are rejected or plain data", () => {
  const withNode = (node: string) => {
    const j = raw();
    j.nodes.push(JSON.parse(node));
    return parse(j);
  };
  expect(
    withNode('{"id":"__proto__","kind":"rect","name":"","parent":"p1","order":"a0","props":{}}').ok,
  ).toBe(false);
  expect(
    withNode('{"id":"n_x","kind":"rect","name":"","parent":"__proto__","order":"a0","props":{}}').ok,
  ).toBe(false);
  expect(
    withNode('{"id":"n_x","kind":"constructor","name":"","parent":"p1","order":"a0","props":{}}').ok,
  ).toBe(false);
  expect(
    withNode('{"id":"n_x","kind":"rect","name":"","parent":"p1","order":"a0","props":{"__proto__":{"x":1}}}')
      .ok,
  ).toBe(false);
  expect(
    withNode('{"id":"n_x","kind":"rect","name":"","parent":"p1","order":"a0","props":{},"__proto__":{"x":1}}')
      .ok,
  ).toBe(false);
  // "constructor" and "tostring" are legal ids, and are only ever map keys
  const r = withNode(
    '{"id":"constructor","kind":"frame","name":"__proto__","parent":"p1","order":"a1","props":{}}',
  );
  if (!r.ok) throw new Error("parse failed");
  expect(parse(JSON.parse(serialize(r.doc))).ok).toBe(true);
  expect(parse(JSON.parse(text.replace('"parent":"n_home"', '"parent":"tostring"'))).ok).toBe(false);
  expect(({} as Record<string, unknown>).x).toBeUndefined();
});

test("only a colour is written in upper case: an axis named color keeps its values as typed", () => {
  const json = raw();
  json.nodes.push(
    {
      id: "n_btn",
      kind: "frame",
      name: "Button",
      parent: "p1",
      order: "a5",
      props: {
        component: true,
        axes: { color: ["red", "blue"] },
        fills: [{ kind: "solid", color: "#ab12cdff" }],
      },
    },
    {
      id: "n_use",
      kind: "instance",
      name: "Use",
      parent: "n_home",
      order: "a5",
      props: { component: "n_btn", variant: { color: "red" } },
    },
  );
  const r = parse(json);
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  const out = serialize(r.doc);
  expect(out).toContain('"variant":{"color":"red"}');
  expect(out).toContain('"color":"#AB12CDFF"');
  expect(parse(JSON.parse(out)).ok).toBe(true);
});
