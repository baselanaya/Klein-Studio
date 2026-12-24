// The person's accent and backdrop (M16), applied to the chrome and to the canvas the moment they pick one.
import {
  type Accent,
  accents,
  agentTint,
  type Backdrop,
  type ColorScheme,
  colors,
  cssVariables,
  type Hex,
  schemeFor,
} from "@klein/tokens";
import { PEER_COLOURS, peerAccent } from "./peers.ts";

export type Look = { accent: Accent; backdrop: Backdrop };

let current: ColorScheme = colors;
let own: Accent = "ultramarine";
/** The colours the canvas paints with: the tokens, with the person's accent and backdrop in them. */
export const scheme = () => current;

const base = cssVariables(colors);
/** Overrides only the variables that differ from tokens.css, so the default leaves the page exactly as built. */
export function applyLook(look: Look) {
  current = schemeFor(look.accent, look.backdrop);
  own = look.accent;
  const style = document.documentElement.style;
  for (const [name, value] of Object.entries(cssVariables(current)))
    if (value === base[name]) style.removeProperty(name);
    else style.setProperty(name, value);
  for (let seat = 0; seat < PEER_COLOURS; seat++) {
    const { line, fill } = peerColors(seat);
    style.setProperty(`--peer-${seat}-line`, line);
    style.setProperty(`--peer-${seat}-fill`, fill);
  }
}

/** A person's colours (decision 6): `line` for marks and outlines, `fill` behind white text. */
export function peerColors(seat: number): { line: Hex; fill: Hex } {
  const ramp = accents[peerAccent(own, seat)];
  return { line: ramp[400], fill: ramp[500] };
}
/** The custom properties a person's cursor, marker, monogram, dot and playhead read. */
export function peerVars(seat: number): Record<string, string> {
  const n = seat % PEER_COLOURS;
  return {
    "--tint-mark": `var(--peer-${n}-fill)`,
    "--tint-on": "var(--k-user-on-solid)",
    "--peer-line": `var(--peer-${n}-line)`,
  };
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
