import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  expect(configDir({}, "linux", home)).toBe("/home/sam/.config/klein");
  expect(configDir({ XDG_CONFIG_HOME: "/x/conf" }, "linux", home)).toBe("/x/conf/klein");
  expect(configDir({ XDG_CONFIG_HOME: "relative" }, "linux", home)).toBe("/home/sam/.config/klein");
  expect(configDir({}, "darwin", home)).toBe("/home/sam/Library/Application Support/klein");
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
  expect(writeSettings(dir, { backdrop: "black" })).toEqual({ accent: "teal", backdrop: "black" });
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
    accent: "teal",
    backdrop: "black",
    future: { a: 1 },
  });
  expect(readSettings(dir)).toEqual({ settings: { accent: "teal", backdrop: "black" } });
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
