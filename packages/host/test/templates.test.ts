import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { assetsOf, parse } from "@klein/core";
import { buildTemplate } from "../../../scripts/make-templates.ts";
import { type Ctx, callTool, TEMPLATES, templateUrl } from "../src/tools.ts";
import { openWorkspace } from "../src/workspace.ts";

type Name = (typeof TEMPLATES)[number];
type Outline = { nodes: { id: string; name: string; kind: string; parent: string | null }[] };

let root: string;
let ctx: Ctx;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "klein-templates-")));
  ctx = {
    actor: { kind: "agent", id: "a", name: "a" },
    roots: [root],
    workspace: openWorkspace({ journalDir: join(root, ".journal") }),
  };
});
afterEach(() => rmSync(root, { recursive: true }));

async function ok(name: string, args: Record<string, unknown>) {
  const r = await callTool(ctx, name, args);
  if ("problems" in r) throw new Error(`${name}: ${JSON.stringify(r.problems)}`);
  return {
    structured: r.structured as Record<string, unknown>,
    image: "images" in r ? r.images?.[0] : undefined,
  };
}
const file = (name: Name) => readFileSync(fileURLToPath(templateUrl(name)), "utf8");
const template = (name: Name) => {
  const r = parse(JSON.parse(file(name)));
  if (!r.ok) throw new Error(`${name} does not parse`);
  return r.doc;
};
/** A new document from the template, as an agent makes one, and its pages and scenes and their screens. */
async function made(name: Name) {
  const doc = `${name}.klein`;
  await ok("klein_create_document", { doc, template: name });
  const { nodes } = (await ok("klein_get_outline", { doc, depth: 2, limit: 200 })).structured as Outline;
  return { doc, nodes };
}

test.each(TEMPLATES)("%s: the committed file is what scripts/make-templates.ts builds", async (name) => {
  expect(await buildTemplate(name)).toBe(file(name));
});

test.each(TEMPLATES)("%s: a copy, under new ids, passes klein_check with no issue anywhere", async (name) => {
  const kept = template(name);
  // logos are paths and the fonts are bundled: a template has no asset files to copy
  expect(assetsOf(kept)).toEqual([]);
  const { doc, nodes } = await made(name);
  const copy = parse(JSON.parse(readFileSync(join(root, doc), "utf8")));
  if (!copy.ok) throw new Error("the copy does not parse");
  expect(copy.doc.nodes.size).toBe(kept.nodes.size);
  expect([...copy.doc.nodes.keys()].filter((id) => id !== copy.doc.root && kept.nodes.has(id))).toEqual([]);
  const checked = nodes.filter((n) => n.kind === "page" || n.kind === "scene");
  expect(checked.length).toBeGreaterThan(1);
  for (const n of checked) {
    const { issues } = (await ok("klein_check", { doc, target: n.id })).structured;
    expect(issues, `${n.name}`).toEqual([]);
  }
});

test("the kits hold brand rules; launch-video has a calmer scene and an empty music slot", async () => {
  for (const name of ["design-system", "launch-kit"] as const)
    expect(Object.keys(template(name).nodes.get(template(name).root)?.props.brand ?? {}).sort()).toEqual([
      "contrast",
      "grid",
      "palette",
      "sizes",
      "tolerance",
      "weights",
    ]);
  const { doc, nodes } = await made("launch-video");
  const film = nodes.find((n) => n.name === "Launch video");
  const calm = nodes.find((n) => n.name === "Launch video, reduced motion");
  const { nodes: got } = (await ok("klein_get_nodes", { doc, ids: [film?.id], depth: 1 })).structured as {
    nodes: { name: string; kind: string; props: Record<string, unknown> }[];
  };
  expect(got[0]?.props.reducedMotion).toBe(calm?.id);
  const slot = got.filter((n) => n.kind === "audio");
  expect(slot.map((n) => [n.name, n.props.asset])).toEqual([["Music slot", undefined]]);
});

test("template and from together, or a template that does not exist, are refused and leave no file", async () => {
  const codes = async (args: Record<string, unknown>) => {
    const r = await callTool(ctx, "klein_create_document", { doc: "x.klein", ...args });
    return "problems" in r ? r.problems.map((p) => p.code) : ["ok"];
  };
  writeFileSync(join(root, "kit.klein"), file("design-system"));
  expect(await codes({ template: "landing", from: "kit.klein" })).toEqual(["bad-value"]);
  expect(await codes({ template: "brochure" })).toEqual(["bad-value"]);
  expect(existsSync(join(root, "x.klein"))).toBe(false);
});

// Byte for byte, as golden.test.ts: to accept a deliberate change, UPDATE_GOLDENS=1 npx vitest run
// packages/host/test/templates.test.ts, then look at every PNG that changed before committing it. launch-video's
// screen and launch-kit's foundations are drawn by the same code as mobile-app's and design-system's, so they are
// held to those stills; the two videos' first frames are painted by a browser (e2e/templates.spec.ts).
test.each([
  ["mobile-app", "Plan", "mobile-app"],
  ["landing", "Landing", "landing"],
  ["social-square", "Announcement", "social-square"],
  ["social-story", "Question", "social-story"],
  ["design-system", "Foundations", "design-system"],
  ["launch-video", "Plan", "mobile-app"],
  ["launch-kit", "Foundations", "design-system"],
] as const)("%s: %s matches its golden still", async (name, frame, still) => {
  const { doc, nodes } = await made(name);
  const target = nodes.find((n) => n.name === frame && n.kind === "frame")?.id;
  // the size the goldens were drawn at; the default is what the model keeps, tested in tools.test.ts
  const { image } = await ok("klein_render_image", { doc, target, max_px: 1024 });
  if (!image) throw new Error("no image");
  const png = Buffer.from(image.data, "base64");
  const golden = `fixtures/templates/${still}.png`;
  const actual = `fixtures/templates/${name}.actual.png`;
  if (process.env.UPDATE_GOLDENS && name === still) writeFileSync(golden, png);
  const same = existsSync(golden) && png.equals(readFileSync(golden));
  if (same) rmSync(actual, { force: true });
  else writeFileSync(actual, png);
  expect(same, `${golden} differs from this render; compare it with ${actual}`).toBe(true);
});
