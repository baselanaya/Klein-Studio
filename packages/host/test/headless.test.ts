import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { findChrome, headlessChrome } from "../src/headless.ts";

const alive = (pid: number | undefined) => {
  if (pid === undefined) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test("a browser that is not there is a plain refusal that says how to name one", async () => {
  const chrome = headlessChrome({ binary: "/nowhere/chrome", idleMs: 1000 });
  await expect(chrome.ensure(() => "about:blank")).rejects.toThrow(/KLEIN_CHROME/);
  expect(chrome.pid).toBeUndefined();
});

const binary = findChrome();
test.skipIf(!binary)("started once, reused, and stopped with its profile gone", async () => {
  const chrome = headlessChrome({ binary: binary as string, idleMs: 60_000, gpu: false });
  await chrome.ensure(() => "about:blank");
  const pid = chrome.pid;
  const profile = chrome.profile;
  expect(alive(pid)).toBe(true);
  expect(profile && existsSync(profile)).toBe(true);
  await chrome.ensure(() => {
    throw new Error("not asked for a second URL while it runs");
  });
  expect(chrome.pid).toBe(pid);
  await chrome.stop();
  expect(alive(pid)).toBe(false);
  expect(chrome.pid).toBeUndefined();
  expect(existsSync(profile as string)).toBe(false);
});

test.skipIf(!binary)("idle, it stops by itself", async () => {
  const chrome = headlessChrome({ binary: binary as string, idleMs: 300, gpu: false });
  await chrome.ensure(() => "about:blank");
  const pid = chrome.pid;
  for (let i = 0; i < 60 && alive(pid); i++) await new Promise((r) => setTimeout(r, 100));
  expect(alive(pid)).toBe(false);
});

test("on Windows, Chrome is found where its installer puts it, which is not on PATH", () => {
  const dir = mkdtempSync(join(tmpdir(), "klein-chrome-find-"));
  try {
    const exe = join(dir, "Google", "Chrome", "Application", "chrome.exe");
    mkdirSync(dirname(exe), { recursive: true });
    writeFileSync(exe, "", { mode: 0o755 });
    expect(findChrome({ LOCALAPPDATA: dir, PATH: "" }, "win32")).toBe(exe);
    expect(findChrome({ PATH: "" }, "win32")).toBeUndefined();
    expect(findChrome({ KLEIN_CHROME: exe }, "win32")).toBe(exe);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
