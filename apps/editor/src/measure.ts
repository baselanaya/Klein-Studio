import type { TextMeasurer } from "@klein/core";

/**
 * A measurer that remembers. Laying out a paragraph is the dear part of evaluating a frame, and a drag evaluates
 * the frame it is in on every frame while its text stays what it was. The fonts are fixed once the renderer
 * exists, so the same run at the same width always measures the same.
 */
export function remember(text: TextMeasurer, most = 20_000): TextMeasurer {
  const seen = new Map<string, ReturnType<TextMeasurer["measure"]>>();
  return {
    families: text.families,
    measure(run, maxWidth) {
      const key = `${maxWidth}|${run.size}|${run.weight}|${run.lineHeight}|${run.align}|${run.font}|${run.content}`;
      let m = seen.get(key);
      if (!m) {
        m = text.measure(run, maxWidth);
        if (seen.size >= most) seen.clear(); // shortcut: forgets everything when full, not the oldest; fine at this size
        seen.set(key, m);
      }
      return m;
    },
  };
}
