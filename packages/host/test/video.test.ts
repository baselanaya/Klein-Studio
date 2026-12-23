import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeVideo, findEncoder, liveEncoders } from "../src/video.ts";

let dir: string;
let fake: string;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "klein-video-")));
  fake = join(dir, "fake-encode");
  // stands in for klein-encode: says its encoder, writes its --out, reads every frame, then exits FAKE_EXIT
  writeFileSync(
    fake,
    `#!/bin/sh
for a in "$@"; do [ "$prev" = --out ] && out=$a; prev=$a; done
printf '%s\\n' "$*" > "${dir}/args"
echo '{"encoder":"libx264"}'
printf partial > "$out"
cat > /dev/null
echo '{"frame":2}'
[ "\${FAKE_EXIT:-0}" = 0 ] && echo '{"done":2}' && printf video > "$out"
[ "\${FAKE_EXIT:-0}" = 0 ] || echo "no encoder could be opened" >&2
exit \${FAKE_EXIT:-0}
`,
    { mode: 0o700 },
  );
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const frame = new Uint8Array(4 * 2 * 4);
// the stand-in encoder is a shell script, which Windows cannot run
const sh = test.skipIf(process.platform === "win32");
const start = (signal = new AbortController().signal, progress: number[] = []) =>
  encodeVideo({
    binary: fake,
    out: join(dir, "a.mp4"),
    w: 4,
    h: 2,
    fps: 30,
    frames: 2,
    format: "mp4",
    codec: "h264",
    signal,
    onProgress: (f) => progress.push(f),
  });
const files = () => readdirSync(dir).filter((f) => f !== "fake-encode" && f !== "args");

sh(
  "frames go in, the file appears at its name only when the encoder is done; arguments are an array",
  async () => {
    const progress: number[] = [];
    const v = start(undefined, progress);
    await v.put(frame);
    await v.put(frame);
    expect(await v.done).toEqual({ encoder: "libx264" });
    expect(readFileSync(join(dir, "a.mp4"), "utf8")).toBe("video");
    expect(files()).toEqual(["a.mp4"]);
    expect(progress).toEqual([2]);
    const args = readFileSync(join(dir, "args"), "utf8");
    expect(args).toMatch(
      /^--width 4 --height 2 --fps 30 --frames 2 --format mp4 --codec h264 --out .*\/\.a\.mp4\.[0-9a-f]+\.part\n$/,
    );
    expect(liveEncoders()).toBe(0);
  },
);

sh("no encoder for the codec points to WebCodecs", async () => {
  process.env.FAKE_EXIT = "5";
  try {
    const v = start();
    await v.put(frame);
    await v.put(frame);
    await expect(v.done).rejects.toThrow(/no encoder could be opened\. .*This browser \(WebCodecs\)/);
    expect(files()).toEqual([]);
  } finally {
    delete process.env.FAKE_EXIT;
  }
});

sh("an encoder that fails leaves no file and says why", async () => {
  process.env.FAKE_EXIT = "4";
  try {
    const v = start();
    await v.put(frame);
    await v.put(frame);
    await expect(v.done).rejects.toThrow("no encoder could be opened");
  } finally {
    delete process.env.FAKE_EXIT;
  }
  expect(files()).toEqual([]);
});

sh("aborting kills the encoder and leaves no file, also over an older file of that name", async () => {
  writeFileSync(join(dir, "a.mp4"), "older");
  const stop = new AbortController();
  const v = start(stop.signal);
  await v.put(frame);
  stop.abort();
  await expect(v.done).rejects.toThrow(/cancelled/);
  await expect(v.put(frame)).rejects.toThrow();
  expect(files()).toEqual(["a.mp4"]);
  expect(readFileSync(join(dir, "a.mp4"), "utf8")).toBe("older");
  expect(liveEncoders()).toBe(0);
});

test("the encoder is KLEIN_ENCODE, else the first candidate that exists", () => {
  expect(findEncoder({ KLEIN_ENCODE: "/x/klein-encode" }, [fake])).toBe("/x/klein-encode");
  expect(findEncoder({ KLEIN_ENCODE: "${user_config.klein_encode}", PATH: "" }, [fake])).toBe(fake);
  expect(findEncoder({ PATH: "" }, [join(dir, "missing"), fake])).toBe(fake);
  expect(findEncoder({ PATH: dir }, [])).toBeUndefined();
  expect(existsSync(fake)).toBe(true);
});
