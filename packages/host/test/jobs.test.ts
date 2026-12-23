import { createJobs } from "../src/jobs.ts";

const tick = () => new Promise((r) => setTimeout(r, 5));
/** A job body the test finishes by hand. */
function body() {
  let finish!: (encoder?: string) => void;
  let fail!: (e: Error) => void;
  let signal!: AbortSignal;
  let progress!: (frame: number, encoder?: string) => void;
  const run = (s: AbortSignal, p: typeof progress) => {
    signal = s;
    progress = p;
    return new Promise<{ encoder: string } | undefined>((done, no) => {
      finish = (encoder) => done(encoder ? { encoder } : undefined);
      fail = no;
      s.addEventListener("abort", () => no(new Error("cancelled")));
    });
  };
  return {
    run,
    finish: (e?: string) => finish(e),
    fail: (e: Error) => fail(e),
    signal: () => signal,
    progress: (f: number, e?: string) => progress(f, e),
  };
}
const spec = { frames: 10, root: "/r", path: "klein-out/a.mp4" };

test("a job is queued, runs, reports progress and is done, with the encoder and how long it took", async () => {
  const jobs = createJobs();
  const seen: string[] = [];
  jobs.onChange((j) => seen.push(`${j.state}:${j.frame}`));
  const b = body();
  const job = jobs.start(spec, b.run);
  expect(job).toMatchObject({ state: "queued", frame: 0, frames: 10, path: "klein-out/a.mp4" });
  await tick();
  expect(jobs.get(job.id)?.state).toBe("running");
  b.progress(4, "libx264");
  expect(jobs.get(job.id)).toMatchObject({ frame: 4, encoder: "libx264" });
  b.finish("libx264");
  await tick();
  const done = jobs.get(job.id);
  expect(done).toMatchObject({ state: "done", frame: 10, encoder: "libx264" });
  expect(done?.seconds).toBeGreaterThanOrEqual(0);
  expect(seen).toEqual(["queued:0", "running:0", "running:4", "done:10"]);
  // what the caller holds is a copy: it does not change under them
  expect(job.state).toBe("queued");
});

test("a second job waits for the first", async () => {
  const jobs = createJobs();
  const [a, b] = [body(), body()];
  const first = jobs.start(spec, a.run);
  const second = jobs.start(spec, b.run);
  await tick();
  expect([jobs.get(first.id)?.state, jobs.get(second.id)?.state]).toEqual(["running", "queued"]);
  a.finish();
  await tick();
  expect([jobs.get(first.id)?.state, jobs.get(second.id)?.state]).toEqual(["done", "running"]);
  b.finish();
});

test("cancel while queued never runs it; cancel while running aborts it; a failure keeps its message", async () => {
  const jobs = createJobs();
  const [a, b, c] = [body(), body(), body()];
  const first = jobs.start(spec, a.run);
  const second = jobs.start(spec, b.run);
  expect(jobs.cancel(second.id)?.state).toBe("cancelled");
  await tick();
  expect(jobs.cancel(first.id)?.state).toBe("cancelled");
  expect(a.signal().aborted).toBe(true);
  await tick();
  expect(jobs.get(first.id)?.state).toBe("cancelled");
  expect(b.signal()).toBeUndefined(); // never started
  const third = jobs.start(spec, c.run);
  await tick();
  c.fail(new Error("no encoder could be opened"));
  await tick();
  expect(jobs.get(third.id)).toMatchObject({ state: "failed", error: "no encoder could be opened" });
  expect(jobs.cancel(third.id)?.state).toBe("failed"); // over is over
  expect(jobs.get("nope")).toBeUndefined();
});

test("stopAll cancels everything and resolves once the running job has ended", async () => {
  const jobs = createJobs();
  const [a, b] = [body(), body()];
  const first = jobs.start(spec, a.run);
  const second = jobs.start(spec, b.run);
  await tick();
  expect(jobs.busy()).toBe(true);
  await jobs.stopAll();
  expect([jobs.get(first.id)?.state, jobs.get(second.id)?.state]).toEqual(["cancelled", "cancelled"]);
  expect(jobs.busy()).toBe(false);
});

test("waitFor answers when the job ends, or when the wait runs out with the job as it is then", async () => {
  const jobs = createJobs();
  const b = body();
  const job = jobs.start(spec, b.run);
  const began = performance.now();
  expect((await jobs.waitFor(job.id, 30))?.state).toBe("running"); // ran out
  expect(performance.now() - began).toBeGreaterThanOrEqual(25);
  const waiting = jobs.waitFor(job.id, 10_000);
  b.progress(3);
  b.finish("x");
  expect(await waiting).toMatchObject({ state: "done", frame: 10 });
  expect(performance.now() - began).toBeLessThan(5000);
  expect((await jobs.waitFor(job.id, 10_000))?.state).toBe("done"); // already ended: at once
  expect(await jobs.waitFor("nope", 10)).toBeUndefined();
});

test("waitFor ends when its caller has gone, and the job runs on (M18)", async () => {
  const jobs = createJobs();
  const b = body();
  const job = jobs.start(spec, b.run);
  await tick();
  const gone = new AbortController();
  const began = performance.now();
  const waiting = jobs.waitFor(job.id, 10_000, gone.signal);
  gone.abort();
  expect((await waiting)?.state).toBe("running");
  expect(performance.now() - began).toBeLessThan(1000);
  // a caller already gone is not waited for at all
  expect((await jobs.waitFor(job.id, 10_000, gone.signal))?.state).toBe("running");
  b.finish("x");
  expect((await jobs.waitFor(job.id, 10_000))?.state).toBe("done");
});
