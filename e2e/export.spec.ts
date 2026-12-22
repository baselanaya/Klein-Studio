// Video export end to end: an agent exports a scene with a 2D layer and a 3D stage; the daemon's headless Chrome
// paints the frames and klein-encode encodes them (NVENC here when present, libx264 on CI). FFmpeg decodes the
// MP4 and each sampled frame is compared with the still the preview painter makes at the same t.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Klein, ready, startKlein } from "./harness.ts";
import { solid, stageScene } from "./stage-fixture.ts";

const doc = "hello.klein";
let klein: Klein;
test.beforeEach(async () => {
  klein = await startKlein("fixtures/hello.klein");
});
test.afterEach(async () => klein.stop());

type Agent = Awaited<ReturnType<Klein["agent"]>>;
/** The stage scene of M7 with a gold title sliding across it: 2D over 3D, moving. */
async function filmScene(agent: Agent, duration = 1) {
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
async function finished(agent: Agent, id: string, timeoutMs = 270_000) {
  let job:
    | { state: string; frame: number; frames: number; error?: string; encoder?: string; seconds?: number }
    | undefined;
  for (const end = Date.now() + timeoutMs; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    job = await agent.call("klein_job", { id });
    if (job && !["queued", "running"].includes(job.state)) return job;
  }
  throw new Error(`the export did not end in time: ${JSON.stringify(job)}`);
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
  test.setTimeout(330_000); // CI paints the stage with software GL: about 1 s a frame there
  const agent = await klein.agent();
  const refs = await filmScene(agent);
  const started = await agent.call("klein_export", {
    doc,
    target: refs.$scene,
    format: "mp4",
    save_as: "film.mp4",
    scale: 0.5,
  });
  expect(started).toMatchObject({ frames: 60, width: 640, height: 360, path: "klein-out/film.mp4" });
  const job = await finished(agent, started.job);
  expect(job, job.error).toMatchObject({ state: "done", frame: 60, frames: 60 });
  const file = join(klein.root, "klein-out", "film.mp4");
  expect(readdirSync(join(klein.root, "klein-out"))).toEqual(["film.mp4"]); // no temp file left
  expect(probe(file, "stream=codec_name,width,height,r_frame_rate,nb_read_frames,color_space")).toBe(
    "h264,640,360,bt709,60/1,60",
  );
  expect(Number(probe(file, "format=duration"))).toBe(1);
  const scores: Record<number, number> = {};
  for (const n of [0, 1, 30, 59]) {
    const still = await agent.raw("klein_render_image", { doc, target: refs.$scene, t: n / 60, max_px: 640 });
    const png = Buffer.from(still.content.find((c: { type: string }) => c.type === "image").data, "base64");
    scores[n] = Math.round(psnr(videoFrame(file, n), pngRgb(png)) * 10) / 10;
  }
  console.log(JSON.stringify({ encoder: job.encoder, seconds: job.seconds, psnr: scores }));
  for (const [n, db] of Object.entries(scores)) expect(db, `frame ${n}`).toBeGreaterThanOrEqual(40);
});

/** A mono 44.1 kHz WAV, one second, silent but for a 20-sample click starting at `at` seconds. */
function clickWav(at: number): Buffer {
  const rate = 44_100;
  const pcm = Buffer.alloc(rate * 2);
  for (let k = 0; k < 20; k++) pcm.writeInt16LE(k % 2 ? -30_000 : 30_000, (Math.round(at * rate) + k) * 2);
  const head = Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(36 + pcm.length, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); // PCM
  head.writeUInt16LE(1, 22); // mono
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36);
  head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
}

test("sound: a click placed at 2.000 s is within one frame of it in the MP4, whose sound lasts the scene", async () => {
  test.setTimeout(120_000);
  const agent = await klein.agent();
  const refs = await filmScene(agent, 3);
  writeFileSync(join(klein.root, "click.wav"), clickWav(0.1));
  const sound = await agent.call("klein_import_asset", { doc, path: "click.wav" });
  expect(sound).toMatchObject({ kind: "audio", seconds: 1 });
  // the file is trimmed to start at its click, so the click is where the sound starts
  await agent.apply(doc, "A click at 2 s", [
    {
      op: "create",
      kind: "audio",
      at: { parent: refs.$scene },
      props: { asset: sound.hash, start: 2, in: 0.1 },
    },
  ]);
  const started = await agent.call("klein_export", {
    doc,
    target: refs.$scene,
    format: "mp4",
    save_as: "click.mp4",
    scale: 0.25,
  });
  const job = await finished(agent, started.job);
  expect(job.state, job.error).toBe("done");
  const file = join(klein.root, "klein-out", "click.mp4");
  const audio = (entries: string) =>
    execFileSync(
      "ffprobe",
      ["-v", "error", "-select_streams", "a", "-of", "csv=p=0", "-show_entries", entries, file],
      {
        encoding: "utf8",
      },
    ).trim();
  expect(audio("stream=codec_name,sample_rate,channels")).toBe("aac,48000,2");
  expect(Number(audio("stream=duration"))).toBeCloseTo(3, 2);
  const raw = execFileSync("ffmpeg", [
    "-v",
    "error",
    "-i",
    file,
    "-map",
    "0:a",
    "-ac",
    "1",
    "-ar",
    "48000",
    "-f",
    "f32le",
    "-",
  ]);
  const pcm = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
  // cross-correlation with the click, at 48 kHz about 22 samples of alternating sign
  const click = Array.from({ length: 22 }, (_, k) => (k % 2 ? -1 : 1));
  let best = { at: 0, score: 0 };
  for (let i = 0; i + click.length < pcm.length; i++) {
    let score = 0;
    for (let k = 0; k < click.length; k++) score += (pcm[i + k] as number) * (click[k] as number);
    if (Math.abs(score) > best.score) best = { at: i, score: Math.abs(score) };
  }
  expect(Math.abs(best.at / 48_000 - 2)).toBeLessThan(1 / 60);
});

test("sound: the timeline shows where the sound plays and its waveform, the click loudest at its start", async ({
  page,
}) => {
  const agent = await klein.agent();
  const refs = await filmScene(agent, 3);
  writeFileSync(join(klein.root, "click.wav"), clickWav(0.1));
  const sound = await agent.call("klein_import_asset", { doc, path: "click.wav" });
  await agent.apply(doc, "A click at 2 s", [
    {
      op: "create",
      kind: "audio",
      name: "Click",
      at: { parent: refs.$scene },
      props: { asset: sound.hash, start: 2, in: 0.1 },
    },
  ]);
  await showScene(page, agent);
  const row = page.getByRole("group", { name: "Click" });
  await expect(row).toBeVisible();
  await expect(page.getByRole("treeitem", { name: /Click/ })).toHaveCount(0); // a sound is not a layer
  const span = row.locator(".tl-sound");
  // 2 s into 3, for the 0.9 s of the file after its trim
  await expect(span).toHaveAttribute("style", /left: 66\.6\d*%; width: 30(\.0+\d*)?%/);
  await expect.poll(() => span.locator("path").getAttribute("d")).toMatch(/^M/);
  const heights =
    (await span.locator("path").getAttribute("d"))?.match(/v[\d.]+/g)?.map((v) => Number(v.slice(1))) ?? [];
  expect(heights.length).toBeGreaterThan(300);
  expect(heights[0]).toBeGreaterThan(0.5); // the click
  expect(Math.max(...heights.slice(5))).toBeLessThan(0.05); // silence after it
});

test("footage: each exported frame is the clip's frame on screen then, at 40 dB or better, and a still shows it too", async () => {
  test.setTimeout(120_000);
  const agent = await klein.agent();
  // footage-like: smooth colour, and a white square 9 px further on each frame, so each frame is told from the
  // next. 30 fps, a keyframe a second, so frames are decoded from mid-group too; tagged BT.709, as cameras and
  // editors write it, so the browser and FFmpeg read its colours the same way.
  execFileSync("ffmpeg", [
    ...["-v", "error", "-f", "lavfi", "-i", "gradients=s=320x180:r=30:d=4:speed=0.02"],
    ...["-f", "lavfi", "-i", "color=white:s=24x24:r=30:d=4"],
    ...["-filter_complex", "[0][1]overlay=x='mod(n*9,296)':y=78,scale=out_color_matrix=bt709"],
    ...["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-pix_fmt", "yuv420p"],
    ...["-c:v", "libx264", "-crf", "12", "-g", "30", join(klein.root, "clip.mp4")],
  ]);
  const clip = await agent.call("klein_import_asset", { doc, path: "clip.mp4" });
  expect(clip).toMatchObject({ kind: "video", width: 320, height: 180, seconds: 4 });
  const { $scene } = (
    await agent.apply(doc, "Footage", [
      {
        op: "create",
        ref: "$scene",
        kind: "scene",
        name: "Footage",
        at: { parent: "doc" },
        props: { w: 320, h: 180, duration: 1, fps: 60, background: "#000000" },
      },
      {
        op: "create",
        kind: "video",
        at: { parent: "$scene" },
        props: { asset: clip.hash, w: 320, h: 180, in: 0.5 },
      },
    ])
  ).refs as { $scene: string };
  const started = await agent.call("klein_export", {
    doc,
    target: $scene,
    format: "mp4",
    save_as: "footage.mp4",
  });
  const job = await finished(agent, started.job);
  expect(job.state, job.error).toBe("done");
  const out = join(klein.root, "klein-out", "footage.mp4");
  const source = join(klein.root, "clip.mp4");
  // at 60 fps over a 30 fps clip from 0.5 s, frame n shows the clip's frame floor((0.5 + n / 60) * 30)
  const scores: Record<number, [number, number]> = {};
  for (const n of [0, 1, 2, 29, 31, 59]) {
    const at = Math.floor((0.5 + n / 60) * 30 + 1e-9);
    const frame = videoFrame(out, n);
    scores[n] = [psnr(frame, videoFrame(source, at)), psnr(frame, videoFrame(source, at + 1))];
  }
  console.log(JSON.stringify({ seconds: job.seconds, psnr: scores }));
  for (const [n, [exact, next]] of Object.entries(scores)) {
    expect(exact, `frame ${n}`).toBeGreaterThanOrEqual(40);
    expect(exact - next, `frame ${n} is its own, not the next`).toBeGreaterThan(5);
  }
  const still = await agent.raw("klein_render_image", { doc, target: $scene, t: 0.5, max_px: 320 });
  const png = Buffer.from(still.content.find((c: { type: string }) => c.type === "image").data, "base64");
  expect(psnr(pngRgb(png), videoFrame(source, 30))).toBeGreaterThanOrEqual(40);
});

test("footage: a clip shown larger than the cap is not drawn, even one put beside the document without import", async () => {
  const agent = await klein.agent();
  // 320 x 180 pixels, each 16 times as wide as high: shown 5120 px wide, past the 4096 cap
  const wide = join(klein.root, "wide.mp4");
  execFileSync("ffmpeg", [
    ...["-v", "error", "-f", "lavfi", "-i", "testsrc2=s=320x180:r=25:d=1", "-vf", "setsar=16"],
    ...["-c:v", "libx264", wide],
  ]);
  const refused = await agent.raw("klein_import_asset", { doc, path: "wide.mp4" });
  expect(JSON.stringify(refused)).toContain("5120 x 180");
  const bytes = readFileSync(wide);
  const hash = createHash("sha256").update(bytes).digest("hex");
  mkdirSync(join(klein.root, "hello.klein.assets"), { recursive: true });
  writeFileSync(join(klein.root, "hello.klein.assets", `${hash}.mp4`), bytes);
  const { $scene } = (
    await agent.apply(doc, "Wide", [
      {
        op: "create",
        ref: "$scene",
        kind: "scene",
        name: "Wide",
        at: { parent: "doc" },
        props: { w: 320, h: 180, duration: 1, fps: 30, background: "#000000" },
      },
      { op: "create", kind: "video", at: { parent: "$scene" }, props: { asset: hash, w: 320, h: 180 } },
    ])
  ).refs as { $scene: string };
  const still = await agent.raw("klein_render_image", { doc, target: $scene, t: 0.5, max_px: 320 });
  const png = Buffer.from(still.content.find((c: { type: string }) => c.type === "image").data, "base64");
  expect(pngRgb(png).every((v) => v === 0)).toBe(true); // the background alone
});

test("a colour variable's new value is in the exported video's frames", async () => {
  test.setTimeout(120_000);
  const agent = await klein.agent();
  const refs = await stageScene(agent);
  const { $brand } = (
    await agent.apply(doc, "Brand colour as a variable", [
      { op: "set", id: refs.$scene, props: { duration: 0.1 } },
      {
        op: "create",
        ref: "$brand",
        kind: "variable",
        name: "Brand",
        at: { parent: "doc" },
        props: { value: "#2B50E0" },
      },
      { op: "set", id: refs.$button, props: { bind: { "fills[0].color": "$brand" } } },
    ])
  ).refs as { $brand: string };
  await agent.apply(doc, "Brand goes rose", [{ op: "set", id: $brand, props: { value: "#E0306A" } }]);
  const started = await agent.call("klein_export", {
    doc,
    target: refs.$scene,
    format: "mp4",
    save_as: "brand.mp4",
    scale: 0.25,
  });
  const job = await finished(agent, started.job);
  expect(job, job.error).toMatchObject({ state: "done" });
  const rgb = videoFrame(join(klein.root, "klein-out", "brand.mp4"), 0);
  const i = (90 * 320 + 160) * 3; // the middle of a 320 x 180 frame: the middle of the phone's screen
  const middle = [rgb[i], rgb[i + 1], rgb[i + 2]] as number[];
  console.log(`video frame middle: ${middle.join(",")}`);
  expect(
    middle.every((v, k) => Math.abs(v - ([0xe0, 0x30, 0x6a][k] as number)) <= 16),
    middle.join(","),
  ).toBe(true);
});

test("cancelling an export leaves no file, no temp file and no encoder running", async () => {
  test.setTimeout(120_000);
  const agent = await klein.agent();
  const refs = await filmScene(agent, 20);
  const started = await agent.call("klein_export", {
    doc,
    target: refs.$scene,
    format: "mp4",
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
  const next = await agent.call("klein_export", {
    doc,
    target: refs.$scene,
    format: "mp4",
    save_as: "short.mp4",
    scale: 0.25,
  });
  await agent.call("klein_job", { id: next.job, cancel: true });
});

// The acceptance budget (roadmap M8): 10 s of 1080p60 in 20 s or less on the GPU machine. Measured with the GPU's
// encoder and with x264 pinned, and 4K60 once. Skipped on CI (no GPU, software WebGL, no NVENC).
test("a 10-second 1080p60 scene exports in 20 s or less; x264 and 4K60 measured", async () => {
  test.skip(!!process.env.CI, "measured on the GPU machine; CI has software WebGL and no NVENC");
  test.setTimeout(600_000);
  const times: Record<string, { seconds: number; encoder: string }> = {};
  for (const [label, scale, encoder] of [
    ["1080p60", 1.5, undefined],
    ["1080p60 x264", 1.5, "cpu"],
    ["4K60", 3, undefined],
  ] as const) {
    await klein.stop();
    if (encoder) process.env.KLEIN_ENCODER = encoder;
    klein = await startKlein("fixtures/hello.klein"); // the daemon reads KLEIN_ENCODER from its environment
    delete process.env.KLEIN_ENCODER;
    const agent = await klein.agent();
    const refs = await filmScene(agent, 10); // 1280 × 720 × 1.5 = 1920 × 1080
    const began = performance.now();
    const started = await agent.call("klein_export", {
      doc,
      target: refs.$scene,
      format: "mp4",
      save_as: "ten.mp4",
      scale,
    });
    const job = await finished(agent, started.job, 300_000);
    expect(job.state, job.error).toBe("done");
    times[label] = {
      seconds: Math.round((performance.now() - began) / 100) / 10,
      encoder: job.encoder ?? "",
    };
    expect(probe(join(klein.root, "klein-out", "ten.mp4"), "stream=nb_read_frames")).toBe("600");
  }
  console.log(JSON.stringify(times));
  expect(times["1080p60"]?.seconds).toBeLessThanOrEqual(20);
});

/** The person's editor on the stage scene (named "Stage" by the fixture). */
async function showScene(page: Page, agent: Agent) {
  await page.goto(await agent.open(doc));
  await page.waitForFunction(ready);
  await page.getByRole("navigation", { name: "Pages" }).getByRole("button", { name: /Stage/ }).click();
  await page.waitForFunction(() => window.__klein.scene !== null);
}

test("the export dialog: the person exports on this computer, watches the gold progress, and gets the file", async ({
  page,
}) => {
  test.setTimeout(330_000);
  const agent = await klein.agent();
  await filmScene(agent);
  await showScene(page, agent);
  await page.getByRole("button", { name: "Export" }).click();
  const dialog = page.getByRole("dialog", { name: "Export video" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("60 frames")).toBeVisible();
  await dialog.getByLabel("Size").selectOption({ label: "640 × 360" });
  await expect(dialog.getByLabel("Save as")).toHaveValue("stage.mp4");
  await dialog.getByRole("button", { name: "Export", exact: true }).click();
  await expect(dialog.getByRole("progressbar")).toBeVisible();
  await expect(dialog.getByRole("status")).toHaveText("Saved klein-out/stage.mp4", { timeout: 270_000 });
  expect(readdirSync(join(klein.root, "klein-out"))).toEqual(["stage.mp4"]);
  expect(probe(join(klein.root, "klein-out", "stage.mp4"), "stream=width,height,nb_read_frames")).toBe(
    "640,360,60",
  );
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
});

test("webm and gif keep transparency: an agent's WebM in VP9 with alpha; a person's GIF from the dialog, at 30 fps", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const agent = await klein.agent();
  const made = await agent.apply(doc, "A red box over nothing", [
    {
      op: "create",
      ref: "$scene",
      kind: "scene",
      name: "Clear",
      at: { parent: "doc" },
      props: { w: 320, h: 180, duration: 1, fps: 60, background: "#00000000" },
    },
    {
      op: "create",
      ref: "$box",
      kind: "rect",
      at: { parent: "$scene" },
      props: { x: 0, y: 70, w: 40, h: 40, fills: solid("#FF0000") },
    },
    {
      op: "create",
      kind: "block",
      at: { parent: "$scene" },
      props: { target: "$box", prop: "x", from: 0, to: 280, t0: 0, t1: 1, ease: "linear" },
    },
  ]);
  const scene = made.refs.$scene as string;
  // the frame at 0.5 s: the box at x 140…180
  const pixels = (file: string, n: number, decoder: string[] = []) => {
    const d = execFileSync("ffmpeg", [
      ...["-v", "error", ...decoder, "-i", file, "-vf", `select=eq(n\\,${n})`, "-frames:v", "1"],
      ...["-f", "rawvideo", "-pix_fmt", "rgba", "-"],
    ]);
    const at = (x: number, y: number) => [...d.subarray((y * 320 + x) * 4, (y * 320 + x) * 4 + 4)];
    return { corner: at(5, 5), box: at(160, 90) };
  };

  const started = await agent.call("klein_export", {
    doc,
    target: scene,
    format: "webm",
    save_as: "clear.webm",
  });
  expect((await finished(agent, started.job)).state).toBe("done");
  const webm = join(klein.root, "klein-out", "clear.webm");
  expect(probe(webm, "stream=codec_name,width,height,nb_read_frames:stream_tags=alpha_mode")).toBe(
    "vp9,320,180,60,1",
  );
  // libvpx reads the alpha the stream carries beside the picture
  const w = pixels(webm, 30, ["-c:v", "libvpx-vp9"]);
  expect(w.corner[3]).toBe(0);
  expect(w.box[3]).toBe(255);
  expect(w.box[0]).toBeGreaterThan(240);
  expect(w.box[1]).toBeLessThan(15);

  await page.goto(await agent.open(doc));
  await page.waitForFunction(ready);
  await page.getByRole("navigation", { name: "Pages" }).getByRole("button", { name: /Clear/ }).click();
  await page.waitForFunction(() => window.__klein.scene !== null);
  await page.getByRole("button", { name: "Export" }).click();
  const dialog = page.getByRole("dialog", { name: "Export video" });
  await dialog.getByLabel("Format").selectOption("gif");
  await expect(dialog.getByLabel("Save as")).toHaveValue("clear.gif");
  await expect(dialog.getByLabel("Codec")).toBeDisabled();
  await dialog.getByRole("button", { name: "Export", exact: true }).click();
  await expect(dialog.getByRole("status")).toHaveText("Saved klein-out/clear.gif", { timeout: 60_000 });
  const gif = join(klein.root, "klein-out", "clear.gif");
  // 60 fps plays as 30: browsers slow a GIF delay under 2/100 s to 10
  expect(probe(gif, "stream=codec_name,width,height,nb_read_frames")).toBe("gif,320,180,30");
  const g = pixels(gif, 15);
  expect(g.corner[3]).toBe(0);
  expect(g.box[3]).toBe(255);
  expect(g.box[0]).toBeGreaterThan(240);
  expect(g.box[1]).toBeLessThan(15);
});

test("the export dialog: Cancel stops a running export and leaves no file; Escape does not drop it", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const agent = await klein.agent();
  await filmScene(agent, 20);
  await showScene(page, agent);
  await page.getByRole("button", { name: "Export" }).click();
  const dialog = page.getByRole("dialog", { name: "Export video" });
  await dialog.getByLabel("Size").selectOption({ label: "640 × 360" });
  await dialog.getByRole("button", { name: "Export", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Cancel export" })).toBeVisible();
  await page.waitForFunction(() => Number(document.querySelector("progress")?.value) > 5);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel export" }).click();
  await expect(dialog.getByRole("status")).toHaveText("Cancelled. No file was written.");
  const left = () =>
    existsSync(join(klein.root, "klein-out")) ? readdirSync(join(klein.root, "klein-out")) : [];
  for (let i = 0; i < 100 && left().length; i++) await new Promise((r) => setTimeout(r, 20));
  expect(left()).toEqual([]);
});

test("golden frames, in the browser: WebCodecs and Mediabunny give the same frames at 40 dB or better", async ({
  page,
}) => {
  test.setTimeout(330_000);
  const agent = await klein.agent();
  const refs = await filmScene(agent);
  await showScene(page, agent);
  await page.getByRole("button", { name: "Export" }).click();
  const dialog = page.getByRole("dialog", { name: "Export video" });
  await dialog.getByLabel("Size").selectOption({ label: "640 × 360" });
  await dialog.getByRole("radio", { name: "This browser" }).click();
  const download = page.waitForEvent("download", { timeout: 300_000 });
  await dialog.getByRole("button", { name: "Export", exact: true }).click();
  const file = join(klein.root, "browser.mp4");
  await (await download).saveAs(file);
  await expect(dialog.getByRole("status")).toHaveText("Saved stage.mp4 (downloaded)");
  const codec = probe(file, "stream=codec_name");
  expect(probe(file, "stream=width,height,nb_read_frames")).toBe("640,360,60");
  expect(Number(probe(file, "format=duration"))).toBeCloseTo(1, 2);
  await page.close(); // the stills below are painted by the daemon's own browser, as for the agent
  const scores: Record<number, number> = {};
  for (const n of [0, 1, 30, 59]) {
    const still = await agent.raw("klein_render_image", { doc, target: refs.$scene, t: n / 60, max_px: 640 });
    const png = Buffer.from(still.content.find((c: { type: string }) => c.type === "image").data, "base64");
    scores[n] = Math.round(psnr(videoFrame(file, n), pngRgb(png)) * 10) / 10;
  }
  console.log(JSON.stringify({ path: "WebCodecs", codec, psnr: scores }));
  for (const [n, db] of Object.entries(scores)) expect(db, `frame ${n}`).toBeGreaterThanOrEqual(40);
});
