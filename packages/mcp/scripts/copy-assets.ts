// What the bundle reads at run time and what a published package must carry: the fonts (with their licences)
// beside dist/, where `fontUrl` looks, and the licence.
import { cpSync } from "node:fs";

cpSync("../render/fonts", "fonts", { recursive: true });
cpSync("../../LICENSE", "LICENSE");
