import { z } from "zod";
import type { Id, Kind, Node, TempRef } from "./types.ts";

const size = z.union([z.number().min(0), z.literal("hug"), z.literal("fill")]);
const color = z.string().regex(/^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, "expected #RRGGBB or #RRGGBBAA");
const gap = z.number().min(0);
const point = z.tuple([z.number(), z.number()]);
const stops = z.array(z.strictObject({ at: z.number().min(0).max(1), color })).min(2);
/** The only way a document names an asset: the SHA-256 of its bytes. Never a path. */
const asset = z.string().regex(/^[0-9a-f]{64}$/, "expected an asset hash: 64 lower-case hex characters");
const fit = z.enum(["cover", "contain", "stretch"]);
/** Gradient coordinates are in the unit box: 0..1 across the node. */
const paint = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("solid"), color }),
  z.strictObject({ kind: z.literal("linear"), from: point, to: point, stops }),
  z.strictObject({ kind: z.literal("radial"), center: point, radius: z.number().positive(), stops }),
  z.strictObject({ kind: z.literal("image"), asset, fit }),
]);
const paints = z.array(paint);
const shadow = z.strictObject({ x: z.number(), y: z.number(), blur: gap, color });
const unit = z.number().min(0).max(1);
/** A point or a turn in 3D: centimetres, or degrees about x, y and z. */
const vec3 = z.tuple([z.number(), z.number(), z.number()]);
/** How a block moves from its start to its end (architecture §4.5). */
const ease = z.union([
  z.literal("linear"),
  z.strictObject({ cubic: z.tuple([unit, z.number(), unit, z.number()]) }),
  z.strictObject({ spring: z.strictObject({ bounce: z.number().min(0).max(0.8) }) }),
]);
export type Ease = z.infer<typeof ease>;
export type Paint = z.infer<typeof paint>;
export type Shadow = z.infer<typeof shadow>;

const place = {
  x: z.number(),
  y: z.number(),
  rotation: z.number(),
  opacity: z.number().min(0).max(1),
  visible: z.boolean(),
};
const box = { ...place, w: size, h: size };
const id = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/, "expected a node id");
/** A property path a variable can be bound to: `radius`, `padding[1]`, `fills[0].color`. */
export const BIND_PATH = /^([a-z][A-Za-z]*)(?:\[(\d{1,3})\](\.color)?)?$/;
/**
 * Which variable each bound property takes its value from. The plain value stays, as the fallback. On an instance
 * (or an override of a node inside one) the map is merged per path over the component's: null drops one inherited
 * binding, and an empty map drops them all.
 */
const bind = z.record(
  z.string().regex(BIND_PATH, "expected a property path such as fills[0].color"),
  id.nullable(),
);
const look = { fills: paints, strokes: paints, strokeWidth: gap, shadows: z.array(shadow), blur: gap, bind };
const placeDefaults = { x: 0, y: 0, rotation: 0, opacity: 1, visible: true };
const shapeDefaults = {
  ...placeDefaults,
  w: 100,
  h: 100,
  fills: [],
  strokes: [],
  strokeWidth: 1,
  shadows: [],
  blur: 0,
};
const black: Paint[] = [{ kind: "solid", color: "#000000" }];

/** The one table of property names and types per kind. Every property is optional; defaults live in DEFAULTS. */
const frameShape = {
  ...box,
  ...look,
  radius: gap,
  clip: z.boolean(),
  layout: z.enum(["none", "row", "column"]),
  gap,
  padding: z.tuple([gap, gap, gap, gap]), // top, right, bottom, left
  mainAlign: z.enum(["start", "center", "end", "space-between"]),
  crossAlign: z.enum(["start", "center", "end"]), // a child stretches by having size "fill"
};
const table = {
  document: z.strictObject({}),
  page: z.strictObject({}),
  frame: z.strictObject({ ...frameShape, component: z.boolean() }).partial(),
  // shows a component; a property it does not set is the component's. Overrides are "o:<path>:<prop>" keys.
  instance: z.strictObject({ ...frameShape, component: id }).partial(),
  variable: z.strictObject({ value: z.union([color, z.number()]) }).partial(),
  rect: z.strictObject({ ...box, ...look, radius: gap }).partial(),
  ellipse: z.strictObject({ ...box, ...look }).partial(),
  line: z.strictObject({ ...box, ...look }).partial(), // drawn along the top edge of its box
  path: z
    .strictObject({
      ...box,
      ...look,
      // SVG path data in the node's own coordinates; only ever parsed as path data
      d: z
        .string()
        .max(100_000)
        .regex(/^[MmLlHhVvCcSsQqTtAaZz0-9eE+\-.,\s]*$/, "expected SVG path data"),
    })
    .partial(),
  image: z.strictObject({ ...box, ...look, radius: gap, asset, fit }).partial(),
  text: z
    .strictObject({
      ...box,
      fills: paints,
      bind,
      content: z.string(),
      size: z.number().positive(),
      weight: z.number().min(100).max(900),
      font: z.string(),
      align: z.enum(["left", "center", "right"]),
      lineHeight: z.number().positive(), // a multiple of size
    })
    .partial(),
  group: z.strictObject(place).partial(), // no size of its own: it reaches around its children
  scene: z
    .strictObject({
      w: z.number().positive(),
      h: z.number().positive(),
      duration: z.number().positive().max(3600), // seconds
      fps: z.number().int().min(1).max(240),
      background: color,
    })
    .partial(),
  // `from` and `to` are checked against the target's own property when the block is written (motion.ts)
  block: z
    .strictObject({
      target: z.string(),
      prop: z.string(),
      from: z.unknown(),
      to: z.unknown(),
      t0: z.number().min(0),
      t1: z.number().min(0),
      ease,
    })
    .partial(),
  // 3D (architecture §4.1): world units are centimetres, angles degrees. Shown with three.js in a browser.
  stage: z
    .strictObject({
      environment: z.enum(["studio", "soft", "night"]),
      floor: z.number(), // the height of the floor that catches the shadow
      shadow: unit,
      bloom: z.number().min(0).max(3),
    })
    .partial(),
  camera: z
    .strictObject({
      position: vec3,
      lookAt: vec3,
      fov: z.number().min(10).max(100), // vertical, degrees
      focus: z.number().min(0), // the sharp distance; 0 is the distance to lookAt
      aperture: unit, // 0 is everything sharp
    })
    .partial(),
  device: z
    .strictObject({
      model: z.enum(["phone", "tablet", "laptop"]),
      // a bought model from assets/devices (docs/devices.md); the procedural model stands in where it is missing
      asset: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, "expected a model id: a-z, 0-9 and -"),
      screen: z.string(), // the frame shown on the screen; checked when written (stage.ts)
      position: vec3,
      rotation: vec3,
      finish: z.enum(["graphite", "silver", "sand"]),
    })
    .partial(),
} satisfies { readonly [K in Kind]: z.ZodObject };
export const PROPS: { readonly [K in Kind]: z.ZodObject } = table;

export type Size = z.infer<typeof size>;
type NotDesign = "scene" | "block" | "stage" | "camera" | "device" | "instance" | "variable";
/** Every property of every kind with its type, for reading a node's props over its defaults. A kind that lacks a property reads undefined. */
type Set<T> = { [P in keyof T]-?: Exclude<T[P], undefined> };
export type AnyProps = {
  [K in Exclude<Kind, NotDesign>]: (p: Set<z.infer<(typeof table)[K]>>) => void;
}[Exclude<Kind, NotDesign>] extends (p: infer P) => void
  ? P
  : never;

export const DEFAULTS: { readonly [K in Kind]: Readonly<Record<string, unknown>> } = {
  document: {},
  page: {},
  frame: {
    ...shapeDefaults,
    component: false,
    radius: 0,
    clip: false,
    layout: "none",
    gap: 0,
    padding: [0, 0, 0, 0],
    mainAlign: "start",
    crossAlign: "start",
  },
  rect: { ...shapeDefaults, radius: 0 },
  ellipse: shapeDefaults,
  line: { ...shapeDefaults, h: 0, strokes: black },
  path: { ...shapeDefaults, d: "" },
  image: { ...shapeDefaults, radius: 0, fit: "cover" }, // no asset until one is set
  text: {
    ...placeDefaults,
    w: "hug",
    h: "hug",
    fills: black,
    content: "",
    size: 16,
    weight: 400,
    font: "Hanken Grotesk",
    align: "left",
    lineHeight: 1.3,
  },
  group: placeDefaults,
  instance: {}, // what it does not set comes from its component
  variable: {},
  scene: { w: 1920, h: 1080, duration: 5, fps: 60, background: "#FFFFFF" },
  block: { t0: 0, t1: 0.5, ease: "linear" },
  stage: { environment: "studio", floor: -10, shadow: 0.45, bloom: 0.2 },
  camera: { position: [0, 4, 60], lookAt: [0, 0, 0], fov: 30, focus: 0, aperture: 0 },
  device: { model: "phone", position: [0, 0, 0], rotation: [0, 0, 0], finish: "graphite" },
};

const DESIGN: readonly Kind[] = [
  "frame",
  "rect",
  "ellipse",
  "line",
  "path",
  "image",
  "text",
  "group",
  "instance",
];
export const CHILD_KINDS: Readonly<Record<Kind, readonly Kind[]>> = {
  document: ["page", "scene", "variable"],
  page: DESIGN,
  frame: DESIGN,
  group: DESIGN,
  instance: [],
  variable: [],
  rect: [],
  ellipse: [],
  line: [],
  path: [],
  image: [],
  text: [],
  scene: [...DESIGN, "block", "stage"],
  block: [],
  stage: ["camera", "device"],
  camera: [],
  device: [],
};

export const KINDS = Object.keys(PROPS) as [Kind, ...Kind[]];
export const isId = (s: string): s is Id => /^[a-z][a-z0-9_]{0,31}$/.test(s);
export const isTempRef = (s: string): s is TempRef => /^\$[A-Za-z][A-Za-z0-9_]*$/.test(s);

/** The node's props over its kind's defaults. */
export const propsOf = (node: Node): AnyProps => ({ ...DEFAULTS[node.kind], ...node.props }) as AnyProps;

/** "fills[0].color" from ["fills", 0, "color"]. */
export const pathOf = (parts: readonly PropertyKey[]): string =>
  parts.map((p, i) => (typeof p === "number" ? `[${p}]` : i ? `.${String(p)}` : String(p))).join("");

export type PropIssue = { path: string; message: string; code: "unknown-prop" | "bad-value" };

/** Checks props against the kind's schema. Reads only own keys and never adds or changes anything. */
export function validateProps(kind: Kind, props: unknown): { ok: true } | { ok: false; issues: PropIssue[] } {
  const proto = typeof props === "object" && props !== null ? Object.getPrototypeOf(props) : undefined;
  if (proto !== Object.prototype && proto !== null)
    return { ok: false, issues: [{ path: "", message: "props must be a plain object", code: "bad-value" }] };
  const shape = PROPS[kind].shape;
  const issues: PropIssue[] = [];
  for (const [key, value] of Object.entries(props as object)) {
    if (kind === "instance" && key.startsWith("o:")) {
      const issue = overrideIssue(key, value);
      if (issue) issues.push(issue);
      continue;
    }
    const schema = Object.hasOwn(shape, key) ? shape[key] : undefined;
    if (!schema) {
      const known = Object.keys(shape).join(", ") || "none";
      issues.push({
        path: key,
        message: `${kind} has no property "${key}" (it has: ${known})`,
        code: "unknown-prop",
      });
      continue;
    }
    if (key === "bind" && typeof value === "object" && value !== null && Object.hasOwn(value, "__proto__")) {
      issues.push({ path: "bind.__proto__", message: "not a property path", code: "bad-value" });
      continue; // zod's records step over this key, so it is refused here
    }
    // the schemas are optional, which would let undefined through, and undefined cannot be saved
    const r = value === undefined ? undefined : schema.safeParse(value);
    if (!r) issues.push({ path: key, message: "value is undefined", code: "bad-value" });
    else if (!r.success)
      for (const i of r.error.issues)
        issues.push({ path: pathOf([key, ...i.path]), message: i.message, code: "bad-value" });
  }
  return issues.length ? { ok: false, issues } : { ok: true };
}

/** An override key: `o:<path>:<prop>`, the path the ids from the instance down to the node it changes. */
export const OVERRIDE = /^o:([a-z][a-z0-9_]{0,31}(?:\/[a-z][a-z0-9_]{0,31})*):([A-Za-z]+)$/;
const OVERRIDABLE = [...DESIGN].filter((k) => k !== "group");

/**
 * Whether an override could be right without knowing what its path names: its prop must exist on some design kind
 * and the value must fit it there. `evaluate` checks it again against the kind it reaches.
 */
function overrideIssue(key: string, value: unknown): PropIssue | undefined {
  const m = OVERRIDE.exec(key);
  if (!m) return { path: key, message: 'expected an override "o:<path>:<prop>"', code: "unknown-prop" };
  const prop = m[2] as string;
  // the expanded size of a document is counted from each instance's own component (limits.ts)
  if (prop === "component")
    return { path: key, message: "an instance inside another cannot be swapped", code: "unknown-prop" };
  const kinds = OVERRIDABLE.filter((k) => Object.hasOwn(PROPS[k].shape, prop));
  if (!kinds.length)
    return { path: key, message: `no design kind has a property "${prop}"`, code: "unknown-prop" };
  if (value !== undefined && kinds.some((k) => validateProps(k, { [prop]: value }).ok)) return;
  return { path: key, message: `not a value "${prop}" can take`, code: "bad-value" };
}
