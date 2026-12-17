import type { ThemeName } from "@klein/tokens";

/** System follows the device; Light and Dark pin a theme whatever the device says. */
export type ThemeSetting = "system" | "light" | "dark";
const KEY = "klein-theme";
type Root = Pick<HTMLElement, "getAttribute" | "setAttribute" | "removeAttribute">;

export function readTheme(storage: Pick<Storage, "getItem"> = localStorage): ThemeSetting {
  try {
    const v = storage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system"; // storage is blocked: follow the device
  }
}

/** Pins the theme with `data-theme` (the tokens' own switch, which also sets `color-scheme`) and remembers it. */
export function applyTheme(
  setting: ThemeSetting,
  root: Root = document.documentElement,
  storage: Pick<Storage, "setItem" | "removeItem"> = localStorage,
): void {
  if (setting === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", setting);
  try {
    if (setting === "system") storage.removeItem(KEY);
    else storage.setItem(KEY, setting);
  } catch {
    // not remembered; still applied
  }
}

export const systemTheme = (): ThemeName =>
  matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
/** The theme on screen now: the pinned one, else the device's. */
export function themeNow(root: Root = document.documentElement): ThemeName {
  const pinned = root.getAttribute("data-theme");
  return pinned === "light" || pinned === "dark" ? pinned : systemTheme();
}
