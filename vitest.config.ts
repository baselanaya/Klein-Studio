import { defineConfig } from "vitest/config";

// The timeout is for CI's two slow cores: several tests start the CLI a handful of times each.
// e2e/ is Playwright's: `npm run e2e`. .claude/ holds agents' worktrees: whole copies of the repository.
export default defineConfig({
  test: {
    globals: true,
    testTimeout: 20_000,
    exclude: ["e2e/**", "**/node_modules/**", "**/dist/**", ".claude/**"],
  },
});
