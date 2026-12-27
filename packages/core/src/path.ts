/** Path data (SVG `d`) as a resized box draws it. */

const COMMANDS = /([MmLlHhVvCcSsQqTtAaZz])([^MmLlHhVvCcSsQqTtAaZz]*)/g;
const NUMBER = /-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g;
const round = (n: number) => String(Math.round(n * 1000) / 1000 + 0);
const commands = (d: string) =>
  [...d.matchAll(COMMANDS)].map(([, cmd = "", args = ""]) => ({
    cmd,
    v: (args.match(NUMBER) ?? []).map(Number),
  }));

/** `d` with every coordinate scaled by sx, sy about the origin; an arc's radii scale, its rotation and flags stay. */
export function scalePath(d: string, sx: number, sy: number): string {
  return commands(d)
    .map(({ cmd, v }) => {
      const k = cmd.toUpperCase();
      const scaled = v.map((x, i) => {
        if (k === "H") return x * sx;
        if (k === "V") return x * sy;
        if (k === "A") return ([sx, sy, 1, 1, 1, sx, sy][i % 7] as number) * x;
        return x * (i % 2 ? sy : sx);
      });
      return `${cmd}${scaled.map(round).join(" ")}`;
    })
    .join(" ");
}

/** The width and height the end points of `d` span from the origin (control points and arc bulges aside). */
function extent(d: string): { w: number; h: number } {
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  let w = 0;
  let h = 0;
  for (const { cmd, v } of commands(d)) {
    const rel = cmd !== cmd.toUpperCase();
    const k = cmd.toUpperCase();
    const step = k === "H" || k === "V" ? 1 : k === "C" ? 6 : k === "S" || k === "Q" ? 4 : k === "A" ? 7 : 2;
    if (k === "Z") [x, y] = [sx, sy];
    for (let i = 0; i + step <= v.length; i += step) {
      const a = v.slice(i, i + step);
      if (k === "H") x = (rel ? x : 0) + (a[0] as number);
      else if (k === "V") y = (rel ? y : 0) + (a[0] as number);
      else [x, y] = [(rel ? x : 0) + (a[step - 2] as number), (rel ? y : 0) + (a[step - 1] as number)];
      if (k === "M" && i === 0) [sx, sy] = [x, y];
      w = Math.max(w, x);
      h = Math.max(h, y);
    }
  }
  return { w, h };
}

/**
 * How a path's outline scales to the box it is laid out in: by the box over its own `w` and `h`, as a rect or an
 * ellipse resizes, when a resized instance or a constraint changed its box. Undefined when it draws as written.
 * shortcut: an outline already drawn for the new box (an override of `d` per size, the workaround before paths
 * scaled) is told apart by its end points reaching that box; give outlines an explicit flag if that misjudges one.
 */
export function pathScale(
  props: { d?: unknown; w?: unknown; h?: unknown },
  box: { w: number; h: number },
): { sx: number; sy: number } | undefined {
  const { w, h, d } = props;
  if (typeof w !== "number" || typeof h !== "number" || typeof d !== "string" || w <= 0 || h <= 0) return;
  const sx = box.w / w;
  const sy = box.h / h;
  if (Math.abs(sx - 1) < 1e-3 && Math.abs(sy - 1) < 1e-3) return;
  const e = extent(d);
  const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(1, 0.02 * b);
  if (near(e.w, box.w) && near(e.h, box.h) && !(near(e.w, w) && near(e.h, h))) return;
  return { sx, sy };
}
