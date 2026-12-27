/** The bundled fonts: files under `@klein/render/fonts/`. The first family is the default and the fallback. */
export const FONT_FILES: readonly { family: string; file: string; weight: string; licence: string }[] = [
  {
    family: "Hanken Grotesk",
    file: "HankenGrotesk.ttf",
    weight: "100 900",
    licence: "HankenGrotesk-OFL.txt",
  },
  { family: "Commit Mono", file: "CommitMono-400.otf", weight: "400", licence: "CommitMono-OFL.txt" },
  { family: "Commit Mono", file: "CommitMono-700.otf", weight: "700", licence: "CommitMono-OFL.txt" },
];
export type FontData = { family: string; data: ArrayBuffer };

/** What an agent may ask for. Hanken Grotesk is a variable font: any weight from 100 to 900. */
export const FONTS: readonly { family: string; weights: readonly number[] }[] = [
  { family: "Hanken Grotesk", weights: [100, 200, 300, 400, 500, 600, 700, 800, 900] },
  { family: "Commit Mono", weights: [400, 700] },
];
/** Where a bundled font file is: `../fonts/` from this module, in the sources and in the published bundle alike. */
export const fontUrl = (file: string): URL => new URL(`../fonts/${file}`, import.meta.url);
