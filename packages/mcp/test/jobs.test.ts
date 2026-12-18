// klein_job's long-poll, progress notifications and MCP Tasks on klein_export, against the SDK client. The
// daemon is a fake: an export job that draws one of 20 frames every 60 ms.
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { TasksClientExtension } from "@modelcontextprotocol/client/ext/tasks";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createServer } from "../src/server.ts";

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
  const call = async (name: string, args: unknown) => {
    const a = args as { id?: string; cancel?: boolean; wait_seconds?: number };
    calls.push(`${name}${a.cancel ? " cancel" : ""}${a.wait_seconds ? " wait" : ""}`);
    if (name === "klein_export") {
      began = performance.now();
      cancelled = false;
      return { structured: { path: "klein-out/a.mp4", job: "j1", state: "running", frames: FRAMES } };
    }
    if (a.cancel) cancelled = true;
    const until = performance.now() + (a.wait_seconds ?? 0) * 1000;
    while (["running"].includes(job().state) && performance.now() < until)
      await new Promise((r) => setTimeout(r, 10));
    return { structured: job() };
  };
  return { call, calls };
}

async function connect(call: ReturnType<typeof daemon>["call"], tasks?: TasksClientExtension) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  // the entry `klein mcp` serves through, over an in-memory pair: 2026-07-28
  serveStdio(() => createServer(call, "0"), { transport: b });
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
  const client = await connect(d.call);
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
  // without a token, no notifications, the same answer
  const quiet = await client.callTool({ name: "klein_job", arguments: { id: "j1", wait_seconds: 1 } });
  expect(quiet.structuredContent).toMatchObject({ state: "done" });
});

test("klein_export is a task where the client negotiates Tasks; klein_job stays the fallback", async () => {
  const d = daemon();
  const tasks = new TasksClientExtension();
  const client = await connect(d.call, tasks);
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
  // cancelling the task cancels the job
  const again = await tasks.callTool({ name: "klein_export", arguments: exportArgs });
  if (again.kind !== "task") throw new Error("not a task");
  await tasks.cancel(again.task.taskId);
  await new Promise((r) => setTimeout(r, 100));
  expect(d.calls).toContain("klein_job cancel");
  await client.close();
  // a client without the extension: the plain answer with the job id, as before
  const plain = await connect(daemon().call);
  const r = await plain.callTool({ name: "klein_export", arguments: exportArgs });
  expect(r.structuredContent).toMatchObject({ job: "j1", state: "running" });
});
