import { deviceSize } from "@klein/core";
import * as THREE from "three";
import { buildDevice, screenFit } from "../src/stage/devices.ts";
import { checkManifest, loadDeviceAsset, type ManifestEntry } from "../src/stage/gltf.ts";

const screenOf = (g: THREE.Object3D) => {
  let found: THREE.Mesh | undefined;
  g.traverse((o) => {
    if (o.name === "screen") found = o as THREE.Mesh;
  });
  if (!found) throw new Error("no screen");
  return found;
};

test.each(["phone", "tablet", "laptop"] as const)(
  "a %s has a screen the size deviceSize says, UVs 0..1",
  (model) => {
    const aspect = model === "laptop" ? 1.6 : 0.46;
    const g = buildDevice(model, "graphite", aspect);
    const screen = screenOf(g);
    screen.geometry.computeBoundingBox();
    const box = screen.geometry.boundingBox as THREE.Box3;
    const want = deviceSize(model, aspect).screen;
    expect(box.max.x - box.min.x).toBeCloseTo(want.w, 1);
    expect(box.max.y - box.min.y).toBeCloseTo(want.h, 1);
    const uv = screen.geometry.getAttribute("uv");
    const us = Array.from({ length: uv.count }, (_, i) => uv.getX(i));
    const vs = Array.from({ length: uv.count }, (_, i) => uv.getY(i));
    expect(Math.min(...us)).toBeCloseTo(0, 3);
    expect(Math.max(...us)).toBeCloseTo(1, 3);
    expect(Math.min(...vs)).toBeCloseTo(0, 3);
    expect(Math.max(...vs)).toBeCloseTo(1, 3);
    // the screen's middle is the device's origin
    g.updateMatrixWorld(true);
    const centre = new THREE.Box3().setFromObject(screen).getCenter(new THREE.Vector3());
    expect(centre.x).toBeCloseTo(0, 3);
    expect(centre.y).toBeCloseTo(0, 3);
  },
);

test("finishes differ in the body's metal", () => {
  const colour = (f: "graphite" | "silver" | "sand") => {
    let c = "";
    buildDevice("phone", f, 0.46).traverse((o) => {
      if (o.name === "body")
        c = ((o as THREE.Mesh).material as THREE.MeshPhysicalMaterial).color.getHexString();
    });
    return c;
  };
  expect(new Set([colour("graphite"), colour("silver"), colour("sand")]).size).toBe(3);
});

test("a frame covers the screen, cropped and never stretched", () => {
  expect(screenFit(0.5, 0.5)).toEqual({ repeat: [1, 1], offset: [0, 0] });
  // a wider frame shows its middle
  const wide = screenFit(1, 0.5);
  expect(wide.repeat[0]).toBeCloseTo(0.5);
  expect(wide.offset[0]).toBeCloseTo(0.25);
  expect(wide.repeat[1]).toBeCloseTo(1);
  // a screen using the right half of its texture space
  const half = screenFit(0.5, 0.5, [0.5, 0, 1, 1]);
  expect(0.5 * half.repeat[0] + half.offset[0]).toBeCloseTo(0);
  expect(1 * half.repeat[0] + half.offset[0]).toBeCloseTo(1);
});

test("a frame taller than the screen shows its middle, or from a scroll down, never past its end", () => {
  // a page four screens tall: a quarter of it shows
  expect(screenFit(0.4, 1.6).offset[1]).toBeCloseTo(0.375);
  expect(screenFit(0.4, 1.6, undefined, 0).offset[1]).toBeCloseTo(0);
  expect(screenFit(0.4, 1.6, undefined, 0.5).offset[1]).toBeCloseTo(0.5);
  expect(screenFit(0.4, 1.6, undefined, 0.9).offset[1]).toBeCloseTo(0.75);
});

const entry: ManifestEntry = { file: "phone.glb", screen: "Screen", aspect: 0.46, licence: "LICENCE.txt" };
test("the manifest is checked before anything is loaded", () => {
  expect(checkManifest({ devices: { "studio-phone": entry } }).ok).toBe(true);
  const bad = (e: Record<string, unknown>) => checkManifest({ devices: { x: { ...entry, ...e } } });
  expect(bad({ screen: "" })).toMatchObject({ ok: false, message: expect.stringContaining("screen") });
  expect(bad({ uv: [0, 0, 1.5, 1] })).toMatchObject({ ok: false, message: expect.stringContaining("uv") });
  expect(bad({ file: "../phone.glb" })).toMatchObject({
    ok: false,
    message: expect.stringContaining("file"),
  });
  expect(bad({ file: "sub/phone.glb" }).ok).toBe(false);
  expect(bad({ licence: undefined }).ok).toBe(false);
  expect(checkManifest({ devices: { "Bad Id": entry } }).ok).toBe(false);
  expect(checkManifest([]).ok).toBe(false);
});

/** A glTF with two meshes, "Body" and "Screen", each one triangle; its buffer inline. */
function tinyGltf(): string {
  const positions = new Float32Array([0, 0, 0, 0.07, 0, 0, 0, 0.15, 0]);
  const b64 = Buffer.from(positions.buffer).toString("base64");
  const prim = { attributes: { POSITION: 0 } };
  return JSON.stringify({
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0, 1] }],
    nodes: [
      { name: "Body", mesh: 0 },
      { name: "Screen", mesh: 1, translation: [0.01, 0.02, 0.004] },
    ],
    meshes: [{ primitives: [prim] }, { primitives: [prim] }],
    buffers: [{ byteLength: 36, uri: `data:application/octet-stream;base64,${b64}` }],
    bufferViews: [{ buffer: 0, byteLength: 36 }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [0.07, 0.15, 0] },
    ],
  });
}

// three's file loader reports progress with the browser's ProgressEvent, which Node lacks
globalThis.ProgressEvent ??= class extends Event {
  lengthComputable = false;
  loaded = 0;
  total = 0;
} as unknown as typeof ProgressEvent;

test("a bought model is scaled to centimetres, centred on its screen, and its screen takes the design", async () => {
  const url = `data:model/gltf+json;base64,${Buffer.from(tinyGltf()).toString("base64")}`;
  const asset = await loadDeviceAsset("tiny", { ...entry, file: "tiny.gltf" }, url);
  const screen = screenOf(asset.scene);
  expect((screen.material as THREE.MeshBasicMaterial).toneMapped).toBe(false);
  asset.scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(screen);
  expect(box.max.y - box.min.y).toBeCloseTo(15, 3); // 0.15 m
  const centre = box.getCenter(new THREE.Vector3());
  expect(centre.length()).toBeCloseTo(0, 3);
  await expect(loadDeviceAsset("tiny", { ...entry, screen: "Nope" }, url)).rejects.toThrow(
    /no mesh named "Nope"/,
  );
});
