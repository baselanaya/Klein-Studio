import type { Op, TempRef } from "@klein/core";
import { importSvg, parseXml, type SvgLayer, SvgRefused } from "@klein/render";
import { layoutHints, svgText } from "./import-svg.ts";
import { LOWERINGS, type LowerCtx, type LowerResult } from "./lower.ts";

/** `{op:"markup", ref?, at, jsx | html | svg}`: exactly one source, translated to frames, shapes and text. */
LOWERINGS.markup = (op, ctx) => {
  const sources = (["jsx", "html", "svg"] as const).filter((k) => op[k] !== undefined);
  if (sources.length !== 1)
    return { problems: [{ path: "op", message: 'markup takes exactly one of "jsx", "html" or "svg"' }] };
  const source = sources[0] as "jsx" | "html" | "svg";
  const text = op[source];
  if (typeof text !== "string")
    return { problems: [{ path: source, message: `${source} must be a string` }] };
  const extra = Object.keys(op).filter((k) => !["op", "ref", "at", source].includes(k));
  if (extra.length)
    return { problems: [{ path: extra[0] as string, message: `markup has no field "${extra[0]}"` }] };
  return source === "svg" ? lowerSvg(op, text, ctx) : lowerMarkup(op, source, text, ctx);
};

/** An SVG (its text, or the hash of an imported .svg) as layers. */
function lowerSvg(op: Record<string, unknown>, svg: string, ctx: LowerCtx): LowerResult {
  let frame: SvgLayer;
  try {
    let text = svg;
    if (/^[0-9a-f]{64}$/.test(svg)) {
      const bytes = ctx.asset(svg);
      if (!bytes)
        return { problems: [{ path: "svg", message: `there is no asset ${svg} beside the document` }] };
      text = svgText(bytes);
    }
    const root = parseXml(text);
    frame = importSvg(ctx.ck, root, {
      hints: layoutHints(root, ctx.warn),
      warn: ctx.warn,
      measure: (t) => {
        const m = ctx.env.text.measure(
          {
            content: t.content,
            font: t.font,
            size: t.size,
            weight: t.weight,
            align: "left",
            lineHeight: 1.3,
            ...(t.letterSpacing ? { letterSpacing: t.letterSpacing } : {}),
            ...(t.italic ? { italic: true } : {}),
          },
          null,
        );
        return { w: m.w, baseline: m.lines[0]?.baseline ?? t.size * 0.8 };
      },
    });
  } catch (e) {
    if (e instanceof SvgRefused) return { problems: [{ path: "svg", message: e.message }] };
    throw e;
  }
  const prefix = `$_svg${++imports}`;
  let made = 0;
  const ops: Op[] = [];
  const add = (l: SvgLayer, at: Record<string, unknown>, ref: string) => {
    ops.push({ op: "create", ref: ref as TempRef, kind: l.kind, name: l.name, at, props: l.props } as Op);
    for (const c of l.children ?? []) add(c, { parent: ref }, `${prefix}_${++made}`);
  };
  add(frame, op.at as Record<string, unknown>, typeof op.ref === "string" ? op.ref : prefix);
  return { ops };
}
/** Lowered refs must differ between the imports of one batch. */
let imports = 0;

/** Restricted JSX + Tailwind or HTML + inline CSS as auto-layout frames. */
function lowerMarkup(
  _op: Record<string, unknown>,
  source: "jsx" | "html",
  _text: string,
  _ctx: LowerCtx,
): LowerResult {
  return { problems: [{ path: source, message: `${source} import is not built yet` }] };
}
