import { orbit } from "../src/camera.ts";

const dist = (a: readonly number[], b: readonly number[]) =>
  Math.hypot(...a.map((v, i) => v - (b[i] as number)));

test("orbiting keeps the distance to what the camera looks at and turns about it", () => {
  const from = { position: [0, 0, 60] as const, lookAt: [0, 0, 0] as const };
  const turned = orbit(from, "orbit", 150, 0); // 0.3 degrees a pixel: 45 degrees
  expect(dist(turned.position, turned.lookAt)).toBeCloseTo(60, 1);
  expect(turned.lookAt).toEqual([0, 0, 0]);
  expect((Math.atan2(turned.position[0], turned.position[2]) * 180) / Math.PI).toBeCloseTo(-45, 1);
});

test("pitch stops short of straight up and straight down", () => {
  const from = { position: [0, 0, 60] as const, lookAt: [0, 0, 0] as const };
  const up = orbit(from, "orbit", 0, -10_000);
  const pitch = (Math.asin(up.position[1] / 60) * 180) / Math.PI;
  expect(pitch).toBeCloseTo(85, 0);
  expect(up.position.every(Number.isFinite)).toBe(true);
});

test("panning moves both; dollying moves only the camera, never through what it looks at", () => {
  const from = { position: [0, 0, 60] as const, lookAt: [0, 0, 0] as const };
  const panned = orbit(from, "pan", 100, 0);
  expect(panned.position[0] - from.position[0]).toBeCloseTo(panned.lookAt[0] - from.lookAt[0], 2);
  expect(panned.position[0]).not.toBe(0);
  const near = orbit(from, "dolly", 0, -100_000);
  expect(near.lookAt).toEqual([0, 0, 0]);
  expect(dist(near.position, near.lookAt)).toBeGreaterThanOrEqual(1);
  const far = orbit(from, "dolly", 0, 100);
  expect(dist(far.position, far.lookAt)).toBeGreaterThan(60);
});

test("a camera on its target is moved off it, not turned into NaN", () => {
  const r = orbit({ position: [5, 5, 5], lookAt: [5, 5, 5] }, "orbit", 10, 10);
  expect(r.position.every(Number.isFinite)).toBe(true);
});
