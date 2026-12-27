/** The 3D stage's maths that needs no GPU: device sizes and camera framing. Centimetres and degrees. */
import type { DeviceModel, ResolvedDevice, ResolvedStage, Vec3 } from "./scene.ts";
import type { Id, Node } from "./types.ts";

/** What is wrong with a device's `screen`, if anything: it names a frame. */
export function screenIssues(
  nodes: ReadonlyMap<Id, Node>,
  device: Node,
): { path: string; message: string }[] {
  const screen = device.props.screen;
  if (screen === undefined) return [];
  const frame = nodes.get(screen as Id);
  return frame?.kind === "frame"
    ? []
    : [{ path: "screen", message: `"${String(screen)}" is not a frame: a device's screen shows a frame` }];
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/** How far back the laptop's lid leans from upright, in degrees. */
export const LID_TILT = 15;

/**
 * The screen shapes a model has, wide per high. A frame of a shape between `min` and `max` keeps it; a wider one is
 * cropped to `max`. A taller one is a page, not a screen: the screen takes the model's `usual` shape, and the page
 * is cropped to it, as it scrolls on a real one.
 */
const SCREENS: Record<DeviceModel, { min: number; max: number; usual: number }> = {
  phone: { min: 0.3, max: 0.9, usual: 390 / 844 },
  tablet: { min: 0.5, max: 2, usual: 0.75 },
  laptop: { min: 1.2, max: 2.4, usual: 1.6 },
};

/**
 * A device built around its screen, sized as the real kind of thing is. `body` is the bounding box [w, h, d] and
 * `center` is where that box's middle is from the device's origin, which is the middle of its screen. `hull` is
 * the corners of the parts, whose hull holds the device.
 */
export function deviceSize(
  model: DeviceModel,
  aspect: number,
): { body: Vec3; screen: { w: number; h: number }; center: Vec3; bezel: number; hull: readonly Vec3[] } {
  const { min, max, usual } = SCREENS[model];
  const a = aspect >= min ? Math.min(aspect, max) : usual;
  if (model !== "laptop") {
    const [bezel, long, depth] = model === "phone" ? [0.35, 15, 0.8] : [0.9, 24.5, 0.65];
    const side = long - 2 * bezel;
    const [w, h] = model === "phone" || a < 1 ? [side * a, side] : [side, side / a];
    const body: Vec3 =
      model === "phone" ? [w + 2 * bezel, long, depth] : [w + 2 * bezel, h + 2 * bezel, depth];
    return { body, screen: { w, h }, center: [0, 0, 0], bezel, hull: corners(body.map((v) => v / 2)) };
  }
  // the lid leans back LID_TILT on its hinge, its screen 1 cm above the hinge; the base lies in front of the hinge
  const w = 30;
  const h = w / a;
  const lid = h + 1.6;
  const base = lid + 1;
  const [c, s] = [Math.cos(rad(LID_TILT)), Math.sin(rad(LID_TILT))];
  // from the hinge: v up the lid's face and t into the lid (its back is at -0.6), as y and z
  const onLid = (v: number, t: number) => [v * c + t * s, -v * s + t * c] as const;
  const [y0, z0] = onLid(1 + h / 2, 0);
  const half = (w + 1.2) / 2;
  const hull = [
    ...[0, lid].flatMap((v) => [onLid(v, 0), onLid(v, -0.6)]),
    ...[-1.4, 0].flatMap((y) => [-0.2, base - 0.2].map((z) => [y, z] as const)),
  ].flatMap(([y, z]): Vec3[] => [
    [-half, y - y0, z - z0],
    [half, y - y0, z - z0],
  ]);
  const lo = [0, 1, 2].map((i) => Math.min(...hull.map((p) => p[i] as number)));
  const hi = [0, 1, 2].map((i) => Math.max(...hull.map((p) => p[i] as number)));
  const span = (i: number) => (hi[i] as number) - (lo[i] as number);
  const mid = (i: number) => ((hi[i] as number) + (lo[i] as number)) / 2;
  return {
    body: [span(0), span(1), span(2)],
    screen: { w, h },
    center: [mid(0), mid(1), mid(2)],
    bezel: 0.6,
    hull,
  };
}

/** The eight corners of a box this far out from its middle on each axis. */
const corners = ([x, y, z]: readonly number[]): Vec3[] =>
  Array.from(
    { length: 8 },
    (_, i): Vec3 => [
      (i & 1 ? 1 : -1) * (x as number),
      (i & 2 ? 1 : -1) * (y as number),
      (i & 4 ? 1 : -1) * (z as number),
    ],
  );

/** Turns a point by rotation [x, y, z] degrees, applied x first, then y, then z (three.js "XYZ" order). */
export function turn([x, y, z]: Vec3, [rx, ry, rz]: Vec3): Vec3 {
  const [cx, sx, cy, sy, cz, sz] = [rx, ry, rz].flatMap((d) => [Math.cos(rad(d)), Math.sin(rad(d))]) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  // R = Rx · Ry · Rz in three.js's XYZ order means the point is turned by z, then y, then x
  const [x1, y1] = [x * cz - y * sz, x * sz + y * cz];
  const [x2, z2] = [x1 * cy + z * sy, -x1 * sy + z * cy];
  const [y3, z3] = [y1 * cx - z2 * sx, y1 * sx + z2 * cx];
  return [x2, y3, z3];
}

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const times = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: Vec3) => times(a, 1 / (Math.hypot(...a) || 1));

/**
 * What each view frames (the whole device, its screen, or the top half of its screen); where from, in degrees to
 * the right of and up from the stage's front or, `facing`, from the way the screens face; and where across the
 * picture its middle goes, -1 being the left edge. The other side of an off-centre view is left for a headline.
 */
const VIEWS = {
  front: { part: "body", yaw: 0, pitch: 0, facing: false, x: 0 },
  "hero-left": { part: "body", yaw: -30, pitch: 12, facing: false, x: 0 },
  "hero-right": { part: "body", yaw: 30, pitch: 12, facing: false, x: 0 },
  "top-down": { part: "body", yaw: 0, pitch: 85, facing: false, x: 0 },
  "close-up": { part: "top", yaw: -12, pitch: 6, facing: true, x: 0 },
  screen: { part: "screen", yaw: 0, pitch: 0, facing: true, x: 0 },
  "device-left": { part: "body", yaw: -30, pitch: 12, facing: false, x: -0.5 },
  "device-right": { part: "body", yaw: 30, pitch: 12, facing: false, x: 0.5 },
} as const satisfies Record<
  string,
  { part: "body" | "screen" | "top"; yaw: number; pitch: number; facing: boolean; x: number }
>;
export type View = keyof typeof VIEWS;
export const CAMERA_VIEWS = Object.keys(VIEWS) as View[];

const aspectOf = (d: ResolvedDevice) => (d.screen ? d.screen.size.w / d.screen.size.h : 0.5);
/** How a laptop's screen leans back with its lid. */
const lean = (d: ResolvedDevice, p: Vec3) => (d.model === "laptop" ? turn(p, [-LID_TILT, 0, 0]) : p);

/** Where the points of a device's part are on the stage. */
function pointsOf(d: ResolvedDevice, part: "body" | "screen" | "top"): Vec3[] {
  // shortcut: a bought model is framed by the size of the procedural one it stands for; read its box from the
  // glTF if bought models differ enough to show
  const { hull, screen, body } = deviceSize(d.model, aspectOf(d));
  const [w, h] = [screen.w / 2, screen.h / 2];
  // a laptop's origin is on its screen; a phone's or a tablet's screen is its front face
  const z = d.model === "laptop" ? 0 : body[2] / 2;
  const low = part === "top" ? 0 : -h;
  const face: Vec3[] = [
    [-w, h, z],
    [w, h, z],
    [-w, low, z],
    [w, low, z],
  ];
  const local = part === "body" ? hull : face.map((p) => lean(d, p));
  return local.map((p) => add(turn(p, d.rotation), d.position));
}

/**
 * The camera, looking along `ahead`, that puts `points` in a window of a picture `aspect` wide per high: the whole
 * picture, or its half for `x` -0.5 or 0.5. They fill `fill` of the window's height, or of its width where they are
 * wider (`wide` false: of its height alone), and their box is in the window's middle.
 */
function fit(
  points: readonly Vec3[],
  ahead: Vec3,
  o: { fov: number; aspect: number; x: number; fill: number; wide: boolean },
): { position: Vec3; lookAt: Vec3 } {
  // the painter's camera: up is +y, or -z when looking straight down
  const right = unit(cross(ahead, Math.abs(ahead[1]) > 0.999 ? [0, 0, -1] : [0, 1, 0]));
  const up = cross(right, ahead);
  const tanV = Math.tan(rad(o.fov / 2));
  const tanH = tanV * o.aspect;
  const half = 1 - Math.abs(o.x);
  // the nearest distance from aim at which every point is in the window, each at least 1 cm before the camera
  const distanceFrom = (aim: Vec3) =>
    Math.max(
      ...points.map((p) => {
        const d = sub(p, aim);
        const deep = dot(d, ahead);
        const across = Math.abs(dot(d, right) / tanH - o.x * deep) / (o.fill * half);
        const high = Math.abs(dot(d, up) / tanV) / o.fill;
        return Math.max(o.wide ? across : 0, high, 1) - deep;
      }),
    );
  let aim = times(
    points.reduce((s, p) => add(s, p), [0, 0, 0]),
    1 / points.length,
  );
  let distance = distanceFrom(aim);
  // perspective draws the near side larger: move the aim until the points' box is in the window's middle
  for (let i = 0; i < 6; i++) {
    const seen = points.map((p) => {
      const d = sub(p, aim);
      const deep = dot(d, ahead) + distance;
      return [(dot(d, right) + o.x * distance * tanH) / (deep * tanH), dot(d, up) / (deep * tanV)] as const;
    });
    const mid = (k: 0 | 1) => (Math.min(...seen.map((s) => s[k])) + Math.max(...seen.map((s) => s[k]))) / 2;
    aim = add(aim, add(times(right, (mid(0) - o.x) * distance * tanH), times(up, mid(1) * distance * tanV)));
    distance = distanceFrom(aim);
  }
  const lookAt = sub(aim, times(right, o.x * distance * tanH));
  return { position: sub(lookAt, times(ahead, distance)), lookAt };
}

/** The way the screens face, as yaw and pitch from the stage's front. */
function facingOf(devices: readonly ResolvedDevice[]): [number, number] {
  const n = unit(devices.reduce((s, d) => add(s, turn(lean(d, [0, 0, 1]), d.rotation)), [0, 0, 0] as Vec3));
  return devices.length ? [deg(Math.atan2(n[0], n[2])), deg(Math.asin(clamp(n[1], -1, 1)))] : [0, 0];
}

/** A phone's size at the origin: what a stage without devices is framed as. */
const NOTHING = corners([3.75, 7.5, 0.4]);

/**
 * Where to put the camera to frame a device (or all of them, for a null target) from a named view, in a picture
 * `aspect` wide per high, so that it fills `fill` of the picture's height, or of its width where it is wider.
 * Read-only maths; the answer goes into ordinary ops.
 */
export function suggestCamera(
  stage: ResolvedStage,
  target: Id | null,
  view: View,
  fill: number,
  aspect = 16 / 9,
): { position: Vec3; lookAt: Vec3; fov: number } {
  const chosen = target === null ? stage.devices : stage.devices.filter((d) => d.addr === target);
  const v = VIEWS[view];
  const points = chosen.flatMap((d) => pointsOf(d, v.part));
  const [yaw0, pitch0] = v.facing ? facingOf(chosen) : [0, 0];
  const [yaw, pitch] = [rad(yaw0 + v.yaw), rad(clamp(pitch0 + v.pitch, -89.9, 89.9))];
  const toward: Vec3 = [Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch), Math.cos(pitch) * Math.cos(yaw)];
  const fov = stage.camera.fov;
  const { position, lookAt } = fit(points.length ? points : NOTHING, times(toward, -1), {
    fov,
    aspect,
    x: v.x,
    fill: clamp(fill, 0.05, 1),
    wide: v.part !== "top",
  });
  const round = (p: Vec3) => p.map((n) => Math.round(n * 100) / 100 + 0) as unknown as Vec3;
  return { position: round(position), lookAt: round(lookAt), fov };
}

/**
 * How much of each device the camera leaves out of a picture `aspect` wide per high: the share of its drawn box
 * (its hull's corners, projected) outside the picture, 0 when all of it shows and 1 when none does or it is behind.
 * `spans`: the box is as wide or as high as the picture, a close-up rather than a device slipping off an edge.
 */
export function outOfPicture(
  stage: ResolvedStage,
  aspect: number,
): { addr: Id; out: number; spans: boolean }[] {
  const { position, lookAt, fov } = stage.camera;
  const ahead = unit(sub(lookAt, position));
  const right = unit(cross(ahead, Math.abs(ahead[1]) > 0.999 ? [0, 0, -1] : [0, 1, 0]));
  const up = cross(right, ahead);
  const tanV = Math.tan(rad(fov / 2));
  const tanH = tanV * aspect;
  return stage.devices.map((d) => {
    const seen = pointsOf(d, "body").map((p) => {
      const v = sub(p, position);
      const deep = dot(v, ahead);
      return deep > 0.01 ? [dot(v, right) / (deep * tanH), dot(v, up) / (deep * tanV)] : undefined;
    });
    if (seen.some((s) => !s)) return { addr: d.addr, out: 1, spans: false };
    const xs = seen.map((s) => (s as number[])[0] as number);
    const ys = seen.map((s) => (s as number[])[1] as number);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const area = (x1 - x0) * (y1 - y0);
    const inside =
      Math.max(0, Math.min(x1, 1) - Math.max(x0, -1)) * Math.max(0, Math.min(y1, 1) - Math.max(y0, -1));
    const spans = (x0 <= -1 && x1 >= 1) || (y0 <= -1 && y1 >= 1);
    return { addr: d.addr, out: area > 0 ? 1 - inside / area : 1, spans };
  });
}
