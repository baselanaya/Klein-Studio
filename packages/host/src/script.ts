import { Worker } from "node:worker_threads";
import { z } from "zod";
import { Refused } from "./sandbox.ts";

/** The script op's limits (v1-product.md M15). */
export const SCRIPT_LIMITS = { memory: 64 << 20, ms: 2000, ops: 2000, source: 256_000, stack: 512 << 10 };
/** The longest a worker may take to load QuickJS before its script starts: a busy machine, not a script. */
const LOAD_MS = 10_000;
/** Past the script's own 2 s the worker is terminated, whatever QuickJS's interrupt handler did. */
const GRACE_MS = 300;
/** At most this many characters of JSON come out: 2,000 ops of a few kB each. */
const MAX_OUT = 16 << 20;

/** What the script's result must be: ops as klein_apply takes them, never another script or a lease. */
const ops = z
  .array(
    z.record(z.string(), z.unknown()).refine((op) => typeof op.op === "string", "each op needs an op name"),
  )
  .max(SCRIPT_LIMITS.ops, "a script makes at most 2,000 ops")
  .refine(
    (list) => !list.some((op) => op.op === "script" || op.op === "claim" || op.op === "release"),
    "a script's ops cannot be script, claim or release",
  );

/** Documents with a script running: one at a time each. */
const running = new Set<string>();

/**
 * Runs `src` in QuickJS (WASM) in a worker thread and returns the ops it made. It sees `snapshot` (frozen), a
 * seeded `Math.random`, `emit(op)`, and the language itself: no host function at all. One at a time per `key`
 * (the document's real path). Throws Refused: `busy`, `too-large` or `script-failed`.
 */
export async function runScript(
  key: string,
  input: { src: string; seed: number; snapshot: unknown },
): Promise<Record<string, unknown>[]> {
  if (Buffer.byteLength(input.src) > SCRIPT_LIMITS.source)
    throw new Refused("too-large", "a script's source is at most 256 kB");
  if (running.has(key)) throw new Refused("busy", "a script is already running on this document");
  running.add(key);
  try {
    const json = await inWorker({ ...input, snapshot: JSON.stringify(input.snapshot) });
    let out: unknown;
    try {
      out = JSON.parse(json);
    } catch {
      throw failed("its result is not JSON");
    }
    const parsed = ops.safeParse(out);
    if (!parsed.success) {
      const i = parsed.error.issues[0];
      throw failed(
        i?.code === "invalid_type" && !i.path.length ? "it returned no list of ops" : (i?.message ?? ""),
      );
    }
    return parsed.data;
  } finally {
    running.delete(key);
  }
}

const failed = (why: string) => new Refused("script-failed", `the script failed: ${why}`);
/** QuickJS's words for its limits, as the person set them. */
const why = (error: string) =>
  /out of memory/i.test(error)
    ? "it used more than 64 MB of memory"
    : /stack overflow/i.test(error)
      ? "its stack overflowed (recursion too deep)"
      : error;

type Answer = { ready: true } | { json: string } | { error: string };

/** Runs `source` (the worker below; a test gives one that never yields) and returns the JSON it answers. */
export function inWorker(
  data: { src: string; seed: number; snapshot: string },
  source = WORKER,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(source, {
      eval: true,
      workerData: {
        ...data,
        prelude: PRELUDE,
        qjs: import.meta.resolve("quickjs-emscripten"),
        limits: SCRIPT_LIMITS,
      },
      env: {},
      // the host side of the worker only copies one string out; QuickJS's own heap is capped inside it
      resourceLimits: { maxOldGenerationSizeMb: 192, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 },
    });
    let timer = setTimeout(() => end(failed("QuickJS did not load")), LOAD_MS);
    let done = false;
    const end = (r: string | Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      void worker.terminate();
      if (typeof r === "string") resolve(r);
      else reject(r);
    };
    worker.on("message", (m: Answer) => {
      if ("ready" in m) {
        clearTimeout(timer);
        timer = setTimeout(() => end(failed("it ran longer than 2 s")), SCRIPT_LIMITS.ms + GRACE_MS);
      } else if ("json" in m)
        end(m.json.length > MAX_OUT ? failed("its result is larger than 16 MB") : m.json);
      else end(failed(why(m.error)));
    });
    worker.on("error", (e: Error) =>
      end(failed(/memory/i.test(e.message) ? "it used more than 64 MB of memory" : e.message)),
    );
    worker.on("exit", () => end(failed("the worker stopped")));
  });
}

/**
 * Runs inside QuickJS: takes the inputs off the global, makes Math.random seeded, removes what is not
 * deterministic, and runs the source as a function body. The result leaves as one JSON string, made in the
 * sandbox, so a getter, proxy or toJSON runs there and the host never touches a live value.
 */
const PRELUDE = `"use strict";
(() => {
  const g = globalThis;
  const json = g.__klein_snapshot, src = g.__klein_src, seed = g.__klein_seed;
  delete g.__klein_snapshot; delete g.__klein_src; delete g.__klein_seed;
  delete g.Date; delete g.WeakRef; delete g.FinalizationRegistry; delete g.SharedArrayBuffer;
  let s = seed >>> 0;
  Object.defineProperty(Math, "random", { value: () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  } });
  const freeze = (o) => {
    if (o && typeof o === "object") { Object.values(o).forEach(freeze); Object.freeze(o); }
    return o;
  };
  const snapshot = freeze(JSON.parse(json));
  const made = [];
  const emit = (op) => {
    if (made.length >= ${SCRIPT_LIMITS.ops}) throw new RangeError("a script makes at most 2,000 ops");
    made.push(op);
  };
  const out = new Function("snapshot", "emit", src)(snapshot, emit);
  if (out !== undefined && made.length) throw new TypeError("emit ops or return them, not both");
  return JSON.stringify(out === undefined ? made : out);
})()`;

/**
 * The worker, as source text: a function would be rewritten by whatever transforms this module (a bundler, a
 * test runner), and the worker has none of its scope. QuickJS gets no host function: the snapshot, the source
 * and the seed go in as two strings and a number, and one string comes out.
 */
const WORKER = `"use strict";
const { parentPort, workerData: d } = process.getBuiltinModule("node:worker_threads");
import(d.qjs).then(async (q) => {
  // this build cannot count what it allocates (no malloc_usable_size), so setMemoryLimit alone stops nothing:
  // the WASM memory itself ends 64 MB past the 16 MB the runtime starts with, and malloc fails there
  const wasmMemory = new WebAssembly.Memory({ initial: 256, maximum: 256 + d.limits.memory / 65536 });
  const rt = (await q.newQuickJSWASMModule(q.newVariant(q.RELEASE_SYNC, { wasmMemory }))).newRuntime();
  rt.setMemoryLimit(d.limits.memory);
  rt.setMaxStackSize(d.limits.stack);
  const vm = rt.newContext();
  for (const [name, value] of [
    ["__klein_snapshot", vm.newString(d.snapshot)],
    ["__klein_src", vm.newString(d.src)],
    ["__klein_seed", vm.newNumber(d.seed)],
  ]) {
    vm.setProp(vm.global, name, value);
    value.dispose();
  }
  parentPort.postMessage({ ready: true });
  const deadline = Date.now() + d.limits.ms;
  let late = false;
  rt.setInterruptHandler(() => (late = Date.now() > deadline));
  const r = vm.evalCode(d.prelude, "script.js");
  if (r.error) {
    const e = vm.dump(r.error);
    // the source runs as a Function body, which QuickJS counts from two lines into its <input>
    const at = [...String(e?.stack ?? "").matchAll(/<input>:(\\d+)/g)].map((m) => m[1] - 2).filter((n) => n > 0);
    const from = at.length > 1 ? ", called from line " + at.slice(1, 4).join(", ") : "";
    const where = at.length ? " (at line " + at[0] + from + ")" : "";
    const text = e && typeof e === "object" ? (e.name ?? "Error") + ": " + (e.message ?? "") + where : String(e);
    parentPort.postMessage({ error: late ? "it ran longer than 2 s" : text });
  } else
    parentPort.postMessage({ json: vm.typeof(r.value) === "string" ? vm.getString(r.value) : "null" });
});
`;
