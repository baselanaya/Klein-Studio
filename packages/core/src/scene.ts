/** What `evaluate` needs from outside and what it produces. Types only. */
import type { BLENDS, Paint, Shadow } from "./schema.ts";
import type { Id } from "./types.ts";

export type Rect = { x: number; y: number; w: number; h: number };

export interface TextRun {
  content: string;
  font: string;
  size: number;
  weight: number;
  align: "left" | "center" | "right";
  /** A multiple of `size`. */
  lineHeight: number;
  /** Pixels added after each letter. */
  letterSpacing?: number;
  italic?: boolean;
  /** Ranges drawn with another weight, size, colour, font, underline or link; UTF-16 offsets, end excluded. */
  runs?: readonly TextSpan[];
}
export interface TextSpan {
  start: number;
  end: number;
  weight?: number | undefined;
  size?: number | undefined;
  color?: string | undefined;
  font?: string | undefined;
  italic?: boolean | undefined;
  underline?: boolean | undefined;
  link?: string | undefined;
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

/** An affine transform [a, b, c, d, e, f]: x' = a·x + c·y + e, y' = b·x + d·y + f. */
export type Mat2D = readonly [number, number, number, number, number, number];
/**
 * What a layer is cut to: a clipping frame's rounded box, or a mask's outline (an ellipse in the box, or path data
 * in the mask's own coordinates).
 */
export interface Clip {
  transform: Mat2D;
  w: number;
  h: number;
  radius: number;
  shape?: { kind: "ellipse" } | { kind: "path"; d: string; evenOdd?: boolean };
}
export type Blend = Exclude<(typeof BLENDS)[number], "normal">;
/** Colours are #RRGGBBAA, upper case. */
export interface ResolvedStyle {
  fills: readonly Paint[];
  strokes: readonly Paint[];
  strokeWidth: number;
  radius: number;
  shadows: readonly Shadow[];
  blur: number;
  /** Per side, top right bottom left, drawn inside the box; when set, in place of `strokeWidth`. */
  strokeWidths?: readonly [number, number, number, number];
  strokeCap?: "round" | "square";
  /** Dash and gap lengths, repeated. */
  strokeDash?: readonly number[];
  strokeJoin?: "round" | "bevel";
  /** A path's fill rule, when it is not nonzero. */
  evenOdd?: boolean;
  /** How the layer mixes with what is under it, when not normally. */
  blend?: Blend;
}
export interface ResolvedText extends TextRun {
  lines: readonly LineBox[];
}
export interface ResolvedLayer {
  /** The NodeAddr: the id, or `instance/…/source` for a layer drawn inside an instance. */
  addr: string;
  source: Id;
  kind: "rect" | "ellipse" | "line" | "path" | "text";
  /** From the layer's own box (0, 0, size.w, size.h) to scene space. */
  transform: Mat2D;
  size: { w: number; h: number };
  /** Bounds in scene space. */
  rect: Rect;
  /** Outermost first; empty means unclipped. */
  clips: readonly Clip[];
  opacity: number;
  style: ResolvedStyle;
  text?: ResolvedText;
  path?: string;
}
/** Plain drawable data with nothing left to look up. */
export interface ResolvedScene {
  size: { w: number; h: number };
  t: number;
  duration: number;
  fps: number;
  background: string;
  /** 3D, drawn first, under the layers. Null for a page, a design node and a scene without a stage. */
  stage: ResolvedStage | null;
  /** In paint order. */
  layers: readonly ResolvedLayer[];
}

export type Vec3 = readonly [number, number, number];
export type DeviceModel = "phone" | "tablet" | "laptop";
export interface ResolvedCamera {
  position: Vec3;
  lookAt: Vec3;
  /** Vertical field of view in degrees. */
  fov: number;
  /** The sharp distance in cm; 0 is the distance to lookAt. */
  focus: number;
  /** 0 is everything sharp. */
  aperture: number;
  /** Degrees about the line of sight. */
  roll: number;
}
export interface ResolvedDevice {
  addr: Id;
  model: DeviceModel;
  /** A bought model to use if it is installed; `model` stands in otherwise. */
  asset?: string;
  finish: "graphite" | "silver" | "sand";
  position: Vec3;
  /** Degrees about x, then y, then z. */
  rotation: Vec3;
  /** The frame on the screen, as `evaluate` gives it; null when it is gone, hidden or not a frame. */
  screen: ResolvedScene | null;
  /** How far down the frame the screen starts, in its pixels; without it the screen shows the frame's middle. */
  scroll?: number;
}
/** A scene's 3D part, in centimetres and degrees. */
export interface ResolvedStage {
  environment: "studio" | "soft" | "night";
  floor: number;
  shadow: number;
  bloom: number;
  camera: ResolvedCamera;
  devices: readonly ResolvedDevice[];
}
