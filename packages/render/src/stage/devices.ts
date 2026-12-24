/**
 * Procedural devices: a generic phone, tablet and laptop, built around the screen they show. No logos and no
 * cut-out copied from a product (risks.md R7): rounded slabs, glass, a metal band, a lens, a hinge. Centimetres;
 * the device's origin is the middle of its screen and the screen faces +z.
 */
import { type DeviceModel, deviceSize, LID_TILT } from "@klein/core";
import * as THREE from "three";

export type Finish = "graphite" | "silver" | "sand";

/** Metal for the band and the back, per finish. */
const METAL: Record<Finish, { color: string; roughness: number }> = {
  graphite: { color: "#585B62", roughness: 0.3 },
  silver: { color: "#C8CACE", roughness: 0.3 },
  sand: { color: "#C9B59C", roughness: 0.32 },
};
/** Frosted back glass, a shade of the metal. */
const BACK: Record<Finish, string> = { graphite: "#3A3C41", silver: "#D9DADC", sand: "#D8C8B4" };

/** A rounded rectangle centred on the origin. */
export function roundedRect(w: number, h: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  const [x, y] = [-w / 2, -h / 2];
  const k = Math.min(r, w / 2, h / 2);
  s.moveTo(x + k, y);
  s.lineTo(x + w - k, y);
  s.quadraticCurveTo(x + w, y, x + w, y + k);
  s.lineTo(x + w, y + h - k);
  s.quadraticCurveTo(x + w, y + h, x + w - k, y + h);
  s.lineTo(x + k, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - k);
  s.lineTo(x, y + k);
  s.quadraticCurveTo(x, y, x + k, y);
  return s;
}

/** A flat rounded rectangle whose UVs run 0..1 across it, v downwards: row 0 of an image is its top edge. */
function screenGeometry(w: number, h: number, r: number): THREE.ShapeGeometry {
  const g = new THREE.ShapeGeometry(roundedRect(w, h, r), 12);
  const pos = g.getAttribute("position");
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = (pos.getX(i) + w / 2) / w;
    uv[i * 2 + 1] = (h / 2 - pos.getY(i)) / h;
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return g;
}

/** A slab with rounded corners and softened edges, `d` deep, centred on the origin, faces on ±z. */
function slab(w: number, h: number, d: number, r: number, edge: number): THREE.ExtrudeGeometry {
  const e = Math.min(edge, d / 2 - 0.01);
  const g = new THREE.ExtrudeGeometry(roundedRect(w - 2 * e, h - 2 * e, Math.max(0.01, r - e)), {
    depth: d - 2 * e,
    bevelEnabled: true,
    bevelThickness: e,
    bevelSize: e,
    bevelSegments: 5,
    curveSegments: 16,
  });
  g.translate(0, 0, -(d - 2 * e) / 2);
  return g;
}

const metal = (f: Finish) =>
  new THREE.MeshPhysicalMaterial({
    color: METAL[f].color,
    metalness: 1,
    roughness: METAL[f].roughness,
    clearcoat: 0.3,
    clearcoatRoughness: 0.2,
  });
const glass = () =>
  // a full-strength mirror catches the key light as a white band across the bezel, face on
  new THREE.MeshPhysicalMaterial({
    color: "#060608",
    metalness: 0,
    roughness: 0.08,
    specularIntensity: 0.25,
    clearcoat: 0.15,
    clearcoatRoughness: 0.05,
    envMapIntensity: 0.6,
  });
const frosted = (f: Finish) =>
  new THREE.MeshPhysicalMaterial({ color: BACK[f], metalness: 0.2, roughness: 0.55, clearcoat: 0.6 });
/** The screen: its own light, not lit or tone mapped, so the design's colours come through as designed. */
export const screenMaterial = () => new THREE.MeshBasicMaterial({ color: "#000000", toneMapped: false });

const mesh = (geometry: THREE.BufferGeometry, material: THREE.Material, name = "") => {
  const m = new THREE.Mesh(geometry, material);
  m.name = name;
  m.castShadow = true;
  m.receiveShadow = false;
  return m;
};

/** A phone or a tablet: a slab, a glass front, the screen, buttons on the side, a lens on the back. */
function handheld(model: "phone" | "tablet", finish: Finish, aspect: number): THREE.Group {
  const { body, screen, bezel } = deviceSize(model, aspect);
  const [w, h, d] = body;
  const corner = model === "phone" ? 1.15 : 1.6;
  const g = new THREE.Group();
  g.add(mesh(slab(w, h, d, corner, model === "phone" ? 0.16 : 0.12), metal(finish), "body"));
  const front = mesh(
    new THREE.ShapeGeometry(roundedRect(w - 0.12, h - 0.12, corner - 0.06), 16),
    glass(),
    "glass",
  );
  front.position.z = d / 2 + 0.002;
  g.add(front);
  const back = mesh(
    new THREE.ShapeGeometry(roundedRect(w - 0.2, h - 0.2, corner - 0.1), 16),
    frosted(finish),
    "back",
  );
  back.position.z = -d / 2 - 0.002;
  back.rotation.y = Math.PI;
  g.add(back);
  const shown = mesh(
    screenGeometry(screen.w, screen.h, Math.max(0.1, corner - bezel)),
    screenMaterial(),
    "screen",
  );
  shown.position.z = d / 2 + 0.004;
  shown.castShadow = false;
  g.add(shown);
  // buttons: one long on the right, two on the left
  const button = (len: number, y: number, side: 1 | -1) => {
    const b = mesh(slab(0.12, len, 0.28, 0.06, 0.04), metal(finish), "button");
    b.rotation.y = Math.PI / 2;
    b.position.set(side * (w / 2 + 0.03), y, 0);
    g.add(b);
  };
  if (model === "phone") {
    button(1.9, h * 0.17, 1);
    button(1.2, h * 0.22, -1);
    button(1.2, h * 0.13, -1);
  } else button(1.4, h / 2 - 2.2, 1);
  // one lens in a raised ring, top left of the back
  const lensR = model === "phone" ? 0.55 : 0.4;
  const ring = mesh(new THREE.CylinderGeometry(lensR + 0.12, lensR + 0.12, 0.12, 48), metal(finish), "lens");
  ring.rotation.x = Math.PI / 2;
  ring.position.set(w / 2 - 1.3, h / 2 - 1.3, -d / 2 - 0.06);
  const lens = mesh(new THREE.CylinderGeometry(lensR, lensR, 0.14, 48), glass(), "lens-glass");
  lens.rotation.x = Math.PI / 2;
  lens.position.copy(ring.position);
  lens.position.z -= 0.01;
  g.add(ring, lens);
  return g;
}

/** A laptop: the lid leaning back LID_TILT degrees on a hinge, the base in front with keys and a trackpad. */
function laptop(finish: Finish, aspect: number): THREE.Group {
  const { screen, body } = deviceSize("laptop", aspect);
  const w = body[0];
  const lidH = screen.h + 1.6;
  const baseD = lidH + 1;
  const thick = 1.4;
  const hinge = new THREE.Group();
  // the lid, from the hinge up, its screen facing +z
  const lid = new THREE.Group();
  lid.rotation.x = (-LID_TILT * Math.PI) / 180;
  hinge.add(lid);
  const back = mesh(slab(w, lidH, 0.6, 1, 0.12), metal(finish), "lid");
  back.position.set(0, lidH / 2, -0.3);
  const front = mesh(new THREE.ShapeGeometry(roundedRect(w - 0.1, lidH - 0.1, 0.95), 16), glass(), "glass");
  front.position.set(0, lidH / 2, 0.002);
  const shown = mesh(screenGeometry(screen.w, screen.h, 0.15), screenMaterial(), "screen");
  shown.position.set(0, 1 + screen.h / 2, 0.004);
  shown.castShadow = false;
  lid.add(back, front, shown);
  // the base, lying in front of the hinge
  const base = mesh(slab(w, baseD, thick, 1, 0.3), metal(finish), "base");
  base.rotation.x = -Math.PI / 2;
  base.position.set(0, -thick / 2, baseD / 2 - 0.2);
  const keys = mesh(
    new THREE.ShapeGeometry(roundedRect(w - 4, baseD * 0.42, 0.4), 8),
    new THREE.MeshPhysicalMaterial({ color: "#141518", roughness: 0.7 }),
    "keys",
  );
  keys.rotation.x = -Math.PI / 2;
  keys.position.set(0, 0.002, baseD * 0.3);
  const pad = mesh(
    new THREE.ShapeGeometry(roundedRect(w * 0.38, baseD * 0.3, 0.5), 8),
    new THREE.MeshPhysicalMaterial({ ...METAL[finish], metalness: 0.9, roughness: 0.45 }),
    "trackpad",
  );
  pad.rotation.x = -Math.PI / 2;
  pad.position.set(0, 0.002, baseD * 0.72);
  hinge.add(base, keys, pad);
  // the origin is the middle of the screen
  hinge.updateMatrixWorld(true);
  const centre = shown.getWorldPosition(new THREE.Vector3());
  hinge.position.sub(centre);
  const g = new THREE.Group();
  g.add(hinge);
  return g;
}

/** A device ready to place: a group whose child named "screen" takes the frame's texture. */
export function buildDevice(model: DeviceModel, finish: Finish, aspect: number): THREE.Group {
  const g = model === "laptop" ? laptop(finish, aspect) : handheld(model, finish, aspect);
  g.name = model;
  return g;
}

/**
 * Where a frame's image lands on a screen: the frame covers the screen (cropped, never stretched), inside the
 * part of the texture space the screen's UVs use, [u0, v0, u1, v1]. A frame taller than the screen shows its
 * middle, or from `top` (a share of its height) down as far as it goes.
 */
export function screenFit(
  frameAspect: number,
  screenAspect: number,
  uv: readonly [number, number, number, number] = [0, 0, 1, 1],
  top?: number,
): { repeat: [number, number]; offset: [number, number] } {
  let [rx, ry] = [1, 1];
  if (frameAspect > screenAspect) rx = screenAspect / frameAspect;
  else ry = frameAspect / screenAspect;
  const [u0, v0, u1, v1] = uv;
  // texture coordinate = uv * repeat + offset: map [u0, u1] onto the middle `rx` of the image
  const sx = rx / (u1 - u0);
  const sy = ry / (v1 - v0);
  // v runs down the image, as its rows do
  const down = top === undefined ? (1 - ry) / 2 : Math.min(Math.max(top, 0), 1 - ry);
  return { repeat: [sx, sy], offset: [(1 - rx) / 2 - u0 * sx, down - v0 * sy] };
}
