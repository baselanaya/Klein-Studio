import { generateKeyBetween } from "fractional-indexing";

/** A new order key strictly between `a` and `b`; null means the start or the end. */
export const orderBetween = (a: string | null, b: string | null): string => generateKeyBetween(a, b);

export const isOrder = (s: string): boolean => {
  try {
    generateKeyBetween(s, null);
    return true;
  } catch {
    return false;
  }
};
