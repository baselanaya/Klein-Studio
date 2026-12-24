// The other people on the document, in the chrome: who is here, their page, and their playhead. Each piece
// listens to the list by itself, as it changes with every move of a pointer.
import type { Id } from "@klein/core";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { goTo } from "../actions.ts";
import type { CanvasView } from "../canvas.ts";
import type { DocClient } from "../doc-client.ts";
import { peerVars } from "../look.ts";
import { cameAndWent, headAt, peerMono, peerName, type Seated } from "../peers.ts";
import { type Store, useUi } from "../store.ts";
import { Tip, tip } from "./tip.tsx";

const colours = (seat: number) => peerVars(seat) as CSSProperties;

/** Who else is here, in the top bar: a monogram each, which goes to where they are. */
export function PeerStatus({
  client,
  store,
  canvas,
}: {
  client: DocClient;
  store: Store;
  canvas: CanvasView | null;
}) {
  const peers = useUi(store, (s) => s.peers);
  const [said, setSaid] = useState("");
  const was = useRef<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    const now = new Map(peers.map((p) => [p.actor.id, peerName(p.actor)]));
    const line = cameAndWent(was.current, now);
    was.current = now;
    if (line) setSaid(line);
  }, [peers]);
  const go = (p: Seated) => {
    const { page } = p;
    if (!page || !client.doc?.nodes.has(page as Id)) return;
    if (page === store.get().page) return canvas?.visit(p);
    store.set(goTo(page as Id));
    // two frames: the new page is drawn, and a timeline it opens has taken its height from the canvas
    requestAnimationFrame(() => requestAnimationFrame(() => canvas?.visit(p)));
  };
  return (
    <>
      {peers.length > 0 && <span className="vr" />}
      {peers.map((p) => {
        const name = peerName(p.actor);
        const id = `tip-peer-${p.actor.id}`;
        return (
          <span key={p.actor.id}>
            <button
              type="button"
              className="k-iconbtn"
              aria-label={`Go to ${name}`}
              style={colours(p.seat)}
              {...tip(id)}
              onClick={() => go(p)}
            >
              <span className="k-agent-mono" aria-hidden="true">
                {peerMono(p.actor)}
              </span>
            </button>
            <Tip id={id}>Go to {name}</Tip>
          </span>
        );
      })}
      <span className="sr-only" aria-live="polite">
        {said}
      </span>
    </>
  );
}

/** A dot in the Pages list for each person on a page that is not the one shown. */
export function PeerDots({ store, page }: { store: Store; page: Id }) {
  const peers = useUi(store, (s) => s.peers);
  return peers.map((p) =>
    p.page === page ? (
      <span
        key={p.actor.id}
        className="dot-peer"
        role="img"
        style={colours(p.seat)}
        aria-label={`${peerName(p.actor)} is here`}
      />
    ) : null,
  );
}

/**
 * The playheads of the people looking at this scene. A playing one is moved on here by the clock, frame by
 * frame, only while it has somewhere to go.
 */
export function PeerHeads({ store, page, duration }: { store: Store; page: Id; duration: number }) {
  const peers = useUi(store, (s) => s.peers);
  const heads = useRef(new Map<string, HTMLDivElement>());
  const here = peers.filter((p) => p.page === page && p.t !== undefined);
  const shareOf = (p: Seated) => (headAt(p, duration, Date.now()) ?? 0) / duration;
  useEffect(() => {
    let frame = 0;
    const move = () => {
      let running = false;
      for (const p of here) {
        const share = shareOf(p);
        heads.current.get(p.actor.id)?.style.setProperty("--p", String(share));
        running ||= !!p.playing && share < 1;
      }
      if (running) frame = requestAnimationFrame(move);
    };
    move();
    return () => cancelAnimationFrame(frame);
  });
  return here.map((p) => (
    <div
      key={p.actor.id}
      ref={(el) => {
        if (el) heads.current.set(p.actor.id, el);
        else heads.current.delete(p.actor.id);
      }}
      className="tl-playhead tl-peer"
      aria-hidden="true"
      data-peer={p.actor.id}
      style={{ ...colours(p.seat), "--p": shareOf(p) } as CSSProperties}
    />
  ));
}
