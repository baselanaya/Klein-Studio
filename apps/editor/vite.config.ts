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

// The daemon serves the editor under a strict Content-Security-Policy: no inline scripts, nothing from elsewhere.
// `--mode viewer` builds the read-only viewer `klein pack` copies instead: one page, everything inline.
export default defineConfig(({ mode }) =>
  mode === "viewer"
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
