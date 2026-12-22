/**
 * Posts a video's frames to the daemon off the render tab's main thread, several at once: one upload alone spends
 * most of its time waiting in the browser. The daemon takes them in order (M14 Task 2).
 */
type Ask = { url: string; i: number; body: Uint8Array };
export type Told = { i: number; ok: boolean; error?: string };

self.onmessage = async ({ data }: MessageEvent<Ask>) => {
  try {
    const r = await fetch(data.url, {
      method: "POST",
      body: data.body as BufferSource,
      headers: { "Content-Type": "application/octet-stream" },
    });
    postMessage({ i: data.i, ok: r.ok } satisfies Told);
  } catch (e) {
    postMessage({ i: data.i, ok: false, error: e instanceof Error ? e.message : String(e) } satisfies Told);
  }
};
