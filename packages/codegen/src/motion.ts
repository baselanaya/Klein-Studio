/**
 * A scene's blocks as code (v1-product §13.3): one track of keyframes per animated property of each layer, written
 * as CSS @keyframes, as a Web Animations script, or as a React wrapper that plays them with WAAPI or Framer Motion.
 * Values come from core's valueAt at each boundary, so a block that takes over, a held end and a `from` that jumps
 * are as Klein plays them. A whole linear or cubic span keeps its curve; a spring, a span cut short by the next
 * block and every colour (Klein mixes colours in linear light, CSS in sRGB) are sampled.
 */
import {
  childrenOf,
  DEFAULTS,
  type Doc,
  type Ease,
  ease,
  type Id,
  type Node,
  PROPS,
  resolveDoc,
  tracksOf,
  valueAt,
} from "@klein/core";

export type MotionTarget = "css" | "waapi" | "framer-motion";
/** How a segment runs from its keyframe to the next. */
type Curve = { linear: true } | { cubic: readonly [number, number, number, number] } | { points: number[] };
type Keyframe = { offset: number; value: string | number; curve: Curve };
/** One property of one layer: `css` the property as CSS spells it, `key` as JavaScript does. */
export type Track = { addr: string; css: string; key: string; keyframes: Keyframe[] };
export type SceneMotion = { seconds: number; tracks: Track[] };

const LINEAR: Curve = { linear: true };
/** Points in a sampled curve: a spring's start is steep, and 1 px over a 1,000 px move needs this many. */
const SPRING_POINTS = 120;
/** Keyframes per second of a colour or a cut-short span, which are sampled as values. */
const PER_SECOND = 60;
const round = (v: number, d = 4) => Math.round(v * 10 ** d) / 10 ** d;
const px = (v: unknown) => (typeof v === "number" ? `${round(v, 3)}px` : undefined);
const colourOf = (v: unknown) => {
  const paints = v as { kind?: string; color?: string }[] | undefined;
  return Array.isArray(paints) && paints.length === 1 && paints[0]?.kind === "solid"
    ? paints[0].color
    : undefined;
};
/** The CSS property a Klein property is written to on a layer of this kind, and its value as CSS. */
const CSS: Record<
  string,
  (n: Node) => { css: string; key: string; value(v: unknown): string | number | undefined }
> = {
  x: () => ({ css: "left", key: "left", value: px }),
  y: () => ({ css: "top", key: "top", value: px }),
  w: () => ({ css: "width", key: "width", value: px }),
  h: () => ({ css: "height", key: "height", value: px }),
  radius: () => ({ css: "border-radius", key: "borderRadius", value: px }),
  opacity: () => ({
    css: "opacity",
    key: "opacity",
    value: (v) => (typeof v === "number" ? round(v) : undefined),
  }),
  rotation: () => ({
    css: "rotate",
    key: "rotate",
    value: (v) => (typeof v === "number" ? `${round(v, 3)}deg` : undefined),
  }),
  fills: (n) =>
    n.kind === "text"
      ? { css: "color", key: "color", value: colourOf }
      : { css: "background-color", key: "backgroundColor", value: colourOf },
};
/** Kinds whose fill is a CSS background (an ellipse is a rounded box); a path's or a line's is not. */
const BOXES = new Set(["frame", "rect", "ellipse", "text"]);

/**
 * The scene as a frame codegen can write: its size, its background as the fill, clipped, its layers as they are.
 * What a page cannot hold (blocks, sound, clips, the 3D stage) is left out; all but blocks are named in warnings.
 */
export function sceneAsFrame(doc: Doc, scene: Id, warn: (message: string) => void): Doc {
  const s = doc.nodes.get(scene) as Node;
  const p = { ...DEFAULTS.scene, ...s.props } as { w: number; h: number; background: string };
  const nodes = new Map(doc.nodes);
  nodes.set(scene, {
    ...s,
    kind: "frame",
    props: { w: p.w, h: p.h, clip: true, fills: [{ kind: "solid", color: p.background }] },
  });
  const drop = (n: Node) => {
    nodes.delete(n.id);
    for (const c of childrenOf(doc, n.id)) drop(c);
  };
  for (const n of childrenOf(doc, scene)) {
    if (n.kind === "block") drop(n);
    else if (n.kind === "audio" || n.kind === "video" || n.kind === "stage") {
      warn(
        n.kind === "stage"
          ? "the 3D stage (devices and camera) is not code: it is left out"
          : `the ${n.kind === "audio" ? "sound" : "clip"} "${n.name}" is left out: code carries no media`,
      );
      drop(n);
    }
  }
  return { ...doc, nodes };
}

/** Every layer under `id`, instances expanded (a layer inside one by its address). */
function within(laid: Doc, id: Id): Set<Id> {
  const inside = new Set<Id>();
  const stack = [...childrenOf(laid, id)];
  for (let n = stack.pop(); n; n = stack.pop()) {
    inside.add(n.id);
    stack.push(...childrenOf(laid, n.id));
  }
  return inside;
}

/**
 * The scene whose blocks move layers of `frame` itself, not a copy of it: a page's load motion. The first such
 * scene of the document; a frame no block moves has none.
 */
export function motionOf(doc: Doc, frame: Id): Id | undefined {
  const laid = resolveDoc(doc);
  const inside = within(laid, frame);
  return childrenOf(doc, doc.root).find(
    (s) => s.kind === "scene" && tracksOf(doc, s.id).some((t) => inside.has(t.target)),
  )?.id;
}

/**
 * A scene's blocks as tracks of keyframes over the scene's duration, one per layer and property. With `frame`,
 * the blocks that move that frame's layers (its load motion, motionOf); the scene's others are not its.
 */
export function sceneMotion(
  doc: Doc,
  scene: Id,
  warn: (message: string) => void,
  target: MotionTarget,
  frame?: Id,
): SceneMotion {
  const seconds = ({ ...DEFAULTS.scene, ...doc.nodes.get(scene)?.props } as { duration: number }).duration;
  // instances expanded: a block may move a layer inside one, which code finds by its address
  const laid = resolveDoc(doc);
  const inside = within(laid, frame ?? scene);
  const tracks: Track[] = [];
  for (const { target: addr, prop, blocks } of tracksOf(doc, scene)) {
    const node = laid.nodes.get(addr);
    const map = node && CSS[prop];
    if (frame && !inside.has(addr)) continue;
    if (!node || !inside.has(addr)) {
      warn(`a block on "${addr}" animates a layer outside the scene (a device's screen): it is left out`);
      continue;
    }
    if (!map || (prop === "fills" && !BOXES.has(node.kind))) {
      warn(
        `"${node.name}": ${prop} is not animated in code; only position, size, opacity, rotation, radius and a solid fill are`,
      );
      continue;
    }
    // a move on a layer its frame lays out is an offset from where the layout puts it, as Klein draws it
    const shifted = (prop === "x" || prop === "y") && !freeIn(laid, node);
    if (shifted && !inFlow(laid, node)) {
      warn(`"${node.name}": ${prop} is pinned to another edge; its move is left out`);
      continue;
    }
    const spans = blocks.map((b) => ({ ...DEFAULTS.block, ...b.props }) as unknown as Span);
    const rest = { ...DEFAULTS[node.kind], ...node.props }[prop];
    const { css, key, value } = shifted
      ? {
          css: `--klein-${prop}`,
          key: target === "framer-motion" ? prop : `--klein-${prop}`,
          value: (v: unknown) =>
            typeof v === "number"
              ? target === "framer-motion"
                ? round(v - (rest as number), 3)
                : `${round(v - (rest as number), 3)}px`
              : undefined,
        }
      : prop === "rotation" && target === "framer-motion"
        ? // Framer Motion turns with transform, which adds to the CSS rotate the layer already has
          {
            css: "rotate",
            key: "rotate",
            value: (v: unknown) => (typeof v === "number" ? round(v - (rest as number), 3) : undefined),
          }
        : map(node);
    const shape = PROPS[node.kind].shape[prop];
    const fits = (v: unknown) => !!shape?.safeParse(v).success;
    const keyframes = keyframesOf(spans, rest, seconds, fits, value, prop === "fills");
    if (keyframes) tracks.push({ addr, css, key, keyframes });
    else warn(`"${node.name}": a ${prop} value has no CSS form (a gradient, an image or "hug"); left out`);
  }
  return { seconds, tracks };
}

type Span = { from?: unknown; to: unknown; t0: number; t1: number; ease: Ease };

/** Whether an auto-layout frame places the layer: its x and y moves are offsets, written as a translate. */
function inFlow(doc: Doc, n: Node): boolean {
  const parent = n.parent ? doc.nodes.get(n.parent) : undefined;
  const layout = parent?.props.layout;
  return parent?.kind === "frame" && (layout === "row" || layout === "column") && n.props.absolute !== true;
}

/** x and y become left and top only on a layer placed by its own x and y against its parent's top left. */
function freeIn(doc: Doc, n: Node): boolean {
  const parent = n.parent ? doc.nodes.get(n.parent) : undefined;
  const layout = parent && (parent.props.layout ?? "none");
  const c = (n.props.constraints ?? {}) as { h?: string; v?: string };
  const placed = !parent || parent.kind !== "frame" || layout === "none" || n.props.absolute === true;
  return placed && (c.h ?? "left") === "left" && (c.v ?? "top") === "top";
}

function keyframesOf(
  spans: readonly Span[],
  rest: unknown,
  seconds: number,
  fits: (v: unknown) => boolean,
  css: (v: unknown) => string | number | undefined,
  sampled: boolean,
): Keyframe[] | undefined {
  const frames: Keyframe[] = [];
  let bad = false;
  const push = (t: number, v: unknown) => {
    const value = css(v);
    if (value === undefined) bad = true;
    const last = frames.at(-1);
    // a jump is two keyframes at one time; CSS keeps only one of two equal percentages, so the second is a hair later
    const offset = Math.max(Math.min(t / seconds, 1), last ? last.offset + 1e-6 : 0);
    frames.push({ offset, value: value ?? 0, curve: LINEAR });
  };
  const same = (a: unknown, b: unknown) => JSON.stringify(css(a)) === JSON.stringify(css(b));
  push(0, valueAt(spans, rest, 0, fits));
  let held = 0; // the time up to which the keyframes say the value
  for (const [i, s] of spans.entries()) {
    const upTo = spans.slice(0, i + 1);
    const a = Math.min(s.t0, seconds);
    const end = Math.min(spans[i + 1]?.t0 ?? seconds, seconds);
    const b = Math.min(s.t1, end);
    if (a >= seconds) break;
    const before = i ? valueAt(spans.slice(0, i), rest, a, fits) : valueAt(upTo, rest, a, fits);
    if (a > held) push(a, before);
    const start = valueAt(upTo, rest, a, fits);
    if (!same(start, before)) push(a, start);
    if (b > a) {
      const spring = typeof s.ease === "object" && "spring" in s.ease;
      if (b === s.t1 && !sampled && !spring) {
        (frames.at(-1) as Keyframe).curve =
          s.ease === "linear"
            ? LINEAR
            : { cubic: (s.ease as { cubic: [number, number, number, number] }).cubic };
        push(b, valueAt(upTo, rest, b, fits));
      } else if (b === s.t1 && !sampled) {
        // a whole spring: its curve, sampled, so the move between the ends stays one keyframe pair
        const e = s.ease as Ease;
        const n = SPRING_POINTS;
        (frames.at(-1) as Keyframe).curve = {
          points: Array.from({ length: n + 1 }, (_, k) => round(ease(e, k / n))),
        };
        push(b, valueAt(upTo, rest, b, fits));
      } else {
        const n = Math.max(2, Math.ceil((b - a) * PER_SECOND));
        for (let k = 1; k <= n; k++)
          push(a + ((b - a) * k) / n, valueAt(upTo, rest, a + ((b - a) * k) / n, fits));
      }
    }
    held = Math.max(held, b);
  }
  if (held < seconds) push(seconds, valueAt(spans, rest, seconds, fits));
  return bad ? undefined : frames;
}

const easingCss = (c: Curve) =>
  "linear" in c
    ? "linear"
    : "cubic" in c
      ? `cubic-bezier(${c.cubic.join(", ")})`
      : `linear(${c.points.join(", ")})`;
const name = (t: Track) => `k-${t.addr.replace(/[^A-Za-z0-9_-]/g, "-")}-${t.css}`;
const selector = (addr: string) => `[data-klein="${addr}"]`;

/** @keyframes per track and one `animation` per layer, played once over the scene and held at both ends. */
export function motionCss(m: SceneMotion): string {
  const out: string[] = [];
  const byLayer = new Map<string, string[]>();
  for (const t of m.tracks) {
    out.push(`@keyframes ${name(t)} {`);
    for (const k of t.keyframes)
      out.push(
        `  ${round(k.offset * 100, 4)}% { ${t.css}: ${k.value}; animation-timing-function: ${easingCss(k.curve)}; }`,
      );
    out.push("}");
    byLayer.set(t.addr, [...(byLayer.get(t.addr) ?? []), `${name(t)} ${m.seconds}s linear both`]);
  }
  const moved = new Set(m.tracks.filter((t) => t.css.startsWith("--klein-")).map((t) => t.addr));
  for (const [addr, list] of byLayer)
    out.push(`${selector(addr)} { animation: ${list.join(", ")};${moved.has(addr) ? ` ${SHIFT};` : ""} }`);
  return [...(moved.size ? SHIFT_PROPERTIES : []), ...out].join("\n");
}

/** A laid-out layer's move: two lengths that animate (registered, or a browser would jump), applied as translate. */
const SHIFT = "translate: var(--klein-x) var(--klein-y)";
const SHIFT_PROPERTIES = ["x", "y"].map(
  (a) => `@property --klein-${a} { syntax: "<length>"; inherits: false; initial-value: 0px; }`,
);
/** The same for a script: registers the two lengths once, and gives each moved element its translate. */
const shiftScript = (m: SceneMotion) =>
  m.tracks.some((t) => t.css.startsWith("--klein-"))
    ? `for (const a of ["x", "y"])
  try {
    CSS.registerProperty({ name: \`--klein-\${a}\`, syntax: "<length>", inherits: false, initialValue: "0px" });
  } catch {} // registered already
for (const { selector, keyframes } of MOTION)
  if (Object.keys(keyframes[0] ?? {}).some((k) => k.startsWith("--klein-")))
    for (const el of document.querySelectorAll(selector)) el.style.translate = "var(--klein-x) var(--klein-y)";
`
    : "";

/** The tracks as Web Animations keyframes: per keyframe its offset, easing and value. */
const waapi = (m: SceneMotion) =>
  m.tracks.map((t) => ({
    selector: selector(t.addr),
    keyframes: t.keyframes.map((k) => ({ offset: k.offset, easing: easingCss(k.curve), [t.key]: k.value })),
  }));

/** A script for the HTML export: the scene's motion, started when the page loads. */
export function motionScript(m: SceneMotion): string {
  return `// Klein motion: the scene's blocks as Web Animations, played once and held at both ends.
// document.getAnimations() lists them: pause() and currentTime seek, as with any animation.
const MOTION = ${JSON.stringify(waapi(m))};
${shiftScript(m)}for (const { selector, keyframes } of MOTION)
  document.querySelector(selector)?.animate(keyframes, { duration: ${Math.round(m.seconds * 1000)}, fill: "both" });
`;
}

/**
 * Motion.tsx: wraps the exported screen and plays its motion. `onReady` gets the running animations (Web
 * Animations, or Framer Motion's controls) to pause, seek or replay.
 */
export function motionReact(m: SceneMotion, target: "waapi" | "framer-motion"): string {
  if (target === "waapi")
    return `import { type ReactNode, useEffect, useRef } from "react";

/** The scene's blocks as Web Animations keyframes (Klein motion export). */
const MOTION: { selector: string; keyframes: Keyframe[] }[] = ${JSON.stringify(waapi(m), null, 2)};

/** Plays the scene's motion on what it wraps, once, held at both ends. onReady gets the animations. */
export function Motion({ children, onReady }: { children: ReactNode; onReady?: (animations: Animation[]) => void }) {
  const root = useRef<HTMLDivElement>(null);
  const ready = useRef(onReady); // the latest callback, so a new one each render does not restart the motion
  ready.current = onReady;
  useEffect(() => {${
    m.tracks.some((t) => t.css.startsWith("--klein-"))
      ? `
    // a laid-out layer's move: two registered lengths, so they animate, applied as its translate
    for (const a of ["x", "y"])
      try {
        CSS.registerProperty({ name: \`--klein-\${a}\`, syntax: "<length>", inherits: false, initialValue: "0px" });
      } catch {} // registered already`
      : ""
  }
    const animations = MOTION.flatMap(({ selector, keyframes }) => {
      const el = root.current?.querySelector<HTMLElement>(selector);
      if (el && Object.keys(keyframes[0] ?? {}).some((k) => k.startsWith("--klein-")))
        el.style.translate = "var(--klein-x) var(--klein-y)";
      return el ? [el.animate(keyframes, { duration: ${Math.round(m.seconds * 1000)}, fill: "both" })] : [];
    });
    ready.current?.(animations);
    return () => {
      for (const a of animations) a.cancel();
    };
  }, []);
  return (
    <div ref={root} style={{ display: "contents" }}>
      {children}
    </div>
  );
}
`;
  const tracks = m.tracks.map((t) => ({
    selector: selector(t.addr),
    key: t.key,
    values: t.keyframes.map((k) => k.value),
    times: t.keyframes.map((k) => round(k.offset, 6)),
    ease: t.keyframes
      .slice(0, -1)
      .map((k) => ("linear" in k.curve ? "linear" : "cubic" in k.curve ? k.curve.cubic : k.curve)),
  }));
  return `import { animate, type AnimationPlaybackControls, type Easing } from "framer-motion";
import { type ReactNode, useEffect, useRef } from "react";

type Ease = "linear" | readonly [number, number, number, number] | { points: readonly number[] };
/** The scene's blocks as Framer Motion keyframes (Klein motion export); a spring is Klein's own, sampled. */
const MOTION: { selector: string; key: string; values: (string | number)[]; times: number[]; ease: Ease[] }[] =
  ${JSON.stringify(tracks)};

/** A curve given as evenly spaced points, straight between them: Klein's spring as Framer Motion takes an easing. */
const sampled =
  (p: readonly number[]) =>
  (t: number): number => {
    const x = Math.min(Math.max(t, 0), 1) * (p.length - 1);
    const i = Math.min(Math.floor(x), p.length - 2);
    return (p[i] as number) + ((p[i + 1] as number) - (p[i] as number)) * (x - i);
  };
const easing = (e: Ease): Easing =>
  e === "linear" ? "linear" : "points" in e ? sampled(e.points) : (e as [number, number, number, number]);

/** Plays the scene's motion on what it wraps, once, held at both ends. onReady gets Framer Motion's controls. */
export function Motion({
  children,
  onReady,
}: {
  children: ReactNode;
  onReady?: (controls: AnimationPlaybackControls[]) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const ready = useRef(onReady); // the latest callback, so a new one each render does not restart the motion
  ready.current = onReady;
  useEffect(() => {
    const controls = MOTION.flatMap(({ selector, key, values, times, ease }) => {
      const el = root.current?.querySelector(selector);
      return el
        ? [animate(el, { [key]: values }, { duration: ${m.seconds}, times, ease: ease.map(easing) })]
        : [];
    });
    ready.current?.(controls);
    return () => {
      for (const c of controls) c.stop();
    };
  }, []);
  return (
    <div ref={root} style={{ display: "contents" }}>
      {children}
    </div>
  );
}
`;
}
