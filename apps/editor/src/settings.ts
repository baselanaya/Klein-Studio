// The person's settings, kept by the daemon in their editor.json (host/settings.ts), the same for every document.
import { DEFAULT_LAYOUT, type KeyChanges, type Layout } from "@klein/tokens";
import type { Look } from "./look.ts";

/** `name`: the owner's, which their changes carry; the daemon keeps it to one plain line. */
export type Settings = Look & { keys: KeyChanges; layout: Layout; name: string };
export const DEFAULT_SETTINGS: Settings = {
  accent: "ultramarine",
  backdrop: "dark",
  keys: {},
  layout: DEFAULT_LAYOUT,
  name: "Owner",
};

/** The settings, and a sentence for the person if they could not all be used. Never fails: defaults instead. */
export async function loadSettings(): Promise<{ settings: Settings; notice?: string }> {
  try {
    const r = await fetch("/settings");
    if (!r.ok) throw new Error(String(r.status));
    const { settings, notice } = (await r.json()) as { settings: Settings; notice?: string };
    return { settings: { ...DEFAULT_SETTINGS, ...settings }, ...(notice ? { notice } : {}) };
  } catch {
    return { settings: DEFAULT_SETTINGS, notice: "Your settings could not be read; the defaults are used." };
  }
}

/** Saves a change; resolves with a sentence for the person if it was not saved. */
export async function saveSettings(change: Partial<Settings>): Promise<string | undefined> {
  try {
    const r = await fetch("/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(change),
    });
    return r.ok ? undefined : `Your settings were not saved: ${(await r.text()).trim()}`;
  } catch {
    return "Your settings were not saved: Klein did not answer.";
  }
}
