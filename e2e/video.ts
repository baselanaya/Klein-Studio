// The golden-frame helpers of the video specs: FFmpeg decodes an MP4's frames and a still's PNG alike, and PSNR
// says how close they are.
import { execFileSync } from "node:child_process";
import { expect } from "@playwright/test";

export const probe = (file: string, entries: string) =>
  execFileSync(
    "ffprobe",
    ["-v", "error", "-count_frames", "-of", "csv=p=0", "-show_entries", entries, file],
    {
      encoding: "utf8",
    },
  ).trim();
/** One decoded frame of the video, RGB. */
export const videoFrame = (file: string, n: number) =>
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
export const pngRgb = (png: Buffer) =>
  execFileSync(
    "ffmpeg",
    ["-v", "error", "-f", "png_pipe", "-i", "-", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
    {
      input: png,
      maxBuffer: 1 << 28,
    },
  );
export const psnr = (a: Buffer, b: Buffer) => {
  expect(a.length).toBe(b.length);
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += ((a[i] as number) - (b[i] as number)) ** 2;
  const mse = sum / a.length;
  return mse === 0 ? Infinity : 10 * Math.log10((255 * 255) / mse);
};
