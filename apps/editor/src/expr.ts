/**
 * The number a person typed in a field: a number, sums with + - * / and brackets, "50%" of what is there,
 * or "2x" what is there. Null when it is not one. Parsed by hand: nothing typed here is ever run as code.
 */
export function evaluateExpr(text: string, current: number): number | null {
  const s = text.trim().replace(/,/g, ".").replace(/\s+/g, " ");
  if (!s || s.length > 100) return null;
  const scaled = /^(-?\d*\.?\d+) ?(%|x)$/i.exec(s);
  if (scaled) return tidy((Number(scaled[1]) * current) / (scaled[2] === "%" ? 100 : 1));
  let at = 0;
  const peek = () => {
    while (s[at] === " ") at++;
    return s[at];
  };
  const factor = (): number => {
    const c = peek();
    if (c === "-" || c === "+") {
      at++;
      return c === "-" ? -factor() : factor();
    }
    if (c === "(") {
      at++;
      const v = sum();
      if (peek() !== ")") return Number.NaN;
      at++;
      return v;
    }
    const m = /^\d*\.?\d+/.exec(s.slice(at));
    if (!m) return Number.NaN;
    at += m[0].length;
    return Number(m[0]);
  };
  const product = (): number => {
    let v = factor();
    for (let c = peek(); c === "*" || c === "/"; c = peek()) {
      at++;
      v = c === "*" ? v * factor() : v / factor();
    }
    return v;
  };
  const sum = (): number => {
    let v = product();
    for (let c = peek(); c === "+" || c === "-"; c = peek()) {
      at++;
      v = c === "+" ? v + product() : v - product();
    }
    return v;
  };
  const v = sum();
  return peek() === undefined ? tidy(v) : null;
}
const tidy = (v: number) => (Number.isFinite(v) && Math.abs(v) < 1e9 ? Math.round(v * 100) / 100 : null);
