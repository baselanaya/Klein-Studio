import type { Env, Id, Node } from "@klein/core";
import type { Renderer } from "@klein/render";
import { type CSSProperties, useEffect, useId, useRef, useState } from "react";
import type { DocClient, ToolAnswer } from "../doc-client.ts";
import { exportInBrowser } from "../export-browser.ts";
import { sceneOf } from "../motion.ts";
import { Seg } from "./inspector.tsx";

/** The caps the daemon holds an export to (host/video.ts). */
const MAX_SIDE = 4096;
const MAX_AREA = 3840 * 2160;
const SCALES = [0.5, 1, 1.5, 2, 3];
type Format = "mp4" | "webm" | "gif";
/** The codecs each container takes, the first its default (klein_export); a GIF is its own. */
const CODECS: Record<Format, [string, string][]> = {
  mp4: [
    ["h264", "H.264"],
    ["hevc", "HEVC"],
    ["av1", "AV1"],
  ],
  webm: [
    ["vp9", "VP9"],
    ["av1", "AV1"],
  ],
  gif: [],
};
const even = (n: number) => 2 * Math.ceil(Math.ceil(n) / 2);
const slug = (name: string) =>
  `${
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "scene"
  }.mp4`;

type Where = "computer" | "browser";
type Run =
  | { state: "setup" }
  | { state: "running"; frame: number; frames: number; cancel(): void }
  | { state: "done"; saved: string; encoder: string; seconds: number }
  | { state: "failed"; message: string }
  | { state: "cancelled" };
const problem = (a: ToolAnswer | undefined) =>
  !a
    ? "Klein did not answer."
    : "problems" in a
      ? (a.problems[0]?.message ?? "It could not be exported.")
      : "";

/**
 * Export a scene to MP4. On this computer the daemon paints the frames in its own headless browser and
 * klein-encode encodes them (NVENC, else x264); in this browser WebCodecs does, for the demo with no daemon.
 * A modal dialog: Escape closes it unless an export is running, which only Cancel stops.
 */
export function ExportDialog({
  client,
  scene,
  renderer,
  env,
  onClose,
}: {
  client: DocClient;
  scene: Node;
  renderer: Renderer;
  env: Env;
  onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const ids = useId();
  const { w, h, duration, fps } = sceneOf(scene);
  const frames = Math.max(1, Math.ceil(duration * fps - 1e-9));
  const sizes = SCALES.map((s) => [s, even(w * s), even(h * s)] as const).filter(
    ([, x, y]) => x >= 16 && y >= 16 && x <= MAX_SIDE && y <= MAX_SIDE && x * y <= MAX_AREA,
  );
  const [scale, setScale] = useState(sizes.some(([s]) => s === 1) ? 1 : (sizes.at(-1)?.[0] ?? 1));
  const [codec, setCodec] = useState("h264");
  const [where, setWhere] = useState<Where>(client.tool ? "computer" : "browser");
  const [format, setFormat] = useState<Format>("mp4"); // in this browser, MP4 only: WebCodecs writes no other
  const [name, setName] = useState(slug(scene.name ?? ""));
  const [run, setRun] = useState<Run>({ state: "setup" });
  const running = run.state === "running";
  const size = sizes.find(([s]) => s === scale);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const onDaemon = async () => {
    const tool = client.tool;
    if (!tool || !size) return;
    const started = await tool("klein_export", {
      target: scene.id,
      format,
      save_as: name,
      scale,
      ...(format === "gif" ? {} : { codec }),
    });
    if (!started || "problems" in started) return setRun({ state: "failed", message: problem(started) });
    const job = String(started.structured.job);
    const cancel = () => void tool("klein_job", { id: job, cancel: true });
    // a GIF plays at most 50 fps, so it may have fewer frames than the scene
    setRun({ state: "running", frame: 0, frames: Number(started.structured.frames) || frames, cancel });
    for (;;) {
      await new Promise((r) => setTimeout(r, 150));
      const a = await tool("klein_job", { id: job });
      if (!a || "problems" in a) return setRun({ state: "failed", message: problem(a) });
      const j = a.structured as {
        state: string;
        frame: number;
        path: string;
        encoder?: string;
        error?: string;
        seconds?: number;
      };
      if (j.state === "done")
        return setRun({ state: "done", saved: j.path, encoder: j.encoder ?? "", seconds: j.seconds ?? 0 });
      if (j.state === "failed") return setRun({ state: "failed", message: j.error ?? "The export failed." });
      if (j.state === "cancelled") return setRun({ state: "cancelled" });
      setRun((r) => (r.state === "running" ? { ...r, frame: j.frame } : r));
    }
  };
  const inBrowser = async () => {
    if (!client.doc || !size) return;
    const stop = new AbortController();
    const began = performance.now();
    setRun({ state: "running", frame: 0, frames, cancel: () => stop.abort() });
    try {
      const out = await exportInBrowser({ renderer, env }, client.doc, scene.id as Id, {
        fps,
        frames,
        w: size[1],
        h: size[2],
        signal: stop.signal,
        onFrame: (frame) => setRun((r) => (r.state === "running" ? { ...r, frame } : r)),
      });
      const url = URL.createObjectURL(new Blob([out.bytes as BlobPart], { type: "video/mp4" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      const seconds = Math.round((performance.now() - began) / 100) / 10;
      setRun({ state: "done", saved: `${name} (downloaded)`, encoder: `${out.codec}, WebCodecs`, seconds });
    } catch (e) {
      setRun(
        stop.signal.aborted ? { state: "cancelled" } : { state: "failed", message: (e as Error).message },
      );
    }
  };
  const start = () => void (where === "computer" ? onDaemon() : inBrowser());

  const status =
    run.state === "running"
      ? "Exporting"
      : run.state === "done"
        ? `Saved ${run.saved}`
        : run.state === "failed"
          ? run.message
          : run.state === "cancelled"
            ? "Cancelled. No file was written."
            : "";
  const badName =
    where === "computer" && !new RegExp(`^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\\.${format}$`).test(name);
  const pickFormat = (f: Format) => {
    setFormat(f);
    setCodec(CODECS[f][0]?.[0] ?? "");
    setName((n) => `${n.replace(/\.(mp4|webm|gif)$/, "")}.${f}`);
  };

  return (
    <dialog
      ref={dialog}
      className="k-dialog ex-dialog"
      aria-labelledby={`${ids}-title`}
      onCancel={(e) => {
        if (running) e.preventDefault(); // Escape does not drop a running export; Cancel does
      }}
      onClose={onClose}
    >
      <h1 id={`${ids}-title`} className="t-title">
        Export video
      </h1>
      <p className="ex-facts">
        <span>{scene.name || "Scene"}</span>
        <span>{frames} frames</span>
        <span>{fps} fps</span>
        <span>{Math.round(duration * 100) / 100} s</span>
      </p>
      {run.state === "setup" ? (
        <div className="ex-form">
          <label className="ex-label" htmlFor={`${ids}-size`}>
            Size
          </label>
          <span className="k-field k-field--md k-select">
            <select id={`${ids}-size`} value={scale} onChange={(e) => setScale(Number(e.target.value))}>
              {sizes.map(([s, x, y]) => (
                <option key={s} value={s}>
                  {x} × {y}
                </option>
              ))}
            </select>
          </span>
          <label className="ex-label" htmlFor={`${ids}-format`}>
            Format
          </label>
          <span className="k-field k-field--md k-select">
            <select
              id={`${ids}-format`}
              value={format}
              onChange={(e) => pickFormat(e.target.value as Format)}
              disabled={where === "browser"}
            >
              <option value="mp4">MP4</option>
              <option value="webm">WebM (keeps transparency)</option>
              <option value="gif">GIF</option>
            </select>
          </span>
          <label className="ex-label" htmlFor={`${ids}-codec`}>
            Codec
          </label>
          <span className="k-field k-field--md k-select">
            <select
              id={`${ids}-codec`}
              value={format === "gif" ? "palette" : codec}
              onChange={(e) => setCodec(e.target.value)}
              disabled={where === "browser" || format === "gif"}
            >
              {format === "gif" ? (
                <option value="palette">One palette</option>
              ) : (
                CODECS[format].map(([v, label]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ))
              )}
            </select>
          </span>
          <span className="ex-label" id={`${ids}-where`}>
            Encode on
          </span>
          <Seg<Where>
            label="Encode on"
            value={where}
            options={
              client.tool
                ? [
                    ["computer", "This computer"],
                    ["browser", "This browser"],
                  ]
                : [["browser", "This browser"]]
            }
            onChange={(w) => {
              setWhere(w);
              if (w === "browser") pickFormat("mp4");
            }}
          />
          <label className="ex-label" htmlFor={`${ids}-name`}>
            {where === "computer" ? "Save as" : "File name"}
          </label>
          <span className={`k-field k-field--md${badName ? " is-invalid" : ""}`}>
            <input
              id={`${ids}-name`}
              value={name}
              spellCheck={false}
              aria-invalid={badName}
              aria-describedby={`${ids}-hint`}
              onChange={(e) => setName(e.target.value)}
            />
          </span>
          <p id={`${ids}-hint`} className="ex-hint">
            {where === "computer"
              ? "Saved in klein-out/ beside the document. The GPU encodes when it can."
              : "Encoded here and downloaded. Slower; for when no Klein runs on this computer."}
          </p>
        </div>
      ) : (
        <div className="ex-run">
          <progress
            className="ex-progress"
            style={{ "--second": `${100 / Math.max(duration, 1)}%` } as CSSProperties}
            aria-labelledby={`${ids}-status`}
            max={run.state === "running" ? run.frames : 1}
            value={run.state === "running" ? run.frame : run.state === "done" ? 1 : 0}
          />
          <p className="ex-count mono" aria-hidden="true">
            {run.state === "running"
              ? `${run.frame} / ${run.frames}`
              : run.state === "done"
                ? `${frames} / ${frames}`
                : ""}
          </p>
          <p
            id={`${ids}-status`}
            role="status"
            className={`ex-status${run.state === "failed" ? " is-error" : ""}`}
          >
            {status}
          </p>
          {run.state === "done" && (
            <p className="ex-hint mono">
              {run.encoder} · {run.seconds} s
            </p>
          )}
        </div>
      )}
      <form method="dialog" className="k-dialog-actions">
        {running ? (
          <button type="button" className="k-btn k-btn--secondary k-btn--lg" onClick={() => run.cancel()}>
            Cancel export
          </button>
        ) : run.state === "setup" ? (
          <>
            <button key="close" type="submit" className="k-btn k-btn--secondary k-btn--lg">
              Close
            </button>
            <button
              type="button"
              className="k-btn k-btn--primary k-btn--lg"
              disabled={badName || !size}
              onClick={start}
            >
              Export
            </button>
          </>
        ) : (
          <>
            <button
              key="again"
              type="button"
              className="k-btn k-btn--secondary k-btn--lg"
              onClick={() => setRun({ state: "setup" })}
            >
              Export again
            </button>
            <button type="submit" className="k-btn k-btn--primary k-btn--lg">
              Done
            </button>
          </>
        )}
      </form>
    </dialog>
  );
}
