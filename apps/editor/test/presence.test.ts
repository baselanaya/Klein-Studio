import { expect, test } from "vitest";
import { aimed, BUILD, corner, doing, glide, heard, LINGER_MS, progress, schedule } from "../src/presence.ts";

test("a few layers build in one by one, a step apart", () => {
  const s = schedule(5);
  expect(s).toMatchObject({ size: 1, units: 5, step: BUILD.stepMs });
  expect(s.total).toBe(4 * BUILD.stepMs + BUILD.unitMs);
  expect(progress(s, 0, 0)).toBe(0);
  expect(progress(s, 1, BUILD.stepMs)).toBe(0); // the second has not begun when the first is under way
  expect(progress(s, 0, BUILD.stepMs)).toBeGreaterThan(0);
  expect(progress(s, 4, s.total)).toBe(1);
});

test("however many layers, a transaction has built in within the cap", () => {
  for (const n of [1, 2, 12, 24, 25, 300, 5000]) {
    const s = schedule(n);
    expect(s.total).toBeLessThanOrEqual(BUILD.totalMs);
    expect(s.units).toBeLessThanOrEqual(BUILD.maxUnits);
    expect(s.units * s.size).toBeGreaterThanOrEqual(n); // every layer is in a unit
    expect(progress(s, s.units - 1, s.total)).toBe(1);
  }
  expect(schedule(300)).toMatchObject({ size: 13, units: 24 });
  expect(schedule(1)).toMatchObject({ units: 1, step: 0, total: BUILD.unitMs });
  expect(schedule(0).total).toBe(0);
});

test("a part only moves forward, and ends exactly as it will stay", () => {
  const s = schedule(8);
  let last = 0;
  for (let t = 0; t <= s.total + 100; t += 10) {
    const p = progress(s, 3, t);
    expect(p).toBeGreaterThanOrEqual(last);
    last = p;
  }
  expect(last).toBe(1);
});

test("the cursor is at the part being placed, and stays on the last one", () => {
  const s = schedule(4);
  expect(aimed(s, 0)).toBe(0);
  expect(aimed(s, BUILD.stepMs * 2.5)).toBe(2);
  expect(aimed(s, 10_000)).toBe(3);
  expect(aimed(schedule(1), 500)).toBe(0);
  expect(corner({ x: 10, y: 20, w: 30, h: 40 })).toEqual({ x: 40, y: 60 });
});

test("the cursor's path closes on its target smoothly and arrives", () => {
  const to = { x: 300, y: 100 };
  let at = { x: 0, y: 0 };
  let step = Number.POSITIVE_INFINITY;
  for (let i = 0; i < 200 && at !== to; i++) {
    const next = glide(at, to, 16);
    const moved = Math.hypot(next.x - at.x, next.y - at.y);
    expect(moved).toBeLessThanOrEqual(Math.max(step, 0.3)); // never speeds up again (the last quarter pixel snaps)
    expect(next.y / (next.x || 1)).toBeCloseTo(1 / 3, 5); // on the straight line
    step = moved;
    at = next;
  }
  expect(at).toBe(to);
  // the same way in the same time, whatever the frame rate
  const slow = glide({ x: 0, y: 0 }, to, 32);
  const fast = glide(glide({ x: 0, y: 0 }, to, 16), to, 16);
  expect(slow.x).toBeCloseTo(fast.x, 6);
  expect(glide(at, to, 0)).toBe(to);
});

test("what an agent is doing follows the daemon's messages", () => {
  const a = { agent: "agent:claude-code:1", name: "claude-code" };
  let list = heard([], { ...a, state: "start", tool: "klein_render_image", ids: ["n1", 7] }, 1000);
  expect(list).toEqual([{ ...a, tool: "klein_render_image", last: null, ids: ["n1"], at: 1000 }]);
  expect(doing(list[0] ?? a0, 1000)).toBe("rendering a still");
  list = heard(list, { ...a, state: "end", tool: "klein_render_image" }, 3000);
  expect(list).toEqual([{ ...a, tool: null, last: "klein_render_image", ids: [], at: 3000 }]);
  // between calls only what it did is said, and after a while nothing
  expect(doing(list[0] ?? a0, 4000)).toBe("rendered a still");
  expect(doing(list[0] ?? a0, 3000 + LINGER_MS)).toBe("");
  const two = heard(
    list,
    { agent: "agent:codex:2", name: "codex", state: "start", tool: "klein_new_tool" },
    5000,
  );
  expect(two.map((x) => x.name)).toEqual(["claude-code", "codex"]);
  expect(doing(two[1] ?? a0, 5000)).toBe("working"); // a tool this editor does not know
  expect(heard(two, { ...a, state: "gone" }, 6000).map((x) => x.name)).toEqual(["codex"]);
});
const a0 = { tool: null, last: null, at: 0 };
