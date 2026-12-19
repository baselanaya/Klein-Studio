import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Doc, emptyDoc, evaluate, type Id, type Op, openSession } from "@klein/core";
import { checkSvg } from "../src/import-svg.ts";
import { assetStore } from "../src/index.ts";
import { lowerFor } from "../src/lower.ts";
import "../src/lower-markup.ts";

const assetsDir = join(mkdtempSync(join(tmpdir(), "klein-svg-")), "doc.klein.assets");
const bytes = (s: string) => new TextEncoder().encode(s);
const actor = { kind: "agent", id: "test" } as const;

/** Applies ops (lowered) to a fresh document; returns the result and the warnings. */
async function apply(ops: unknown[]) {
  const { lower, warnings } = await lowerFor(assetsDir);
  const s = openSession(emptyDoc("t"));
  const r = s.apply({ actor, label: "import", ops: ops as Op[] }, { lower });
  return { r, warnings, doc: s.doc as Doc };
}

describe("checkSvg", () => {
  test("size and warnings of a readable file", () => {
    expect(checkSvg(bytes(`<svg width="24" height="12"><script/></svg>`))).toEqual({
      width: 24,
      height: 12,
      warnings: ["scripts are dropped"],
    });
  });
  test("refuses with a plain message", () => {
    expect(() => checkSvg(bytes(`<!DOCTYPE svg><svg/>`))).toThrow(/DOCTYPE/);
    expect(() => checkSvg(new Uint8Array([0x3c, 0x73, 0x76, 0x67, 0xff, 0x2f, 0x3e]))).toThrow(
      "not UTF-8 text",
    );
  });
  test("a malformed layout hint is warned about, never run", () => {
    const svg = `<svg width="1" height="1"><metadata id="klein-layout">{"version":1,"layers":{"a":{"x":"1"}}}</metadata></svg>`;
    expect(checkSvg(bytes(svg)).warnings[0]).toMatch(/^the layout hint is not read/);
    const notJson = `<svg width="1" height="1"><metadata id="klein-layout">alert(1)</metadata></svg>`;
    expect(checkSvg(bytes(notJson)).warnings).toEqual(["the layout hint is not JSON and is not read"]);
  });
});

describe("markup svg", () => {
  test("text or an asset hash becomes layers under at, with the op's ref on the root", async () => {
    const svg = `<svg width="40" height="20"><rect width="10" height="10" fill="red"/><g><circle cx="30" cy="10" r="5"/><path d="M0 0h1" filter="url(#x)"/></g></svg>`;
    const { r, warnings, doc } = await apply([
      { op: "markup", ref: "$icon", at: { parent: "p1" }, svg },
      { op: "set", id: "$icon", props: { x: 100 } },
    ]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(Object.keys(r.refs)).toEqual(["$icon"]);
    const root = doc.nodes.get(r.refs.$icon as Id);
    expect(root).toMatchObject({ kind: "frame", name: "SVG", props: { w: 40, h: 20, x: 100 } });
    expect([...doc.nodes.values()].map((n) => n.kind).sort()).toEqual(
      ["document", "page", "frame", "rect", "group", "ellipse", "path"].sort(),
    );
    expect(warnings).toEqual(["filters are dropped"]);

    const hash = assetStore(assetsDir).add(bytes(svg));
    const again = await apply([{ op: "markup", at: { parent: "p1" }, svg: hash }]);
    expect(again.r.ok).toBe(true);
    const missing = await apply([{ op: "markup", at: { parent: "p1" }, svg: "a".repeat(64) }]);
    expect(missing.r.ok).toBe(false);
  });

  test("a refused SVG is a problem on its op and nothing is applied", async () => {
    const { r } = await apply([
      { op: "create", kind: "rect", at: { parent: "p1" } },
      { op: "markup", at: { parent: "p1" }, svg: `<!DOCTYPE x [<!ENTITY a "b">]><svg/>` },
    ]);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.problems).toEqual([
      expect.objectContaining({ opIndex: 1, path: "svg", message: expect.stringMatching(/DOCTYPE/) }),
    ]);
  });

  test("two imports in one batch do not clash", async () => {
    const svg = `<svg width="4" height="4"><g><rect width="1" height="1"/></g></svg>`;
    const { r } = await apply([
      { op: "markup", at: { parent: "p1" }, svg },
      { op: "markup", at: { parent: "p1" }, svg },
    ]);
    expect(r.ok).toBe(true);
  });

  test("round trip: a Figma-style SVG with a layout hint comes back as auto-layout frames, boxes within 1 px", async () => {
    // a card: a column with padding 16 and gap 12, holding a title bar (a row, hug height, fill width) and a body
    const hint = {
      version: 1,
      layers: {
        Card: {
          x: 0,
          y: 0,
          width: 240,
          height: 156,
          layout: "column",
          gap: 12,
          padding: [16, 16, 16, 16],
          radius: 12,
          clip: true,
        },
        Bar: {
          x: 16,
          y: 16,
          width: 208,
          height: 32,
          layout: "row",
          gap: 8,
          padding: [4, 0, 4, 0],
          crossAlign: "center",
          w: "fill",
          h: "hug",
        },
        Dot: { x: 16, y: 20, width: 24, height: 24 },
        Label: { x: 48, y: 26, width: 176, height: 12, w: "fill" },
        Body: { x: 16, y: 60, width: 208, height: 80, w: "fill" },
      },
    };
    const svg = `<svg width="240" height="156" viewBox="0 0 240 156" fill="none" xmlns="http://www.w3.org/2000/svg">
<g id="Card" clip-path="url(#clip0_1_2)">
<rect width="240" height="156" rx="12" fill="white"/>
<g id="Bar">
<circle id="Dot" cx="28" cy="32" r="12" fill="#7C5CFF"/>
<rect id="Label" x="48" y="26" width="176" height="12" rx="6" fill="#D9D9D9"/>
</g>
<rect id="Body" x="16" y="60" width="208" height="80" rx="8" fill="#EEF0F4"/>
</g>
<defs>
<metadata id="klein-layout">${JSON.stringify(hint)}</metadata>
<clipPath id="clip0_1_2"><rect width="240" height="156" rx="12" fill="white"/></clipPath>
</defs>
</svg>`;
    const { r, doc } = await apply([{ op: "markup", ref: "$card", at: { parent: "p1" }, svg }]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const byName = (name: string) =>
      [...doc.nodes.values()].find((n) => n.name === name) as { id: Id; props: Record<string, unknown> };
    expect(byName("Card").props).toMatchObject({
      layout: "column",
      gap: 12,
      padding: [16, 16, 16, 16],
      clip: true,
      radius: 12,
      fills: [{ kind: "solid", color: "#FFFFFF" }],
    });
    expect(byName("Bar").props).toMatchObject({ layout: "row", w: "fill", h: "hug", crossAlign: "center" });
    expect(byName("Label").props.w).toBe("fill");
    const { env } = await import("../src/still.ts").then(async (m) => ({ env: await m.stillEnv(assetsDir) }));
    const scene = evaluate(doc, r.refs.$card as Id, 0, env);
    for (const [name, h] of Object.entries(hint.layers).filter(([n]) => n !== "Card")) {
      const layer = scene.layers.find((l) => l.addr === byName(name).id);
      const rect = layer?.rect ?? { x: Number.NaN, y: 0, w: 0, h: 0 };
      for (const [k, v] of [
        ["x", h.x],
        ["y", h.y],
        ["w", h.width],
        ["h", h.height],
      ] as const)
        expect(Math.abs(rect[k] - v), `${name}.${k}`).toBeLessThanOrEqual(1);
    }
  });
});
