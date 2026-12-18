/**
 * What a property is called wherever the editor names one outside its own field: the lane's kept list, a
 * timeline track. The same words as the properties panel, in lower case; x and y are one thing to a person.
 */
const PROP_LABELS: Record<string, string> = {
  x: "position",
  y: "position",
  w: "width",
  h: "height",
  rotation: "rotation",
  opacity: "opacity",
  visible: "visibility",
  radius: "corner radius",
  fills: "fill",
  strokes: "stroke",
  strokeWidth: "stroke width",
  shadows: "shadow",
  blur: "layer blur",
  clip: "clipping",
  layout: "layout",
  gap: "gap",
  padding: "padding",
  mainAlign: "distribute children",
  crossAlign: "align children",
  content: "text",
  size: "font size",
  weight: "weight",
  font: "font",
  align: "alignment",
  lineHeight: "line height",
  asset: "image",
  fit: "image fit",
  d: "shape",
};
export const propLabel = (prop: string): string => PROP_LABELS[prop] ?? prop;

type Box = { x: number; y: number; w: number; h: number };
/**
 * Frame names on the canvas, as they fit: each is cut to its frame's width (`max`), and one that would overlap a
 * label placed before it is left out, so frames that sit close together never show names written over each other.
 */
export function fitLabels<T extends Box & { max: number }>(wanted: readonly T[]): T[] {
  const placed: T[] = [];
  for (const l of wanted) {
    const w = Math.min(l.w, l.max);
    if (!(w > 0)) continue;
    const r = { ...l, w };
    if (placed.some((p) => p.x < r.x + r.w && r.x < p.x + p.w && p.y < r.y + r.h && r.y < p.y + p.h))
      continue;
    placed.push(r);
  }
  return placed;
}
