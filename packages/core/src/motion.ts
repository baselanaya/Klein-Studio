/** Blocks: easing, interpolation and the sampler of architecture §4.5. Pure; nothing here knows about pixels. */
import { childrenOf } from "./index-derived.ts";
import { resolveDoc } from "./resolve.ts";
import { DEFAULTS, type Ease, PROPS, validateProps } from "./schema.ts";
import type { Doc, Id, Node } from "./types.ts";

export type { Ease };

/** x(s) = u solved by halving: x is monotone because x1 and x2 are within 0..1. */
function cubic([x1, y1, x2, y2]: readonly [number, number, number, number], u: number): number {
  const bez = (a: number, b: number, s: number) =>
    3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (bez(x1, x2, mid) < u) lo = mid;
    else hi = mid;
  }
  return bez(y1, y2, (lo + hi) / 2);
}

/** A unit step spring in closed form, so any `u` can be asked for without stepping through the ones before. */
function spring(bounce: number, u: number): number {
  const z = 1 - bounce;
  if (z >= 1) return 1 - (1 + 9.23 * u) * Math.exp(-9.23 * u);
  const zw = 6.908;
  const wd = (zw / z) * Math.sqrt(1 - z * z);
  return 1 - Math.exp(-zw * u) * (Math.cos(wd * u) + (zw / wd) * Math.sin(wd * u));
}

/** Progress for `u` in 0..1. 0 at 0 and exactly 1 at 1; a spring may pass 1 on the way. */
export function ease(e: Ease, u: number): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  if (e === "linear") return u;
  if ("cubic" in e) return cubic(e.cubic, u);
  return spring(e.spring.bounce, u) / spring(e.spring.bounce, 1);
}

const NO = Symbol("cannot be mixed");
const HEX = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
const byte = (v: number) =>
  Math.round(Math.min(1, Math.max(0, v)) * 255)
    .toString(16)
    .padStart(2, "0");
/** Red, green and blue in linear light, alpha as it is. */
function colour(a: string, b: string, e: number): string {
  const parts = (hex: string) =>
    [1, 3, 5, 7].map((i) => Number.parseInt(hex.slice(i, i + 2) || "ff", 16) / 255);
  const [p, q] = [parts(a), parts(b)];
  const at = (i: number) => {
    const [x, y] = [p[i] as number, q[i] as number];
    return i === 3 ? x + (y - x) * e : toSrgb(toLinear(x) + (toLinear(y) - toLinear(x)) * e);
  };
  return `#${[0, 1, 2, 3].map((i) => byte(at(i))).join("")}`.toUpperCase();
}
function blend(a: unknown, b: unknown, e: number, key?: string): unknown {
  if (typeof a === "number" && typeof b === "number") return a + (b - a) * e;
  // only a paint's or a shadow's colour is a colour: a text that reads "#FFFFFF" is words
  if (key === "color" && typeof a === "string" && typeof b === "string" && HEX.test(a) && HEX.test(b))
    return colour(a, b, e);
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return NO;
    const out = a.map((v, i) => blend(v, b[i], e));
    return out.includes(NO) ? NO : out;
  }
  if (typeof a === "object" && typeof b === "object" && a && b && !Array.isArray(a) && !Array.isArray(b)) {
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length || !keys.every((k) => Object.hasOwn(b, k))) return NO;
    const out = keys.map((k) => [k, blend((a as never)[k], (b as never)[k], e, k)]);
    return out.some(([, v]) => v === NO) ? NO : Object.fromEntries(out);
  }
  return a === b ? a : NO;
}
/**
 * Between `a` and `b` at progress `e`: numbers and vectors linearly, colours in linear light, lists of equal
 * length and kinds part by part. Whatever cannot be mixed (words, switches, unequal lists) is `b`.
 */
export function mix(a: unknown, b: unknown, e: number): unknown {
  if (e === 1) return b; // exactly: a + (b - a) is not always b
  const v = blend(a, b, e);
  return v === NO ? b : v;
}

type Vec3 = [number, number, number];
type Orbit = { around: Vec3; degrees?: number };
/** A block as the sampler needs it. `through` and `orbit` shape the way of a 3D point (one or neither). */
export type Span = {
  from?: unknown;
  to: unknown;
  t0: number;
  t1: number;
  ease: Ease;
  through?: readonly Vec3[];
  orbit?: Orbit;
};

const isVec3 = (v: unknown): v is Vec3 =>
  Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === "number");

/** Catmull-Rom through the points at progress e: it passes through each, and the ends are the first and last. */
function curve(points: readonly Vec3[], e: number): Vec3 {
  const n = points.length - 1;
  const u = Math.min(Math.max(e, 0), 1) * n;
  const i = Math.min(Math.floor(u), n - 1);
  const s = u - i;
  const [p1, p2] = [points[i] as Vec3, points[i + 1] as Vec3];
  const [p0, p3] = [points[i - 1] ?? p1, points[i + 2] ?? p2];
  return [0, 1, 2].map((k) => {
    const [a, b, c, d] = [p0[k], p1[k], p2[k], p3[k]] as [number, number, number, number];
    return (
      0.5 * (2 * b + (c - a) * s + (2 * a - 5 * b + 4 * c - d) * s * s + (3 * b - a - 3 * c + d) * s ** 3)
    );
  }) as Vec3;
}

/** Round `around` from a to b: the distance, the height angle and the turn about y each change evenly. */
function orbit({ around, degrees }: Orbit, a: Vec3, b: Vec3, e: number): Vec3 {
  const polar = (p: Vec3) => {
    const [x, y, z] = [p[0] - around[0], p[1] - around[1], p[2] - around[2]];
    const r = Math.hypot(x, y, z);
    return { r, yaw: Math.atan2(x, z), pitch: r ? Math.asin(y / r) : 0 };
  };
  const [p, q] = [polar(a), polar(b)];
  const turn =
    degrees !== undefined
      ? (degrees * Math.PI) / 180
      : ((((q.yaw - p.yaw + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI; // the short way
  const r = p.r + (q.r - p.r) * e;
  const yaw = p.yaw + turn * e;
  const pitch = p.pitch + (q.pitch - p.pitch) * e;
  return [
    around[0] + r * Math.cos(pitch) * Math.sin(yaw),
    around[1] + r * Math.sin(pitch),
    around[2] + r * Math.cos(pitch) * Math.cos(yaw),
  ];
}

/**
 * The value of one property at `t`, from its blocks sorted by (t0, order) and its rest value. `fits` says
 * whether a value is allowed for the property: a spring that overshoots past what is allowed stops at the end
 * values instead.
 */
export function valueAt(
  spans: readonly Span[],
  rest: unknown,
  t: number,
  fits: (v: unknown) => boolean = () => true,
): unknown {
  const at = (s: Span, start: unknown, time: number) => {
    const u = s.t1 > s.t0 ? (time - s.t0) / (s.t1 - s.t0) : 1;
    const e = ease(s.ease, u);
    if ((s.through || s.orbit) && isVec3(start) && isVec3(s.to)) {
      if (s.orbit) return e === 1 && s.orbit.degrees === undefined ? s.to : orbit(s.orbit, start, s.to, e);
      return curve([start, ...(s.through as Vec3[]), s.to], e);
    }
    const v = mix(start, s.to, e);
    return (e < 0 || e > 1) && !fits(v) ? mix(start, s.to, Math.min(1, Math.max(0, e))) : v;
  };
  const first = spans[0];
  if (!first || t < first.t0) return first?.from !== undefined ? first.from : rest;
  let prev = first;
  let start = first.from !== undefined ? first.from : rest;
  for (let i = 1; i < spans.length; i++) {
    const s = spans[i] as Span;
    if (s.t0 > t) break;
    start = s.from !== undefined ? s.from : at(prev, start, s.t0);
    prev = s;
  }
  return at(prev, start, t);
}

const read = (n: Node) => ({ ...DEFAULTS[n.kind], ...n.props }) as Record<string, unknown>;
const spanOf = (block: Node) => read(block) as unknown as Span & { target: Id; prop: string };

/** The frames the devices of a scene show: blocks may animate what is on them. */
function screensOf(nodes: ReadonlyMap<Id, Node>, scene: Id | null | undefined): Set<Id> {
  const shown = new Set<Id>();
  for (const n of nodes.values()) {
    if (n.kind !== "device" || typeof n.props.screen !== "string") continue;
    const stage = n.parent ? nodes.get(n.parent) : undefined;
    if (stage?.parent === scene) shown.add(n.props.screen as Id);
  }
  return shown;
}

/**
 * What is wrong with a block, if anything: it must animate a real property of a layer in its own scene, of a layer
 * inside an instance there (a NodeAddr, `instance/…/source`), or of a layer on a frame one of its devices shows.
 * `resolved` finds a NodeAddr when `nodes` are a document's own, before instances are expanded.
 */
export function blockIssues(
  nodes: ReadonlyMap<Id, Node>,
  block: Node,
  resolved: (addr: Id) => Node | undefined = () => undefined,
): { path: string; message: string }[] {
  const p = read(block);
  if (typeof p.target !== "string" || typeof p.prop !== "string" || p.to === undefined)
    return [{ path: "", message: "a block needs target, prop and to" }];
  const target = nodes.get(p.target as Id) ?? (p.target.includes("/") ? resolved(p.target as Id) : undefined);
  // where the target hangs: an address hangs where its outermost instance does
  const head = nodes.get(p.target.split("/")[0] as Id);
  const above = (inside: (n: Node) => boolean) => {
    for (let n = head; n; n = n.parent ? nodes.get(n.parent) : undefined) if (inside(n)) return true;
    return false;
  };
  const inside =
    above((n) => n.parent === block.parent) ||
    (() => {
      const screens = screensOf(nodes, block.parent);
      return screens.size > 0 && above((n) => screens.has(n.id));
    })();
  if (!target || !inside || target.kind === "block")
    return [
      {
        path: "target",
        message: `"${p.target}" is not a layer in this block's scene, nor on a frame its devices show`,
      },
    ];
  const issues: { path: string; message: string }[] = [];
  if (!Object.hasOwn(PROPS[target.kind].shape, p.prop))
    return [
      {
        path: "prop",
        message: `${target.kind} has no property "${p.prop}" (it has: ${Object.keys(PROPS[target.kind].shape).join(", ")})`,
      },
    ];
  if (p.from === undefined && read(target)[p.prop] === undefined)
    issues.push({
      path: "from",
      message: `${p.prop} is not set on "${p.target}": give from, where the block starts`,
    });
  for (const end of ["from", "to"] as const) {
    if (p[end] === undefined) continue;
    const r = validateProps(target.kind, { [p.prop]: p[end] });
    if (!r.ok)
      for (const i of r.issues)
        issues.push({ path: end + i.path.slice(p.prop.length), message: `${p.prop}: ${i.message}` });
  }
  if (p.through !== undefined && p.orbit !== undefined)
    issues.push({ path: "orbit", message: "a block takes through or orbit, not both" });
  for (const way of ["through", "orbit"] as const)
    if (p[way] !== undefined && !isVec3(p.to))
      issues.push({
        path: way,
        message: `${way} is for a 3D point such as position or lookAt; ${p.prop} is not one`,
      });
  if (!((p.t1 as number) > (p.t0 as number)))
    issues.push({ path: "t1", message: "a block ends after it starts: t1 must be more than t0" });
  return issues;
}

/** The blocks of one property of one layer, by t0 and then by order. */
export type Track = { target: Id; prop: string; blocks: readonly Node[] };
const tracks = new WeakMap<Doc, Map<Id, readonly Track[]>>();
/** A scene's blocks as tracks, in the order their first block appears. Blocks that are not valid are left out. */
export function tracksOf(doc: Doc, scene: Id): readonly Track[] {
  let known = tracks.get(doc);
  if (!known) {
    known = new Map();
    tracks.set(doc, known);
  }
  let list = known.get(scene);
  if (!list) {
    const by = new Map<string, { target: Id; prop: string; blocks: Node[] }>();
    for (const b of childrenOf(doc, scene)) {
      if (b.kind !== "block" || blockIssues(doc.nodes, b, (addr) => resolveDoc(doc).nodes.get(addr)).length)
        continue;
      const { target, prop } = spanOf(b);
      const key = `${target} ${prop}`;
      const track = by.get(key);
      if (track) track.blocks.push(b);
      else by.set(key, { target, prop, blocks: [b] });
    }
    for (const track of by.values()) track.blocks.sort((a, b) => spanOf(a).t0 - spanOf(b).t0); // stable: ties keep order
    list = [...by.values()];
    known.set(scene, list);
  }
  return list;
}

/** `screens`: layers outside the scene, on frames its devices show, as they are at `t`; empty when none move. */
export type Sampled = {
  doc: Doc;
  shift: ReadonlyMap<Id, { x: number; y: number }>;
  screens: ReadonlyMap<Id, Node>;
};
const last = new WeakMap<Doc, { scene: Id; t: number; out: Sampled }>();
/**
 * The scene's own subtree, without its blocks, with every animated property at its value at `t`. `shift` is
 * how far a block on x or y has moved a child of an auto-layout frame from its rest value: layout ignores
 * those two there, so `evaluate` moves the child afterwards.
 */
export function sampleScene(doc: Doc, scene: Id, t: number): Sampled {
  const kept = last.get(doc); // one scene is evaluated once per top-level layer at the same t
  if (kept && kept.scene === scene && kept.t === t) return kept.out;
  const nodes = new Map<Id, Node>();
  const stack = [doc.nodes.get(scene)];
  for (let n = stack.pop(); n; n = stack.pop()) {
    if (n.kind === "block") continue;
    nodes.set(n.id, n);
    stack.push(...childrenOf(doc, n.id));
  }
  const shift = new Map<Id, { x: number; y: number }>();
  const screens = new Map<Id, Node>();
  for (const { target, prop, blocks } of tracksOf(doc, scene)) {
    const outside = !nodes.has(target);
    const set = outside ? screens : nodes;
    const node = set.get(target) ?? doc.nodes.get(target);
    const before = doc.nodes.get(target);
    if (!node || !before) continue;
    const schema = PROPS[node.kind].shape[prop];
    const rest = read(before)[prop];
    const value = valueAt(blocks.map(spanOf), rest, t, (v) => !!schema?.safeParse(v).success);
    if (value === undefined) continue;
    set.set(target, { ...node, props: { ...node.props, [prop]: value } });
    const parent = before.parent ? doc.nodes.get(before.parent) : undefined;
    if ((prop === "x" || prop === "y") && parent?.kind === "frame" && read(parent).layout !== "none") {
      const s = shift.get(target) ?? { x: 0, y: 0 };
      shift.set(target, { ...s, [prop]: (value as number) - (rest as number) });
    }
  }
  const out = { doc: { ...doc, nodes }, shift, screens };
  last.set(doc, { scene, t, out });
  return out;
}

const MOTION_NAMES: Readonly<Record<string, string>> = {
  x: "Move",
  y: "Move",
  w: "Resize",
  h: "Resize",
  rotation: "Turn",
  fills: "Colour",
  strokes: "Colour",
  position: "Camera move",
  lookAt: "Camera aim",
  fov: "Zoom",
};
/** What a block is called when it is made without a name: its kind of motion, from its property and ends. */
export function blockName(p: { prop?: unknown; from?: unknown; to?: unknown }): string {
  const prop = String(p.prop ?? "");
  if (prop === "opacity") {
    const from = typeof p.from === "number" ? p.from : undefined;
    const to = typeof p.to === "number" ? p.to : 1;
    return (from === undefined ? to > 0 : to > from) ? "Fade in" : "Fade out";
  }
  return Object.hasOwn(MOTION_NAMES, prop) ? (MOTION_NAMES[prop] as string) : `Animate ${prop}`;
}
