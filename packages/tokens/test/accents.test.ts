// Every accent on every backdrop keeps the whole contrast contract (M16): the numbers, not pixels.
import {
  type Accent,
  accents,
  type Backdrop,
  backdrops,
  colors,
  contrastOf,
  contrastPairs,
  cssVariables,
  schemeFor,
} from "../src/index.ts";

const accentNames = Object.keys(accents) as Accent[];
const backdropNames = Object.keys(backdrops) as Backdrop[];

test("four accents and three backdrops, ultramarine on the dark pasteboard by default", () => {
  expect(accentNames).toHaveLength(4);
  expect(backdropNames).toHaveLength(3);
  expect(schemeFor("ultramarine", "dark")).toEqual(colors);
});

describe.each(accentNames)("%s", (accent) => {
  test.each(backdropNames)("passes every pair on the %s backdrop", (backdrop) => {
    const scheme = schemeFor(accent, backdrop);
    const failing = contrastPairs
      .map((pair) => ({ pair, ...contrastOf(scheme, pair) }))
      .filter((r) => r.ratio < r.pair.min)
      .map((r) => `${r.pair.use}: ${r.fgHex} on ${r.bgHex} = ${r.ratio.toFixed(2)} (needs ${r.pair.min})`);
    expect(failing).toEqual([]);
  });

  test("changes only the you colour and the pasteboard: rose, gold and the brand tile stay", () => {
    const scheme = schemeFor(accent, "grey");
    expect(scheme.agent).toEqual(colors.agent);
    expect(scheme.time).toEqual(colors.time);
    expect(scheme.agentTints).toEqual(colors.agentTints);
    expect(scheme.brand).toEqual(colors.brand);
    expect(scheme.canvas.playhead).toBe(colors.canvas.playhead);
    const changed = Object.entries(cssVariables(scheme))
      .filter(([name, value]) => cssVariables(colors)[name] !== value)
      .map(([name]) => name);
    const allowed =
      /^--k-(user-|focus-ring|surface-canvas|canvas-(selection-stroke|handle-stroke|marquee|guide|measure-fill|keyframe-selected))/;
    expect(changed.filter((n) => !allowed.test(n))).toEqual([]);
  });
});
