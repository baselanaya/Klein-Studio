import { type Envelope, rhythmOf } from "../src/sound.ts";

/** An envelope of `seconds` with a hit at each of `at` (seconds) over a floor. */
const clicks = (seconds: number, at: number[], floor = 10): Envelope => {
  const hi = Array.from({ length: Math.round(seconds * 100) }, () => floor);
  for (const t of at) hi[Math.round(t * 100)] = 900;
  return { seconds, hop: 0.01, hi };
};

test("a click every 2/3 s from 0.3 s is 90 bpm with its beats on the clicks", () => {
  const at = Array.from({ length: 15 }, (_, i) => 0.3 + (i * 2) / 3);
  const r = rhythmOf(clicks(10, at));
  expect(r.bpm).toBeCloseTo(90, 0);
  expect(r.beats.slice(0, 4).map((t) => Math.round(t * 100) / 100)).toEqual([0.3, 0.97, 1.63, 2.3]);
  expect(r.hits).toHaveLength(15);
});

test("a steady tone, or silence, has no beat", () => {
  const steady = rhythmOf({ seconds: 5, hop: 0.01, hi: Array(500).fill(400) });
  expect(steady).toMatchObject({ bpm: null, beats: [], hits: [] });
  const silent = rhythmOf({ seconds: 2, hop: 0.01, hi: Array(200).fill(0) });
  expect(silent).toMatchObject({ bpm: null, beats: [], hits: [] });
});

test("a few hits with no repeat are hits, not a beat", () => {
  const r = rhythmOf(clicks(6, [0.5, 2.1, 4.4]));
  expect(r.bpm).toBeNull();
  expect(r.hits).toEqual([0.5, 2.1, 4.4]);
});
