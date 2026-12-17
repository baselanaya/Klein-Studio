import "./styles.css";
import { createRenderer } from "@klein/render";
import mono400 from "@klein/render/fonts/CommitMono-400.otf?url";
import mono700 from "@klein/render/fonts/CommitMono-700.otf?url";
import hanken from "@klein/render/fonts/HankenGrotesk.ttf?url";
import CanvasKitInit from "canvaskit-wasm";
import wasm from "canvaskit-wasm/bin/canvaskit.wasm?url";
import { createRoot } from "react-dom/client";
import { remoteDoc } from "./doc-client.ts";
import { createStore } from "./store.ts";
import { applyTheme, readTheme } from "./theme.ts";
import { App, Stopped } from "./ui/app.tsx";

applyTheme(readTheme()); // before the first paint, so a pinned theme does not flash the other one
const root = createRoot(document.getElementById("app") as HTMLElement);
const key = new URLSearchParams(location.search).get("doc");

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
  // shortcut: images are not fetched, so an image layer shows its fill only; add an asset route to the
  // editor server when the editor places images (M4).
  const renderer = createRenderer(ck, fonts, () => null);
  const env = { text: renderer.text, assets: { size: () => null } };
  const client = remoteDoc(`${location.origin.replace(/^http/, "ws")}/ws?doc=${encodeURIComponent(doc)}`);
  root.render(<App client={client} store={createStore()} ck={ck} renderer={renderer} env={env} />);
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
