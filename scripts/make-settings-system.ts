// Writes fixtures/settings-system.klein: fixtures/settings.klein rebuilt on a design system. Its colours, the card
// radius and the row gap are variables; the first value row is the "Setting row" component and the other value
// rows are instances of it; the first toggle is the "Toggle" component and the others are instances. It draws as
// settings.klein does. The M9 code export is measured on it.
//
//   node scripts/make-settings-system.ts
import { readFileSync, writeFileSync } from "node:fs";
import { type Id, type Node, type Op, openSession, parse, serialize } from "@klein/core";

const read = parse(JSON.parse(readFileSync("fixtures/settings.klein", "utf8")));
if (!read.ok) throw new Error("settings.klein does not parse");
const session = openSession(read.doc);
const actor = { kind: "user" as const, id: "user:make-fixture", name: "make-fixture" };
const run = (label: string, ops: Op[]) => {
  const r = session.apply({ actor, label, ops });
  if (!r.ok) throw new Error(`${label}: ${JSON.stringify(r.problems)}`);
  return r;
};
const nodes = () => [...session.doc.nodes.values()];
const named = (name: string, within?: Id): Node => {
  const inside = (n: Node) => {
    for (let p = n.parent; p; p = session.doc.nodes.get(p)?.parent ?? null) if (p === within) return true;
    return !within;
  };
  const n = nodes().find((x) => x.name === name && inside(x));
  if (!n) throw new Error(`no node "${name}"`);
  return n;
};
const kids = (id: Id) =>
  nodes()
    .filter((n) => n.parent === id)
    .sort((a, b) => (a.order < b.order ? -1 : 1));

// variables, and every matching colour, card radius and row gap bound to them
const colours: Record<string, string> = {
  Background: "#1E2024",
  Surface: "#282A30",
  Text: "#ECEEF1",
  "Text muted": "#B3B7BF",
  "Text subtle": "#9DA2AC",
  Border: "#FFFFFF14",
  Accent: "#3358F0",
};
const numbers: Record<string, number> = { "Radius card": 12, "Row gap": 12 };
const made = run("Variables", [
  ...Object.entries({ ...colours, ...numbers }).map(
    ([name, value], i): Op => ({
      op: "create",
      ref: `$v${i}`,
      kind: "variable",
      name,
      at: { parent: session.doc.root },
      props: { value },
    }),
  ),
]);
const varOf = Object.fromEntries(
  Object.keys({ ...colours, ...numbers }).map((name, i) => [name, made.refs[`$v${i}`]]),
);
const binds: Op[] = [];
for (const n of nodes()) {
  const bind: Record<string, string> = {};
  for (const key of ["fills", "strokes"] as const) {
    const first = (n.props[key] as { kind: string; color?: string }[] | undefined)?.[0];
    const name = Object.keys(colours).find((c) => colours[c] === first?.color?.toUpperCase());
    if (first?.kind === "solid" && name) bind[`${key}[0].color`] = varOf[name] as string;
  }
  if (n.props.radius === 12) bind.radius = varOf["Radius card"] as string;
  if (n.props.gap === 12) bind.gap = varOf["Row gap"] as string;
  if (Object.keys(bind).length) binds.push({ op: "set", id: n.id, props: { bind } });
}
run("Bind colours, radius and gap", binds);

// the "Setting row" component and its instances
const row = named("Appearance");
const [icon, label, value, chevron] = kids(row.id) as [Node, Node, Node, Node];
const glyph = kids(icon.id)[0] as Node;
run("Make the setting row a component", [
  { op: "set", id: row.id, name: "Setting row", props: { component: true } },
]);
for (const name of ["Language", "Storage"]) {
  const old = named(name);
  const [oIcon, oLabel, oValue] = kids(old.id) as [Node, Node, Node];
  const oGlyph = kids(oIcon.id)[0] as Node;
  const props: Record<string, unknown> = {
    component: row.id,
    w: "fill",
    [`o:${label.id}:content`]: oLabel.props.content,
    [`o:${value.id}:content`]: oValue.props.content,
    [`o:${glyph.id}:d`]: oGlyph.props.d,
  };
  if (JSON.stringify(oIcon.props.fills) !== JSON.stringify(icon.props.fills)) {
    props[`o:${icon.id}:fills`] = oIcon.props.fills;
    props[`o:${icon.id}:bind`] = oIcon.props.bind ?? null;
  }
  if (JSON.stringify(oGlyph.props.strokes) !== JSON.stringify(glyph.props.strokes)) {
    props[`o:${glyph.id}:strokes`] = oGlyph.props.strokes;
    props[`o:${glyph.id}:bind`] = oGlyph.props.bind ?? {};
  }
  for (const [k, v] of Object.entries(props)) if (v === null) delete props[k];
  run(`${name} is a setting row`, [
    { op: "create", kind: "instance", name, at: { parent: old.parent as Id, after: old.id }, props },
    { op: "delete", id: old.id },
  ]);
}
void chevron;

// the "Toggle" component and its instances; they override their alignment and fill where they differ
const toggle = named("Toggle (on)", named("Notifications").id);
run("Make the toggle a component", [
  { op: "set", id: toggle.id, name: "Toggle", props: { component: true } },
]);
for (const [rowName, on] of [
  ["Let agents edit", true],
  ["Ask before deleting", false],
] as const) {
  const old = kids(named(rowName).id).find((n) => n.name.startsWith("Toggle")) as Node;
  run(`${rowName} has a toggle`, [
    {
      op: "create",
      kind: "instance",
      name: on ? "Toggle (on)" : "Toggle (off)",
      at: { parent: old.parent as Id, after: old.id },
      // the agents' toggle is rose, not the person's ultramarine
      props: {
        component: toggle.id,
        ...(on ? {} : { mainAlign: "start" }),
        ...(JSON.stringify(old.props.fills) === JSON.stringify(toggle.props.fills)
          ? {}
          : { fills: old.props.fills, bind: {} }),
      },
    },
    { op: "delete", id: old.id },
  ]);
}

writeFileSync("fixtures/settings-system.klein", serialize(session.doc));
console.log(`fixtures/settings-system.klein: ${session.doc.nodes.size} nodes`);
