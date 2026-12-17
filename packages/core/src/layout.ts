import Yoga, {
  Align,
  Edge,
  FlexDirection,
  Gutter,
  Justify,
  MeasureMode,
  type Node as YogaNode,
} from "yoga-layout";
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
  const kids = (n: Node) => childrenOf(doc, n.id).filter((c) => propsOf(c).visible);
  const isFlex = (n: Node) => n.kind === "frame" && propsOf(n).layout !== "none";
  // a number is itself, fill is the parent's size, hug (and a group, which has no size) is undecided
  const want = (v: Size | undefined, parent: Dim): Dim =>
    typeof v === "number" ? v : v === "fill" ? parent : undefined;

  /** The size of a node that is not an auto-layout frame, given what is decided. Places the children it holds. */
  function content(n: Node, w: Dim, h: Dim, maxW: number | null = null): WH {
    const p = propsOf(n);
    if (n.kind === "text") {
      const m = env.text.measure(textRun(p), w ?? maxW);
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
      const { x, y } = propsOf(c);
      const size = sizeOf(c, w, h);
      boxes.set(c.id, { x, y, ...size });
      farX = Math.max(farX, x + size.w);
      farY = Math.max(farY, y + size.h);
    }
    return { w: w ?? farX, h: h ?? farY };
  }

  /** Lays out an auto-layout frame and everything in it with one Yoga tree; returns the frame's size. */
  function flex(root: Node, w: Dim, h: Dim): WH {
    const made: [YogaNode, Node][] = [];
    const build = (n: Node, y: YogaNode) => {
      const p = propsOf(n);
      const row = p.layout === "row";
      y.setFlexDirection(row ? FlexDirection.Row : FlexDirection.Column);
      y.setGap(Gutter.All, p.gap);
      [Edge.Top, Edge.Right, Edge.Bottom, Edge.Left].forEach((edge, i) => {
        y.setPadding(edge, p.padding[i]);
      });
      y.setJustifyContent(JUSTIFY[p.mainAlign]);
      y.setAlignItems(ALIGN[p.crossAlign]);
      kids(n).forEach((c, i) => {
        const cy = Yoga.Node.create();
        y.insertChild(cy, i);
        made.push([cy, c]);
        const cp = propsOf(c);
        if (typeof cp.w === "number") cy.setWidth(cp.w);
        if (typeof cp.h === "number") cy.setHeight(cp.h);
        const [main, cross] = row ? [cp.w, cp.h] : [cp.h, cp.w];
        if (main === "fill") {
          cy.setFlexGrow(1);
          cy.setFlexShrink(1);
          cy.setFlexBasis(0);
        }
        if (cross === "fill") cy.setAlignSelf(Align.Stretch);
        if (isFlex(c)) build(c, cy);
        else
          cy.setMeasureFunc((mw, wMode, mh, hMode) => {
            const size = content(
              c,
              wMode === MeasureMode.Exactly ? mw : undefined,
              hMode === MeasureMode.Exactly ? mh : undefined,
              wMode === MeasureMode.AtMost ? mw : null,
            );
            return { width: size.w, height: size.h };
          });
      });
    };
    const top = Yoga.Node.create();
    try {
      if (w !== undefined) top.setWidth(w);
      if (h !== undefined) top.setHeight(h);
      build(root, top);
      top.calculateLayout(undefined, undefined);
      for (const [y, n] of made) {
        const box = {
          x: y.getComputedLeft(),
          y: y.getComputedTop(),
          w: y.getComputedWidth(),
          h: y.getComputedHeight(),
        };
        boxes.set(n.id, box);
        if (!isFlex(n)) content(n, box.w, box.h); // now that its size is final, place what it holds
      }
      return { w: top.getComputedWidth(), h: top.getComputedHeight() };
    } finally {
      top.freeRecursive();
    }
  }

  /** The size of any node inside a parent of the given size (undefined where the parent hugs). Lays out its subtree. */
  function sizeOf(n: Node, parentW: Dim, parentH: Dim): WH {
    const p = propsOf(n);
    const w = want(p.w, parentW);
    const h = want(p.h, parentH);
    return isFlex(n) ? flex(n, w, h) : content(n, w, h);
  }

  let top = doc.nodes.get(target);
  if (!top || top.kind === "document") throw new Error(`cannot lay out "${target}"`);
  while (top.kind !== "page") {
    const parent = doc.nodes.get(top.parent as Id);
    if (!parent || parent.kind === "page") break;
    top = parent;
  }
  const p = propsOf(top);
  const size = top.kind === "page" ? content(top, undefined, undefined) : sizeOf(top, undefined, undefined);
  boxes.set(top.id, { x: p.x ?? 0, y: p.y ?? 0, ...size });
  return boxes;
}
