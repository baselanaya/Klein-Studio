import { defineConfig } from "vitest/config";

// The timeout is for CI's two slow cores: several tests start the CLI a handful of times each.
export default defineConfig({ test: { globals: true, testTimeout: 20_000 } });
