// Klein's Figma plugin, never published: it moves work between Figma and Klein without a network.
// - Export SVG: the selection as SVG with an auto-layout hint per file (hints.ts), for klein_import_asset.
// - Export for Klein: the selection, page or file in the REST API's file shape with local variables and images
//   (serialize.ts), for `klein import figma <file.json>`: no token needed, variables on every plan.
// - Import from Klein: a .klein file, or `klein export figma`'s JSON, rebuilt as Figma layers (build.ts).
import type { FigmaFile, FigmaVariables } from "../../packages/host/src/figma/rest.ts";
import { toFigma } from "../../packages/host/src/figma/to-figma.ts";
import { type Api, buildFile, type Live } from "./build.ts";
import { buildHints, type FigmaNode, fileName, withHints } from "./hints.ts";
import { exportFile, type PluginNode } from "./serialize.ts";

type Exportable = FigmaNode &
  PluginNode & {
    exportAsync(settings: { format: "SVG_STRING"; svgIdAttribute: boolean }): Promise<string>;
    getMainComponentAsync?(): Promise<{ id: string } | null>;
  };
type Page = {
  id: string;
  name: string;
  children: readonly Exportable[];
  backgrounds?: readonly { type: string; color?: { r: number; g: number; b: number } }[];
  loadAsync(): Promise<void>;
};
type Collection = {
  id: string;
  name: string;
  modes: { modeId: string; name: string }[];
  defaultModeId: string;
};
type Variable = {
  id: string;
  name: string;
  variableCollectionId: string;
  resolvedType: string;
  valuesByMode: Record<string, unknown>;
};
declare const figma: Api & {
  root: { name: string; children: readonly Page[] };
  currentPage: Page & { selection: readonly Exportable[] };
  showUI(html: string, options: { width: number; height: number; title: string }): void;
  ui: { postMessage(message: unknown): void; onmessage: ((message: unknown) => void) | undefined };
  closePlugin(message?: string): void;
  getStyleByIdAsync(id: string): Promise<{ name: string; type: string } | null>;
  getImageByHash(hash: string): { getBytesAsync(): Promise<Uint8Array> } | null;
  base64Encode(data: Uint8Array): string;
  viewport: { scrollAndZoomIntoView(nodes: readonly Live[]): void };
  setCurrentPageAsync(page: Live): Promise<void>;
  variables: Api["variables"] & {
    getLocalVariableCollectionsAsync(): Promise<Collection[]>;
    getLocalVariablesAsync(): Promise<Variable[]>;
  };
};
declare const __html__: string;

type Message =
  | { kind: "svg" }
  | { kind: "json"; scope: "selection" | "page" | "file" }
  | { kind: "import"; name: string; text: string }
  | { kind: "close" };

const post = (m: unknown) => figma.ui.postMessage(m);

async function exportSvg() {
  const selection = figma.currentPage.selection;
  if (!selection.length) return post({ error: "Select one or more frames to export as SVG." });
  const files: { name: string; text: string; type: string }[] = [];
  for (const node of selection) {
    const svg = await node.exportAsync({ format: "SVG_STRING", svgIdAttribute: true });
    files.push({ name: fileName(node.name), text: withHints(svg, buildHints(node)), type: "image/svg+xml" });
  }
  post({ files });
}

/** Every layer under `roots`, depth first. */
function* walk(roots: readonly Exportable[]): Generator<Exportable> {
  const stack = [...roots];
  for (let n = stack.pop(); n; n = stack.pop()) {
    yield n;
    stack.push(...((n.children ?? []) as readonly Exportable[]));
  }
}

async function exportJson(scope: "selection" | "page" | "file") {
  const pages: {
    id: string;
    name: string;
    backgroundColor?: { r: number; g: number; b: number };
    layers: readonly Exportable[];
  }[] = [];
  const bg = (p: Page) => {
    const b = p.backgrounds?.find((x) => x.type === "SOLID")?.color;
    return b ? { backgroundColor: b } : {};
  };
  if (scope === "file")
    for (const p of figma.root.children) {
      await p.loadAsync();
      pages.push({ id: p.id, name: p.name, ...bg(p), layers: p.children });
    }
  else {
    const p = figma.currentPage;
    const layers = scope === "page" ? p.children : p.selection;
    if (!layers.length) return post({ error: "Select one or more layers, or export the page." });
    pages.push({ id: p.id, name: p.name, ...bg(p), layers });
  }
  // what the Plugin API answers asynchronously, read before the pure walk
  const mains = new Map<string, string>();
  const styleIds = new Set<string>();
  for (const page of pages)
    for (const n of walk(page.layers)) {
      if (n.type === "INSTANCE" && n.getMainComponentAsync) {
        const m = await n.getMainComponentAsync();
        if (m) mains.set(n.id, m.id);
      }
      for (const id of [n.fillStyleId, n.strokeStyleId, n.textStyleId, n.effectStyleId])
        if (typeof id === "string" && id) styleIds.add(id);
    }
  const styles = new Map<string, { name: string; styleType: "FILL" | "TEXT" | "EFFECT" | "GRID" }>();
  for (const id of styleIds) {
    const s = await figma.getStyleByIdAsync(id);
    if (s) styles.set(id, { name: s.name, styleType: s.type as "FILL" });
  }
  const variables: FigmaVariables = { variableCollections: {}, variables: {} };
  for (const c of await figma.variables.getLocalVariableCollectionsAsync())
    (variables.variableCollections as Record<string, unknown>)[c.id] = {
      id: c.id,
      name: c.name,
      modes: c.modes,
      defaultModeId: c.defaultModeId,
    };
  for (const v of await figma.variables.getLocalVariablesAsync())
    (variables.variables as Record<string, unknown>)[v.id] = {
      id: v.id,
      name: v.name,
      variableCollectionId: v.variableCollectionId,
      resolvedType: v.resolvedType,
      valuesByMode: v.valuesByMode,
    };
  const { file, images } = exportFile(
    figma.root.name,
    pages,
    { mainOf: (n) => mains.get(n.id), styleOf: (id) => styles.get(id) },
    variables,
  );
  const inline: Record<string, string> = {};
  for (const hash of images) {
    const img = figma.getImageByHash(hash);
    if (img) inline[hash] = figma.base64Encode(await img.getBytesAsync());
  }
  if (Object.keys(inline).length) file.images = inline;
  const name = `${(scope === "file" ? figma.root.name : figma.currentPage.name).replace(/[^\w -]/g, "_").slice(0, 80) || "export"}.figma.json`;
  post({ files: [{ name, text: JSON.stringify(file), type: "application/json" }] });
}

async function importKlein(name: string, text: string) {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return post({ error: `${name} is not JSON: choose a .klein file or klein export figma's .json` });
  }
  const isKlein =
    typeof json === "object" && json !== null && (json as { format?: unknown }).format === "klein";
  let file: FigmaFile;
  let warnings: string[] = [];
  try {
    if (isKlein) ({ file, warnings } = toFigma(json));
    else if (typeof json === "object" && json !== null && "document" in json) file = json as FigmaFile;
    else return post({ error: `${name} is neither a Klein document nor a Figma file export` });
    const built = await buildFile(file, figma);
    const first = built.pages[0];
    if (first) await figma.setCurrentPageAsync(first);
    post({
      done: `Made ${built.layers} layers on ${built.pages.length} page${built.pages.length === 1 ? "" : "s"}.`,
      warnings: [...warnings, ...built.warnings],
    });
  } catch (e) {
    post({ error: `Import stopped: ${(e as Error).message}` });
  }
}

figma.showUI(__html__, { width: 360, height: 420, title: "Klein" });
figma.ui.onmessage = (raw) => {
  const m = raw as Message;
  const run =
    m.kind === "svg"
      ? exportSvg()
      : m.kind === "json"
        ? exportJson(m.scope)
        : m.kind === "import"
          ? importKlein(m.name, m.text)
          : Promise.resolve(figma.closePlugin());
  run.catch((e: unknown) => post({ error: `Stopped: ${(e as Error).message}` }));
};
