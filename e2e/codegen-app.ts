// Exported code built the way an app builds it: Vite, React and Tailwind, with Klein's own font files. Shared by
// the box comparison (e2e/codegen.spec.ts) and the M9 demo.
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { CodeFile } from "@klein/codegen";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { build, preview } from "vite";

/** Builds the files and serves them; `main` is the body of main.tsx after its imports. Close it when done. */
export async function serveApp(
  // a font file the export copied comes as its bytes
  files: readonly (CodeFile | { path: string; text: Uint8Array })[],
  main = "<Settings />",
  extra: Record<string, Uint8Array> = {},
  imports = `import { Settings } from "./src";`,
) {
  // under node_modules, so react resolves from it and no source scanner picks it up
  mkdirSync(resolve("node_modules/.cache"), { recursive: true });
  // one folder per app: spec files build side by side under several workers
  const app = mkdtempSync(resolve("node_modules/.cache/klein-codegen-app-"));
  for (const f of files) {
    mkdirSync(join(app, "src", f.path, ".."), { recursive: true });
    writeFileSync(join(app, "src", f.path), f.text);
  }
  mkdirSync(join(app, "public"), { recursive: true });
  cpSync("packages/render/fonts", join(app, "public/fonts"), { recursive: true });
  for (const [name, bytes] of Object.entries(extra)) writeFileSync(join(app, "public", name), bytes);
  writeFileSync(
    join(app, "app.css"),
    `@import "./src/theme.css";
@source "./src";
@source "./main.tsx";
@font-face { font-family: "Hanken Grotesk"; src: url("/fonts/HankenGrotesk.ttf"); font-weight: 100 900; }
@font-face { font-family: "Commit Mono"; src: url("/fonts/CommitMono-400.otf"); font-weight: 400; }
@font-face { font-family: "Commit Mono"; src: url("/fonts/CommitMono-700.otf"); font-weight: 700; }
body { margin: 0; }
`,
  );
  writeFileSync(
    join(app, "main.tsx"),
    `import { createRoot } from "react-dom/client";
import "./app.css";
${imports}
createRoot(document.getElementById("root")!).render(${main});
`,
  );
  writeFileSync(
    join(app, "index.html"),
    `<!doctype html><div id="root"></div><script type="module" src="/main.tsx"></script>`,
  );
  const config = { root: app, logLevel: "silent" as const, plugins: [react(), tailwindcss()] };
  await build(config);
  const server = await preview({ ...config, preview: { port: 0, host: "127.0.0.1" } });
  return {
    url: server.resolvedUrls?.local[0] as string,
    dir: app,
    async close() {
      await server.close();
      rmSync(app, { recursive: true, force: true });
    },
  };
}
