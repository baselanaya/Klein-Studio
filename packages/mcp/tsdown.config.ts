import { defineConfig } from "tsdown";

// One file that `npx klein-studio` can run: Node does not strip types inside node_modules, so the published
// bin is JavaScript. The workspace packages are bundled in, and with them the npm packages only they depend on (ws,
// fontkit): their licences are in dist/THIRD_PARTY_NOTICES.md (scripts/notices.ts). This package's own
// dependencies stay external.
export default defineConfig({
  entry: "src/cli.ts",
  format: "esm",
  platform: "node",
  target: "node22",
  dts: false,
  deps: { alwaysBundle: [/^@klein\//] },
});
