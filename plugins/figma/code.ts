// Klein's Figma plugin: the selection as SVG files Klein imports with their auto layout. Figma's own SVG export,
// plus a <metadata> hint per file (hints.ts). No network: the files are saved from the plugin's window.
import { buildHints, type FigmaNode, fileName, withHints } from "./hints.ts";

type Exportable = FigmaNode & {
  exportAsync(settings: { format: "SVG_STRING"; svgIdAttribute: boolean }): Promise<string>;
};
declare const figma: {
  currentPage: { selection: readonly Exportable[] };
  showUI(html: string, options: { width: number; height: number; title: string }): void;
  ui: { postMessage(message: unknown): void; onmessage: ((message: unknown) => void) | undefined };
  closePlugin(message?: string): void;
};
declare const __html__: string;

async function main() {
  const selection = figma.currentPage.selection;
  if (!selection.length) {
    figma.closePlugin("Select one or more frames to export for Klein.");
    return;
  }
  figma.showUI(__html__, { width: 320, height: 96 + 32 * selection.length, title: "Export for Klein" });
  const files: { name: string; text: string }[] = [];
  for (const node of selection) {
    const svg = await node.exportAsync({ format: "SVG_STRING", svgIdAttribute: true });
    files.push({ name: fileName(node.name), text: withHints(svg, buildHints(node)) });
  }
  figma.ui.postMessage({ files });
  figma.ui.onmessage = (message) => {
    if (message === "close") figma.closePlugin();
  };
}

main().catch((e: unknown) => figma.closePlugin(`Export failed: ${(e as Error).message}`));
