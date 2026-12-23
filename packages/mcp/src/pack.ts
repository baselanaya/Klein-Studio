import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { assetsOf, type CodeEntry, childrenOf, type Doc, type Id, parse } from "@klein/core";
import { assetStore, codeFiles } from "@klein/host";

/** Where the viewer's one page is placed in a pack's index.html (apps/editor/viewer.html). */
const SLOT = "<!--klein-pack-->";

/** Films a scene of the document to an MP4 and returns the file's path, which the pack moves into itself. */
export type Film = (scene: Id, n: number) => Promise<string>;

export type Packed = { dir: string; files: Record<string, string>; bytes: number; warnings: string[] };

/** A file or folder name from a layer's name: lower case, letters and digits, unique among `taken`. */
function nameOf(name: string, id: Id, taken: Set<string>): string {
  const plain =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || id;
  let stem = plain;
  for (let k = 1; taken.has(stem); k++) stem = `${plain}-${id}${k === 1 ? "" : `-${k}`}`;
  taken.add(stem);
  return stem;
}

/**
 * `klein pack`: a folder that needs no server. index.html (the read-only viewer, the document and its assets
 * inside it), the document and its assets as files, an MP4 per scene (by `film`; none without it), the code of
 * each entry of the document's `code` manifest, and pack.json, a SHA-256 per file. Written beside `out` and put
 * in its place whole; a folder that is not empty is replaced only with `force`.
 */
export async function pack(
  file: string,
  out: string,
  o: { force: boolean; viewer: string; film?: Film | undefined },
): Promise<Packed> {
  const real = realpathSync(file);
  const text = readFileSync(real, "utf8");
  const read = parse(JSON.parse(text));
  if (!read.ok) throw new Error(`${file}: ${read.problems[0]?.code}: ${read.problems[0]?.message}`);
  const doc: Doc = read.doc;
  mkdirSync(dirname(resolve(out)), { recursive: true });
  const dir = existsSync(out) ? realpathSync(out) : join(realpathSync(dirname(resolve(out))), basename(out));
  const home = dirname(real);
  if (home === dir || home.startsWith(dir + sep))
    throw new Error(`${out}: holds the document; name a folder outside it`);
  if (existsSync(dir) && readdirSync(dir).length && !o.force)
    throw new Error(`${out}: exists and is not empty; name a new or an empty folder, or give --force`);
  const viewer = readFileSync(o.viewer, "utf8");
  if (!viewer.includes(SLOT)) throw new Error(`${o.viewer}: not the Klein viewer; run npm run build`);

  const warnings: string[] = [];
  const files: Record<string, string> = {};
  let bytes = 0;
  const part = join(dirname(dir), `.${basename(dir)}.${process.pid}.part`);
  /** Every file goes through here: inside the pack, never over another, and hashed. */
  const put = (path: string, data: string | Uint8Array) => {
    const to = resolve(part, path);
    if (!to.startsWith(part + sep)) throw new Error(`${path}: outside the pack`);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, data, { flag: "wx" });
    const key = relative(part, to).split(sep).join("/");
    files[key] = createHash("sha256").update(data).digest("hex");
    bytes += typeof data === "string" ? Buffer.byteLength(data) : data.byteLength;
  };
  rmSync(part, { recursive: true, force: true });
  mkdirSync(part);
  try {
    // the document and the files it names, so the pack opens in Klein too
    const name = basename(real);
    const assetsDir = `${real}.assets`;
    const store = assetStore(assetsDir);
    const assets: Record<string, string> = {};
    put(name, text);
    for (const hash of assetsOf(doc)) {
      const found = store.read(hash);
      if (!found) {
        warnings.push(`the asset ${hash} is not beside the document: it is not in the pack`);
        continue;
      }
      put(`${name}.assets/${hash}.${found.ext}`, found.bytes);
      assets[hash] = Buffer.from(found.bytes).toString("base64");
    }
    const title = doc.nodes.get(doc.root)?.name || name;
    // `<` written as \u003c: the JSON cannot end its script element, whatever the document's text holds
    const packed = JSON.stringify({ name: title, doc: text, assets }).replace(/</g, "\\u003c");
    put(
      "index.html",
      viewer.replace(SLOT, () => `<script type="application/json" id="klein-pack">${packed}</script>`),
    );

    const code = (doc.nodes.get(doc.root)?.props.code ?? []) as CodeEntry[];
    const folders = new Set<string>();
    for (const entry of code) {
      const node = doc.nodes.get(entry.frame as Id);
      if (node?.kind !== "frame" && node?.kind !== "instance" && node?.kind !== "scene") {
        warnings.push(
          `code manifest: "${entry.frame}" is not a frame, an instance or a scene any more: skipped`,
        );
        continue;
      }
      const folder = `code/${nameOf(node.name, node.id, folders)}`;
      const made = await codeFiles(doc, node.id, assetsDir, entry.target, entry.options.motion ?? "none");
      for (const w of made.warnings) warnings.push(`${folder}: ${w}`);
      for (const f of made.files) put(`${folder}/${f.path}`, f.bytes);
    }

    const scenes = childrenOf(doc, doc.root).filter((n) => n.kind === "scene");
    if (scenes.length && !o.film)
      warnings.push(
        "no video encoder: the pack has no MP4s. Run klein doctor to see what is missing, then pack again",
      );
    const videos = new Set<string>();
    for (const [n, scene] of scenes.entries()) {
      if (!o.film) break;
      const made = await o.film(scene.id, n);
      put(`video/${nameOf(scene.name, scene.id, videos)}.mp4`, readFileSync(made));
      rmSync(made, { force: true });
    }

    const sorted = Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1)));
    put(
      "pack.json",
      `${JSON.stringify({ format: "klein-pack", version: 1, document: name, sha256: sorted }, null, 2)}\n`,
    );
    delete files["pack.json"];
    if (existsSync(dir)) rmSync(dir, { recursive: true });
    renameSync(part, dir);
    return { dir, files: sorted, bytes, warnings };
  } finally {
    rmSync(part, { recursive: true, force: true });
  }
}
