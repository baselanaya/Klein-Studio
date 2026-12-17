import { DEFAULTS, type Kind, type Paint } from "@klein/core";
import type { CanvasView } from "../canvas.ts";
import type { DocClient } from "../doc-client.ts";
import { type Store, useUi } from "../store.ts";

const KINDS: Record<Kind, string> = {
  document: "Document",
  page: "Page",
  frame: "Frame",
  rect: "Rectangle",
  ellipse: "Ellipse",
  line: "Line",
  path: "Path",
  image: "Image",
  text: "Text",
  group: "Group",
};
const n = (v: number) => String(Math.round(v * 100) / 100);
const paintText = (p: Paint) =>
  p.kind === "solid" ? p.color.slice(1, 7) : p.kind === "image" ? "Image" : "Gradient";
const paintCss = (p: Paint) => (p.kind === "solid" ? p.color : "transparent");

/** The selected layer's properties, read from the document and the laid-out scene. M3 shows them; M4 edits them. */
export function Inspector({
  client,
  store,
  canvas,
}: {
  client: DocClient;
  store: Store;
  canvas: CanvasView | null;
}) {
  const selection = useUi(store, (s) => s.selection);
  const doc = client.doc;
  const node = selection.length === 1 && selection[0] ? doc?.nodes.get(selection[0]) : undefined;
  if (!node) {
    return (
      <aside className="k-panel ed-right" aria-label="Properties">
        <div className="k-panel-head">
          <h2 className="t-strong" style={{ fontSize: "inherit" }}>
            {selection.length > 1 ? `${selection.length} layers` : "Properties"}
          </h2>
        </div>
        <p className="c-3" style={{ padding: 12 }}>
          {selection.length > 1
            ? "Select one layer to see its properties."
            : "Select a layer on the canvas or in the list to see its properties."}
        </p>
      </aside>
    );
  }
  const props = { ...DEFAULTS[node.kind], ...node.props } as Record<string, unknown>;
  const rect = canvas?.layerOf(node.id)?.rect;
  const fills = (props.fills as Paint[] | undefined) ?? [];
  const strokes = (props.strokes as Paint[] | undefined) ?? [];
  const row = (label: string, value: React.ReactNode) => (
    <>
      <dt>{label}</dt>
      <dd className="mono">{value}</dd>
    </>
  );
  const paints = (list: Paint[]) =>
    list.map((p, i) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: paints have no identity but their place
      <dd key={i} className="mono" style={{ gridColumn: 2 }}>
        <span className="swatch" style={{ "--c": paintCss(p) } as React.CSSProperties} />
        {paintText(p)}
      </dd>
    ));
  return (
    <aside className="k-panel ed-right" aria-label="Properties">
      <div className="k-panel-head">
        <h2 className="t-strong trunc" style={{ fontSize: "inherit" }}>
          {node.name}
        </h2>
        <span className="c-3" style={{ marginLeft: 4 }}>
          {KINDS[node.kind]}
        </span>
      </div>
      {rect && (
        <div className="k-section" style={{ paddingTop: 12 }}>
          <dl className="props">
            {row("Position", `${n(rect.x)}, ${n(rect.y)}`)}
            {row("Size", `${n(rect.w)} × ${n(rect.h)}`)}
            {Number(props.rotation) !== 0 &&
              props.rotation !== undefined &&
              row("Rotation", `${n(Number(props.rotation))}°`)}
            {Number(props.opacity ?? 1) !== 1 && row("Opacity", `${n(Number(props.opacity) * 100)}%`)}
            {Number(props.radius ?? 0) !== 0 && row("Radius", n(Number(props.radius)))}
          </dl>
        </div>
      )}
      {node.kind === "frame" && props.layout !== "none" && (
        <div className="k-section">
          <div className="k-section-head">Layout</div>
          <dl className="props">
            {row("Direction", String(props.layout))}
            {row("Gap", n(Number(props.gap)))}
            {row("Padding", (props.padding as number[]).map(n).join(" "))}
          </dl>
        </div>
      )}
      {node.kind === "text" && (
        <div className="k-section">
          <div className="k-section-head">Text</div>
          <dl className="props">
            {row("Font", String(props.font))}
            {row("Size", n(Number(props.size)))}
            {row("Weight", String(props.weight))}
          </dl>
        </div>
      )}
      {fills.length > 0 && (
        <div className="k-section">
          <div className="k-section-head">Fill</div>
          <dl className="props">{paints(fills)}</dl>
        </div>
      )}
      {strokes.length > 0 && (
        <div className="k-section">
          <div className="k-section-head">Stroke</div>
          <dl className="props">
            {paints(strokes)}
            {row("Width", n(Number(props.strokeWidth ?? 1)))}
          </dl>
        </div>
      )}
    </aside>
  );
}
