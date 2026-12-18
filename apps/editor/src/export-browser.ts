/**
 * Encoder A (architecture §9): the video encoded in this tab with WebCodecs and muxed by Mediabunny, for the hosted
 * demo, which has no daemon. The frames are the frame stepper's own (stage.ts `framePixels`), so the picture is the
 * one the daemon's encoder gets. Linux Chrome encodes in software: slower than klein-encode, and no HEVC.
 */
import type { Doc, Env, Id } from "@klein/core";
import type { Renderer } from "@klein/render";
import { framePixels } from "./stage.ts";

/** The first codec this browser can encode at the size, in the order Chromium builds without H.264 need. */
const CODECS = ["avc", "av1", "vp9"] as const;

export async function exportInBrowser(
  deps: { renderer: Renderer; env: Env },
  doc: Doc,
  scene: Id,
  o: { fps: number; frames: number; w: number; h: number; signal: AbortSignal; onFrame(frame: number): void },
): Promise<{ bytes: Uint8Array; codec: string }> {
  // loaded on first export only: the editor's first paint does not carry an encoder it may never use
  const mb = await import("mediabunny");
  let codec: (typeof CODECS)[number] | undefined;
  for (const c of CODECS)
    if (await mb.canEncodeVideo(c, { width: o.w, height: o.h, quality: mb.QUALITY_VERY_HIGH })) {
      codec = c;
      break;
    }
  if (!codec) throw new Error("this browser cannot encode video (no H.264, AV1 or VP9 encoder)");
  const target = new mb.BufferTarget();
  const output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: "in-memory" }), target });
  const source = new mb.VideoSampleSource({ codec, quality: mb.QUALITY_VERY_HIGH });
  output.addVideoTrack(source, { frameRate: o.fps });
  await output.start();
  try {
    for (let i = 0; i < o.frames; i++) {
      if (o.signal.aborted) throw new DOMException("the export was cancelled", "AbortError");
      const rgba = await framePixels(deps, doc, scene, i / o.fps, o.w, o.h);
      const sample = new mb.VideoSample(rgba, {
        format: "RGBA",
        codedWidth: o.w,
        codedHeight: o.h,
        timestamp: i / o.fps,
        duration: 1 / o.fps,
      });
      await source.add(sample);
      sample.close();
      o.onFrame(i + 1);
    }
    await output.finalize();
  } catch (e) {
    await output.cancel();
    throw e;
  }
  if (!target.buffer) throw new Error("the encoder produced no file");
  return { bytes: new Uint8Array(target.buffer), codec };
}
