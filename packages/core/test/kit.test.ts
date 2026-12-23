import { parse, serialize } from "../src/codec.ts";
import { childrenOf } from "../src/index-derived.ts";
import { assetsOf, fromKit } from "../src/kit.ts";
import type { Doc, Id, Node } from "../src/types.ts";

const FONT = "f".repeat(64);
const LOGO = "a".repeat(64);
const n = (id: string, kind: string, parent: string | null, props = {}, name = id, order = "a0") => ({
  id,
  kind,
  name,
  parent,
  order,
  props,
});
/** The Fernhill kit: a cover page and a notes page that stay behind, and a page of components and logos. */
const kitJson = () => ({
  format: "klein",
  version: 1,
  root: "doc",
  nodes: [
    n("doc", "document", null, {}, "Fernhill kit"),
    n("p1", "page", "doc", {}, "Cover", "a0"),
    n("hero", "frame", "p1", { w: 400, h: 300 }),
    n("p2", "page", "doc", { background: "#101010" }, "Components", "a1"),
    n("section", "frame", "p2", { x: 10, layout: "column" }, "Buttons", "a0"),
    n("note", "text", "section", { content: "Not a component" }, "note", "a0"),
    n(
      "btn",
      "frame",
      "section",
      {
        component: true,
        fills: [{ kind: "solid", color: "#000000" }],
        bind: { "fills[0].color": "v_brand" },
        effectStyle: "s_shadow",
        axes: { size: ["md", "sm"] },
        variants: { "size=sm": { "o:btn_lbl:size": 10 } },
        properties: { label: { type: "text", node: "btn_lbl" } },
      },
      "Button",
      "a1",
    ),
    n("btn_lbl", "text", "btn", { content: "Go", textStyle: "s_body", font: "Fern Serif" }),
    n("card", "frame", "p2", { component: true, y: 200 }, "Card", "a1"),
    n("card_btn", "instance", "card", { component: "btn", properties: { label: "Open" } }),
    n("logos", "frame", "p2", { y: 400 }, "Logos", "a2"),
    n("mark", "image", "logos", { asset: LOGO, w: 64, h: 64 }, "Mark", "a0"),
    n(
      "lockup",
      "instance",
      "logos",
      { component: "card", "o:card_btn/btn_lbl:content": "Deep", link: { to: "hero" } },
      "Lockup",
      "a1",
    ),
    n("p3", "page", "doc", {}, "Notes", "a2"),
    n("c_colors", "collection", "doc", { modes: ["light", "dark"] }, "Colours", "a3"),
    n("v_brand", "variable", "c_colors", { value: "#FF0000", values: { dark: "#880000" } }, "brand", "a0"),
    n("v_alias", "variable", "c_colors", { value: { alias: "v_brand" } }, "accent", "a1"),
    n("s_body", "style", "doc", { font: "Fern Serif", size: 16 }, "Body", "a4"),
    n("s_shadow", "style", "doc", { shadows: [{ x: 0, y: 2, blur: 4, color: "#00000040" }] }, "Lift", "a5"),
    n("f1", "font", "doc", { family: "Fern Serif", weight: 400, asset: FONT }, "Fern Serif Regular", "a6"),
    n("cm", "comment", "doc", { text: "Check the hero", on: "hero" }, "comment", "a7"),
    n("sc", "scene", "doc", { w: 100, h: 100 }, "Intro", "a8"),
  ],
});
const kitDoc = (): Doc => {
  const r = parse(kitJson());
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  return r.doc;
};
const byName = (doc: Doc, name: string): Node => {
  const found = [...doc.nodes.values()].find((x) => x.name === name);
  if (!found) throw new Error(`no ${name}`);
  return found;
};

describe("fromKit", () => {
  const kit = kitDoc();
  const before = serialize(kit);
  const made = fromKit(kit, "Launch");
  const ids = (name: string) => byName(made, name).id;

  test("the new document is valid, named, with its own first page and the kit's components page", () => {
    expect(parse(JSON.parse(serialize(made))).ok).toBe(true);
    expect(made.nodes.get(made.root)?.name).toBe("Launch");
    const pages = childrenOf(made, made.root).filter((x) => x.kind === "page");
    expect(pages.map((p) => [p.name, p.props])).toEqual([
      ["Page 1", {}],
      ["Components", { background: "#101010" }],
    ]);
    expect(serialize(kit)).toBe(before); // the kit is read, never changed
  });

  test("only the kit's design system comes across: no cover, notes, comments, scenes or loose layers", () => {
    const names = [...made.nodes.values()].map((x) => x.name);
    for (const gone of ["Cover", "hero", "Notes", "comment", "Intro", "note"])
      expect(names).not.toContain(gone);
    // a component keeps the frames around it, without their other layers
    expect(childrenOf(made, ids("Buttons")).map((x) => x.name)).toEqual(["Button"]);
    expect(childrenOf(made, made.root).map((x) => x.name)).toEqual([
      "Page 1",
      "Components",
      "Colours",
      "Body",
      "Lift",
      "Fern Serif Regular",
    ]);
  });

  test("every copied node has a new id, and every reference names the copy", () => {
    const kitIds = new Set(kit.nodes.keys());
    const copied = [...made.nodes.values()].filter((x) => x.id !== made.root && x.name !== "Page 1");
    for (const x of copied) expect(kitIds.has(x.id), x.name).toBe(false);
    const props = (name: string) => byName(made, name).props;
    expect(props("Button")).toMatchObject({
      bind: { "fills[0].color": ids("brand") },
      effectStyle: ids("Lift"),
      variants: { "size=sm": { [`o:${ids("btn_lbl")}:size`]: 10 } },
      properties: { label: { type: "text", node: ids("btn_lbl") } },
    });
    expect(props("btn_lbl").textStyle).toBe(ids("Body"));
    expect(props("card_btn")).toEqual({ component: ids("Button"), properties: { label: "Open" } });
    expect(props("accent")).toEqual({ value: { alias: ids("brand") } });
    expect(props("brand")).toEqual({ value: "#FF0000", values: { dark: "#880000" } });
    expect(props("Colours")).toEqual({ modes: ["light", "dark"] });
    // a path through a nested instance names the copies at every step; a link to a screen left behind is dropped
    expect(props("Lockup")).toEqual({
      component: ids("Card"),
      [`o:${ids("card_btn")}/${ids("btn_lbl")}:content`]: "Deep",
    });
  });

  test("fonts and logos keep their asset hashes, which assetsOf lists", () => {
    expect(byName(made, "Fern Serif Regular").props).toEqual({
      family: "Fern Serif",
      weight: 400,
      asset: FONT,
    });
    expect(byName(made, "Mark").props.asset).toBe(LOGO);
    expect(assetsOf(made).sort()).toEqual([LOGO, FONT].sort());
  });

  test("a kit with nothing to copy gives an empty document", () => {
    const empty = parse({ format: "klein", version: 1, root: "doc", nodes: [n("doc", "document", null)] });
    if (!empty.ok) throw new Error("bad fixture");
    expect([...fromKit(empty.doc, "Blank").nodes.values()].map((x) => x.kind)).toEqual(["document", "page"]);
    expect(Object.keys(fromKit(kit, "x").nodes.get("doc" as Id)?.props ?? {})).toEqual([]);
  });
});
