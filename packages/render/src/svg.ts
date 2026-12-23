import type { Clip, Mat2D, Paint, ResolvedLayer, ResolvedScene, ResolvedText } from "@klein/core";

const n = (v: number) => String(Math.round(v * 1000) / 1000 + 0);
const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);
const matrix = (m: Mat2D) => `matrix(${m.map(n).join(" ")})`;
/** ` fill="#RRGGBB"`, with ` fill-opacity` when the colour is see-through. `name` is fill, stroke, stop or flood. */
const colour = (name: string, hex: string) => {
  const alpha = Number.parseInt(hex.slice(7, 9), 16) / 255;
  const attr = name === "stop" || name === "flood" ? `${name}-color` : name;
  return ` ${attr}="${hex.slice(0, 7)}"${alpha < 1 ? ` ${name}-opacity="${n(alpha)}"` : ""}`;
};
const base64 = (bytes: Uint8Array) => {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};
const FIT = { cover: "xMidYMid slice", contain: "xMidYMid meet", stretch: "none" };

/** Each line as a tspan at its place; a line that crosses run edges splits into one tspan per style. */
function textSpans(t: ResolvedText): string {
  let cursor = 0;
  return t.lines
    .map((line) => {
      // where the line sits in the content: lines keep every character but the breaks between them
      const at = `<tspan x="${n(line.x)}" y="${n(line.baseline)}">`;
      const start = t.content.indexOf(line.text, cursor);
      const runs = t.runs ?? [];
      if (start < 0 || !runs.length) return `${at}${esc(line.text)}</tspan>`;
      cursor = start + line.text.length;
      const cuts = [
        ...new Set([
          start,
          cursor,
          ...runs.flatMap((r) => [r.start, r.end]).filter((c) => c > start && c < cursor),
        ]),
      ].sort((a, b) => a - b);
      const parts = cuts.slice(0, -1).map((a, i) => {
        const b = cuts[i + 1] as number;
        // runs may overlap, the later one winning as it does on the canvas: one attribute each, or it is not XML
        const r = Object.assign({}, ...runs.filter((r) => r.start <= a && r.end >= b)) as Partial<
          (typeof runs)[number]
        >;
        let attrs = "";
        if (r.weight) attrs += ` font-weight="${n(r.weight)}"`;
        if (r.size) attrs += ` font-size="${n(r.size)}"`;
        if (r.font) attrs += ` font-family="'${esc(r.font)}'"`;
        if (r.italic !== undefined) attrs += ` font-style="${r.italic ? "italic" : "normal"}"`;
        if (r.underline) attrs += ` text-decoration="underline"`;
        if (r.color) attrs += colour("fill", r.color);
        const text = esc(t.content.slice(a, b));
        return attrs ? `<tspan${attrs}>${text}</tspan>` : text;
      });
      return `${at}${parts.join("")}</tspan>`;
    })
    .join("");
}

/**
 * A resolved scene as a standalone SVG document.
 * shortcut: text is `<text>` naming its font family, so it looks right only where that font is installed;
 * embed the fonts or convert text to outlines when SVG has to be portable.
 */
export function toSvg(
  scene: ResolvedScene,
  images: (hash: string) => { mime: string; bytes: Uint8Array } | null,
): string {
  const defs: string[] = [];
  const count = { p: 0, c: 0, f: 0, s: 0 };
  const id = (letter: keyof typeof count) => `${letter}${++count[letter]}`;
  const clipIds = new Map<string, string>();

  /** The id of the clip path for a chain of clips; each one is cut by the one before it. */
  const clipOf = (clips: readonly Clip[]): string | undefined => {
    const last = clips.at(-1);
    if (!last) return;
    const key = JSON.stringify(clips);
    const known = clipIds.get(key);
    if (known) return known;
    const outer = clipOf(clips.slice(0, -1));
    const made = id("c");
    const rx = last.radius ? ` rx="${n(last.radius)}"` : "";
    const at = ` transform="${matrix(last.transform)}"`;
    const cut = last.shape;
    const outline =
      cut?.kind === "ellipse"
        ? `<ellipse cx="${n(last.w / 2)}" cy="${n(last.h / 2)}" rx="${n(last.w / 2)}" ry="${n(last.h / 2)}"${at}/>`
        : cut?.kind === "path"
          ? `<path d="${esc(cut.d)}"${cut.evenOdd ? ` clip-rule="evenodd"` : ""}${at}/>`
          : `<rect width="${n(last.w)}" height="${n(last.h)}"${rx}${at}/>`;
    defs.push(`<clipPath id="${made}"${outer ? ` clip-path="url(#${outer})"` : ""}>${outline}</clipPath>`);
    clipIds.set(key, made);
    return made;
  };

  const shape = (l: ResolvedLayer, attrs: string): string => {
    const { w, h } = l.size;
    if (l.kind === "ellipse")
      return `<ellipse cx="${n(w / 2)}" cy="${n(h / 2)}" rx="${n(w / 2)}" ry="${n(h / 2)}"${attrs}/>`;
    if (l.kind === "line") return `<line x2="${n(w)}"${attrs}/>`;
    if (l.kind === "path")
      return `<path d="${esc(l.path ?? "")}"${l.style.evenOdd ? ` fill-rule="evenodd"` : ""}${attrs}/>`;
    const rx = l.style.radius ? ` rx="${n(l.style.radius)}"` : "";
    return `<rect width="${n(w)}" height="${n(h)}"${rx}${attrs}/>`;
  };

  /** The attributes that paint with `paint`, defining a gradient if needed. Not for image paints. */
  const paintAttrs = (
    name: "fill" | "stroke",
    paint: Exclude<Paint, { kind: "image" }>,
    l: ResolvedLayer,
  ) => {
    if (paint.kind === "solid") return colour(name, paint.color);
    const made = id("p");
    const tag = paint.kind === "linear" ? "linearGradient" : "radialGradient";
    const where =
      paint.kind === "linear"
        ? `x1="${n(paint.from[0])}" y1="${n(paint.from[1])}" x2="${n(paint.to[0])}" y2="${n(paint.to[1])}"`
        : `cx="${n(paint.center[0])}" cy="${n(paint.center[1])}" r="${n(paint.radius)}"`;
    const stops = paint.stops.map((s) => `<stop offset="${n(s.at)}"${colour("stop", s.color)}/>`).join("");
    // unit-box coordinates scaled to the layer's box, exactly as the painter does
    const scale = `scale(${n(l.size.w || 1)} ${n(l.size.h || 1)})`;
    defs.push(
      `<${tag} id="${made}" gradientUnits="userSpaceOnUse" gradientTransform="${scale}" ${where}>${stops}</${tag}>`,
    );
    return ` ${name}="url(#${made})"`;
  };

  const filterOf = (l: ResolvedLayer): string | undefined => {
    const { shadows, blur, strokeWidth } = l.style;
    if (!shadows.length && !blur) return;
    const made = id("f");
    const reach = Math.ceil(
      Math.max(0, ...shadows.map((s) => Math.max(Math.abs(s.x), Math.abs(s.y)) + s.blur * 1.5)) +
        blur * 1.5 +
        strokeWidth,
    );
    const parts = shadows.map(
      (s, i) =>
        `<feFlood${colour("flood", s.color)} result="c"/><feGaussianBlur in="SourceAlpha" stdDeviation="${n(s.blur / 2)}"/>` +
        `<feOffset dx="${n(s.x)}" dy="${n(s.y)}"/><feComposite in="c" operator="in" result="s${i}"/>`,
    );
    if (shadows.length)
      parts.push(
        `<feMerge result="all">${shadows.map((_, i) => `<feMergeNode in="s${i}"/>`).join("")}<feMergeNode in="SourceGraphic"/></feMerge>`,
      );
    if (blur)
      parts.push(
        `<feGaussianBlur in="${shadows.length ? "all" : "SourceGraphic"}" stdDeviation="${n(blur / 2)}"/>`,
      );
    defs.push(
      `<filter id="${made}" filterUnits="userSpaceOnUse" x="${-reach}" y="${-reach}" width="${n(l.size.w + 2 * reach)}" height="${n(l.size.h + 2 * reach)}">${parts.join("")}</filter>`,
    );
    return made;
  };

  const body = scene.layers.map((l) => {
    const { w, h } = l.size;
    const inner: string[] = [];
    for (const fill of l.style.fills) {
      if (fill.kind === "image") {
        const image = images(fill.asset);
        if (!image) continue;
        const cut = id("s");
        defs.push(`<clipPath id="${cut}">${shape(l, "")}</clipPath>`);
        inner.push(
          `<image href="data:${image.mime};base64,${base64(image.bytes)}" width="${n(w)}" height="${n(h)}" preserveAspectRatio="${FIT[fill.fit]}" clip-path="url(#${cut})"/>`,
        );
      } else if (l.text) {
        inner.push(
          `<text font-family="'${esc(l.text.font)}'" font-size="${n(l.text.size)}" font-weight="${n(l.text.weight)}"${l.text.italic ? ` font-style="italic"` : ""}${l.text.letterSpacing ? ` letter-spacing="${n(l.text.letterSpacing)}"` : ""} xml:space="preserve"${paintAttrs("fill", fill, l)}>${textSpans(l.text)}</text>`,
        );
      } else inner.push(shape(l, paintAttrs("fill", fill, l)));
    }
    const sides = l.style.strokeWidths;
    if (!l.text && sides && l.kind === "rect") {
      // per side, inside the box: a band along each side (shortcut: square corners)
      const [t, r, b, lf] = sides;
      const bands = [
        [0, 0, w, t],
        [w - r, 0, r, h],
        [0, h - b, w, b],
        [0, 0, lf, h],
      ].filter((band) => (band[2] as number) > 0 && (band[3] as number) > 0);
      for (const stroke of l.style.strokes)
        if (stroke.kind !== "image")
          for (const [x, y, bw, bh] of bands)
            inner.push(
              `<rect x="${n(x as number)}" y="${n(y as number)}" width="${n(bw as number)}" height="${n(bh as number)}"${paintAttrs("fill", stroke, l)}/>`,
            );
    } else if (!l.text && l.style.strokeWidth > 0) {
      const cap =
        (l.style.strokeCap ? ` stroke-linecap="${l.style.strokeCap}"` : "") +
        (l.style.strokeJoin ? ` stroke-linejoin="${l.style.strokeJoin}"` : "");
      const dash = l.style.strokeDash ? ` stroke-dasharray="${l.style.strokeDash.map(n).join(" ")}"` : "";
      for (const stroke of l.style.strokes)
        if (stroke.kind !== "image")
          inner.push(
            shape(
              l,
              ` fill="none"${paintAttrs("stroke", stroke, l)} stroke-width="${n(l.style.strokeWidth)}"${cap}${dash}`,
            ),
          );
    }
    if (!inner.length) return ""; // nothing to paint with
    const filter = filterOf(l);
    const drawn =
      `<g transform="${matrix(l.transform)}"${l.opacity < 1 ? ` opacity="${n(l.opacity)}"` : ""}${filter ? ` filter="url(#${filter})"` : ""}${l.style.blend ? ` style="mix-blend-mode:${l.style.blend}"` : ""}>` +
      `${inner.join("")}</g>`;
    // the clip is in scene space, so it goes on a group outside the layer's own transform
    const clip = clipOf(l.clips);
    return clip ? `<g clip-path="url(#${clip})">${drawn}</g>` : drawn;
  });

  const { w, h } = scene.size;
  const background = scene.background.endsWith("00")
    ? ""
    : `<rect width="${n(w)}" height="${n(h)}"${colour("fill", scene.background)}/>`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${n(w)}" height="${n(h)}" viewBox="0 0 ${n(w)} ${n(h)}">\n` +
    `${defs.length ? `<defs>${defs.join("\n")}</defs>\n` : ""}${background}${body.filter(Boolean).join("\n")}\n</svg>\n`
  );
}
