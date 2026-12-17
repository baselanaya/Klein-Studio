import { agentTint, springs } from "@klein/tokens";
import { AnimatePresence, type MotionStyle, motion, useReducedMotion } from "motion/react";
import { type CSSProperties, useEffect, useRef } from "react";
import type { DocClient } from "../doc-client.ts";
import { agents, chips } from "../model.ts";
import type { Store } from "../store.ts";

/**
 * The custom properties the design system's agent components read, for agent number `index`. They point at the
 * tokens' own variables, so they follow the theme without any script.
 */
export function tintStyle(index: number): CSSProperties {
  const name = agentTint(index, "light").name;
  const v = (part: string, rose: string) =>
    name === "rose" ? `var(--k-agent-${rose})` : `var(--k-agent-tints-${name}-${part})`;
  return {
    "--tint-mark": v("mark", "mark"),
    "--tint-on": v("on-mark", "on-solid"),
    "--tint-text": v("text", "text"),
    "--tint": v("tint", "tint"),
  } as CSSProperties;
}

/** What agents did, one chip per transaction, newest at the right. Pointing at a chip shows what it touched. */
export function Lane({ client, store }: { client: DocClient; store: Store }) {
  const still = useReducedMotion();
  const who = agents(client.history);
  const list = chips(client.history);
  const scroller = useRef<HTMLUListElement>(null);
  const count = list.length;
  // keep the newest chip in view
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when a chip is added
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [count]);
  const point = (c: (typeof list)[number] | null) =>
    store.set(
      c
        ? { hoverChip: c.rev, hoverFlash: { rev: c.rev, ids: c.ids, agent: c.agent, label: c.label } }
        : { hoverChip: null },
    );

  return (
    <section className="ed-lane" aria-label="Agent lane">
      {who.length === 0 ? (
        <span className="c-3">No agent has changed this document. Changes appear here, one chip each.</span>
      ) : (
        <>
          <span className="k-agent lane-who" style={tintStyle(who.at(-1)?.index ?? 0)}>
            {who.length === 1 ? (
              <>
                <span className="k-agent-mono">{who[0]?.mono}</span>
                <span className="trunc">{who[0]?.name}</span>
              </>
            ) : (
              <span className="trunc">{who.length} agents</span>
            )}
            <span className="c-3" style={{ fontWeight: 400, marginLeft: "auto" }}>
              {count} {count === 1 ? "change" : "changes"}
            </span>
          </span>
          <ul className="chips" ref={scroller}>
            <AnimatePresence initial={false}>
              {list.map((c) => (
                <motion.li
                  key={c.rev}
                  style={tintStyle(c.agent) as MotionStyle}
                  // a chip grows from the lane's baseline; under reduced motion it only fades in
                  initial={still ? { opacity: 0 } : { opacity: 0, scale: 0.9, y: 6 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  transition={
                    still
                      ? { duration: 0.12 }
                      : {
                          type: "spring",
                          stiffness: springs.popover.stiffness,
                          damping: springs.popover.damping,
                          mass: 1,
                        }
                  }
                >
                  {c.first && who.length > 1 && <span className="k-agent-mono">{c.mono}</span>}
                  <button
                    type="button"
                    className="k-chip k-chip--applied"
                    data-rev={c.rev}
                    aria-label={`${c.name}: ${c.label}, ${c.count} ${c.count === 1 ? "layer" : "layers"}`}
                    onPointerEnter={() => point(c)}
                    onPointerLeave={() => point(null)}
                    onFocus={() => point(c)}
                    onBlur={() => point(null)}
                    onClick={() =>
                      store.set({ selection: [...c.ids].filter((id) => client.doc?.nodes.has(id)) })
                    }
                  >
                    {c.label}
                    {c.count > 1 && <span className="n">{c.count}</span>}
                  </button>
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        </>
      )}
    </section>
  );
}
