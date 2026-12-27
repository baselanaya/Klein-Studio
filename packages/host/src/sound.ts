/**
 * A scene's sound as an agent can check it without hearing it: for each sound, its beat (tempo and beat times) and
 * its hits, in scene seconds, and the blocks that start just off a beat. The loudness curve comes from
 * `klein-encode --audio-envelope`, one value every 10 ms; everything here is arithmetic on it.
 */
import { DEFAULTS, type Node } from "@klein/core";

export type Envelope = { seconds: number; hop: number; hi: number[] };
export type Rhythm = {
  seconds: number;
  bpm: number | null;
  beats: number[];
  hits: number[];
};

const MIN_BPM = 60;
const MAX_BPM = 200;
const MIN_GAP_S = 0.08;

const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0);

/** How sharply the sound rises at each step: the rise of the log of `hi`, never below 0. */
export function onsets(e: Envelope): number[] {
  const log = e.hi.map((v) => Math.log1p(v));
  return log.map((v, k) => (k === 0 ? 0 : Math.max(0, v - (log[k - 1] as number))));
}

/** The beat and hits of a sound file, in the file's own seconds. */
export function rhythmOf(e: Envelope): Rhythm {
  const s = onsets(e);
  const n = s.length;
  // a hit: the sharpest rise within 50 ms, well above the rises around it (1 s either way)
  const spread = Math.sqrt(mean(s.map((v) => v * v)));
  const hits: number[] = [];
  const near = Math.round(0.05 / e.hop);
  const around = Math.round(1 / e.hop);
  for (let k = 1; k < n; k++) {
    const v = s[k] as number;
    if (v <= 0) continue;
    let top = true;
    for (let j = Math.max(0, k - near); j <= Math.min(n - 1, k + near) && top; j++)
      if ((s[j] as number) > v || ((s[j] as number) === v && j < k)) top = false;
    if (!top) continue;
    const local = mean(s.slice(Math.max(0, k - around), k + around));
    const t = k * e.hop;
    if (v > local + 0.5 * spread && (!hits.length || t - (hits.at(-1) as number) >= MIN_GAP_S)) hits.push(t);
  }
  // the tempo: the lag, 60 to 200 bpm, at which the rises best repeat themselves
  const lo = Math.ceil(60 / MAX_BPM / e.hop);
  const hi = Math.floor(60 / MIN_BPM / e.hop);
  // blurred by a step either way, so a beat that falls between steps still meets itself
  const blur = s.map((v, k) => v + 0.5 * ((s[k - 1] ?? 0) + (s[k + 1] ?? 0)));
  const zero = blur.reduce((a, v) => a + v * v, 0);
  const corr = (lag: number) => {
    let c = 0;
    for (let k = lag; k < n; k++) c += (blur[k] as number) * (blur[k - lag] as number);
    return c;
  };
  let best = 0;
  let lag = 0;
  const c: number[] = [];
  for (let l = lo - 1; l <= hi + 1; l++) c[l] = corr(l);
  for (let l = lo; l <= hi; l++)
    if ((c[l] as number) > best) {
      best = c[l] as number;
      lag = l;
    }
  // a beat also repeats at two and three beats: the shortest lag that repeats nearly as well is the beat, weighed by
  // loudness so quieter hits between the beats (hats, an offbeat snare) do not count as beats of their own
  const loud = e.hi.map((v, k) => Math.max(0, v - (e.hi[k - 1] ?? 0)));
  const wide = loud.map((v, k) => v + 0.5 * ((loud[k - 1] ?? 0) + (loud[k + 1] ?? 0)));
  const heard = (l: number) => {
    let c = 0;
    for (let k = l; k < n; k++) c += (wide[k] as number) * (wide[k - l] as number);
    return c;
  };
  const peak = (k: number) => {
    const near = [k - 1, k, k + 1].filter((l) => l >= lo && l <= hi);
    return near.length ? near.reduce((x, l) => ((c[l] as number) > (c[x] as number) ? l : x)) : undefined;
  };
  for (const m of [3, 2]) {
    const top = peak(Math.round(lag / m));
    if (
      top !== undefined &&
      (c[top] as number) >= 0.8 * (c[lag] as number) &&
      heard(top) >= 0.8 * heard(lag)
    ) {
      lag = top;
      break;
    }
  }
  const twice = peak(2 * lag); // the beat found is the off-beat too, and the real beat is the louder half
  if (twice !== undefined && heard(lag) < 0.8 * heard(twice)) lag = twice;
  best = c[lag] as number;
  // too weak a repeat, or too few hits to repeat at all, is no beat
  if (!zero || best < 0.2 * zero || hits.length < 4)
    return { seconds: e.seconds, bpm: null, beats: [], hits: hits.map(ms) };
  // between steps: the top of the parabola through the best lag and its neighbours
  const [a, b, d] = [c[lag - 1] as number, best, c[lag + 1] as number];
  const shift = a - 2 * b + d === 0 ? 0 : (0.5 * (a - d)) / (a - 2 * b + d);
  let period = (lag + Math.max(-0.5, Math.min(0.5, shift))) * e.hop;
  // where the beats fall: the phase whose grid lands on the most rise
  const at = (t: number) => {
    const k = Math.round(t / e.hop);
    return (s[k] ?? 0) + 0.5 * Math.max(s[k - 1] ?? 0, s[k + 1] ?? 0);
  };
  let phase = 0;
  let top = -1;
  for (let p = 0; p < period; p += e.hop) {
    let score = 0;
    for (let i = 0; p + i * period < e.seconds; i++) score += at(p + i * period);
    if (score > top) {
      top = score;
      phase = p;
    }
  }
  // then onto the hits themselves, as steps are 10 ms: a least-squares line through the hits near the grid, by beat
  const onGrid = hits
    .map((t) => ({ t, i: Math.round((t - phase) / period) }))
    .filter(({ t, i }) => Math.abs(t - phase - i * period) < period / 8);
  if (onGrid.length >= 4) {
    const mi = mean(onGrid.map((h) => h.i));
    const mt = mean(onGrid.map((h) => h.t));
    const sii = onGrid.reduce((a, h) => a + (h.i - mi) ** 2, 0);
    const fit = sii > 0 ? onGrid.reduce((a, h) => a + (h.i - mi) * (h.t - mt), 0) / sii : 0;
    // a fit far from the repeat it started from is the hits disagreeing: keep the repeat
    if (Math.abs(fit - period) < 0.1 * period) {
      period = fit;
      phase = mt - period * mi;
    }
  }
  phase = ((phase % period) + period) % period;
  const beats: number[] = [];
  for (let i = 0; phase + i * period < e.seconds; i++) beats.push(ms(phase + i * period));
  return { seconds: e.seconds, bpm: Math.round(600 / period) / 10, beats, hits: hits.map(ms) };
}

const ms = (t: number) => Math.round(t * 1000) / 1000;

export type SceneSound = {
  id: string;
  bpm: number | null;
  beats: number[];
  hits: number[];
};
export type OffBeat = { block: string; t0: number; beat: number; off: number };

const MAX_TIMES = 64;

/**
 * A scene's sounds placed in scene time, and the blocks whose start is near a beat (within a quarter of one) but not
 * on it (more than one frame off). `rhythm` gives each sound's file its rhythm, or null when it cannot be read.
 */
export function sceneSound(
  scene: Node,
  nodes: readonly Node[],
  rhythm: (audio: Node) => Rhythm | null,
): { sounds: SceneSound[]; off_beat: OffBeat[]; unread: string[] } {
  const { duration, fps } = { ...DEFAULTS.scene, ...scene.props } as { duration: number; fps: number };
  const sounds: SceneSound[] = [];
  const unread: string[] = [];
  const grids: { beats: number[]; period: number }[] = [];
  for (const a of nodes.filter((n) => n.kind === "audio" && n.props.asset)) {
    const r = rhythm(a);
    if (!r) {
      unread.push(a.name);
      continue;
    }
    const { start, in: trimIn } = { ...DEFAULTS.audio, ...a.props } as { start: number; in: number };
    const out = a.props.out === undefined ? Number.POSITIVE_INFINITY : Number(a.props.out);
    const from = start;
    const to = Math.min(duration, start + Math.max(0, Math.min(out, r.seconds) - trimIn));
    // file seconds to scene seconds, kept only where the sound plays
    const place = (ts: number[]) =>
      ts
        .filter((t) => t >= trimIn && t < out)
        .map((t) => ms(start + t - trimIn))
        .filter((t) => t >= from && t <= to);
    const beats = place(r.beats);
    sounds.push({
      id: a.id,
      bpm: r.bpm,
      beats: beats.slice(0, MAX_TIMES),
      hits: place(r.hits).slice(0, MAX_TIMES),
    });
    if (r.bpm) grids.push({ beats, period: 60 / r.bpm });
  }
  const off_beat: OffBeat[] = [];
  for (const b of nodes.filter((n) => n.kind === "block")) {
    const t0 = Number(b.props.t0 ?? 0);
    let nearest: { beat: number; off: number; period: number } | undefined;
    for (const g of grids)
      for (const beat of g.beats) {
        const off = t0 - beat;
        if (!nearest || Math.abs(off) < Math.abs(nearest.off)) nearest = { beat, off, period: g.period };
      }
    if (nearest && Math.abs(nearest.off) > 1 / fps && Math.abs(nearest.off) < nearest.period / 4)
      off_beat.push({ block: b.id, t0: ms(t0), beat: nearest.beat, off: ms(nearest.off) });
  }
  return { sounds, off_beat: off_beat.slice(0, MAX_TIMES), unread };
}
