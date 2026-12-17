// Padding is stored as top, right, bottom, left. The panel shows it as two fields, one per axis, until the
// sides of an axis differ or the person asks for all four.
const SIDES = { x: [1, 3], y: [0, 2] } as const;

/** What both sides of an axis are; null when they differ. */
export function axisOf(padding: readonly number[], axis: "x" | "y"): number | null {
  const [a, b] = SIDES[axis];
  const v = padding[a];
  return v !== undefined && v === padding[b] ? v : null;
}

/** The padding with both sides of an axis set to `v`; the other axis is left as it is. */
export const withAxis = (padding: readonly number[], axis: "x" | "y", v: number): number[] =>
  padding.map((p, i) => ((SIDES[axis] as readonly number[]).includes(i) ? v : p));
