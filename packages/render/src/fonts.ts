/** The bundled fonts: files under `@klein/render/fonts/`. The first family is the default and the fallback. */
export const FONT_FILES: readonly { family: string; file: string }[] = [
  { family: "Hanken Grotesk", file: "HankenGrotesk.ttf" },
  { family: "Commit Mono", file: "CommitMono-400.otf" },
  { family: "Commit Mono", file: "CommitMono-700.otf" },
];
export type FontData = { family: string; data: ArrayBuffer };
