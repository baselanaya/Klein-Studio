import { evaluate } from "../src/evaluate.ts";
import { lint } from "../src/lint.ts";
import { resolveDoc } from "../src/resolve.ts";
import type { ResolvedLayer } from "../src/scene.ts";
import type { Doc, Id, Node } from "../src/types.ts";
import { docOf, fakeEnv, sceneOf, type T } from "./env.ts";

const solid = (color: string) => [{ kind: "solid", color }];
/** The document with variables added under its root. */
const withVars = (doc: Doc, vars: Record<string, unknown>): Doc => {
  const nodes = new Map(doc.nodes);
  let i = 0;
  for (const [id, value] of Object.entries(vars))
    nodes.set(
      id as Id,
      {
        id: id as Id,
        kind: "variable",
        name: id,
        parent: doc.root,
        order: `z${i++}`,
        props: { value },
      } as Node,
    );
  return { ...doc, nodes };
};
const set = (doc: Doc, id: string, props: Record<string, unknown>): Doc => {
  const n = doc.nodes.get(id as Id) as Node;
  return { ...doc, nodes: new Map(doc.nodes).set(id as Id, { ...n, props: { ...n.props, ...props } }) };
};
const drop = (doc: Doc, id: string): Doc => {
  const nodes = new Map(doc.nodes);
  nodes.delete(id as Id);
  return { ...doc, nodes };
};
const page = (doc: Doc) => evaluate(doc, "p1" as Id, 0, fakeEnv);
const at = (doc: Doc, addr: string): ResolvedLayer => {
  const l = page(doc).layers.find((x) => x.addr === addr);
  if (!l) throw new Error(`no layer ${addr}`);
  return l;
};
const fill = (l: ResolvedLayer) => (l.style.fills[0] as { color: string }).color;

/** A component "card" (a row with a title and a dot) and two instances of it. */
const cards = (...more: T[]) =>
  docOf(
    [
      "frame",
      "card",
      { component: true, x: 0, y: 0, w: 200, h: 40, layout: "row", gap: 8, fills: solid("#111111") },
      [
        ["text", "title", { content: "Hello", fills: solid("#EEEEEE") }],
        ["ellipse", "dot", { w: 8, h: 8, fills: solid("#00FF00") }],
      ],
    ],
    ["instance", "i1", { component: "card", x: 0, y: 100 }],
    [
      "instance",
      "i2",
      { component: "card", x: 0, y: 200, "o:title:content": "Bye", "o:dot:fills": solid("#FF0000") },
    ],
    ...more,
  );

describe("expanding instances", () => {
  test("an instance draws its component's layers at its place, addressed instance/source", () => {
    const layers = page(cards()).layers;
    expect(layers.filter((l) => l.addr.startsWith("i1")).map((l) => [l.addr, l.source])).toEqual([
      ["i1", "i1"],
      ["i1/title", "title"],
      ["i1/dot", "dot"],
    ]);
    const a = at(cards(), "dot").rect;
    const b = at(cards(), "i1/dot").rect;
    expect([b.x - a.x, b.y - a.y, b.w, b.h]).toEqual([0, 100, a.w, a.h]);
  });
  test("an override changes only its instance; a change to the component reaches every instance and the override stays", () => {
    const doc = cards();
    expect(fill(at(doc, "i1/dot"))).toBe("#00FF00FF");
    expect(fill(at(doc, "i2/dot"))).toBe("#FF0000FF");
    expect(at(doc, "i2/title").text?.content).toBe("Bye");
    const changed = set(set(doc, "dot", { fills: solid("#0000FF"), w: 12 }), "title", {
      content: "Hi",
      size: 20,
    });
    expect(fill(at(changed, "i1/dot"))).toBe("#0000FFFF");
    expect(fill(at(changed, "i2/dot"))).toBe("#FF0000FF");
    expect(at(changed, "i2/dot").size.w).toBe(12);
    expect(at(changed, "i1/title").text?.content).toBe("Hi");
    expect(at(changed, "i2/title").text).toMatchObject({ content: "Bye", size: 20 });
  });
  test("an instance's own size and fill win over the component's", () => {
    const doc = set(cards(), "i1", { w: 300, fills: solid("#222222") });
    expect(at(doc, "i1").size.w).toBe(300);
    expect(fill(at(doc, "i1"))).toBe("#222222FF");
  });
  test("nested instances, and an outer override of a node inside the nested one", () => {
    const doc = docOf(
      ["frame", "badge", { component: true, w: 20, h: 20 }, [["text", "num", { content: "1" }]]],
      [
        "frame",
        "row",
        { component: true, w: 100, h: 20, layout: "row" },
        [["instance", "b", { component: "badge" }]],
      ],
      ["instance", "r1", { component: "row", y: 50, "o:b/num:content": "9" }],
    );
    expect(at(doc, "r1/b/num").text?.content).toBe("9");
    expect(at(doc, "b/num").text?.content).toBe("1"); // the component itself
  });
  test("an override whose node is gone, or whose value does not fit, is ignored and reported", () => {
    const doc = drop(set(cards(), "i2", { "o:title:size": -5, "o:dot:radius": 3 }), "dot");
    expect(page(doc).layers.some((l) => l.addr === "i2/dot")).toBe(false);
    expect(at(doc, "i2/title").text?.content).toBe("Bye");
    const issues = lint(doc, "p1" as Id, fakeEnv).filter((i) => i.code === "orphan");
    expect(issues.map((i) => [i.id, i.message])).toEqual([["i2", expect.stringContaining("dot")]]);
  });
  test("a component that is gone leaves its instances as empty boxes, reported", () => {
    const doc = drop(drop(drop(cards(), "title"), "dot"), "card");
    expect(page(doc).layers.map((l) => l.addr)).toEqual(["i1", "i2"]);
    expect(
      lint(doc, "p1" as Id, fakeEnv)
        .filter((i) => i.code === "orphan")
        .map((i) => i.id),
    ).toEqual(["i1", "i2"]);
  });
  test("a document whose component holds an instance of itself is refused, not drawn without end", () => {
    const doc = docOf([
      "frame",
      "c",
      { component: true, w: 10, h: 10 },
      [["instance", "self", { component: "c" }]],
    ]);
    expect(() => page(doc)).toThrow(/cannot show itself/); // parse and apply refuse it first
  });
  test("nothing to expand or bind is the same document", () => {
    const doc = docOf(["rect", "r"]);
    expect(resolveDoc(doc)).toBe(doc);
  });
});

describe("binding variables", () => {
  const bound = () =>
    withVars(
      docOf(
        [
          "rect",
          "a",
          { fills: solid("#111111"), radius: 2, bind: { "fills[0].color": "accent", radius: "round" } },
        ],
        ["frame", "f", { padding: [1, 1, 1, 1], bind: { "padding[1]": "round", gap: "accent" } }],
      ),
      { accent: "#5B7CFF", round: 12 },
    );
  test("a bound property takes the variable's value; changing the variable changes every bound node", () => {
    const doc = bound();
    expect(fill(at(doc, "a"))).toBe("#5B7CFFFF");
    expect(at(doc, "a").style.radius).toBe(12);
    expect(resolveDoc(doc).nodes.get("f" as Id)?.props.padding).toEqual([1, 12, 1, 1]);
    expect(fill(at(set(doc, "accent", { value: "#E0447C" }), "a"))).toBe("#E0447CFF");
  });
  test("a variable of the wrong type, out of range, or gone leaves the plain value", () => {
    const doc = set(bound(), "a", { bind: { "fills[0].color": "round", radius: "accent", opacity: "big" } });
    const d2 = withVars(doc, { big: 50 });
    expect(fill(at(d2, "a"))).toBe("#111111FF");
    expect(at(d2, "a").style.radius).toBe(2);
    expect(at(d2, "a").opacity).toBe(1);
    const gone = drop(bound(), "accent");
    expect(fill(at(gone, "a"))).toBe("#111111FF");
    expect(
      lint(gone, "p1" as Id, fakeEnv)
        .filter((i) => i.code === "orphan")
        .map((i) => i.id),
    ).toEqual(["a", "f"]);
  });
  test("a binding on a component reaches its instances, and an override can rebind", () => {
    const doc = withVars(set(cards(), "dot", { bind: { "fills[0].color": "accent" } }), {
      accent: "#5B7CFF",
      rose: "#E0447C",
    });
    expect(fill(at(doc, "i1/dot"))).toBe("#5B7CFFFF");
    const rebound = set(doc, "i1", { "o:dot:bind": { "fills[0].color": "rose" } });
    expect(fill(at(rebound, "i1/dot"))).toBe("#E0447CFF");
  });
  test("an override of one binding keeps the others (eval bug 3); null drops one inherited binding", () => {
    const comp = set(cards(), "card", { radius: 12, bind: { "fills[0].color": "fill", radius: "round" } });
    const doc = withVars(set(comp, "dot", { bind: { "fills[0].color": "fill", w: "round" } }), {
      fill: "#5B7CFF",
      alt: "#E0447C",
      round: 40,
    });
    // the instance's own bind map overrides the component root's per path
    const own = set(doc, "i1", { bind: { "fills[0].color": "alt" } });
    expect(fill(at(own, "i1"))).toBe("#E0447CFF");
    expect(at(own, "i1").style.radius).toBe(40);
    // an override of a child's bind map, too
    const child = set(doc, "i1", { "o:dot:bind": { "fills[0].color": "alt" } });
    expect(fill(at(child, "i1/dot"))).toBe("#E0447CFF");
    expect(at(child, "i1/dot").size.w).toBe(40);
    // null drops one inherited binding: the plain value shows, and lint does not call it an orphan
    const dropped = set(doc, "i1", { "o:dot:bind": { w: null }, bind: { radius: null } });
    expect(at(dropped, "i1/dot").size.w).toBe(8);
    expect(fill(at(dropped, "i1/dot"))).toBe("#5B7CFFFF");
    expect(at(dropped, "i1").style.radius).toBe(12);
    expect(lint(dropped, "p1" as Id, fakeEnv).filter((i) => i.code === "orphan")).toEqual([]);
    // an empty map drops them all, as it always did
    expect(at(set(doc, "i1", { bind: {} }), "i1").style.radius).toBe(12);
  });
  test("a colour variable reaches a device's screen in a scene's stage", () => {
    const base = sceneOf({}, ["stage", "st", {}, [["device", "phone", { screen: "screen" }]]]);
    const nodes = new Map(base.nodes);
    nodes.set("screen" as Id, {
      id: "screen" as Id,
      kind: "frame",
      name: "screen",
      parent: "p1" as Id,
      order: "a0",
      props: { w: 39, h: 84, fills: solid("#000000"), bind: { "fills[0].color": "accent" } },
    });
    const doc = withVars({ ...base, nodes }, { accent: "#5B7CFF" });
    const screen = (d: Doc) => evaluate(d, "s1" as Id, 0, fakeEnv).stage?.devices[0]?.screen?.layers[0];
    expect(fill(screen(doc) as ResolvedLayer)).toBe("#5B7CFFFF");
    expect(fill(screen(set(doc, "accent", { value: "#C9A227" })) as ResolvedLayer)).toBe("#C9A227FF");
  });
});
