// klein_job's long-poll, progress notifications and MCP Tasks on klein_export, against the SDK client. The
// daemon is a fake: an export job that draws one of 20 frames every 60 ms and, as the real one does, tells its
// front ends of each frame without being asked (M18).
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { TasksClientExtension } from "@modelcontextprotocol/client/ext/tasks";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createServer, type JobEvent, jobEvent } from "../src/server.ts";

const FRAMES = 20;
function daemon() {
  const calls: string[] = [];
  let began = 0;
  let cancelled = false;
  const job = () => {
    const frame = cancelled ? 0 : Math.min(FRAMES, Math.floor((performance.now() - began) / 60));
    const state = cancelled ? "cancelled" : frame === FRAMES ? "done" : "running";
    return { id: "j1", state, frame, frames: FRAMES, path: "klein-out/a.mp4" };
  };
  const following = new Set<(job: JobEvent) => void>();
  const jobs = (fn: (job: JobEvent) => void) => {
    following.add(fn);
    return () => void following.delete(fn);
  };
  const call = async (
    name: string,
    args: unknown,
    _client?: string,
    _ask?: unknown,
    signal?: AbortSignal,
  ) => {
    const a = args as { id?: string; cancel?: boolean; wait_seconds?: number };
    calls.push(`${name}${a.cancel ? " cancel" : ""}${a.wait_seconds ? " wait" : ""}`);
    if (name === "klein_export") {
      began = performance.now();
      cancelled = false;
      const pushing = setInterval(() => {
        for (const fn of following) fn(job());
        if (job().state !== "running") clearInterval(pushing);
      }, 30);
      const until = performance.now() + (a.wait_seconds ?? 0) * 1000;
      while (job().state === "running" && performance.now() < until && !signal?.aborted)
        await new Promise((r) => setTimeout(r, 10));
      return { structured: { path: "klein-out/a.mp4", job: "j1", state: job().state, frames: FRAMES } };
    }
    if (a.cancel) cancelled = true;
    const until = performance.now() + (a.wait_seconds ?? 0) * 1000;
    while (["running"].includes(job().state) && performance.now() < until && !signal?.aborted)
      await new Promise((r) => setTimeout(r, 10));
    return { structured: job() };
  };
  return { call, calls, jobs };
}

async function connect(
  d: { call: Parameters<typeof createServer>[0]; jobs: ReturnType<typeof daemon>["jobs"] },
  tasks?: TasksClientExtension,
) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  // the entry `klein mcp` serves through, over an in-memory pair: 2026-07-28
  serveStdio(() => createServer(d.call, "0", "all", undefined, undefined, undefined, d.jobs), {
    transport: b,
  });
  const client = new Client(
    { name: "test", version: "1" },
    { versionNegotiation: { mode: { pin: "2026-07-28" } }, ...(tasks ? { extensions: [tasks] } : {}) },
  );
  await client.connect(a);
  return client;
}
const exportArgs = { doc: "a.klein", target: "s", format: "mp4", save_as: "a.mp4" };

test("klein_job wait_seconds with a progress token: frames as progress notifications, then the ended job", async () => {
  const d = daemon();
  const client = await connect(d);
  await client.callTool({ name: "klein_export", arguments: exportArgs });
  const seen: { progress: number; total?: number | undefined }[] = [];
  const r = await client.callTool(
    { name: "klein_job", arguments: { id: "j1", wait_seconds: 10 } },
    { onprogress: (p) => seen.push(p) },
  );
  expect(r.structuredContent).toMatchObject({ state: "done", frame: FRAMES });
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.every((p) => p.total === FRAMES)).toBe(true);
  const steps = seen.map((p) => p.progress);
  expect(steps).toEqual([...steps].sort((a, b) => a - b));
  expect(new Set(steps).size).toBe(steps.length);
  // the daemon was asked once for the whole wait: the frames on the way were pushed, not polled (M18)
  expect(d.calls.filter((c) => c.startsWith("klein_job"))).toEqual(["klein_job wait"]);
  // without a token, no notifications, the same answer
  const quiet = await client.callTool({ name: "klein_job", arguments: { id: "j1", wait_seconds: 1 } });
  expect(quiet.structuredContent).toMatchObject({ state: "done" });
});

test("klein_export is a task where the client negotiates Tasks; klein_job stays the fallback", async () => {
  const d = daemon();
  const tasks = new TasksClientExtension();
  const client = await connect(d, tasks);
  const outcome = await tasks.callTool({ name: "klein_export", arguments: exportArgs });
  expect(outcome.kind).toBe("task");
  if (outcome.kind !== "task") return;
  const statuses: string[] = [];
  const done = await tasks.waitFor(outcome.task.taskId, {
    pollIntervalMs: 50,
    onUpdate: (t) => void statuses.push(t.statusMessage ?? ""),
  });
  expect(done.status).toBe("completed");
  // the task's result is klein_job's answer once the job ended
  expect(
    (done as unknown as { result: { structuredContent: unknown } }).result.structuredContent,
  ).toMatchObject({
    state: "done",
    frame: FRAMES,
  });
  expect(statuses.some((s) => /running: frame \d+ of 20/.test(s))).toBe(true);
  // one wait on the daemon for the whole job, not one a second
  expect(d.calls.filter((c) => c.startsWith("klein_job"))).toEqual(["klein_job wait"]);
  // cancelling the task cancels the job
  const again = await tasks.callTool({ name: "klein_export", arguments: exportArgs });
  if (again.kind !== "task") throw new Error("not a task");
  await tasks.cancel(again.task.taskId);
  await new Promise((r) => setTimeout(r, 100));
  expect(d.calls).toContain("klein_job cancel");
  await client.close();
  // a client without the extension: the plain answer with the job id, as before
  const plain = await connect(daemon());
  const r = await plain.callTool({ name: "klein_export", arguments: exportArgs });
  expect(r.structuredContent).toMatchObject({ job: "j1", state: "running" });
});

test("klein_export wait_seconds answers with the job's state once it ends: a short export is one call", async () => {
  const d = daemon();
  const client = await connect(d);
  const r = await client.callTool({ name: "klein_export", arguments: { ...exportArgs, wait_seconds: 10 } });
  expect(r.structuredContent).toMatchObject({ job: "j1", state: "done" });
  expect(d.calls).toEqual(["klein_export wait"]);
});

test("a cancelled wait ends on the daemon at once, and the job runs on (M18)", async () => {
  const d = daemon();
  const client = await connect(d);
  await client.callTool({ name: "klein_export", arguments: exportArgs });
  const gone = new AbortController();
  const began = performance.now();
  const waiting = client
    .callTool({ name: "klein_job", arguments: { id: "j1", wait_seconds: 45 } }, { signal: gone.signal })
    .catch((e: Error) => e);
  await new Promise((r) => setTimeout(r, 100));
  gone.abort();
  expect(await waiting).toBeInstanceOf(Error);
  // the daemon's wait saw the signal: nothing waits 45 s for a reader that has gone
  await new Promise((r) => setTimeout(r, 100));
  expect(performance.now() - began).toBeLessThan(1000);
  expect(d.calls).not.toContain("klein_job cancel");
  const after = await client.callTool({ name: "klein_job", arguments: { id: "j1", wait_seconds: 10 } });
  expect(after.structuredContent).toMatchObject({ state: "done", frame: FRAMES });
});

test("an event from the daemon is checked before it is believed", () => {
  expect(jobEvent({ job: { id: "j1", state: "running", frame: 3, frames: 20 } })).toEqual({
    id: "j1",
    state: "running",
    frame: 3,
    frames: 20,
  });
  for (const bad of [null, 1, "job", {}, { job: null }, { job: { id: 1 } }, { job: { id: "j", state: "x" } }])
    expect(jobEvent(bad)).toBeUndefined();
  expect(jobEvent({ job: { id: "j".repeat(65), state: "running", frame: 1, frames: 2 } })).toBeUndefined();
  expect(jobEvent({ job: { id: "j", state: "running", frame: "1", frames: 2 } })).toBeUndefined();
});

test("a call the daemon never answered is a problem that says what to read before trying again (M18)", async () => {
  const d = daemon();
  const lost = Object.assign(new Error("the Klein daemon stopped while this call ran"), {
    code: "daemon-restarted",
  });
  const client = await connect({ ...d, call: () => Promise.reject(lost) });
  const r = await client.callTool({ name: "klein_job", arguments: { id: "j1" } });
  expect(r.isError).toBe(true);
  const text = (r.content as { type: string; text: string }[])[0]?.text ?? "";
  expect(JSON.parse(text).problems).toEqual([
    expect.objectContaining({
      code: "daemon-restarted",
      hint: expect.stringContaining("klein_get_history"),
    }),
  ]);
});

test("a read the daemon dropped as it stopped is asked again of the next one; a write is not", async () => {
  const d = daemon();
  const asked: string[] = [];
  const lost = () =>
    Object.assign(new Error("the Klein daemon stopped while this call ran"), { code: "daemon-restarted" });
  const client = await connect({
    ...d,
    call: (name: string) => {
      asked.push(name);
      return asked.filter((n) => n === name).length === 1
        ? Promise.reject(lost())
        : Promise.resolve({ structured: { doc: "a.klein", rev: 1, entries: [] } });
    },
  });
  const read = await client.callTool({ name: "klein_get_history", arguments: { doc: "a.klein" } });
  expect(read.isError).toBeFalsy();
  expect(read.structuredContent).toMatchObject({ entries: [] });
  const write = await client.callTool({
    name: "klein_apply",
    arguments: { doc: "a.klein", label: "Remove", ops: [{ op: "delete", id: "n_x" }] },
  });
  expect(write.isError).toBe(true);
  expect(asked).toEqual(["klein_get_history", "klein_get_history", "klein_apply"]);
});
