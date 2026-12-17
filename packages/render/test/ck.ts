import { readFileSync } from "node:fs";
import CanvasKitInit from "canvaskit-wasm";
import { createRenderer, FONT_FILES, type ImageSource } from "../src/index.ts";

// the package is CommonJS: its default export is the module, whose `default` is the function
export const ck = await CanvasKitInit.default();
export const fonts = FONT_FILES.map(({ family, file }) => ({
  family,
  data: new Uint8Array(readFileSync(`packages/render/fonts/${file}`)).buffer,
}));
export const renderer = (images: ImageSource = () => null) => createRenderer(ck, fonts, images);

/** [width, height] from a PNG's header. */
export const pngSize = (png: Uint8Array) => {
  const view = new DataView(png.buffer, png.byteOffset);
  return [view.getUint32(16), view.getUint32(20)];
};
/** The RGBA of one pixel of a PNG. */
export const pixel = (png: Uint8Array, x: number, y: number) => {
  const image = ck.MakeImageFromEncoded(png)!;
  const info = {
    width: 1,
    height: 1,
    colorType: ck.ColorType.RGBA_8888,
    alphaType: ck.AlphaType.Unpremul,
    colorSpace: ck.ColorSpace.SRGB,
  };
  const px = [...(image.readPixels(x, y, info) as Uint8Array)];
  image.delete();
  return px;
};
