import type { Actor } from "@klein/core";
import {
  childrenOf,
  DEFAULTS,
  type Doc,
  type Env,
  evaluate,
  type Id,
  type Mat2D,
  type Op,
  type Rect,
  type ResolvedLayer,
  resolveDoc,
  sampleScene,
  stageAt,
  tracksOf,
  type Vec3,
} from "@klein/core";
import type { Renderer } from "@klein/render";
import { agentTint, alpha, type Hex, canvasMetrics as M, motion, springs, springValue } from "@klein/tokens";
import type { Canvas, CanvasKit, Image, Paragraph, SkPicture, Surface } from "canvaskit-wasm";
import type { Assets } from "./assets.ts";
import { orbit, type Pose } from "./camera.ts";
import { type ClientGesture, type DocClient, rewriting } from "./doc-client.ts";
import { pressed } from "./keymap.ts";
import { fitLabels, labelCache } from "./labels.ts";
import { peerColors, peerVars, scheme, tintVars } from "./look.ts";
import {
  type CreateKind,
  createOp,
  type Handle,
  handles as handlesOf,
  type Item,
  itemOf,
  moveOps,
  outermost,
  type Point,
  pickHandle,
  type Quad,
  quadOf,
  resizeOps,
  rotateOps,
  selectionQuad,
  snapAngle,
  textFill,
} from "./manip.ts";
import { restOps } from "./motion.ts";
import { cursorShown, PEER_FADE_MS, peerMono, peerName, type Seated, viewAfter } from "./peers.ts";
import {
  type Anchor,
  type Contour,
  drag as dragPoint,
  fromCmds,
  type PointRef,
  placed,
  smooth,
  toD,
} from "./pen.ts";
import {
  type Activity,
  aimed,
  BUILD,
  busy,
  corner,
  doing,
  easeOut,
  glide,
  LINGER_MS,
  pieces,
  progress,
  type Schedule,
  schedule,
} from "./presence.ts";
import type { Run } from "./runs.ts";
import { type Distance, distances, type Guide, snapMove, snapPoint } from "./snap.ts";
import { stagePainter } from "./stage.ts";
import type { Store } from "./store.ts";
import { createTextEdit } from "./text-edit.ts";
import {
  apply as applyM,
  fit,
  hit,
  intersects,
  invert as invertM,
  MAX_ZOOM,
  pan,
  toPage,
  union,
  type View,
  visible,
  zoomAt,
} from "./view.ts";

/** One layer directly on the page: evaluated and recorded once, replayed every frame it is on screen. */
type Top = {
  id: Id;
  name: string;
  frame: boolean;
  /** A frame's corner radius, so its hairline follows its corners. */
  radius: number;
  layers: readonly ResolvedLayer[];
  rect: Rect;
  bounds: Rect;
  picture: SkPicture;
  /** The picture as pixels at one scale, drawn while a zoom is in progress. See `settle`. */
  image?: { pixels: Image; scale: number };
};
/** An agent's transaction, shown on what it touched: it holds, then fades. */
type Flash = {
  rev: number;
  ids: readonly Id[];
  agent: number;
  label: string;
  start: number;
  /** What it made, when that builds in: those get the edge without the wash, which would colour them as they arrive. */
  made?: ReadonlySet<Id>;
};
/** An agent as the canvas shows it: `index` picks its tint. */
export type Who = { id: string; index: number; name: string; mono: string };
/** One agent's transaction as it builds in: one clock and one schedule for every top-level layer it reached. */
type Effect = {
  who: Who;
  start: number;
  plan: Schedule;
  /** Where the agent's cursor goes as each unit starts, in schedule order: the far corner of its last layer. */
  points: Point[];
  /** Where the cursor goes for a transaction that made nothing new: beside what it changed. */
  point?: Point;
};
/**
 * A run of a top-level layer's layers, recorded apart while a transaction builds in. `unit`: its place in the
 * schedule, or -1 for layers that were there already. One new layer alone is written (a text) or grows from
 * its corner (a shape); several fade in together.
 */
type Part = { picture: SkPicture; unit: number; rect: Rect; bounds: Rect; kind: "text" | "shape" | "run" };
/** A top-level layer while an agent's transaction builds in on it. When it is over, the layer's one picture is drawn again. */
type Build = {
  fx: Effect;
  /** Empty: nothing new here, only something changed. */
  parts: Part[];
  /** The picture from before the transaction, and the boxes over which it is wiped away. */
  old?: { picture: SkPicture; rects: Rect[] };
};
/** An agent's cursor: an element over the canvas, moved by the canvas's own frames. */
type Cursor = {
  who: Who;
  el: HTMLElement;
  said: HTMLElement;
  /** What it says once nothing of its own is building in. */
  text: string;
  /** Where it is and where it is going, on the page. Null until it is first shown. */
  at: Point | null;
  to: Point | null;
  /** A tool call is in flight. */
  busy: boolean;
  /** When the agent last did anything, on this tab's clock. */
  seen: number;
  /** What the call in flight names. */
  focus: readonly Id[];
  shown: boolean;
  /** The daemon speaks for this agent: when it stops being listed, it has left. */
  listed: boolean;
  /** The page it is working on; null while nothing it did was about one page. It is drawn there and nowhere else. */
  page: Id | null;
  /** What it last touched on the page shown: where the edge marker takes the view. */
  rect: Rect | null;
  /** Shown at the edge of the canvas while the agent works out of sight. Made when first needed. */
  marker: HTMLButtonElement | null;
};

/** What tests and the performance overlay read. Numbers only; nothing here changes the editor. */
export type Probe = {
  /** "webgl: <renderer>" or "software". */
  gl: string;
  /** Why the canvas left the GPU for the CPU, if it did: a lost context or a first frame that did not show. */
  fallback: string | null;
  /** Milliseconds spent painting each of the last frames. */
  paints: number[];
  /** Milliseconds from a transaction's commit in the daemon to its frame being painted here. */
  latencies: number[];
  pictures: { total: number; drawn: number };
  /** How many top-level pictures have been recorded since the canvas was made. */
  recorded: number;
  layers: number;
  /** The layers drawn with an agent's highlight in the last frame. */
  highlighted: string[];
  /** The top-level layers on which an agent's transaction is still building in. */
  building: number;
  /** How many times a part was drawn part of the way in, over all frames: that a build-in was seen at all. */
  assembled: number;
  /** The agents' cursors: what each says, whether it shows, and where its tip is, in CSS pixels. */
  cursors: { name: string; said: string; shown: boolean; busy: boolean; x: number; y: number }[];
  /**
   * The other people's cursors, as `cursors` is the agents', and the layers of each one's selection outlined in
   * the last frame.
   */
  peers: { id: string; name: string; shown: boolean; x: number; y: number; outlined: string[] }[];
  /** The agent labels drawn in the last frame, in CSS pixels, and the top-level layer each sits above. */
  labels: { text: string; x: number; y: number; w: number; h: number; top: string }[];
  /** The selection's handles as drawn in the last frame, in CSS pixels from the canvas's top left. */
  handles: { handle: string; x: number; y: number }[];
  /** The drag in progress: "move", "resize", "rotate", "draw", "marquee", "pan", "text", "pen", "point"; or null. */
  drag: string | null;
  /** The path points drawn in the last frame (the pen's, or a path's in point editing), in CSS pixels. */
  points: { part: "anchor" | "in" | "out"; c: number; i: number; x: number; y: number }[];
  /** Milliseconds each preview of a drag took: the dry run, the evaluate and the recording. */
  previews: number[];
  /** False from when the view moves until it has stood still long enough for its pixels to be kept. */
  settled: boolean;
  /** The text caret as drawn in the last frame, in CSS pixels from the canvas's top left; null when no text is edited. */
  caret: { x: number; y: number; h: number } | null;
  /** The snap guides drawn in the last frame, in page units. */
  guides: { axis: "x" | "y"; at: number }[];
  /** The gaps read out in the last frame (Alt held), in page units. */
  distances: number[];
  /** The scene shown, if what is shown is one. */
  scene: { w: number; h: number; duration: number; fps: number } | null;
  /** The time shown, in seconds, and whether it is running. */
  t: number;
  playing: boolean;
  /** Each time shown since playback last started, and the milliseconds between those frames. */
  times: number[];
  frames: number[];
  /** How many times the scene's 3D stage has been drawn, and at what size in pixels the last time. */
  stage: { renders: number; w: number; h: number };
  view: View;
  /** Where a layer is on screen, in CSS pixels from the canvas's top left. */
  screenRect(id: string): Rect | undefined;
  /** The first fill of the layer drawn at a NodeAddr, when it is a solid colour. */
  fill(addr: string): string | null;
};

export interface CanvasView {
  /**
   * `changed`: the ids a transaction touched, so only their top-level layers are evaluated again. `by`: the
   * agent whose committed transaction this is; what it made builds in and what it changed is wiped over.
   * `replay`: it is an old one shown again (a step through the lane), not one that has just landed.
   */
  setDoc(
    doc: Doc,
    page: Id,
    changed?: readonly Id[],
    by?: { tx: AgentTx; who: Who; replay?: boolean },
    /** Who made the transaction that brought this document: someone else's never moves the view. */
    from?: Actor,
  ): void;
  /**
   * Goes to where another person is, on the page shown: what they look at, or else their pointer. The view is
   * the person's from then on. The other people themselves are read from the store's `peers`.
   */
  visit(peer: Pick<Seated, "viewport" | "pointer">): void;
  /**
   * What each agent is doing now (presence.ts): its cursor shows it, on the page it is working on. `near`: the
   * layers it last touched, so a cursor that comes into sight is where the work is.
   */
  presence(list: readonly (Who & Activity & { page: Id | null })[]): void;
  /**
   * Brings layers of the page shown into sight, if they are not: the view moves, and is the person's from then
   * on. `close`: the view is fitted to them whether or not they were in sight (Zoom to selection).
   */
  reveal(ids: readonly Id[], close?: boolean): void;
  layerOf(id: Id): ResolvedLayer | undefined;
  /** Stores an image file with the document and puts it on the page, at a screen point or the middle of the view. */
  placeImage(file: File, at?: { clientX: number; clientY: number }): Promise<void>;
  /** The layers as a drag sees them, where they are on the page. Leaves out what is inside another of them. */
  items(ids: readonly Id[]): Item[];
  /** Starts typing into a text layer, where it is on the canvas. False if it is not one. */
  editText(id: Id, opts?: { all?: boolean; fresh?: boolean }): boolean;
  /** A sentence for the person when something they asked for could not be done. */
  onError: (message: string) => void;
  /** Called with the time shown whenever it changes: every frame of playback, every seek. */
  onTime: (t: number) => void;
  viewport(): Rect;
  /** The time shown, in seconds: the playhead of a scene, playing or not. */
  time(): number;
  fit(animate?: boolean): void;
  zoomBy(factor: number): void;
  zoomTo(zoom: number): void;
  invalidate(): void;
  readonly probe: Probe;
  destroy(): void;
}

const REPLAY_REST_MS = 2500;
/** How far an edge marker's middle stays from the canvas's edges: clear of the floating toolbar at the top. */
const MARKER = { side: 24, top: 72 };
/** An agent's committed transaction. `at`: when the daemon committed it. */
export type AgentTx = { rev: number; ids: readonly Id[]; label: string; at: number };

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function createCanvas(
  el: HTMLCanvasElement,
  deps: {
    ck: CanvasKit;
    renderer: Renderer;
    env: Env;
    store: Store;
    client: DocClient;
    assets: Assets;
    onView(): void;
  },
): CanvasView {
  const { ck, renderer, env, store } = deps;
  /** Every listener the canvas adds, taken off at once by destroy. */
  const listening = new AbortController();
  const signal = listening.signal;
  // a layer in a scene is taken hold of as it is shown (itemsOf); unless Record makes that a pose, what the
  // canvas writes goes onto the rest value
  const client = rewriting(deps.client, (d, ops) => {
    const s = store.get();
    return d && page && sceneNow() && !(s.recording && !s.playing) ? restOps(d, page, time, ops) : ops;
  });
  let view: View = { x: 0, y: 0, zoom: 1 };
  let size = { w: 1, h: 1 };
  let dpr = 1;
  let doc: Doc | null = null;
  let page: Id | null = null;
  let tops = new Map<Id, Top>();
  let order: Id[] = [];
  /** Which top-level layer each node was in when it was last evaluated. */
  let topOf = new Map<Id, Id>();
  let layerById = new Map<Id, ResolvedLayer>();
  let fitted = false;
  /** True until the person moves the view: the canvas then keeps the whole page in sight as an agent adds to it. */
  let following = true;
  let fittedTo = "";
  /** What the view was last fitted to: a resize while following fits it again. */
  let fittedRect: Rect | undefined;
  const flashes: Flash[] = [];
  const monos = new Map<number, string>();
  const builds = new Map<Id, Build>();
  let effects: Effect[] = [];
  const cursors = new Map<string, Cursor>();
  /** The other people's cursors: the agents' elements, shown and hidden by rules of their own. */
  const peers = new Map<string, Cursor>();
  /** The layers of each person's selection outlined in the last frame. */
  const outlined = new Map<string, string[]>();
  let peersSeen = store.get().peers;
  /** What of the other people the canvas last drew: news that changes none of it asks for no frame. */
  let peersDrawn = "[]";
  let fadeTimer = 0;
  /** The element the cursors are in, made with the first of them. */
  let cursorLayer: HTMLElement | null = null;
  /** The element the edge markers are in. Not hidden from a screen reader: a marker is a button. */
  let markerLayer: HTMLElement | null = null;
  /** When the person last took the canvas: a cursor resting since before then has stepped aside. */
  let tookOver = 0;
  let lingerTimer = 0;
  let lastPaint = 0;
  let pending: number[] = []; // commit times of transactions not painted yet
  let marquee: { x0: number; y0: number; x1: number; y1: number } | null = null;
  let labelRects: { id: Id; x: number; y: number; w: number; h: number }[] = [];
  let hover: Id | null = null;
  let frame = 0;
  let animation: ((now: number) => boolean) | null = null; // returns false when it has finished
  const probe: Probe = {
    gl: "software",
    fallback: null,
    paints: [],
    latencies: [],
    pictures: { total: 0, drawn: 0 },
    recorded: 0,
    layers: 0,
    highlighted: [],
    get building() {
      return builds.size;
    },
    assembled: 0,
    get cursors() {
      return [...cursors.values()].map((c) => ({
        name: c.who.name,
        said: c.said.textContent ?? "",
        shown: c.shown,
        busy: c.busy,
        x: c.at ? (c.at.x - view.x) * view.zoom : 0,
        y: c.at ? (c.at.y - view.y) * view.zoom : 0,
      }));
    },
    get peers() {
      return [...peers].map(([id, c]) => ({
        id,
        name: c.who.name,
        shown: c.shown,
        x: c.at ? (c.at.x - view.x) * view.zoom : 0,
        y: c.at ? (c.at.y - view.y) * view.zoom : 0,
        outlined: outlined.get(id) ?? [],
      }));
    },
    labels: [],
    handles: [],
    points: [],
    get drag() {
      return drag?.mode ?? null;
    },
    previews: [],
    settled: true,
    caret: null,
    guides: [],
    distances: [],
    get scene() {
      return sceneNow();
    },
    get t() {
      return time;
    },
    get playing() {
      return playing;
    },
    times: [],
    frames: [],
    stage: { renders: 0, w: 0, h: 0 },
    get view() {
      return view;
    },
    fill(addr) {
      for (const t of tops.values())
        for (const l of t.layers)
          if (l.addr === addr && l.style.fills[0]?.kind === "solid") return l.style.fills[0].color;
      return null;
    },
    screenRect(id) {
      const r = rectOf(id as Id);
      return (
        r && {
          x: (r.x - view.x) * view.zoom,
          y: (r.y - view.y) * view.zoom,
          w: r.w * view.zoom,
          h: r.h * view.zoom,
        }
      );
    },
  };

  // --- surface: WebGL if the browser gives a context, the CPU otherwise ---------------------------------
  const attrs = { antialias: 0, stencil: 8, alpha: 0 };
  const context = ck.GetWebGLContext(el, attrs);
  let gr = context ? ck.MakeWebGLContext(context) : null;
  const gl = gr ? el.getContext("webgl2") : null;
  const onGpu = () => {
    const info = gl?.getExtension("WEBGL_debug_renderer_info");
    probe.gl = `webgl: ${(info && gl?.getParameter(info.UNMASKED_RENDERER_WEBGL)) || "unknown renderer"}`;
  };
  if (gr) onGpu();
  /**
   * The CPU's canvas, once the GPU's has failed (eval bug 5: a white canvas for a whole session, with no word).
   * A canvas that has given a WebGL context cannot give a 2D one, so this is a second one laid over it; the
   * pointer goes through it to the first, which keeps every listener.
   */
  let soft: HTMLCanvasElement | null = null;
  /** Paints left to check: the first frames on the GPU are read back to see that they reached the canvas. */
  let checks = 3;
  const fallBack = (why: string) => {
    if (soft) return;
    soft = document.createElement("canvas");
    soft.setAttribute("aria-hidden", "true");
    soft.style.pointerEvents = "none";
    el.after(soft);
    for (const top of tops.values()) dropImage(top); // GPU pixels; the CPU surface cannot draw them
    stageImage?.delete();
    stageImage = null;
    stageDrawn = null;
    surface?.delete();
    surface = null;
    try {
      gr?.delete();
    } catch {
      // a lost context may not let go cleanly; the CPU surface does not need it
    }
    gr = null;
    probe.gl = "software";
    probe.fallback = why;
    // later: the first check runs while the canvas is still being made, before anyone listens
    queueMicrotask(() =>
      api.onError(`The GPU canvas failed (${why}). Klein is drawing on the CPU instead, which is slower.`),
    );
    resize();
  };
  const LOST = "the browser took the GPU context away";
  el.addEventListener(
    "webglcontextlost",
    (e) => {
      e.preventDefault(); // or the browser never gives it back
      fallBack(LOST);
    },
    { signal },
  );
  // Chrome gives a context back once its GPU process is up again (eval bug 5: a fresh Chrome lost every context
  // made in its first second); the CPU's canvas goes and the GPU draws again
  el.addEventListener(
    "webglcontextrestored",
    () => {
      if (!soft || probe.fallback !== LOST) return; // a GPU that failed its readback stays unused
      // a new handle: CanvasKit enables the restored context's extensions again only on one it makes
      const again = ck.GetWebGLContext(el, attrs);
      const next = again ? ck.MakeWebGLContext(again) : null;
      if (!next) return;
      for (const top of tops.values()) dropImage(top); // the CPU's pixels
      stageImage?.delete();
      stageImage = null;
      stageDrawn = null;
      surface?.delete();
      surface = null;
      soft.remove();
      soft = null;
      gr = next;
      onGpu();
      probe.fallback = null;
      api.onError("The GPU is back: Klein draws on it again.");
      resize();
    },
    { signal },
  );
  /** True if the bottom-left pixel of what was just drawn is the pasteboard's colour, as it was cleared. */
  const shows = (hex: string) => {
    if (!gl) return true;
    const px = new Uint8Array(4);
    // the screen's own framebuffer, then Skia's binding back as it left it
    const bound = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, bound);
    const want = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
    return want.every((v, i) => Math.abs(v - (px[i] as number)) <= 8);
  };
  let surface: Surface | null = null;
  const resize = () => {
    const box = el.getBoundingClientRect();
    dpr = devicePixelRatio || 1;
    size = { w: Math.max(1, box.width), h: Math.max(1, box.height) };
    const target = soft ?? el;
    target.width = Math.round(size.w * dpr);
    target.height = Math.round(size.h * dpr);
    surface?.delete();
    surface = gr
      ? ck.MakeOnScreenGLSurface(gr, target.width, target.height, ck.ColorSpace.SRGB)
      : ck.MakeSWCanvasSurface(target);
    if (!surface && gr) return fallBack("no GPU surface could be made");
    // until the person moves the view it keeps the content in sight: a sheet opening under it (the timeline) refits
    // on what it was fitted to: what an agent has added out of sight since is not a reason to move the view
    if (tops.size && (!fitted || following)) fitNow(false, fitted ? fittedRect : undefined);
    paint(); // at once: a resized canvas is blank until it is drawn
  };

  // --- the document -----------------------------------------------------------------------------------
  /** What a picture of these layers may cover: their boxes and whatever spills out of them (shadows, blur, strokes). */
  const covered = (layers: readonly ResolvedLayer[], rect: Rect): Rect => {
    const spill = Math.max(
      2,
      ...layers.map((l) =>
        Math.max(
          l.style.blur,
          l.style.strokeWidth,
          ...l.style.shadows.map((s) => s.blur + Math.abs(s.x) + Math.abs(s.y)),
        ),
      ),
    );
    return { x: rect.x - spill, y: rect.y - spill, w: rect.w + 2 * spill, h: rect.h + 2 * spill };
  };
  /** Evaluates and records one top-level layer. Null if it is hidden or has nothing to draw. */
  const build = (id: Id): Top | null => {
    const node = doc?.nodes.get(id);
    if (!doc || !node || node.kind === "block") return null;
    let layers: readonly ResolvedLayer[];
    try {
      layers = evaluate(doc, id, time, env, { inPlace: true }).layers;
    } catch {
      return null; // hidden
    }
    if (!layers.length) return null;
    const rect = union(layers.map((l) => l.rect));
    const bounds = covered(layers, rect);
    const own = layers.find((l) => l.addr === id)?.rect ?? rect;
    probe.recorded++;
    return {
      id,
      name: node.name,
      frame: node.kind === "frame",
      radius: typeof node.props.radius === "number" ? node.props.radius : 0,
      layers,
      rect: own,
      bounds,
      picture: renderer.record(layers, bounds),
    };
  };
  const topAncestor = (d: Doc, id: Id, pageId: Id): Id | undefined => {
    for (let n = d.nodes.get(id); n?.parent; n = d.nodes.get(n.parent)) if (n.parent === pageId) return n.id;
    return undefined;
  };
  const reindex = () => {
    topOf = new Map();
    layerById = new Map();
    let count = 0;
    for (const t of tops.values())
      for (const l of t.layers) {
        count++;
        if (!layerById.has(l.addr as Id)) layerById.set(l.addr as Id, l); // a NodeAddr inside an instance too
        if (l.addr.includes("/")) continue; // inside an instance: only the instance is a node of the document
        topOf.set(l.addr as Id, t.id);
      }
    probe.layers = count;
    probe.pictures.total = tops.size;
  };
  /** The bounds of a node on the page: its layer, or for a group the layers inside it. */
  const rectOf = (id: Id): Rect | undefined => {
    const own = layerById.get(id);
    if (own) return own.rect;
    if (!doc) return undefined;
    const inside = childrenOf(doc, id).flatMap((c) => rectOf(c.id) ?? []);
    return inside.length ? union(inside) : undefined;
  };

  // --- drawing ----------------------------------------------------------------------------------------
  const color = (hex: Hex | string, fade = 1) => {
    const n = (i: number) => Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return ck.Color4f(n(1), n(3), n(5), (hex.length > 7 ? n(7) : 1) * fade);
  };
  const stroke = ck.Paint ? new ck.Paint() : null;
  const fill = new ck.Paint();
  stroke?.setStyle(ck.PaintStyle.Stroke);
  stroke?.setAntiAlias(true);
  fill.setAntiAlias(true);
  // labels are laid out once per text and colour
  const labels = labelCache<Paragraph>(400);
  const label = (text: string, hex: string, weight = 500, font = "Hanken Grotesk"): Paragraph =>
    labels.get(`${font}|${weight}|${hex}|${text}`, () =>
      renderer.label({ content: text, font, size: 11, weight, align: "left", lineHeight: 16 / 11 }, hex),
    );

  // --- time: a scene is shown at one instant, and playing is showing the next ones ---------------------
  let time = 0;
  let playing = false;
  let playFrom = 0; // the clock reading at which t was 0
  let lastTick = 0;
  /** The top-level layers that hold something a block animates: the only ones a new time redraws. */
  let moving = new Set<Id>();
  /** The scene shown, with its defaults filled in; null when a page is shown. */
  const sceneNow = () => {
    const node = doc && page ? doc.nodes.get(page) : undefined;
    if (node?.kind !== "scene") return null;
    return { ...DEFAULTS.scene, ...node.props } as {
      w: number;
      h: number;
      duration: number;
      fps: number;
      background: string;
    };
  };
  /** Ends a build-in where it is: the layer is drawn as it will stay from the next frame on. */
  const endBuild = (id: Id) => {
    const b = builds.get(id);
    if (!b) return;
    for (const part of b.parts) part.picture.delete();
    b.old?.picture.delete();
    builds.delete(id);
  };
  /**
   * Evaluates these top-level layers again and records their pictures. `keep`: the layers whose old picture
   * the caller takes over, to wipe it away; it is put there in place of being deleted.
   */
  const rebuild = (ids: Iterable<Id>, keep?: Map<Id, SkPicture | null>) => {
    for (const id of ids) {
      // whoever changes a layer that is building in, a person or the next transaction, sees it as it is
      endBuild(id);
      const old = tops.get(id);
      if (old) dropImage(old);
      if (old && keep?.has(id)) keep.set(id, old.picture);
      else old?.picture.delete();
      tops.delete(id);
      const built = order.includes(id) ? build(id) : null;
      if (built) tops.set(id, built);
    }
    reindex();
  };
  /** Shows the scene at `t`, kept inside it and on its frame grid: the instants an export would draw. */
  const seek = (t: number) => {
    const s = sceneNow();
    const frames = s ? Math.round(Math.min(s.duration, Math.max(0, t)) * s.fps) : 0;
    const next = s ? Math.min(s.duration, frames / s.fps) : 0;
    if (next === time) return;
    time = next;
    rebuild(moving);
    api.onTime(time);
    invalidate();
  };
  /** One frame of playback: the time is read from the clock, never added up, so a late frame does not slow the scene. */
  const tick = (now: number) => {
    const s = sceneNow();
    if (!s) {
      playing = false;
      return;
    }
    let elapsed = (now - playFrom) / 1000;
    if (elapsed >= s.duration) {
      if (store.get().loop) {
        playFrom = now;
        elapsed = 0;
        probe.times = [];
      } else {
        playing = false;
        seek(s.duration);
        probe.times.push(time);
        store.set({ playing: false, t: time });
        return;
      }
    }
    seek(Math.floor(elapsed * s.fps + 1e-6) / s.fps);
    if (probe.times.at(-1) !== time) probe.times.push(time);
    if (lastTick) probe.frames.push(now - lastTick);
    if (probe.frames.length > 600) probe.frames.shift();
    lastTick = now;
  };
  /** The store says what the person wants (play, pause, a playhead); this makes the canvas agree. */
  const syncClock = () => {
    const s = store.get();
    const scene = sceneNow();
    if (!scene) {
      playing = false;
      return;
    }
    if (s.playing && !playing) {
      if (time >= scene.duration) seek(0); // from the end, play starts over
      playing = true;
      playFrom = performance.now() - time * 1000;
      lastTick = 0;
      probe.times = [time];
      probe.frames = [];
      invalidate();
    } else if (!s.playing && playing) {
      playing = false;
      store.set({ t: time });
    } else if (!playing && s.t !== time) {
      seek(s.t);
      if (time !== s.t) store.set({ t: time }); // it was outside the scene or between frames
    }
  };

  // --- the 3D stage: three.js draws it on its own canvas, which is drawn here under the scene's layers -----
  let painter: Awaited<ReturnType<typeof stagePainter>> | null = null;
  let painterLoading = false;
  /** How long a stage that failed to load waits before the next try: each try is a request for a large chunk. */
  const STAGE_RETRY_MS = 3000;
  let stageRetry = 0;
  let stageImage: Image | null = null;
  let stageDrawn: { doc: Doc; t: number; w: number; h: number } | null = null;
  const stagePaint = new ck.Paint();
  /** The stage of the scene shown, drawn for the view as it is now; null when there is none (yet). */
  const stageFrame = (scene: { w: number; h: number; background: string }, still: boolean): Image | null => {
    if (!doc || !page || !surface) return null;
    const stage = stageAt(doc, page, time, env);
    if (!stage) return null;
    if (painter?.lost) {
      painter = null;
      painterLoading = false;
      stageDrawn = null;
    }
    if (!painter) {
      if (!painterLoading) {
        painterLoading = true;
        stagePainter(renderer).then(
          (p) => {
            painter = p;
            // drawn again, with a new painter, if the browser takes the context away
            p.canvas.addEventListener("webglcontextlost", () => invalidate(), { signal });
            invalidate();
          },
          () => {
            api.onError("The 3D stage could not load. Klein tries again in a few seconds.");
            stageRetry = window.setTimeout(() => {
              painterLoading = false;
              invalidate();
            }, STAGE_RETRY_MS);
          },
        );
      }
      return null;
    }
    // as many pixels as the scene has on screen, up to 4096 on its long edge
    const k = Math.min(view.zoom * dpr, 4096 / Math.max(scene.w, scene.h));
    const [w, h] = [Math.max(1, Math.round(scene.w * k)), Math.max(1, Math.round(scene.h * k))];
    const same = stageDrawn?.doc === doc && stageDrawn.t === time;
    // while the view moves, the last picture is stretched; it is drawn again at the new size once it stops
    if (stageImage && same && ((stageDrawn?.w === w && stageDrawn.h === h) || !still)) return stageImage;
    const source = painter.render(stage, scene.background, w, h) as HTMLCanvasElement;
    stageImage?.delete();
    // a canvas is a texture source too, though the type does not say so
    const texture = source as unknown as ImageBitmap;
    stageImage = gr
      ? surface.makeImageFromTextureSource(texture, {
          width: w,
          height: h,
          alphaType: ck.AlphaType.Premul,
          colorType: ck.ColorType.RGBA_8888,
        })
      : ck.MakeImageFromCanvasImageSource(source);
    stageDrawn = { doc, t: time, w, h };
    probe.stage = { renders: probe.stage.renders + 1, w, h };
    return stageImage;
  };

  function paint() {
    if (!surface) return;
    const began = performance.now();
    const t = scheme();
    const c = t.canvas;
    const canvas: Canvas = surface.getCanvas();
    canvas.restoreToCount(1); // a paint that threw must not leave its clip and scale on every later one
    labels.trim();
    const state = store.get();
    // a page may pick its own background (M12); else the pasteboard's
    const own = page ? doc?.nodes.get(page)?.props.background : undefined;
    const pasteboard = typeof own === "string" ? own.slice(0, 7) : t.surface.canvas;
    canvas.clear(color(pasteboard));

    // the document: only the pictures that meet what is on screen
    canvas.save();
    canvas.scale(dpr * view.zoom, dpr * view.zoom);
    canvas.translate(-view.x, -view.y);
    const seen = visible(view, size.w, size.h);
    const inMotion = performance.now() < movingUntil;
    // a build-in that has run its time is over, in sight or not: from here on the layer is its one picture,
    // exactly as without the build-in
    for (const [id, b] of builds)
      if (began - b.fx.start >= Math.max(b.fx.plan.total, b.old ? BUILD.sweepMs : 0)) endBuild(id);
    let assembling = false;
    let drawn = 0;
    const shown: Top[] = [];
    const scene = sceneNow();
    if (scene) {
      // the scene's own backdrop; while it plays, only what is inside it shows, as in the video
      const frame = ck.XYWHRect(0, 0, scene.w, scene.h);
      fill.setColor(color(scene.background));
      canvas.drawRect(frame, fill);
      const stage = stageFrame(scene, !inMotion);
      if (stage)
        canvas.drawImageRectOptions(
          stage,
          ck.XYWHRect(0, 0, stage.width(), stage.height()),
          frame,
          ck.FilterMode.Linear,
          ck.MipmapMode.None,
          stagePaint,
        );
      if (playing) canvas.clipRect(frame, ck.ClipOp.Intersect, true);
    }
    for (const id of order) {
      const top = tops.get(id);
      if (!top || !intersects(top.bounds, seen)) continue;
      // While the view moves, the pixels kept when it last stood still are drawn in place of the picture.
      // Mid-zoom every glyph and curve would be rasterised again at each new scale. Mid-pan the scale is the
      // same, but with the whole of a big page in view replaying every layer takes most of a frame (5,000
      // layers: about 9 ms to replay and up to 7 to flush), and a pan through that view dropped frames.
      const build = builds.get(id);
      if (build) {
        drawBuild(canvas, top, build, began - build.fx.start);
        assembling = true;
      } else if (inMotion && top.image) {
        const { pixels, scale } = top.image;
        const same = scale === view.zoom * dpr;
        canvas.drawImageRectOptions(
          pixels,
          ck.XYWHRect(0, 0, pixels.width(), pixels.height()),
          ck.XYWHRect(top.bounds.x, top.bounds.y, pixels.width() / scale, pixels.height() / scale),
          same ? ck.FilterMode.Nearest : ck.FilterMode.Linear, // at their own scale the pixels are not resampled
          ck.MipmapMode.None,
          null,
        );
      } else canvas.drawPicture(top.picture);
      shown.push(top);
      drawn++;
    }
    canvas.restore();
    probe.pictures.drawn = drawn;

    // the overlay, in screen pixels: lines keep their width at any zoom
    canvas.save();
    canvas.scale(dpr, dpr);
    const onScreen = (r: Rect) =>
      ck.XYWHRect((r.x - view.x) * view.zoom, (r.y - view.y) * view.zoom, r.w * view.zoom, r.h * view.zoom);
    const outline = (r: Float32Array, hex: string, width: number, fade = 1) => {
      if (!stroke) return;
      stroke.setColor(color(hex, fade));
      stroke.setStrokeWidth(width);
      canvas.drawRect(r, stroke);
    };
    const wash = (r: Float32Array, hex: string, fade = 1) => {
      fill.setColor(color(hex, fade));
      canvas.drawRect(r, fill);
    };
    const selected = new Set(state.selection);

    // frame labels, 6px above each frame; left out when the frame is too small to carry one
    const frameLabel = (top: Top): Paragraph | undefined => {
      if (!top.frame || top.rect.w * view.zoom < 48) return undefined;
      const hex = selected.has(top.id) ? t.user.text : c.frameLabel;
      return label(top.name.length > 40 ? `${top.name.slice(0, 39)}…` : top.name, hex);
    };
    // a hairline round the scene and each frame: dark artwork on the dark pasteboard still has an edge
    if (scene && !playing) outline(onScreen({ x: 0, y: 0, w: scene.w, h: scene.h }), c.frameEdge, 1);
    for (const top of shown) {
      if (!top.frame || !stroke || scene) continue; // in a scene its own edge is the one against the pasteboard
      const r = top.radius * view.zoom;
      stroke.setColor(color(c.frameEdge, 1));
      stroke.setStrokeWidth(1);
      canvas.drawRRect(ck.RRectXY(onScreen(top.rect), r, r), stroke);
    }
    // each name is cut to its frame's width and left out where it would run over another (editor-run5.jpg)
    const wanted = shown.flatMap((top) => {
      const p = frameLabel(top);
      return p
        ? [
            {
              id: top.id,
              p,
              x: (top.rect.x - view.x) * view.zoom,
              y: (top.rect.y - view.y) * view.zoom - M.frameLabelGap - 16,
              w: p.getLongestLine(),
              h: 16 + M.frameLabelGap,
              max: top.rect.w * view.zoom,
            },
          ]
        : [];
    });
    labelRects = [];
    for (const { id, p, x, y, w, h } of fitLabels(wanted)) {
      labelRects.push({ id, x, y, w, h });
      canvas.save();
      canvas.clipRect(ck.XYWHRect(x, y, w, h), ck.ClipOp.Intersect, true);
      canvas.drawParagraph(p, x, y);
      canvas.restore();
    }

    // what agents touched: a wash and an edge in the agent's tint, and one label per transaction
    const now = performance.now();
    const still = reducedMotion();
    let moving = false;
    probe.highlighted = [];
    probe.labels = [];
    const show = (f: Flash, strength: number, labelled: boolean) => {
      if (strength > 0) probe.highlighted.push(...f.ids);
      const tint = agentTint(f.agent);
      // only the outermost layers a transaction touched: a card it made, not also every line inside the card
      const touched = new Set(f.ids);
      const inside = (id: Id) => {
        for (let n = doc?.nodes.get(id); n?.parent; n = doc?.nodes.get(n.parent))
          if (touched.has(n.parent)) return true;
        return false;
      };
      const outer = f.ids.filter((id) => !inside(id) && rectOf(id));
      if (!outer.length) return;
      for (const id of outer) {
        const r = rectOf(id) as Rect;
        const s = onScreen(r);
        const made = f.made?.has(id);
        // a star three pixels wide would be all edge: something made that small builds in and is left alone
        if (made && Math.max(r.w, r.h) * view.zoom < 12) continue;
        if (!made) wash(s, alpha(tint.mark as Hex, 0.1), strength);
        outline(s, tint.mark, M.agentEditStrokeWidth, strength);
      }
      // one label, for the newest transaction on screen. It sits on the label row above the top-level layer
      // that holds what was touched, after that layer's own name: outside the artwork, never on it.
      if (!labelled || strength <= 0.5) return;
      const topId = f.ids.map((id) => topOf.get(id)).find((id) => id !== undefined);
      const top = topId === undefined ? undefined : tops.get(topId);
      if (!top) return;
      const text = `${monos.get(f.agent) ?? ""}  ${f.label.length > 32 ? `${f.label.slice(0, 31)}…` : f.label}`;
      const p = label(text, tint.onMark, 600);
      const named = frameLabel(top);
      const x = (top.rect.x - view.x) * view.zoom + (named ? named.getLongestLine() + 8 : 0);
      const y = (top.rect.y - view.y) * view.zoom - M.frameLabelGap - 16;
      const w = p.getLongestLine() + 12;
      fill.setColor(color(tint.mark));
      canvas.drawRRect(ck.RRectXY(ck.XYWHRect(x, y, w, 16), 3, 3), fill);
      canvas.drawParagraph(p, x + 6, y);
      probe.labels.push({ text, x, y, w, h: 16, top: top.id });
    };
    for (let i = flashes.length - 1; i >= 0; i--) {
      const f = flashes[i] as Flash;
      const age = now - f.start;
      const hovered = state.hoverChip === f.rev;
      const strength =
        age < M.agentEditHoldMs ? 1 : still ? 0 : 1 - (age - M.agentEditHoldMs) / M.agentEditFadeMs;
      if (strength <= 0 && !hovered) {
        flashes.splice(i, 1);
        continue;
      }
      if (!hovered) {
        show(f, Math.max(0, strength), i === flashes.length - 1);
        moving = true;
      }
    }
    // the hovered chip's transaction stays for as long as the pointer does
    const hovered = state.hoverChip === null ? undefined : state.hoverFlash;
    if (hovered) show({ ...hovered, start: now }, 1, true);

    // what is building in: each new part's place in the agent's tint, which gives way as the part arrives;
    // and the front of each wipe over what changed
    for (const b of builds.values()) {
      const tint = agentTint(b.fx.who.index);
      const elapsed = began - b.fx.start;
      for (const part of b.parts) {
        const p = part.unit < 0 || part.kind === "run" ? 1 : progress(b.fx.plan, part.unit, elapsed);
        if (p <= 0 || p >= 1) continue;
        wash(onScreen(part.rect), alpha(tint.mark as Hex, 0.14), 1 - p);
        outline(onScreen(part.rect), tint.mark, 1, 1 - p);
      }
      if (!b.old || !stroke || elapsed >= BUILD.sweepMs) continue;
      const k = easeOut(elapsed / BUILD.sweepMs);
      stroke.setColor(color(tint.mark, 1 - k ** 4)); // it is gone as it reaches the far edge
      stroke.setStrokeWidth(2);
      for (const r of b.old.rects) {
        const x = (r.x + r.w * k - view.x) * view.zoom;
        canvas.drawLine(x, (r.y - view.y) * view.zoom, x, (r.y + r.h - view.y) * view.zoom, stroke);
      }
    }
    // each cursor follows its transaction, part by part, and then stays on the last
    const running = effects.filter((fx) => began - fx.start < Math.max(fx.plan.total, BUILD.sweepMs));
    const ended = running.length < effects.length;
    effects = running;
    if (ended) for (const c of cursors.values()) dress(c);
    for (const fx of effects) {
      const c = cursors.get(fx.who.id);
      const to = fx.points[aimed(fx.plan, began - fx.start)] ?? fx.point;
      if (c && to) c.to = to;
      assembling = true; // a wipe draws no part: it is the clock that keeps its frames coming
    }
    const dt = Math.min(32, lastPaint ? began - lastPaint : 0); // a canvas that sat idle did not sit gliding
    lastPaint = began;
    /** Puts a shown cursor where it is now on its way to where it is going. True while it is still on the way. */
    const place = (c: Cursor, to: Point, says: string): boolean => {
      c.at ??= to;
      if (c.at.x !== to.x || c.at.y !== to.y) c.at = still ? to : glide(c.at, to, dt);
      const x = Math.round((c.at.x - view.x) * view.zoom * 10) / 10;
      const y = Math.round((c.at.y - view.y) * view.zoom * 10) / 10;
      c.el.style.transform = `translate(${x}px, ${y}px)`;
      // where it is going is out of sight: its monogram waits at the nearest edge, under the toolbar's band
      const [tx, ty] = [(to.x - view.x) * view.zoom, (to.y - view.y) * view.zoom];
      const out = tx < 0 || ty < 0 || tx > size.w || ty > size.h;
      if (out || c.marker) {
        const m = markerOf(c, says);
        m.hidden = !out;
        const mx = Math.round(Math.min(size.w - MARKER.side, Math.max(MARKER.side, tx)));
        const my = Math.round(Math.min(size.h - MARKER.side, Math.max(MARKER.top, ty)));
        if (out) m.style.transform = `translate(${mx}px, ${my}px)`;
      }
      return c.at.x !== to.x || c.at.y !== to.y;
    };
    for (const c of peers.values())
      if (c.shown && c.to && place(c, c.to, "is out of view. Go there")) assembling = true;
    for (const c of cursors.values()) {
      if (!c.shown) continue;
      // with nowhere to be yet (it has only read so far), it waits a little under the middle of the view
      c.to ??= toPage(view, size.w / 2, size.h / 2 + 96);
      if (place(c, c.to, "is working out of view. Go there")) assembling = true;
      // what a call in flight names (a still's target, the layers being read): held in the corners of a viewfinder
      const looked = c.busy ? c.focus.flatMap((id) => rectOf(id) ?? []) : [];
      if (!looked.length || !stroke) continue;
      const r = union(looked);
      const [x0, y0] = [(r.x - view.x) * view.zoom - 4, (r.y - view.y) * view.zoom - 4];
      const [x1, y1] = [x0 + r.w * view.zoom + 8, y0 + r.h * view.zoom + 8];
      const arm = Math.min(14, (x1 - x0) / 3, (y1 - y0) / 3);
      stroke.setColor(color(agentTint(c.who.index).mark));
      stroke.setStrokeWidth(M.agentEditStrokeWidth);
      for (const [cx, cy, dx, dy] of [
        [x0, y0, 1, 1],
        [x1, y0, -1, 1],
        [x1, y1, -1, -1],
        [x0, y1, 1, -1],
      ] as const) {
        canvas.drawLine(cx, cy, cx + dx * arm, cy, stroke);
        canvas.drawLine(cx, cy, cx, cy + dy * arm, stroke);
      }
    }

    // the selection: yours, so ultramarine, with a halo that survives any artwork
    const toScreen = (p: Point): Point => ({ x: (p.x - view.x) * view.zoom, y: (p.y - view.y) * view.zoom });
    /** A box on the page, as it is turned, outlined on screen. `grow` pushes the line out, for the halo. */
    const trace = (quad: Quad, hex: string, width: number, grow = 0) => {
      if (!stroke) return;
      const points = quad.map(toScreen);
      const cx = ((points[0]?.x ?? 0) + (points[2]?.x ?? 0)) / 2;
      const cy = ((points[0]?.y ?? 0) + (points[2]?.y ?? 0)) / 2;
      const out = points.map((q) => {
        const far = Math.hypot(q.x - cx, q.y - cy) || 1;
        return { x: q.x + ((q.x - cx) / far) * grow, y: q.y + ((q.y - cy) / far) * grow };
      });
      stroke.setColor(color(hex));
      stroke.setStrokeWidth(width);
      stroke.setStrokeCap(ck.StrokeCap.Square); // so the four sides meet in a corner
      out.forEach((q, i) => {
        const to = out[(i + 1) % out.length] as Point;
        canvas.drawLine(q.x, q.y, to.x, to.y, stroke);
      });
      stroke.setStrokeCap(ck.StrokeCap.Butt);
    };
    // what the other people have selected: in each one's colour, outside the layer, under the person's own
    outlined.clear();
    for (const p of state.peers) {
      if (p.page !== page) continue;
      const items = itemsOf(p.selection as Id[], false);
      for (const it of items) trace(quadOf(it), peerColors(p.seat).line, M.agentEditStrokeWidth, 2.5);
      outlined.set(
        p.actor.id,
        items.map((it) => it.id),
      );
    }
    const picked = itemsOf(state.selection, false);
    const box = selectionQuad(itemsOf(state.selection, true));
    if (hover && !selected.has(hover) && !drag) {
      const it = itemsOf([hover], false)[0];
      if (it) trace(quadOf(it), c.selectionStroke, M.hoverStrokeWidth);
    }
    for (const it of picked) {
      if (picked.length === 1) trace(quadOf(it), c.selectionHalo, M.selectionHaloWidth, 1.8);
      trace(quadOf(it), c.selectionStroke, picked.length === 1 ? M.selectionStrokeWidth : 1);
    }
    probe.handles = [];
    if (box && state.tool === "move" && !editing) {
      if (picked.length > 1) {
        trace(box, c.selectionHalo, M.selectionHaloWidth, 1.8);
        trace(box, c.selectionStroke, M.selectionStrokeWidth);
      }
      const corners = box.map(toScreen);
      // while it is being moved the handles would only hide what is being lined up
      if (drag?.mode !== "move" && stroke) {
        const half = M.handleSize / 2;
        for (const h of handlesOf(box, view.zoom)) {
          const q = toScreen(h);
          probe.handles.push({ handle: h.handle, x: q.x, y: q.y });
          const r = ck.RRectXY(
            ck.XYWHRect(q.x - half, q.y - half, M.handleSize, M.handleSize),
            M.handleRadius,
            M.handleRadius,
          );
          fill.setColor(color(c.handleFill));
          canvas.drawRRect(r, fill);
          stroke.setColor(color(c.handleStroke));
          stroke.setStrokeWidth(M.handleStrokeWidth);
          canvas.drawRRect(r, stroke);
        }
      }
      // the size, or the angle while it is being turned, 8px under the selection
      const only = picked.length === 1 ? picked[0] : undefined;
      const measured = only ?? union(picked.map((i) => i.rect));
      const n = (v: number) => String(Math.round(v * 100) / 100);
      const text =
        drag?.mode === "rotate" && only ? `${n(only.rotation)}°` : `${n(measured.w)} × ${n(measured.h)}`;
      const p = label(text, c.measureText, 400, "Commit Mono");
      const w = p.getLongestLine() + 8;
      const xs = corners.map((q) => q.x);
      const x = (Math.min(...xs) + Math.max(...xs)) / 2 - w / 2;
      const y = Math.max(...corners.map((q) => q.y)) + 8;
      fill.setColor(color(c.measureFill));
      canvas.drawRRect(
        ck.RRectXY(ck.XYWHRect(x, y, w, M.measureLabelHeight), M.measureLabelRadius, M.measureLabelRadius),
        fill,
      );
      canvas.drawParagraph(p, x + 4, y);
    }
    // what the drag snapped to: a line through everything that lines up, with a tick where it ends
    probe.guides = drag ? guides.map((g) => ({ axis: g.axis, at: g.at })) : [];
    const crisp = (v: number) => Math.round(v) + 0.5; // a 1px line between two pixels is a 2px smear
    if (drag && stroke) {
      stroke.setColor(color(c.guideSnap));
      stroke.setStrokeWidth(M.guideWidth);
      const t = M.guideTick / 2;
      for (const g of guides) {
        const a = toScreen(g.axis === "x" ? { x: g.at, y: g.from } : { x: g.from, y: g.at });
        const b = toScreen(g.axis === "x" ? { x: g.at, y: g.to } : { x: g.to, y: g.at });
        canvas.drawLine(crisp(a.x), crisp(a.y), crisp(b.x), crisp(b.y), stroke);
        for (const q of [a, b])
          if (g.axis === "x") canvas.drawLine(crisp(q.x) - t, crisp(q.y), crisp(q.x) + t, crisp(q.y), stroke);
          else canvas.drawLine(crisp(q.x), crisp(q.y) - t, crisp(q.x), crisp(q.y) + t, stroke);
      }
    }
    // Alt: the gaps around the selection, to what faces it or to the frame it is in
    const gaps: Distance[] = alt && picked.length && drag?.mode !== "resize" ? gapsOf(picked) : [];
    probe.distances = gaps.map((g) => g.value);
    if (stroke)
      for (const g of gaps) {
        const a = toScreen(g.axis === "x" ? { x: g.from, y: g.at } : { x: g.at, y: g.from });
        const b = toScreen(g.axis === "x" ? { x: g.to, y: g.at } : { x: g.at, y: g.to });
        stroke.setColor(color(c.guideSnap));
        stroke.setStrokeWidth(M.guideWidth);
        canvas.drawLine(crisp(a.x), crisp(a.y), crisp(b.x), crisp(b.y), stroke);
        const p = label(String(Math.round(g.value * 100) / 100), c.measureText, 400, "Commit Mono");
        const w = p.getLongestLine() + 8;
        const x = (a.x + b.x) / 2 - w / 2;
        const y = (a.y + b.y) / 2 - M.measureLabelHeight / 2;
        fill.setColor(color(c.measureFill));
        canvas.drawRRect(
          ck.RRectXY(ck.XYWHRect(x, y, w, M.measureLabelHeight), M.measureLabelRadius, M.measureLabelRadius),
          fill,
        );
        canvas.drawParagraph(p, x + 4, y);
      }
    if (drag?.mode === "draw" && drag.moved && stroke) {
      // the outline of what is being drawn; the layer itself is already there, as a preview
      const [a, b] = [toScreen(drag.start), toScreen(drag.now)];
      stroke.setColor(color(c.selectionStroke));
      stroke.setStrokeWidth(1);
      if (drag.kind === "line") canvas.drawLine(a.x, a.y, b.x, b.y, stroke);
      else
        canvas.drawRect(
          ck.LTRBRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)),
          stroke,
        );
    }
    // the pen's anchors and the handles of the last one; or the points of the path being edited
    const points = pointsShown();
    probe.points = points.map((q) => ({ ...q.ref, x: q.at.x, y: q.at.y }));
    if (stroke)
      for (const q of points) {
        stroke.setColor(color(c.selectionStroke));
        stroke.setStrokeWidth(1);
        const anchor = q.ref.part === "anchor";
        if (!anchor) canvas.drawLine(q.anchor.x, q.anchor.y, q.at.x, q.at.y, stroke);
        const half = anchor ? M.handleSize / 2 : M.handleSize / 2 - 1;
        const r = ck.XYWHRect(q.at.x - half, q.at.y - half, half * 2, half * 2);
        fill.setColor(color(anchor ? c.handleFill : c.selectionStroke));
        if (anchor) canvas.drawRect(r, fill);
        else canvas.drawOval(r, fill);
        stroke.setColor(color(c.handleStroke));
        stroke.setStrokeWidth(M.handleStrokeWidth);
        if (anchor) canvas.drawRect(r, stroke);
      }
    // the text being typed: its selection and its caret, drawn here because the textarea that holds them is invisible
    probe.caret = null;
    const typing = typed();
    if (typing && stroke) {
      const { layer, paragraph: words, content } = typing;
      const [from, to] = textEdit.range();
      const z = view.zoom;
      const m = layer.transform;
      textEdit.place(
        {
          x: (layer.rect.x - view.x) * z,
          y: (layer.rect.y - view.y) * z,
          w: layer.rect.w * z,
          h: layer.rect.h * z,
        },
        typing.run.font,
        typing.run.size * z,
        typing.run.lineHeight,
      );
      canvas.save();
      // the layer's own box, turned as it is, in screen pixels
      canvas.concat([
        m[0] * z,
        m[2] * z,
        (m[4] - view.x) * z,
        m[1] * z,
        m[3] * z,
        (m[5] - view.y) * z,
        0,
        0,
        1,
      ]);
      if (to > from) {
        fill.setColor(color(alpha(c.selectionStroke as Hex, 0.28)));
        for (const r of words.getRectsForRange(from, to, ck.RectHeightStyle.Max, ck.RectWidthStyle.Tight))
          canvas.drawRect(r.rect, fill);
      }
      const at = caretOf(words, content, to === from ? from : textEdit.range()[1], typing.run, layer.size.w);
      stroke.setColor(color(c.selectionStroke));
      stroke.setStrokeWidth(M.selectionStrokeWidth / z);
      canvas.drawLine(at.x, at.y, at.x, at.y + at.h, stroke);
      canvas.restore();
      const top = toScreen(applyM(m, at));
      probe.caret = { x: top.x, y: top.y, h: at.h * z };
    }
    if (marquee) {
      const m = ck.LTRBRect(
        Math.min(marquee.x0, marquee.x1),
        Math.min(marquee.y0, marquee.y1),
        Math.max(marquee.x0, marquee.x1),
        Math.max(marquee.y0, marquee.y1),
      );
      wash(m, c.marqueeFill);
      outline(m, c.marqueeStroke, 1);
    }
    canvas.restore();
    surface.flush();
    // the pasteboard is cleared before anything is drawn and the corner is left bare, so it must read back
    if (gr && checks > 0 && !tops.size) {
      checks--;
      if (!shows(pasteboard)) return fallBack("its first frames did not reach the screen");
    }

    const done = performance.now();
    probe.paints.push(done - began);
    if (probe.paints.length > 600) probe.paints.shift();
    if (pending.length) {
      for (const at of pending) probe.latencies.push(Date.now() - at);
      pending = [];
    }
    if (moving || assembling) invalidate();
  }

  const fade = new ck.Paint();
  /**
   * A top-level layer while a transaction builds in on it: what was there, and each new part as far as it has
   * come. Under the boxes of what changed, the picture from before, until the wipe has passed.
   * shortcut: a part is drawn into a layer of its own to fade, so a blend mode inside it meets the page only
   * once the build-in has settled; blend the parts in place if that flicker is ever seen.
   */
  function drawBuild(canvas: Canvas, top: Top, b: Build, elapsed: number) {
    const now = () => {
      if (!b.parts.length) return canvas.drawPicture(top.picture);
      for (const part of b.parts) {
        const p = part.unit < 0 ? 1 : progress(b.fx.plan, part.unit, elapsed);
        if (p <= 0) continue;
        if (p >= 1) {
          canvas.drawPicture(part.picture);
          continue;
        }
        probe.assembled++;
        const { x, y, w, h } = part.bounds;
        fade.setAlphaf(Math.min(1, p * 1.6));
        canvas.saveLayer(fade, ck.XYWHRect(x, y, w, h));
        // a text is written from its first letter; a shape grows from its corner, as a drag would draw it
        if (part.kind === "text") canvas.clipRect(ck.XYWHRect(x, y, w * p, h), ck.ClipOp.Intersect, false);
        else if (part.kind === "shape") {
          const k = 0.9 + 0.1 * p;
          canvas.translate(part.rect.x * (1 - k), part.rect.y * (1 - k));
          canvas.scale(k, k);
        }
        canvas.drawPicture(part.picture);
        canvas.restore();
      }
    };
    const k = b.old && elapsed < BUILD.sweepMs ? easeOut(elapsed / BUILD.sweepMs) : 1;
    if (!b.old || k >= 1) return now();
    // left of the front the layer as it is now; right of it, as it was
    const waiting = b.old.rects.map((r) => ck.XYWHRect(r.x + r.w * k, r.y, r.w * (1 - k), r.h));
    canvas.save();
    for (const r of waiting) canvas.clipRect(r, ck.ClipOp.Difference, false);
    now();
    canvas.restore();
    for (const r of waiting) {
      canvas.save();
      canvas.clipRect(r, ck.ClipOp.Intersect, false);
      canvas.drawPicture(b.old.picture);
      canvas.restore();
    }
  }

  // --- the agents' cursors: elements over the canvas, so one that rests costs no frames ---------------------
  const POINTER =
    '<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M3 2 17 9.2l-6.3 1.7L8.2 17Z"/></svg>';
  const makeCursor = (who: Who, vars: Record<string, string>): Cursor => {
    if (!cursorLayer) {
      cursorLayer = document.createElement("div");
      cursorLayer.className = "ed-cursors";
      cursorLayer.setAttribute("aria-hidden", "true"); // the top bar says the same in words
      el.after(cursorLayer);
    }
    const node = document.createElement("div");
    node.className = "ed-cursor";
    node.innerHTML = `${POINTER}<span class="tag"><b></b><span class="said"></span></span>`;
    for (const [name, value] of Object.entries(vars)) node.style.setProperty(name, value);
    (node.querySelector("b") as HTMLElement).textContent = who.name;
    cursorLayer.append(node);
    const c: Cursor = {
      who,
      el: node,
      said: node.querySelector(".said") as HTMLElement,
      text: "",
      at: null,
      to: null,
      busy: false,
      seen: 0,
      focus: [],
      shown: false,
      listed: false,
      page: null,
      rect: null,
      marker: null,
    };
    return c;
  };
  const cursorOf = (who: Who): Cursor => {
    const c = cursors.get(who.id) ?? makeCursor(who, tintVars(who.index));
    cursors.set(who.id, c);
    return c;
  };
  /**
   * What a cursor says: what the daemon last told, the same words the top bar shows. A number is set in the
   * mono face. While its transaction builds in, it is busy.
   */
  const dress = (c: Cursor) => {
    if (c.said.textContent !== c.text)
      c.said.replaceChildren(
        ...pieces(c.text).map((piece) => {
          if (!piece.num) return piece.text;
          const part = document.createElement("span");
          part.className = "mono";
          part.textContent = piece.text;
          return part;
        }),
      );
    c.el.classList.toggle("is-busy", c.busy || effects.some((fx) => fx.who.id === c.who.id));
  };
  /** The marker for a cursor that is out of sight: its monogram at the nearest edge, a button that goes there. */
  const markerOf = (c: Cursor, says: string): HTMLButtonElement => {
    if (c.marker) return c.marker;
    if (!markerLayer) {
      markerLayer = document.createElement("div");
      markerLayer.className = "ed-markers";
      (cursorLayer ?? el).after(markerLayer);
    }
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ed-marker";
    b.hidden = true;
    // the monogram is for the eye; the name a screen reader says is the whole sentence
    const [mono, name] = [document.createElement("span"), document.createElement("span")];
    mono.setAttribute("aria-hidden", "true");
    mono.textContent = c.who.mono;
    name.className = "sr-only";
    name.textContent = `${c.who.name} ${says}`;
    b.append(mono, name);
    // the same colours as the cursor it stands for
    for (const prop of ["--tint-mark", "--tint-on"])
      b.style.setProperty(prop, c.el.style.getPropertyValue(prop));
    b.addEventListener("click", () => {
      const to = c.to;
      if (!to) return;
      el.focus(); // the marker goes as the place comes into sight: the focus is not left on nothing
      bring(c.rect ?? { x: to.x, y: to.y, w: 0, h: 0 });
    });
    markerLayer.append(b);
    c.marker = b;
    return b;
  };
  /**
   * Which cursors show: an agent with a call in flight, or one that did something a short while ago and has
   * not been waved aside since. A resting cursor stays to say where the agent is while it writes its next call.
   */
  const syncCursors = () => {
    const now = Date.now();
    let next = Number.POSITIVE_INFINITY;
    for (const c of cursors.values()) {
      const resting = c.seen > tookOver && now - c.seen < LINGER_MS;
      // only on the page it is working on: on another, the Pages list marks that page
      c.shown = (c.busy || resting) && (c.page === null || c.page === page);
      c.el.classList.toggle("is-shown", c.shown);
      dress(c);
      if (!c.shown) {
        c.at = null; // next time it appears where it is wanted, it does not fly in from where it left
        if (c.marker) c.marker.hidden = true;
      }
      if (resting && !c.busy) next = Math.min(next, c.seen + LINGER_MS - now);
    }
    clearTimeout(lingerTimer);
    if (next < Number.POSITIVE_INFINITY) lingerTimer = window.setTimeout(syncCursors, next + 20);
    invalidate();
  };
  const dropPeer = (id: string, c: Cursor) => {
    c.marker?.remove();
    c.el.remove();
    peers.delete(id);
  };
  /**
   * The other people's cursors: one shows while they are on this page with a pointer and have been heard of
   * lately. Unlike an agent's it does not step aside for this person.
   */
  const syncPeers = () => {
    const list = store.get().peers;
    const now = Date.now();
    let next = Number.POSITIVE_INFINITY;
    const here = new Set(list.map((p) => p.actor.id));
    for (const [id, c] of peers) if (!here.has(id)) dropPeer(id, c);
    const drawing = list.map((p) => {
      const id = p.actor.id;
      // a new seat, name or colour (the person picked another accent) is a new element: each is written in once
      let c = peers.get(id);
      const fill = peerColors(p.seat).fill;
      if (
        c &&
        (c.who.index !== p.seat ||
          c.who.name !== peerName(p.actor) ||
          c.el.style.getPropertyValue("--tint-mark") !== fill)
      ) {
        dropPeer(id, c);
        c = undefined;
      }
      c ??= makeCursor(
        { id, index: p.seat, name: peerName(p.actor), mono: peerMono(p.actor) },
        peerVars(p.seat),
      );
      c.el.classList.add("is-peer");
      peers.set(id, c);
      c.shown = cursorShown(p, page, now);
      c.el.classList.toggle("is-shown", c.shown);
      if (c.shown && p.pointer) {
        c.to = { x: p.pointer[0], y: p.pointer[1] };
        next = Math.min(next, p.at + PEER_FADE_MS - now);
      } else {
        c.at = null; // next time it appears where it is, it does not fly in from where it left
        if (c.marker) c.marker.hidden = true;
      }
      return [id, p.seat, c.shown && p.pointer, p.page === page && p.selection];
    });
    clearTimeout(fadeTimer);
    if (next < Number.POSITIVE_INFINITY) fadeTimer = window.setTimeout(syncPeers, next + 20);
    const drawn = JSON.stringify(drawing);
    if (drawn === peersDrawn) return;
    peersDrawn = drawn;
    invalidate();
  };
  /** The person is working on the canvas: the agents' resting cursors step out of their way. */
  const takeOver = () => {
    following = false; // and the view stays where they put it
    if (![...cursors.values()].some((c) => c.shown && !c.busy)) return;
    tookOver = Date.now();
    syncCursors();
  };

  function invalidate() {
    if (frame) return;
    frame = requestAnimationFrame((now) => {
      if (animation && !animation(now)) animation = null;
      if (playing) tick(now);
      applyDrag(); // one preview per frame, however often the pointer moved; it is painted in this frame
      frame = 0;
      paint();
      if (animation || playing) invalidate();
    });
  }
  const setView = (next: View) => {
    if (next.zoom !== view.zoom || next.x !== view.x || next.y !== view.y) {
      movingUntil = performance.now() + SETTLE_MS;
      settleSoon();
    }
    view = next;
    if (store.get().zoom !== view.zoom) store.set({ zoom: view.zoom });
    deps.onView();
    invalidate();
  };

  // --- zooming -----------------------------------------------------------------------------------------
  const SETTLE_MS = 120;
  const MAX_IMAGE_SIDE = 2048;
  let movingUntil = 0;
  let settleTimer = 0;
  const dropImage = (top: Top) => {
    top.image?.pixels.delete();
    delete top.image;
  };
  /**
   * Once the view has been still for a moment: draw sharp again, and keep each visible picture as pixels at
   * this scale, ready for the next zoom. A picture too big on screen is not kept; zoomed in that far only a
   * few are in view and drawing them directly is quick.
   */
  function settle() {
    const scale = view.zoom * dpr;
    const seen = visible(view, size.w, size.h);
    for (const top of tops.values()) {
      const w = Math.ceil(top.bounds.w * scale);
      const h = Math.ceil(top.bounds.h * scale);
      const wanted = intersects(top.bounds, seen) && w <= MAX_IMAGE_SIDE && h <= MAX_IMAGE_SIDE && surface;
      if (top.image && (!wanted || top.image.scale !== scale)) dropImage(top);
      if (!wanted || top.image || !surface) continue;
      const off = surface.makeSurface({
        width: w,
        height: h,
        colorType: ck.ColorType.RGBA_8888,
        alphaType: ck.AlphaType.Premul,
        colorSpace: ck.ColorSpace.SRGB,
      });
      if (!off) continue;
      const c = off.getCanvas();
      c.clear(ck.TRANSPARENT);
      c.scale(scale, scale);
      c.translate(-top.bounds.x, -top.bounds.y);
      c.drawPicture(top.picture);
      top.image = { pixels: off.makeImageSnapshot(), scale };
      off.delete();
    }
    probe.settled = true;
    invalidate();
  }
  const settleSoon = () => {
    probe.settled = false;
    clearTimeout(settleTimer);
    settleTimer = window.setTimeout(settle, SETTLE_MS + 10);
  };

  // --- view changes -----------------------------------------------------------------------------------
  const contentBounds = () => {
    const s = sceneNow();
    return union([...(s ? [{ x: 0, y: 0, w: s.w, h: s.h }] : []), ...[...tops.values()].map((t) => t.rect)]);
  };
  function fitNow(animate: boolean, bounds = contentBounds()) {
    fittedRect = bounds;
    // 52: the floating toolbar's band (12 above it, 40 of it), so a frame's name and agent label are never under it
    const target = fit(bounds, size.w, size.h, 64, 52);
    fitted = true;
    following = true;
    fittedTo = JSON.stringify(bounds);
    moveTo(target, animate);
  }
  /** The view goes to `target`: at once, or on a spring that any input can catch. */
  function moveTo(target: View, animate: boolean) {
    if (!animate || reducedMotion()) {
      animation = null;
      return setView(target);
    }
    // a spring from where the view is now, so it can be caught: any input replaces `animation`
    const from = view;
    let start = 0;
    animation = (now) => {
      start ||= now;
      const t = (now - start) / 1000;
      const k = t > 1.2 ? 1 : springValue(springs.canvas, t);
      // the spring passes its target before it rests: there the view is the fit itself, not a hair past it
      if (k >= 1) {
        setView(target);
        return false;
      }
      // zoom moves in ratios, so the spring acts on its logarithm
      const zoom = from.zoom * (target.zoom / from.zoom) ** k;
      const cx =
        from.x +
        size.w / from.zoom / 2 +
        (target.x + size.w / target.zoom / 2 - (from.x + size.w / from.zoom / 2)) * k;
      const cy =
        from.y +
        size.h / from.zoom / 2 +
        (target.y + size.h / target.zoom / 2 - (from.y + size.h / from.zoom / 2)) * k;
      setView({ x: cx - size.w / zoom / 2, y: cy - size.h / zoom / 2, zoom });
      return k < 1;
    };
    invalidate();
  }
  /**
   * Brings a box of the page into sight, where the person asked to see it: as it is if it is all in view, in
   * the middle at this zoom if it fits, else zoomed out to fit. From then on the view is theirs.
   */
  function bring(r: Rect) {
    const v = visible(view, size.w, size.h);
    if (r.x >= v.x && r.y >= v.y && r.x + r.w <= v.x + v.w && r.y + r.h <= v.y + v.h) return;
    following = false;
    const fits = r.w * view.zoom <= size.w - 128 && r.h * view.zoom <= size.h - 128;
    moveTo(
      fits
        ? { x: r.x + r.w / 2 - v.w / 2, y: r.y + r.h / 2 - v.h / 2, zoom: view.zoom }
        : fit(r, size.w, size.h, 64, 52),
      true,
    );
  }
  const zoomBy = (factor: number) => {
    animation = null;
    following = false;
    setView(zoomAt(view, factor, size.w / 2, size.h / 2));
  };

  // --- input ------------------------------------------------------------------------------------------
  const local = (e: { clientX: number; clientY: number }) => {
    const box = el.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    animation = null;
    following = false;
    const p = local(e);
    // a pinch arrives as a wheel with ctrlKey; its small deltas want a steeper curve than a mouse wheel's
    const next =
      e.ctrlKey || e.metaKey
        ? zoomAt(view, Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.01)), p.x, p.y)
        : pan(view, -e.deltaX, -e.deltaY);
    // a wheel that changes nothing (a pinch held against the zoom limit) paints nothing: each of those frames
    // would replay the whole page for the same picture
    if (next.zoom === view.zoom && next.x === view.x && next.y === view.y) return;
    setView(next);
  };
  /** A pointer that is down. Screen points are CSS pixels from the canvas's corner; page points are the document's. */
  let drag: {
    mode: "pan" | "marquee" | "move" | "resize" | "rotate" | "draw" | "text" | "camera" | "pen" | "point";
    /** The pointer doing it: another one that comes down meanwhile (a finger, a pen) is not this drag's. */
    pointer: number;
    /** Moving the stage's camera: which one, how, and where it was when the drag began. */
    camera?: { id: Id; how: "orbit" | "pan" | "dolly"; from: Pose };
    /** Where the pointer went down on screen (for a pan: where it last was). */
    x: number;
    y: number;
    start: Point;
    now: Point;
    /** Past the 3 px a click may wander. */
    moved: boolean;
    /** The pointer has moved since the last preview. */
    dirty: boolean;
    shift: boolean;
    trail: { x: number; y: number; t: number }[];
    /** What is being moved, resized or turned, as it was when the drag began. */
    items: Item[];
    handle: Handle;
    kind: CreateKind;
    parent: { id: Id; transform?: Mat2D };
    gesture: ClientGesture | null;
    /** A marquee with Shift adds to what was selected. */
    keep: Id[];
    /** Released without moving, on one of several selected layers: select just that one. */
    narrow: Id | null;
    /** Selecting text: the end of the selection that stays put. */
    anchor: number;
    /** Ctrl is held: nothing snaps. */
    free: boolean;
    /** What this drag may snap to, found when it first moves. */
    targets: Rect[] | null;
    /** Alt is held: a handle leaves its twin where it is. */
    alt: boolean;
    /** A path point being dragged, and the path as it was when the drag began. */
    point?: {
      id: Id;
      ref: PointRef;
      contours: Contour[];
      transform: Mat2D;
      x: number;
      y: number;
      turned: boolean;
    };
  } | null = null;
  /** The snap lines of the drag as it stands. */
  let guides: Guide[] = [];
  /** Alt is held: gaps are read out. */
  let alt = false;
  let space = false;
  let spaceUsed = false; // a drag happened while Space was down: it was a pan, not a tap

  const KIND_NAMES: Record<CreateKind | "path", string> = {
    path: "Path",
    frame: "Frame",
    rect: "Rectangle",
    ellipse: "Ellipse",
    line: "Line",
    text: "Text",
    image: "Image",
  };
  /** "Rectangle 3": the kind and one more than the highest number a layer of that name already has. */
  const newName = (kind: CreateKind | "path") => {
    let most = 0;
    for (const node of doc?.nodes.values() ?? []) {
      const m = node.id.startsWith("draft")
        ? null
        : new RegExp(`^${KIND_NAMES[kind]} (\\d+)$`).exec(node.name);
      if (m) most = Math.max(most, Number(m[1]));
    }
    return `${KIND_NAMES[kind]} ${most + 1}`;
  };
  const nameOf = (items: readonly Item[]) =>
    items.length === 1 ? (doc?.nodes.get((items[0] as Item).id)?.name ?? "layer") : `${items.length} layers`;
  const select = (ids: Id[]) => store.set({ selection: ids });
  const said = (r: { ok: boolean; message?: string }) => {
    if (!r.ok && r.message) api.onError(r.message);
  };
  /** One transaction by the person, from a key. */
  const act = (label: string, ops: Op[]) => {
    takeOver();
    if (ops.length) client.apply(label, ops).then(said);
  };

  /** The selected layers as a drag needs them. `outer`: leave out what is inside another selected layer. */
  function itemsOf(ids: readonly Id[], outer: boolean): Item[] {
    // in a scene a layer is taken hold of as it is shown: with its animated properties at their values now
    const d = doc && page && sceneNow() ? sampleScene(doc, page, time).doc : doc;
    if (!d) return [];
    return (outer ? outermost(d, ids) : ids).flatMap((id): Item | Item[] => {
      const own = layerById.get(id);
      // a layer inside an instance is read as the instance shows it; moving it writes an override
      if (own) {
        const from = id.includes("/") ? resolveDoc(d) : d;
        const it = itemOf(from, own);
        const path = it?.kind === "path" ? String(from.nodes.get(id)?.props.d ?? "") : null;
        return !it ? [] : path === null ? it : { ...it, contours: contoursOf(path) };
      }
      const node = d.nodes.get(id);
      const rect = rectOf(id);
      if (!node || !rect) return [];
      // shortcut: a group draws nothing itself, so it is moved as if nothing around it were turned; give
      // groups a layer (or carry the parent's transform here) when turned frames hold groups.
      const p = node.props as { x?: number; y?: number };
      return [
        {
          id,
          kind: node.kind,
          x: p.x ?? 0,
          y: p.y ?? 0,
          w: rect.w,
          h: rect.h,
          rotation: 0,
          transform: [1, 0, 0, 1, rect.x, rect.y] as const,
          rect,
        },
      ];
    });
  }
  const layersInView = () => {
    const seen = visible(view, size.w, size.h);
    return order.flatMap((id) => {
      const top = tops.get(id);
      return top && intersects(top.bounds, seen) ? top.layers : [];
    });
  };
  /** The layer under a screen point: a frame by its name above it, anything by its own shape. */
  const hitAt = (s: Point): { id: Id; label: boolean } | undefined => {
    const named = labelRects.find((r) => s.x >= r.x && s.x < r.x + r.w && s.y >= r.y && s.y < r.y + r.h);
    if (named) return { id: named.id, label: true };
    const p = toPage(view, s.x, s.y);
    const id = hit(layersInView(), p.x, p.y, 3 / view.zoom);
    return id ? { id, label: false } : undefined;
  };
  /** The frame a new layer drawn from this page point goes into, if there is one under it. */
  const frameAt = (p: Point): { id: Id; transform: Mat2D } | undefined => {
    const d = doc;
    if (!d) return undefined;
    const frames = layersInView().filter(
      (l) => !l.addr.includes("/") && d.nodes.get(l.source)?.kind === "frame",
    );
    const id = hit(frames, p.x, p.y, 0);
    const layer = id ? layerById.get(id) : undefined;
    return layer ? { id: layer.source, transform: layer.transform } : undefined;
  };
  const whole = (p: Point): Point => ({ x: Math.round(p.x), y: Math.round(p.y) });
  /**
   * The handle or turn zone of the selection under a screen point. The turn zone reaches outside the selection,
   * where at a low zoom the name of the next frame is: a name under the pointer is what is meant, not the turn.
   */
  const grabAt = (quad: Quad, s: Point) => {
    const grab = pickHandle(quad, toPage(view, s.x, s.y), view.zoom);
    return grab?.rotate && hitAt(s)?.label ? undefined : grab;
  };

  const onDown = (e: PointerEvent) => {
    // a panel field commits on blur; it must do that before this press changes the selection it was typed for
    const typing = document.activeElement;
    if (typing instanceof HTMLElement && !el.parentElement?.contains(typing)) typing.blur();
    if (e.button !== 0 && e.button !== 1) return;
    // a second pointer while one drags is ignored; the same one again means its release was never heard
    if (drag?.pointer === e.pointerId) cancelDrag();
    else if (drag) return;
    el.setPointerCapture(e.pointerId);
    animation = null; // a moving canvas is caught where it is
    const s = local(e);
    const p = toPage(view, s.x, s.y);
    const state = store.get();
    const base = {
      ...s,
      pointer: e.pointerId,
      start: p,
      now: p,
      moved: false,
      dirty: false,
      shift: e.shiftKey,
      trail: [{ ...s, t: e.timeStamp }],
      items: [],
      handle: "se" as Handle,
      kind: "rect" as CreateKind,
      parent: { id: page as Id },
      gesture: null,
      keep: [],
      narrow: null,
      anchor: 0,
      free: e.ctrlKey || e.metaKey,
      targets: null,
      alt: e.altKey,
    };
    // looking back at an earlier revision: the view moves, the document does not
    if (e.button === 1 || space || state.tool === "hand" || state.peek) {
      spaceUsed = space;
      following = false;
      el.style.cursor = "grabbing";
      drag = { ...base, mode: "pan" };
      return;
    }
    if (!doc || !page) return;
    takeOver(); // the person is working here
    const at = textAt(p);
    if (at !== null) {
      // in the text being typed: the caret goes there, and a drag selects
      const anchor = e.shiftKey ? textEdit.range()[0] : at;
      textEdit.setRange(anchor, at);
      drag = { ...base, mode: "text", anchor };
      return;
    }
    textEdit.stop(); // a press anywhere else ends the typing
    // with the camera selected, a drag on the scene moves the camera: turn, Shift to slide, Alt to go nearer
    const cam = state.selection.length === 1 ? doc.nodes.get(state.selection[0] as Id) : undefined;
    const sc = sceneNow();
    if (cam?.kind === "camera" && sc && p.x >= 0 && p.y >= 0 && p.x <= sc.w && p.y <= sc.h) {
      const posed = (sampleScene(doc, page, time).doc.nodes.get(cam.id) ?? cam).props;
      const from = { ...DEFAULTS.camera, ...posed } as unknown as { position: Vec3; lookAt: Vec3 };
      el.style.cursor = "grabbing";
      drag = {
        ...base,
        mode: "camera",
        camera: {
          id: cam.id,
          how: e.altKey ? "dolly" : e.shiftKey ? "pan" : "orbit",
          from: { position: from.position, lookAt: from.lookAt },
        },
      };
      return;
    }
    if (state.tool === "pen") {
      // on the first anchor of a path of two or more: closed, and done
      const first = pointAt(s);
      if (pen && pen.points.length > 1 && first?.ref.part === "anchor" && first.ref.i === 0)
        return finishPen(true);
      pen ??= { parent: frameAt(p) ?? { id: page }, points: [], gesture: client.gesture("Draw path") };
      const q = applyM(invertM(pen.parent.transform ?? IDENTITY), p);
      pen.points.push({ x: q.x, y: q.y });
      pen.gesture.preview(penOps(pen, false));
      // dragging from here pulls out the new anchor's handles
      drag = { ...base, mode: "pen", gesture: pen.gesture };
      return invalidate();
    }
    if (state.tool !== "move") {
      if (state.tool !== "image")
        drag = {
          ...base,
          mode: "draw",
          kind: state.tool,
          start: whole(p),
          parent: frameAt(p) ?? { id: page },
        };
      return;
    }
    const path = editedPath();
    const point = path && pointAt(s);
    if (path && point) {
      // taken hold of as it is shown, as itemsOf does
      const shown =
        doc && page && sceneNow() ? sampleScene(doc, page, time).doc.nodes.get(path.node.id) : undefined;
      const {
        x = 0,
        y = 0,
        rotation = 0,
      } = (shown ?? path.node).props as { x?: number; y?: number; rotation?: number };
      drag = {
        ...base,
        mode: "point",
        point: {
          id: path.node.id,
          ref: point.ref,
          contours: path.contours,
          transform: path.layer.transform,
          x,
          y,
          turned: rotation !== 0,
        },
      };
      return invalidate();
    }
    if (editing) {
      editing = null; // a press anywhere but on a point leaves point editing
      invalidate();
    }
    const chosen = itemsOf(state.selection, true);
    const quad = selectionQuad(chosen);
    const grab = quad && grabAt(quad, s);
    const sized = chosen.filter((i) => i.kind !== "group"); // a group has no size of its own to set
    if (grab && (grab.rotate || sized.length)) {
      drag = {
        ...base,
        mode: grab.rotate ? "rotate" : "resize",
        handle: grab.handle,
        items: grab.rotate ? chosen : sized,
      };
      return invalidate();
    }
    const under = hitAt(s);
    if (!under) {
      // empty canvas: a marquee; the selection goes at once unless Shift is adding to it
      if (!e.shiftKey && state.selection.length) select([]);
      drag = { ...base, mode: "marquee", keep: e.shiftKey ? state.selection : [] };
      return;
    }
    const { id } = under;
    if (e.shiftKey) {
      const now = state.selection;
      return select(now.includes(id) ? now.filter((x) => x !== id) : [...now, id]);
    }
    if (state.selection.includes(id)) {
      drag = { ...base, mode: "move", items: chosen, narrow: state.selection.length > 1 ? id : null };
      return;
    }
    select([id]); // on pointer-down, not on release
    const node = doc.nodes.get(id);
    // a screen is mostly its frame: dragging on one that holds layers selects them; its name moves it
    const holder =
      node?.kind === "frame" && node.parent === page && childrenOf(doc, id).length > 0 && !under.label;
    drag = holder ? { ...base, mode: "marquee" } : { ...base, mode: "move", items: itemsOf([id], true) };
  };

  const CURSORS: Record<Handle, string> = {
    nw: "nwse-resize",
    se: "nwse-resize",
    ne: "nesw-resize",
    sw: "nesw-resize",
    n: "ns-resize",
    s: "ns-resize",
    e: "ew-resize",
    w: "ew-resize",
  };
  /** No button is down: show what a press here would do. */
  const idle = (s: Point) => {
    const { tool, selection } = store.get();
    let cursor = "";
    let over: Id | null = null;
    if (tool === "hand" || space) cursor = "grab";
    else if (tool !== "move") cursor = "crosshair";
    else {
      const quad = selectionQuad(itemsOf(selection, true));
      const grab = quad && grabAt(quad, s);
      // shortcut: the resize cursors are not turned with a turned layer; draw our own when that confuses
      if (grab) cursor = grab.rotate ? "grab" : CURSORS[grab.handle];
      else over = hitAt(s)?.id ?? null;
    }
    el.style.cursor = cursor;
    if (over !== hover) {
      hover = over;
      invalidate();
    }
  };
  const onLeave = () => {
    if (!hover) return;
    hover = null;
    invalidate();
  };

  const onMove = (e: PointerEvent) => {
    const s = local(e);
    if (!drag) return idle(s);
    if (e.pointerId !== drag.pointer) return;
    if (drag.mode === "pan") {
      setView(pan(view, s.x - drag.x, s.y - drag.y)); // 1:1 with the pointer
      drag.x = s.x;
      drag.y = s.y;
      drag.trail.push({ ...s, t: e.timeStamp });
      if (drag.trail.length > 6) drag.trail.shift();
      return;
    }
    if (!drag.moved && Math.hypot(s.x - drag.x, s.y - drag.y) < motion.dragThreshold) return;
    drag.moved = true;
    if (drag.mode === "text") {
      const q = toPage(view, s.x, s.y);
      return textEdit.setRange(drag.anchor, textAt(q, true) ?? drag.anchor);
    }
    drag.shift = e.shiftKey;
    drag.free = e.ctrlKey || e.metaKey;
    drag.alt = e.altKey;
    if (drag.mode === "marquee") {
      marquee = { x0: drag.x, y0: drag.y, x1: s.x, y1: s.y };
      const found = inMarquee();
      select(drag.keep.length ? [...new Set([...drag.keep, ...found])] : found);
    } else {
      // the document is not touched here: the next frame previews wherever the pointer is by then
      drag.now = toPage(view, s.x, s.y);
      drag.dirty = true;
    }
    invalidate();
  };

  /** Shows the drag as it stands: the ops it would commit, applied as a preview. At most once a frame. */
  function applyDrag(d = drag) {
    if (!d?.dirty || !doc) return;
    d.dirty = false;
    const began = performance.now();
    let dx = Math.round(d.now.x - d.start.x);
    let dy = Math.round(d.now.y - d.start.y);
    const name = nameOf(d.items);
    let ops: Op[];
    let label: string;
    guides = [];
    const near = SNAP / view.zoom;
    if (!d.free) d.targets ??= snapTargets(d.items);
    const targets = d.free ? [] : (d.targets ?? []);
    const straight = d.items.every((i) => i.rotation === 0);
    if (d.mode === "move") {
      const lock = !d.shift ? null : Math.abs(dx) > Math.abs(dy) ? "y" : "x"; // Shift: along one axis
      if (lock === "y") dy = 0;
      else if (lock === "x") dx = 0;
      if (d.items.length) {
        const box = union(d.items.map((i) => i.rect));
        const s = snapMove({ ...box, x: box.x + dx, y: box.y + dy }, targets, near);
        if (lock !== "x") dx += s.dx;
        if (lock !== "y") dy += s.dy;
        guides = s.guides.filter((g) => g.axis !== lock);
      }
      ops = moveOps(d.items, dx, dy);
      label = `Move ${name}`;
    } else if (d.mode === "resize") {
      if (straight && !d.shift && d.items.length) {
        // the side or corner being dragged, where the pointer has taken it
        const box = union(d.items.map((i) => i.rect));
        const hx = d.handle.includes("w") ? -1 : d.handle.includes("e") ? 1 : 0;
        const hy = d.handle.startsWith("n") ? -1 : d.handle.startsWith("s") ? 1 : 0;
        const at = { x: (hx < 0 ? box.x : box.x + box.w) + dx, y: (hy < 0 ? box.y : box.y + box.h) + dy };
        const s = snapPoint(at, targets, near, { x: hx !== 0, y: hy !== 0 });
        dx += s.x - at.x;
        dy += s.y - at.y;
        guides = s.guides;
      }
      ops = resizeOps(d.items, d.handle, dx, dy, d.shift);
      label = `Resize ${name}`;
    } else if (d.mode === "rotate") {
      const box = union(d.items.map((i) => i.rect));
      const angle = (q: Point) =>
        (Math.atan2(q.y - (box.y + box.h / 2), q.x - (box.x + box.w / 2)) * 180) / Math.PI;
      const turned = angle(d.now) - angle(d.start);
      const only = d.items.length === 1 ? d.items[0] : undefined;
      // Shift lands on multiples of 15°
      const by = !d.shift
        ? Math.round(turned)
        : only
          ? snapAngle(only.rotation + turned) - only.rotation
          : snapAngle(turned);
      ops = rotateOps(d.items, by);
      label = `Rotate ${name}`;
    } else if (d.mode === "draw") {
      let to = whole(d.now);
      if (!d.shift) {
        const s = snapPoint(to, targets, near);
        to = { x: s.x, y: s.y };
        guides = s.guides;
      }
      if (d.shift && d.kind !== "line") {
        // a square or a circle
        const side = Math.max(Math.abs(to.x - d.start.x), Math.abs(to.y - d.start.y));
        to = {
          x: d.start.x + Math.sign(to.x - d.start.x || 1) * side,
          y: d.start.y + Math.sign(to.y - d.start.y || 1) * side,
        };
      }
      ops = [createOp(d.kind, d.parent, d.start, to, newName(d.kind), inkFor(d.kind, d.parent.id))];
      label = `Draw ${KIND_NAMES[d.kind].toLowerCase()}`;
    } else if (d.mode === "pen" && pen) {
      const last = pen.points.length - 1;
      const a = pen.points[last] as Anchor;
      pen.points[last] = smooth(a, applyM(invertM(pen.parent.transform ?? IDENTITY), d.now));
      ops = penOps(pen, false);
      label = "Draw path";
    } else if (d.mode === "point" && d.point) {
      const pt = d.point;
      const next = dragPoint(pt.contours, pt.ref, applyM(invertM(pt.transform), d.now), d.alt);
      const box = placed(next);
      // shortcut: a turned path keeps its box while its points move, as its turn is about the box's centre;
      // move the box with the turn undone when turned paths are edited often
      const props = pt.turned
        ? { d: toD(next) }
        : {
            d: box.d,
            x: Math.round((pt.x + box.x) * 100) / 100,
            y: Math.round((pt.y + box.y) * 100) / 100,
            w: box.w,
            h: box.h,
          };
      ops = [{ op: "set", id: pt.id, props }];
      label = "Edit path";
    } else if (d.mode === "camera" && d.camera) {
      const { id, how, from } = d.camera;
      const pose = orbit(from, how, (d.now.x - d.start.x) * view.zoom, (d.now.y - d.start.y) * view.zoom);
      ops = [{ op: "set", id, props: how === "pan" ? pose : { position: pose.position } }];
      label = "Move camera";
    } else return;
    d.gesture ??= client.gesture(label);
    d.gesture.preview(ops);
    probe.previews.push(performance.now() - began);
    if (probe.previews.length > 600) probe.previews.shift();
  }
  /** A new text reads on what it is drawn on (manip.ts textFill). */
  const inkFor = (kind: CreateKind, parent: Id) =>
    kind === "text" && doc ? { fills: textFill(doc, parent) } : {};
  type Drawn = { ok: boolean; refs?: Record<string, Id>; message?: string };
  /** What was drawn or placed becomes the selection, and the Move tool comes back unless another was picked since. */
  const drawn = (r: Drawn, tool: string) => {
    said(r);
    const id = r.refs?.$new;
    store.set({
      ...(store.get().tool === tool ? { tool: "move" } : {}),
      ...(r.ok && id ? { selection: [id] } : {}),
    });
  };
  /** A new text layer is typed into at once: its placeholder is selected, so the first key replaces it. */
  const drawnText = (r: Drawn, tool: string) => {
    drawn(r, tool);
    const id = r.refs?.$new;
    if (r.ok && id) api.editText(id, { all: true, fresh: true });
  };
  /** The answer to a draw, as the tool that drew it sees it once the daemon answers. */
  const after = (kind: CreateKind | "path") => {
    const tool = store.get().tool;
    return (r: Drawn) => (kind === "text" ? drawnText : drawn)(r, tool);
  };

  // --- the pen, and editing a path's points ----------------------------------------------------------
  const IDENTITY: Mat2D = [1, 0, 0, 1, 0, 0];
  /**
   * The path the pen is drawing: its anchors in its parent's own space, previewed through one gesture until
   * Enter, Escape or a click on its first anchor makes it one transaction.
   */
  let pen: { parent: { id: Id; transform?: Mat2D }; points: Anchor[]; gesture: ClientGesture } | null = null;
  /** The path whose anchors and handles are shown to be dragged (double-click or Enter on a path). */
  let editing: Id | null = null;
  const penOps = (p: NonNullable<typeof pen>, closed: boolean): Op[] => {
    const { d, ...box } = placed([{ points: p.points, closed }]);
    return [
      {
        op: "create",
        ref: "$new",
        kind: "path",
        name: newName("path"),
        at: { parent: p.parent.id },
        props: { ...box, d, strokes: [{ kind: "solid", color: "#D9D9D9" }], strokeWidth: 2 },
      },
    ];
  };
  const finishPen = (closed = false) => {
    const p = pen;
    if (!p) return;
    pen = null;
    if (p.points.length < 2) p.gesture.cancel();
    else {
      p.gesture.preview(penOps(p, closed));
      p.gesture.commit().then(after("path"));
    }
    invalidate();
  };
  /** A path's contours from its d, read by Skia as the renderer reads it; the last one is kept. */
  let parsed: { d: string; contours: Contour[] } | null = null;
  const contoursOf = (d: string): Contour[] => {
    if (parsed?.d !== d) {
      const path = ck.Path.MakeFromSVGString(d);
      parsed = { d, contours: fromCmds(path?.toCmds() ?? []) };
      path?.delete();
    }
    return parsed.contours;
  };
  /** The path being point-edited, as it is drawn now. */
  const editedPath = () => {
    const node = editing ? doc?.nodes.get(editing) : undefined;
    const layer = editing ? layerById.get(editing) : undefined;
    if (node?.kind !== "path" || !layer) return null;
    return { node, layer, contours: contoursOf(String(node.props.d ?? "")) };
  };
  /** The points to show and grab, on screen: every anchor, and the handles `shown` says. Handles first, so they win. */
  const screenPoints = (contours: readonly Contour[], m: Mat2D, shown: (c: number, i: number) => boolean) => {
    const out: { ref: PointRef; at: Point; anchor: Point }[] = [];
    for (const [ci, c] of contours.entries())
      for (const [i, a] of c.points.entries()) {
        const anchor = toScreen(applyM(m, a));
        if (shown(ci, i))
          for (const part of ["in", "out"] as const) {
            const h = a[part];
            if (h) out.push({ ref: { c: ci, i, part }, at: toScreen(applyM(m, h)), anchor });
          }
        out.push({ ref: { c: ci, i, part: "anchor" }, at: anchor, anchor });
      }
    return out;
  };
  const toScreen = (p: Point): Point => ({ x: (p.x - view.x) * view.zoom, y: (p.y - view.y) * view.zoom });
  const pointsShown = () => {
    if (pen) {
      const last = pen.points.length - 1;
      return screenPoints(
        [{ points: pen.points, closed: false }],
        pen.parent.transform ?? IDENTITY,
        (_, i) => i === last,
      );
    }
    const e = editedPath();
    return e ? screenPoints(e.contours, e.layer.transform, () => true) : [];
  };
  /** How near, in screen pixels, a press must be to a point to take it. */
  const POINT_REACH = 8;
  const pointAt = (s: Point) =>
    pointsShown().find((q) => Math.hypot(q.at.x - s.x, q.at.y - s.y) <= POINT_REACH);

  // --- typing ---------------------------------------------------------------------------------------
  const textEdit = createTextEdit(el.parentElement as HTMLElement, {
    client,
    changed: () => {
      const id = textEdit.id;
      if (id) {
        const [start, end] = textEdit.range();
        const was = store.get().textRange;
        const next = end > start ? { id, start, end } : null;
        if (next?.start !== was?.start || next?.end !== was?.end || next?.id !== was?.id)
          store.set({ textRange: next });
      }
      invalidate();
    },
    said: (r) => said(r),
    ended: () => el.focus({ preventScroll: true }),
  });
  let words: { key: string; paragraph: Paragraph } | null = null;
  /** The layer being typed into, with its words laid out as the renderer lays them out. Ends the typing if the layer is gone. */
  const typed = () => {
    const id = textEdit.id;
    if (!id) return null;
    const layer = layerById.get(id);
    const run = layer?.text;
    if (!layer || !run) {
      if (!doc?.nodes.has(id)) textEdit.stop();
      return null;
    }
    const key = JSON.stringify([
      run.content,
      run.font,
      run.size,
      run.weight,
      run.align,
      run.lineHeight,
      layer.size.w,
      run.runs,
    ]);
    if (words?.key !== key) {
      words?.paragraph.delete();
      words = { key, paragraph: renderer.paragraph(run, layer.size.w) };
    }
    return { layer, run, content: run.content, paragraph: words.paragraph };
  };
  /** Where the caret stands before character `i`, in the layer's own box. */
  const caretOf = (p: Paragraph, content: string, i: number, run: { align: string }, width: number) => {
    const style = [ck.RectHeightStyle.Max, ck.RectWidthStyle.Tight] as const;
    const before =
      i > 0 && content[i - 1] !== "\n" ? p.getRectsForRange(i - 1, i, ...style).at(-1) : undefined;
    if (before)
      return {
        x: before.rect[2] as number,
        y: before.rect[1] as number,
        h: (before.rect[3] as number) - (before.rect[1] as number),
      };
    const next =
      i < content.length && content[i] !== "\n" ? p.getRectsForRange(i, i + 1, ...style)[0] : undefined;
    if (next)
      return {
        x: next.rect[0] as number,
        y: next.rect[1] as number,
        h: (next.rect[3] as number) - (next.rect[1] as number),
      };
    // an empty line: where its text would begin
    const line = p.getLineMetrics().findLast((l) => l.startIndex <= i);
    const x = run.align === "center" ? width / 2 : run.align === "right" ? width : 0;
    return line
      ? { x, y: line.baseline - line.ascent, h: line.ascent + line.descent }
      : { x, y: 0, h: (typed()?.run.size ?? 16) * (typed()?.run.lineHeight ?? 1.3) };
  };
  /** The character position under a page point, if the point is on the text being typed. `far`: wherever the point is. */
  const textAt = (p: Point, far = false): number | null => {
    const t = typed();
    if (!t) return null;
    const q = applyM(invertM(t.layer.transform), p);
    const pad = 4 / view.zoom;
    const inside =
      q.x >= -pad &&
      q.x <= Math.max(t.layer.size.w, 8 / view.zoom) + pad &&
      q.y >= -pad &&
      q.y <= t.layer.size.h + pad;
    if (!inside && !far) return null;
    return t.content ? t.paragraph.getGlyphPositionAtCoordinate(q.x, q.y).pos : 0;
  };
  /** A press on the text being typed must not take the focus from the textarea. */
  const onMouseDown = (e: MouseEvent) => {
    const s = local(e);
    if (textEdit.id && textAt(toPage(view, s.x, s.y)) !== null) e.preventDefault();
  };
  const onDouble = (e: MouseEvent) => {
    const s = local(e);
    const id = store.get().tool === "move" ? hitAt(s)?.id : undefined;
    if (id && doc?.nodes.get(id)?.kind === "path") {
      editing = id; // its points, to drag
      select([id]);
      return invalidate();
    }
    // into an instance: the layer under the pointer, whose changes are overrides on this instance only
    const p = toPage(view, s.x, s.y);
    const deep = id && doc?.nodes.get(id)?.kind === "instance" ? hit(layersInView(), p.x, p.y, 0, true) : id;
    if (deep && deep !== id) return select([deep]);
    if (!id || !api.editText(id)) return;
    const at = textAt(toPage(view, s.x, s.y));
    if (at !== null) textEdit.setRange(at, at);
  };

  /**
   * What a drag of these layers may snap to: the layers beside them, the frames around them and the page's own
   * layers, where they are on screen. Not the whole page: on a big one that is thousands of lines for nothing.
   */
  const snapTargets = (items: readonly Item[]): Rect[] => {
    const d = doc;
    if (!d || !page) return [];
    const moving = new Set(items.map((i) => i.id));
    const parents = new Set<Id>([page]);
    const around = new Set<Id>();
    for (const it of items) {
      const parent = d.nodes.get(it.id)?.parent;
      if (parent) parents.add(parent); // its children are beside the moved layer
      for (let id = parent; id && id !== page; id = d.nodes.get(id)?.parent) around.add(id);
    }
    const within = (id: Id) => {
      for (let p = d.nodes.get(id)?.parent; p; p = d.nodes.get(p)?.parent) if (moving.has(p)) return true;
      return false;
    };
    return layersInView()
      .filter((l) => {
        const parent = d.nodes.get(l.source)?.parent;
        return (
          !l.addr.includes("/") &&
          !moving.has(l.source) &&
          !within(l.source) &&
          (around.has(l.source) || (!!parent && parents.has(parent)))
        );
      })
      .map((l) => l.rect);
  };
  /** The gaps around the selected layers: to what faces them among their neighbours, or to their frame. */
  const gapsOf = (items: readonly Item[]): Distance[] => {
    const d = doc;
    const first = items[0];
    if (!d || !first) return [];
    const parent = d.nodes.get(first.id)?.parent;
    const chosen = new Set(items.map((i) => i.id));
    const beside = parent
      ? childrenOf(d, parent).flatMap((n) => (chosen.has(n.id) ? [] : (rectOf(n.id) ?? [])))
      : [];
    return distances(
      union(items.map((i) => i.rect)),
      beside,
      (parent && layerById.get(parent)?.rect) || undefined,
    );
  };
  /** A key let go somewhere else is never heard here: Alt and Space do not stay held. */
  const onBlur = () => {
    if (alt) invalidate();
    alt = false;
    space = false;
  };
  /** Nor is a press let go while the window is away: the drag is put back, as when the browser takes the pointer. */
  const onAway = () => {
    onBlur();
    if (drag) cancelDrag();
  };

  const cancelDrag = () => {
    if (drag?.mode !== "pen") drag?.gesture?.cancel(); // the pen's gesture is the whole path's

    guides = [];
    drag = null;
    marquee = null;
    el.style.cursor = "";
    invalidate();
  };
  /** The browser took the pointer away (or Escape): nothing is committed. After a normal release `drag` is already null. */
  const onCancel = (e: PointerEvent) => {
    if (drag?.pointer === e.pointerId) cancelDrag();
  };

  /** What a marquee selects: the layers of one frame if it lies inside that frame, else the page's own layers. */
  const inMarquee = (): Id[] => {
    if (!marquee || !doc) return [];
    const a = toPage(view, Math.min(marquee.x0, marquee.x1), Math.min(marquee.y0, marquee.y1));
    const b = toPage(view, Math.max(marquee.x0, marquee.x1), Math.max(marquee.y0, marquee.y1));
    const box = { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
    const within = (r: Rect) =>
      box.x >= r.x && box.y >= r.y && box.x + box.w <= r.x + r.w && box.y + box.h <= r.y + r.h;
    const holder = order.findLast((id) => {
      const top = tops.get(id);
      return top?.frame && within(top.rect);
    });
    const candidates = holder ? childrenOf(doc, holder).map((n) => n.id) : order;
    return candidates.filter((id) => {
      const r = rectOf(id);
      return r && intersects(r, box);
    });
  };

  const onUp = (e: PointerEvent) => {
    const d = drag;
    if (d?.pointer !== e.pointerId) return;
    drag = null;
    guides = [];
    el.style.cursor = "";
    if (d.mode === "pan") {
      // carry the release velocity, decaying like a scroll; not under reduced motion
      const first = d.trail[0];
      const last = d.trail.at(-1);
      const dt = first && last ? last.t - first.t : 0;
      if (!first || !last || dt < 8 || e.timeStamp - last.t > 60 || reducedMotion()) return;
      let vx = (last.x - first.x) / dt;
      let vy = (last.y - first.y) / dt;
      let before = 0;
      animation = (now) => {
        const step = before ? Math.min(now - before, 50) : 16;
        before = now;
        setView(pan(view, vx * step, vy * step));
        const decay = motion.decelerationRate ** step;
        vx *= decay;
        vy *= decay;
        return Math.hypot(vx, vy) > 0.02;
      };
      return invalidate();
    }
    invalidate();
    if (d.mode === "text") return;
    if (d.mode === "pen") {
      // the anchor is placed; the path stays open for the next one
      if (d.moved) {
        d.now = toPage(view, local(e).x, local(e).y);
        d.dirty = true;
        applyDrag(d);
      }
      return;
    }
    if (d.mode === "marquee") {
      marquee = null;
      return;
    }
    if (!d.moved) {
      // a click: with a drawing tool, one of the usual size; on one of several selected layers, just that one
      if (d.mode === "draw")
        client
          .apply(`Draw ${KIND_NAMES[d.kind].toLowerCase()}`, [
            createOp(d.kind, d.parent, d.start, d.start, newName(d.kind), inkFor(d.kind, d.parent.id)),
          ])
          .then(after(d.kind));
      else if (d.narrow) select([d.narrow]);
      return;
    }
    const s = local(e);
    d.now = toPage(view, s.x, s.y);
    d.shift = e.shiftKey;
    d.dirty = true;
    applyDrag(d); // where the pointer was let go, not where the last frame saw it
    d.gesture?.commit().then(d.mode === "draw" ? after(d.kind) : said);
  };

  async function placeImage(file: File, at?: { clientX: number; clientY: number }) {
    if (!doc || !page) return;
    const tool = store.get().tool;
    try {
      const image = await deps.assets.upload(file);
      const s = at ? local(at) : { x: size.w / 2, y: size.h / 2 };
      const p = toPage(view, s.x, s.y);
      const scale = Math.min(1, 400 / image.w); // its own size, up to 400 wide
      const [w, h] = [Math.round(image.w * scale), Math.round(image.h * scale)];
      const corner = whole({ x: p.x - w / 2, y: p.y - h / 2 });
      const name = file.name.replace(/\.[^.]+$/, "").slice(0, 60) || "Image";
      const parent = (page && frameAt(p)) ?? { id: page };
      drawn(
        await client.apply("Place image", [
          createOp("image", parent, corner, corner, name, { asset: image.hash, w, h }),
        ]),
        tool,
      );
    } catch (err) {
      api.onError((err as Error).message);
    }
  }
  const onDragOver = (e: DragEvent) => {
    if (e.dataTransfer?.types.includes("Files")) e.preventDefault(); // say that a drop here does something
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    for (const file of e.dataTransfer?.files ?? []) if (file.type.startsWith("image/")) placeImage(file, e);
  };

  /** How near, in screen pixels, a dragged edge must come to another to land on it. */
  const SNAP = 6;
  const ARROWS: Record<string, readonly [number, number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  };
  /** The keyboard's way to everything the pointer does here (the table in docs/plans/m4, Task 9). */
  const onKey = (e: KeyboardEvent) => {
    if (e.key === " ") {
      // held, Space pans with the pointer; pressed and let go on a scene, it plays and pauses
      if (e.type === "keydown" && !e.repeat) spaceUsed = false;
      else if (e.type === "keyup" && space && !spaceUsed && sceneNow())
        store.set({ playing: !store.get().playing });
      space = e.type === "keydown";
    }
    if (e.key === "Alt") {
      alt = e.type === "keydown";
      e.preventDefault(); // or the browser's menu takes the focus on some platforms
      return invalidate();
    }
    if (e.type !== "keydown") return;
    const state = store.get();
    const d = doc;
    const mod = e.ctrlKey || e.metaKey;
    const chosen = itemsOf(state.selection, true);
    const arrow = ARROWS[e.key];
    const step = e.shiftKey ? 10 : 1;
    const name = nameOf(chosen);
    if (state.peek && !(arrow && !state.selection.length)) {
      if (e.key !== "Escape" && !pressed("back-to-now", e)) return;
      store.set({ peek: null });
    } else if (pen && !drag && (e.key === "Escape" || e.key === "Enter")) {
      finishPen(); // an open path, as it stands
    } else if (editing && e.key === "Escape") {
      editing = null;
      invalidate();
    } else if (e.key === "Escape") {
      if (drag) cancelDrag();
      else if (state.tool !== "move") store.set({ tool: "move" });
      else if (state.selection.length) {
        // out one level, then out of the selection altogether
        const first = state.selection[0] as Id;
        const parent = first.includes("/")
          ? (first.slice(0, first.lastIndexOf("/")) as Id)
          : d?.nodes.get(first)?.parent;
        select(parent && d?.nodes.get(parent)?.kind !== "page" ? [parent] : []);
      } else return; // nothing to leave
    } else if (arrow && chosen.length) {
      const sized = chosen.filter((i) => i.kind !== "group");
      if (e.altKey) {
        if (!arrow[0]) return;
        act(`Rotate ${name}`, rotateOps(chosen, arrow[0] * (e.shiftKey ? 15 : 1)));
      } else if (mod) act(`Resize ${name}`, resizeOps(sized, "se", arrow[0] * step, arrow[1] * step, false));
      else act(`Move ${name}`, moveOps(chosen, arrow[0] * step, arrow[1] * step));
    } else if (arrow && !mod && !e.altKey) {
      // nothing selected: the arrows move the view
      const far = e.shiftKey ? 256 : 64;
      animation = null;
      following = false;
      setView(pan(view, -arrow[0] * far, -arrow[1] * far));
    } else if (pressed("delete", e) && chosen.length) {
      act(
        `Delete ${name}`,
        // a layer inside an instance is its component's to delete; hide it there with an override instead
        chosen.flatMap((i): Op[] => (i.id.includes("/") ? [] : [{ op: "delete", id: i.id }])),
      );
    } else if (pressed("select-all", e) && d && page) {
      select(childrenOf(d, page).map((n) => n.id));
    } else if ((e.key === "PageDown" || e.key === "PageUp") && state.selection.length && d && !mod) {
      // the next layer beside the selected one, in the order the layers list shows. Not Tab: Tab must always
      // be free to leave the canvas, or the panels cannot be reached from the keyboard.
      const parent = d.nodes.get(state.selection[0] as Id)?.parent;
      const beside = parent ? childrenOf(d, parent) : [];
      const at = beside.findIndex((n) => n.id === state.selection[0]);
      const next = beside[(at + (e.key === "PageUp" ? -1 : 1) + beside.length) % beside.length];
      if (next) select([next.id]);
    } else if (e.key === "Enter" && d && page && !mod) {
      const tool = state.tool;
      const only = state.selection.length === 1 ? d.nodes.get(state.selection[0] as Id) : undefined;
      if (tool === "move" && only?.kind === "path") {
        editing = only.id; // Enter on a path: its points
        invalidate();
      } else if (tool !== "move" && tool !== "hand" && tool !== "image" && tool !== "pen") {
        // the drawing tool's layer, at the usual size, in the middle of what is on screen
        const middle = toPage(view, size.w / 2, size.h / 2);
        const at = whole({ x: middle.x - 50, y: middle.y - 50 });
        following = false;
        client
          .apply(`Draw ${KIND_NAMES[tool].toLowerCase()}`, [
            createOp(tool, frameAt(middle) ?? { id: page }, at, at, newName(tool)),
          ])
          .then(after(tool));
      } else if (state.selection.length === 1 && api.editText(state.selection[0] as Id, { all: true })) {
        // Enter on a text layer types into it
      } else {
        // into the selected frame, or onto the page's first layer when nothing is selected
        const inside = childrenOf(d, state.selection[0] ?? page)[0];
        if (!inside) return;
        select([inside.id]);
      }
    } else return;
    e.preventDefault();
  };

  el.addEventListener("wheel", onWheel, { passive: false, signal });
  el.addEventListener("pointerdown", onDown, { signal });
  el.addEventListener("pointermove", onMove, { signal });
  el.addEventListener("pointerup", onUp, { signal });
  el.addEventListener("pointercancel", onCancel, { signal });
  el.addEventListener("lostpointercapture", onCancel, { signal });
  el.addEventListener("pointerleave", onLeave, { signal });
  el.addEventListener("mousedown", onMouseDown, { signal });
  el.addEventListener("dblclick", onDouble, { signal });
  el.addEventListener("dragover", onDragOver, { signal });
  el.addEventListener("drop", onDrop, { signal });
  el.addEventListener("keydown", onKey, { signal });
  el.addEventListener("blur", onBlur, { signal });
  el.addEventListener("keyup", onKey, { signal });
  window.addEventListener("blur", onAway, { signal });
  document.addEventListener("visibilitychange", onAway, { signal });
  const observer = new ResizeObserver(resize);
  observer.observe(el);
  // news of other people is not the person's own change: it asks for a frame only if it changes what is drawn
  const offStore = store.subscribe(() => {
    if (store.get().peers === peersSeen) return invalidate();
    peersSeen = store.get().peers;
    syncPeers();
  });
  const offClock = store.subscribe(() => {
    syncClock();
    const { tool, selection } = store.get();
    if (pen && tool !== "pen") finishPen(); // another tool: the path is done
    if (editing && (tool !== "move" || selection.length !== 1 || selection[0] !== editing)) editing = null;
  });
  const unsubscribe = () => {
    offStore();
    offClock();
  };
  resize();

  const loaded = deps.assets.onLoad;
  deps.assets.onLoad = () => {
    if (doc && page) api.setDoc(doc, page); // an image arrived: record the pictures again, with it
  };
  /**
   * Starts the build-in of an agent's transaction on the top-level layers it reached, just recorded again:
   * its new layers in runs, in the order the page draws them, and the old picture of each layer it changed.
   */
  const buildIn = (
    who: Who,
    tx: AgentTx,
    stale: ReadonlySet<Id>,
    made: ReadonlySet<Id>,
    was: ReadonlyMap<Id, Rect[]>,
    kept: ReadonlyMap<Id, SkPicture | null>,
  ) => {
    const fresh = (l: ResolvedLayer) => made.has(l.addr.split("/")[0] as Id); // inside a new instance too
    const reached = order.flatMap((id) => (stale.has(id) ? (tops.get(id) ?? []) : []));
    const count = reached.reduce((n, top) => n + top.layers.filter(fresh).length, 0);
    const fx: Effect = { who, start: performance.now(), plan: schedule(count), points: [] };
    let seen = 0; // new layers so far: which unit the next is in
    for (const top of reached) {
      const parts: Part[] = [];
      let run: ResolvedLayer[] = [];
      let unit = -1;
      const close = () => {
        const [first] = run;
        if (!first) return;
        const rect = union(run.map((l) => l.rect));
        const bounds = covered(run, rect);
        const kind = unit < 0 || run.length > 1 ? "run" : first.kind === "text" ? "text" : "shape";
        parts.push({ picture: renderer.record(run, bounds), unit, rect, bounds, kind });
        if (unit >= 0) fx.points[unit] = corner((run.at(-1) ?? first).rect);
        run = [];
      };
      if (top.layers.some(fresh))
        for (const l of top.layers) {
          const u = fresh(l) ? Math.floor(seen++ / fx.plan.size) : -1;
          if (u !== unit) close();
          unit = u;
          run.push(l);
        }
      close();
      const picture = kept.get(top.id);
      const now = tx.ids.flatMap((id) =>
        topOf.get(id) === top.id && !made.has(id) ? (rectOf(id) ?? []) : [],
      );
      // a hair wider than the boxes: an edge drawn half outside its box is wiped with it
      const grown = [...(was.get(top.id) ?? []), ...now].map((r) => ({
        x: r.x - 2,
        y: r.y - 2,
        w: r.w + 4,
        h: r.h + 4,
      }));
      // shortcut: past a dozen changed layers on one top-level layer one wipe crosses them all; wipe each
      // when a transaction that restyles many layers at once should read layer by layer
      const rects = grown.length > 12 ? [union(grown)] : grown;
      if (picture && rects[0]) fx.point ??= { x: rects[0].x + rects[0].w, y: rects[0].y + rects[0].h / 2 };
      if (parts.length || picture)
        builds.set(top.id, { fx, parts, ...(picture ? { old: { picture, rects } } : {}) });
    }
    // a layer that was changed and is no longer on the page has nothing to be wiped over
    for (const [id, picture] of kept) if (!builds.get(id)?.old) picture?.delete();
    if (fx.plan.units || fx.point) effects.push(fx);
  };

  const api: CanvasView = {
    setDoc(next, nextPage, changed, by, from) {
      const samePage = page === nextPage && doc !== null;
      const before = doc;
      doc = next;
      page = nextPage;
      order = childrenOf(next, nextPage).map((n) => n.id);
      const stale = new Set<Id>();
      const animated = new Set<Id>();
      if (next.nodes.get(nextPage)?.kind === "scene")
        for (const track of tracksOf(next, nextPage)) {
          // a layer inside an instance is an address, not a node: the instance is the layer that changes
          const top = topAncestor(next, track.target.split("/")[0] as Id, nextPage);
          if (top) animated.add(top);
        }
      // a clip's picture changes with time though no block moves it
      for (const n of childrenOf(next, nextPage)) if (n.kind === "video") animated.add(n.id);
      if (!samePage || (!animated.size && next.nodes.get(nextPage)?.kind !== "scene")) {
        time = 0; // another page or scene starts from its beginning
        playing = false;
      }
      // a block is not in any layer, but changing one changes what its target looks like now
      const blocks = changed?.some((id) => (next.nodes.get(id) ?? before?.nodes.get(id))?.kind === "block");
      if (blocks) for (const id of [...moving, ...animated]) stale.add(id);
      moving = animated;
      // a variable or a component reaches layers that are not under it: what binds it, and its instances
      const shared = (d: Doc | null | undefined, id: Id) => {
        for (let n = d?.nodes.get(id); n; n = n.parent ? d?.nodes.get(n.parent) : undefined)
          if (n.kind === "variable" || n.props.component === true) return true;
        return false;
      };
      const wide = changed?.some((id) => shared(before, id) || shared(next, id));
      if (samePage && changed && before && !wide) {
        // only the top-level layers a transaction reached: where its nodes were, and where they are now
        for (const id of changed) {
          const was = topOf.get(id) ?? topAncestor(before, id, nextPage);
          const is = topAncestor(next, id, nextPage);
          if (was) stale.add(was);
          if (is) stale.add(is);
        }
      } else if (samePage && wide) for (const id of order) stale.add(id);
      else {
        for (const t of tops.values()) {
          dropImage(t);
          t.picture.delete();
        }
        tops = new Map();
        for (const id of order) stale.add(id);
        if (!samePage) fitted = false;
      }
      // a place on one page means nothing on another: each cursor is told where it is again (presence)
      if (!samePage) for (const c of cursors.values()) c.at = c.to = c.rect = null;
      const s = sceneNow();
      if (s && time > s.duration) time = s.duration; // the scene got shorter under the playhead
      // An agent's transaction on the page shown builds in. Not one that reaches everywhere (a variable), not
      // under reduced motion, and not in a tab nobody sees: there it is simply there.
      const shows = by && samePage && before && changed && !wide && !reducedMotion() && !document.hidden;
      const made = new Set<Id>();
      const was = new Map<Id, Rect[]>();
      const kept = new Map<Id, SkPicture | null>();
      if (shows)
        for (const id of by.tx.ids) {
          if (!before.nodes.has(id)) made.add(id);
          const top = before.nodes.has(id) ? topOf.get(id) : undefined;
          const rect = top && stale.has(top) ? rectOf(id) : undefined;
          if (!top || !rect) continue;
          was.set(top, [...(was.get(top) ?? []), rect]);
          kept.set(top, null);
        }
      rebuild(stale, kept);
      if (by && shows) buildIn(by.who, by.tx, stale, made, was, kept);
      if (by) {
        monos.set(by.who.index, by.who.mono);
        flashes.push({ ...by.tx, agent: by.who.index, start: performance.now(), ...(shows ? { made } : {}) });
        if (flashes.length > 12) flashes.shift();
        if (!by.replay) pending.push(by.tx.at);
        const c = cursorOf(by.who);
        // it goes to the last thing the transaction touched on this page; a build-in takes it there part by part
        const last = samePage ? by.tx.ids.findLast((id) => rectOf(id)) : undefined;
        if (last) {
          c.to = corner(rectOf(last) as Rect);
          c.rect = union(by.tx.ids.flatMap((id) => rectOf(id) ?? []));
        }
        // after a replay it rests a moment and goes: the agent is not there now
        c.seen = Math.max(c.seen, Date.now() - (by.replay ? LINGER_MS - REPLAY_REST_MS : 0));
        syncCursors();
      }
      syncClock();
      if (!samePage) for (const c of peers.values()) c.at = null;
      syncPeers();
      // the first content is fitted to the view, unless the person is the one putting it there. Nothing that an
      // agent or another person does moves it after that: where they work out of sight, a marker says so
      if (fitted || (tops.size && size.w > 1)) {
        const bounds = JSON.stringify(contentBounds());
        const move = viewAfter({
          fitted,
          following,
          from,
          // a document comes after `hello`, so the tab knows who it is; if not, every transaction is someone else's
          me: deps.client.you?.id ?? "",
          agent: !!by,
          samePage,
          grown: bounds !== fittedTo,
        });
        if (move === "first") fitNow(false);
        else if (move === "follow") fitNow(true);
        else if (move === "hold") {
          // taken as it is: a later change of the person's own is measured from here
          if (!fitted) following = false;
          fitted = true;
          fittedTo = bounds;
        }
      }
      settleSoon();
      invalidate();
    },
    presence(list) {
      const now = Date.now();
      const here = new Set(list.map((a) => a.id));
      for (const [id, c] of cursors)
        if (c.listed && !here.has(id)) {
          c.marker?.remove();
          c.el.remove(); // it has left
          cursors.delete(id);
        }
      for (const a of list) {
        const c = cursorOf(a);
        c.listed = true;
        c.busy = busy(a);
        c.seen = Math.max(c.seen, a.at);
        c.focus = a.tool !== null ? (a.ids as readonly Id[]) : [];
        c.text = doing(a, now);
        c.page = a.page;
        // it goes to what the call names, if that is on this page; else it stays where it last worked
        const looked = c.focus.flatMap((id) => rectOf(id) ?? []);
        if (looked.length) {
          c.rect = union(looked);
          c.to = { x: c.rect.x + c.rect.w / 2, y: c.rect.y + c.rect.h / 2 };
        }
        // and one with no place yet (this page has just been opened) is beside what it last touched here
        const near = c.to ? [] : a.near.flatMap((id) => rectOf(id as Id) ?? []);
        if (near.length) {
          c.rect = union(near);
          c.to = corner(near.at(-1) as Rect);
        }
      }
      syncCursors();
    },
    reveal(ids, close = false) {
      const rects = ids.flatMap((id) => rectOf(id) ?? []);
      if (!rects.length) return;
      if (!close) return bring(union(rects));
      following = false;
      moveTo(fit(union(rects), size.w, size.h, 64, 52, MAX_ZOOM), true);
    },
    visit({ viewport, pointer }) {
      if (!viewport && !pointer) return;
      following = false;
      fitted = true; // the page just opened for this is not then fitted over it
      if (viewport) {
        const [x, y, w, h] = viewport;
        return moveTo(fit({ x, y, w, h }, size.w, size.h, 0, 0, MAX_ZOOM), true);
      }
      const [px, py] = pointer as [number, number];
      const { zoom } = view;
      moveTo({ x: px - size.w / zoom / 2, y: py - size.h / zoom / 2, zoom }, true);
    },
    layerOf: (id) => layerById.get(id),
    items: (ids) => itemsOf(ids, true),
    editText(id, opts = {}) {
      const node = (id.includes("/") && doc ? resolveDoc(doc) : doc)?.nodes.get(id);
      if (node?.kind !== "text" || store.get().peek) return false;
      select([id]);
      const { content = "", runs } = node.props as { content?: string; runs?: Run[] };
      textEdit.start(id, node.name, content, { ...opts, ...(runs ? { runs } : {}) });
      return true;
    },
    placeImage,
    onError: () => {},
    onTime: () => {},
    viewport: () => visible(view, size.w, size.h),
    time: () => time,
    fit: (animate = true) => fitNow(animate),
    zoomBy,
    zoomTo(zoom) {
      zoomBy(zoom / view.zoom);
    },
    invalidate,
    probe,
    destroy() {
      listening.abort();
      deps.assets.onLoad = loaded;
      cancelAnimationFrame(frame);
      frame = -1; // nothing is drawn any more: invalidate waits for a frame that never comes
      clearTimeout(settleTimer);
      clearTimeout(stageRetry);
      clearTimeout(lingerTimer);
      clearTimeout(fadeTimer);
      for (const id of [...builds.keys()]) endBuild(id);
      fade.delete();
      cursorLayer?.remove();
      markerLayer?.remove();
      observer.disconnect();
      unsubscribe();
      textEdit.destroy();
      words?.paragraph.delete();
      for (const t of tops.values()) {
        dropImage(t);
        t.picture.delete();
      }
      labels.trim(0);
      stroke?.delete();
      fill.delete();
      stagePaint.delete();
      stageImage?.delete();
      surface?.delete();
      gr?.delete();
      soft?.remove();
    },
  };
  return api;
}
