import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { type AgentActivity, trackActivity, type Where } from "../src/activity.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "klein-activity-")));
writeFileSync(join(root, "a.klein"), "{}");
const conn = { id: "c1", roots: [root] };
const agent = { kind: "agent", id: "agent:claude-code:c1", name: "claude-code" } as const;
const told = () => {
  const out: [Where, AgentActivity][] = [];
  return { out, track: trackActivity((where, a) => out.push([where, a])) };
};

test("a call is told to the tabs of the document it names, with the nodes it names", () => {
  const { out, track } = told();
  const end = track.began(conn, agent, "klein_render_image", { doc: "a.klein", target: "n1" });
  end();
  expect(out).toEqual([
    [
      join(root, "a.klein"),
      { agent: agent.id, name: "claude-code", state: "start", tool: "klein_render_image", ids: ["n1"] },
    ],
    [
      join(root, "a.klein"),
      { agent: agent.id, name: "claude-code", state: "end", tool: "klein_render_image" },
    ],
  ]);
});

test("a call that names no document goes where the agent last worked, or to its roots before that", () => {
  const { out, track } = told();
  track.began(conn, agent, "klein_get_schema", {})();
  track.began(conn, agent, "klein_get_outline", { doc: "a.klein" })();
  track.began(conn, agent, "klein_get_schema", {})();
  expect(out.map(([where]) => where)).toEqual([
    [root],
    [root],
    join(root, "a.klein"),
    join(root, "a.klein"),
    join(root, "a.klein"),
    join(root, "a.klein"),
  ]);
});

test("calls side by side end once; opening the editor, a person and a branch are not told", () => {
  const { out, track } = told();
  const [one, two] = [
    track.began(conn, agent, "klein_check", {}),
    track.began(conn, agent, "klein_check", {}),
  ];
  one();
  expect(out.filter(([, a]) => a.state === "end")).toHaveLength(0);
  two();
  expect(out.filter(([, a]) => a.state === "end")).toHaveLength(1);
  out.length = 0;
  track.began(conn, agent, "klein_open_in_editor", { doc: "a.klein" })();
  track.began(conn, { kind: "user", id: "user:klein:c2" }, "klein_check", { doc: "a.klein" })();
  expect(out).toEqual([]);
  // a branch is its own copy: the tab shows main, so the call is told where the agent worked before (its roots)
  track.began({ id: "c3", roots: [root] }, agent, "klein_get_outline", { doc: "a.klein#try" })();
  expect(out.every(([where]) => Array.isArray(where))).toBe(true);
});

test("an agent that leaves is told once, and only if it was ever seen", () => {
  const { out, track } = told();
  track.left(conn, agent);
  expect(out).toEqual([]);
  track.began(conn, agent, "klein_check", { doc: "a.klein" })();
  track.left(conn, agent);
  expect(out.at(-1)).toEqual([[root], { agent: agent.id, name: "claude-code", state: "gone" }]);
});

test("how a call ended is told with its end, where the daemon knows", () => {
  const { out, track } = told();
  track.began(conn, agent, "klein_apply", { doc: "a.klein" })("refused");
  track.began(conn, agent, "klein_apply", { doc: "a.klein" })("ok");
  track.began(conn, agent, "klein_apply", { doc: "a.klein" })();
  expect(out.filter(([, a]) => a.state === "end").map(([, a]) => a.ended)).toEqual([
    "refused",
    "ok",
    undefined,
  ]);
});

test("an agent's export tells its frames to the document's tabs, at most four times a second", () => {
  const out: [Where, AgentActivity][] = [];
  let now = 0;
  const track = trackActivity(
    (where, a) => out.push([where, a]),
    () => now,
  );
  const doc = join(root, "a.klein");
  const job = (frame: number, state = "running", id = "j1") => ({ id, state, frame, frames: 270, doc });
  // a job nobody here asked for (the person's own export) is not an agent's work
  track.job(job(1));
  expect(out).toEqual([]);
  const end = track.began(conn, agent, "klein_export", { doc: "a.klein", save_as: "a.mp4" });
  track.job(job(0, "queued"));
  end("ok");
  out.length = 0;
  for (let frame = 1; frame <= 60; frame++) {
    now += 10; // 600 ms of frames, one every 10 ms
    track.job(job(frame));
  }
  const frames = out.map(([, a]) => a.frame);
  expect(frames).toEqual([25, 50]);
  expect(out[0]).toEqual([
    doc,
    { agent: agent.id, name: "claude-code", state: "job", frame: 25, frames: 270 },
  ]);
  // another job of the same document is not this agent's
  track.job(job(3, "running", "j2"));
  expect(out).toHaveLength(2);
  // the end is always told, whenever it comes, and then the agent is no longer the document's exporter
  track.job(job(270, "done"));
  expect(out.at(-1)?.[1]).toMatchObject({ state: "job", frame: 270, over: true });
  track.job(job(5));
  expect(out).toHaveLength(3);
});

test("an export that started no job leaves the next job of the document to whoever starts it", () => {
  const { out, track } = told();
  track.began(conn, agent, "klein_export", { doc: "a.klein", save_as: "a.png" })("ok");
  out.length = 0;
  track.job({ id: "j9", state: "running", frame: 1, frames: 10, doc: join(root, "a.klein") });
  expect(out).toEqual([]);
});

test("only a call that names a document itself is exact about it, and so is the export job it starts", () => {
  const out: [Where, AgentActivity["state"], boolean][] = [];
  const track = trackActivity((where, a, exact) => out.push([where, a.state, exact]));
  const doc = join(root, "a.klein");
  const job = { id: "j1", state: "running", frame: 1, frames: 10, doc };
  track.began(conn, agent, "klein_get_schema", {})(); // nothing named yet: the roots
  const exported = track.began(conn, agent, "klein_export", { doc: "a.klein", save_as: "a.mp4" });
  track.job(job);
  exported("ok");
  track.job({ ...job, state: "done" });
  track.began(conn, agent, "klein_get_schema", {})(); // where it last worked, which this call did not name
  const branched = track.began(conn, agent, "klein_export", { doc: "a.klein#try", save_as: "b.mp4" });
  track.job({ ...job, id: "j2" });
  branched("ok");
  track.left(conn, agent);
  expect(out).toEqual([
    [[root], "start", false],
    [[root], "end", false],
    [doc, "start", true],
    [doc, "job", true],
    [doc, "end", true],
    [doc, "job", true],
    [doc, "start", false],
    [doc, "end", false],
    [doc, "start", false],
    [doc, "job", false],
    [doc, "end", false],
    [[root], "gone", false],
  ]);
});
