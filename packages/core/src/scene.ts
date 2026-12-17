/** What `evaluate` needs from outside and what it produces. Types only. */

export type Rect = { x: number; y: number; w: number; h: number };

export interface TextRun {
  content: string;
  font: string;
  size: number;
  weight: number;
  align: "left" | "center" | "right";
  /** A multiple of `size`. */
  lineHeight: number;
}
/** One laid-out line, relative to the text box. */
export interface LineBox {
  text: string;
  x: number;
  baseline: number;
  w: number;
}
export interface TextMeasurer {
  /** The font families that can be drawn. Any other falls back to the first. */
  readonly families: readonly string[];
  /** `maxWidth: null` never wraps: one line per paragraph. */
  measure(run: TextRun, maxWidth: number | null): { w: number; h: number; lines: LineBox[] };
}
export interface AssetInfo {
  /** The pixel size of an image asset, or null if there is no usable asset with that hash. */
  size(hash: string): { w: number; h: number } | null;
}
export interface Env {
  text: TextMeasurer;
  assets: AssetInfo;
}
