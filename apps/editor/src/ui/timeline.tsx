import { blockName, childrenOf, type Env, type Id, type Node, snapTime } from "@klein/core";
import type { Renderer } from "@klein/render";
import { Circle, Clapperboard, Film, Pause, Play, Repeat, SkipBack } from "lucide-react";
import { type CSSProperties, Fragment, useEffect, useRef, useState } from "react";
import { type Assets, PEAKS, type Sound } from "../assets.ts";
import type { CanvasView } from "../canvas.ts";
import type { ClientGesture, DocClient } from "../doc-client.ts";
import { blockOf, minorTicks, retime, sceneOf, timelineGroups, timelineRows } from "../motion.ts";
import { type Store, useUi } from "../store.ts";
import { ExportDialog } from "./export-dialog.tsx";
import { PeerHeads } from "./peers.tsx";
import { Tip, tip } from "./tip.tsx";

const two = (n: number) => String(n).padStart(2, "0");
/** 75.5 → "01:15.50". */
export const timecode = (t: number) => {
  const cs = Math.round(t * 100);
  return `${two(Math.floor(cs / 6000))}:${two(Math.floor(cs / 100) % 60)}.${two(cs % 100)}`;
};
const seconds = (t: number) => `${Math.round(t * 100) / 100}`;
/** How far apart the ruler's labels are, so that there are eight of them at most. */
const tickStep = (duration: number) =>
  [0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 60, 300, 600].find((s) => duration / s <= 8) ?? 900;
const DRAG_PX = 3; // design system §7: a drag starts after 3px

/**
 * The scene's time, under the lane: a ruler that is a slider, a group per animated layer with a row per property,
 * and the blocks on it.
 * Blocks sit at percentages of the duration, so the sheet needs no measuring to lay out.
 */
export function Timeline({
  client,
  store,
  canvas,
  renderer,
  env,
  assets,
  onError,
  guest,
}: {
  /** A guest's tab (M20): an export is the owner's alone. */
  guest?: boolean;
  assets: Assets;
  client: DocClient;
  store: Store;
  canvas: CanvasView | null;
  renderer: Renderer;
  env: Env;
  onError(message: string): void;
}) {
  const exporting = useUi(store, (s) => s.exporting);
  const page = useUi(store, (s) => s.page);
  const playing = useUi(store, (s) => s.playing);
  const loop = useUi(store, (s) => s.loop);
  const recording = useUi(store, (s) => s.recording);
  const t = useUi(store, (s) => s.t);
  const selected = useUi(store, (s) => s.block);
  const layers = useUi(store, (s) => s.selection);
  const doc = client.doc;
  const node = doc && page ? doc.nodes.get(page) : undefined;
  const scene = node?.kind === "scene" ? sceneOf(node) : null;
  const frames = scene ? Math.round(scene.duration * scene.fps) : 0;
  const media =
    scene && doc && page ? childrenOf(doc, page).filter((n) => n.kind === "audio" || n.kind === "video") : [];

  // open comments about a moment of this scene: on the scene or on a layer inside it
  const inScene = (id: unknown) => {
    for (let n = doc?.nodes.get(id as Id); n; n = n.parent ? doc?.nodes.get(n.parent) : undefined)
      if (n.id === page) return true;
    return false;
  };
  const notes =
    scene && doc
      ? childrenOf(doc, doc.root).filter(
          (n) =>
            n.kind === "comment" && !n.props.resolved && typeof n.props.t === "number" && inScene(n.props.on),
        )
      : [];

  const ruler = useRef<HTMLInputElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const clock = useRef<HTMLSpanElement>(null);
  /** Moves the playhead without a render: this runs on every frame of playback. */
  const show = (at: number) => {
    if (!scene) return;
    const frame = Math.round(at * scene.fps);
    head.current?.style.setProperty("--p", String(Math.min(1, at / scene.duration)));
    if (clock.current) clock.current.textContent = timecode(at);
    if (ruler.current) {
      ruler.current.value = String(frame);
      ruler.current.setAttribute("aria-valuetext", `${seconds(at)} seconds, frame ${frame}`);
    }
  };
  const showRef = useRef(show);
  showRef.current = show;
  useEffect(() => {
    if (!canvas) return;
    canvas.onTime = (at) => showRef.current(at);
    return () => {
      canvas.onTime = () => {};
    };
  }, [canvas]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new scene or length puts the playhead elsewhere
  useEffect(() => showRef.current(store.get().t), [t, page, scene?.duration, scene?.fps, store]);
  // a layer picked on the canvas or in the list takes the panel back from the block
  useEffect(() => {
    if (layers.length && store.get().block) store.set({ block: null });
  }, [layers, store]);

  const [said, setSaid] = useState("");
  /** The block the arrow keys start from: the one Tab lands on. */
  const [active, setActive] = useState<Id | null>(null);
  const focusNext = useRef<Id | null>(null);
  const tracks = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    x: number;
    width: number;
    block: Node;
    how: "move" | "start" | "end";
    moved: boolean;
    gesture: ClientGesture | null;
  } | null>(null);
  useEffect(() => {
    const id = focusNext.current;
    if (!id) return;
    focusNext.current = null;
    tracks.current?.querySelector<HTMLElement>(`[data-block="${id}"]`)?.focus();
  });
  // Escape while a block is held: the pointer has the capture, so the key is heard on the window
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const d = drag.current;
      if (e.key !== "Escape" || !d?.moved) return;
      e.stopPropagation();
      d.gesture?.cancel();
      drag.current = null;
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  if (!doc || !node || !scene || !page) return null;
  const rows = timelineRows(doc, page);
  const seek = (at: number) => {
    if (store.get().playing) store.set({ playing: false }); // first: pausing leaves the playhead where it played to
    store.set({ t: Math.min(scene.duration, Math.max(0, at)) });
  };
  // a block made before blocks were named from their motion is still called "block"
  const nameOf = (block: Node, _label: string) =>
    block.name && block.name !== "block" ? block.name : blockName(block.props);
  const spanOf = (block: Node) => {
    const b = blockOf(block);
    return `${seconds(b.t0)} to ${seconds(b.t1)} seconds`;
  };
  const told = (what: string) => (r: { ok: boolean; message?: string }) => {
    if (r.ok) setSaid(what);
    else onError(r.message ?? "That could not be changed");
  };
  const change = (block: Node, label: string, how: "move" | "start" | "end", dt: number) => {
    const ops = retime(block, how, dt, scene);
    if (!ops.length) return;
    const b = { ...blockOf(block), ...(ops[0] as { props: { t0?: number; t1?: number } }).props };
    client
      .apply(how === "move" ? "Move block" : "Trim block", ops)
      .then(told(`${label} now ${seconds(b.t0)} to ${seconds(b.t1)} seconds`));
  };
  const step = tickStep(scene.duration);
  // none at the very end: its label would hang over the edge
  const ticks = Array.from({ length: Math.ceil(scene.duration / step - 1e-9) }, (_, i) => i * step);
  const first = rows[0]?.blocks[0]?.id ?? null;
  const tabStop = active && doc.nodes.has(active) ? active : (selected ?? first);

  return (
    <section className="ed-timeline" aria-label="Timeline">
      <div className="tl-head">
        <Clapperboard className="i c-2" aria-hidden="true" />
        <h2 className="t-strong trunc" style={{ fontSize: "inherit" }}>
          {node.name}
        </h2>
        <span className="grow" />
        <button
          type="button"
          className="k-iconbtn"
          aria-label="Go to start"
          {...tip("tip-start")}
          onClick={() => seek(0)}
        >
          <SkipBack className="i" aria-hidden="true" />
        </button>
        <Tip id="tip-start">Go to start</Tip>
        <button
          type="button"
          className="k-iconbtn"
          aria-label={playing ? "Pause" : "Play"}
          aria-keyshortcuts="Space"
          {...tip("tip-play")}
          onClick={() => store.set({ playing: !playing })}
        >
          {playing ? <Pause className="i" aria-hidden="true" /> : <Play className="i" aria-hidden="true" />}
        </button>
        <Tip id="tip-play" keys="Space">
          {playing ? "Pause" : "Play"}
        </Tip>
        <button
          type="button"
          className="k-iconbtn"
          aria-label="Loop"
          aria-pressed={loop}
          {...tip("tip-loop")}
          onClick={() => store.set({ loop: !loop })}
        >
          <Repeat className="i" aria-hidden="true" />
        </button>
        <Tip id="tip-loop">Loop</Tip>
        {/* a timer: read when asked for, not announced on every frame */}
        <span ref={clock} className="tl-time" role="timer" aria-label="Time">
          {timecode(t)}
        </span>
        <span className="c-3 mono">/ {timecode(scene.duration)}</span>
        <button
          type="button"
          className="k-iconbtn tl-record"
          aria-label="Record"
          aria-pressed={recording}
          {...tip("tip-record")}
          onClick={() => store.set({ recording: !recording })}
        >
          <Circle className="i" aria-hidden="true" />
        </button>
        <Tip id="tip-record">Record</Tip>
        {/* said in words as well: the button's colour is not the only sign that changes land elsewhere */}
        <span className="tl-time trunc grow">{recording && "Changes become poses at the playhead"}</span>
        <span className="c-3 mono">{scene.fps} fps</span>
        {!guest && (
          <button
            type="button"
            className="k-btn k-btn--secondary k-btn--sm"
            aria-haspopup="dialog"
            onClick={() => store.set({ exporting: store.get().exporting + 1 })}
          >
            <Film className="i" aria-hidden="true" />
            Export
          </button>
        )}
        {exporting > 0 && (
          <ExportDialog
            key={exporting}
            client={client}
            scene={node}
            renderer={renderer}
            env={env}
            onClose={() => store.set({ exporting: 0 })}
          />
        )}
      </div>
      <div className="tl-body">
        <div className="tl-inner">
          <div className="tl-row tl-row--ruler">
            <span className="tl-label c-3 t-caption">Layer</span>
            <div
              className="tl-ruler"
              style={{ "--minor": `${(step / minorTicks(step) / scene.duration) * 100}%` } as CSSProperties}
            >
              {ticks.map((at) => (
                <span key={at} aria-hidden="true" style={{ left: `${(at / scene.duration) * 100}%` }}>
                  {seconds(at)}s
                </span>
              ))}
              <input
                ref={ruler}
                type="range"
                aria-label="Playhead"
                min={0}
                max={frames}
                step={1}
                defaultValue={Math.round(t * scene.fps)}
                onChange={(e) => seek(Number(e.target.value) / scene.fps)}
                onKeyDown={(e) => {
                  // a frame a press is the slider's own; Shift makes it a second
                  if (!e.shiftKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
                  e.preventDefault();
                  seek(snapTime(store.get().t + (e.key === "ArrowRight" ? 1 : -1), scene.fps));
                }}
              />
            </div>
          </div>
          {rows.length === 0 && media.length === 0 && (
            <p className="tl-empty c-2">
              Nothing moves yet. Turn on Record, move the playhead and change a layer; select layers and run
              Stagger in from the commands; or ask your agent to animate something.
            </p>
          )}
          {notes.length > 0 && (
            <div className="tl-row tl-row--notes">
              <span className="tl-label c-2">Comments</span>
              <div className="tl-track">
                {notes.map((n) => {
                  const at = Math.min(Number(n.props.t), scene?.duration ?? 0);
                  const text = String(n.props.text ?? "");
                  return (
                    <button
                      key={n.id}
                      type="button"
                      className="tl-note"
                      style={{ left: `${(at / (scene?.duration ?? 1)) * 100}%` }}
                      aria-label={`Comment at ${seconds(at)} seconds: ${text}`}
                      title={text}
                      onClick={() => seek(at)}
                    />
                  );
                })}
              </div>
            </div>
          )}
          <div ref={tracks} className="tl-rows">
            {media.map((n) => (
              <MediaRow key={n.id} node={n} duration={scene?.duration ?? 1} assets={assets} />
            ))}
            {timelineGroups(rows).map((group) => (
              // biome-ignore lint/a11y/useSemanticElements: a fieldset is for form fields; this names a layer's tracks
              <div
                key={`${group.target} ${group.rows[0]?.prop}`}
                className="tl-group"
                role="group"
                aria-label={group.name || "Deleted layer"}
              >
                <div className="tl-row tl-row--layer">
                  <span className="tl-label">
                    <span className="trunc">{group.name || "Deleted layer"}</span>
                  </span>
                </div>
                <ul>
                  {group.rows.map((row) => {
                    const r = rows.indexOf(row);
                    return (
                      <li key={row.prop} className="tl-row">
                        <span className="tl-label tl-label--prop">
                          <span className="trunc">{row.label}</span>
                        </span>
                        <div className="tl-track">
                          {row.blocks.map((block, i) => {
                            const b = blockOf(block);
                            const label = nameOf(block, row.label);
                            /** The block nearest in time on another row. */
                            const across = (by: number) =>
                              [...(rows[r + by]?.blocks ?? [])].sort(
                                (x, y) => Math.abs(blockOf(x).t0 - b.t0) - Math.abs(blockOf(y).t0 - b.t0),
                              )[0]?.id;
                            return (
                              <Fragment key={block.id}>
                                <button
                                  type="button"
                                  data-block={block.id}
                                  className={`tl-block${selected === block.id ? " is-selected" : ""}`}
                                  style={{
                                    left: `${(b.t0 / scene.duration) * 100}%`,
                                    width: `${((b.t1 - b.t0) / scene.duration) * 100}%`,
                                  }}
                                  tabIndex={tabStop === block.id ? 0 : -1}
                                  aria-pressed={selected === block.id}
                                  aria-label={`${label}, ${row.name} ${row.label}, ${spanOf(block)}`}
                                  aria-keyshortcuts="Enter Alt+ArrowLeft Alt+ArrowRight [ ] Delete"
                                  {...tip(`tip-block-${block.id}`)}
                                  onFocus={() => setActive(block.id)}
                                  onPointerDown={(e) => {
                                    if (e.button !== 0) return;
                                    e.currentTarget.setPointerCapture(e.pointerId);
                                    const end = (e.target as HTMLElement).dataset.end as
                                      | "start"
                                      | "end"
                                      | undefined;
                                    drag.current = {
                                      x: e.clientX,
                                      width:
                                        e.currentTarget.parentElement?.getBoundingClientRect().width ?? 1,
                                      block,
                                      how: end ?? "move",
                                      moved: false,
                                      gesture: null,
                                    };
                                  }}
                                  onPointerMove={(e) => {
                                    const d = drag.current;
                                    if (!d) return;
                                    const dx = e.clientX - d.x;
                                    if (!d.moved && Math.abs(dx) < DRAG_PX) return;
                                    d.moved = true;
                                    d.gesture ??= client.gesture(
                                      d.how === "move" ? "Move block" : "Trim block",
                                    );
                                    d.gesture.preview(
                                      retime(d.block, d.how, (dx / d.width) * scene.duration, scene),
                                    );
                                  }}
                                  onPointerUp={() => {
                                    const d = drag.current;
                                    drag.current = null;
                                    if (!d?.moved) return; // a click: onClick selects
                                    d.gesture?.commit().then((r) => {
                                      const now = client.doc?.nodes.get(block.id);
                                      told(now ? `${label} now ${spanOf(now)}` : "")(r);
                                    });
                                  }}
                                  onLostPointerCapture={() => {
                                    drag.current?.gesture?.cancel();
                                    drag.current = null;
                                  }}
                                  onClick={() => store.set({ block: block.id, selection: [] })}
                                  onKeyDown={(e) => {
                                    const frame = (e.shiftKey ? 10 : 1) / scene.fps;
                                    const go = (id: Id | undefined) => {
                                      if (id) focusNext.current = id;
                                      if (id) setActive(id);
                                    };
                                    if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight"))
                                      change(block, label, "move", e.key === "ArrowRight" ? frame : -frame);
                                    else if (e.key === "ArrowLeft") go(row.blocks[i - 1]?.id);
                                    else if (e.key === "ArrowRight") go(row.blocks[i + 1]?.id);
                                    else if (e.key === "ArrowUp") go(across(-1));
                                    else if (e.key === "ArrowDown") go(across(1));
                                    else if (e.key === "[")
                                      change(block, label, "start", store.get().t - b.t0);
                                    else if (e.key === "]") change(block, label, "end", store.get().t - b.t1);
                                    else if (e.key === "Delete" || e.key === "Backspace") {
                                      go(
                                        row.blocks[i + 1]?.id ??
                                          row.blocks[i - 1]?.id ??
                                          across(1) ??
                                          across(-1),
                                      );
                                      if (selected === block.id) store.set({ block: null });
                                      client
                                        .apply(`Delete block ${label}`, [{ op: "delete", id: block.id }])
                                        .then(told(`Deleted ${label}`));
                                    } else return;
                                    e.preventDefault();
                                  }}
                                >
                                  <span className="tl-trim" data-end="start" aria-hidden="true" />
                                  <span className="trunc">{label}</span>
                                  <span className="tl-trim" data-end="end" aria-hidden="true" />
                                </button>
                                <Tip id={`tip-block-${block.id}`}>
                                  {label}: {spanOf(block)}
                                </Tip>
                              </Fragment>
                            );
                          })}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
          <PeerHeads store={store} page={page} duration={scene.duration} />
          <div ref={head} className="tl-playhead" aria-hidden="true" />
        </div>
      </div>
      <span className="sr-only" role="status">
        {said}
      </span>
    </section>
  );
}

/**
 * A sound or a clip: its span in the scene, from its start for its trimmed length; a sound with the waveform of
 * that part of the file. A clip without out shows to the scene's end, as past its file's end it holds the last frame.
 */
function MediaRow({ node, duration, assets }: { node: Node; duration: number; assets: Assets }) {
  const clip = node.kind === "video";
  const p = { start: 0, in: 0, ...node.props } as { asset?: string; start: number; in: number; out?: number };
  const [sound, setSound] = useState<Sound | null>(null);
  useEffect(() => {
    let live = true;
    if (p.asset && !clip) assets.sound(p.asset).then((s) => live && setSound(s));
    return () => {
      live = false;
    };
  }, [assets, p.asset, clip]);
  const end = Math.min(
    p.out ?? Number.POSITIVE_INFINITY,
    sound?.seconds ?? p.out ?? Number.POSITIVE_INFINITY,
  );
  const length = Math.max(0, Math.min(end - p.in, duration - p.start));
  const name = node.name || (clip ? "Clip" : "Sound");
  // the slices of the file the span shows, as bars a slice wide, drawn in the span's own 0…1 box
  const bars: string[] = [];
  if (sound && length > 0) {
    const slice = sound.seconds / PEAKS;
    const first = Math.floor(p.in / slice);
    const last = Math.min(PEAKS, Math.ceil((p.in + length) / slice));
    for (let k = first; k < last; k++) {
      const h = Math.max(0.02, sound.peaks[k] as number);
      bars.push(`M${((k * slice - p.in) / length).toFixed(4)} ${0.5 - h / 2}v${h}`);
    }
  }
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for form fields; this names a sound's row
    <div className="tl-group" role="group" aria-label={name}>
      <div className="tl-row">
        <span className="tl-label">
          <span className="trunc">{name}</span>
        </span>
        <div className="tl-track">
          <div
            className="tl-sound"
            data-sound={node.id}
            title={`${name}: ${timecode(p.start)} to ${timecode(p.start + length)}`}
            style={{ left: `${(p.start / duration) * 100}%`, width: `${(length / duration) * 100}%` }}
          >
            <svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
              <path d={bars.join("")} vectorEffect="non-scaling-stroke" />
            </svg>
          </div>
        </div>
      </div>
    </div>
  );
}
