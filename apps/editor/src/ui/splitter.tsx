import { clampSize, type Layout, type Panel, panels } from "@klein/tokens";
import { type KeyboardEvent, type PointerEvent, useRef } from "react";

const STEP = 16;
// by where it is, not the panel's name: a search for "Properties" or "Time" by label finds the panel itself
const EDGES: Record<Panel, string> = {
  left: "Left panel edge",
  right: "Right panel edge",
  timeline: "Bottom panel edge",
};
const BIG_STEP = 64;

/**
 * The edge of a side panel or the timeline: drag it to resize, double-click it or press Enter to fold the panel
 * away and back. Arrow keys move it, Home and End go to the panel's least and most. A drag is shown as it goes
 * through `onLive`, without React, and kept once with `onChange` when the pointer lets go.
 */
export function Splitter(props: {
  panel: Panel;
  layout: Layout;
  /** As drawn: within the window, 0 when folded. */
  size: number;
  onLive(layout: Layout): void;
  onChange(layout: Layout): void;
}) {
  const { panel, layout } = props;
  const { label, min, max } = panels[panel];
  const p = layout[panel];
  // which way the pointer or an arrow grows the panel: the left one rightwards, the others towards the canvas
  const sign = panel === "left" ? 1 : -1;
  const across = panel !== "timeline";
  const drag = useRef<{ at: number; from: number; last: Layout } | null>(null);
  const resized = (size: number): Layout => ({
    ...layout,
    [panel]: { size: clampSize(panel, size), collapsed: false },
  });

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault(); // no text selection while dragging
    e.currentTarget.setPointerCapture(e.pointerId);
    // a folded panel opens from its least size under the pointer
    drag.current = { at: across ? e.clientX : e.clientY, from: p.collapsed ? min : props.size, last: layout };
    e.currentTarget.classList.add("is-dragging");
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const moved = (across ? e.clientX : e.clientY) - d.at;
    if (moved === 0 && d.last === layout) return; // a click, not a drag: a double click folds
    d.last = resized(d.from + sign * moved);
    props.onLive(d.last);
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    e.currentTarget.classList.remove("is-dragging");
    if (d && d.last !== layout) props.onChange(d.last);
  };
  const toggle = () => props.onChange({ ...layout, [panel]: { ...p, collapsed: !p.collapsed } });
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? BIG_STEP : STEP;
    const grow = across
      ? { ArrowRight: sign * step, ArrowLeft: -sign * step }
      : { ArrowUp: step, ArrowDown: -step };
    const by = (grow as Record<string, number | undefined>)[e.key];
    const from = p.collapsed ? min : props.size;
    let next: Layout | null = null;
    if (by !== undefined) next = resized(p.collapsed && by < 0 ? min : from + by);
    else if (e.key === "Home") next = resized(min);
    else if (e.key === "End") next = resized(max);
    else if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    e.stopPropagation(); // the canvas's arrows are its own
    if (next) props.onChange(next);
    else toggle();
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: a focusable window splitter is a separator with a value, which <hr> cannot be
    <div
      role="separator"
      tabIndex={0}
      className={`ed-split ed-split--${panel}${p.collapsed ? " is-collapsed" : ""}`}
      aria-label={EDGES[panel]}
      aria-orientation={across ? "vertical" : "horizontal"}
      // 0 is folded away, as the window splitter pattern has it
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={p.collapsed ? 0 : props.size}
      aria-valuetext={p.collapsed ? `${label} folded away` : `${label}, ${props.size} pixels`}
      aria-keyshortcuts="Enter"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={toggle}
      onKeyDown={onKeyDown}
    />
  );
}
