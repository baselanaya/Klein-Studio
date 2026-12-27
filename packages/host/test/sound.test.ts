import type { Id, Node } from "@klein/core";
import { type Envelope, rhythmOf, sceneSound } from "../src/sound.ts";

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

test("a beat that falls between 10 ms steps is not read at half its tempo", () => {
  for (const bpm of [124, 160, 174, 180, 196]) {
    const at = Array.from({ length: Math.floor((12 - 0.1) * (bpm / 60)) }, (_, i) => 0.1 + (i * 60) / bpm);
    expect(rhythmOf(clicks(12, at)).bpm, `${bpm} bpm`).toBeCloseTo(bpm, -0.5);
  }
});

test("quieter hits between the beats do not double the tempo", () => {
  const at = Array.from({ length: 18 }, (_, i) => 0.1 + (i * 2) / 3);
  const e = clicks(12, at);
  for (const t of at) e.hi[Math.round((t + 1 / 3) * 100)] = 200; // hats on the eighths
  expect(rhythmOf(e).bpm).toBeCloseTo(90, 0);
});

test("a scene that leaves duration and fps unset is 5 s at 60 fps, as everywhere else", () => {
  const node = (id: string, kind: string, props: Record<string, unknown>) =>
    ({ id: id as Id, kind, name: id, props }) as unknown as Node;
  const scene = node("s", "scene", {});
  const music = node("m", "audio", { asset: "x" });
  const block = node("b", "block", { t0: 1.02 }); // 20 ms off: more than a frame at 60 fps, less at 30
  const r = sceneSound(scene, [music, block], () => ({
    seconds: 8,
    bpm: 60,
    beats: [0, 1, 2, 3, 4, 5, 6, 7],
    hits: [],
  }));
  expect(r.sounds[0]?.beats).toEqual([0, 1, 2, 3, 4, 5]);
  expect(r.off_beat).toEqual([{ block: "b", t0: 1.02, beat: 1, off: 0.02 }]);
});
