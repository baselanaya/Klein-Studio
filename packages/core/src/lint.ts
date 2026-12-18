import { evaluate } from "./evaluate.ts";
import { orphansOf, resolveDoc } from "./resolve.ts";
import type { Env, Rect, ResolvedLayer } from "./scene.ts";
import type { Doc, Id } from "./types.ts";

export type LintCode = "overflow" | "clipped-text" | "overlap" | "missing-font" | "missing-asset" | "orphan";
export type LintIssue = { code: LintCode; id: Id; message: string; rect: Rect };

const SLACK = 0.5; // pixels; below this a difference is rounding, not a mistake
const px = (n: number) => `${Math.round(n * 10) / 10}px`;

/**
 * Automatic checks on a page or a design node. One issue per node per code, in paint order. A layer inside an
 * instance is reported by its NodeAddr, which `set` accepts.
 */
export function lint(input: Doc, target: Id, env: Env): readonly LintIssue[] {
  const doc = resolveDoc(input);
  const { layers } = evaluate(doc, target, 0, env);
  const bySource = new Map(layers.map((l) => [l.addr, l]));
  const issues: LintIssue[] = [];
  const report = (l: ResolvedLayer, code: LintCode, message: string) =>
    issues.push({ code, id: l.addr as Id, message, rect: l.rect });
  const name = (id: Id) => JSON.stringify(doc.nodes.get(id)?.name ?? id);

  /** The layer of the nearest frame above `id`, no higher than the target. */
  const frameOf = (id: Id): ResolvedLayer | undefined => {
    for (let n = doc.nodes.get(id); n && n.id !== target && n.parent; ) {
      n = doc.nodes.get(n.parent);
      if (n?.kind === "frame") return bySource.get(n.id);
    }
    return;
  };

  const orphans = new Map<string, string[]>();
  for (const o of orphansOf(doc)) orphans.set(o.id, [...(orphans.get(o.id) ?? []), o.message]);
  const texts: ResolvedLayer[] = [];
  for (const l of layers) {
    const lost = orphans.get(l.addr);
    if (lost) report(l, "orphan", lost.join("; "));
    const frame = frameOf(l.addr as Id);
    if (frame) {
      const a = l.rect;
      const b = frame.rect;
      const over = Math.max(b.x - a.x, b.y - a.y, a.x + a.w - (b.x + b.w), a.y + a.h - (b.y + b.h));
      if (over > SLACK) report(l, "overflow", `reaches ${px(over)} outside its frame ${name(frame.source)}`);
    }
    if (l.text) {
      const needs = env.text.measure(l.text, l.size.w);
      const widest = Math.max(0, ...needs.lines.map((line) => line.w));
      if (needs.h > l.size.h + SLACK)
        report(l, "clipped-text", `its lines need ${px(needs.h)} of height and the box is ${px(l.size.h)}`);
      else if (widest > l.size.w + SLACK)
        report(l, "clipped-text", `a line is ${px(widest)} wide and the box is ${px(l.size.w)}`);
      // shortcut: every text against every earlier text, on bounds; index them when a page has thousands.
      const under = texts.find(
        (o) =>
          Math.min(o.rect.x + o.rect.w, l.rect.x + l.rect.w) - Math.max(o.rect.x, l.rect.x) > SLACK &&
          Math.min(o.rect.y + o.rect.h, l.rect.y + l.rect.h) - Math.max(o.rect.y, l.rect.y) > SLACK,
      );
      if (under) report(l, "overlap", `overlaps the text ${name(under.source)}`);
      texts.push(l);
      if (!env.text.families.includes(l.text.font))
        report(
          l,
          "missing-font",
          `font "${l.text.font}" is not bundled; ${env.text.families[0]} is drawn instead`,
        );
    }
    for (const paint of [...l.style.fills, ...l.style.strokes])
      if (paint.kind === "image" && !env.assets.size(paint.asset)) {
        report(l, "missing-asset", `no usable image asset ${paint.asset.slice(0, 12)}… beside the file`);
        break;
      }
  }
  return issues;
}
