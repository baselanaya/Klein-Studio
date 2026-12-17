import {
  childrenOf,
  type Doc,
  type Env,
  evaluate,
  type Id,
  type Rect,
  type ResolvedLayer,
} from "@klein/core";
import type { Renderer } from "@klein/render";
import {
  agentTint,
  alpha,
  type Hex,
  canvasMetrics as M,
  motion,
  springs,
  springValue,
  themes,
} from "@klein/tokens";
import type { Canvas, CanvasKit, Image, Paragraph, SkPicture, Surface } from "canvaskit-wasm";
import type { Store } from "./store.ts";
import { themeNow } from "./theme.ts";
import { fit, hit, intersects, pan, toPage, union, type View, visible, zoomAt } from "./view.ts";

/** One layer directly on the page: evaluated and recorded once, replayed every frame it is on screen. */
type Top = {
  id: Id;
  name: string;
  frame: boolean;
  layers: readonly ResolvedLayer[];
  rect: Rect;
  bounds: Rect;
  picture: SkPicture;
  /** The picture as pixels at one scale, drawn while a zoom is in progress. See `settle`. */
  image?: { pixels: Image; scale: number };
};
/** An agent's transaction, shown on what it touched: it holds, then fades. */
type Flash = { rev: number; ids: readonly Id[]; agent: number; label: string; start: number };

/** What tests and the performance overlay read. Numbers only; nothing here changes the editor. */
export type Probe = {
  /** "webgl: <renderer>" or "software". */
  gl: string;
  /** Milliseconds spent painting each of the last frames. */
  paints: number[];
  /** Milliseconds from a transaction's commit in the daemon to its frame being painted here. */
  latencies: number[];
  pictures: { total: number; drawn: number };
  layers: number;
  /** The layers drawn with an agent's highlight in the last frame. */
  highlighted: string[];
  /** The agent labels drawn in the last frame, in CSS pixels, and the top-level layer each sits above. */
  labels: { text: string; x: number; y: number; w: number; h: number; top: string }[];
  view: View;
  /** Where a layer is on screen, in CSS pixels from the canvas's top left. */
  screenRect(id: string): Rect | undefined;
};

export interface CanvasView {
  /** `changed`: the ids a transaction touched, so only their top-level layers are evaluated again. */
  setDoc(doc: Doc, page: Id, changed?: readonly Id[]): void;
  /** Shows an agent's transaction on the canvas. `at`: when the daemon committed it. */
  flash(
    tx: { rev: number; ids: readonly Id[]; label: string; at: number },
    agent: number,
    mono: string,
  ): void;
  layerOf(id: Id): ResolvedLayer | undefined;
  viewport(): Rect;
  fit(animate?: boolean): void;
  zoomBy(factor: number): void;
  zoomTo(zoom: number): void;
  invalidate(): void;
  readonly probe: Probe;
  destroy(): void;
}

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function createCanvas(
  el: HTMLCanvasElement,
  deps: { ck: CanvasKit; renderer: Renderer; env: Env; store: Store; onView(): void },
): CanvasView {
  const { ck, renderer, env, store } = deps;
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
  const flashes: Flash[] = [];
  const monos = new Map<number, string>();
  let pending: number[] = []; // commit times of transactions not painted yet
  let marquee: { x0: number; y0: number; x1: number; y1: number } | null = null;
  let frame = 0;
  let animation: ((now: number) => boolean) | null = null; // returns false when it has finished
  const probe: Probe = {
    gl: "software",
    paints: [],
    latencies: [],
    pictures: { total: 0, drawn: 0 },
    layers: 0,
    highlighted: [],
    labels: [],
    get view() {
      return view;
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
  const context = ck.GetWebGLContext(el, { antialias: 0, stencil: 8, alpha: 0 });
  const gr = context ? ck.MakeWebGLContext(context) : null;
  if (gr) {
    const gl = el.getContext("webgl2");
    const info = gl?.getExtension("WEBGL_debug_renderer_info");
    probe.gl = `webgl: ${(info && gl?.getParameter(info.UNMASKED_RENDERER_WEBGL)) || "unknown renderer"}`;
  }
  let surface: Surface | null = null;
  const resize = () => {
    const box = el.getBoundingClientRect();
    dpr = devicePixelRatio || 1;
    size = { w: Math.max(1, box.width), h: Math.max(1, box.height) };
    el.width = Math.round(size.w * dpr);
    el.height = Math.round(size.h * dpr);
    surface?.delete();
    surface = gr
      ? ck.MakeOnScreenGLSurface(gr, el.width, el.height, ck.ColorSpace.SRGB)
      : ck.MakeSWCanvasSurface(el);
    if (!fitted && tops.size) fitNow(false);
    paint(); // at once: a resized canvas is blank until it is drawn
  };

  // --- the document -----------------------------------------------------------------------------------
  /** Evaluates and records one top-level layer. Null if it is hidden or has nothing to draw. */
  const build = (id: Id): Top | null => {
    const node = doc?.nodes.get(id);
    if (!doc || !node) return null;
    let layers: readonly ResolvedLayer[];
    try {
      layers = evaluate(doc, id, 0, env, { inPlace: true }).layers;
    } catch {
      return null; // hidden
    }
    if (!layers.length) return null;
    // what the picture may cover: the layers and whatever spills out of them (shadows, blur, strokes)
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
    const rect = union(layers.map((l) => l.rect));
    const bounds = { x: rect.x - spill, y: rect.y - spill, w: rect.w + 2 * spill, h: rect.h + 2 * spill };
    const own = layers.find((l) => l.source === id)?.rect ?? rect;
    return {
      id,
      name: node.name,
      frame: node.kind === "frame",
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
        topOf.set(l.source, t.id);
        if (!layerById.has(l.source)) layerById.set(l.source, l);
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
  const labels = new Map<string, Paragraph>();
  const label = (text: string, hex: string, weight = 500): Paragraph => {
    const key = `${weight}|${hex}|${text}`;
    let p = labels.get(key);
    if (!p) {
      if (labels.size > 400) {
        for (const old of labels.values()) old.delete();
        labels.clear();
      }
      p = renderer.label(
        { content: text, font: "Hanken Grotesk", size: 11, weight, align: "left", lineHeight: 16 / 11 },
        hex,
      );
      labels.set(key, p);
    }
    return p;
  };

  function paint() {
    if (!surface) return;
    const began = performance.now();
    const theme = themeNow();
    const t = themes[theme];
    const c = t.canvas;
    const canvas: Canvas = surface.getCanvas();
    const state = store.get();
    canvas.clear(color(t.surface.canvas));

    // the document: only the pictures that meet what is on screen
    canvas.save();
    canvas.scale(dpr * view.zoom, dpr * view.zoom);
    canvas.translate(-view.x, -view.y);
    const seen = visible(view, size.w, size.h);
    const zooming = performance.now() < zoomingUntil;
    let drawn = 0;
    const shown: Top[] = [];
    for (const id of order) {
      const top = tops.get(id);
      if (!top || !intersects(top.bounds, seen)) continue;
      // mid-zoom every glyph and curve would be rasterised again at each new scale; stretched pixels cost nothing
      if (zooming && top.image) {
        const { pixels } = top.image;
        canvas.drawImageRectOptions(
          pixels,
          ck.XYWHRect(0, 0, pixels.width(), pixels.height()),
          ck.XYWHRect(top.bounds.x, top.bounds.y, top.bounds.w, top.bounds.h),
          ck.FilterMode.Linear,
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
    for (const top of shown) {
      const p = frameLabel(top);
      if (!p) continue;
      canvas.drawParagraph(
        p,
        (top.rect.x - view.x) * view.zoom,
        (top.rect.y - view.y) * view.zoom - M.frameLabelGap - 16,
      );
    }

    // what agents touched: a wash and an edge in the agent's tint, and one label per transaction
    const now = performance.now();
    const still = reducedMotion();
    let moving = false;
    probe.highlighted = [];
    probe.labels = [];
    const show = (f: Flash, strength: number, labelled: boolean) => {
      if (strength > 0) probe.highlighted.push(...f.ids);
      const tint = agentTint(f.agent, theme);
      // only the outermost layers a transaction touched: a card it made, not also every line inside the card
      const touched = new Set(f.ids);
      const inside = (id: Id) => {
        for (let n = doc?.nodes.get(id); n?.parent; n = doc?.nodes.get(n.parent))
          if (touched.has(n.parent)) return true;
        return false;
      };
      const rects = f.ids.flatMap((id) => (inside(id) ? [] : (rectOf(id) ?? [])));
      if (!rects.length) return;
      for (const r of rects) {
        const s = onScreen(r);
        wash(s, alpha(tint.mark as Hex, theme === "dark" ? 0.1 : 0.08), strength);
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

    // the selection: yours, so ultramarine, with a halo that survives any artwork
    for (const id of selected) {
      const r = rectOf(id);
      if (!r) continue;
      const s = onScreen(r);
      const [l = 0, t0 = 0, r1 = 0, b = 0] = s;
      const halo = M.selectionStrokeWidth / 2 + M.selectionHaloWidth / 2;
      outline(ck.LTRBRect(l - halo, t0 - halo, r1 + halo, b + halo), c.selectionHalo, M.selectionHaloWidth);
      outline(s, c.selectionStroke, M.selectionStrokeWidth);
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

    const done = performance.now();
    probe.paints.push(done - began);
    if (probe.paints.length > 600) probe.paints.shift();
    if (pending.length) {
      for (const at of pending) probe.latencies.push(Date.now() - at);
      pending = [];
    }
    if (moving) invalidate();
  }

  function invalidate() {
    if (frame) return;
    frame = requestAnimationFrame((now) => {
      frame = 0;
      if (animation && !animation(now)) animation = null;
      paint();
      if (animation) invalidate();
    });
  }
  const setView = (next: View) => {
    if (next.zoom !== view.zoom) {
      zoomingUntil = performance.now() + SETTLE_MS;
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
  let zoomingUntil = 0;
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
    invalidate();
  }
  const settleSoon = () => {
    clearTimeout(settleTimer);
    settleTimer = window.setTimeout(settle, SETTLE_MS + 10);
  };

  // --- view changes -----------------------------------------------------------------------------------
  const contentBounds = () => union([...tops.values()].map((t) => t.rect));
  function fitNow(animate: boolean) {
    const bounds = contentBounds();
    const target = fit(bounds, size.w, size.h, 64);
    fitted = true;
    following = true;
    fittedTo = JSON.stringify(bounds);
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
    if (e.ctrlKey || e.metaKey)
      setView(zoomAt(view, Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.01)), p.x, p.y));
    else setView(pan(view, -e.deltaX, -e.deltaY));
  };
  let drag: {
    mode: "pan" | "pick";
    x: number;
    y: number;
    moved: boolean;
    trail: { x: number; y: number; t: number }[];
  } | null = null;
  let space = false;
  const onDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return;
    el.setPointerCapture(e.pointerId);
    animation = null; // a moving canvas is caught where it is
    const p = local(e);
    const panning = e.button === 1 || space || store.get().tool === "hand";
    drag = { mode: panning ? "pan" : "pick", ...p, moved: false, trail: [{ ...p, t: e.timeStamp }] };
    if (panning) {
      following = false;
      el.style.cursor = "grabbing";
    }
  };
  const onMove = (e: PointerEvent) => {
    if (!drag) return;
    const p = local(e);
    if (drag.mode === "pan") {
      setView(pan(view, p.x - drag.x, p.y - drag.y)); // 1:1 with the pointer
      drag.x = p.x;
      drag.y = p.y;
      drag.trail.push({ ...p, t: e.timeStamp });
      if (drag.trail.length > 6) drag.trail.shift();
      return;
    }
    if (!drag.moved && Math.hypot(p.x - drag.x, p.y - drag.y) < motion.dragThreshold) return;
    drag.moved = true;
    marquee = { x0: drag.x, y0: drag.y, x1: p.x, y1: p.y };
    store.set({ selection: inMarquee() });
    invalidate();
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
    if (!drag) return;
    const d = drag;
    drag = null;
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
    if (d.moved) {
      marquee = null;
      return invalidate();
    }
    // a click: the topmost layer under it; Shift adds to or takes from the selection
    const p = toPage(view, d.x, d.y);
    const seen = visible(view, size.w, size.h);
    const layers = order.flatMap((id) => {
      const top = tops.get(id);
      return top && intersects(top.bounds, seen) ? top.layers : [];
    });
    const id = hit(layers, p.x, p.y);
    const now = store.get().selection;
    if (!id) store.set({ selection: e.shiftKey ? now : [] });
    else if (e.shiftKey)
      store.set({ selection: now.includes(id) ? now.filter((s) => s !== id) : [...now, id] });
    else store.set({ selection: [id] });
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === " ") space = e.type === "keydown";
    if (e.type !== "keydown" || e.ctrlKey || e.metaKey || e.altKey) return;
    const step = e.shiftKey ? 256 : 64;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [step, 0],
      ArrowRight: [-step, 0],
      ArrowUp: [0, step],
      ArrowDown: [0, -step],
    };
    const move = moves[e.key];
    if (move) {
      animation = null;
      following = false;
      setView(pan(view, ...move));
    } else if (e.key === "Escape") store.set({ selection: [] });
    else return;
    e.preventDefault();
  };

  el.addEventListener("wheel", onWheel, { passive: false });
  el.addEventListener("pointerdown", onDown);
  el.addEventListener("pointermove", onMove);
  el.addEventListener("pointerup", onUp);
  el.addEventListener("pointercancel", onUp);
  el.addEventListener("keydown", onKey);
  el.addEventListener("keyup", onKey);
  const observer = new ResizeObserver(resize);
  observer.observe(el);
  const scheme = matchMedia("(prefers-color-scheme: dark)");
  scheme.addEventListener("change", invalidate);
  const unsubscribe = store.subscribe(invalidate);
  resize();

  return {
    setDoc(next, nextPage, changed) {
      const samePage = page === nextPage && doc !== null;
      const before = doc;
      doc = next;
      page = nextPage;
      order = childrenOf(next, nextPage).map((n) => n.id);
      const stale = new Set<Id>();
      if (samePage && changed && before) {
        // only the top-level layers a transaction reached: where its nodes were, and where they are now
        for (const id of changed) {
          const was = topOf.get(id) ?? topAncestor(before, id, nextPage);
          const is = topAncestor(next, id, nextPage);
          if (was) stale.add(was);
          if (is) stale.add(is);
        }
      } else {
        for (const t of tops.values()) {
          dropImage(t);
          t.picture.delete();
        }
        tops = new Map();
        for (const id of order) stale.add(id);
        if (!samePage) fitted = false;
      }
      for (const id of stale) {
        const old = tops.get(id);
        if (old) dropImage(old);
        old?.picture.delete();
        tops.delete(id);
        const built = order.includes(id) ? build(id) : null;
        if (built) tops.set(id, built);
      }
      reindex();
      if (!fitted && tops.size && size.w > 1) fitNow(false);
      else if (following && fitted && JSON.stringify(contentBounds()) !== fittedTo) fitNow(true);
      settleSoon();
      invalidate();
    },
    flash(tx, agent, mono) {
      monos.set(agent, mono);
      flashes.push({ rev: tx.rev, ids: tx.ids, agent, label: tx.label, start: performance.now() });
      if (flashes.length > 12) flashes.shift();
      pending.push(tx.at);
      invalidate();
    },
    layerOf: (id) => layerById.get(id),
    viewport: () => visible(view, size.w, size.h),
    fit: (animate = true) => fitNow(animate),
    zoomBy,
    zoomTo(zoom) {
      zoomBy(zoom / view.zoom);
    },
    invalidate,
    probe,
    destroy() {
      cancelAnimationFrame(frame);
      clearTimeout(settleTimer);
      observer.disconnect();
      unsubscribe();
      scheme.removeEventListener("change", invalidate);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onUp);
      el.removeEventListener("keydown", onKey);
      el.removeEventListener("keyup", onKey);
      for (const t of tops.values()) {
        dropImage(t);
        t.picture.delete();
      }
      for (const p of labels.values()) p.delete();
      stroke?.delete();
      fill.delete();
      surface?.delete();
    },
  };
}
