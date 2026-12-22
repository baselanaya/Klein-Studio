import type { CanvasSink, WrappedCanvas } from "mediabunny";

/** One decoded picture of a clip: RGBA rows, top first, not premultiplied. */
export type Frame = { w: number; h: number; rgba: Uint8Array };

/**
 * A video file the browser decodes, frame by frame. Decodes run one after another, so a long scrub never has two
 * decoders racing; the frames of the last few times asked for are kept.
 */
export interface Clip {
  w: number;
  h: number;
  /** The frame on screen at `at` seconds into the file: the last one starting at or before it. */
  frame(at: number): Promise<Frame | null>;
  /** That frame if it has been decoded. */
  decoded(at: number): Frame | undefined;
  /** The frame decoded last, to show while the one asked for is on its way. */
  last: Frame | null;
}

const KEPT = 3; // a 4K frame is 33 MB: enough for one export frame and a little scrubbing, per clip
const MAX_SIDE = 4096; // klein-encode's cap on a clip at import
const MAX_AREA = 3840 * 2160;
const JUMP = 2; // seconds ahead past which seeking (from a keyframe) beats decoding every frame between

/** Opens a video file; null if it holds no video this browser can decode. */
export async function openClip(bytes: ArrayBuffer): Promise<Clip | null> {
  const mb = await import("mediabunny");
  const input = new mb.Input({ source: new mb.BufferSource(bytes), formats: mb.ALL_FORMATS });
  const track = await input.getPrimaryVideoTrack().catch(() => null);
  if (!track || !(await track.canDecode())) return null;
  // the size a frame is drawn at, checked here where it is allocated: the daemon checked the coded size, and a pixel
  // aspect ratio or a rotation can make the displayed one larger. The canvas is fixed at it, so a stream that
  // changes size part way is drawn into the same box.
  const [w, h] = [track.displayWidth, track.displayHeight];
  if (!(w > 0 && h > 0) || w > MAX_SIDE || h > MAX_SIDE || w * h > MAX_AREA) return null;
  const sink: CanvasSink = new mb.CanvasSink(track, { width: w, height: h, fit: "fill" });
  const frames = new Map<number, Frame | null>();
  let queue: Promise<unknown> = Promise.resolve();
  /**
   * The picture on screen and the one after it, from one decoder running forward: an export asks for times in
   * order, and a seek decodes from the keyframe before it every time (up to a whole group of frames per frame).
   */
  let run: { frames: AsyncGenerator<WrappedCanvas>; now: WrappedCanvas; next: WrappedCanvas | null } | null =
    null;
  const seek = async (at: number) => {
    await run?.frames.return(undefined);
    // before the first frame's timestamp there is no frame on screen: the first one stands in
    const now = (await sink.getCanvas(at)) ?? (await sink.getCanvas(await track.getFirstTimestamp()));
    run = null;
    if (!now) return;
    const frames = sink.canvases(now.timestamp);
    let next = (await frames.next()).value ?? null;
    if (next && next.timestamp <= now.timestamp) next = (await frames.next()).value ?? null;
    run = { frames, now, next };
  };
  const pictureAt = async (at: number) => {
    if (!run || at < run.now.timestamp || at > run.now.timestamp + JUMP) await seek(at);
    while (run?.next && run.next.timestamp <= at) {
      run.now = run.next;
      run.next = (await run.frames.next()).value ?? null;
    }
    return run?.now ?? null;
  };
  let copied: { from: WrappedCanvas; frame: Frame } | null = null;
  const clip: Clip = {
    w,
    h,
    last: null,
    decoded: (at) => frames.get(at) ?? undefined,
    frame(at) {
      if (frames.has(at)) return Promise.resolve(frames.get(at) ?? null);
      const next = queue.then(async () => {
        if (frames.has(at)) return frames.get(at) ?? null;
        // times are named to the microsecond, and a frame that starts exactly then (frame 16 of a 30 fps clip, at
        // 0.5333… s) must not be missed for the rounding: half a microsecond on, which is never a frame further
        const wrapped = await pictureAt(at + 5e-7);
        let frame: Frame | null = null;
        // the same picture asked for at another time (a 30 fps clip in a 60 fps scene): the copy made already,
        // which the renderer also recognises and does not upload again
        if (wrapped && wrapped === copied?.from) frame = copied.frame;
        else if (wrapped) {
          const { canvas } = wrapped;
          const ctx = canvas.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
          const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          frame = { w: canvas.width, h: canvas.height, rgba: new Uint8Array(data.buffer) };
          copied = { from: wrapped, frame };
        }
        frames.set(at, frame);
        if (frames.size > KEPT) frames.delete(frames.keys().next().value as number);
        if (frame) clip.last = frame;
        return frame;
      });
      queue = next.catch(() => {});
      return next;
    },
  };
  return clip;
}
