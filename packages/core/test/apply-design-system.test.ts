import { readFileSync } from "node:fs";
import { applyBatch, type Op } from "../src/apply.ts";
import { parse } from "../src/codec.ts";
import { resolveDoc } from "../src/resolve.ts";
import type { Doc, Id } from "../src/types.ts";

const mint = () => {
  let n = 0;
  return () => `t${++n}` as Id;
};
const base = (): Doc => {
  const r = parse(JSON.parse(readFileSync("fixtures/hello.klein", "utf8")));
  if (!r.ok) throw new Error("fixture does not parse");
  return r.doc;
};
const apply = (ops: unknown[], doc = base()) => {
  const r = applyBatch(doc, ops as Op[], mint());
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  return r;
};
const problems = (ops: unknown[], doc = base()) => {
  const r = applyBatch(doc, ops as Op[], mint());
  return r.ok ? [] : r.problems.map((p) => [p.opIndex, p.code, p.path]);
};
const solid = (color: string) => [{ kind: "solid", color }];
const fillOf = (doc: Doc, id: string) =>
  ((resolveDoc(doc).nodes.get(id as Id)?.props.fills as { color: string }[] | undefined) ?? [])[0]?.color;

/** Brief 4's button set: 5 styles (disabled as a state) × 2 sizes, in one call. */
const BUTTON_SET: unknown[] = [
  {
    op: "create",
    ref: "$btn",
    kind: "frame",
    name: "Button",
    at: { parent: "p1" },
    props: {
      component: true,
      layout: "row",
      w: "hug",
      h: "hug",
      padding: [10, 16, 10, 16],
      radius: 8,
      fills: solid("#5B7CFF"),
      axes: {
        style: ["primary", "secondary", "ghost", "danger"],
        size: ["md", "sm"],
        state: ["default", "hover", "disabled"],
      },
    },
  },
  {
    op: "create",
    ref: "$label",
    kind: "text",
    name: "Label",
    at: { parent: "$btn" },
    props: { content: "Button", fills: solid("#FFFFFF") },
  },
  { op: "set", id: "$btn", props: { properties: { label: { type: "text", node: "$label" } } } },
  { op: "set", id: "$btn@style=secondary", props: { fills: solid("#E8ECFF") } },
  { op: "set", id: "$btn@style=ghost", props: { fills: [] } },
  { op: "set", id: "$btn@style=danger", props: { fills: solid("#E5484D") } },
  { op: "set", id: "$btn@size=sm", props: { padding: [6, 12, 6, 12] } },
  { op: "set", id: "$btn@state=hover", props: { opacity: 0.9 } },
  { op: "set", id: "$btn@state=disabled", props: { opacity: 0.4 } },
];

describe("variants by address", () => {
  test("brief 4's set is one call of at most 12 ops; a change to the base reaches every variant", () => {
    expect(BUTTON_SET.length).toBeLessThanOrEqual(12);
    const r = apply(BUTTON_SET);
    const btn = r.refs.$btn as Id;
    const label = r.refs.$label as Id;
    const variants = r.doc.nodes.get(btn)?.props.variants as Record<string, unknown>;
    expect(Object.keys(variants).sort()).toEqual([
      "size=sm",
      "state=disabled",
      "state=hover",
      "style=danger",
      "style=ghost",
      "style=secondary",
    ]);
    const sheet = apply(
      [
        {
          op: "create",
          ref: "$a",
          kind: "instance",
          at: { parent: "p1" },
          props: {
            component: btn,
            variant: { style: "danger", size: "sm" },
            properties: { label: "Delete" },
          },
        },
        { op: "set", id: label, props: { weight: 600 } },
      ],
      r.doc,
    );
    const a = sheet.refs.$a as Id;
    const d = resolveDoc(sheet.doc);
    expect(fillOf(sheet.doc, a)).toBe("#E5484D");
    expect(d.nodes.get(a)?.props.padding).toEqual([6, 12, 6, 12]);
    expect(d.nodes.get(`${a}/${label}` as Id)?.props).toMatchObject({ content: "Delete", weight: 600 });
  });
  test("a node inside a variant is addressed component@key/path; null takes the value away", () => {
    const r = apply([
      {
        op: "create",
        ref: "$c",
        kind: "frame",
        at: { parent: "p1" },
        props: { component: true, axes: { tone: ["light", "dark"] } },
      },
      { op: "create", ref: "$t", kind: "text", at: { parent: "$c" }, props: { content: "Hi" } },
    ]);
    const c = r.refs.$c as Id;
    const t = r.refs.$t as Id;
    const r2 = apply(
      [{ op: "set", id: `${c}@tone=dark/${t}`, props: { fills: solid("#FFFFFF"), content: "Night" } }],
      r.doc,
    );
    expect(r2.doc.nodes.get(c)?.props.variants).toEqual({
      "tone=dark": { [`o:${t}:fills`]: solid("#FFFFFF"), [`o:${t}:content`]: "Night" },
    });
    const r3 = apply(
      [{ op: "set", id: `${c}@tone=dark/${t}`, props: { fills: null, content: null } }],
      r2.doc,
    );
    expect(r3.doc.nodes.get(c)?.props.variants).toBeUndefined();
    expect(r3.inverse.length).toBe(1); // one undo step
  });
  /** Brief 1's pricing card: its featured variant shows the button's inverse variant and a light plan line. */
  const FEATURED: unknown[] = [
    {
      op: "create",
      ref: "$btn",
      kind: "frame",
      at: { parent: "p1" },
      props: { component: true, fills: solid("#0F5753"), axes: { kind: ["primary", "inverse"] } },
    },
    { op: "set", id: "$btn@kind=inverse", props: { fills: solid("#FFFFFF") } },
    { op: "create", ref: "$line", kind: "frame", at: { parent: "p1" }, props: { component: true } },
    {
      op: "create",
      ref: "$dot",
      kind: "ellipse",
      at: { parent: "$line" },
      props: { w: 8, h: 8, fills: solid("#BFDFD9") },
    },
    {
      op: "create",
      ref: "$card",
      kind: "frame",
      at: { parent: "p1" },
      props: { component: true, axes: { tone: ["default", "featured"] } },
    },
    { op: "create", ref: "$cta", kind: "instance", at: { parent: "$card" }, props: { component: "$btn" } },
    { op: "create", ref: "$l1", kind: "instance", at: { parent: "$card" }, props: { component: "$line" } },
    { op: "set", id: "$card@tone=featured/$cta", props: { variant: { kind: "inverse" } } },
    { op: "set", id: "$card@tone=featured/$l1/$dot", props: { fills: solid("#FFFFFF") } },
    { op: "create", ref: "$plain", kind: "instance", at: { parent: "p1" }, props: { component: "$card" } },
    {
      op: "create",
      ref: "$best",
      kind: "instance",
      at: { parent: "p1" },
      props: { component: "$card", variant: { tone: "featured" } },
    },
  ];
  test("a variant shows a nested instance in another of its variants and reaches the layers inside it", () => {
    const r = apply(FEATURED);
    const at = (...refs: string[]) => fillOf(r.doc, refs.map((x) => r.refs[x as `$${string}`]).join("/"));
    expect([at("$best", "$cta"), at("$best", "$l1", "$dot")]).toEqual(["#FFFFFF", "#FFFFFF"]);
    expect([at("$plain", "$cta"), at("$plain", "$l1", "$dot")]).toEqual(["#0F5753", "#BFDFD9"]);
  });
  test("a variant's own look picks no variant, and a path goes on only through the instance that shows it", () => {
    const r = apply(FEATURED);
    const [card, cta, l1, dot] = ["$card", "$cta", "$l1", "$dot"].map((x) => r.refs[x as `$${string}`]);
    expect(
      problems([{ op: "set", id: `${card}@tone=featured`, props: { variant: { tone: "featured" } } }], r.doc),
    ).toEqual([[0, "bad-value", "props.variant"]]);
    // the dot is in the plan line, which the button instance does not show
    expect(
      problems([{ op: "set", id: `${card}@tone=featured/${cta}/${dot}`, props: { w: 4 } }], r.doc),
    ).toEqual([[0, "unknown-node", "id"]]);
    // an ellipse is not a way into anything
    expect(
      problems([{ op: "set", id: `${card}@tone=featured/${l1}/${dot}/${dot}`, props: { w: 4 } }], r.doc),
    ).toEqual([[0, "unknown-node", "id"]]);
    // a variant the nested component lacks, set in a variant or on a placed instance
    const typo = { variant: { kind: "invers" } };
    const best = r.refs.$best;
    expect(problems([{ op: "set", id: `${card}@tone=featured/${cta}`, props: typo }], r.doc)).toEqual([
      [0, "bad-value", "props.variant.kind"],
    ]);
    expect(problems([{ op: "set", id: `${best}/${cta}`, props: typo }], r.doc)).toEqual([
      [0, "bad-value", "props.variant.kind"],
    ]);
  });
  test("null takes away a variant's override of a layer since deleted, as lint asks; with none there it is refused", () => {
    const r = apply([
      {
        op: "create",
        ref: "$cb",
        kind: "frame",
        at: { parent: "p1" },
        props: { component: true, axes: { kind: ["met", "missed"] } },
      },
      { op: "create", ref: "$bar", kind: "frame", at: { parent: "$cb" }, props: { fills: solid("#1F5C41") } },
      { op: "set", id: "$cb@kind=missed/$bar", props: { fills: solid("#7E9284") } },
    ]);
    const [cb, bar] = [r.refs.$cb as Id, r.refs.$bar as Id];
    const gone = apply([{ op: "delete", id: bar }], r.doc);
    const clear = [{ op: "set", id: `${cb}@kind=missed/${bar}`, props: { fills: null, bind: null } }];
    const cleared = apply(clear, gone.doc);
    expect(cleared.doc.nodes.get(cb)?.props.variants).toBeUndefined();
    expect(problems(clear, cleared.doc)).toEqual([[0, "unknown-node", "id"]]);
  });
  test("unknown axes, values, nodes and non-components are refused with the axes listed", () => {
    const r = apply([
      {
        op: "create",
        ref: "$c",
        kind: "frame",
        at: { parent: "p1" },
        props: { component: true, axes: { tone: ["light", "dark"] } },
      },
    ]);
    const c = r.refs.$c as string;
    expect(problems([{ op: "set", id: `${c}@tone=dim`, props: { x: 1 } }], r.doc)).toEqual([
      [0, "bad-value", "id"],
    ]);
    expect(problems([{ op: "set", id: `${c}@size=sm`, props: { x: 1 } }], r.doc)).toEqual([
      [0, "bad-value", "id"],
    ]);
    expect(problems([{ op: "set", id: `${c}@tone=dark/nope`, props: { x: 1 } }], r.doc)).toEqual([
      [0, "unknown-node", "id"],
    ]);
    expect(problems([{ op: "set", id: "n_home@tone=dark", props: { x: 1 } }])).toEqual([
      [0, "bad-value", "id"],
    ]);
    expect(problems([{ op: "set", id: `${c}@tone=dark`, props: { component: "x" } }], r.doc)).toEqual([
      [0, "bad-value", "props.component"],
    ]);
  });
  test("an instance's variant and property values are checked against its component", () => {
    const r = apply([
      {
        op: "create",
        ref: "$c",
        kind: "frame",
        at: { parent: "p1" },
        props: {
          component: true,
          axes: { tone: ["light", "dark"] },
          properties: { on: { type: "boolean", node: "x1" } },
        },
      },
    ]);
    const c = r.refs.$c as string;
    expect(
      problems(
        [
          {
            op: "create",
            kind: "instance",
            at: { parent: "p1" },
            props: { component: c, variant: { tone: "dim" } },
          },
        ],
        r.doc,
      ),
    ).toEqual([[0, "bad-value", "props.variant.tone"]]);
    expect(
      problems(
        [
          {
            op: "create",
            kind: "instance",
            at: { parent: "p1" },
            props: { component: c, properties: { on: "yes" } },
          },
        ],
        r.doc,
      ),
    ).toEqual([[0, "bad-value", "props.properties.on"]]);
    expect(
      problems(
        [
          {
            op: "create",
            kind: "instance",
            at: { parent: "p1" },
            props: { component: c, properties: { off: true } },
          },
        ],
        r.doc,
      ),
    ).toEqual([[0, "bad-value", "props.properties.off"]]);
  });
});

describe("references by $ref and name", () => {
  test("aliases, styles and slots take $refs and names", () => {
    const r = apply([
      {
        op: "create",
        ref: "$theme",
        kind: "collection",
        name: "Theme",
        at: { parent: "doc" },
        props: { modes: ["light", "dark"] },
      },
      {
        op: "create",
        ref: "$white",
        kind: "variable",
        name: "white",
        at: { parent: "$theme" },
        props: { value: "#FFFFFF", values: { dark: "#000000" } },
      },
      {
        op: "create",
        ref: "$bg",
        kind: "variable",
        name: "bg",
        at: { parent: "$theme" },
        props: { value: { alias: "$white" }, values: { dark: { alias: "name:white" } } },
      },
      {
        op: "create",
        ref: "$h1",
        kind: "style",
        name: "Heading",
        at: { parent: "doc" },
        props: { size: 40 },
      },
      {
        op: "create",
        ref: "$f",
        kind: "frame",
        at: { parent: "p1" },
        props: { mode: "dark", fills: solid("#777777"), bind: { "fills[0].color": "$bg" } },
      },
      {
        op: "create",
        ref: "$t",
        kind: "text",
        at: { parent: "$f" },
        props: { content: "Hi", textStyle: "name:Heading" },
      },
    ]);
    const bg = r.doc.nodes.get(r.refs.$bg as Id)?.props;
    expect(bg).toEqual({ value: { alias: r.refs.$white }, values: { dark: { alias: r.refs.$white } } });
    expect(fillOf(r.doc, r.refs.$f as string)).toBe("#000000");
    expect(resolveDoc(r.doc).nodes.get(r.refs.$t as Id)?.props.size).toBe(40);
    expect(
      problems([{ op: "create", kind: "text", at: { parent: "p1" }, props: { textStyle: "name:Nope" } }]),
    ).toEqual([[0, "unknown-variable", "props.textStyle"]]);
  });
  test("a swap that would make a component show itself is a cycle", () => {
    const r = apply([
      { op: "create", ref: "$a", kind: "frame", at: { parent: "p1" }, props: { component: true } },
      { op: "create", ref: "$b", kind: "frame", at: { parent: "p1" }, props: { component: true } },
    ]);
    const a = r.refs.$a as string;
    const b = r.refs.$b as string;
    // b holds an instance of a whose icon property may swap in b: b would show itself
    const r2 = apply(
      [{ op: "create", ref: "$i", kind: "instance", at: { parent: b }, props: { component: a } }],
      r.doc,
    );
    const i = r2.refs.$i as string;
    const r3 = apply(
      [{ op: "set", id: a, props: { properties: { icon: { type: "swap", node: "q" } } } }],
      r2.doc,
    );
    expect(problems([{ op: "set", id: i, props: { properties: { icon: b } } }], r3.doc)).toEqual([
      [0, "cycle", "op"],
    ]);
  });
  test("an instance takes children: slot content", () => {
    const r = apply([
      {
        op: "create",
        ref: "$c",
        kind: "frame",
        at: { parent: "p1" },
        props: { component: true, layout: "column" },
      },
      { op: "create", ref: "$s", kind: "frame", at: { parent: "$c" }, props: { slot: true } },
      { op: "create", ref: "$i", kind: "instance", at: { parent: "p1" }, props: { component: "$c" } },
      { op: "create", ref: "$k", kind: "rect", at: { parent: "$i" }, props: { inSlot: "$s" } },
    ]);
    expect(resolveDoc(r.doc).nodes.get(r.refs.$k as Id)?.parent).toBe(`${r.refs.$i}/${r.refs.$s}`);
  });
});

test("brief 5's mobile page: a width axis and a 390 breakpoint in one call; editing the source text changes every width", () => {
  const r = apply([
    {
      op: "create",
      ref: "$page",
      kind: "frame",
      name: "Landing",
      at: { parent: "p1" },
      props: {
        component: true,
        w: 1440,
        h: "hug",
        layout: "column",
        padding: [64, 120, 64, 120],
        axes: { width: ["1440", "390"] },
      },
    },
    {
      op: "create",
      ref: "$title",
      kind: "text",
      at: { parent: "$page" },
      props: { content: "Find your tide", size: 64 },
    },
    { op: "set", id: "$page@width=390", props: { w: 390, padding: [32, 16, 32, 16] } },
    { op: "set", id: "$page@width=390/$title", props: { size: 36 } },
    {
      op: "create",
      ref: "$mobile",
      kind: "instance",
      at: { parent: "p1" },
      props: { component: "$page", variant: { width: "390" }, x: 1500 },
    },
  ]);
  const [page, title, mobile] = (["$page", "$title", "$mobile"] as const).map((k) => r.refs[k] as Id);
  const shown = (doc: Doc) => resolveDoc(doc).nodes.get(`${mobile}/${title}` as Id)?.props;
  expect(shown(r.doc)).toMatchObject({ content: "Find your tide", size: 36 });
  expect(resolveDoc(r.doc).nodes.get(mobile as Id)?.props).toMatchObject({ w: 390 });
  // the second call: one edit of the source
  const edited = apply([{ op: "set", id: title, props: { content: "Ride the tide" } }], r.doc).doc;
  expect(shown(edited)).toMatchObject({ content: "Ride the tide", size: 36 });
  expect(edited.nodes.get(page as Id)?.props.w).toBe(1440);
});

test("null on an instance's override key takes the override away (the editor's Reset overrides)", () => {
  const made = apply([
    { op: "create", ref: "$c", kind: "frame", name: "C", at: { parent: "p1" }, props: { component: true } },
    { op: "create", ref: "$t", kind: "text", name: "T", at: { parent: "$c" }, props: { content: "Buy" } },
    {
      op: "create",
      ref: "$i",
      kind: "instance",
      name: "I",
      at: { parent: "p1" },
      props: { component: "$c" },
    },
  ]);
  const { $t: t, $i: i } = made.refs as Record<string, string>;
  const over = apply([{ op: "set", id: `${i}/${t}`, props: { content: "Sell" } }], made.doc);
  const reset = apply([{ op: "set", id: i, props: { [`o:${t}:content`]: null } }], over.doc);
  expect(reset.doc.nodes.get(i as Id)?.props).not.toHaveProperty(`o:${t}:content`);
});

test("brief 5's dark theme in 15 ops: a dark value on each colour variable, a copy of the page, one set mode", () => {
  const read = parse(JSON.parse(readFileSync("docs/evaluation/samples/run1-landing.klein", "utf8")));
  if (!read.ok) throw new Error("sample does not parse");
  const colours = [...read.doc.nodes.values()].filter(
    (n) => n.kind === "variable" && typeof n.props.value === "string",
  );
  // the sample's variables are in no collection: a variable outside one takes values per mode as well
  const ops = [
    ...colours.map((v) => ({ op: "set", id: v.id, props: { values: { dark: "#101418" } } })),
    { op: "copy", id: "n_kafkhj", ref: "$dark", at: { parent: "p1" } },
    { op: "set", id: "$dark", props: { mode: "dark", x: 1600 } },
  ];
  expect(ops.length).toBeLessThanOrEqual(20);
  const r = apply(ops, read.doc);
  const resolved = resolveDoc(r.doc);
  const under = (top: string) =>
    [...resolved.nodes.values()].filter((n) => {
      for (let p: Id | null = n.parent; p; p = resolved.nodes.get(p)?.parent ?? null)
        if (p === top) return true;
      return false;
    });
  const dark = (top: string) => under(top).filter((n) => fillOf(r.doc, n.id) === "#101418");
  expect(dark(r.refs.$dark as string).length).toBeGreaterThan(20);
  // instances of the shared components follow the mode too
  expect(dark(r.refs.$dark as string).some((n) => n.id.includes("/"))).toBe(true);
  expect(dark("n_kafkhj")).toEqual([]);
});

test("an axis named like a method of every object is an unknown axis, not an exception", () => {
  const made = apply(BUTTON_SET);
  const btn = made.refs.$btn as Id;
  for (const axis of ["constructor", "toString"]) {
    expect(
      problems(
        [
          {
            op: "create",
            kind: "instance",
            at: { parent: "p1" },
            props: { component: btn, variant: { [axis]: "a" } },
          },
        ],
        made.doc,
      ),
    ).toEqual([[0, "bad-value", `props.variant.${axis}`]]);
    expect(problems([{ op: "set", id: `${btn}@${axis}=a`, props: { opacity: 0.5 } }], made.doc)).toEqual([
      [0, "bad-value", "id"],
    ]);
  }
});
