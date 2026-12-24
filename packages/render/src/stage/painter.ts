/**
 * The stage painter: a ResolvedStage to pixels with three.js on WebGL2 (architecture §5). Browser only. It keeps
 * the devices and their screen textures between frames, so a camera move only re-renders, and a design change
 * re-uploads only the screen that changed.
 */
import { deviceSize, type ResolvedDevice, type ResolvedScene, type ResolvedStage } from "@klein/core";
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { BokehPass } from "three/addons/postprocessing/BokehPass.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { buildDevice, screenFit } from "./devices.ts";
import type { DeviceAsset } from "./gltf.ts";

export { buildDevice, screenFit } from "./devices.ts";
export type { DeviceAsset, ManifestEntry } from "./gltf.ts";
export { checkManifest, loadDeviceAsset } from "./gltf.ts";

export interface StagePainter {
  /** Draws the stage at w × h pixels, the scene's background behind it, and returns the canvas it drew on. */
  render(stage: ResolvedStage, background: string, w: number, h: number): HTMLCanvasElement | OffscreenCanvas;
  /** RGBA, rows top first, of what `render` just drew. Call it straight after `render`. */
  pixels(): Uint8Array;
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  /** True once the browser has taken the WebGL context away (a GPU reset, a watchdog): make a new painter. */
  readonly lost: boolean;
  dispose(): void;
}

/** The light per environment: how strong the room's reflections are, and the key light's colour and strength. */
const LIGHT = {
  studio: { env: 1.1, key: "#FFFFFF", keyI: 2.4, fill: 0.35, rim: 2.2 },
  soft: { env: 1.4, key: "#FFF4E8", keyI: 1.2, fill: 0.5, rim: 1.2 },
  night: { env: 0.4, key: "#AFC2FF", keyI: 2.6, fill: 0.1, rim: 3 },
} as const;
/** The longest side a screen texture gets, and how many texture pixels per design pixel below that. */
const SCREEN_MAX = 2048;
const SCREEN_DENSITY = 2;

type Placed = {
  key: string;
  group: THREE.Group;
  screen: THREE.Mesh;
  texture?: THREE.DataTexture;
  shown?: ResolvedScene | null;
};

/** The daemon reads WebGL in a failed paint's words as the machine's doing (tools.ts, `no-webgl`). */
const noWebgl = (what: string) =>
  new Error(
    `the browser that paints 3D ${what}, so this machine cannot paint a stage now. The document is fine, and 2D stills still paint`,
  );

/**
 * three's renderer, or an error that says why there is none: the machine's, not the document's. An agent told only
 * three's words changed the scene's size, lights and bloom to get a picture, and was refused 9 times (M20's
 * benchmark).
 */
function webgl(params: THREE.WebGLRendererParameters): THREE.WebGLRenderer {
  try {
    return new THREE.WebGLRenderer(params);
  } catch (e) {
    throw noWebgl(`could not start WebGL (${(e as Error).message})`);
  }
}
/**
 * What `gl` drew, RGBA rows top first, or null if nothing was read: on a lost context three draws nothing and
 * readPixels reads zeros, a black stage an agent would blame on the scene.
 */
export function readStage(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  w: number,
  h: number,
): Uint8Array | null {
  const raw = new Uint8Array(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, raw);
  // the context has no alpha (createStagePainter), so a pixel read is opaque. Chrome may say the context is lost
  // only in a later task, after a read that found nothing
  if (gl.isContextLost() || raw[3] === 0) return null;
  // GL's rows run bottom first
  const out = new Uint8Array(raw.length);
  const row = w * 4;
  for (let y = 0; y < h; y++) out.set(raw.subarray((h - 1 - y) * row, (h - y) * row), y * row);
  return out;
}

export function createStagePainter(opts: {
  canvas?: HTMLCanvasElement | OffscreenCanvas;
  /** The 2D painter for a screen: RGBA rows top first, w × h. */
  screen(scene: ResolvedScene, w: number, h: number): Uint8Array;
  /** Bought models by id (gltf.ts); a device whose asset is not here is drawn procedurally. */
  models?: ReadonlyMap<string, DeviceAsset>;
}): StagePainter {
  const canvas = opts.canvas ?? document.createElement("canvas");
  let lost = false;
  canvas.addEventListener("webglcontextlost", () => {
    lost = true;
  });
  const renderer = webgl({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: "high-performance",
    // the canvas is read after drawing (by CanvasKit, by readPixels): without this a browser may have cleared it
    preserveDrawingBuffer: true,
  });
  renderer.setPixelRatio(1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // Khronos PBR Neutral leaves colours below its knee as they are: the scene's background and a design's dark
  // greys come out as designed, and only highlights roll off
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.VSMShadowMap; // a blurred shadow map: the soft contact shadow of a studio

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  scene.environment = pmrem.fromScene(room, 0.04).texture;
  room.dispose();
  const camera = new THREE.PerspectiveCamera(30, 16 / 9, 1, 10_000);

  const key = new THREE.DirectionalLight("#FFFFFF", 2);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.radius = 14;
  key.shadow.blurSamples = 16;
  key.shadow.bias = -0.0004;
  Object.assign(key.shadow.camera, { left: -60, right: 60, top: 60, bottom: -60, near: 1, far: 400 });
  scene.add(key, key.target);
  const fill = new THREE.HemisphereLight("#FFFFFF", "#202024", 0.3);
  // a light from behind and above, that draws the edge of a dark device against a dark background
  const rim = new THREE.DirectionalLight("#FFFFFF", 1.4);
  scene.add(fill, rim, rim.target);
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(1000, 1000),
    new THREE.ShadowMaterial({ opacity: 0.45 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const composer = new EffectComposer(renderer);
  const passes = {
    render: new RenderPass(scene, camera),
    // Up to white nothing changes (the screen and the background are as designed); above it a soft shoulder
    // tops out at 2, so a glint on glass glows a little instead of flooding the frame.
    shoulder: new ShaderPass({
      uniforms: { tDiffuse: { value: null } },
      vertexShader:
        "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv;
        void main() {
          vec4 c = texture2D(tDiffuse, vUv);
          vec3 over = max(c.rgb - 1.0, 0.0);
          gl_FragColor = vec4(min(c.rgb, 1.0) + over / (1.0 + over), c.a);
        }`,
    }),
    bokeh: new BokehPass(scene, camera, { focus: 60, aperture: 0, maxblur: 0.012 }),
    // threshold 1: only highlights brighter than white glow. A screen is at most white, so a light design is not
    // washed out by its own glow (it was, at 0.82).
    bloom: new UnrealBloomPass(new THREE.Vector2(256, 256), 0.2, 0.45, 1),
    output: new OutputPass(),
  };
  composer.addPass(passes.render);
  composer.addPass(passes.shoulder);
  composer.addPass(passes.bokeh);
  composer.addPass(passes.bloom);
  composer.addPass(passes.output);

  const placed = new Map<string, Placed>();
  const background = new THREE.Color();
  let size = { w: 0, h: 0 };

  const screenAspect = (d: ResolvedDevice, asset: DeviceAsset | undefined) =>
    asset
      ? asset.entry.aspect
      : (() => {
          const s = deviceSize(d.model, d.screen ? d.screen.size.w / d.screen.size.h : 0.5).screen;
          return s.w / s.h;
        })();

  /** The device's meshes, made once per model, finish and shape. */
  const deviceFor = (d: ResolvedDevice): Placed => {
    const asset = d.asset ? opts.models?.get(d.asset) : undefined;
    const aspect = d.screen ? d.screen.size.w / d.screen.size.h : 0.5;
    const shape = asset ? `asset ${asset.id}` : `${d.model} ${d.finish} ${aspect.toFixed(3)}`;
    let p = placed.get(d.addr);
    if (p?.key !== shape) {
      if (p) {
        scene.remove(p.group);
        p.texture?.dispose();
      }
      const group = asset ? (asset.scene.clone(true) as THREE.Group) : buildDevice(d.model, d.finish, aspect);
      let screen: THREE.Mesh | undefined;
      group.traverse((o) => {
        if (o.name === "screen") screen = o as THREE.Mesh;
      });
      if (asset && screen) screen.material = (screen.material as THREE.Material).clone(); // not shared between copies
      p = { key: shape, group, screen: screen as THREE.Mesh };
      placed.set(d.addr, p);
      scene.add(group);
    }
    // the screen: drawn again only when the frame's picture is a new one
    if (p.shown !== d.screen) {
      p.shown = d.screen;
      const material = p.screen.material as THREE.MeshBasicMaterial;
      if (d.screen) {
        const fit = Math.min(SCREEN_DENSITY, SCREEN_MAX / Math.max(d.screen.size.w, d.screen.size.h));
        const w = Math.max(1, Math.round(d.screen.size.w * fit));
        const h = Math.max(1, Math.round(d.screen.size.h * fit));
        const data = opts.screen(d.screen, w, h);
        if (!p.texture || p.texture.image.width !== w || p.texture.image.height !== h) {
          p.texture?.dispose();
          p.texture = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
          p.texture.colorSpace = THREE.SRGBColorSpace;
          p.texture.generateMipmaps = true;
          p.texture.minFilter = THREE.LinearMipmapLinearFilter;
          p.texture.magFilter = THREE.LinearFilter;
          p.texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
        } else p.texture.image.data = data;
        p.texture.needsUpdate = true;
        material.map = p.texture;
        material.color.set("#FFFFFF");
      } else {
        material.map = null;
        material.color.set("#050507"); // a screen that is off
      }
      material.needsUpdate = true;
    }
    // where on the frame the screen looks: each frame, as a scroll moves it with the same picture
    if (d.screen && p.texture) {
      const top = d.scroll === undefined ? undefined : d.scroll / d.screen.size.h;
      const { width, height } = p.texture.image;
      const { repeat, offset } = screenFit(width / height, screenAspect(d, asset), asset?.entry.uv, top);
      p.texture.repeat.set(...repeat);
      p.texture.offset.set(...offset);
    }
    return p;
  };

  const rad = (deg: number) => (deg * Math.PI) / 180;
  const lowest = new THREE.Box3();
  function render(stage: ResolvedStage, bg: string, w: number, h: number) {
    if (w !== size.w || h !== size.h) {
      size = { w, h };
      renderer.setSize(w, h, false);
      composer.setSize(w, h);
    }
    // devices
    const seen = new Set<string>();
    for (const d of stage.devices) {
      seen.add(d.addr);
      const p = deviceFor(d);
      p.group.position.set(...d.position);
      p.group.rotation.set(rad(d.rotation[0]), rad(d.rotation[1]), rad(d.rotation[2]), "XYZ");
    }
    for (const [addr, p] of placed)
      if (!seen.has(addr)) {
        scene.remove(p.group);
        p.texture?.dispose();
        placed.delete(addr);
      }
    // light and floor
    const light = LIGHT[stage.environment];
    scene.environmentIntensity = light.env;
    key.color.set(light.key);
    key.intensity = light.keyI;
    fill.intensity = light.fill;
    const { lookAt, position } = stage.camera;
    key.target.position.set(...lookAt);
    key.position.set(lookAt[0] + 40, lookAt[1] + 90, lookAt[2] + 50);
    rim.intensity = light.rim;
    rim.target.position.set(...lookAt);
    rim.position.set(lookAt[0] - 50, lookAt[1] + 60, lookAt[2] - 80);
    // a floor through a device draws its contact shadow as a line across it (a laptop's base is 14 cm below the
    // middle of its screen, under the default -10), so it drops to the lowest device's bottom
    let bottom = stage.floor;
    for (const p of placed.values()) bottom = Math.min(bottom, lowest.setFromObject(p.group).min.y);
    floor.position.y = bottom;
    (floor.material as THREE.ShadowMaterial).opacity = stage.shadow;
    floor.visible = stage.shadow > 0;
    background.set(bg.slice(0, 7));
    scene.background = background;
    // camera: a position on its target is moved off it, and straight down keeps a usable up
    camera.fov = stage.camera.fov;
    camera.aspect = w / h;
    camera.position.set(...position);
    const at = new THREE.Vector3(...lookAt);
    if (camera.position.distanceTo(at) < 1e-3) at.z -= 1;
    const dir = at.clone().sub(camera.position).normalize();
    camera.up.set(0, 1, 0);
    if (Math.abs(dir.y) > 0.999) camera.up.set(0, 0, -1);
    camera.lookAt(at);
    camera.rotateZ((stage.camera.roll * Math.PI) / 180);
    const distance = camera.position.distanceTo(at);
    camera.near = Math.max(0.5, distance / 200);
    camera.far = distance * 20 + 500;
    camera.updateProjectionMatrix();
    // effects: off when not asked for, so a plain stage is one render pass
    passes.bokeh.enabled = stage.camera.aperture > 0;
    const u = passes.bokeh.uniforms as Record<string, { value: number }>;
    (u.focus as { value: number }).value = stage.camera.focus > 0 ? stage.camera.focus : distance;
    (u.aperture as { value: number }).value = stage.camera.aperture * 0.0012;
    (u.aspect as { value: number }).value = w / h;
    passes.bloom.enabled = stage.bloom > 0;
    passes.bloom.strength = stage.bloom;
    if (passes.bokeh.enabled || passes.bloom.enabled) {
      // The composer tone maps in its last pass, over every pixel: Neutral's toe would crush the background and a
      // screen's darks (#0D0E11 came out #000105), and the screen is drawn as designed, untoned. So no tone
      // mapping there: below its knee Neutral is nearly the identity, and above it the shoulder and the glow take over.
      const toned = renderer.toneMapping;
      renderer.toneMapping = THREE.NoToneMapping;
      composer.render();
      renderer.toneMapping = toned;
    } else renderer.render(scene, camera);
    return canvas;
  }

  return {
    canvas,
    render,
    get lost() {
      return lost;
    },
    pixels() {
      const out = readStage(renderer.getContext(), size.w, size.h);
      if (out) return out;
      lost = true; // before the browser's event says so: the next ask makes a painter of its own (stage.ts)
      throw noWebgl("lost its WebGL context while painting");
    },
    dispose() {
      for (const p of placed.values()) p.texture?.dispose();
      composer.dispose();
      pmrem.dispose();
      renderer.dispose();
    },
  };
}
