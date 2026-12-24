import "./styles.css";
import type { Id } from "@klein/core";
import { createRenderer } from "@klein/render";
import mono400 from "@klein/render/fonts/CommitMono-400.otf?url";
import mono700 from "@klein/render/fonts/CommitMono-700.otf?url";
import hanken from "@klein/render/fonts/HankenGrotesk.ttf?url";
import CanvasKitInit from "canvaskit-wasm";
import wasm from "canvaskit-wasm/bin/canvaskit.wasm?url";
import { createRoot } from "react-dom/client";
import { createAssets, ownerOnly } from "./assets.ts";
import { type FramesHook, type RenderHook, recording, remoteDoc } from "./doc-client.ts";
import { createDocFonts } from "./fonts.ts";
import type { Told } from "./frame-poster.ts";
import { setKeys } from "./keymap.ts";
import { applyLook } from "./look.ts";
import { DEFAULT_SETTINGS, loadSettings } from "./settings.ts";
import { framePixels, stillPng } from "./stage.ts";
import { createStore } from "./store.ts";
import { App } from "./ui/app.tsx";
import { Stopped } from "./ui/stopped.tsx";

const root = createRoot(document.getElementById("app") as HTMLElement);
const params = new URLSearchParams(location.search);
const key = params.get("doc");
/** The daemon's own headless browser: no interface, only stills (host/headless.ts). */
const renderMode = params.get("render") === "1";
/** A guest let in by `klein share` (M20): the daemon refuses them the owner's things, so this tab asks for none. */
const guest = params.get("guest") === "1";

async function start(doc: string) {
  const bytes = (url: string) => fetch(url).then((r) => r.arrayBuffer());
  const settings: ReturnType<typeof loadSettings> | undefined = renderMode
    ? undefined // a render tab paints stills, not the person's chrome
    : guest
      ? Promise.resolve({ settings: DEFAULT_SETTINGS })
      : loadSettings();
  const [ck, ...data] = await Promise.all([
    CanvasKitInit({ locateFile: () => wasm }),
    bytes(hanken),
    bytes(mono400),
    bytes(mono700),
  ]);
  const families = ["Hanken Grotesk", "Commit Mono", "Commit Mono"];
  const fonts = data.map((d, i) => ({ family: families[i] as string, data: d }));
  const assets = createAssets(ck, doc, undefined, guest ? ownerOnly : undefined);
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
  // a video's frames, for the daemon's encoder: painted here and posted by a worker while the next are painted
  const onFrames: FramesHook = async (ask, d, fail) => {
    const poster = new Worker(new URL("./frame-poster.ts", import.meta.url), { type: "module" });
    const told = new Map<number, (r: Told) => void>();
    poster.onmessage = (e: MessageEvent<Told>) => told.get(e.data.i)?.(e.data);
    const sent: Promise<Told>[] = [];
    // whether the daemon took frame i; no more than three are on their way, as a 4K frame is 33 MB
    const taken = async (i: number) => {
      const r = await sent[i];
      if (r?.error) throw new Error(r.error);
      return r?.ok ?? true;
    };
    try {
      await docFonts.load(d); // every frame in the document's own fonts, the first one too
      for (let i = 0; i < ask.frames; i++) {
        const body = await framePixels({ renderer, env }, d, ask.target as Id, i / ask.fps, ask.w, ask.h);
        if (!(await taken(i - 3))) return; // cancelled: the daemon knows
        sent.push(new Promise((resolve) => told.set(i, resolve)));
        poster.postMessage({ url: `/frames/${ask.id}/${i}`, i, body }, [body.buffer]);
      }
      for (const r of await Promise.all(sent)) if (r.error) throw new Error(r.error);
    } catch (e) {
      fail(e instanceof Error ? e.message : "the frames could not be painted");
    } finally {
      poster.terminate();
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
  const mine = await (settings ?? loadSettings());
  applyLook(mine.settings);
  setKeys(mine.settings.keys);
  root.render(
    <App
      client={client}
      store={store}
      ck={ck}
      renderer={renderer}
      env={env}
      assets={assets}
      settings={mine.settings}
      notice={mine.notice}
      guest={guest}
    />,
  );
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
