/** Moving the stage's camera from the viewport, as maths on its position and lookAt. Pure. */
import type { Vec3 } from "@klein/core";

export type Pose = { position: Vec3; lookAt: Vec3 };
/** Degrees per CSS pixel of a drag. */
const TURN = 0.3;
const PITCH_LIMIT = 85;

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const round = (a: Vec3): Vec3 => a.map((v) => Math.round(v * 100) / 100 + 0) as unknown as Vec3;

/**
 * A drag of (dx, dy) CSS pixels: "orbit" turns the camera about what it looks at (left and right is yaw, up and
 * down is pitch, which stops at 85 degrees); "pan" slides both sideways and up, by the distance; "dolly" moves
 * the camera nearer (up) or further (down), never through its target.
 */
export function orbit(from: Pose, how: "orbit" | "pan" | "dolly", dx: number, dy: number): Pose {
  let offset = sub(from.position, from.lookAt);
  let distance = Math.hypot(...offset);
  if (distance < 1e-6) {
    offset = [0, 0, 1];
    distance = 1;
  }
  const yaw = Math.atan2(offset[0], offset[2]);
  const pitch = Math.asin(Math.max(-1, Math.min(1, offset[1] / distance)));
  const at = (y: number, p: number, d: number): Vec3 => [
    d * Math.cos(p) * Math.sin(y),
    d * Math.sin(p),
    d * Math.cos(p) * Math.cos(y),
  ];
  if (how === "orbit") {
    const limit = (PITCH_LIMIT * Math.PI) / 180;
    const y = yaw - (dx * TURN * Math.PI) / 180;
    const p = Math.max(-limit, Math.min(limit, pitch - (dy * TURN * Math.PI) / 180));
    return { position: round(add(from.lookAt, at(y, p, distance))), lookAt: from.lookAt };
  }
  if (how === "dolly") {
    const d = Math.max(1, distance * Math.exp(dy * 0.005));
    return { position: round(add(from.lookAt, scale(offset, d / distance))), lookAt: from.lookAt };
  }
  // pan: along the camera's right and up, a viewport's width of drag is about the distance
  const right: Vec3 = [Math.cos(yaw), 0, -Math.sin(yaw)];
  const up: Vec3 = [-Math.sin(pitch) * Math.sin(yaw), Math.cos(pitch), -Math.sin(pitch) * Math.cos(yaw)];
  const k = distance / 800;
  const move = add(scale(right, -dx * k), scale(up, dy * k));
  return { position: round(add(from.position, move)), lookAt: round(add(from.lookAt, move)) };
}
