// What the stage tests and the demo build: a page frame on a phone in a scene, through a real agent.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Klein } from "./harness.ts";

type Agent = Awaited<ReturnType<Klein["agent"]>>;
const doc = "hello.klein";
export const solid = (color: string) => [{ kind: "solid", color }];

/**
 * A page frame that is one big button, and a scene that shows it on a phone, straight on, close enough that the
 * middle of the scene is the middle of the screen. No bloom: the screen's colour comes through as designed.
 */
export const stageScene = async (agent: Agent, more: { camera?: Record<string, unknown> } = {}) =>
  (
    await agent.apply(doc, "Phone on a stage", [
      {
        op: "create",
        ref: "$app",
        kind: "frame",
        name: "App",
        at: { parent: "p1" },
        props: { x: 600, y: 0, w: 390, h: 844, fills: solid("#101114") },
      },
      {
        op: "create",
        ref: "$button",
        kind: "rect",
        name: "Button",
        at: { parent: "$app" },
        props: { x: 0, y: 0, w: 390, h: 844, fills: solid("#2B50E0") },
      },
      {
        op: "create",
        ref: "$scene",
        kind: "scene",
        name: "Stage",
        at: { parent: "doc" },
        props: { w: 1280, h: 720, duration: 2, fps: 60, background: "#0E0F12" },
      },
      { op: "create", ref: "$stage", kind: "stage", at: { parent: "$scene" }, props: { bloom: 0 } },
      {
        op: "create",
        ref: "$camera",
        kind: "camera",
        name: "Camera",
        at: { parent: "$stage" },
        props: { position: [0, 0, 40], lookAt: [0, 0, 0], fov: 30, ...more.camera },
      },
      {
        op: "create",
        ref: "$phone",
        kind: "device",
        name: "Phone",
        at: { parent: "$stage" },
        props: { model: "phone", screen: "$app" },
      },
    ])
  ).refs as Record<"$app" | "$button" | "$scene" | "$stage" | "$camera" | "$phone", string>;

/**
 * A device model of our own (so free to use): a bright green plate 7.8 × 16.2 cm and in front of it a 7 × 15.17 cm
 * quad named "Screen" with UVs, v downwards. Written as test-phone.gltf, test-phone.bin and a manifest into `dir`.
 */
export function writeTestPhone(dir: string) {
  const quad = (w: number, h: number, z: number) =>
    [-w, h, z, w, h, z, w, -h, z, -w, -h, z].map((v) => v / 2);
  const floats = new Float32Array([
    ...quad(0.078, 0.162, 0),
    ...[0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
    ...quad(0.07, 0.1517, 0.004),
    ...[0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
    ...[0, 0, 1, 0, 1, 1, 0, 1], // top left, top right, bottom right, bottom left
  ]);
  const indices = new Uint16Array([0, 3, 2, 0, 2, 1]); // anticlockwise seen from +z
  const bin = Buffer.concat([Buffer.from(floats.buffer), Buffer.from(indices.buffer)]);
  const view = (byteOffset: number, byteLength: number) => ({ buffer: 0, byteOffset, byteLength });
  const vec3 = (bufferView: number, half?: [number, number, number]) => ({
    bufferView,
    componentType: 5126,
    count: 4,
    type: "VEC3",
    ...(half ? { min: half.map((v) => -v), max: half } : {}),
  });
  const gltf = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0, 1] }],
    nodes: [
      { name: "Body", mesh: 0 },
      { name: "Screen", mesh: 1 },
    ],
    materials: [
      {
        pbrMetallicRoughness: { baseColorFactor: [0, 1, 0, 1], metallicFactor: 0, roughnessFactor: 1 },
        doubleSided: true,
      },
    ],
    meshes: [
      { primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 5, material: 0 }] },
      { primitives: [{ attributes: { POSITION: 2, NORMAL: 3, TEXCOORD_0: 4 }, indices: 5 }] },
    ],
    buffers: [{ byteLength: bin.length, uri: "test-phone.bin" }],
    bufferViews: [view(0, 48), view(48, 48), view(96, 48), view(144, 48), view(192, 32), view(224, 12)],
    accessors: [
      vec3(0, [0.039, 0.081, 0]),
      vec3(1),
      vec3(2, [0.035, 0.07585, 0.002]),
      vec3(3),
      { bufferView: 4, componentType: 5126, count: 4, type: "VEC2" },
      { bufferView: 5, componentType: 5123, count: 6, type: "SCALAR" },
    ],
  };
  writeFileSync(join(dir, "test-phone.bin"), bin);
  writeFileSync(join(dir, "test-phone.gltf"), JSON.stringify(gltf));
  const entry = {
    file: "test-phone.gltf",
    screen: "Screen",
    aspect: 0.4615,
    licence: "e2e/stage-fixture.ts",
  };
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({ devices: { "test-phone": entry } }));
}
