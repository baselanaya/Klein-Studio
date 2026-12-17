import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The daemon serves the build under a strict Content-Security-Policy: no inline scripts, nothing from elsewhere.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: { target: "esnext", assetsInlineLimit: 0, modulePreload: { polyfill: false } },
});
