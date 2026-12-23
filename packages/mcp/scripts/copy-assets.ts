// What the bundle reads at run time and what a published package must carry: the fonts (with their licences)
// beside dist/, where `fontUrl` looks, the templates, where `templateUrl` looks, the licence, and the notice of
// the Lucide icons bundled into dist/.
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";

cpSync("../render/fonts", "fonts", { recursive: true });
rmSync("templates", { recursive: true, force: true });
cpSync("../host/templates", "templates", { recursive: true });
cpSync("../../LICENSE", "LICENSE");
mkdirSync("icons", { recursive: true });
cpSync("../host/src/icons/LICENSE", "icons/LICENSE");
// the editor the daemon serves, if it has been built (`npm run build` at the root builds it first)
rmSync("editor", { recursive: true, force: true });
if (existsSync("../../apps/editor/dist")) cpSync("../../apps/editor/dist", "editor", { recursive: true });
// the read-only viewer `klein pack` writes as a pack's index.html, one page with everything inline
rmSync("viewer", { recursive: true, force: true });
if (existsSync("../../apps/editor/dist-viewer"))
  cpSync("../../apps/editor/dist-viewer", "viewer", { recursive: true });
