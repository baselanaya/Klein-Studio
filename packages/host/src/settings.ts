// The person's editor settings (M16): one file, editor.json, in their config directory. Never in a document.
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import {
  type Accent,
  accents,
  type Backdrop,
  backdrops,
  clampSize,
  DEFAULT_LAYOUT,
  keyProblem,
  type Panel,
} from "@klein/tokens";
import { z } from "zod";

export const SETTINGS_FILE = "editor.json";
export const MAX_SETTINGS_BYTES = 64 * 1024;

/**
 * A person's name as their changes carry it (M20): one plain line of at most 64 characters, as oneLine in
 * editor.ts makes it (that file reads this one), or `none` when nothing is left. The owner's, and a guest's.
 */
export const nameOf = (s: string, none: string) =>
  [...s.replace(/[\p{C}\p{Z}\s]+/gu, " ").trim()].slice(0, 64).join("").trim() || none;

/**
 * Every setting, each with its own schema: a bad one costs only itself. A later setting (the keymap, the
 * layout) is one more field here and in DEFAULT_SETTINGS.
 */
/** A size out of range is brought within it; one that is not a number costs the layout. */
const panel = (p: Panel) =>
  z.object({
    size: z
      .number()
      .finite()
      .transform((v) => clampSize(p, v)),
    collapsed: z.boolean(),
  });

const fields = {
  accent: z.enum(Object.keys(accents) as [Accent, ...Accent[]]),
  backdrop: z.enum(Object.keys(backdrops) as [Backdrop, ...Backdrop[]]),
  /** Only the differences from the default keys; an id from another version is kept and not looked at. */
  keys: z.record(z.string().max(64), z.string().max(32).nullable()).superRefine((keys, ctx) => {
    const problem = keyProblem(keys);
    if (problem) ctx.addIssue({ code: "custom", message: problem });
  }),
  layout: z.object({ left: panel("left"), right: panel("right"), timeline: panel("timeline") }),
  /** The owner's name, which their changes carry (M20). */
  name: z.string().transform((s) => nameOf(s, "Owner")),
};
export type Settings = { [K in keyof typeof fields]: z.infer<(typeof fields)[K]> };
export const DEFAULT_SETTINGS: Settings = {
  accent: "ultramarine",
  backdrop: "dark",
  keys: {},
  layout: DEFAULT_LAYOUT,
  name: "Owner",
};

/** Why a value cannot be used: the field's own sentence (a key conflict, say) if it has one. */
const why = (e: z.ZodError) => e.issues.find((i) => i.code === "custom")?.message;

/** A change the tab asked for that no Klein would write. */
export class SettingsRefused extends Error {}

/** Where editor.json lives: KLEIN_CONFIG_DIR, else each system's own place for a user's settings. */
export function configDir(
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
  home = homedir(),
): string {
  if (env.KLEIN_CONFIG_DIR) return env.KLEIN_CONFIG_DIR;
  if (platform === "win32") return join(env.APPDATA ?? join(home, "AppData", "Roaming"), "klein");
  if (platform === "darwin") return join(home, "Library", "Application Support", "klein");
  // the XDG spec: a relative value is ignored
  const xdg = env.XDG_CONFIG_HOME;
  return join(xdg && isAbsolute(xdg) ? xdg : join(home, ".config"), "klein");
}

type Raw = { object?: Record<string, unknown>; problem?: string };
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The file as it stands: an object, nothing, or why it could not be read. */
function readRaw(file: string): Raw {
  let text: string;
  try {
    if (statSync(file).size > MAX_SETTINGS_BYTES) return { problem: "it is larger than 64 kB" };
    text = readFileSync(file, "utf8");
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? {} : { problem: "it could not be read" };
  }
  try {
    const v: unknown = JSON.parse(text);
    return isObject(v) ? { object: v } : { problem: "it is not a JSON object" };
  } catch {
    return { problem: "it is not JSON" };
  }
}

/** The settings to use, and a sentence for the person when the file held something that could not be used. */
export function readSettings(dir: string): { settings: Settings; notice?: string } {
  const file = join(dir, SETTINGS_FILE);
  const raw = readRaw(file);
  if (raw.problem) return { settings: DEFAULT_SETTINGS, notice: `${file} was not used: ${raw.problem}.` };
  const settings: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  const bad: string[] = [];
  for (const [key, schema] of Object.entries(fields)) {
    if (raw.object?.[key] === undefined) continue;
    const r = schema.safeParse(raw.object[key]);
    if (r.success) settings[key] = r.data;
    else bad.push(why(r.error) ? `${key} (${why(r.error)})` : key);
  }
  return {
    settings: settings as Settings,
    ...(bad.length
      ? {
          notice: `${file}: ${bad.join(" and ")} could not be used and ${bad.length > 1 ? "are" : "is"} back to the default.`,
        }
      : {}),
  };
}

/**
 * Writes the fields the tab changed, checked, over what the file holds; keys this Klein does not know (from a
 * newer one) are kept. Written aside and renamed, so a crash never leaves half a file.
 */
export function writeSettings(dir: string, change: unknown): Settings {
  if (!isObject(change)) throw new SettingsRefused("settings must be a JSON object");
  const checked: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(change)) {
    const schema = (fields as Record<string, z.ZodType>)[key];
    if (!schema) throw new SettingsRefused(`there is no setting called ${key}`);
    const r = schema.safeParse(value);
    if (!r.success)
      throw new SettingsRefused(why(r.error) ?? `${key} cannot be ${JSON.stringify(value)}`.slice(0, 200));
    checked[key] = r.data;
  }
  const file = join(dir, SETTINGS_FILE);
  const raw = readRaw(file);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // a file that could not be used (broken by hand, say) is put aside, not lost
  if (raw.problem) renameSync(file, `${file}.bad`);
  const next = { ...raw.object, ...checked };
  const text = `${JSON.stringify(next, null, 2)}\n`;
  if (Buffer.byteLength(text) > MAX_SETTINGS_BYTES)
    throw new SettingsRefused("settings may be at most 64 kB");
  const part = `${file}.${randomBytes(6).toString("hex")}.part`;
  try {
    writeFileSync(part, text, { mode: 0o600 });
    renameSync(part, file);
  } catch (e) {
    rmSync(part, { force: true });
    throw e;
  }
  return readSettings(dir).settings;
}
