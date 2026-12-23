/**
 * The daemon's side of `klein-encode` (crates/klein-encode, docs/adr/0004): spawned with an argument array, fed
 * raw RGBA on stdin, writing to a hidden temp file beside the export that is renamed into place only when the
 * encoder says it is done. Cancelled or failed, the temp file goes and the name keeps what it had.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { accessSync, constants, renameSync, rmSync } from "node:fs";
import { basename, delimiter, dirname, join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { MAX_EXPORT_SECONDS } from "@klein/core";

/** The caps, checked again by the sidecar: a frame at most 4096 on a side and 4K in area; 1 to 120 fps; 120 s. */
export const MAX_VIDEO_SIDE = 4096;
export const MAX_VIDEO_AREA = 3840 * 2160;
export const MAX_VIDEO_FPS = 120;
export const MAX_VIDEO_SECONDS = MAX_EXPORT_SECONDS; // one limit, which scene lint also reports
export type VideoCodec = "h264" | "hevc" | "av1" | "vp9";
export type VideoFormat = "mp4" | "webm" | "gif";
/** klein-encode's caps on a GIF: every frame waits for the palette, and browsers slow delays under 2/100 s. */
export const MAX_GIF_PIXELS = 100_000_000;
export const MAX_GIF_FPS = 50;

/** Every sidecar running now: killed when the daemon stops (and by their own stdin closing if it dies). */
/** What to do when klein-encode has no encoder for the codec: on Linux without NVENC, H.264 has none. */
export const NO_ENCODER =
  "This machine has no encoder klein-encode can use for it: export the video in the editor with This browser (WebCodecs) instead";

const live = new Set<ChildProcess>();
/** Windows throws EINVAL for a child that never started (its spawn failed): there is nothing to stop. */
const kill = (c: ChildProcess) => {
  try {
    c.kill("SIGKILL");
  } catch {
    // not running
  }
};
export const liveEncoders = () => live.size;
export function stopEncoders(): void {
  for (const c of live) kill(c);
}

/** `KLEIN_ENCODE`, else the first of `candidates` that can be run, else `klein-encode` on PATH. */
export function findEncoder(env: NodeJS.ProcessEnv, candidates: readonly string[]): string | undefined {
  // a host may hand over an unfilled template such as Claude Desktop's `${user_config.klein_encode}`: not a path
  if (env.KLEIN_ENCODE && !env.KLEIN_ENCODE.startsWith("${")) return env.KLEIN_ENCODE;
  const onPath = (env.PATH ?? "")
    .split(delimiter)
    .filter(Boolean)
    .map((d) => join(d, process.platform === "win32" ? "klein-encode.exe" : "klein-encode"));
  return [...candidates, ...onPath].find((c) => {
    try {
      accessSync(c, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

export interface Encoding {
  /** Hands over one frame; resolves once the encoder has taken it. Rejects once the encoding has stopped. */
  put(rgba: Uint8Array): Promise<void>;
  /** The encoder that was used, once the file is in place. Rejects with the reason it is not. */
  done: Promise<{ encoder: string }>;
  /** Stops it: the sidecar is killed and nothing is left. */
  stop(): void;
}

export function encodeVideo(o: {
  binary: string;
  /** Sounds to mix in, as `klein-encode --audio` takes them. */
  audio?: readonly string[];
  /** The export's final path; it must already be confined (sandbox `exportPath`). */
  out: string;
  w: number;
  h: number;
  fps: number;
  frames: number;
  format: VideoFormat;
  codec: VideoCodec;
  /** WebM VP9: keep the frames' transparency. */
  alpha?: boolean;
  signal: AbortSignal;
  onProgress(frame: number, encoder: string): void;
}): Encoding {
  const temp = join(dirname(o.out), `.${basename(o.out)}.${randomBytes(6).toString("hex")}.part`);
  const args = ["--width", o.w, "--height", o.h, "--fps", o.fps, "--frames", o.frames, "--format", o.format];
  if (o.format !== "gif") args.push("--codec", o.codec);
  if (o.alpha) args.push("--alpha", "on");
  // KLEIN_ENCODER=cpu or gpu pins the encoder (to measure x264 on a machine with NVENC); default: the GPU's, else software
  const mode = process.env.KLEIN_ENCODER;
  if (mode === "cpu" || mode === "gpu") args.push("--encoder", mode);
  for (const track of o.audio ?? []) args.push("--audio", track);
  const child = spawn(o.binary, [...args.map(String), "--out", temp], { stdio: ["pipe", "pipe", "pipe"] });
  live.add(child);
  let encoder = "";
  let sent = 0;
  let finished = false;
  let stopped: Error | undefined;
  let stderr = "";
  let rest = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    const lines = (rest + chunk.toString("utf8")).split("\n");
    rest = lines.pop() ?? "";
    for (const line of lines) {
      try {
        const m = JSON.parse(line) as { encoder?: string; frame?: number; done?: number };
        if (typeof m.encoder === "string") encoder = m.encoder;
        if (typeof m.frame === "number") o.onProgress(m.frame, encoder);
        if (typeof m.done === "number") finished = true;
      } catch {
        // not one of ours
      }
    }
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr = (stderr + chunk.toString("utf8")).slice(-2000);
  });
  child.stdin?.on("error", () => {}); // a sidecar that stopped reading says why when it exits
  const clean = () => rmSync(temp, { force: true });

  const stop = (why = new Error("the export was cancelled")) => {
    stopped ??= why;
    kill(child);
  };
  const aborted = () => stop();
  o.signal.addEventListener("abort", aborted, { once: true });
  if (o.signal.aborted) stop();

  const done = new Promise<{ encoder: string }>((resolve, reject) => {
    const fail = (e: Error) => {
      clean();
      reject(e);
    };
    child.once("error", (e) => {
      stopped ??= new Error(
        `klein-encode could not be started (${(e as NodeJS.ErrnoException).code ?? e.message})`,
      );
    });
    child.once("close", (code) => {
      live.delete(child);
      o.signal.removeEventListener("abort", aborted);
      if (stopped) return fail(stopped);
      if (code !== 0 || !finished) {
        const why =
          stderr
            .trim()
            .split("\n")
            .at(-1)
            ?.replace(/^klein-encode: /, "") || `klein-encode exited ${code}`;
        // 5: no encoder for the codec opens here (the packaged encoder has no x264: docs/release.md)
        stopped = new Error(code === 5 ? `${why}. ${NO_ENCODER}` : why);
        return fail(stopped);
      }
      try {
        renameSync(temp, o.out); // atomic: the name holds the old file or the whole new one
        resolve({ encoder });
      } catch (e) {
        fail(e as Error);
      }
    });
  });
  done.catch(() => {}); // the caller may learn of a failure through put first

  return {
    done,
    stop,
    put(rgba) {
      if (stopped || !child.stdin || child.stdin.destroyed)
        return Promise.reject(stopped ?? new Error("the encoder has stopped"));
      const stdin = child.stdin;
      return new Promise<void>((resolve, reject) => {
        const gone = () => reject(stopped ?? new Error("the encoder has stopped"));
        stdin.write(rgba, (e) => (e ? gone() : undefined));
        if (stdin.writableNeedDrain) {
          const ended = () => {
            stdin.off("drain", drained);
            gone();
          };
          const drained = () => {
            child.off("close", ended);
            resolve();
          };
          stdin.once("drain", drained);
          child.once("close", ended);
        } else resolve();
      }).then(() => {
        // the last frame: the encoder may now finish
        if (++sent === o.frames) stdin.end();
      });
    },
  };
}

/** One video frame, RGBA rows top first, as a PNG: for `png-seq`, which needs no sidecar. */
export function rgbaToPng(rgba: Uint8Array, w: number, h: number): Uint8Array {
  const rows = Buffer.alloc((w * 4 + 1) * h); // each row: filter 0 (none), then its pixels
  for (let y = 0; y < h; y++) rows.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1);
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w, 0);
  header.writeUInt32BE(h, 4);
  header.set([8, 6, 0, 0, 0], 8); // 8 bits, RGBA, deflate, no filter method, no interlace
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
