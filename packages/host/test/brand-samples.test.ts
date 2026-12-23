// M16 brand guard on the eval's run 1 file, with a kit made from its own variables: exactly the issues checked by
// hand from the file (v1-product.md §13.4).
import { readFileSync } from "node:fs";
import { type Doc, type Id, lint, parse } from "@klein/core";
import { stillEnv } from "../src/still.ts";

/**
 * Checked by hand from docs/evaluation/samples/run1-landing.klein, in paint order. The rules: the palette is the
 * file's 13 colour variables, the grid its spacing variables' 8px (8 to 120, every one a multiple of 8), contrast
 * AA. It has no type variables or styles, so no size or weight rule.
 *
 * brand-colour: one. The file writes 17 colours outside its variables; 13 are a variable's colour (or one with
 * alpha, #14504D40 and #FFFFFF26, which the palette compares without it). Of the other four, #2A7F7A is the first
 * stop of Product Visual's gradient, ΔE 5.8 from sea (#1F6F6B); #FBFAF7, the Sidebar's fill, is ΔE 1.8 from white,
 * inside the tolerance of 2; #0A2A2833 is App Window's shadow, which is not brand colour.
 *
 * brand-grid: every fixed w or h off the 8px grid, and no x or y: no layer below a screen sets x or y outside
 * an auto layout, and a screen's own place on the canvas is not the grid's.
 * Hairlines (Divider h 1), 20px icons and avatars, 10px dots and the small bars and waves are off a strict 8px
 * grid by design: the list is what the rule says, not a verdict on the file. Feature Card's waves and bars are
 * hidden in the component and shown by two of its instances, so they are reported there only, by NodeAddr; its
 * Glyph Ring is shown in the component and in Slot finder, and hidden in the other two. Pricing Card's Divider is
 * in all three plans.
 *
 * brand-contrast at AA: none, as the M12 contrast list has none for run 1 (docs/evaluation/contrast-m12.md).
 */
const EXPECTED = `
n_65s3sy brand-grid Glyph Ring: w 20, h 20
n_nvwyn5 brand-grid Divider: h 1
n_wilxt2 brand-grid Wave 1: h 3
n_64qbwl brand-grid Wave 2: w 10, h 3
n_44n7n4 brand-colour Product Visual: #2A7F7A
n_u7muct brand-grid Dot: w 10, h 10
n_6jyvtb brand-grid Dot: w 10, h 10
n_scjdwb brand-grid Dot: w 10, h 10
n_osypfz brand-grid Sidebar: w 100
n_qnvffc brand-grid Nav Item Active: h 22
n_xfhezd brand-grid Avatar: w 20, h 20
n_6uk6am brand-grid Avatar: w 20, h 20
n_k7k5ko brand-grid Avatar: w 20, h 20
n_5272j5 brand-grid Week Grid: h 268
n_asegbe brand-grid Event: h 100
n_23wzao brand-grid Spacer: h 22
n_xpx3fs brand-grid Event: h 44
n_2bd4bo brand-grid Event: h 76
n_pwf3jc brand-grid Event: h 92
n_dufh7v brand-grid Event: h 52
n_d25uz4 brand-grid Track: h 6
n_pwuufc brand-grid Progress: w 260
n_d73vgr/n_65s3sy brand-grid Glyph Ring: w 20, h 20
n_fi3zkn/n_elxoly brand-grid Wave 1: w 22, h 4
n_fi3zkn/n_3lv4kb brand-grid Wave 2: w 14, h 4
n_fi3zkn/n_rrd7sn brand-grid Wave 3: h 4
n_z4mibu/n_3kx2oo brand-grid Bar 1: w 5, h 10
n_z4mibu/n_ayj2zd brand-grid Bar 2: w 5, h 20
n_z4mibu/n_waos5z brand-grid Bar 3: w 5, h 14
n_3p6xqe/n_nvwyn5 brand-grid Divider: h 1
n_x4gnze/n_nvwyn5 brand-grid Divider: h 1
n_bliwtc/n_nvwyn5 brand-grid Divider: h 1
n_2lel4w brand-grid Wave 1: h 3
n_jdnft7 brand-grid Wave 2: w 10, h 3
n_4ozupb brand-grid Divider: h 1
`
  .trim()
  .split("\n");

test("run 1 with a kit made from its own variables reports exactly the hand-checked list", async () => {
  const env = await stillEnv("/nonexistent");
  const r = parse(JSON.parse(readFileSync("docs/evaluation/samples/run1-landing.klein", "utf8")));
  if (!r.ok) throw new Error("run 1 does not parse");
  const vars = [...r.doc.nodes.values()].filter((n) => n.kind === "variable");
  const palette = vars.flatMap((n) => (typeof n.props.value === "string" ? [n.props.value] : []));
  expect(palette).toHaveLength(13);
  const nodes = new Map(r.doc.nodes);
  const root = nodes.get(r.doc.root);
  if (!root) throw new Error("no root");
  nodes.set(root.id, { ...root, props: { brand: { palette, grid: 8, contrast: "AA" } } });
  const doc: Doc = { ...r.doc, nodes };
  const found = lint(doc, "p1" as Id, env)
    .filter((i) => i.code.startsWith("brand-"))
    .map((i) => {
      const name = doc.nodes.get((i.id.split("/").at(-1) ?? i.id) as Id)?.name;
      const what = i.code === "brand-grid" ? i.message.replace(/ (is|are) off.*/, "") : i.message.slice(0, 7);
      return `${i.id} ${i.code} ${name}: ${what}`;
    });
  expect(found).toEqual(EXPECTED);
}, 60_000);
