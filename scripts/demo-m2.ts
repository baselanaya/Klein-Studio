// The M2 acceptance demo: what an agent does with Klein's MCP server, scripted so it can be re-run.
// It starts `klein mcp` in a temp workspace, designs a mobile settings screen in batches with the design
// system's tokens, reads the lint the tools return, fixes what they report, and renders the final still.
//
//   node scripts/demo-m2.ts          writes docs/demo/m2-settings.png and fixtures/settings.klein
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { colors, primitives, radius, shadows, space } from "@klein/tokens";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const t = colors;
const s = space;
const solid = (color: string) => [{ kind: "solid", color }];
const sm = shadows.sm.map(({ x, y, blur, color }) => ({ x, y, blur, color }));
const UI = "Hanken Grotesk";
const MONO = "Commit Mono";

type Props = Record<string, unknown>;
type Op = Record<string, unknown>;
let refs = 0;
const ref = () => `$r${++refs}`;
/** Ops that create one node and, under it, whatever `children` returns for its ref. */
const node = (
  kind: string,
  name: string,
  parent: string,
  props: Props,
  children: (self: string) => Op[] = () => [],
): Op[] => {
  const self = ref();
  return [{ op: "create", ref: self, kind, name, at: { parent }, props }, ...children(self)];
};
const text = (
  name: string,
  parent: string,
  content: string,
  size: number,
  weight: number,
  color: string,
  more: Props = {},
) => node("text", name, parent, { content, size, weight, font: UI, fills: solid(color), ...more });
const icon = (parent: string, d: string, color: string) =>
  node("path", "Glyph", parent, { w: 16, h: 16, d, strokes: solid(color), strokeWidth: 1.5 });

const GLYPH = {
  chevron: "M6 3 L11 8 L6 13",
  sun: "M8 5 a3 3 0 1 0 0 6 a3 3 0 1 0 0 -6 Z M8 1 V2.5 M8 13.5 V15 M1 8 H2.5 M13.5 8 H15 M3 3 L4.1 4.1 M11.9 11.9 L13 13 M3 13 L4.1 11.9 M11.9 4.1 L13 3",
  bell: "M4 11.5 V7.5 a4 4 0 0 1 8 0 V11.5 L13 12.5 H3 Z M6.5 14.5 H9.5",
  globe: "M8 2 a6 6 0 1 0 0 12 a6 6 0 1 0 0 -12 Z M2 8 H14 M8 2 C5.5 4 5.5 12 8 14 M8 2 C10.5 4 10.5 12 8 14",
  spark: "M8 1.5 L9.6 6.4 L14.5 8 L9.6 9.6 L8 14.5 L6.4 9.6 L1.5 8 L6.4 6.4 Z",
  shield: "M8 1.5 L13 3.5 V8 C13 11 10.8 13.3 8 14.5 C5.2 13.3 3 11 3 8 V3.5 Z",
  disk: "M3 4.5 a5 2 0 0 0 10 0 a5 2 0 0 0 -10 0 V11.5 a5 2 0 0 0 10 0 V4.5 M3 8 a5 2 0 0 0 10 0",
  exit: "M6.5 2.5 H3 V13.5 H6.5 M6.5 8 H14 M11 5 L14 8 L11 11",
};

const toggle = (parent: string, on: boolean, color: string) =>
  node(
    "frame",
    on ? "Toggle (on)" : "Toggle (off)",
    parent,
    {
      w: 44,
      h: 26,
      radius: 13,
      fills: solid(on ? color : t.border.control),
      layout: "row",
      padding: [2, 2, 2, 2],
      mainAlign: on ? "end" : "start",
    },
    (self) => node("ellipse", "Knob", self, { w: 22, h: 22, fills: solid(primitives.white), shadows: sm }),
  );
const value = (parent: string, content: string, mono = false) => [
  ...text("Value", parent, content, mono ? 13 : 15, 400, t.text.secondary, mono ? { font: MONO } : {}),
  ...icon(parent, GLYPH.chevron, t.text.tertiary),
];
const row = (
  parent: string,
  label: string,
  glyph: string,
  role: { text: string; tint: string },
  trailing: (self: string) => Op[],
  labelColor = t.text.primary,
) =>
  node(
    "frame",
    label,
    parent,
    { w: "fill", h: 52, layout: "row", gap: s[3], padding: [0, s[4], 0, s[3]], crossAlign: "center" },
    (self) => [
      ...node(
        "frame",
        "Icon",
        self,
        {
          w: 28,
          h: 28,
          radius: radius.lg,
          fills: solid(role.tint),
          layout: "row",
          mainAlign: "center",
          crossAlign: "center",
        },
        (tile) => icon(tile, glyph, role.text),
      ),
      ...text("Label", self, label, 15, 500, labelColor, { w: "fill" }),
      ...trailing(self),
    ],
  );
const divider = (parent: string) =>
  node("frame", "Divider", parent, { w: "fill", h: 1, layout: "row", padding: [0, 0, 0, 52] }, (self) =>
    node("rect", "Line", self, { w: "fill", h: 1, fills: solid(t.border.subtle) }),
  );
const card = {
  w: "fill",
  h: "hug",
  fills: solid(t.surface.raised),
  radius: radius.xl,
  strokes: solid(t.border.subtle),
  strokeWidth: 1,
  shadows: sm,
};
/** A titled group: a small heading and a card of rows. */
const section = (
  parent: string,
  title: string,
  rows: (cardRef: string) => Op[],
  after: (self: string) => Op[] = () => [],
) =>
  node("frame", title, parent, { w: "fill", h: "hug", layout: "column", gap: s[2] }, (self) => [
    ...node(
      "frame",
      "Heading",
      self,
      { w: "fill", h: "hug", layout: "row", padding: [0, s[1], 0, s[1]] },
      (h) => text("Title", h, title, 13, 600, t.text.tertiary),
    ),
    ...node("frame", "Card", self, { ...card, layout: "column", clip: true }, rows),
    ...after(self),
  ]);

// ---------------------------------------------------------------------------------------------------------

const run = mkdtempSync(join(tmpdir(), "klein-demo-run-"));
const work = mkdtempSync(join(tmpdir(), "klein-demo-"));
const client = new Client({ name: "demo-agent", version: "1" });
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [resolve("packages/mcp/src/cli.ts"), "mcp"],
    cwd: work,
    env: {
      ...(process.env as Record<string, string>),
      KLEIN_RUNTIME_DIR: run,
      KLEIN_STATE_DIR: join(run, "state"),
    },
  }),
);
// biome-ignore lint/suspicious/noExplicitAny: a transcript script reads answers freely
async function call(name: string, args: Record<string, unknown>): Promise<any> {
  const r = (await client.callTool({ name, arguments: args })) as {
    isError?: boolean;
    content: { type: string; text?: string; data?: string }[];
    structuredContent?: unknown;
  };
  const body = r.content.find((c) => c.type === "text")?.text ?? "";
  const shown = { ...args, ...(Array.isArray(args.ops) ? { ops: `[${args.ops.length} ops]` } : {}) };
  console.log(`\n> ${name} ${JSON.stringify(shown)}`);
  if (r.isError) throw new Error(body);
  return { ...(r.structuredContent as object), image: r.content.find((c) => c.type === "image")?.data };
}
const report = (r: {
  rev: number;
  summary: Record<string, number>;
  issues: { code: string; name: string; message: string; hint: string }[];
}) => {
  console.log(`  rev ${r.rev}, ${JSON.stringify(r.summary)}, issues: ${r.issues.length}`);
  for (const i of r.issues) console.log(`  ! ${i.code}: "${i.name}" ${i.message}\n    hint: ${i.hint}`);
};

const doc = "design/settings.klein";
const made = await call("klein_create_document", { doc, name: "Settings" });
console.log(`  created ${made.doc}, page ${made.page}`);
const schema = await call("klein_get_schema", { kinds: ["frame", "text", "path"], fonts: true });
console.log(
  `  ${schema.kinds.length} kinds, ${schema.notes.length} layout notes, fonts: ${schema.fonts.map((f: { family: string }) => f.family).join(", ")}`,
);

// 1. the screen, its status bar, title and profile card
let content = "";
const first = await call("klein_apply", {
  doc,
  label: "Screen, status bar and profile",
  ops: node(
    "frame",
    "Settings",
    made.page,
    { w: 390, h: 844, fills: solid(t.surface.panel), layout: "column", clip: true },
    (screen) => [
      ...node(
        "frame",
        "Status bar",
        screen,
        {
          w: "fill",
          h: 47,
          layout: "row",
          mainAlign: "space-between",
          crossAlign: "center",
          padding: [14, 28, 0, 32],
        },
        (bar) => [
          ...text("Time", bar, "9:41", 16, 600, t.text.primary),
          ...node(
            "frame",
            "Indicators",
            bar,
            { w: "hug", h: "hug", layout: "row", gap: s[1.5], crossAlign: "center" },
            (ind) => [
              ...node(
                "frame",
                "Signal",
                ind,
                { w: "hug", h: "hug", layout: "row", gap: 2, crossAlign: "end" },
                (sig) =>
                  [4, 6, 8, 10].flatMap((h, i) =>
                    node("rect", `Bar ${i + 1}`, sig, { w: 3, h, radius: 1, fills: solid(t.text.primary) }),
                  ),
              ),
              ...node(
                "frame",
                "Battery",
                ind,
                {
                  w: 25,
                  h: 12,
                  radius: radius.sm,
                  strokes: solid(t.border.control),
                  strokeWidth: 1,
                  layout: "row",
                  padding: [2, 2, 2, 2],
                },
                (bat) =>
                  node("rect", "Charge", bat, {
                    w: 16,
                    h: "fill",
                    radius: radius.xs,
                    fills: solid(t.text.primary),
                  }),
              ),
            ],
          ),
        ],
      ),
      ...node(
        "frame",
        "Content",
        screen,
        { w: "fill", h: "fill", layout: "column", gap: s[5], padding: [s[2], s[4], 0, s[4]] },
        (c) => {
          content = c;
          return [
            ...node(
              "frame",
              "Header",
              c,
              { w: "fill", h: "hug", layout: "row", padding: [0, s[1], 0, s[1]] },
              (h) => text("Title", h, "Settings", 32, 700, t.text.primary, { lineHeight: 1.15 }),
            ),
            ...node(
              "frame",
              "Profile",
              c,
              { ...card, layout: "row", gap: s[3], padding: [s[4], s[4], s[4], s[4]], crossAlign: "center" },
              (p) => [
                ...node(
                  "frame",
                  "Avatar",
                  p,
                  {
                    w: 48,
                    h: 48,
                    radius: 24,
                    fills: solid(t.user.solid),
                    layout: "row",
                    mainAlign: "center",
                    crossAlign: "center",
                  },
                  (a) => text("Initials", a, "S", 17, 600, t.user.onSolid),
                ),
                ...node("frame", "Who", p, { w: "fill", h: "hug", layout: "column", gap: 2 }, (w) => [
                  ...text("Name", w, "Studio account", 17, 600, t.text.primary),
                  ...text("Email", w, "studio@example.com", 13, 400, t.text.secondary),
                ]),
                ...node(
                  "frame",
                  "Plan",
                  p,
                  {
                    w: "hug",
                    h: 22,
                    radius: 11,
                    fills: solid(t.user.tint),
                    layout: "row",
                    padding: [0, s[2], 0, s[2]],
                    crossAlign: "center",
                  },
                  (b) => text("Plan name", b, "Pro", 12, 600, t.user.text),
                ),
                ...icon(p, GLYPH.chevron, t.text.tertiary),
              ],
            ),
          ];
        },
      ),
    ],
  ),
});
report(first);
const screen = first.refs.$r1 as string;
content = first.refs[content];

// 2. preferences
report(
  await call("klein_apply", {
    doc,
    label: "Preferences group",
    ops: section(content, "Preferences", (c) => [
      ...row(c, "Appearance", GLYPH.sun, t.user, (r) => value(r, "Dark")),
      ...divider(c),
      ...row(c, "Notifications", GLYPH.bell, t.user, (r) => toggle(r, true, t.user.solid)),
      ...divider(c),
      ...row(c, "Language", GLYPH.globe, t.user, (r) => value(r, "English")),
    ]),
  }),
);

// 3. agents: rose is the agents' colour in the design system. The footnote is created the obvious way, as
// plain text, and that is the mistake the tools catch.
const agents = await call("klein_apply", {
  doc,
  label: "Agents group",
  ops: section(
    content,
    "Agents",
    (c) => [
      ...row(c, "Let agents edit", GLYPH.spark, t.agent, (r) => toggle(r, true, t.agent.solid)),
      ...divider(c),
      ...row(c, "Ask before deleting", GLYPH.shield, t.agent, (r) => toggle(r, false, t.agent.solid)),
    ],
    (sec) =>
      node(
        "frame",
        "Footnote",
        sec,
        { w: "fill", h: "hug", layout: "row", padding: [0, s[1], 0, s[1]] },
        (f) =>
          text(
            "Footnote text",
            f,
            "Agents connect over MCP. Every edit is a transaction you can review and undo.",
            12,
            400,
            t.text.tertiary,
            { lineHeight: 1.35 },
          ),
      ),
  ),
});
report(agents);

// 4. account and the foot of the screen
report(
  await call("klein_apply", {
    doc,
    label: "Account group and footer",
    ops: [
      ...section(content, "Account", (c) => [
        ...row(c, "Storage", GLYPH.disk, { text: t.text.secondary, tint: t.surface.sunken }, (r) =>
          value(r, "2.4 of 5 GB"),
        ),
        ...divider(c),
        ...row(c, "Sign out", GLYPH.exit, t.danger, () => [], t.danger.text),
      ]),
      ...node(
        "frame",
        "Footer",
        screen,
        { w: "fill", h: "hug", layout: "column", gap: s[3], crossAlign: "center", padding: [0, 0, s[2], 0] },
        (f) => [
          ...text("Version", f, "Klein Studio 0.1.0", 11, 400, t.text.tertiary, { font: MONO }),
          ...node("rect", "Home indicator", f, { w: 134, h: 5, radius: 3, fills: solid(t.text.primary) }),
        ],
      ),
    ],
  }),
);

// 5. look at it without pixels, then fix what the check says
const checked = await call("klein_check", { doc, target: screen });
console.log(`  ${checked.issues.length} issue(s)`);
for (const i of checked.issues)
  console.log(`  ! ${i.code}: "${i.name}" (${i.id}) ${i.message}\n    hint: ${i.hint}`);
if (!checked.issues.length) throw new Error("the demo expects the footnote to overflow before it is fixed");
const fixes = checked.issues
  .filter((i: { code: string }) => i.code === "overflow")
  .map((i: { id: string }) => ({ op: "set", id: i.id, props: { w: "fill" } })); // the hint: a fill width wraps the text
report(await call("klein_apply", { doc, label: "Wrap the footnote", ops: fixes }));
const again = await call("klein_check", { doc, target: screen });
console.log(`  ${again.issues.length} issue(s)`);
if (again.issues.length) throw new Error(`still has issues: ${JSON.stringify(again.issues)}`);

// 6. the still
const still = await call("klein_export", {
  doc,
  target: screen,
  format: "png",
  scale: 2,
  save_as: "m2-settings.png",
});
console.log(`  ${still.width} x ${still.height} at rev ${still.rev}, saved as ${still.path}`);
const history = await call("klein_get_history", { doc });
for (const e of history.entries.toReversed()) console.log(`  rev ${e.rev}: ${e.label} (${e.actor.name})`);

cpSync(join(work, "klein-out/m2-settings.png"), "docs/demo/m2-settings.png");
cpSync(join(work, doc), "fixtures/settings.klein");
await client.close();
process.kill(JSON.parse(readFileSync(join(run, "daemon.json"), "utf8")).pid); // the daemon this script started
rmSync(work, { recursive: true });
rmSync(run, { recursive: true, force: true });
console.log("\nwrote docs/demo/m2-settings.png and fixtures/settings.klein");
