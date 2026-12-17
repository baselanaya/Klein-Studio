/**
 * Bought device models (decision 8), read from a gitignored folder through a manifest; docs/devices.md says what
 * a model must provide. Nothing here fetches from the network: the caller gives a URL on the editor's own server.
 */
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { screenMaterial } from "./devices.ts";

export type ManifestEntry = {
  /** A .glb or .gltf file in the same folder as the manifest. */
  file: string;
  /** The name of the mesh that is the screen. */
  screen: string;
  /** The part of texture space the screen's UVs use: [u0, v0, u1, v1], v downwards. Default the whole. */
  uv?: [number, number, number, number];
  /** Width over height of the lit screen. */
  aspect: number;
  /** Centimetres per model unit. Default 100 (a model in metres). */
  scale?: number;
  /** Degrees about x, y, z that turn the model to face +z, screen up. */
  rotation?: [number, number, number];
  /** Where the licence allowing real-time use in a distributed web app is written down. */
  licence: string;
};
export type DeviceAsset = { id: string; entry: ManifestEntry; scene: THREE.Group };

const FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.(glb|gltf)$/;
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Checks `assets/devices/manifest.json`: `{ "devices": { "<id>": ManifestEntry } }`. */
export function checkManifest(
  json: unknown,
): { ok: true; devices: Record<string, ManifestEntry> } | { ok: false; message: string } {
  const devices = (json as { devices?: unknown } | null)?.devices;
  if (typeof devices !== "object" || devices === null)
    return { ok: false, message: 'expected { "devices": { ... } }' };
  for (const [id, e] of Object.entries(devices as Record<string, Partial<ManifestEntry>>)) {
    const bad = (why: string) => ({ ok: false as const, message: `${id}: ${why}` });
    if (!ID.test(id)) return bad("an id is a-z, 0-9 and -, at most 40");
    if (typeof e.file !== "string" || !FILE.test(e.file))
      return bad("file is a .glb or .gltf name in the folder");
    if (typeof e.screen !== "string" || !e.screen) return bad("screen names the screen mesh");
    if (!num(e.aspect) || e.aspect <= 0) return bad("aspect is the screen's width over height");
    if (
      e.uv !== undefined &&
      !(Array.isArray(e.uv) && e.uv.length === 4 && e.uv.every((v) => num(v) && v >= 0 && v <= 1))
    )
      return bad("uv is [u0, v0, u1, v1], each 0..1");
    if (e.uv && !(e.uv[2] > e.uv[0] && e.uv[3] > e.uv[1]))
      return bad("uv runs from its first corner to its second");
    if (e.scale !== undefined && !(num(e.scale) && e.scale > 0)) return bad("scale is more than 0");
    if (
      e.rotation !== undefined &&
      !(Array.isArray(e.rotation) && e.rotation.length === 3 && e.rotation.every(num))
    )
      return bad("rotation is [x, y, z] in degrees");
    if (typeof e.licence !== "string" || !e.licence) return bad("licence says where the licence terms are");
  }
  return { ok: true, devices: devices as Record<string, ManifestEntry> };
}

/**
 * Loads one model: scaled to centimetres, turned to face +z, moved so the middle of its screen is the origin,
 * and its screen mesh given the screen material (named "screen" for the painter). Throws if there is no mesh of
 * that name.
 */
export async function loadDeviceAsset(id: string, entry: ManifestEntry, url: string): Promise<DeviceAsset> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${id}: ${entry.file} could not be read (${response.status})`);
  // the folder of the file, for a .gltf whose buffers are files beside it
  const gltf = await new GLTFLoader().parseAsync(
    await response.arrayBuffer(),
    url.slice(0, url.lastIndexOf("/") + 1),
  );
  const root = new THREE.Group();
  const model = gltf.scene;
  model.scale.setScalar(entry.scale ?? 100);
  const [rx, ry, rz] = (entry.rotation ?? [0, 0, 0]).map((d) => (d * Math.PI) / 180) as [
    number,
    number,
    number,
  ];
  model.rotation.set(rx, ry, rz);
  root.add(model);
  let screen: THREE.Mesh | undefined;
  model.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      o.castShadow = true;
      if (o.name === entry.screen) screen = o as THREE.Mesh;
    }
  });
  if (!screen) throw new Error(`${id}: the model has no mesh named "${entry.screen}"`);
  screen.material = screenMaterial();
  screen.castShadow = false;
  root.updateMatrixWorld(true);
  const centre = new THREE.Box3().setFromObject(screen).getCenter(new THREE.Vector3());
  model.position.sub(centre);
  screen.name = "screen";
  root.name = id;
  return { id, entry, scene: root };
}
