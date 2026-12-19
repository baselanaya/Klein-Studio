/** A text's runs (ranges drawn differently, UTF-16 offsets, end excluded) as typing, Ctrl+B and colours change them. Pure. */
export type Run = {
  start: number;
  end: number;
  weight?: number;
  size?: number;
  color?: string;
  font?: string;
  italic?: boolean;
  underline?: boolean;
  link?: string;
};
type Style = Omit<Run, "start" | "end">;
type Key = keyof Style;

/** The text cut where any run (or an extra cut) starts or ends, each piece with every run over it laid on, later on top. */
function pieces(runs: readonly Run[], length: number, extra: readonly number[] = []) {
  const cuts = [
    ...new Set(
      [0, length, ...extra, ...runs.flatMap((r) => [r.start, r.end])].map((c) =>
        Math.min(length, Math.max(0, c)),
      ),
    ),
  ].sort((a, b) => a - b);
  return cuts.slice(1).map((end, i) => {
    const start = cuts[i] as number;
    const style: Style = {};
    for (const r of runs) if (r.start <= start && r.end >= end) Object.assign(style, without(r));
    return { start, end, style };
  });
}
const without = ({ start: _s, end: _e, ...style }: Run): Style => style;
const same = (a: Style, b: Style) =>
  JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

/** Back to runs: neighbouring pieces that look the same as one, plain ones left out. */
function pack(list: readonly { start: number; end: number; style: Style }[]): Run[] {
  const out: Run[] = [];
  for (const p of list) {
    if (!Object.keys(p.style).length || p.end <= p.start) continue;
    const last = out.at(-1);
    if (last && last.end === p.start && same(without(last), p.style)) last.end = p.end;
    else out.push({ start: p.start, end: p.end, ...p.style });
  }
  return out;
}

/**
 * Ctrl+B, Ctrl+I and Ctrl+U: `key` set to `value` over [start, end), or taken off it when every character there has it
 * already. The runs come back split where needed and merged where they meet.
 */
export function toggleRun<K extends Key>(
  runs: readonly Run[],
  length: number,
  start: number,
  end: number,
  key: K,
  value: NonNullable<Style[K]>,
): Run[] {
  if (end <= start) return [...runs];
  const list = pieces(runs, length, [start, end]);
  const inside = list.filter((p) => p.start >= start && p.end <= end);
  const on = !inside.every((p) => p.style[key] === value);
  for (const p of inside)
    if (on) p.style[key] = value;
    else delete p.style[key];
  return pack(list);
}

/** `key` set to `value` over [start, end), whatever was there: a colour picked for the selected characters. */
export function setRun<K extends Key>(
  runs: readonly Run[],
  length: number,
  start: number,
  end: number,
  key: K,
  value: NonNullable<Style[K]>,
): Run[] {
  if (end <= start) return [...runs];
  const list = pieces(runs, length, [start, end]);
  for (const p of list) if (p.start >= start && p.end <= end) p.style[key] = value;
  return pack(list);
}

/**
 * The runs after `removed` characters at `at` were replaced by `inserted` ones. What is typed at the end of a run,
 * or in place of what it covered, takes its style; what is typed at its start does not.
 */
export function shiftRuns(runs: readonly Run[], at: number, removed: number, inserted: number): Run[] {
  // before the change: stays; after it: shifts; in what was replaced: the start goes to `at`, the end past the new text
  const move = (p: number, end: boolean) =>
    p < at ? p : p >= at + removed ? p - removed + inserted : end ? at + inserted : at;
  return runs.flatMap((r) => {
    const start = move(r.start, false);
    const end = move(r.end, true);
    return end > start ? [{ ...r, start, end }] : [];
  });
}

/** Where two versions of a text differ: `removed` characters at `at` became `inserted` ones. */
export function diffText(before: string, after: string): { at: number; removed: number; inserted: number } {
  let at = 0;
  while (at < before.length && at < after.length && before[at] === after[at]) at++;
  let tail = 0;
  while (
    tail < before.length - at &&
    tail < after.length - at &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]
  )
    tail++;
  return { at, removed: before.length - at - tail, inserted: after.length - at - tail };
}
