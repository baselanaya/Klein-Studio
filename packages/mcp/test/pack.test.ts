import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { callTool, openWorkspace } from "@klein/host";
import { pack } from "../src/pack.ts";

let dir: string;
let viewer: string;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "klein-pack-")));
  mkdirSync(join(dir, ".git"));
  cpSync("packages/host/templates/launch-kit.klein", join(dir, "kit.klein"));
  // the built viewer is not needed here: its slot is
  viewer = join(dir, "viewer.html");
  writeFileSync(viewer, "<!doctype html><body><!--klein-pack--></body>");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const files = (root: string) =>
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    // pack.json and klein_export name files with "/" on every system
    .map((f) =>
      join(f.parentPath, f.name)
        .slice(root.length + 1)
        .replaceAll("\\", "/"),
    )
    .sort();

test("the launch kit packs: the viewer with the document inside, its code folders, and a hash per file", async () => {
  const r = await pack(join(dir, "kit.klein"), join(dir, "out"), { force: false, viewer });
  const out = join(dir, "out");
  // codegen's own warnings come through, named by folder
  expect(r.warnings.at(-1)).toMatch(/^no video encoder: .*klein doctor/);
  expect(r.warnings.slice(0, -1).every((w) => w.startsWith("code/"))).toBe(true);
  const listed = files(out);
  expect(listed).toContain("index.html");
  expect(listed).toContain("kit.klein");
  expect(listed).toContain("code/plan/Plan.tsx");
  expect(listed).toContain("code/list/index.html");
  const manifest = JSON.parse(readFileSync(join(out, "pack.json"), "utf8"));
  expect(manifest).toMatchObject({ format: "klein-pack", version: 1, document: "kit.klein" });
  expect(Object.keys(manifest.sha256)).toEqual(listed.filter((f) => f !== "pack.json"));
  for (const [f, hash] of Object.entries(manifest.sha256))
    expect(
      createHash("sha256")
        .update(readFileSync(join(out, f)))
        .digest("hex"),
      f,
    ).toBe(hash);
  // the document is in the page, and no `<` in it can close its script
  const html = readFileSync(join(out, "index.html"), "utf8");
  const json = /<script type="application\/json" id="klein-pack">(.*)<\/script>/s.exec(html)?.[1] ?? "";
  expect(json).not.toContain("<");
  expect(JSON.parse(json).doc).toBe(readFileSync(join(dir, "kit.klein"), "utf8"));

  // each code folder is what klein_export writes for the same entry
  const ctx = {
    actor: { kind: "user" as const, id: "t" },
    roots: [dir],
    workspace: openWorkspace({ journalDir: join(dir, ".j") }),
  };
  for (const [folder, target, format] of [
    ["plan", "t_6o", "react"],
    ["list", "t_8t", "html"],
  ] as const) {
    const made = await callTool(ctx, "klein_export", { doc: "kit.klein", target, format, save_as: folder });
    if ("problems" in made) throw new Error(JSON.stringify(made.problems));
    const theirs = join(dir, "klein-out", folder);
    expect(files(join(out, "code", folder))).toEqual(files(theirs));
    for (const f of files(theirs))
      expect(readFileSync(join(out, "code", folder, f)), f).toEqual(readFileSync(join(theirs, f)));
  }

  // two packs of one file: the same hashes
  const again = await pack(join(dir, "kit.klein"), join(dir, "again"), { force: false, viewer });
  expect(again.files).toEqual(manifest.sha256);
});

test("a folder that is not empty is replaced only with force, and never one that holds the document", async () => {
  const out = join(dir, "out");
  mkdirSync(out);
  writeFileSync(join(out, "notes.txt"), "mine");
  await expect(pack(join(dir, "kit.klein"), out, { force: false, viewer })).rejects.toThrow(/not empty/);
  expect(readdirSync(out)).toEqual(["notes.txt"]);
  await pack(join(dir, "kit.klein"), out, { force: true, viewer });
  expect(readdirSync(out)).not.toContain("notes.txt");
  await expect(pack(join(dir, "kit.klein"), dir, { force: true, viewer })).rejects.toThrow(
    /holds the document/,
  );
  await expect(pack(join(dir, "kit.klein"), tmpdir(), { force: true, viewer })).rejects.toThrow(
    /holds the document/,
  );
  expect(readdirSync(dir).filter((f) => f.endsWith(".part"))).toEqual([]);
});

test("images are copied in and embedded; an MP4 per scene is moved in; a gone frame is skipped with a warning", async () => {
  cpSync("fixtures/stills/photo.klein", join(dir, "photo.klein"));
  cpSync("fixtures/stills/photo.klein.assets", join(dir, "photo.klein.assets"), { recursive: true });
  const text = JSON.parse(readFileSync(join(dir, "photo.klein"), "utf8"));
  text.nodes[0].props.code = [{ frame: "n_gone", target: "react", options: {} }];
  text.nodes.push({ id: "n_scene", kind: "scene", name: "Intro", parent: text.root, order: "a5", props: {} });
  writeFileSync(join(dir, "photo.klein"), JSON.stringify(text));
  const filmed: string[] = [];
  const r = await pack(join(dir, "photo.klein"), join(dir, "out"), {
    force: false,
    viewer,
    film: async (scene) => {
      filmed.push(scene);
      const made = join(dir, `${scene}.mp4`);
      writeFileSync(made, "not really a video");
      return made;
    },
  });
  expect(filmed).toEqual(["n_scene"]);
  expect(r.warnings).toEqual([expect.stringContaining('"n_gone" is not a frame')]);
  const [image] = readdirSync(join(dir, "photo.klein.assets"));
  const listed = files(join(dir, "out"));
  expect(listed).toContain(`photo.klein.assets/${image}`);
  expect(listed).toContain("video/intro.mp4");
  expect(readdirSync(dir)).not.toContain("n_scene.mp4"); // moved, not copied
  const html = readFileSync(join(dir, "out", "index.html"), "utf8");
  const packed = JSON.parse(/id="klein-pack">(.*)<\/script>/s.exec(html)?.[1] ?? "{}");
  expect(Buffer.from(Object.values(packed.assets)[0] as string, "base64")).toEqual(
    readFileSync(join(dir, "photo.klein.assets", image as string)),
  );
});

test("klein pack: -o is required, and a folder that is not empty is refused, exit 1", () => {
  const cli = resolve("packages/mcp/src/cli.ts");
  const run = (args: string[]) => spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: "utf8" });
  expect(run(["pack", "kit.klein"]).status).toBe(2);
  mkdirSync(join(dir, "out"));
  writeFileSync(join(dir, "out", "x"), "");
  const r = run(["pack", "kit.klein", "-o", "out"]);
  expect([r.status, r.stderr.trim()]).toEqual([
    1,
    "klein pack: out: exists and is not empty; name a new or an empty folder, or give --force",
  ]);
});
