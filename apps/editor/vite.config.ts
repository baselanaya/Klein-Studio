import { createHash } from "node:crypto";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/**
 * The viewer's one page: its script and styles written into it. Chrome loads no module, worker or fetch from a
 * file:// page's folder, so a pack's viewer is one file, everything it reads inside it as data: URLs.
 */
const onePage = (): Plugin => ({
  name: "klein-one-page",
  enforce: "post",
  // last: Vite fills in its own markers in the chunks (its preload helper's) in generateBundle too
  generateBundle: {
    order: "post",
    handler(_, bundle) {
      const page = Object.values(bundle).find((f) => f.type === "asset" && f.fileName === "viewer.html");
      if (page?.type !== "asset") return;
      let html = String(page.source);
      for (const [name, f] of Object.entries(bundle)) {
        const text = f.type === "chunk" ? f.code : name.endsWith(".css") ? String(f.source) : undefined;
        if (text === undefined) continue;
        // a closing tag inside the code would end the element early; `<\/` means the same inside JS strings
        const safe = text.replace(/<\/(script|style)/gi, "<\\/$1");
        const script = new RegExp(`<script type="module"[^>]*src="[^"]*${name}"[^>]*></script>`);
        const style = new RegExp(`<link rel="stylesheet"[^>]*href="[^"]*${name}"[^>]*>`);
        if (script.test(html)) html = html.replace(script, () => `<script type="module">${safe}</script>`);
        else if (style.test(html)) html = html.replace(style, () => `<style>${safe}</style>`);
        else continue;
        delete bundle[name];
      }
      page.source = html;
    },
  },
});

/**
 * The service worker that keeps the demo's files, so it reloads and edits offline (demo.tsx registers it).
 * shortcut: a tab left open across a deploy loses the old build's files when the new worker takes over, so a sample,
 * the 3D stage or the encoder it had not loaded yet fails until it reloads; keep the old cache while a client uses
 * it if deploys become frequent.
 */
const worker = (
  name: string,
  files: readonly string[],
) => `// Written by the demo build (apps/editor/vite.config.ts).
const CACHE = ${JSON.stringify(name)};
const FILES = ${JSON.stringify(files)};
self.addEventListener("install", (e) =>
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())),
);
// the origin may hold other sites' caches (a GitHub Pages user site): only an older demo's are taken away
self.addEventListener("activate", (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("klein-demo-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  ),
);
// every file is named by its content except the page, so a kept copy is the right one; ?sample= is the page's
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((kept) => kept ?? fetch(e.request)));
});
`;
/** The demo's page as index.html, and sw.js listing every file of the build. */
const offline = (): Plugin => ({
  name: "klein-offline",
  enforce: "post",
  generateBundle: {
    order: "post",
    handler(_, bundle) {
      const page = bundle["demo.html"];
      if (page?.type !== "asset") return;
      delete bundle["demo.html"];
      this.emitFile({ type: "asset", fileName: "index.html", source: page.source });
      const files = ["./", ...Object.keys(bundle), "index.html"].map((f) => (f === "./" ? f : `./${f}`));
      const hash = createHash("sha256").update(files.join("\n")).update(String(page.source)).digest("hex");
      this.emitFile({
        type: "asset",
        fileName: "sw.js",
        source: worker(`klein-demo-${hash.slice(0, 16)}`, files),
      });
    },
  },
});

// The daemon serves the editor under a strict Content-Security-Policy: no inline scripts, nothing from elsewhere.
// `--mode viewer` builds the read-only viewer `klein pack` copies instead: one page, everything inline.
// `--mode demo` builds the hosted demo into the static site (`npm run build:site`): relative paths, any folder.
export default defineConfig(({ mode }) =>
  mode === "demo"
    ? {
        plugins: [react(), tailwindcss(), offline()],
        base: "./",
        build: {
          target: "esnext",
          outDir: "../../target/site/demo",
          emptyOutDir: true,
          assetsInlineLimit: 0,
          modulePreload: { polyfill: false },
          rolldownOptions: { input: "demo.html" },
        },
      }
    : mode === "viewer"
      ? {
          plugins: [react(), tailwindcss(), onePage()],
          build: {
            target: "esnext",
            outDir: "dist-viewer",
            assetsInlineLimit: () => true,
            cssCodeSplit: false,
            modulePreload: false,
            rolldownOptions: { input: "viewer.html", output: { codeSplitting: false } },
          },
        }
      : {
          plugins: [react(), tailwindcss()],
          build: { target: "esnext", assetsInlineLimit: 0, modulePreload: { polyfill: false } },
        },
);
