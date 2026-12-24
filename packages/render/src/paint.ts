import type {
  Blend,
  Clip,
  Mat2D,
  Paint,
  Rect,
  ResolvedLayer,
  ResolvedScene,
  TextMeasurer,
  TextRun,
} from "@klein/core";
import type {
  Canvas,
  CanvasKit,
  Image,
  Paragraph,
  Path,
  PathBuilder,
  Paint as SkPaint,
  SkPicture,
  Surface,
} from "canvaskit-wasm";
import { diffPixels, type Pixels } from "./diff.ts";
import type { FontData } from "./fonts.ts";

/**
 * The bytes of an image asset, or null. The caller has already checked that they are a safe image. A clip's frame
 * (`<hash>@<seconds>`) comes decoded: RGBA rows, top first, not premultiplied.
 */
export type ImageSource = (hash: string) => Uint8Array | { w: number; h: number; rgba: Uint8Array } | null;

export interface Renderer {
  readonly text: TextMeasurer;
  /**
   * Paints a scene on a CPU surface. Throws if the scene has no area. `under` is a picture of the scene's stage:
   * RGBA, rows top first, at the PNG's own size, drawn over the background and under the layers.
   */
  toPng(scene: ResolvedScene, scale: number, under?: Uint8Array): Uint8Array;
  /**
   * A video frame: what `toPng` paints, as RGBA rows top first, on a w × h picture at the largest scale that
   * fits (an export rounds sides up to even; the spare pixels are background). `under` is w × h RGBA.
   */
  toFrame(scene: ResolvedScene, w: number, h: number, under?: Uint8Array): Uint8Array;
  /** A scene's layers as RGBA, rows top first, stretched to w × h: a device screen's texture. */
  toRgba(scene: ResolvedScene, w: number, h: number): Uint8Array;
  /**
   * Several scenes of one size on one image: a grid `columns` wide, each frame at `scale` with its label under
   * it. For looking at motion: a contact sheet, not an export. `pictures[i]`, an encoded image (a scene with a
   * stage, painted in a browser), is drawn fitted to frame i's cell in place of its background and layers.
   */
  toSheet(
    frames: readonly ResolvedScene[],
    labels: readonly string[],
    columns: number,
    scale: number,
    pictures?: readonly (Uint8Array | undefined)[],
  ): Uint8Array;
  /**
   * Two pictures of one target at `scale`, compared (`diffPixels`): before, after and the heat map side by side
   * on one PNG, the changed boxes outlined on the last two. A null scene is a target that did not exist. `boxes`
   * are [x, y, w, h] in the scenes' own units.
   */
  toDiff(
    before: ResolvedScene | null,
    after: ResolvedScene | null,
    scale: number,
  ): { png: Uint8Array; width: number; height: number; boxes: [number, number, number, number][] };
  /** Paints layers on a canvas the caller owns (any surface, any transform already on it). */
  draw(canvas: Canvas, layers: readonly ResolvedLayer[]): void;
  /** The layers as one picture to replay with `canvas.drawPicture`. `bounds` is what it may cover. The caller deletes it. */
  record(layers: readonly ResolvedLayer[], bounds: Rect): SkPicture;
  /** One line of text in a colour (#RRGGBB or #RRGGBBAA), for an editor's own labels. The caller deletes it. */
  label(run: TextRun, hex: string): Paragraph;
  /** A text layer's words laid out at the layer's width, for an editor's caret and selection. The caller deletes it. */
  paragraph(run: TextRun, width: number): Paragraph;
  /**
   * Draws `family` with one more font file (a document's font: TTF, OTF or WOFF2), from now on: `text` becomes a
   * new measurer whose families include it, and every measure taken before is dropped. False, and nothing changes,
   * for a bundled family or a file Skia cannot read.
   */
  addFont(family: string, data: ArrayBuffer): boolean;
}

/** A contact sheet's own measures, in pixels: the edge, the gutter and the band a label sits in. */
/** Klein's (CSS's) blend mode names to CanvasKit's. */
const BLEND_MODES = {
  multiply: "Multiply",
  screen: "Screen",
  overlay: "Overlay",
  darken: "Darken",
  lighten: "Lighten",
  "color-dodge": "ColorDodge",
  "color-burn": "ColorBurn",
  "hard-light": "HardLight",
  "soft-light": "SoftLight",
  difference: "Difference",
  exclusion: "Exclusion",
  hue: "Hue",
  saturation: "Saturation",
  color: "Color",
  luminosity: "Luminosity",
} as const satisfies Record<Blend, string>;

export const SHEET = { pad: 12, gap: 12, label: 22 } as const;

type Deletable = { delete(): void };
const m3 = (m: Mat2D) => [m[0], m[2], m[4], m[1], m[3], m[5], 0, 0, 1];
const WEIGHTS = [
  "Thin",
  "ExtraLight",
  "Light",
  "Normal",
  "Medium",
  "SemiBold",
  "Bold",
  "ExtraBold",
  "Black",
] as const;

const WRAP_SLACK = 0.01;

export function createRenderer(ck: CanvasKit, fonts: readonly FontData[], images: ImageSource): Renderer {
  const provider = ck.TypefaceFontProvider.Make();
  for (const font of fonts) provider.registerFont(font.data, font.family);
  const families: string[] = [...new Set(fonts.map((f) => f.family))];
  const fallback = families[0] as string;
  const decoded = new Map<string, Image>();
  const clear = new ck.Paint();
  clear.setColor(ck.TRANSPARENT);

  const color = (hex: string) =>
    ck.Color4f(
      ...([1, 3, 5, 7].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255) as [
        number,
        number,
        number,
        number,
      ]),
    );

  /**
   * Each clip's one frame on hand, by its asset: the one drawn last, freed when the clip moves on. Kept by what the
   * source gave, not by the key asked for: a stand-in given while the frame decodes is replaced when it arrives.
   */
  const frames = new Map<string, { got: object; image: Image }>();
  const imageOf = (hash: string): Image | null => {
    const known = decoded.get(hash);
    if (known) return known;
    const at = hash.indexOf("@");
    const clip = at < 0 ? undefined : hash.slice(0, at);
    const got = images(hash);
    if (clip !== undefined && got && frames.get(clip)?.got === got) return frames.get(clip)?.image ?? null;
    if (!got) return null;
    const image =
      got instanceof Uint8Array
        ? ck.MakeImageFromEncoded(got)
        : ck.MakeImage(
            {
              width: got.w,
              height: got.h,
              colorType: ck.ColorType.RGBA_8888,
              alphaType: ck.AlphaType.Unpremul,
              colorSpace: ck.ColorSpace.SRGB,
            },
            got.rgba,
            got.w * 4,
          );
    if (!image) return null;
    if (clip === undefined) decoded.set(hash, image);
    else {
      frames.get(clip)?.image.delete();
      frames.set(clip, { got, image });
    }
    return image;
  };

  const runKey = (run: TextRun) =>
    `${run.size}|${run.weight}|${run.italic ? "i" : ""}|${run.lineHeight}|${run.align}|${run.font}|${run.letterSpacing ?? 0}|${run.runs ? JSON.stringify(run.runs) : ""}|${run.content}`;
  /** A laid-out paragraph. The caller deletes it. */
  const paragraph = (run: TextRun, width: number, fill?: SkPaint): Paragraph => {
    const textStyle = {
      fontFamilies: [run.font, fallback],
      fontSize: run.size,
      // the weight picks among a family's files; the variation moves a variable font's axis to the exact value
      fontStyle: {
        weight: ck.FontWeight[WEIGHTS[Math.round(run.weight / 100) - 1] ?? "Normal"],
        ...(run.italic ? { slant: ck.FontSlant.Italic } : {}),
      },
      fontVariations: [{ axis: "wght", value: run.weight }],
      heightMultiplier: run.lineHeight,
      halfLeading: true,
      ...(run.letterSpacing ? { letterSpacing: run.letterSpacing } : {}),
    };
    const align = { left: ck.TextAlign.Left, center: ck.TextAlign.Center, right: ck.TextAlign.Right }[
      run.align
    ];
    const builder = ck.ParagraphBuilder.MakeFromFontProvider(
      // exact widths: Skia's rounding hack rounds every line up to a whole pixel, which a browser does not
      new ck.ParagraphStyle({ textStyle, textAlign: align, applyRoundingHack: false }),
      provider,
    );
    if (fill) builder.pushPaintStyle(new ck.TextStyle(textStyle), fill, clear);
    // runs: each range between two cuts is drawn with every run that covers it
    const cuts = [...new Set([0, run.content.length, ...(run.runs ?? []).flatMap((r) => [r.start, r.end])])]
      .filter((c) => c >= 0 && c <= run.content.length)
      .sort((a, b) => a - b);
    for (let i = 0; i + 1 < cuts.length; i++) {
      const [a, b] = [cuts[i] as number, cuts[i + 1] as number];
      const on = (run.runs ?? []).filter((r) => r.start <= a && r.end >= b);
      if (!on.length) {
        builder.addText(run.content.slice(a, b));
        continue;
      }
      const style = { ...textStyle, fontFamilies: [...textStyle.fontFamilies] } as typeof textStyle & {
        decoration?: number;
      };
      let ink: string | undefined;
      for (const r of on) {
        if (r.size) style.fontSize = r.size;
        if (r.weight) {
          style.fontStyle = {
            ...style.fontStyle,
            weight: ck.FontWeight[WEIGHTS[Math.round(r.weight / 100) - 1] ?? "Normal"],
          };
          style.fontVariations = [{ axis: "wght", value: r.weight }];
        }
        if (r.italic !== undefined)
          style.fontStyle = {
            ...style.fontStyle,
            slant: r.italic ? ck.FontSlant.Italic : ck.FontSlant.Upright,
          };
        if (r.font) style.fontFamilies = [r.font, fallback];
        if (r.underline) style.decoration = ck.UnderlineDecoration;
        if (r.color) ink = r.color;
      }
      const sk = ink ? new ck.Paint() : fill;
      if (ink && sk) {
        sk.setColor(color(ink));
        sk.setAntiAlias(true);
      }
      if (sk) builder.pushPaintStyle(new ck.TextStyle(style), sk, clear);
      else builder.pushStyle(new ck.TextStyle(style));
      builder.addText(run.content.slice(a, b));
      builder.pop();
      if (ink) sk?.delete();
    }
    const p = builder.build();
    builder.delete();
    // a hugging text's box is its shaped width to the fraction of a pixel (layout.ts); laid out at exactly that
    // width, rounding inside Skia could break its last word onto a new line
    p.layout(width + WRAP_SLACK);
    return p;
  };

  /**
   * Paragraphs in a plain colour, laid out and ready to draw. Building one costs far more than drawing it, and
   * Skia keeps the glyphs of a paragraph it has drawn before, so a picture recorded again with the same text
   * (a layer dragged past it) costs little. The oldest go first.
   */
  const inkedOnes = new Map<string, Paragraph>();
  const INKED_MOST = 4000;
  const inked = (run: TextRun, width: number, hex: string, fill: SkPaint): Paragraph => {
    const key = `${width}|${hex}|${runKey(run)}`;
    let p = inkedOnes.get(key);
    if (p) return p;
    p = paragraph(run, width, fill);
    if (inkedOnes.size >= INKED_MOST) {
      const [oldest, old] = inkedOnes.entries().next().value as [string, Paragraph];
      inkedOnes.delete(oldest);
      old.delete();
    }
    inkedOnes.set(key, p);
    return p;
  };

  /**
   * Measures already taken, newest last. Shaping is most of what evaluating a document costs, and the same runs
   * come back on every evaluate of a big board (eval friction 3). The run and the width are the whole key: adding a
   * font, the one thing that changes what a run measures, drops them all.
   */
  // two generations: a measure used again moves to the young one, and when that is full the old one is dropped.
  // Moving an entry to the back of one big Map on every hit cost about 10 µs a hit at 20,000 entries.
  type Measure = ReturnType<TextMeasurer["measure"]>;
  let young = new Map<string, Measure>();
  let old = new Map<string, Measure>();
  const MEASURED_MOST = 40_000; // both generations together, at most
  const measure: TextMeasurer["measure"] = (run, maxWidth) => {
    const key = `${maxWidth}|${runKey(run)}`;
    const known = young.get(key);
    if (known) return known;
    const m = old.get(key) ?? shape(run, maxWidth);
    young.set(key, m);
    if (young.size >= MEASURED_MOST / 2) {
      old = young;
      young = new Map();
    }
    return m;
  };
  // a new measurer after each font added: what was laid out with the one before (evaluate keeps layouts per
  // measurer) is not reused
  let text: TextMeasurer = { families: [...families], measure };
  /** Shapes a run with Skia: what `measure` keeps. */
  function shape(run: TextRun, maxWidth: number | null) {
    let p = paragraph(run, maxWidth ?? 1e7);
    if (maxWidth === null) {
      // lay out again at the natural width, so that alignment is within the text's own box
      const natural = p.getLongestLine();
      p.delete();
      p = paragraph(run, natural);
    }
    const lines = p.getLineMetrics().map((l) => ({
      text: run.content.slice(l.startIndex, l.endExcludingWhitespaces),
      x: l.left,
      baseline: l.baseline,
      w: l.width,
    }));
    const size = { w: Math.max(0, ...lines.map((l) => l.w)), h: p.getHeight() };
    p.delete();
    return { ...size, lines };
  }

  /** Paints layers on a canvas. Everything it makes on the way is deleted before it returns. */
  function draw(target: Canvas, layers: readonly ResolvedLayer[]): void {
    const trash: Deletable[] = [];
    const keep = <T extends Deletable>(made: T): T => {
      trash.push(made);
      return made;
    };
    const pathOf = (build: (b: PathBuilder) => unknown): Path => {
      const builder = keep(new ck.PathBuilder());
      build(builder);
      return keep(builder.detach());
    };
    const box = (w: number, h: number, radius: number) => ck.RRectXY(ck.XYWHRect(0, 0, w, h), radius, radius);

    /** A paint that fills with `paint` across a w x h box, or null if there is nothing to fill with. */
    const paintOf = (paint: Paint, w: number, h: number): SkPaint | null => {
      const sk = keep(new ck.Paint());
      sk.setAntiAlias(true);
      const unit = [w || 1, 0, 0, 0, h || 1, 0, 0, 0, 1]; // gradients are given in the unit box
      if (paint.kind === "solid") sk.setColor(color(paint.color));
      else if (paint.kind === "image") {
        const image = imageOf(paint.asset);
        if (!image) return null;
        const sx = w / image.width();
        const sy = h / image.height();
        const [kx, ky] =
          paint.fit === "stretch"
            ? [sx, sy]
            : paint.fit === "cover"
              ? [Math.max(sx, sy), Math.max(sx, sy)]
              : [Math.min(sx, sy), Math.min(sx, sy)];
        const tile = paint.fit === "contain" ? ck.TileMode.Decal : ck.TileMode.Clamp;
        const matrix = [kx, 0, (w - image.width() * kx) / 2, 0, ky, (h - image.height() * ky) / 2, 0, 0, 1];
        // shortcut: plain linear sampling, which aliases when an image is drawn much smaller than it is; add
        // mipmaps when large photos in small boxes look rough.
        sk.setShader(
          keep(image.makeShaderOptions(tile, tile, ck.FilterMode.Linear, ck.MipmapMode.None, matrix)),
        );
      } else {
        const colors = paint.stops.map((s) => color(s.color));
        const at = paint.stops.map((s) => s.at);
        sk.setShader(
          keep(
            paint.kind === "linear"
              ? ck.Shader.MakeLinearGradient(paint.from, paint.to, colors, at, ck.TileMode.Clamp, unit)
              : ck.Shader.MakeRadialGradient(paint.center, paint.radius, colors, at, ck.TileMode.Clamp, unit),
          ),
        );
      }
      return sk;
    };

    const shapeOf = (l: ResolvedLayer): Path | null => {
      const { w, h } = l.size;
      if (l.kind === "path") {
        const path = ck.Path.MakeFromSVGString(l.path ?? "");
        if (path && l.style.evenOdd) path.setFillType(ck.FillType.EvenOdd);
        return path && keep(path);
      }
      return pathOf((b) =>
        l.kind === "ellipse"
          ? b.addOval(ck.XYWHRect(0, 0, w, h))
          : l.kind === "line"
            ? b.moveTo(0, 0).lineTo(w, 0)
            : b.addRRect(box(w, h, l.style.radius)),
      );
    };

    const clipTo = (canvas: Canvas, clip: Clip) => {
      const shape = clip.shape;
      let path: Path | null;
      if (shape?.kind === "path") {
        // a mask with no outline Skia can read cuts everything away, as an empty shape does
        const read = ck.Path.MakeFromSVGString(shape.d);
        path = pathOf((b) => {
          if (read) b.addPath(keep(read));
          if (shape.evenOdd) b.setFillType(ck.FillType.EvenOdd);
          b.transform(m3(clip.transform));
        });
      } else
        path = pathOf((b) =>
          (shape?.kind === "ellipse"
            ? b.addOval(ck.XYWHRect(0, 0, clip.w, clip.h))
            : b.addRRect(box(clip.w, clip.h, clip.radius))
          ).transform(m3(clip.transform)),
        );
      canvas.clipPath(path, ck.ClipOp.Intersect, true);
    };

    function drawLayer(canvas: Canvas, l: ResolvedLayer) {
      const { w, h } = l.size;
      const { fills, strokes, strokeWidth, shadows, blur } = l.style;
      const saved = canvas.save();
      for (const clip of l.clips) clipTo(canvas, clip);
      canvas.concat(m3(l.transform));
      if (l.opacity < 1 || blur > 0 || l.style.blend) {
        const whole = keep(new ck.Paint());
        whole.setAlphaf(l.opacity);
        if (l.style.blend) whole.setBlendMode(ck.BlendMode[BLEND_MODES[l.style.blend]]);
        if (blur > 0)
          whole.setImageFilter(keep(ck.ImageFilter.MakeBlur(blur / 2, blur / 2, ck.TileMode.Decal, null)));
        // bounded: an unbounded layer is a whole-frame offscreen, 16x the cost of the paint at 1080p.
        // Outset by all that draws past the box: blur and shadows (3 sigma), strokes, glyph overhang.
        const out =
          1.5 * blur +
          strokeWidth +
          (l.text ? l.text.size : 0) +
          Math.max(0, ...shadows.map((s) => Math.max(Math.abs(s.x), Math.abs(s.y)) + 1.5 * s.blur));
        canvas.saveLayer(whole, ck.LTRBRect(-out, -out, w + out, h + out));
      }
      if (l.text) {
        for (const fill of fills) {
          const sk = paintOf(fill, w, h);
          if (!sk) continue;
          // a plain colour, as nearly all text is: the laid-out paragraph is kept for the next time this text
          // is drawn, which for an editor is the next frame of a drag
          if (fill.kind === "solid") canvas.drawParagraph(inked(l.text, w, fill.color, sk), 0, 0);
          else canvas.drawParagraph(keep(paragraph(l.text, w, sk)), 0, 0);
        }
      } else {
        const shape = shapeOf(l);
        if (shape) {
          // shortcut: a shadow is the blurred shape drawn underneath, so it shows through a see-through fill;
          // cut the shape out of it when translucent cards with shadows are needed.
          for (const shadow of shadows) {
            const sk = keep(new ck.Paint());
            sk.setAntiAlias(true);
            sk.setColor(color(shadow.color));
            if (shadow.blur > 0)
              sk.setMaskFilter(keep(ck.MaskFilter.MakeBlur(ck.BlurStyle.Normal, shadow.blur / 2, true)));
            canvas.save();
            canvas.translate(shadow.x, shadow.y);
            canvas.drawPath(shape, sk);
            canvas.restore();
          }
          for (const fill of fills) {
            const sk = paintOf(fill, w, h);
            if (sk) canvas.drawPath(shape, sk);
          }
          const sides = l.style.strokeWidths;
          if (sides && l.kind === "rect") {
            // per side: the band between the box and the box inset by each side, inside, as CSS borders are
            const [t, r, b, lft] = sides;
            const outer = box(w, h, l.style.radius);
            const ir = Math.max(0, l.style.radius - Math.max(...sides));
            const inner = ck.RRectXY(ck.LTRBRect(lft, t, Math.max(lft, w - r), Math.max(t, h - b)), ir, ir);
            for (const stroke of strokes) {
              const sk = paintOf(stroke, w, h);
              if (sk) canvas.drawDRRect(outer, inner, sk);
            }
          }
          // shortcut: strokes are centred on the edge; add inside and outside alignment with the editor (M4).
          else
            for (const stroke of strokeWidth > 0 ? strokes : []) {
              const sk = paintOf(stroke, w, h);
              if (!sk) continue;
              sk.setStyle(ck.PaintStyle.Stroke);
              sk.setStrokeWidth(strokeWidth);
              if (l.style.strokeCap)
                sk.setStrokeCap(l.style.strokeCap === "round" ? ck.StrokeCap.Round : ck.StrokeCap.Square);
              if (l.style.strokeJoin)
                sk.setStrokeJoin(l.style.strokeJoin === "round" ? ck.StrokeJoin.Round : ck.StrokeJoin.Bevel);
              const dash = l.style.strokeDash;
              if (dash)
                sk.setPathEffect(
                  keep(ck.PathEffect.MakeDash(dash.length % 2 ? [...dash, ...dash] : [...dash], 0)),
                );
              canvas.drawPath(shape, sk);
            }
        }
      }
      canvas.restoreToCount(saved);
    }

    try {
      for (const l of layers) drawLayer(target, l);
    } finally {
      for (const made of trash.reverse()) made.delete();
    }
  }

  const rgbaInfo = (width: number, height: number) => ({
    width,
    height,
    colorType: ck.ColorType.RGBA_8888,
    alphaType: ck.AlphaType.Unpremul,
    colorSpace: ck.ColorSpace.SRGB,
  });
  /**
   * The x and y scales that stretch a scene over w × h whole pixels. A picture is its size times one scale, each
   * side rounded up: drawn at that one scale, a side that is not whole leaves a strip of background under a pixel
   * wide along its edge, which reads as a line (D1, M18). The two differ by under a pixel across the picture.
   */
  const fill = (scene: { size: { w: number; h: number } }, w: number, h: number) =>
    [w / scene.size.w, h / scene.size.h] as const;

  function toRgba(scene: ResolvedScene, w: number, h: number): Uint8Array {
    const surface = ck.MakeSurface(w, h);
    if (!surface) throw new Error(`cannot make a ${w} x ${h} surface`);
    try {
      const canvas = surface.getCanvas();
      canvas.clear(ck.BLACK); // what a rounded frame's corners leave is the screen's black
      canvas.scale(w / scene.size.w, h / scene.size.h);
      draw(canvas, scene.layers);
      const pixels = canvas.readPixels(0, 0, rgbaInfo(w, h));
      if (!pixels) throw new Error("reading the screen's pixels failed");
      return pixels as Uint8Array;
    } finally {
      surface.dispose(); // delete() alone keeps the pixels MakeSurface allocated
    }
  }

  /** The scene scaled by sx, sy on a `width` × `height` surface: background, the stage's pixels, the layers. */
  function paintScene<T>(
    scene: ResolvedScene,
    sx: number,
    sy: number,
    width: number,
    height: number,
    under: Uint8Array | undefined,
    out: (surface: Surface) => T,
  ): T {
    if (!(width > 0 && height > 0)) throw new Error("nothing to draw: the target has no area");
    const surface = ck.MakeSurface(width, height);
    if (!surface) throw new Error(`cannot make a ${width} x ${height} surface`);
    try {
      const canvas = surface.getCanvas();
      canvas.clear(color(scene.background));
      if (under) {
        // over an opaque background the stage's picture is opaque, and Skia copies an opaque image 50x faster
        // than it blends an unpremultiplied one (0.8 ms against 44 at 1080p)
        const opaque = /^#[0-9A-F]{6}(FF)?$/i.test(scene.background);
        const info = { ...rgbaInfo(width, height), ...(opaque ? { alphaType: ck.AlphaType.Opaque } : {}) };
        const stage = ck.MakeImage(info, under, width * 4);
        if (!stage) throw new Error("the stage's pixels are not the picture's size");
        canvas.drawImage(stage, 0, 0, null);
        stage.delete();
      }
      canvas.scale(sx, sy);
      draw(canvas, scene.layers);
      return out(surface);
    } finally {
      surface.dispose(); // delete() alone keeps the pixels MakeSurface allocated
    }
  }

  function toPng(scene: ResolvedScene, scale: number, under?: Uint8Array): Uint8Array {
    const width = Math.ceil(scene.size.w * scale);
    const height = Math.ceil(scene.size.h * scale);
    return paintScene(scene, ...fill(scene, width, height), width, height, under, (surface) => {
      const image = surface.makeImageSnapshot();
      const png = image.encodeToBytes();
      image.delete();
      if (!png) throw new Error("PNG encoding failed");
      return png.slice();
    });
  }

  function toFrame(scene: ResolvedScene, w: number, h: number, under?: Uint8Array): Uint8Array {
    const scale = Math.min(w / scene.size.w, h / scene.size.h);
    return paintScene(scene, scale, scale, w, h, under, (surface) => {
      const pixels = surface.getCanvas().readPixels(0, 0, rgbaInfo(w, h));
      if (!pixels) throw new Error("reading the frame's pixels failed");
      return pixels as Uint8Array;
    });
  }

  function toSheet(
    frames: readonly ResolvedScene[],
    labels: readonly string[],
    columns: number,
    scale: number,
    pictures: readonly (Uint8Array | undefined)[] = [],
  ): Uint8Array {
    const first = frames[0];
    if (!first) throw new Error("nothing to draw: no frames");
    const w = Math.ceil(first.size.w * scale);
    const h = Math.ceil(first.size.h * scale);
    const cols = Math.min(columns, frames.length);
    const rows = Math.ceil(frames.length / cols);
    const { pad, gap, label: band } = SHEET;
    const width = 2 * pad + cols * w + (cols - 1) * gap;
    const height = 2 * pad + rows * (h + band) + (rows - 1) * gap;
    if (!(w > 0 && h > 0)) throw new Error("nothing to draw: the scene has no area");
    const surface = ck.MakeSurface(width, height);
    if (!surface) throw new Error(`cannot make a ${width} x ${height} surface`);
    try {
      const canvas = surface.getCanvas();
      canvas.clear(color("#121316FF")); // the editor's pasteboard: the sheet is read beside it
      frames.forEach((frame, i) => {
        const x = pad + (i % cols) * (w + gap);
        const y = pad + Math.floor(i / cols) * (h + band + gap);
        canvas.save();
        canvas.clipRect(ck.XYWHRect(x, y, w, h), ck.ClipOp.Intersect, false);
        const bytes = pictures[i];
        const picture = bytes && ck.MakeImageFromEncoded(bytes);
        if (bytes && !picture) throw new Error(`frame ${i + 1}'s picture is not an image`);
        if (picture) {
          const fill = new ck.Paint();
          canvas.drawImageRectOptions(
            picture,
            ck.XYWHRect(0, 0, picture.width(), picture.height()),
            ck.XYWHRect(x, y, w, h),
            ck.FilterMode.Linear,
            ck.MipmapMode.None,
            fill,
          );
          fill.delete();
          picture.delete();
        } else {
          canvas.drawColor(color(frame.background));
          canvas.translate(x, y);
          canvas.scale(...fill(frame, w, h));
          draw(canvas, frame.layers);
        }
        canvas.restore();
        const run = {
          content: labels[i] ?? "",
          font: "Commit Mono",
          size: 11,
          weight: 400,
          align: "left" as const,
          lineHeight: 1.3,
        };
        const text = label(run, "#B3B7BF");
        canvas.drawParagraph(text, x, y + h + 4);
        text.delete();
      });
      const image = surface.makeImageSnapshot();
      const png = image.encodeToBytes();
      image.delete();
      if (!png) throw new Error("PNG encoding failed");
      return png.slice();
    } finally {
      surface.dispose(); // delete() alone keeps the pixels MakeSurface allocated
    }
  }

  function pixelsOf(scene: ResolvedScene | null, scale: number): Pixels {
    if (!scene) return { w: 0, h: 0, data: new Uint8Array(0) };
    const w = Math.ceil(scene.size.w * scale);
    const h = Math.ceil(scene.size.h * scale);
    const data = paintScene(scene, ...fill(scene, w, h), w, h, undefined, (surface) => {
      const pixels = surface.getCanvas().readPixels(0, 0, rgbaInfo(w, h));
      if (!pixels) throw new Error("reading the picture's pixels failed");
      return pixels as Uint8Array;
    });
    return { w, h, data };
  }

  /**
   * What a comparison shows behind a picture's transparent parts: squares of two mid greys, which dark and light
   * layers both stand out from (3.7:1 or more for #111 and white) and which read as nothing there. On the sheet's
   * near-black, dark text on a transparent frame could not be seen (D6, M18).
   */
  function checker(canvas: Canvas, x: number, y: number, w: number, h: number) {
    const square = 8;
    const paint = new ck.Paint();
    try {
      paint.setColor(color("#7E7E7EFF"));
      canvas.drawRect(ck.XYWHRect(x, y, w, h), paint);
      paint.setColor(color("#6E6E6EFF"));
      for (let j = 0; j * square < h; j++)
        for (let i = j % 2; i * square < w; i += 2)
          canvas.drawRect(
            ck.XYWHRect(
              x + i * square,
              y + j * square,
              Math.min(square, w - i * square),
              Math.min(square, h - j * square),
            ),
            paint,
          );
    } finally {
      paint.delete();
    }
  }

  function toDiff(before: ResolvedScene | null, after: ResolvedScene | null, scale: number) {
    const a = pixelsOf(before, scale);
    const b = pixelsOf(after, scale);
    const d = diffPixels(a, b);
    if (!(d.w > 0 && d.h > 0)) throw new Error("nothing to draw: the target has no area");
    const { pad, gap, label: band } = SHEET;
    const width = 2 * pad + 3 * d.w + 2 * gap;
    const height = 2 * pad + d.h + band;
    const surface = ck.MakeSurface(width, height);
    if (!surface) throw new Error(`cannot make a ${width} x ${height} surface`);
    const stroke = new ck.Paint();
    stroke.setStyle(ck.PaintStyle.Stroke);
    stroke.setStrokeWidth(2);
    stroke.setColor(color("#FF453AFF"));
    try {
      const canvas = surface.getCanvas();
      canvas.clear(color("#121316FF")); // the editor's pasteboard, as on a contact sheet
      const panels: [Pixels, string][] = [
        [a, "before"],
        [b, "after"],
        [{ w: d.w, h: d.h, data: d.heat }, `${d.boxes.length} changed`],
      ];
      panels.forEach(([p, name], i) => {
        const x = pad + i * (d.w + gap);
        if (p.w && p.h) {
          if (i < 2) checker(canvas, x, pad, p.w, p.h);
          const picture = ck.MakeImage(rgbaInfo(p.w, p.h), p.data, p.w * 4);
          if (!picture) throw new Error("a compared picture could not be drawn");
          canvas.drawImage(picture, x, pad, null);
          picture.delete();
        }
        if (i > 0)
          for (const [bx, by, bw, bh] of d.boxes)
            canvas.drawRect(ck.XYWHRect(x + bx - 1, pad + by - 1, bw + 2, bh + 2), stroke);
        const run = {
          content: name,
          font: "Commit Mono",
          size: 11,
          weight: 400,
          align: "left" as const,
          lineHeight: 1.3,
        };
        const text = label(run, "#B3B7BF");
        canvas.drawParagraph(text, x, pad + d.h + 4);
        text.delete();
      });
      const image = surface.makeImageSnapshot();
      const png = image.encodeToBytes();
      image.delete();
      if (!png) throw new Error("PNG encoding failed");
      // outward to whole units of the scene
      const boxes = d.boxes.map(([x, y, w, h]): [number, number, number, number] => {
        const [x0, y0] = [Math.floor(x / scale), Math.floor(y / scale)];
        return [x0, y0, Math.ceil((x + w) / scale) - x0, Math.ceil((y + h) / scale) - y0];
      });
      return { png: png.slice(), width, height, boxes };
    } finally {
      stroke.delete();
      surface.dispose(); // delete() alone keeps the pixels MakeSurface allocated
    }
  }

  function record(layers: readonly ResolvedLayer[], bounds: Rect): SkPicture {
    const recorder = new ck.PictureRecorder();
    // `true`: Skia indexes the draws by their bounds, so replaying a clipped picture skips what is outside
    draw(recorder.beginRecording(ck.XYWHRect(bounds.x, bounds.y, bounds.w, bounds.h), true), layers);
    const picture = recorder.finishRecordingAsPicture();
    recorder.delete();
    return picture;
  }

  function label(run: TextRun, hex: string): Paragraph {
    const fill = new ck.Paint();
    fill.setColor(color(hex.length > 7 ? hex : `${hex}FF`));
    const p = paragraph(run, 1e7, fill);
    fill.delete();
    return p;
  }

  const bundled = new Set(families);
  function addFont(family: string, data: ArrayBuffer): boolean {
    if (bundled.has(family)) return false; // a document cannot change how the bundled families draw
    const face = ck.Typeface.MakeTypefaceFromData(data);
    if (!face) return false;
    face.delete();
    provider.registerFont(data, family);
    if (!families.includes(family)) families.push(family);
    text = { families: [...families], measure };
    young = new Map();
    old = new Map();
    for (const p of inkedOnes.values()) p.delete();
    inkedOnes.clear();
    return true;
  }

  return {
    get text() {
      return text;
    },
    addFont,
    toPng,
    toFrame,
    toRgba,
    toSheet,
    toDiff,
    draw,
    record,
    label,
    paragraph: (run, width) => paragraph(run, width),
  };
}
