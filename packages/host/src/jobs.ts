import { randomBytes } from "node:crypto";

/** Long work the daemon does for someone (architecture §9: exports are jobs with progress and cancellation). */
export type JobState = "queued" | "running" | "done" | "failed" | "cancelled";
export interface Job {
  id: string;
  state: JobState;
  /** Frames encoded so far, of `frames`. */
  frame: number;
  frames: number;
  /** The workspace root the job writes in: only connections with that root see it. */
  root: string;
  /** Where the result lands, relative to the root, posix. */
  path: string;
  /** The real path of the document it exports: one queued or running job per document (mcp.md §6). */
  doc?: string;
  /** Frames a second of the video, for its length. */
  fps?: number;
  encoder?: string;
  error?: string;
  /** From start to end, once it has ended. */
  seconds?: number;
}
export type JobRun = (
  signal: AbortSignal,
  progress: (frame: number, encoder?: string) => void,
) => Promise<{ encoder: string } | undefined>;

export interface Jobs {
  /** Queues the job; it runs when every job before it has ended. Returns a copy, as every method does. */
  start(spec: { frames: number; root: string; path: string; doc?: string; fps?: number }, run: JobRun): Job;
  get(id: string): Job | undefined;
  /** The queued or running job of a document, if there is one. */
  of(doc: string): Job | undefined;
  /** Cancels a queued or running job; one that has ended stays as it ended. */
  cancel(id: string): Job | undefined;
  onChange(fn: (job: Job) => void): () => void;
  /**
   * The job once it has ended, or as it is when `ms` have passed or `signal` aborts (the caller has gone): a
   * long-poll. Undefined for an unknown id.
   */
  waitFor(id: string, ms: number, signal?: AbortSignal): Promise<Job | undefined>;
  /** True while a job is queued or running. */
  busy(): boolean;
  /** Cancels every job and waits for the running one to end. */
  stopAll(): Promise<void>;
}

const KEPT = 50; // ended jobs remembered, for klein_job to report

/** One job at a time: an export already uses the GPU, the encoder and a browser to the full. */
export function createJobs(): Jobs {
  const all = new Map<string, Job>();
  const controls = new Map<string, AbortController>();
  const listeners = new Set<(job: Job) => void>();
  let line: Promise<void> = Promise.resolve();
  const copy = (j: Job | undefined) => (j ? { ...j } : undefined);
  const tell = (j: Job) => {
    for (const fn of listeners) fn({ ...j });
  };
  const forget = () => {
    const ended = [...all.values()].filter((j) => !controls.has(j.id));
    for (const j of ended.slice(0, Math.max(0, ended.length - KEPT))) all.delete(j.id);
  };
  const end = (job: Job, state: JobState, began: number, extra: Partial<Job> = {}) => {
    controls.delete(job.id);
    Object.assign(job, { state, seconds: Math.round((performance.now() - began) / 10) / 100 }, extra);
    tell(job);
    forget();
  };

  return {
    start(spec, run) {
      const job: Job = { id: randomBytes(8).toString("hex"), state: "queued", frame: 0, ...spec };
      const control = new AbortController();
      all.set(job.id, job);
      controls.set(job.id, control);
      tell(job);
      line = line.then(async () => {
        if (job.state !== "queued") return;
        const began = performance.now();
        job.state = "running";
        tell(job);
        try {
          const r = await run(control.signal, (frame, encoder) => {
            if (job.state !== "running") return;
            job.frame = frame;
            if (encoder) job.encoder = encoder;
            tell(job);
          });
          if (control.signal.aborted) return end(job, "cancelled", began);
          end(job, "done", began, { frame: job.frames, ...(r ? { encoder: r.encoder } : {}) });
        } catch (e) {
          if (control.signal.aborted) end(job, "cancelled", began);
          else end(job, "failed", began, { error: (e as Error).message.slice(0, 500) });
        }
      });
      return { ...job };
    },
    get: (id) => copy(all.get(id)),
    of: (doc) => copy([...all.values()].find((j) => j.doc === doc && controls.has(j.id))),
    cancel(id) {
      const job = all.get(id);
      const control = controls.get(id);
      if (job && control) {
        control.abort();
        // said at once; a running job's cleanup ends before the next job starts
        if (job.state === "queued") end(job, "cancelled", performance.now());
        else {
          job.state = "cancelled";
          tell(job);
        }
      }
      return copy(job);
    },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    waitFor(id, ms, signal) {
      const ended = (j: Job | undefined) => !j || !controls.has(j.id);
      if (ended(all.get(id)) || signal?.aborted) return Promise.resolve(copy(all.get(id)));
      return new Promise((done) => {
        const finish = () => {
          clearTimeout(timer);
          off();
          signal?.removeEventListener("abort", finish);
          done(copy(all.get(id)));
        };
        signal?.addEventListener("abort", finish, { once: true });
        const timer = setTimeout(finish, ms);
        const off = this.onChange((j) => {
          if (j.id === id && ended(all.get(id))) finish();
        });
      });
    },
    busy: () => controls.size > 0,
    async stopAll() {
      for (const id of [...controls.keys()]) this.cancel(id);
      await line;
    },
  };
}
