import { defineConfig } from "@playwright/test";

// Real Chrome, not the bundled Chromium: it is what people run, and it is on CI's image already.
// CI has no GPU, so there Chrome's software WebGL (SwiftShader) draws the canvas; locally the GPU does.
const gpu = process.env.CI
  ? // the GPU watchdog takes the context away while SwiftShader compiles three's shaders the first time
    ["--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--disable-gpu-watchdog"]
  : ["--use-angle=vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];

export default defineConfig({
  testDir: "e2e",
  workers: 1, // one daemon and one browser at a time: the numbers measured are not disturbed
  timeout: 60_000,
  // CI draws in software and runs three workers on two cores: a file write after a click can take over 5 s there
  expect: { timeout: process.env.CI ? 15_000 : 5_000 },
  forbidOnly: !!process.env.CI,
  reporter: "list",
  outputDir: "test-results",
  use: {
    channel: "chrome",
    viewport: { width: 1440, height: 900 },
    launchOptions: { args: gpu },
    trace: "retain-on-failure",
  },
});
