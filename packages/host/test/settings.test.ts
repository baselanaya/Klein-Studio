import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_LAYOUT } from "@klein/tokens";
import {
  configDir,
  DEFAULT_SETTINGS,
  MAX_SETTINGS_BYTES,
  readSettings,
  SettingsRefused,
  writeSettings,
} from "../src/settings.ts";

let dir: string;
let file: string;
beforeEach(() => {
  dir = join(mkdtempSync(join(tmpdir(), "klein-settings-")), "klein");
  file = join(dir, "editor.json");
});
afterEach(() => rmSync(join(dir, ".."), { recursive: true, force: true }));

test("the config directory follows each system's convention, and KLEIN_CONFIG_DIR overrides it", () => {
  const home = "/home/sam";
  // joined with the separator of the system the test runs on, as a real call on that system would be
  expect(configDir({}, "linux", home)).toBe(join(home, ".config", "klein"));
  expect(configDir({ XDG_CONFIG_HOME: "/x/conf" }, "linux", home)).toBe(join("/x/conf", "klein"));
  expect(configDir({ XDG_CONFIG_HOME: "relative" }, "linux", home)).toBe(join(home, ".config", "klein"));
  expect(configDir({}, "darwin", home)).toBe(join(home, "Library", "Application Support", "klein"));
  expect(configDir({ APPDATA: "C:\\Users\\sam\\AppData\\Roaming" }, "win32", home)).toBe(
    join("C:\\Users\\sam\\AppData\\Roaming", "klein"),
  );
  expect(configDir({ KLEIN_CONFIG_DIR: "/tmp/k", XDG_CONFIG_HOME: "/x" }, "linux", home)).toBe("/tmp/k");
});

test("no file means the defaults, and no notice", () => {
  expect(readSettings(dir)).toEqual({ settings: DEFAULT_SETTINGS });
});

test("a written choice is read back; unknown keys from a newer Klein are kept", () => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, JSON.stringify({ accent: "teal", future: { a: 1 } }));
  expect(writeSettings(dir, { backdrop: "black" })).toEqual({
    accent: "teal",
    backdrop: "black",
    keys: {},
    layout: DEFAULT_LAYOUT,
    name: "Owner",
  });
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
    accent: "teal",
    backdrop: "black",
    future: { a: 1 },
  });
  expect(readSettings(dir)).toEqual({
    settings: { accent: "teal", backdrop: "black", keys: {}, layout: DEFAULT_LAYOUT, name: "Owner" },
  });
  expect(readdirSync(dir)).toEqual(["editor.json"]); // written aside and renamed: no temp file stays
});

test("a bad file falls back to the defaults with a notice, never a throw", () => {
  mkdirSync(dir, { recursive: true });
  for (const bad of ["{not json", "[1,2]", "null", '"teal"']) {
    writeFileSync(file, bad);
    const r = readSettings(dir);
    expect(r.settings).toEqual(DEFAULT_SETTINGS);
    expect(r.notice).toMatch(/editor\.json/);
  }
  writeFileSync(file, " ".repeat(MAX_SETTINGS_BYTES + 1));
  expect(readSettings(dir).notice).toMatch(/64 kB/);
  // one bad field costs that field only
  writeFileSync(file, JSON.stringify({ accent: "rose", backdrop: "black" }));
  const r = readSettings(dir);
  expect(r.settings).toEqual({ ...DEFAULT_SETTINGS, backdrop: "black" });
  expect(r.notice).toMatch(/accent/);
  // a folder where the file should be is unreadable, not a crash
  rmSync(file);
  mkdirSync(file);
  expect(readSettings(dir).settings).toEqual(DEFAULT_SETTINGS);
});

test("a write over a file that is not JSON keeps the old one beside it", () => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, "{oops");
  writeSettings(dir, { accent: "violet" });
  expect(readFileSync(`${file}.bad`, "utf8")).toBe("{oops");
  expect(readSettings(dir).settings.accent).toBe("violet");
});

test("a write is checked: a value no Klein knows, or not an object, is refused and nothing is written", () => {
  expect(() => writeSettings(dir, { accent: "rose" })).toThrow(SettingsRefused);
  expect(() => writeSettings(dir, { backdrop: 3 })).toThrow(SettingsRefused);
  expect(() => writeSettings(dir, [1])).toThrow(SettingsRefused);
  expect(() => writeSettings(dir, { surprise: true })).toThrow(SettingsRefused);
  expect(readSettings(dir)).toEqual({ settings: DEFAULT_SETTINGS });
});

test("name: one plain line of at most 64 characters, none cut in half; with nothing left, the owner is Owner", () => {
  expect(writeSettings(dir, { name: "  Sam\n\u0007 Lee\u200b " }).name).toBe("Sam Lee");
  expect(writeSettings(dir, { name: "😀".repeat(70) }).name).toBe("😀".repeat(64));
  expect(writeSettings(dir, { name: `${"a".repeat(63)} b` }).name).toBe("a".repeat(63)); // no space left at the end
  expect(writeSettings(dir, { name: " \t\u200b " }).name).toBe("Owner");
  expect(() => writeSettings(dir, { name: ["Sam"] })).toThrow(SettingsRefused);
  writeFileSync(file, JSON.stringify({ name: `\u001b[31m${"x".repeat(100)}` })); // by hand
  expect(readSettings(dir).settings.name).toBe(`[31m${"x".repeat(60)}`);
});

test("keys: the differences are kept, ids from another version too; a conflict or a reserved key is refused", () => {
  const keys = { duplicate: "Ctrl+Shift+D", "tool-hand": null, "from-later": "Ctrl+E" };
  expect(writeSettings(dir, { keys }).keys).toEqual(keys);
  expect(() => writeSettings(dir, { keys: { cut: "Ctrl+D" } })).toThrow("Ctrl+D is both Duplicate and Cut");
  expect(() => writeSettings(dir, { keys: { cut: "Ctrl+W" } })).toThrow("Ctrl+W belongs to the browser");
  expect(() => writeSettings(dir, { keys: { cut: 3 } })).toThrow(SettingsRefused);
  expect(readSettings(dir).settings.keys).toEqual(keys);
});

test("a hand-edited conflict costs the keys only, with a notice that names it", () => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, JSON.stringify({ accent: "teal", keys: { "tool-move": "R" } }));
  const r = readSettings(dir);
  expect(r.settings).toEqual({ ...DEFAULT_SETTINGS, accent: "teal" });
  expect(r.notice).toMatch(/keys \(R is both Move tool and Rectangle tool\) could not be used/);
});

test("layout: sizes out of range are brought within them; a broken layout costs the layout only", () => {
  const layout = {
    left: { size: 5, collapsed: false },
    right: { size: 9999, collapsed: true },
    timeline: { size: 300.4, collapsed: false },
  };
  expect(writeSettings(dir, { layout }).layout).toEqual({
    left: { size: 180, collapsed: false },
    right: { size: 480, collapsed: true },
    timeline: { size: 300, collapsed: false },
  });
  expect(() =>
    writeSettings(dir, { layout: { ...layout, left: { size: "wide", collapsed: false } } }),
  ).toThrow(SettingsRefused);
  expect(() => writeSettings(dir, { layout: { left: layout.left } })).toThrow(SettingsRefused);
  writeFileSync(file, JSON.stringify({ accent: "teal", layout: { ...layout, timeline: { size: null } } }));
  const r = readSettings(dir);
  expect(r.settings).toEqual({ ...DEFAULT_SETTINGS, accent: "teal" });
  expect(r.notice).toMatch(/layout could not be used/);
});
