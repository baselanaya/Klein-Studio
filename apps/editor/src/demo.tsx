// The hosted demo (`vite build --mode demo`): the editor itself, with the document in this tab. `localDoc` runs
// @klein/core's Session here in place of the daemon's WebSocket, so edits, undo and redo are core's own; export is
// WebCodecs (export-browser.ts). Nothing is sent anywhere: no WebSocket, no upload, no settings file. A service
// worker (sw.js, written by the build) keeps every file, so the page reloads and edits offline after one visit.
import "./styles.css";
import { parse } from "@klein/core";
import { createRenderer } from "@klein/render";
import mono400 from "@klein/render/fonts/CommitMono-400.otf?url";
import mono700 from "@klein/render/fonts/CommitMono-700.otf?url";
import hanken from "@klein/render/fonts/HankenGrotesk.ttf?url";
import CanvasKitInit from "canvaskit-wasm";
import wasm from "canvaskit-wasm/bin/canvaskit.wasm?url";
import { createRoot } from "react-dom/client";
import { createAssets, type ReadAsset } from "./assets.ts";
import { localDoc, recording } from "./doc-client.ts";
import { createDocFonts } from "./fonts.ts";
import { setKeys } from "./keymap.ts";
import { applyLook } from "./look.ts";
import { DEFAULT_SETTINGS } from "./settings.ts";
import { createStore } from "./store.ts";
import { App } from "./ui/app.tsx";
import { Stopped } from "./ui/stopped.tsx";

/** The templates `klein new` offers, each its own small chunk: fictional, and with no asset files. */
const SAMPLES = import.meta.glob<string>("../../../packages/host/templates/*.klein", {
  query: "?raw",
  import: "default",
});
const sampleOf = (path: string) => path.slice(path.lastIndexOf("/") + 1, -".klein".length);
const FIRST = "landing";

const root = createRoot(document.getElementById("app") as HTMLElement);
const nothing: ReadAsset = () => Promise.reject(new Error("the samples have no files"));

function Note({ shown }: { shown: string }) {
  return (
    <span className="c-3 trunc">
      The demo keeps the document in this tab and sends nothing. Agents, approvals and images need Klein on
      your computer: <code>npx klein-studio open</code>. Samples:{" "}
      {Object.keys(SAMPLES)
        .map(sampleOf)
        .map((s, i) => (
          <span key={s}>
            {i > 0 && ", "}
            {s === shown ? (
              <b>{s.replace(/-/g, " ")}</b>
            ) : (
              <a href={`?sample=${s}`}>{s.replace(/-/g, " ")}</a>
            )}
          </span>
        ))}
    </span>
  );
}

async function start(sample: string) {
  const load = SAMPLES[`../../../packages/host/templates/${sample}.klein`];
  if (!load) throw new Error(`no sample ${sample}`);
  const bytes = (url: string) => fetch(url).then((r) => r.arrayBuffer());
  const [text, ck, ...data] = await Promise.all([
    load(),
    CanvasKitInit({ locateFile: () => wasm }),
    bytes(hanken),
    bytes(mono400),
    bytes(mono700),
  ]);
  const read = parse(JSON.parse(text));
  if (!read.ok) throw new Error(`the sample ${sample} does not parse`);
  const families = ["Hanken Grotesk", "Commit Mono", "Commit Mono"];
  const fonts = data.map((d, i) => ({ family: families[i] as string, data: d }));
  const name = `${sample}.klein`;
  // shortcut: a dropped or pasted image is refused, as nothing here keeps files; keep them in the tab by hash if
  // the demo should take images
  const assets = createAssets(ck, name, nothing, () =>
    Promise.reject(new Error("Images need Klein on your computer: the demo keeps only its samples")),
  );
  const renderer = createRenderer(ck, fonts, assets.bytes);
  const env = {
    get text() {
      return renderer.text;
    },
    assets,
  };
  await createDocFonts(name, renderer, () => assets.onLoad(), nothing).load(read.doc);
  const store = createStore();
  const client = recording(localDoc(read.doc, name), () => {
    const s = store.get();
    return s.recording && !s.playing && s.page ? { scene: s.page, t: s.t } : null;
  });
  applyLook(DEFAULT_SETTINGS);
  setKeys(DEFAULT_SETTINGS.keys);
  root.render(
    <App
      client={client}
      store={store}
      ck={ck}
      renderer={renderer}
      env={env}
      assets={assets}
      settings={DEFAULT_SETTINGS}
      inTab={<Note shown={sample} />}
    />,
  );
}

// a second visit, or a reload with no network, is served from what the worker kept
navigator.serviceWorker?.register("./sw.js").catch(() => {}); // none in `vite dev`: online only
start(new URLSearchParams(location.search).get("sample") ?? FIRST).catch(() =>
  root.render(
    <Stopped
      title="The demo could not start"
      body="This browser did not load the drawing engine or the sample. Reload the page; if it happens again, try a current Chrome, Firefox or Safari."
    />,
  ),
);
