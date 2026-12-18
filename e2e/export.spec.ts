// Video export end to end: an agent exports a scene with a 2D layer and a 3D stage; the daemon's headless Chrome
// paints the frames and klein-encode encodes them (NVENC here when present, libx264 on CI). FFmpeg decodes the
// MP4 and each sampled frame is compared with the still the preview painter makes at the same t.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { type Klein, startKlein } from "./harness.ts";
import { solid, stageScene } from "./stage-fixture.ts";

const doc = "hello.klein";
let klein: Klein;
test.beforeEach(async () => {
  klein = await startKlein("fixtures/hello.klein");
});
test.afterEach(async () => klein.stop());

type Agent = Awaited<ReturnType<Klein["agent"]>>;
/** The stage scene of M7 with a gold title sliding across it: 2D over 3D, moving. */
async function filmScene(agent: Agent, duration = 2) {
  const refs = await stageScene(agent);
  await agent.apply(doc, "A title over the phone", [
    { op: "set", id: refs.$scene, props: { duration } },
    {
      op: "create",
      ref: "$title",
      kind: "rect",
      name: "Title",
      at: { parent: refs.$scene },
      props: { x: 0, y: 560, w: 360, h: 80, radius: 16, fills: solid("#E0B341") },
    },
    {
      op: "create",
      kind: "block",
      at: { parent: refs.$scene },
      props: { target: "$title", prop: "x", from: 40, to: 880, t0: 0, t1: duration, ease: "linear" },
    },
  ]);
  return refs;
}
async function finished(agent: Agent, id: string, timeoutMs = 120_000) {
  for (const end = Date.now() + timeoutMs; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    const job = await agent.call("klein_job", { id });
    if (!["queued", "running"].includes(job.state)) return job;
  }
  throw new Error("the export did not end in time");
}
const probe = (file: string, entries: string) =>
  execFileSync(
    "ffprobe",
    ["-v", "error", "-count_frames", "-of", "csv=p=0", "-show_entries", entries, file],
    {
      encoding: "utf8",
    },
  ).trim();
/** One decoded frame of the video, RGB. */
const videoFrame = (file: string, n: number) =>
  execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-i",
      file,
      "-vf",
      `select=eq(n\\,${n})`,
      "-frames:v",
      "1",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgb24",
      "-",
    ],
    {
      maxBuffer: 1 << 28,
    },
  );
/** A PNG as RGB, by the same decoder. */
const pngRgb = (png: Buffer) =>
  execFileSync(
    "ffmpeg",
    ["-v", "error", "-f", "png_pipe", "-i", "-", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
    {
      input: png,
      maxBuffer: 1 << 28,
    },
  );
const psnr = (a: Buffer, b: Buffer) => {
  expect(a.length).toBe(b.length);
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += ((a[i] as number) - (b[i] as number)) ** 2;
  const mse = sum / a.length;
  return mse === 0 ? Infinity : 10 * Math.log10((255 * 255) / mse);
};

test("golden frames: the MP4 has every frame, the exact duration, and each frame is the preview's at 40 dB or better", async () => {
  test.setTimeout(240_000);
  const agent = await klein.agent();
  const refs = await filmScene(agent);
  const started = await agent.call("klein_export_video", {
    doc,
    scene: refs.$scene,
    save_as: "film.mp4",
    scale: 0.5,
  });
  expect(started).toMatchObject({ frames: 120, width: 640, height: 360, path: "klein-out/film.mp4" });
  const job = await finished(agent, started.job);
  expect(job, job.error).toMatchObject({ state: "done", frame: 120, frames: 120 });
  const file = join(klein.root, "klein-out", "film.mp4");
  expect(readdirSync(join(klein.root, "klein-out"))).toEqual(["film.mp4"]); // no temp file left
  expect(probe(file, "stream=codec_name,width,height,r_frame_rate,nb_read_frames,color_space")).toBe(
    "h264,640,360,bt709,60/1,120",
  );
  expect(Number(probe(file, "format=duration"))).toBe(2);
  const scores: Record<number, number> = {};
  for (const n of [0, 1, 30, 59, 60, 119]) {
    const still = await agent.raw("klein_render_image", { doc, target: refs.$scene, t: n / 60, max_px: 640 });
    const png = Buffer.from(still.content.find((c: { type: string }) => c.type === "image").data, "base64");
    scores[n] = Math.round(psnr(videoFrame(file, n), pngRgb(png)) * 10) / 10;
  }
  console.log(JSON.stringify({ encoder: job.encoder, seconds: job.seconds, psnr: scores }));
  for (const [n, db] of Object.entries(scores)) expect(db, `frame ${n}`).toBeGreaterThanOrEqual(40);
});

test("cancelling an export leaves no file, no temp file and no encoder running", async () => {
  test.setTimeout(120_000);
  const agent = await klein.agent();
  const refs = await filmScene(agent, 20);
  const started = await agent.call("klein_export_video", {
    doc,
    scene: refs.$scene,
    save_as: "long.mp4",
    scale: 0.5,
  });
  for (let i = 0; i < 400; i++) {
    const job = await agent.call("klein_job", { id: started.job });
    if (job.frame > 10) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  expect((await agent.call("klein_job", { id: started.job, cancel: true })).state).toBe("cancelled");
  for (let i = 0; i < 100 && spawnSync("pgrep", ["-f", `klein-encode.*${klein.root}`]).status === 0; i++)
    await new Promise((r) => setTimeout(r, 50));
  expect(spawnSync("pgrep", ["-f", `klein-encode.*${klein.root}`]).status).toBe(1); // no such process
  const left = () =>
    existsSync(join(klein.root, "klein-out")) ? readdirSync(join(klein.root, "klein-out")) : [];
  // the temp file goes as the sidecar's exit is handled: a moment after cancel answers
  for (let i = 0; i < 100 && left().length; i++) await new Promise((r) => setTimeout(r, 20));
  expect(left()).toEqual([]);
  // the next export runs: the cancelled one is out of the way
  const next = await agent.call("klein_export_video", {
    doc,
    scene: refs.$scene,
    save_as: "short.mp4",
    scale: 0.25,
  });
  await agent.call("klein_job", { id: next.job, cancel: true });
});
