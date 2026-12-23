import type { Renderer } from "@klein/render";
import type { CanvasKit } from "canvaskit-wasm";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Assets } from "../src/assets.ts";
import { createCanvas } from "../src/canvas.ts";
import type { DocClient } from "../src/doc-client.ts";
import { createStore } from "../src/store.ts";

/** An event target that knows which listeners it holds, however they were taken off. */
class Tracked extends EventTarget {
  readonly held = new Set<string>();
  get live() {
    return this.held.size;
  }
  override addEventListener(
    type: string,
    fn: EventListenerOrEventListenerObject | null,
    opts?: AddEventListenerOptions | boolean,
  ) {
    super.addEventListener(type, fn, opts);
    const key = `${type} ${idOf(fn)}`;
    this.held.add(key);
    const signal = typeof opts === "object" ? opts.signal : undefined;
    signal?.addEventListener("abort", () => this.held.delete(key));
  }
  override removeEventListener(
    type: string,
    fn: EventListenerOrEventListenerObject | null,
    opts?: EventListenerOptions | boolean,
  ) {
    super.removeEventListener(type, fn, opts);
    this.held.delete(`${type} ${idOf(fn)}`);
  }
}
const ids = new WeakMap<object, number>();
let made = 0;
const idOf = (fn: object | null) => {
  if (!fn) return 0;
  if (!ids.has(fn)) ids.set(fn, ++made);
  return ids.get(fn);
};
/** Enough of an element for the canvas to be made: no GPU, no CPU surface, so nothing is painted. */
const element = () =>
  Object.assign(new Tracked(), {
    style: {},
    width: 0,
    height: 0,
    setAttribute() {},
    remove() {},
    after() {},
    setPointerCapture() {},
    getBoundingClientRect: () => ({ x: 0, y: 0, width: 800, height: 600 }),
  });

let win: Tracked;
let doc: Tracked;
beforeEach(() => {
  win = Object.assign(new Tracked(), { setTimeout, clearTimeout });
  doc = Object.assign(new Tracked(), { createElement: element, activeElement: null });
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", doc);
  vi.stubGlobal("devicePixelRatio", 1);
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

test("destroy takes back every listener the canvas added, and the assets' onLoad", () => {
  const el = Object.assign(element(), { parentElement: Object.assign(element(), { append() {} }) });
  const ck = {
    GetWebGLContext: () => 0,
    MakeSWCanvasSurface: () => null,
    ColorSpace: { SRGB: 0 },
    PaintStyle: { Stroke: 1 },
    Paint: class {
      setStyle() {}
      setAntiAlias() {}
      delete() {}
    },
  } as unknown as CanvasKit;
  const loaded = () => {};
  const assets = { onLoad: loaded } as unknown as Assets;
  const client = { doc: null } as unknown as DocClient;
  const view = createCanvas(el as unknown as HTMLCanvasElement, {
    ck,
    renderer: {} as Renderer,
    env: {} as never,
    store: createStore(),
    client,
    assets,
    onView() {},
  });
  expect(el.live).toBeGreaterThan(0);
  expect(assets.onLoad).not.toBe(loaded);
  view.destroy();
  expect([el.live, win.live, doc.live]).toEqual([0, 0, 0]);
  expect(assets.onLoad).toBe(loaded);
});
