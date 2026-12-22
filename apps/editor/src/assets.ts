import type { CanvasKit } from "canvaskit-wasm";

/**
 * The document's images, for the renderer: fetched by hash from the daemon the first time one is drawn, then
 * kept. The daemon serves only checked images of this document (`/asset/<doc key>/<hash>`).
 */
export interface Assets {
  /** The bytes if they have arrived; null while they are on their way or if there are none. */
  bytes(hash: string): Uint8Array | null;
  size(hash: string): { w: number; h: number } | null;
  /** Stores an image file with the document. Rejects with a sentence for the person. */
  upload(file: Blob): Promise<{ hash: string; w: number; h: number }>;
  /** Called when an image that was asked for has arrived, so what uses it can be drawn again. */
  onLoad: () => void;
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

export function createAssets(ck: CanvasKit, key: string): Assets {
  const url = `/asset/${encodeURIComponent(key)}`;
  const have = new Map<string, { bytes: Uint8Array; w: number; h: number } | null>(); // null: asked for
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
    fetch(`${url}/${hash}`)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject()))
      .then((buffer) => {
        if (keep(hash, new Uint8Array(buffer))) assets.onLoad();
      })
      .catch(() => {}); // not there: the layer shows its fill, and lint says the asset is missing
    return null;
  };
  const assets: Assets = {
    bytes: (hash) => want(hash)?.bytes ?? null,
    size: (hash) => {
      const e = want(hash);
      return e ? { w: e.w, h: e.h } : null;
    },
    async upload(file) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const r = await fetch(url, { method: "POST", body: bytes });
      if (r.status === 413)
        throw new Error("That image is larger than 32 MiB. Export a smaller one and try again");
      if (!r.ok) throw new Error("That file is not a PNG, JPEG or WebP image Klein can use");
      const { hash } = (await r.json()) as { hash: string };
      const kept = keep(hash, bytes);
      if (!kept) throw new Error("This browser could not read that image");
      return { hash, w: kept.w, h: kept.h };
    },
    onLoad: () => {},
    sound(hash) {
      let wait = sounds.get(hash);
      if (!wait) {
        wait = fetch(`${url}/${hash}`)
          .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject()))
          .then(peaksOf)
          .catch(() => null); // not there or not readable: the row shows its span without a waveform
        sounds.set(hash, wait);
      }
      return wait;
    },
  };
  return assets;
}
