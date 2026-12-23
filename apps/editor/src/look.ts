// The person's accent and backdrop (M16), applied to the chrome and to the canvas the moment they pick one.
import { type Accent, type Backdrop, type ColorScheme, colors, cssVariables, schemeFor } from "@klein/tokens";

export type Look = { accent: Accent; backdrop: Backdrop };

let current: ColorScheme = colors;
/** The colours the canvas paints with: the tokens, with the person's accent and backdrop in them. */
export const scheme = () => current;

const base = cssVariables(colors);
/** Overrides only the variables that differ from tokens.css, so the default leaves the page exactly as built. */
export function applyLook(look: Look) {
  current = schemeFor(look.accent, look.backdrop);
  const style = document.documentElement.style;
  for (const [name, value] of Object.entries(cssVariables(current)))
    if (value === base[name]) style.removeProperty(name);
    else style.setProperty(name, value);
}
