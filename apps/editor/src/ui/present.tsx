import { type Doc, type Env, type Id, layout, linkMotion, linksIn } from "@klein/core";
import type { Renderer } from "@klein/render";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { framePixels } from "../stage.ts";

/** Room left around the frame, in CSS pixels. */
const MARGIN = 48;

/** A frame as a canvas fitted to the window, device pixels sharp, and the scale it was fitted at. */
async function paint(renderer: Renderer, env: Env, doc: Doc, id: Id, into?: HTMLCanvasElement) {
  const { w, h } = layout(doc, id, env).get(id) ?? { w: 1, h: 1 };
  const scale = Math.min((innerWidth - 2 * MARGIN) / w, (innerHeight - 2 * MARGIN) / h);
  const pw = Math.max(1, Math.round(w * scale * devicePixelRatio));
  const ph = Math.max(1, Math.round(h * scale * devicePixelRatio));
  const rgba = await framePixels({ renderer, env }, doc, id, 0, pw, ph);
  const canvas = into ?? document.createElement("canvas");
  [canvas.width, canvas.height] = [pw, ph];
  Object.assign(canvas.style, { width: `${w * scale}px`, height: `${h * scale}px` });
  canvas.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(rgba), pw, ph), 0, 0);
  canvas.dataset.screen = id;
  return { canvas, scale };
}

/**
 * Present: one frame at a time, fitted to the window, its links live. A click (or hover) on a linked layer shows
 * the frame it names, coming in with the keyframes and spring of core's linkMotion, which the HTML export plays
 * too. Escape leaves. The document is followed: an edit shows on the frame being presented.
 */
export function Present({
  doc,
  start,
  renderer,
  env,
  onClose,
}: {
  doc: Doc;
  start: Id;
  renderer: Renderer;
  env: Env;
  onClose(): void;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(start);
  const live = useRef({ doc, current: start, scale: 1, moving: false });
  const [, repainted] = useState(0); // the scale is known once the first picture is painted
  live.current.doc = doc;

  // the frame shown, painted again whenever the document changes
  useEffect(() => {
    let cancelled = false;
    const box = stage.current;
    const shown = box?.querySelector<HTMLCanvasElement>(`canvas[data-screen="${current}"]`) ?? undefined;
    paint(renderer, env, doc, current, shown).then(({ canvas, scale }) => {
      if (cancelled || !box) return;
      live.current.scale = scale;
      if (!canvas.isConnected) box.replaceChildren(canvas);
      repainted((n) => n + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [renderer, env, doc, current]);

  // a modal dialog: the browser keeps the focus inside, makes the editor behind it inert, closes it on Escape and
  // gives the focus back. Closed before it leaves the page, or the focus would be lost with it.
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const d = dialog.current;
    d?.showModal();
    return () => d?.close();
  }, []);

  const go = async (link: Parameters<typeof linkMotion>[0]) => {
    const box = stage.current;
    const s = live.current;
    if (!box || s.moving || link.to === s.current || !doc.nodes.has(link.to as Id)) return;
    s.moving = true;
    const motion = linkMotion(link);
    const from = box.querySelector("canvas");
    const { canvas: next, scale } = await paint(renderer, env, s.doc, motion.to);
    next.style.zIndex = "1";
    box.append(next);
    const timing: KeyframeAnimationOptions = {
      duration: motion.duration,
      easing: motion.easing,
      fill: "both",
    };
    if (motion.duration) {
      if (motion.out && from) from.animate(motion.out, timing);
      await next.animate(motion.in, timing).finished.catch(() => {});
    }
    from?.remove();
    for (const a of next.getAnimations()) a.cancel();
    next.style.zIndex = "";
    Object.assign(s, { current: motion.to, scale, moving: false });
    setCurrent(motion.to);
  };
  const links = linksIn(doc, current, env);
  const scale = live.current.scale;
  const nameOf = (id: Id) => doc.nodes.get(id)?.name || id;

  return (
    <dialog ref={dialog} className="present" aria-label="Present" data-screen={current} onClose={onClose}>
      <div className="present-frame">
        <div ref={stage} className="present-stage" />
        {/* one button over each linked layer, drawn order kept, so an inner link is over its card's */}
        {links.map(({ id, link, box }) => (
          <button
            key={id}
            type="button"
            className="present-link"
            aria-label={`${nameOf(id)}: go to ${nameOf(link.to as Id)}`}
            style={{ left: box.x * scale, top: box.y * scale, width: box.w * scale, height: box.h * scale }}
            onClick={(e) => {
              e.stopPropagation();
              void go(link);
            }}
            onPointerEnter={() => {
              if (link.on === "hover") void go(link);
            }}
          />
        ))}
      </div>
      <button
        type="button"
        className="k-btn k-btn--secondary present-close"
        onClick={() => dialog.current?.close()}
      >
        Leave (Esc)
      </button>
    </dialog>
  );
}
