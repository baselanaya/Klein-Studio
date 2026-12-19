export { diffPixels, type Pixels } from "./diff.ts";
export { type Brotli, type FontInfo, fontInfo } from "./font-info.ts";
export type { FontData } from "./fonts.ts";
export { FONT_FILES, FONTS, fontUrl } from "./fonts.ts";
export type { ImageSource, Renderer } from "./paint.ts";
export { createRenderer, SHEET } from "./paint.ts";
export { type BooleanOp, type Outline, type Placed, pathOps, type Stroke } from "./pathops.ts";
export { toSvg } from "./svg.ts";
export {
  auditSvg,
  importSvg,
  type LayoutHint,
  MAX_SVG_BYTES,
  parseXml,
  type SvgLayer,
  SvgRefused,
  svgSize,
  type TextMeasure,
  type XmlEl,
} from "./svg-import.ts";
