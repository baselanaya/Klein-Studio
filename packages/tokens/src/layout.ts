// The editor's workspace layout (M16): the side panels' widths, the timeline's height, and which are folded away.
// Here, not in the editor, so the daemon checks editor.json against the same limits the tab drags within.

export type Panel = "left" | "right" | "timeline";
export type PanelLayout = { size: number; collapsed: boolean };
export type Layout = Record<Panel, PanelLayout>;

/** Each panel's name and the sizes it can be dragged between, in CSS pixels. */
export const panels: Record<Panel, { label: string; min: number; max: number }> = {
  left: { label: "Layers", min: 180, max: 480 },
  right: { label: "Properties", min: 240, max: 480 },
  // a ruler and two tracks under the head at the least
  timeline: { label: "Timeline", min: 120, max: 640 },
};
/** What the canvas keeps whatever the panels ask for, and the rows above and below it (top bar, lane). */
export const CANVAS_MIN = { w: 320, h: 160 };
const BARS = 40 + 40;
/** A folded timeline keeps its head (play, time, record): 36 px and its top border. */
export const TIMELINE_HEAD = 37;

const open = (size: number): PanelLayout => ({ size, collapsed: false });
export const presets = {
  /** Today's layout. */
  design: { left: open(248), right: open(264), timeline: open(208) },
  /** Keyframes need rows: the timeline is taller, and the layers narrower since its labels name the layers. */
  motion: { left: open(200), right: open(264), timeline: open(360) },
  /** Reading what agents did: the canvas and the lane, with the properties at their narrowest for values. */
  review: {
    left: { size: 248, collapsed: true },
    right: open(240),
    timeline: { size: 208, collapsed: true },
  },
} satisfies Record<string, Layout>;
export type Preset = keyof typeof presets;
export const DEFAULT_LAYOUT: Layout = presets.design;

export const clampSize = (panel: Panel, size: number): number =>
  Math.round(Math.min(panels[panel].max, Math.max(panels[panel].min, size)));

/** The preset this layout is, if it is one. */
export const presetOf = (layout: Layout): Preset | null =>
  (Object.keys(presets) as Preset[]).find((p) =>
    (Object.keys(panels) as Panel[]).every(
      (k) => presets[p][k].size === layout[k].size && presets[p][k].collapsed === layout[k].collapsed,
    ),
  ) ?? null;

/**
 * The sizes to draw in a window this big: the canvas keeps its minimum, taken from the properties first and then
 * the layers, never past either's own minimum. What is kept is not changed, so a window made big again gets the
 * panels back as they were.
 */
export function fit(layout: Layout, width: number, height: number): Record<Panel, number> {
  let left = layout.left.collapsed ? 0 : layout.left.size;
  let right = layout.right.collapsed ? 0 : layout.right.size;
  let over = left + right + CANVAS_MIN.w - width;
  if (over > 0 && right) {
    const take = Math.min(over, right - panels.right.min);
    right -= take;
    over -= take;
  }
  if (over > 0 && left) left -= Math.min(over, left - panels.left.min);
  const timeline = layout.timeline.collapsed
    ? TIMELINE_HEAD
    : Math.max(panels.timeline.min, Math.min(layout.timeline.size, height - BARS - CANVAS_MIN.h));
  return { left, right, timeline };
}
