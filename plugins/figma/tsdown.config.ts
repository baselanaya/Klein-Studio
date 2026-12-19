import { defineConfig } from "tsdown";

// Figma runs a plugin's main code as one classic script: no imports, so hints.ts is bundled in.
export default defineConfig({
  entry: { code: "code.ts" },
  outDir: "dist",
  format: "iife",
  platform: "browser",
  target: "es2017",
  dts: false,
});
