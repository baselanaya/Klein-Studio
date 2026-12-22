import Yoga, {
  Align,
  Edge,
  FlexDirection,
  Gutter,
  Justify,
  MeasureMode,
  PositionType,
  Wrap,
} from "yoga-layout";
import { childrenOf } from "./index-derived.ts";
import type { Env, Rect, TextRun } from "./scene.ts";
import { type AnyProps, propOf, propsOf, type Size } from "./schema.ts";
import type { Doc, Id, Node } from "./types.ts";

type Dim = number | undefined; // undefined: not decided from outside, so the content decides
type WH = { w: number; h: number };

const JUSTIFY = {
  start: Justify.FlexStart,
  center: Justify.Center,
  end: Justify.FlexEnd,
  "space-between": Justify.SpaceBetween,
};
const ALIGN = { start: Align.FlexStart, center: Align.Center, end: Align.FlexEnd, baseline: Align.FlexStart };
/** No rounding to whole pixels: a browser places flex items at fractions of a pixel, and codegen must match it. */
const CONFIG = Yoga.Config.create();
CONFIG.setPointScaleFactor(0);

/** The renderers read colours as #RRGGBBAA; a document may leave the alpha out. */
export const rgba = (color: string) => (color.length === 7 ? `${color}FF` : color).toUpperCase();

export const textRun = (p: AnyProps): TextRun => ({
  content: p.content,
  font: p.font,
  size: p.size,
  weight: p.weight,
  align: p.align,
  lineHeight: p.lineHeight,
  ...(p.letterSpacing ? { letterSpacing: p.letterSpacing } : {}),
  ...(p.italic ? { italic: true } : {}),
  ...(p.runs?.length ? { runs: p.runs.map((r) => (r.color ? { ...r, color: rgba(r.color) } : r)) } : {}),
});
const clamp = (v: number, min: unknown, max: unknown) =>
  Math.max(typeof min === "number" ? min : 0, Math.min(typeof max === "number" ? max : Infinity, v));

/**
 * The box of every visible node in the top-level tree that holds `target` (or on the page, if `target` is one),
 * each relative to its parent's box. The rules are in docs/plans/m1-evaluate-stills.md, "Layout rules".
 */
export function layout(doc: Doc, target: Id, env: Env): ReadonlyMap<Id, Rect> {
  const boxes = new Map<Id, Rect>();
  const laid = laidOut(doc, target, env);
  for (const id of laid.recs.keys()) {
    const box = laid.box(id);
    if (box) boxes.set(id, box);
  }
  return boxes;
}

/**
 * What layout knows of a node: its sizes by the `w h` it was asked for, its box, and the `w h` it was placed with.
 * They depend only on the node's subtree and those arguments.
 */
export type Rec = { sizes: Map<string, WH>; box?: Rect; placed?: string };

/**
 * `layout`, keeping what it learns in `recs` and reusing what is there (evaluate's memo, M11 Task 1). Every
 * record in `recs` must still hold for `doc`: the caller deletes those of nodes that changed, or that hold one that
 * changed. A node placed before with the same `w h` keeps the boxes of everything inside it, without a visit.
 */
export function laidOut(
  doc: Doc,
  target: Id,
  env: Env,
  recs = new Map<Id, Rec>(),
): { recs: Map<Id, Rec>; box: (id: Id) => Rect | undefined } {
  const rec = (id: Id) => {
    let r = recs.get(id);
    if (!r) {
      r = { sizes: new Map() };
      recs.set(id, r);
    }
    return r;
  };
  const kids = (n: Node) => childrenOf(doc, n.id).filter((c) => propOf(c, "visible"));
  const isFlex = (n: Node) => n.kind === "frame" && propOf(n, "layout") !== "none";
  // a number is itself, fill is the parent's size, hug (and a group, which has no size) is undecided
  const want = (v: Size | undefined, parent: Dim): Dim =>
    typeof v === "number" ? v : v === "fill" ? parent : undefined;

  /** The size of a node, given what is decided from outside; its content decides the rest. */
  function sized(n: Node, w: Dim, h: Dim): WH {
    const key = `${w} ${h}`;
    const known = rec(n.id).sizes.get(key);
    if (known) return known;
    const p = n.props;
    const limited =
      p.minW !== undefined || p.maxW !== undefined || p.minH !== undefined || p.maxH !== undefined;
    const raw = (cw: Dim, ch: Dim) => (isFlex(n) ? flex(n, cw, ch, false) : content(n, cw, ch));
    let size: WH;
    if (!limited) size = raw(w, h);
    else {
      // as CSS does: a width from outside is clamped; a content width past a limit is laid out again at it
      let cw = w === undefined ? undefined : clamp(w, p.minW, p.maxW);
      let ch = h === undefined ? undefined : clamp(h, p.minH, p.maxH);
      size = raw(cw, ch);
      if (cw === undefined && clamp(size.w, p.minW, p.maxW) !== size.w) cw = clamp(size.w, p.minW, p.maxW);
      if (ch === undefined && clamp(size.h, p.minH, p.maxH) !== size.h) ch = clamp(size.h, p.minH, p.maxH);
      if (cw !== w || ch !== h) size = raw(cw, ch);
      size = { w: clamp(size.w, p.minW, p.maxW), h: clamp(size.h, p.minH, p.maxH) };
    }
    rec(n.id).sizes.set(key, size);
    return size;
  }

  /** Where a node's first line of text sits from its top, at this size: the bottom for what has no text. */
  function baselineOf(n: Node, w: number, h: number): number {
    if (n.kind === "text") return env.text.measure(textRun(propsOf(n)), w).lines[0]?.baseline ?? h;
    if (!isFlex(n)) return h;
    place(n, w, h);
    const first = kids(n).find((c) => !propOf(c, "absolute"));
    const box = first && recs.get(first.id)?.box;
    return first && box ? box.y + baselineOf(first, box.w, box.h) : h;
  }

  function content(n: Node, w: Dim, h: Dim): WH {
    const p = propsOf(n);
    if (n.kind === "text") {
      const m = env.text.measure(textRun(p), w ?? null);
      // the width as shaped, not rounded up: a browser sizes a hugging text to the fraction of a pixel too
      return { w: w ?? m.w, h: h ?? Math.ceil(m.h) };
    }
    if (n.kind === "image" || n.kind === "video") {
      const natural = (p.asset && env.assets.size(p.asset)) || { w: 0, h: 0 };
      const ratio = natural.w && natural.h ? natural.h / natural.w : 0;
      return {
        w: w ?? (h !== undefined && ratio ? h / ratio : natural.w),
        h: h ?? (w !== undefined ? w * ratio : natural.h),
      };
    }
    if (w !== undefined && h !== undefined) return { w, h }; // its children cannot change its size
    let farX = 0;
    let farY = 0;
    for (const c of kids(n)) {
      const cp = propsOf(c);
      const size = sized(c, want(cp.w, w), want(cp.h, h));
      farX = Math.max(farX, cp.x + size.w);
      farY = Math.max(farY, cp.y + size.h);
    }
    return { w: w ?? farX, h: h ?? farY };
  }

  /** Records the boxes of everything inside `n`, which was sized with the same `w` and `h`. */
  function place(n: Node, w: Dim, h: Dim): void {
    const r = rec(n.id);
    const key = `${w} ${h}`;
    if (r.placed === key) return; // the boxes inside are as they were
    r.placed = key;
    if (isFlex(n)) flex(n, w, h, true);
    else {
      // an instance or a breakpoint drawn at another size than its component: children follow their constraints
      const base = { w: n.props.baseW, h: n.props.baseH };
      const own = typeof base.w === "number" || typeof base.h === "number" ? sized(n, w, h) : undefined;
      for (const c of kids(n)) {
        const cp = propsOf(c);
        let cw = want(cp.w, w);
        let ch = want(cp.h, h);
        let { x, y } = cp;
        if (own) {
          const axis = (pos: number, size: Dim, rule: string, from: unknown, to: number) => {
            if (typeof from !== "number" || from === to) return { pos, size };
            const d = to - from;
            if (rule === "right" || rule === "bottom") return { pos: pos + d, size };
            if (rule === "center") return { pos: pos + d / 2, size };
            if (rule === "stretch" && size !== undefined) return { pos, size: Math.max(0, size + d) };
            if (rule === "scale" && from > 0)
              return { pos: (pos * to) / from, size: size === undefined ? size : (size * to) / from };
            return { pos, size };
          };
          const hx = axis(
            x,
            typeof cp.w === "number" ? cw : undefined,
            cp.constraints.h ?? "left",
            base.w,
            own.w,
          );
          const vy = axis(
            y,
            typeof cp.h === "number" ? ch : undefined,
            cp.constraints.v ?? "top",
            base.h,
            own.h,
          );
          x = hx.pos;
          y = vy.pos;
          if (hx.size !== undefined) cw = hx.size;
          if (vy.size !== undefined) ch = vy.size;
        }
        rec(c.id).box = { x, y, ...sized(c, cw, ch) };
        place(c, cw, ch);
      }
    }
  }

  /**
   * One auto-layout frame and its children in Yoga. Each child is a leaf that reports its own size, so a child
   * that hugs is never squeezed by the space available.
   */
  function flex(n: Node, w: Dim, h: Dim, record: boolean): WH {
    const p = propsOf(n);
    const row = p.layout === "row";
    const children = kids(n);
    const top = Yoga.Node.create(CONFIG);
    try {
      if (w !== undefined) top.setWidth(w);
      if (h !== undefined) top.setHeight(h);
      top.setFlexDirection(row ? FlexDirection.Row : FlexDirection.Column);
      // Yoga ignores a negative gap; CSS has none either: both pull every item after the first back by it
      top.setGap(Gutter.All, Math.max(0, p.gap));
      if (p.wrap) top.setFlexWrap(Wrap.Wrap);
      const flowing = children.filter((c) => !propOf(c, "absolute"));
      [Edge.Top, Edge.Right, Edge.Bottom, Edge.Left].forEach((edge, i) => {
        top.setPadding(edge, p.padding[i]);
      });
      top.setJustifyContent(JUSTIFY[p.mainAlign]);
      top.setAlignItems(ALIGN[p.crossAlign]);
      // baseline alignment (a row only, as in CSS): each item moved down by how far its first baseline is above
      // the lowest one. Yoga's JS binding has no baseline function, so the offsets are top margins.
      const lift = new Map<Node, number>();
      if (row && p.crossAlign === "baseline") {
        const lines = flowing.map((c) => {
          const cp = propsOf(c);
          const s = sized(
            c,
            typeof cp.w === "number" ? cp.w : undefined,
            typeof cp.h === "number" ? cp.h : undefined,
          );
          return baselineOf(c, s.w, s.h);
        });
        const low = Math.max(0, ...lines);
        flowing.forEach((c, i) => {
          lift.set(c, low - (lines[i] as number));
        });
      }
      children.forEach((c, i) => {
        const y = Yoga.Node.create(CONFIG);
        top.insertChild(y, i);
        const cp = propsOf(c);
        if (typeof cp.w === "number") y.setWidth(cp.w);
        if (typeof cp.h === "number") y.setHeight(cp.h);
        for (const [set, v] of [
          [y.setMinWidth, cp.minW],
          [y.setMaxWidth, cp.maxW],
          [y.setMinHeight, cp.minH],
          [y.setMaxHeight, cp.maxH],
        ] as const)
          if (typeof v === "number") set.call(y, v);
        if (cp.absolute) {
          y.setPositionType(PositionType.Absolute);
          y.setPosition(Edge.Left, cp.x);
          y.setPosition(Edge.Top, cp.y);
          if (cp.w === "fill") y.setWidthPercent(100);
          if (cp.h === "fill") y.setHeightPercent(100);
        }
        const [main, cross] = row ? [cp.w, cp.h] : [cp.h, cp.w];
        if (main === "fill" && !cp.absolute) {
          y.setFlexGrow(1);
          y.setFlexShrink(1);
          y.setFlexBasis(0);
        }
        if (cross === "fill" && !cp.absolute) y.setAlignSelf(Align.Stretch);
        if (p.gap < 0 && !cp.absolute && flowing.indexOf(c) > 0)
          y.setMargin(row ? Edge.Left : Edge.Top, p.gap);
        const down = lift.get(c);
        if (down) y.setMargin(Edge.Top, down);
        y.setMeasureFunc((mw, wMode, mh, hMode) => {
          const size = sized(
            c,
            wMode === MeasureMode.Exactly ? mw : undefined,
            hMode === MeasureMode.Exactly ? mh : undefined,
          );
          return { width: size.w, height: size.h };
        });
      });
      top.calculateLayout(undefined, undefined);
      if (record)
        children.forEach((c, i) => {
          const y = top.getChild(i);
          const box = {
            x: y.getComputedLeft(),
            y: y.getComputedTop(),
            w: y.getComputedWidth(),
            h: y.getComputedHeight(),
          };
          rec(c.id).box = box;
          const cp = propsOf(c);
          // where the child hugs, its content decided its size, as when it was measured
          place(
            c,
            cp.w === "hug" || c.kind === "group" ? undefined : box.w,
            cp.h === "hug" || c.kind === "group" ? undefined : box.h,
          );
        });
      return { w: top.getComputedWidth(), h: top.getComputedHeight() };
    } finally {
      top.freeRecursive();
    }
  }

  let top = doc.nodes.get(target);
  if (!top || top.kind === "document") throw new Error(`cannot lay out "${target}"`);
  // the target is placed only if it and everything above it, below the top, is visible; a box from an earlier
  // layout may be left on a target that is no longer placed
  let shown = true;
  while (top.kind !== "page" && top.kind !== "scene") {
    const parent = doc.nodes.get(top.parent as Id);
    if (!parent || parent.kind === "page" || parent.kind === "scene") break;
    if (!propOf(top, "visible")) shown = false;
    top = parent;
  }
  const p = propsOf(top);
  // a scene's layers are laid out as a page's are, each by itself: "fill" has nothing to fill there
  const w = top.kind === "scene" ? undefined : want(p.w, undefined);
  const h = top.kind === "scene" ? undefined : want(p.h, undefined);
  rec(top.id).box = { x: p.x ?? 0, y: p.y ?? 0, ...sized(top, w, h) };
  place(top, w, h);
  const topId = top.id;
  /**
   * A box from `recs`, if this layout places the node: a record may keep a box from a layout that had the node as
   * its top, which places it whether it is visible or not.
   */
  const box = (id: Id) => {
    if (id === target && !shown) return;
    const node = doc.nodes.get(id);
    if (id !== topId && (!node || !propOf(node, "visible"))) return;
    return recs.get(id)?.box;
  };
  return { recs, box };
}
