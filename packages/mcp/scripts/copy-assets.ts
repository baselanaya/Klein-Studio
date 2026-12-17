// What the bundle reads at run time and what a published package must carry: the fonts (with their licences)
// beside dist/, where `fontUrl` looks, and the licence.
import { cpSync, existsSync, rmSync } from "node:fs";

cpSync("../render/fonts", "fonts", { recursive: true });
cpSync("../../LICENSE", "LICENSE");
// the editor the daemon serves, if it has been built (`npm run build` at the root builds it first)
rmSync("editor", { recursive: true, force: true });
if (existsSync("../../apps/editor/dist")) cpSync("../../apps/editor/dist", "editor", { recursive: true });
