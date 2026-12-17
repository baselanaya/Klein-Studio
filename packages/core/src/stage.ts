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

/**
 * A device built around its screen: the screen keeps the frame's aspect (within what the model allows), and the
 * body is sized as the real kind of thing is. `body` is the bounding box [w, h, d]; `center` is where that box's
 * middle is from the device's origin, which is the middle of its screen.
 */
export function deviceSize(
  model: DeviceModel,
  aspect: number,
): { body: Vec3; screen: { w: number; h: number }; center: Vec3; bezel: number } {
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 0.5;
  if (model === "phone") {
    const bezel = 0.35;
    const h = 15 - 2 * bezel;
    const w = h * clamp(a, 0.3, 0.9);
    return { body: [w + 2 * bezel, 15, 0.8], screen: { w, h }, center: [0, 0, 0], bezel };
  }
  if (model === "tablet") {
    const bezel = 0.9;
    const long = 24.5 - 2 * bezel;
    const r = clamp(a, 0.5, 2);
    const [w, h] = r < 1 ? [long * r, long] : [long, long / r];
    return { body: [w + 2 * bezel, h + 2 * bezel, 0.65], screen: { w, h }, center: [0, 0, 0], bezel };
  }
  // laptop: the lid stands open at LID_TILT past upright; the base lies in front of it
  const w = 30;
  const h = w / clamp(a, 1.2, 2.4);
  const lid = h + 1.6;
  const base = lid + 1;
  return {
    body: [w + 1.2, lid + 1.4, base],
    screen: { w, h },
    center: [0, -0.3 * lid, 0.4 * base],
    bezel: 0.6,
  };
}
/** How far back the laptop's lid leans from upright, in degrees. */
export const LID_TILT = 15;

export type View = "front" | "hero-left" | "hero-right" | "top-down" | "close-up";
const rad = (d: number) => (d * Math.PI) / 180;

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

/** The middle and the larger of height and width of what the camera should frame. */
function subject(devices: readonly ResolvedDevice[]): { center: Vec3; size: number } {
  if (!devices.length) return { center: [0, 0, 0], size: 15 };
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const d of devices) {
    const aspect = d.screen ? d.screen.size.w / d.screen.size.h : 0.5;
    const { body, center } = deviceSize(d.model, aspect);
    const c = turn(center, d.rotation);
    for (let i = 0; i < 3; i++) {
      const mid = (d.position[i] as number) + (c[i] as number);
      // shortcut: the box is not turned; good enough to frame by, wrong by a little for a turned laptop
      lo[i] = Math.min(lo[i] as number, mid - (body[i] as number) / 2);
      hi[i] = Math.max(hi[i] as number, mid + (body[i] as number) / 2);
    }
  }
  const center = [0, 1, 2].map((i) => ((lo[i] as number) + (hi[i] as number)) / 2) as unknown as Vec3;
  return {
    center,
    size: Math.max((hi[1] as number) - (lo[1] as number), ((hi[0] as number) - (lo[0] as number)) / (16 / 9)),
  };
}

/**
 * Where to put the camera to frame a device (or all of them, for a null target) from a named view, so that it
 * fills `fill` of the frame's height. Read-only maths; the answer goes into ordinary ops.
 */
export function suggestCamera(
  stage: ResolvedStage,
  target: Id | null,
  view: View,
  fill: number,
): { position: Vec3; lookAt: Vec3; fov: number } {
  const chosen = target === null ? stage.devices : stage.devices.filter((d) => d.addr === target);
  const { center, size } = subject(chosen);
  const fov = stage.camera.fov;
  const part = clamp(fill, 0.05, 1) * (view === "close-up" ? 2.2 : 1);
  const distance = size / part / (2 * Math.tan(rad(fov / 2)));
  // yaw about y (negative is to the left of the subject), pitch up from level
  const views: Record<View, [number, number]> = {
    front: [0, 0],
    "hero-left": [-30, 12],
    "hero-right": [30, 12],
    "top-down": [0, 85],
    "close-up": [-12, 6],
  };
  const [yaw, pitch] = views[view];
  const lookAt: Vec3 =
    view === "close-up" ? [center[0], center[1] + size * 0.2, center[2]] : [center[0], center[1], center[2]];
  const position: Vec3 = [
    lookAt[0] + distance * Math.cos(rad(pitch)) * Math.sin(rad(yaw)),
    lookAt[1] + distance * Math.sin(rad(pitch)),
    lookAt[2] + distance * Math.cos(rad(pitch)) * Math.cos(rad(yaw)),
  ];
  const round = (v: Vec3) => v.map((n) => Math.round(n * 100) / 100 + 0) as unknown as Vec3;
  return { position: round(position), lookAt: round(lookAt), fov };
}
