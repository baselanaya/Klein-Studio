import Yoga, { Align, Edge, FlexDirection, Gutter, Justify, MeasureMode } from "yoga-layout";
import { childrenOf } from "./index-derived.ts";
import type { Env, Rect, TextRun } from "./scene.ts";
import { type AnyProps, propsOf, type Size } from "./schema.ts";
import type { Doc, Id, Node } from "./types.ts";

type Dim = number | undefined; // undefined: not decided from outside, so the content decides
type WH = { w: number; h: number };

const JUSTIFY = {
  start: Justify.FlexStart,
  center: Justify.Center,
  end: Justify.FlexEnd,
  "space-between": Justify.SpaceBetween,
};
const ALIGN = { start: Align.FlexStart, center: Align.Center, end: Align.FlexEnd };

export const textRun = (p: AnyProps): TextRun => ({
  content: p.content,
  font: p.font,
  size: p.size,
  weight: p.weight,
  align: p.align,
  lineHeight: p.lineHeight,
});

/**
 * The box of every visible node in the top-level tree that holds `target` (or on the page, if `target` is one),
 * each relative to its parent's box. The rules are in docs/plans/m1-evaluate-stills.md, "Layout rules".
 */
export function layout(doc: Doc, target: Id, env: Env): ReadonlyMap<Id, Rect> {
  const boxes = new Map<Id, Rect>();
  const sizes = new Map<string, WH>();
  const kids = (n: Node) => childrenOf(doc, n.id).filter((c) => propsOf(c).visible);
  const isFlex = (n: Node) => n.kind === "frame" && propsOf(n).layout !== "none";
  // a number is itself, fill is the parent's size, hug (and a group, which has no size) is undecided
  const want = (v: Size | undefined, parent: Dim): Dim =>
    typeof v === "number" ? v : v === "fill" ? parent : undefined;

  /** The size of a node, given what is decided from outside; its content decides the rest. */
  function sized(n: Node, w: Dim, h: Dim): WH {
    const key = `${n.id} ${w} ${h}`;
    const known = sizes.get(key);
    if (known) return known;
    const size = isFlex(n) ? flex(n, w, h, false) : content(n, w, h);
    sizes.set(key, size);
    return size;
  }

  function content(n: Node, w: Dim, h: Dim): WH {
    const p = propsOf(n);
    if (n.kind === "text") {
      const m = env.text.measure(textRun(p), w ?? null);
      return { w: w ?? Math.ceil(m.w), h: h ?? Math.ceil(m.h) };
    }
    if (n.kind === "image") {
      const natural = (p.asset && env.assets.size(p.asset)) || { w: 0, h: 0 };
      const ratio = natural.w && natural.h ? natural.h / natural.w : 0;
      return {
        w: w ?? (h !== undefined && ratio ? h / ratio : natural.w),
        h: h ?? (w !== undefined ? w * ratio : natural.h),
      };
    }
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
    if (isFlex(n)) flex(n, w, h, true);
    else
      for (const c of kids(n)) {
        const cp = propsOf(c);
        const cw = want(cp.w, w);
        const ch = want(cp.h, h);
        boxes.set(c.id, { x: cp.x, y: cp.y, ...sized(c, cw, ch) });
        place(c, cw, ch);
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
    const top = Yoga.Node.create();
    try {
      if (w !== undefined) top.setWidth(w);
      if (h !== undefined) top.setHeight(h);
      top.setFlexDirection(row ? FlexDirection.Row : FlexDirection.Column);
      top.setGap(Gutter.All, p.gap);
      [Edge.Top, Edge.Right, Edge.Bottom, Edge.Left].forEach((edge, i) => {
        top.setPadding(edge, p.padding[i]);
      });
      top.setJustifyContent(JUSTIFY[p.mainAlign]);
      top.setAlignItems(ALIGN[p.crossAlign]);
      children.forEach((c, i) => {
        const y = Yoga.Node.create();
        top.insertChild(y, i);
        const cp = propsOf(c);
        if (typeof cp.w === "number") y.setWidth(cp.w);
        if (typeof cp.h === "number") y.setHeight(cp.h);
        const [main, cross] = row ? [cp.w, cp.h] : [cp.h, cp.w];
        if (main === "fill") {
          y.setFlexGrow(1);
          y.setFlexShrink(1);
          y.setFlexBasis(0);
        }
        if (cross === "fill") y.setAlignSelf(Align.Stretch);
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
          boxes.set(c.id, box);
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
  while (top.kind !== "page" && top.kind !== "scene") {
    const parent = doc.nodes.get(top.parent as Id);
    if (!parent || parent.kind === "page" || parent.kind === "scene") break;
    top = parent;
  }
  const p = propsOf(top);
  // a scene's layers are laid out as a page's are, each by itself: "fill" has nothing to fill there
  const w = top.kind === "scene" ? undefined : want(p.w, undefined);
  const h = top.kind === "scene" ? undefined : want(p.h, undefined);
  boxes.set(top.id, { x: p.x ?? 0, y: p.y ?? 0, ...sized(top, w, h) });
  place(top, w, h);
  return boxes;
}
