// The person's accent and backdrop (M16), applied to the chrome and to the canvas the moment they pick one.
import {
  type Accent,
  agentTint,
  type Backdrop,
  type ColorScheme,
  colors,
  cssVariables,
  schemeFor,
} from "@klein/tokens";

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

/**
 * The custom properties the design system's agent components read, for agent number `index`. They point at the
 * tokens' own variables.
 */
export function tintVars(index: number): Record<string, string> {
  const name = agentTint(index).name;
  const v = (part: string, rose: string) =>
    name === "rose" ? `var(--k-agent-${rose})` : `var(--k-agent-tints-${name}-${part})`;
  return {
    "--tint-mark": v("mark", "mark"),
    "--tint-on": v("on-mark", "on-solid"),
    "--tint-text": v("text", "text"),
    "--tint": v("tint", "tint"),
  };
}
