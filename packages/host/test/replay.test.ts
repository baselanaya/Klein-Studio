import type { HistoryEntry } from "@klein/core";
import { REPLAY_FPS, replayPlan, replayVtt } from "../src/replay.ts";

const entry = (rev: number, label: string, name = "Claude"): HistoryEntry => ({
  rev,
  actor: { kind: "agent", id: "a1", name },
  label,
  at: rev,
  ids: [],
});
const size = { w: 390, h: 844 };

test("one step per transaction between from (exclusive) and to, each shown for its seconds to the frame", () => {
  const entries = [entry(3, "Card"), entry(1, "Page"), entry(2, "Title", "Ana")];
  const plan = replayPlan(entries, 0, 3, 0.7, size);
  expect(plan.steps).toEqual([
    { rev: 1, caption: "Claude: Page" },
    { rev: 2, caption: "Ana: Title" },
    { rev: 3, caption: "Claude: Card" },
  ]);
  // 0.7 s is 21 frames at 30 fps: each step starts on its own time's frame, and the film is 3 x 0.7 s
  expect(plan.starts).toEqual([0, 21, 42, 63]);
  expect(replayPlan(entries, 1, 2, 1, size).steps.map((s) => s.rev)).toEqual([2]);
  // a phone frame, fitted under 1080 with the caption bar, sides even
  expect([plan.w % 2, plan.h % 2, plan.h]).toEqual([0, 0, 1080]);
});

test("a long session is grouped so the film stays inside the export limit; a group names its count", () => {
  const entries = Array.from({ length: 300 }, (_, k) => entry(k + 1, `Step ${k + 1}`));
  const plan = replayPlan(entries, 0, 300, 1, size);
  expect(plan.steps).toHaveLength(100); // 300 s in groups of 3
  expect(plan.steps[0]).toEqual({ rev: 3, caption: "Claude: Step 1 and 2 more" });
  expect((plan.starts.at(-1) as number) / REPLAY_FPS).toBeLessThanOrEqual(120);
  const mixed = replayPlan([entry(1, "A"), entry(2, "B", "Ana"), entry(3, "C")], 0, 3, 60, size);
  expect(mixed.steps).toEqual([
    { rev: 2, caption: "Several: A and 1 more" },
    { rev: 3, caption: "Claude: C" },
  ]);
});

test("WebVTT: one cue per step in order, timed to its frames, the text escaped", () => {
  const plan = replayPlan([entry(1, "Hero <b>bold</b> & --> arrows"), entry(2, "Footer")], 0, 2, 1.5, size);
  expect(replayVtt(plan)).toBe(
    "WEBVTT\n\n1\n00:00:00.000 --> 00:00:01.500\nClaude: Hero &lt;b&gt;bold&lt;/b&gt; &amp; --&gt; arrows\n\n" +
      "2\n00:00:01.500 --> 00:00:03.000\nClaude: Footer\n",
  );
});
