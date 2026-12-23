import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

test.skipIf(process.platform === "win32")(
  "the sign-in URL goes over the private pipe, never in the arguments other users can read (audit S2)",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "klein-chrome-fake-"));
    const out = join(dir, "seen");
    const fake = join(dir, "chrome");
    // stands in for Chrome: writes down its arguments and what it is sent on the debugging pipe (fd 3)
    writeFileSync(
      fake,
      `#!${process.execPath}
const { appendFileSync, createReadStream } = require("node:fs");
appendFileSync(${JSON.stringify(out)}, JSON.stringify(process.argv.slice(2)) + "\\n");
createReadStream(null, { fd: 3 }).on("data", (d) => appendFileSync(${JSON.stringify(out)}, d.toString()));
setInterval(() => {}, 1000);
`,
      { mode: 0o755 },
    );
    const chrome = headlessChrome({ binary: fake, idleMs: 60_000, gpu: false });
    try {
      const url = "http://127.0.0.1:1/open?code=secret";
      await chrome.ensure(() => url);
      for (let i = 0; i < 100 && !(existsSync(out) && readFileSync(out, "utf8").includes("\0")); i++)
        await new Promise((r) => setTimeout(r, 20));
      const [argv = "", sent = ""] = readFileSync(out, "utf8").split("\n");
      expect(argv).not.toContain("secret");
      expect(JSON.parse(argv)).toContain("about:blank");
      expect(JSON.parse(sent.replace(/\0$/, ""))).toEqual({
        id: 1,
        method: "Target.createTarget",
        params: { url },
      });
    } finally {
      await chrome.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
