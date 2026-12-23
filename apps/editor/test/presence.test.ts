import { expect, test } from "vitest";
import {
  aimed,
  BUILD,
  busy,
  corner,
  doing,
  glide,
  heard,
  LINGER_MS,
  pieces,
  progress,
  schedule,
} from "../src/presence.ts";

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
  const rest = { refused: false, job: null };
  expect(list).toEqual([
    { ...a, ...rest, tool: "klein_render_image", last: null, ids: ["n1"], near: [], at: 1000, ended: 0 },
  ]);
  expect(doing(list[0] ?? a0, 1000)).toBe("rendering a still");
  list = heard(list, { ...a, state: "end", tool: "klein_render_image" }, 3000);
  // where it was looking is kept, so its cursor stays on that page
  expect(list).toEqual([
    { ...a, ...rest, tool: null, last: "klein_render_image", ids: [], near: ["n1"], at: 3000, ended: 3000 },
  ]);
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

test("a refused call is said as refused, in the past tense, and the next call takes its place", () => {
  const a = { agent: "agent:claude-code:1", name: "claude-code" };
  let list = heard([], { ...a, state: "start", tool: "klein_apply" }, 1000);
  list = heard(list, { ...a, state: "end", tool: "klein_apply", ended: "refused" }, 1200);
  expect(list[0]).toMatchObject({ refused: true, ended: 1200 });
  expect(doing(list[0] ?? a0, 1300)).toBe("was refused");
  expect(doing(list[0] ?? a0, 1200 + LINGER_MS)).toBe("");
  list = heard(list, { ...a, state: "start", tool: "klein_apply" }, 2000);
  expect(doing(list[0] ?? a0, 2000)).toBe("applying changes");
  list = heard(list, { ...a, state: "end", tool: "klein_apply", ended: "ok" }, 2100);
  expect(doing(list[0] ?? a0, 2100)).toBe("applied changes");
  // anything but the two words the daemon uses is not a refusal
  list = heard(list, { ...a, state: "end", tool: "klein_apply", ended: { refused: true } }, 2200);
  expect(list[0]?.refused).toBe(false);
});

test("an export says how far it has come, between calls and while the agent waits for it", () => {
  const a = { agent: "agent:claude-code:1", name: "claude-code" };
  let list = heard([], { ...a, state: "start", tool: "klein_export" }, 1000);
  list = heard(list, { ...a, state: "job", frame: 0, frames: 270 }, 1010);
  expect(doing(list[0] ?? a0, 1010)).toBe("exporting, 0 of 270 frames");
  list = heard(list, { ...a, state: "end", tool: "klein_export", ended: "ok" }, 1020);
  list = heard(list, { ...a, state: "job", frame: 52, frames: 270 }, 2000);
  expect(list[0]).toMatchObject({ last: "klein_export", job: { frame: 52, frames: 270 }, ended: 1020 });
  expect(doing(list[0] ?? a0, 2000 + LINGER_MS)).toBe("exporting, 52 of 270 frames"); // it does not go quiet
  expect(busy(list[0] ?? { tool: null, job: null })).toBe(true);
  list = heard(list, { ...a, state: "start", tool: "klein_job" }, 2100);
  expect(doing(list[0] ?? a0, 2100)).toBe("exporting, 52 of 270 frames");
  // other work in the meantime is said as that work
  list = heard(list, { ...a, state: "start", tool: "klein_apply" }, 2200);
  expect(doing(list[0] ?? a0, 2200)).toBe("applying changes");
  list = heard(list, { ...a, state: "end", tool: "klein_apply" }, 2300);
  list = heard(list, { ...a, state: "job", frame: 270, frames: 270, over: true }, 3000);
  expect(list[0]?.job).toBeNull();
  expect(doing(list[0] ?? a0, 3000)).toBe("applied changes");
  // a tab that opens during an export hears of it from the next frame told; a count is a whole number, capped
  const late = heard([], { ...a, state: "job", frame: 3.6, frames: "many" }, 10);
  expect(late[0]).toMatchObject({ tool: null, last: null, job: { frame: 4, frames: 0 } });
  expect(doing(late[0] ?? a0, 10)).toBe("exporting");
  expect(heard([], { ...a, state: "job", frame: -5, frames: 1e99 }, 10)[0]?.job).toEqual({
    frame: 0,
    frames: 1e7,
  });
});

test("a sentence's numbers are apart from its words, for the mono face", () => {
  expect(pieces("exporting, 52 of 270 frames")).toEqual([
    { text: "exporting, ", num: false },
    { text: "52", num: true },
    { text: " of ", num: false },
    { text: "270", num: true },
    { text: " frames", num: false },
  ]);
  expect(pieces("read the outline")).toEqual([{ text: "read the outline", num: false }]);
  expect(pieces("")).toEqual([]);
});
