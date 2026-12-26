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
/** The name of a mode, an axis value or a property: what an agent types and codegen turns into an identifier. */
const label = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/, "expected a name: letters, digits, _ . -");
const axisName = z.string().regex(/^[a-z][A-Za-z0-9]{0,31}$/, "expected an axis name such as size");
/** Where a child of a frame without auto layout keeps its place when the frame is resized. */
const constraints = z
  .strictObject({
    h: z.enum(["left", "right", "center", "stretch", "scale"]),
    v: z.enum(["top", "bottom", "center", "stretch", "scale"]),
  })
  .partial();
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

const id = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/, "expected a node id");
/** A prototype link: on click (or hover), show frame `to`, the new screen coming in as `transition` says. */
const link = z.strictObject({
  to: z.string().max(64), // a frame; checked when written (prototype.ts)
  on: z.enum(["click", "hover"]).optional(),
  transition: z.enum(["instant", "dissolve", "slide", "push"]).optional(),
  from: z.enum(["left", "right", "top", "bottom"]).optional(), // the side a slide or push comes in from
  duration: z.number().min(0).max(5).optional(), // seconds
  bounce: z.number().min(0).max(0.8).optional(), // the spring's; 0 settles without passing the end
});
export type Link = z.infer<typeof link>;
const place = {
  x: z.number(),
  y: z.number(),
  rotation: z.number(),
  opacity: z.number().min(0).max(1),
  visible: z.boolean(),
  // in an auto-layout frame: placed at x, y over the flow, which ignores it
  absolute: z.boolean(),
  // in a frame without auto layout: how it follows the frame when an instance or a breakpoint resizes it
  constraints,
  // a child of an instance: the slot (a frame with slot: true in its component) it goes into; else the first slot
  inSlot: id,
  link,
};
/**
 * The lint codes a node is meant to have (M19): a bleed, an overlap, a low contrast that is the design. Never what
 * no design means: flashing, a missing font or asset, an orphan, a brand rule (the person's).
 */
export const INTENDED = [
  "overflow",
  "overlap",
  "clipped-text",
  "spacer",
  "contrast",
  "target-size",
  "small-text",
] as const;
const intended = z.array(z.enum(INTENDED)).refine((c) => new Set(c).size === c.length, "codes repeat");
const box = { ...place, w: size, h: size, minW: gap, maxW: gap, minH: gap, maxH: gap, intended };
/** A property path a variable can be bound to: `radius`, `padding[1]`, `fills[0].color`. */
export const BIND_PATH = /^([a-z][A-Za-z]*)(?:\[(\d{1,3})\](?:\.stops\[(\d{1,3})\])?(\.color)?)?$/;
/**
 * Which variable each bound property takes its value from. The plain value stays, as the fallback. On an instance
 * (or an override of a node inside one) the map is merged per path over the component's: null drops one inherited
 * binding, and an empty map drops them all.
 */
const bind = z.record(
  z.string().regex(BIND_PATH, "expected a property path such as fills[0].color"),
  id.nullable(),
);
/** How a layer mixes with what is under it: CSS mix-blend-mode and Skia's blend modes share these names. */
export const BLENDS = [
  "normal",
  "multiply",
  "screen",
  "overlay",
  "darken",
  "lighten",
  "color-dodge",
  "color-burn",
  "hard-light",
  "soft-light",
  "difference",
  "exclusion",
  "hue",
  "saturation",
  "color",
  "luminosity",
] as const;
const blend = z.enum(BLENDS);
const look = {
  fills: paints,
  strokes: paints,
  strokeWidth: gap,
  // per side, top, right, bottom, left, drawn inside the box as a CSS border is; strokeWidth when absent
  strokeWidths: z.tuple([gap, gap, gap, gap]),
  strokeCap: z.enum(["butt", "round", "square"]),
  strokeDash: z.array(gap).max(8), // dash, gap, dash, gap ...; empty is solid
  strokeJoin: z.enum(["miter", "round", "bevel"]),
  shadows: z.array(shadow),
  blur: gap,
  blend,
  bind,
  effectStyle: id, // a style whose shadows and blur win over the node's own
};
/** A range of a text drawn differently: UTF-16 offsets, end excluded. */
const run = z.strictObject({
  start: z.number().int().min(0),
  end: z.number().int().min(1),
  weight: z.number().min(100).max(900).optional(),
  size: z.number().positive().optional(),
  color: color.optional(),
  font: z.string().optional(),
  italic: z.boolean().optional(),
  underline: z.boolean().optional(),
  link: z
    .string()
    .max(2000)
    .regex(/^(https?:|mailto:)/, "expected an https:, http: or mailto: link")
    .optional(),
});
/** What a variable holds: a colour, a number, a string, or another variable's value. */
const variableValue = z.union([color, z.number(), z.string().max(10_000), z.strictObject({ alias: id })]);
const textProps = {
  font: z.string(),
  size: z.number().positive(),
  weight: z.number().min(100).max(900),
  lineHeight: z.number().positive(), // a multiple of size
  letterSpacing: z.number().min(-100).max(100), // pixels between letters
  italic: z.boolean(),
};
/** A shape with mask: true is not drawn: its outline clips the siblings after it. */
const mask = z.boolean();
const placeDefaults = {
  x: 0,
  y: 0,
  rotation: 0,
  opacity: 1,
  visible: true,
  absolute: false,
  constraints: { h: "left", v: "top" },
};
const shapeDefaults = {
  ...placeDefaults,
  w: 100,
  h: 100,
  fills: [],
  strokes: [],
  strokeWidth: 1,
  strokeCap: "butt",
  strokeDash: [],
  strokeJoin: "miter",
  shadows: [],
  blur: 0,
  blend: "normal",
};
const black: Paint[] = [{ kind: "solid", color: "#000000" }];

/** The one table of property names and types per kind. Every property is optional; defaults live in DEFAULTS. */
const frameShape = {
  ...box,
  ...look,
  radius: gap,
  clip: z.boolean(),
  layout: z.enum(["none", "row", "column"]),
  gap: z.number().min(-10_000), // below 0, children overlap
  padding: z.tuple([gap, gap, gap, gap]), // top, right, bottom, left
  mainAlign: z.enum(["start", "center", "end", "space-between"]),
  crossAlign: z.enum(["start", "center", "end", "baseline"]), // a child stretches by having size "fill"
  wrap: z.boolean(), // children that do not fit start a new line; gap is between lines too
  mode: label, // the mode of every collection that has it, for this subtree
};
/** A component's named axes; the first value of each is the base (the component as drawn). */
/** At most this many combinations of a component's axes: every one may be drawn (codegen, the variant picker). */
export const MAX_VARIANTS = 256;
const axes = z
  .record(axisName, z.array(label).min(1).max(32))
  .refine((a) => Object.keys(a).length <= 8, { message: "at most 8 axes" })
  .refine(
    (a) => Object.values(a).reduce((n, v) => Math.min(n * v.length, MAX_VARIANTS + 1), 1) <= MAX_VARIANTS,
    {
      message: `at most ${MAX_VARIANTS} combinations of axis values`,
    },
  );
/** A variant key: "size=sm", or a combination "style=ghost,size=sm". Its props are checked by validateProps. */
export const VARIANT_KEY =
  /^[a-z][A-Za-z0-9]{0,31}=[A-Za-z0-9][A-Za-z0-9_.-]{0,31}(?:,[a-z][A-Za-z0-9]{0,31}=[A-Za-z0-9][A-Za-z0-9_.-]{0,31})*$/;
const variants = z.record(
  z.string().regex(VARIANT_KEY, 'expected "axis=value" or "axis=value,axis=value"'),
  z.record(z.string(), z.unknown()),
);
const propPath = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,31}(?:\/[a-z][a-z0-9_]{0,31})*$/, "expected a node id or a path of ids");
const propertyName = z.string().regex(/^[a-z][A-Za-z0-9]{0,31}$/, "expected a property name such as label");
const propertyDefs = z.record(
  propertyName,
  z.strictObject({ type: z.enum(["text", "boolean", "swap"]), node: propPath }),
);
/**
 * A document's brand rules (M16): what the brand-* lint codes hold it to. `tolerance` is the CIEDE2000 distance a
 * colour may be from the nearest palette colour (alpha aside).
 */
const brand = z
  .strictObject({
    palette: z.array(color).min(1).max(64),
    tolerance: z.number().min(0).max(20),
    sizes: z.array(z.number().positive().max(1000)).min(1).max(32),
    weights: z.array(z.number().int().min(100).max(900)).min(1).max(9),
    grid: z.number().positive().max(256),
    contrast: z.enum(["AA", "AAA"]),
  })
  .partial();
export type Brand = z.infer<typeof brand>;
/** At most this many entries in a document's `code` manifest. */
export const MAX_CODE_ENTRIES = 64;
/**
 * The `code` manifest (M17): which frames export as code, as what. `klein_export` to react or html writes the
 * frame's entry, and `klein pack` exports each one. One entry per frame.
 */
const code = z
  .array(
    z.strictObject({
      frame: id, // a frame, an instance or a scene; one that is gone is skipped by klein pack
      target: z.enum(["react", "html"]),
      options: z.strictObject({ motion: z.enum(["css", "waapi", "framer-motion"]) }).partial(),
    }),
  )
  .max(MAX_CODE_ENTRIES)
  .refine((all) => new Set(all.map((e) => e.frame)).size === all.length, {
    message: "one entry per frame",
  });
export type CodeEntry = z.infer<typeof code>[number];
const table = {
  document: z.strictObject({ brand, code }).partial(),
  page: z.strictObject({ background: color }).partial(),
  frame: z
    .strictObject({
      ...frameShape,
      component: z.boolean(),
      axes,
      variants,
      properties: propertyDefs,
      slot: z.boolean(), // inside a component: where an instance's children go
    })
    .partial(),
  // shows a component; a property it does not set is the component's. Overrides are "o:<path>:<prop>" keys.
  instance: z
    .strictObject({
      ...frameShape,
      component: id,
      variant: z.record(axisName, label),
      properties: z.record(propertyName, z.union([z.string().max(10_000), z.boolean(), id])),
    })
    .partial(),
  // value is the first mode's; values holds the other modes', by name
  variable: z.strictObject({ value: variableValue, values: z.record(label, variableValue) }).partial(),
  collection: z
    .strictObject({
      modes: z
        .array(label)
        .min(1)
        .max(16)
        .refine((m) => new Set(m).size === m.length, "mode names repeat"),
    })
    .partial(),
  // a font file in the document's assets; `licence` as imported (an SPDX id where one was recognised)
  font: z
    .strictObject({
      family: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 _-]{0,63}$/, "expected a family name"),
      weight: z.number().min(100).max(900),
      italic: z.boolean(),
      asset,
      licence: z.string().max(200),
    })
    .partial(),
  // a note on a node (`on`), for whoever reads the file next: drawn nowhere. `author` is written by Klein (apply.ts).
  // `t`: the moment it is about, in seconds of the scene `on` is in; the timeline marks it there
  comment: z
    .strictObject({
      text: z.string().max(10_000),
      on: id,
      t: z.number().min(0).max(3600),
      resolved: z.boolean(),
      author: z.string().max(200),
    })
    .partial(),
  // a text style (font, size, weight, lineHeight, letterSpacing) and/or an effect style (shadows, blur)
  style: z.strictObject({ ...textProps, shadows: z.array(shadow), blur: gap, bind }).partial(),
  rect: z.strictObject({ ...box, ...look, radius: gap, mask }).partial(),
  ellipse: z.strictObject({ ...box, ...look, mask }).partial(),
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
      fillRule: z.enum(["nonzero", "evenodd"]),
      mask,
    })
    .partial(),
  image: z.strictObject({ ...box, ...look, radius: gap, asset, fit }).partial(),
  // a clip in a scene: from start (scene seconds) it shows its file from in, until out or the file's end
  video: z
    .strictObject({
      ...box,
      ...look,
      radius: gap,
      asset,
      fit,
      start: gap,
      in: gap,
      out: z.number().positive(),
    })
    .partial(),
  text: z
    .strictObject({
      ...box,
      fills: paints,
      bind,
      content: z.string(),
      ...textProps,
      align: z.enum(["left", "center", "right"]),
      runs: z.array(run).max(1000),
      textStyle: id, // a style whose text props win over the node's own
      blend,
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
      reducedMotion: id, // a calmer scene to show to people who ask for reduced motion
    })
    .partial(),
  // `from` and `to` are checked against the target's own property when the block is written (motion.ts)
  // a sound in a scene's video (seconds and dB): drawn nowhere, mixed by the encoder
  audio: z
    .strictObject({
      asset,
      start: z.number().min(0), // when it starts in the scene
      in: z.number().min(0), // where in the file it starts
      out: z.number().positive(), // where in the file it stops; absent, at the file's end
      gain: z.number().min(-60).max(12),
      fadeIn: z.number().min(0),
      fadeOut: z.number().min(0),
    })
    .partial(),
  block: z
    .strictObject({
      target: z.string(),
      prop: z.string(),
      from: z.unknown(),
      to: z.unknown(),
      t0: z.number().min(0),
      t1: z.number().min(0),
      ease,
      // a 3D point's way from start to `to`: a smooth curve through these points, or round `around` keeping the
      // distance changing evenly (`degrees`: this far round, either way, in place of the short way to `to`)
      through: z.array(vec3).min(1).max(16),
      orbit: z.strictObject({ around: vec3, degrees: z.number().min(-3600).max(3600).optional() }),
    })
    .partial(),
  // 3D (architecture §4.1): world units are centimetres, angles degrees. Shown with three.js in a browser.
  stage: z
    .strictObject({
      environment: z.enum(["studio", "soft", "night"]),
      floor: z.number(), // the height of the floor that catches the shadow; the painter keeps it under every device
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
      roll: z.number().min(-180).max(180), // degrees about the line of sight: a tilted horizon
    })
    .partial(),
  device: z
    .strictObject({
      model: z.enum(["phone", "tablet", "laptop"]),
      // a bought model from assets/devices (docs/devices.md); the procedural model stands in where it is missing
      asset: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, "expected a model id: a-z, 0-9 and -"),
      screen: z.string(), // the frame shown on the screen; checked when written (stage.ts)
      scroll: z.number().min(0), // how far down the frame the screen starts; unset, it shows the middle
      position: vec3,
      rotation: vec3,
      finish: z.enum(["graphite", "silver", "sand"]),
    })
    .partial(),
} satisfies { readonly [K in Kind]: z.ZodObject };
export const PROPS: { readonly [K in Kind]: z.ZodObject } = table;

export type Size = z.infer<typeof size>;
type NotDesign =
  | "scene"
  | "block"
  | "audio"
  | "stage"
  | "camera"
  | "device"
  | "instance"
  | "variable"
  | "collection"
  | "style"
  | "font"
  | "comment";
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
    wrap: false,
    slot: false,
  },
  rect: { ...shapeDefaults, radius: 0, mask: false },
  ellipse: { ...shapeDefaults, mask: false },
  line: { ...shapeDefaults, h: 0, strokes: black },
  path: { ...shapeDefaults, d: "", fillRule: "nonzero", mask: false },
  image: { ...shapeDefaults, radius: 0, fit: "cover" }, // no asset until one is set
  video: { ...shapeDefaults, radius: 0, fit: "cover", start: 0, in: 0 },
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
    letterSpacing: 0,
    italic: false,
    runs: [],
    blend: "normal",
  },
  group: placeDefaults,
  instance: {}, // what it does not set comes from its component
  variable: {},
  collection: { modes: ["Default"] },
  style: {},
  font: { weight: 400, italic: false, licence: "unknown" },
  comment: { text: "", resolved: false },
  scene: { w: 1920, h: 1080, duration: 5, fps: 60, background: "#FFFFFF" },
  block: { t0: 0, t1: 0.5, ease: "linear" },
  audio: { start: 0, in: 0, gain: 0, fadeIn: 0, fadeOut: 0 },
  stage: { environment: "studio", floor: -10, shadow: 0.45, bloom: 0.2 },
  camera: { position: [0, 4, 60], lookAt: [0, 0, 0], fov: 30, focus: 0, aperture: 0, roll: 0 },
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
  document: ["page", "scene", "variable", "collection", "style", "font", "comment"],
  page: DESIGN,
  frame: DESIGN,
  group: DESIGN,
  instance: DESIGN, // its children go into its component's slots
  variable: [],
  collection: ["variable"],
  style: [],
  font: [],
  comment: [],
  rect: [],
  ellipse: [],
  line: [],
  path: [],
  image: [],
  video: [],
  text: [],
  scene: [...DESIGN, "block", "audio", "video", "stage"],
  block: [],
  audio: [],
  stage: ["camera", "device"],
  camera: [],
  device: [],
};

export const KINDS = Object.keys(PROPS) as [Kind, ...Kind[]];
export const isId = (s: string): s is Id => /^[a-z][a-z0-9_]{0,31}$/.test(s);
export const isTempRef = (s: string): s is TempRef => /^\$[A-Za-z][A-Za-z0-9_]*$/.test(s);

/** The node's props over its kind's defaults. */
export const propsOf = (node: Node): AnyProps => ({ ...DEFAULTS[node.kind], ...node.props }) as AnyProps;
/** `propsOf(node)[key]` without building the whole object: layout reads one prop of every node on every edit. */
export const propOf = <K extends keyof AnyProps>(node: Node, key: K): AnyProps[K] =>
  (Object.hasOwn(node.props, key) ? node.props : DEFAULTS[node.kind])[key] as AnyProps[K];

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
    // zod's records step over a "__proto__" key, so one anywhere in a value is refused here, for every prop
    const proto = protoPath(value, key);
    if (proto) {
      issues.push({ path: proto, message: "not a name a document may use", code: "bad-value" });
      continue;
    }
    if (key === "variants" && r_ok(schema, value)) {
      for (const [k, layer] of Object.entries(value as object)) {
        const bad = Object.keys(layer as object).find((p) => p === "component" || p === "variant");
        if (bad) {
          issues.push({
            path: `variants.${k}.${bad}`,
            message: `a variant cannot set ${bad}`,
            code: "bad-value",
          });
          continue;
        }
        const r = validateProps("instance", layer);
        if (!r.ok) for (const i of r.issues) issues.push({ ...i, path: `variants.${k}.${i.path}` });
      }
      continue;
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

/** The path of the first own "__proto__" key inside a value (JSON.parse makes them own keys), if there is one. */
function protoPath(value: unknown, path: string, depth = 0): string | undefined {
  if (typeof value !== "object" || value === null) return;
  if (depth > 32) return path; // nothing a document holds is nested this deep
  for (const k of Object.keys(value)) {
    const at = Array.isArray(value) ? `${path}[${k}]` : `${path}.${k}`;
    if (k === "__proto__") return at;
    const inner = protoPath((value as Record<string, unknown>)[k], at, depth + 1);
    if (inner) return inner;
  }
  return;
}

const r_ok = (schema: z.ZodType, value: unknown) =>
  value !== undefined &&
  !!value &&
  !Object.hasOwn(value as object, "__proto__") &&
  schema.safeParse(value).success;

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
