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
