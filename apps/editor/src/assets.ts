import type { CanvasKit } from "canvaskit-wasm";
import { type Clip, type Frame, openClip } from "./clips.ts";

/**
 * The document's images, for the renderer: read by hash the first time one is drawn, then kept. From the daemon,
 * which serves only checked images of this document, unless `read` says where else (a pack's embedded files).
 */
export interface Assets {
  /**
   * The bytes if they have arrived; null while they are on their way or if there are none. For a clip's frame
   * (`<hash>@<seconds>`) the decoded frame, or while it is decoded the clip's last one, so playback never blinks.
   */
  bytes(hash: string): Uint8Array | Frame | null;
  size(hash: string): { w: number; h: number } | null;
  /** Stores an image file with the document. Rejects with a sentence for the person. */
  upload(file: Blob): Promise<{ hash: string; w: number; h: number }>;
  /** Called when an image that was asked for has arrived, so what uses it can be drawn again. */
  onLoad: () => void;
  /**
   * Fetches and decodes what these images and clip frames need, the frames exactly; resolves true if a file
   * arrived, which can change sizes, so the scene is evaluated again before it is painted.
   */
  ready(keys: readonly string[]): Promise<boolean>;
  /** A sound's length and its loudest sample in each of `PEAKS` equal slices; null if it cannot be decoded. */
  sound(hash: string): Promise<Sound | null>;
}

export type Sound = { seconds: number; peaks: Float32Array };
export const PEAKS = 400;

/** Decoded by the browser, which reads the formats the daemon takes; only the loudest sample of each slice is kept. */
async function peaksOf(bytes: ArrayBuffer): Promise<Sound> {
  const audio = await new OfflineAudioContext(1, 1, 48_000).decodeAudioData(bytes);
  const peaks = new Float32Array(PEAKS);
  const per = audio.length / PEAKS;
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const data = audio.getChannelData(c);
    for (let k = 0; k < data.length; k++) {
      const slice = Math.min(PEAKS - 1, Math.floor(k / per));
      peaks[slice] = Math.max(peaks[slice] as number, Math.abs(data[k] as number));
    }
  }
  return { seconds: audio.duration, peaks };
}

/** A file of the document by its hash; rejects if it is not there. */
export type ReadAsset = (hash: string) => Promise<ArrayBuffer>;
/** The daemon's checked files of a document (`/asset/<doc key>/<hash>`). */
export const fromDaemon =
  (key: string): ReadAsset =>
  (hash) =>
    fetch(`/asset/${encodeURIComponent(key)}/${hash}`).then((r) =>
      r.ok ? r.arrayBuffer() : Promise.reject(),
    );

/** Stores an image file with the document; answers its hash or rejects with a sentence for the person. */
export type PutAsset = (bytes: Uint8Array<ArrayBuffer>) => Promise<string>;
/** A guest's tab (M20): only the owner adds files to the document, so none is sent. */
export const ownerOnly: PutAsset = () =>
  Promise.reject(new Error("Only whoever shared the document can add images to it"));
/** The daemon checks the file and keeps it beside the document (`POST /asset/<doc key>`). */
export const toDaemon =
  (key: string): PutAsset =>
  async (bytes) => {
    const r = await fetch(`/asset/${encodeURIComponent(key)}`, { method: "POST", body: bytes });
    if (r.status === 413)
      throw new Error("That image is larger than 32 MiB. Export a smaller one and try again");
    if (!r.ok) throw new Error("That file is not a PNG, JPEG or WebP image Klein can use");
    return ((await r.json()) as { hash: string }).hash;
  };

export function createAssets(
  ck: CanvasKit,
  key: string,
  read: ReadAsset = fromDaemon(key),
  put: PutAsset = toDaemon(key),
): Assets {
  type Entry =
    { bytes: Uint8Array; w: number; h: number; clip?: undefined } | { clip: Clip; w: number; h: number };
  const have = new Map<string, Entry | null>(); // null: asked for, or nothing usable
  const loading = new Map<string, Promise<void>>();
  /** The latest frame each clip was asked for while another decoded: only that one is decoded next. */
  const wanted = new Map<Clip, number>();
  const sounds = new Map<string, Promise<Sound | null>>();
  const keep = (hash: string, bytes: Uint8Array) => {
    const image = ck.MakeImageFromEncoded(bytes);
    if (!image) return null;
    const entry = { bytes, w: image.width(), h: image.height() };
    image.delete();
    have.set(hash, entry);
    return entry;
  };
  const want = (hash: string) => {
    if (have.has(hash)) return have.get(hash) ?? null;
    have.set(hash, null);
    const load = read(hash)
      .then(async (buffer) => {
        if (keep(hash, new Uint8Array(buffer))) return assets.onLoad();
        const clip = await openClip(buffer);
        if (clip) have.set(hash, { clip, w: clip.w, h: clip.h });
        if (clip) assets.onLoad();
      })
      .catch(() => {}) // not there: the layer shows its fill, and lint says the asset is missing
      .finally(() => loading.delete(hash));
    loading.set(hash, load);
    return null;
  };
  /** Decodes the frame at `at`, or if one is decoding, the latest asked for once it is done; draws each. */
  const show = (clip: Clip, at: number) => {
    const busy = wanted.has(clip);
    wanted.set(clip, at);
    if (busy) return;
    const next = (): unknown => {
      const at = wanted.get(clip) as number;
      return clip.frame(at).then(() => {
        assets.onLoad();
        if (wanted.get(clip) === at) wanted.delete(clip);
        else next();
      });
    };
    next();
  };
  const split = (key: string): [string, number | undefined] => {
    const at = key.indexOf("@");
    return at < 0 ? [key, undefined] : [key.slice(0, at), Number(key.slice(at + 1))];
  };
  const assets: Assets = {
    bytes(key) {
      const [hash, at] = split(key);
      const e = want(hash);
      if (!e) return null;
      if (!e.clip) return at === undefined ? e.bytes : null;
      if (at === undefined) return null;
      const frame = e.clip.decoded(at);
      if (frame) return frame;
      show(e.clip, at);
      return e.clip.last;
    },
    async ready(keys) {
      let arrived = false;
      for (const key of keys) {
        const [hash] = split(key);
        if (!have.has(hash)) arrived = true;
        want(hash);
        const load = loading.get(hash);
        if (load) {
          arrived = true;
          await load;
        }
      }
      for (const key of keys) {
        const [hash, at] = split(key);
        const clip = have.get(hash)?.clip;
        if (clip && at !== undefined) await clip.frame(at);
      }
      return arrived;
    },
    size: (hash) => {
      const e = want(hash);
      return e ? { w: e.w, h: e.h } : null;
    },
    async upload(file) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const hash = await put(bytes);
      const kept = keep(hash, bytes);
      if (!kept) throw new Error("This browser could not read that image");
      return { hash, w: kept.w, h: kept.h };
    },
    onLoad: () => {},
    sound(hash) {
      let wait = sounds.get(hash);
      if (!wait) {
        wait = read(hash)
          .then(peaksOf)
          .catch(() => null); // not there or not readable: the row shows its span without a waveform
        sounds.set(hash, wait);
      }
      return wait;
    },
  };
  return assets;
}
