/** Reads an SVG file as untrusted input: its size and what an import would drop, or throws why it is refused. */
export function checkSvg(_bytes: Uint8Array): { width: number; height: number; warnings: string[] } {
  throw new Error("SVG import is not built yet");
}
