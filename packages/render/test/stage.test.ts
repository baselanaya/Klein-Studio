import {
  type DeviceModel,
  deviceSize,
  type Id,
  type ResolvedStage,
  suggestCamera,
  type Vec3,
} from "@klein/core";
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

const FRAMES = [
  ["phone", 390 / 844],
  ["tablet", 0.75],
  ["laptop", 1440 / 900],
  ["laptop", 1440 / 4200], // a whole landing page
] as const;

/** The device as built, its matrices worked out. */
const built = (model: DeviceModel, aspect: number, rotation: Vec3 = [0, 0, 0]) => {
  const g = buildDevice(model, "graphite", aspect);
  g.rotation.set(...(rotation.map((d) => (d * Math.PI) / 180) as [number, number, number]), "XYZ");
  g.updateMatrixWorld(true);
  return g;
};
/** Every vertex of the device's meshes, where it is: what a picture of it must hold. */
const vertices = (g: THREE.Object3D) => {
  const out: THREE.Vector3[] = [];
  g.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const at = o.geometry.getAttribute("position");
    for (let i = 0; i < at.count; i++)
      out.push(new THREE.Vector3().fromBufferAttribute(at, i).applyMatrix4(o.matrixWorld));
  });
  return out;
};
/** The screen's corners where they are, and the middles of its left and right edges. */
const screenPoints = (g: THREE.Object3D) => {
  const screen = screenOf(g);
  screen.geometry.computeBoundingBox();
  const b = screen.geometry.boundingBox as THREE.Box3;
  const at = (x: number, y: number) => new THREE.Vector3(x, y, 0).applyMatrix4(screen.matrixWorld);
  const mid = (b.min.y + b.max.y) / 2;
  return {
    top: [at(b.min.x, b.max.y), at(b.max.x, b.max.y)],
    middle: [at(b.min.x, mid), at(b.max.x, mid)],
    bottom: [at(b.min.x, b.min.y), at(b.max.x, b.min.y)],
    normal: new THREE.Vector3(0, 0, 1).transformDirection(screen.matrixWorld),
  };
};
/** A stage with one device at the origin, showing a frame of this aspect. */
const stageWith = (model: DeviceModel, aspect: number, rotation: Vec3 = [0, 0, 0]): ResolvedStage => ({
  environment: "studio",
  floor: -10,
  shadow: 0.45,
  bloom: 0,
  camera: { position: [0, 4, 60], lookAt: [0, 0, 0], fov: 30, focus: 0, aperture: 0, roll: 0 },
  devices: [
    {
      addr: "n_device" as Id,
      model,
      finish: "graphite",
      position: [0, 0, 0],
      rotation,
      screen: {
        size: { w: 1000 * aspect, h: 1000 },
        t: 0,
        duration: 0,
        fps: 0,
        background: "#000000FF",
        stage: null,
        layers: [],
      },
    },
  ],
});
/** Where points land in a picture of this aspect from a pose, as three draws it: -1 to 1 across and up is in it. */
const seen = (
  pose: { position: readonly number[]; lookAt: readonly number[]; fov: number },
  points: readonly THREE.Vector3[],
  aspect = 16 / 9,
) => {
  const camera = new THREE.PerspectiveCamera(pose.fov, aspect, 0.1, 10_000);
  camera.position.set(...(pose.position as [number, number, number]));
  camera.lookAt(...(pose.lookAt as [number, number, number]));
  camera.updateMatrixWorld();
  const ndc = points.map((p) => p.clone().project(camera));
  const xs = ndc.map((p) => p.x);
  const ys = ndc.map((p) => p.y);
  return {
    ndc,
    left: Math.min(...xs),
    right: Math.max(...xs),
    bottom: Math.min(...ys),
    top: Math.max(...ys),
    /** The larger of the share of the picture's width and of its height that the points span. */
    span: Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 2,
  };
};

test.each(FRAMES)(
  "a %s's box (frame %f) is where deviceSize says, within half a centimetre",
  (model, aspect) => {
    const box = new THREE.Box3().setFromObject(built(model, aspect));
    const { body, center } = deviceSize(model, aspect);
    const size = box.getSize(new THREE.Vector3()).toArray();
    const middle = box.getCenter(new THREE.Vector3()).toArray();
    for (const i of [0, 1, 2] as const) {
      expect(Math.abs(size[i] - body[i]), `size on axis ${i}`).toBeLessThan(0.5);
      expect(Math.abs(middle[i] - center[i]), `middle on axis ${i}`).toBeLessThan(0.5);
    }
  },
);

test.each(FRAMES)(
  "every whole-device pose keeps the %s (frame %f) in the picture, filling most of it",
  (model, aspect) => {
    const box = vertices(built(model, aspect));
    for (const view of ["front", "hero-left", "hero-right", "top-down"] as const) {
      const s = seen(suggestCamera(stageWith(model, aspect), null, view, 0.8), box);
      expect(
        Math.max(-s.left, s.right, -s.bottom, s.top),
        `${view}: the device reaches past the edge`,
      ).toBeLessThan(1);
      expect(s.span, `${view}: the device fills less than most of the picture`).toBeGreaterThan(0.7);
    }
  },
);

test("a turned device is framed as it is turned, in a picture of any shape", () => {
  const box = vertices(built("laptop", 1.6, [0, 50, 0]));
  for (const aspect of [16 / 9, 9 / 16, 1])
    for (const view of ["front", "hero-left", "hero-right"] as const) {
      const pose = suggestCamera(stageWith("laptop", 1.6, [0, 50, 0]), null, view, 0.8, aspect);
      const s = seen(pose, box, aspect);
      expect(Math.max(-s.left, s.right, -s.bottom, s.top), `${view} at ${aspect.toFixed(2)}`).toBeLessThan(1);
      expect(s.span, `${view} at ${aspect.toFixed(2)}`).toBeGreaterThan(0.7);
    }
});

test.each(FRAMES)(
  "the screen pose shows the %s's screen (frame %f) face on, filling the picture",
  (model, aspect) => {
    const g = built(model, aspect);
    const p = screenPoints(g);
    const pose = suggestCamera(stageWith(model, aspect), null, "screen", 0.8);
    const s = seen(pose, [...p.top, ...p.bottom]);
    expect(s.span).toBeCloseTo(0.8, 2);
    expect((s.left + s.right) / 2).toBeCloseTo(0, 2);
    expect((s.top + s.bottom) / 2).toBeCloseTo(0, 2);
    // the camera looks straight at the screen
    const middle = new THREE.Box3().setFromPoints([...p.top, ...p.bottom]).getCenter(new THREE.Vector3());
    const toward = new THREE.Vector3(...pose.position).sub(middle).normalize();
    expect(toward.dot(p.normal)).toBeCloseTo(1, 3);
  },
);

test.each(FRAMES)(
  "the close-up fills the picture's height with the top half of the %s's screen (frame %f)",
  (model, aspect) => {
    const p = screenPoints(built(model, aspect));
    const pose = suggestCamera(stageWith(model, aspect), null, "close-up", 0.8);
    const top = seen(pose, p.top);
    const middle = seen(pose, p.middle);
    expect(top.top).toBeLessThan(1); // the screen's top edge is in the picture
    expect((top.top - middle.bottom) / 2).toBeCloseTo(0.8, 1);
    // and the middle of the top edge is in the middle of the picture, across
    expect((top.left + top.right) / 2).toBeGreaterThan(-0.2);
    expect((top.left + top.right) / 2).toBeLessThan(0.2);
  },
);

test.each(FRAMES)(
  "device-left and device-right put the %s (frame %f) in one half, leaving the other for a headline",
  (model, aspect) => {
    const box = vertices(built(model, aspect));
    const left = seen(suggestCamera(stageWith(model, aspect), null, "device-left", 0.8), box);
    const right = seen(suggestCamera(stageWith(model, aspect), null, "device-right", 0.8), box);
    expect(left.left).toBeGreaterThan(-1);
    expect(left.right).toBeLessThan(0);
    expect(right.left).toBeGreaterThan(0);
    expect(right.right).toBeLessThan(1);
    for (const s of [left, right]) {
      expect(Math.max(-s.bottom, s.top)).toBeLessThan(1);
      // it fills most of its half: 80% of the half's width or of the picture's height
      expect(Math.max((s.right - s.left) / 2 / 0.5, (s.top - s.bottom) / 2)).toBeGreaterThan(0.7);
    }
  },
);

test("a whole landing page on a laptop gets a 16:10 screen: a 1440 px page shows 900 px of its height", () => {
  const page = 1440 / 4200;
  const { screen } = deviceSize("laptop", page);
  expect(screen.w / screen.h).toBeCloseTo(1.6, 5);
  // the painter's crop: the share of the frame's height on the screen
  expect(screenFit(page, screen.w / screen.h).repeat[1] * 4200).toBeCloseTo(900, 3);
  // a long mobile page on a phone shows as a phone's screen does, 390 x 844
  const phone = deviceSize("phone", 390 / 3000).screen;
  expect(phone.w / phone.h).toBeCloseTo(390 / 844, 5);
  // a frame shaped like a screen keeps its shape
  const own = deviceSize("laptop", 1440 / 1080).screen;
  expect(own.w / own.h).toBeCloseTo(1440 / 1080, 5);
});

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

test("a browser that gives no WebGL says so, and that the document is fine (M20 benchmark)", async () => {
  const { createStagePainter } = await import("../src/stage/painter.ts");
  const canvas = {
    addEventListener() {},
    removeEventListener() {},
    getContext: () => null,
  } as unknown as HTMLCanvasElement;
  let said = "";
  try {
    createStagePainter({ canvas, screen: () => new Uint8Array(4) });
  } catch (e) {
    said = (e as Error).message;
  }
  expect(said).toMatch(
    /^the browser that paints 3D could not start WebGL \(.*Error creating WebGL context.*\).+The document is fine/,
  );
  // whole, past the 300 characters of a render tab's failure that the daemon keeps
  expect(said.length).toBeLessThanOrEqual(300);
});

test("a read that finds nothing, as on a lost context, is no picture, not a black stage (M20 review)", async () => {
  const { readStage } = await import("../src/stage/painter.ts");
  // 1 x 2, red at the bottom as GL reads it, blue on top; `said`: whether the browser says the context is lost yet
  const gl = (read: boolean, said = !read) =>
    ({
      RGBA: 0x1908,
      UNSIGNED_BYTE: 0x1401,
      readPixels(_x: number, _y: number, _w: number, _h: number, _f: number, _t: number, out: Uint8Array) {
        if (read) out.set([255, 0, 0, 255, 0, 0, 255, 255]);
      },
      isContextLost: () => said,
    }) as unknown as WebGL2RenderingContext;
  expect([...(readStage(gl(true), 1, 2) ?? [])]).toEqual([0, 0, 255, 255, 255, 0, 0, 255]);
  expect(readStage(gl(false), 1, 2)).toBeNull();
  // Chrome says a context is lost in a task of its own, after the read that found nothing
  expect(readStage(gl(false, false), 1, 2)).toBeNull();
});
