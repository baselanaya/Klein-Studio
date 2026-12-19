/** Licences that let a font file be passed on with an export, as font import records them (SPDX ids). */
const REDISTRIBUTABLE = new Set(["OFL-1.1", "Apache-2.0", "MIT", "UFL-1.0", "CC0-1.0"]);

/** Whether an export may carry the font file. Anything else, "unknown" and a restricted embedding included, may not. */
export const canCopy = (licence: string | undefined): boolean => REDISTRIBUTABLE.has(licence ?? "");
