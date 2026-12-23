// The read-only viewer of a `klein pack` folder: the document embedded in the page, every file the renderer needs
// inlined by the viewer build (vite.config.ts), so it opens from file:// with no daemon, no WebSocket and no request
// outside the page. It is the editor's renderer, assets, fonts and Present mode, with nothing that edits.
import "./styles.css";
import { childrenOf, type Doc, type Env, type Id, type Node, parse } from "@klein/core";
import { createRenderer, type Renderer } from "@klein/render";
import mono400 from "@klein/render/fonts/CommitMono-400.otf?url";
import mono700 from "@klein/render/fonts/CommitMono-700.otf?url";
import hanken from "@klein/render/fonts/HankenGrotesk.ttf?url";
import CanvasKitInit from "canvaskit-wasm";
import wasm from "canvaskit-wasm/bin/canvaskit.wasm?url";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { createAssets, type ReadAsset } from "./assets.ts";
import { createDocFonts } from "./fonts.ts";
import { Present } from "./ui/present.tsx";
import { Stopped } from "./ui/stopped.tsx";

/** What `klein pack` puts in the page's `#klein-pack` script: the file's text and its assets, base64 by hash. */
type Packed = { name: string; doc: string; assets: Record<string, string> };

const root = createRoot(document.getElementById("app") as HTMLElement);

/** Every screen and scene by name; one chosen is presented. */
function Viewer({ doc, name, renderer, env }: { doc: Doc; name: string; renderer: Renderer; env: Env }) {
  const [shown, show] = useState<Id | null>(null);
  const top = childrenOf(doc, doc.root);
  const button = (n: Node) => (
    <li key={n.id}>
      <button type="button" className="k-btn k-btn--secondary" data-node={n.id} onClick={() => show(n.id)}>
        {n.name || n.id}
      </button>
    </li>
  );
  const scenes = top.filter((n) => n.kind === "scene");
  return (
    <main className="k-empty" style={{ minHeight: "100%", alignContent: "center", gap: 24 }}>
      <h4>{name}</h4>
      {top
        .filter((p) => p.kind === "page")
        .map((p) => {
          const screens = childrenOf(doc, p.id).filter((n) => n.kind === "frame" || n.kind === "instance");
          return screens.length ? (
            <section key={p.id} aria-label={p.name}>
              <p className="c-2">{p.name}</p>
              <ul style={{ display: "flex", flexWrap: "wrap", gap: 8, listStyle: "none", padding: 0 }}>
                {screens.map(button)}
              </ul>
            </section>
          ) : null;
        })}
      {scenes.length > 0 && (
        <section aria-label="Scenes">
          <p className="c-2">Scenes</p>
          <ul style={{ display: "flex", flexWrap: "wrap", gap: 8, listStyle: "none", padding: 0 }}>
            {scenes.map(button)}
          </ul>
        </section>
      )}
      {shown && (
        <Present
          key={shown}
          doc={doc}
          start={shown}
          renderer={renderer}
          env={env}
          onClose={() => show(null)}
        />
      )}
    </main>
  );
}

async function start(packed: Packed) {
  const read = parse(JSON.parse(packed.doc));
  if (!read.ok) throw new Error("the packed document does not parse");
  const doc = read.doc;
  const bytes = (url: string) => fetch(url).then((r) => r.arrayBuffer());
  const [ck, ...data] = await Promise.all([
    CanvasKitInit({ locateFile: () => wasm }),
    bytes(hanken),
    bytes(mono400),
    bytes(mono700),
  ]);
  const families = ["Hanken Grotesk", "Commit Mono", "Commit Mono"];
  const fonts = data.map((d, i) => ({ family: families[i] as string, data: d }));
  const embedded: ReadAsset = async (hash) => {
    const b64 = Object.hasOwn(packed.assets, hash) ? packed.assets[hash] : undefined;
    if (b64 === undefined) throw new Error(`${hash} is not in the pack`);
    return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer;
  };
  const assets = createAssets(ck, packed.name, embedded);
  const renderer = createRenderer(ck, fonts, assets.bytes);
  const env = {
    get text() {
      return renderer.text;
    },
    assets,
  };
  await createDocFonts(packed.name, renderer, () => {}, embedded).load(doc);
  root.render(<Viewer doc={doc} name={packed.name} renderer={renderer} env={env} />);
}

const data = document.getElementById("klein-pack")?.textContent;
if (!data)
  root.render(
    <Stopped title="No document to show" body="This page is a Klein pack's viewer; run klein pack." />,
  );
else
  start(JSON.parse(data) as Packed).catch(() =>
    root.render(
      <Stopped
        title="The pack could not be shown"
        body="This browser did not load the drawing engine or the document. Try a current Chrome, Firefox or Safari."
      />,
    ),
  );
