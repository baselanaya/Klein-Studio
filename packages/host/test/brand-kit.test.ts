import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { type Ctx, callTool, TOOLS } from "../src/tools.ts";
import { openWorkspace } from "../src/workspace.ts";
import { decodePng, solidPng } from "./png.ts";

let root: string;
let outside: string;
let ctx: Ctx;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "klein-kit-")));
  outside = realpathSync(mkdtempSync(join(tmpdir(), "klein-kit-journal-")));
  ctx = {
    actor: { kind: "agent", id: "a", name: "a" },
    roots: [root],
    workspace: openWorkspace({ journalDir: outside }),
  };
});
afterEach(() => {
  rmSync(root, { recursive: true });
  rmSync(outside, { recursive: true });
});

async function ok(name: string, args: Record<string, unknown>) {
  const r = await callTool(ctx, name, args);
  if ("problems" in r) throw new Error(`${name}: ${JSON.stringify(r.problems)}`);
  const checked = z.strictObject((TOOLS[name] as (typeof TOOLS)[string]).output).safeParse(r.structured);
  if (!checked.success) throw new Error(`${name} output: ${checked.error.message}`);
  // biome-ignore lint/suspicious/noExplicitAny: tests read the answers freely
  return { ...(r.structured as any), image: "images" in r ? r.images?.[0] : undefined };
}
async function codes(name: string, args: Record<string, unknown>) {
  const r = await callTool(ctx, name, args);
  return "problems" in r ? r.problems.map((p) => p.code) : ["ok"];
}

const GREEN = "#1E6B52";
/** The Fernhill kit: a dark mode, a serif display style, a Badge component, a logo, and a cover page that stays. */
async function makeKit() {
  cpSync("fixtures/fonts/NotoSerif-Regular.ttf", join(root, "serif.ttf"));
  writeFileSync(join(root, "logo.png"), solidPng(8, 8, [200, 40, 90]));
  await ok("klein_create_document", { doc: "kit.klein", name: "Fernhill kit" });
  const font = await ok("klein_import_asset", { doc: "kit.klein", path: "serif.ttf" });
  const logo = await ok("klein_import_asset", { doc: "kit.klein", path: "logo.png" });
  const r = await ok("klein_apply", {
    label: "Kit",
    doc: "kit.klein",
    ops: [
      {
        op: "create",
        ref: "$col",
        kind: "collection",
        name: "Colours",
        at: { parent: "doc" },
        props: { modes: ["light", "dark"] },
      },
      {
        op: "create",
        ref: "$green",
        kind: "variable",
        name: "brand",
        at: { parent: "$col" },
        props: { value: GREEN, values: { dark: "#0B2E24" } },
      },
      {
        op: "create",
        ref: "$display",
        kind: "style",
        name: "Display",
        at: { parent: "doc" },
        props: { font: "Noto Serif", size: 40, weight: 400 },
      },
      { op: "create", kind: "frame", name: "Draft", at: { parent: "p1" }, props: { w: 50, h: 50 } },
      { op: "create", ref: "$page", kind: "page", name: "Components", at: { parent: "doc" } },
      {
        op: "create",
        ref: "$badge",
        kind: "frame",
        name: "Badge",
        at: { parent: "$page" },
        props: {
          component: true,
          w: 240,
          h: 80,
          layout: "row",
          padding: [16, 16, 16, 16],
          fills: [{ kind: "solid", color: "#000000" }],
          bind: { "fills[0].color": "$green" },
        },
      },
      {
        op: "create",
        kind: "text",
        name: "Word",
        at: { parent: "$badge" },
        props: { content: "Fernhill", textStyle: "$display", fills: [{ kind: "solid", color: "#FFFFFF" }] },
      },
      { op: "create", kind: "frame", name: "logos", at: { parent: "$page" }, props: { y: 200, w: 8, h: 8 } },
    ],
  });
  await ok("klein_apply", {
    label: "Kit",
    doc: "kit.klein",
    ops: [
      {
        op: "create",
        kind: "image",
        name: "Mark",
        at: { parent: (await byName("kit.klein", "logos")).id },
        props: { asset: logo.hash, w: 8, h: 8 },
      },
    ],
  });
  return { font: font.hash as string, logo: logo.hash as string, badge: r.refs.$badge as string };
}
async function byName(doc: string, name: string): Promise<{ id: string; kind: string }> {
  const found = (await ok("klein_find_nodes", { doc, where: { name } })).matches;
  if (found.length !== 1) throw new Error(`${name}: ${found.length} matches`);
  return found[0];
}
const pixels = (r: { image: { data: string } }) => decodePng(Buffer.from(r.image.data, "base64"));
const hex = (p: { w: number; rgba: Uint8Array }, x: number, y: number) =>
  `#${[...p.rgba.slice((y * p.w + x) * 4, (y * p.w + x) * 4 + 3)].map((v) => v.toString(16).padStart(2, "0")).join("")}`.toUpperCase();

describe("klein_create_document from a brand kit", () => {
  test("acceptance: the new document renders with the kit's fonts and colours", async () => {
    const kit = await makeKit();
    const made = await ok("klein_create_document", { doc: "launch.klein", from: "kit.klein" });
    expect(made).toMatchObject({ doc: "launch.klein", page: "p1", rev: 0 });
    const badge = await byName("launch.klein", "Badge");
    expect(badge.id).not.toBe(kit.badge);
    const placed = await ok("klein_apply", {
      label: "Place",
      doc: "launch.klein",
      ops: [
        {
          op: "create",
          ref: "$b",
          kind: "instance",
          name: "Hero badge",
          at: { parent: "p1" },
          props: { component: badge.id },
        },
      ],
    });
    const ours = pixels(await ok("klein_render_image", { doc: "launch.klein", target: placed.refs.$b }));
    const theirs = pixels(await ok("klein_render_image", { doc: "kit.klein", target: kit.badge }));
    expect(hex(ours, 4, 4)).toBe(GREEN);
    // the word is drawn in the kit's serif, pixel for pixel as the kit draws it
    expect([ours.w, ours.h]).toEqual([theirs.w, theirs.h]);
    expect(Buffer.from(ours.rgba).equals(Buffer.from(theirs.rgba))).toBe(true);
    expect(ours.rgba.some((v, i) => i % 4 === 0 && v > 200)).toBe(true); // some white text was drawn
    const issues = (await ok("klein_check", { doc: "launch.klein", target: "p1" })).issues;
    expect(issues.map((i: { code: string }) => i.code)).not.toContain("missing-font");
    expect(readdirSync(join(root, "launch.klein.assets")).sort()).toEqual(
      [`${kit.font}.ttf`, `${kit.logo}.png`].sort(),
    );
    // and the serif is what made it so: without the copied file the word is drawn another way
    await ok("klein_create_document", { doc: "plain.klein", from: "kit.klein" });
    rmSync(join(root, `plain.klein.assets/${kit.font}.ttf`));
    const plainBadge = (await byName("plain.klein", "Badge")).id;
    const fallback = pixels(await ok("klein_render_image", { doc: "plain.klein", target: plainBadge }));
    expect(Buffer.from(fallback.rgba).equals(Buffer.from(theirs.rgba))).toBe(false);
  });

  test("only the design system comes across, under new ids, and nothing stays linked to the kit", async () => {
    await makeKit();
    await ok("klein_create_document", { doc: "launch.klein", name: "Launch", from: "kit.klein" });
    const text = readFileSync(join(root, "launch.klein"), "utf8");
    const kitText = readFileSync(join(root, "kit.klein"), "utf8");
    expect(text).not.toContain("kit.klein");
    expect(text).not.toContain('"Draft"'); // the cover page's layers stay in the kit
    const outline = await ok("klein_get_outline", { doc: "launch.klein", depth: 1 });
    expect(
      outline.nodes.filter((n: { kind: string }) => n.kind === "page").map((n: { name: string }) => n.name),
    ).toEqual(["Page 1", "Components"]);
    const kitIds = new Set([...kitText.matchAll(/"id":"(n_[a-z0-9]+)"/g)].map((m) => m[1]));
    for (const m of text.matchAll(/"id":"(n_[a-z0-9]+)"/g)) expect(kitIds.has(m[1])).toBe(false);
    // editing the kit afterwards changes nothing in the new document
    const green = await byName("kit.klein", "brand");
    await ok("klein_apply", {
      doc: "kit.klein",
      label: "Red",
      ops: [{ op: "set", id: green.id, props: { value: "#FF0000" } }],
    });
    expect(readFileSync(join(root, "launch.klein"), "utf8")).toBe(text);
    const ours = (
      await ok("klein_get_nodes", { doc: "launch.klein", ids: [(await byName("launch.klein", "brand")).id] })
    ).nodes[0];
    expect(ours.props.value).toBe(GREEN);
  });

  test("a missing, wrong, broken or branch kit, or one without its files, is refused and no file is made", async () => {
    await makeKit();
    writeFileSync(join(root, "notes.txt"), "hello");
    writeFileSync(join(root, "broken.klein"), "{nope");
    cpSync(join(root, "kit.klein"), join(root, "bare.klein")); // its assets stay beside kit.klein
    for (const [from, code] of [
      ["nope.klein", "not-found"],
      ["notes.txt", "bad-path"],
      ["broken.klein", "bad-file"],
      ["kit.klein#idea", "bad-path"],
      ["bare.klein", "missing-asset"],
      ["../x.klein", "outside-root"],
    ]) {
      expect(await codes("klein_create_document", { doc: "new.klein", from }), from).toEqual([code]);
      expect(existsSync(join(root, "new.klein")), from).toBe(false);
      expect(existsSync(join(root, "new.klein.assets")), from).toBe(false);
    }
  });
});
