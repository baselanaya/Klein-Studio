import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saveFile } from "../src/save.ts";

const calls: string[] = [];
vi.mock("node:fs", async (original) => {
  const real = await original<typeof import("node:fs")>();
  const spy =
    <K extends "fsyncSync" | "renameSync">(name: K) =>
    (...args: Parameters<(typeof real)[K]>) => {
      calls.push(name);
      // biome-ignore lint/suspicious/noExplicitAny: forwarding to the real function
      return (real[name] as any)(...args);
    };
  return { ...real, fsyncSync: spy("fsyncSync"), renameSync: spy("renameSync") };
});

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "klein-save-"));
  calls.length = 0;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test("writes a temp file, syncs it, renames it, then syncs the directory", () => {
  const file = join(dir, "a.klein");
  writeFileSync(file, "old");
  saveFile(file, "new");
  expect(readFileSync(file, "utf8")).toBe("new");
  expect(existsSync(`${file}.tmp`)).toBe(false);
  expect(calls).toEqual(["fsyncSync", "renameSync", "fsyncSync"]);
});

test("a link left under the temp name is replaced, not followed", () => {
  const file = join(dir, "a.klein");
  const victim = join(dir, "victim");
  writeFileSync(victim, "untouched");
  symlinkSync(victim, `${file}.tmp`);
  saveFile(file, "new");
  expect(readFileSync(victim, "utf8")).toBe("untouched");
  expect(readFileSync(file, "utf8")).toBe("new");
});

test.skipIf(process.platform === "win32")("a private file stays private when it is saved again", () => {
  const file = join(dir, "private.klein");
  writeFileSync(file, "old", { mode: 0o600 });
  saveFile(file, "new");
  expect(statSync(file).mode & 0o777).toBe(0o600);
});
