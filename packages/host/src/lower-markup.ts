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
function lowerSvg(_op: Record<string, unknown>, _svg: string, _ctx: LowerCtx): LowerResult {
  return { problems: [{ path: "svg", message: "SVG import is not built yet" }] };
}

/** Restricted JSX + Tailwind or HTML + inline CSS as auto-layout frames. */
function lowerMarkup(
  _op: Record<string, unknown>,
  source: "jsx" | "html",
  _text: string,
  _ctx: LowerCtx,
): LowerResult {
  return { problems: [{ path: source, message: `${source} import is not built yet` }] };
}
