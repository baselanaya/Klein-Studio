import "./styles.css";
import type { Id } from "@klein/core";
import { createRenderer } from "@klein/render";
import mono400 from "@klein/render/fonts/CommitMono-400.otf?url";
import mono700 from "@klein/render/fonts/CommitMono-700.otf?url";
import hanken from "@klein/render/fonts/HankenGrotesk.ttf?url";
import CanvasKitInit from "canvaskit-wasm";
import wasm from "canvaskit-wasm/bin/canvaskit.wasm?url";
import { createRoot } from "react-dom/client";
import { createAssets } from "./assets.ts";
import { type FramesHook, type RenderHook, recording, remoteDoc } from "./doc-client.ts";
import { createDocFonts } from "./fonts.ts";
import { framePixels, stillPng } from "./stage.ts";
import { createStore } from "./store.ts";
import { App, Stopped } from "./ui/app.tsx";

const root = createRoot(document.getElementById("app") as HTMLElement);
const params = new URLSearchParams(location.search);
const key = params.get("doc");
/** The daemon's own headless browser: no interface, only stills (host/headless.ts). */
const renderMode = params.get("render") === "1";

async function start(doc: string) {
  const bytes = (url: string) => fetch(url).then((r) => r.arrayBuffer());
  const [ck, ...data] = await Promise.all([
    CanvasKitInit({ locateFile: () => wasm }),
    bytes(hanken),
    bytes(mono400),
    bytes(mono700),
  ]);
  const families = ["Hanken Grotesk", "Commit Mono", "Commit Mono"];
  const fonts = data.map((d, i) => ({ family: families[i] as string, data: d }));
  const assets = createAssets(ck, doc);
  const renderer = createRenderer(ck, fonts, assets.bytes);
  // the renderer's measurer changes when a document font arrives; whoever holds env reads the current one
  const env = {
    get text() {
      return renderer.text;
    },
    assets,
  };
  const docFonts = createDocFonts(doc, renderer, () => assets.onLoad());
  const store = createStore();
  // a still the daemon asks for: painted here, posted back by its one-time id
  const onRender: RenderHook = (ask, d, fail) =>
    docFonts
      .load(d)
      .then(() => stillPng({ renderer, env }, d, ask.target as Id, ask.t, ask.maxSide))
      .then((png) =>
        fetch(`/rendered/${ask.id}`, {
          method: "POST",
          body: png as BufferSource,
          headers: { "Content-Type": "image/png" },
        }),
      )
      .then((r) => {
        if (!r.ok) fail(`the picture was refused (${r.status})`);
      })
      .catch((e: unknown) => fail(e instanceof Error ? e.message : "the still could not be painted"));
  // a video's frames, for the daemon's encoder: each posted in order, the next painted while one uploads
  const onFrames: FramesHook = async (ask, d, fail) => {
    const paint = (i: number) =>
      framePixels({ renderer, env }, d, ask.target as Id, i / ask.fps, ask.w, ask.h);
    try {
      await docFonts.load(d); // every frame in the document's own fonts, the first one too
      let next = paint(0);
      for (let i = 0; i < ask.frames; i++) {
        const sent = fetch(`/frames/${ask.id}/${i}`, {
          method: "POST",
          body: (await next) as BufferSource,
          headers: { "Content-Type": "application/octet-stream" },
        });
        if (i + 1 < ask.frames) next = paint(i + 1);
        if (!(await sent).ok) return void next.catch(() => {}); // cancelled: the daemon knows
      }
    } catch (e) {
      fail(e instanceof Error ? e.message : "the frames could not be painted");
    }
  };
  const remote = remoteDoc(
    `${location.origin.replace(/^http/, "ws")}/ws?doc=${encodeURIComponent(doc)}`,
    WebSocket,
    onRender,
    onFrames,
  );
  remote.subscribe(() => {
    if (remote.doc) void docFonts.load(remote.doc);
  });
  if (renderMode) {
    root.render(<Stopped title="Klein render" body="This tab paints stills for the Klein daemon." />);
    return;
  }
  const client = recording(remote, () => {
    const s = store.get();
    return s.recording && !s.playing && s.page ? { scene: s.page, t: s.t } : null;
  });
  root.render(<App client={client} store={store} ck={ck} renderer={renderer} env={env} assets={assets} />);
}

if (!key) {
  root.render(
    <Stopped
      title="No document to show"
      body="Run klein open with a .klein file, or ask your agent to open one."
    />,
  );
} else {
  start(key).catch(() =>
    root.render(
      <Stopped
        title="The canvas could not start"
        body="This browser did not load the drawing engine. Reload the page; if it happens again, try a current Chrome, Firefox or Safari."
      />,
    ),
  );
}
