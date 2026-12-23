// M16 Task 6: the first frame of each template whose main scene has a stage, as klein_render_image paints it in
// the daemon's browser. The 2D templates' stills are held byte for byte in packages/host/test/templates.test.ts.
import { expect, test } from "@playwright/test";
import { type Klein, look, startKlein } from "./harness.ts";

let klein: Klein;
test.beforeEach(async () => {
  klein = await startKlein();
});
test.afterEach(() => klein.stop());

// the stage is held to the editor's own tolerance, as in stage.spec.ts, on the machine its baselines come from
for (const [template, scene] of [
  ["launch-video", "Launch video"],
  ["launch-kit", "Hero shot"],
] as const)
  test(`${template}: the first frame of ${scene} looks as it did`, async () => {
    test.skip(!!process.env.CI, "baselines are from a machine with a GPU");
    const agent = await klein.agent("claude-code");
    const doc = `${template}.klein`;
    await agent.call("klein_create_document", { doc, template });
    const { nodes } = await agent.call("klein_get_outline", { doc, depth: 1 });
    const target = nodes.find(
      (n: { name: string; kind: string }) => n.kind === "scene" && n.name === scene,
    )?.id;
    const r = await agent.raw("klein_render_image", { doc, target, t: 0, max_px: 960 });
    if (r.isError) throw new Error(r.content[0]?.text);
    const png = Buffer.from(r.content.find((c: { type: string }) => c.type === "image").data, "base64");
    expect(png).toMatchSnapshot(`${template}.png`, look);
  });
