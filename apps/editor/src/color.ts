/** A colour as the picker holds it: hue 0..360, the rest 0..1. The document holds #RRGGBB or #RRGGBBAA. */
export type Hsva = { h: number; s: number; v: number; a: number };

export function toHsva(hex: string): Hsva {
  const [r, g, b, a = 255] = [1, 3, 5, 7].flatMap((i) =>
    i < hex.length ? Number.parseInt(hex.slice(i, i + 2), 16) : [],
  );
  const [R, G, B] = [(r ?? 0) / 255, (g ?? 0) / 255, (b ?? 0) / 255];
  const max = Math.max(R, G, B);
  const d = max - Math.min(R, G, B);
  const h = !d ? 0 : max === R ? ((G - B) / d + 6) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return { h: h * 60, s: max ? d / max : 0, v: max, a: a / 255 };
}

export function toHex({ h, s, v, a }: Hsva): string {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  const bytes = [f(5), f(3), f(1), ...(a < 1 ? [a] : [])];
  return `#${bytes
    .map((x) =>
      Math.round(Math.max(0, Math.min(1, x)) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`.toUpperCase();
}

/** What a person typed for a colour, as the document writes it; null if it is not one. */
export function parseColor(text: string): string | null {
  const t = text.trim().replace(/^#/, "");
  if (!/^(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(t)) return null;
  return `#${t.length < 6 ? [...t].map((c) => c + c).join("") : t}`.toUpperCase();
}
