import { type Doc, type Env, evaluate, type Id } from "@klein/core";
import { type Renderer, SHEET } from "@klein/render";
import { springs } from "@klein/tokens";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { Check, Undo2 } from "lucide-react";
import { AnimatePresence, type MotionStyle, motion, useReducedMotion } from "motion/react";
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";
import type { DocClient } from "../doc-client.ts";
import { propLabel } from "../labels.ts";
import { tintVars } from "../look.ts";
import { agents, type Chip, chips, collapsed, diffTarget } from "../model.ts";
import { type Store, useUi } from "../store.ts";
import { Tip, tip } from "./tip.tsx";

/** `tintVars` as a style: the agent components' colours for agent number `index`. */
export const tintStyle = (index: number) => tintVars(index) as CSSProperties;

/** The most the comparison takes in a chip's menu: its width, and the height of its pictures, in CSS pixels. */
const THUMB = { w: 280, h: 160 };

/**
 * The chip's transaction as before, after and a heat map with the changed boxes (`klein_render_image
 * compare_to`), small. Drawn once the chip's menu opens, after the documents arrive: never in the lane's way.
 */
function DiffThumb(props: { client: DocClient; chip: Chip; renderer: Renderer; env: Env }) {
  const { client, chip, renderer, env } = props;
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    let made: string | undefined;
    Promise.all([client.at(chip.rev - 1), client.at(chip.rev)])
      .then((docs) => {
        const [before, after] = docs.map((d) => (typeof d === "string" ? null : d)); // refused: no picture
        const target = before && after && diffTarget(before, after, chip.ids);
        if (!live || !before || !after || !target) return;
        const scene = (doc: Doc) => {
          try {
            return doc.nodes.has(target) ? evaluate(doc, target, 0, env) : null;
          } catch {
            return null; // hidden
          }
        };
        const [a, b] = [scene(before), scene(after)];
        if (a?.stage || b?.stage) return; // 3D is painted elsewhere
        const w = Math.max(a?.size.w ?? 0, b?.size.w ?? 0);
        const h = Math.max(a?.size.h ?? 0, b?.size.h ?? 0);
        if (!(w > 0 && h > 0)) return;
        // three pictures in a row, with the sheet's edges and gutters
        const scale = Math.min((THUMB.w - 2 * SHEET.pad - 2 * SHEET.gap) / (3 * w), THUMB.h / h);
        const { png } = renderer.toDiff(a, b, scale);
        made = URL.createObjectURL(new Blob([png as Uint8Array<ArrayBuffer>], { type: "image/png" }));
        setUrl(made);
      })
      .catch(() => {}); // the menu works without it
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [client, chip.rev, chip.ids, renderer, env]);
  // an item, as a menu holds only items (and groups of them); disabled, so the keys pass over it
  return url ? (
    <Menu.Item disabled className="lane-diff-item">
      <img className="lane-diff" src={url} alt={`“${chip.label}”: before, after and what changed`} />
    </Menu.Item>
  ) : null;
}

/**
 * What agents did, one chip per transaction, newest at the right, and the person's review of it: a chip is
 * accepted (Enter), reverted (Backspace) or looked behind (B) from the keyboard or from its menu.
 */
export function Lane(props: {
  client: DocClient;
  store: Store;
  renderer: Renderer;
  env: Env;
  onNotice(message: string): void;
  /** Brings layers into sight on the canvas, on whichever page they are. */
  onShow(ids: readonly Id[]): void;
  /** Said in place of the empty lane where agents cannot reach this document (the hosted demo). */
  note?: ReactNode;
}) {
  const { client, store } = props;
  const still = useReducedMotion();
  const accepted = useUi(store, (s) => s.accepted);
  const peek = useUi(store, (s) => s.peek);
  const who = agents(client.history);
  const list = chips(client.history, accepted);
  const scroller = useRef<HTMLUListElement>(null);
  const count = list.length;
  // accepted chips are the person's now: past a few, the oldest fold away until asked for
  const [unfolded, setUnfolded] = useState(false);
  const lane = useRef<HTMLElement>(null);
  const foldable = collapsed(list);
  // a chip never folds away under the pointer or the keyboard: the fold catches up once the lane is left
  const [settled, setSettled] = useState(foldable);
  const settle = () => {
    if (!lane.current?.matches(":focus-within, :hover")) setSettled(foldable);
  };
  useEffect(settle, [foldable]);
  const folded = Math.min(settled, foldable);
  // keep the newest chip in view
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when a chip is added
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [count]);
  const point = (c: Chip | null) =>
    store.set(
      c
        ? { hoverChip: c.rev, hoverFlash: { rev: c.rev, ids: c.ids, agent: c.agent, label: c.label } }
        : { hoverChip: null },
    );
  const select = (ids: readonly Id[]) => {
    const live = ids.filter((id) => client.doc?.nodes.has(id));
    props.onShow(live); // first: going to another page clears the selection
    store.set({ selection: live });
  };
  const accept = (revs: readonly number[]) => store.set({ accepted: new Set([...accepted, ...revs]) });
  const revert = async (c: Chip) => {
    if (peek) store.set({ peek: null });
    const r = await client.revert(c.rev);
    if (!r) props.onNotice(`“${c.label}” cannot be taken back any more`);
    else if (!r.ok) props.onNotice(r.message ?? "That could not be reverted");
    else if (r.skipped)
      props.onNotice(
        `Reverted “${c.label}”. ${r.skipped} ${r.skipped === 1 ? "change" : "changes"} made since ${r.skipped === 1 ? "was" : "were"} kept`,
      );
  };
  /** Shows the document as it was before this chip's transaction, or the live one again. */
  const before = async (c: Chip) => {
    if (peek?.rev === c.rev) return store.set({ peek: null });
    const doc = await client.at(c.rev - 1);
    if (typeof doc === "string") props.onNotice(doc);
    else if (doc) store.set({ peek: { rev: c.rev, label: c.label, doc } });
    else props.onNotice("Klein no longer remembers the document that far back");
  };
  /**
   * Left and Right go from chip to chip. While looking back, the canvas goes with them: the document steps
   * through what the agents did, and Right from the newest chip is back to now.
   */
  const step = (from: Chip, by: -1 | 1) => {
    const shown = list.slice(unfolded ? 0 : folded); // a chip folded away is not a step
    const next = shown[shown.indexOf(from) + by];
    if (!next) return by > 0 && peek ? store.set({ peek: null }) : undefined;
    scroller.current?.querySelector<HTMLElement>(`[data-rev="${next.rev}"]`)?.focus();
    if (peek) before(next);
  };
  const waiting = list.filter((c) => c.state === "applied");
  const nameOf = (id: Id) => client.doc?.nodes.get(id)?.name ?? "a deleted layer";

  return (
    <section
      ref={lane}
      className="ed-lane"
      aria-label="Agent lane"
      onPointerLeave={settle}
      onBlur={() => requestAnimationFrame(settle)} // after focus has landed somewhere
    >
      {who.length === 0 ? (
        (props.note ?? (
          <span className="c-3">No agent has changed this document. Changes appear here, one chip each.</span>
        ))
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
            {folded > 0 && (
              <li>
                <button
                  type="button"
                  className="k-chip k-chip--accepted"
                  aria-expanded={unfolded}
                  onClick={() => setUnfolded(!unfolded)}
                >
                  {unfolded ? "Show fewer" : `+${folded} accepted`}
                </button>
              </li>
            )}
            <AnimatePresence initial={false}>
              {list.slice(unfolded ? 0 : folded).map((c) => {
                return (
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
                    {/* not modal: the scroll lock a modal menu takes is an inline <style>, which the page's policy blocks */}
                    <Menu.Root modal={false}>
                      <Menu.Trigger asChild>
                        <button
                          type="button"
                          className={`k-chip k-chip--${c.state}${peek?.rev === c.rev ? " is-current" : ""}`}
                          data-rev={c.rev}
                          aria-keyshortcuts="Enter Backspace B ArrowLeft ArrowRight"
                          {...(c.count > 1 ? tip(`tip-chip-${c.rev}`) : {})}
                          onPointerEnter={() => point(c)}
                          onPointerLeave={() => point(null)}
                          onFocus={() => point(c)}
                          onBlur={() => point(null)}
                          onKeyDown={(e) => {
                            if (e.ctrlKey || e.metaKey || e.altKey) return;
                            const key = e.key.toLowerCase();
                            if (key === "arrowleft" || key === "arrowright")
                              step(c, key === "arrowleft" ? -1 : 1);
                            else if (key === "b") before(c);
                            else if (c.state === "reverted") return;
                            else if (e.key === "Enter") accept([c.rev]);
                            else if (e.key === "Backspace" || e.key === "Delete") revert(c);
                            else return;
                            e.preventDefault(); // the key did its work: the menu stays shut
                          }}
                        >
                          {c.state === "accepted" && <Check className="i i--sm" aria-hidden="true" />}
                          {c.state === "reverted" && <Undo2 className="i i--sm" aria-hidden="true" />}
                          {/* the name a screen reader hears: agent, action, size, state; what is visible is part of it */}
                          <span className="sr-only">{c.name}: </span>
                          <span className="what">{c.label}</span>
                          {c.count > 1 && (
                            <span className="n" aria-hidden="true">
                              {c.count}
                            </span>
                          )}
                          <span className="sr-only">
                            , {c.count} {c.count === 1 ? "layer" : "layers"}, {c.state}
                            {(c.kept.length > 0 || !!c.brand) && ", "}
                          </span>
                          {c.kept.length > 0 && <span className="kept">kept {c.kept.length}</span>}
                          {c.kept.length > 0 && !!c.brand && <span className="sr-only">, </span>}
                          {!!c.brand && <span className="kept">{c.brand} off brand</span>}
                        </button>
                      </Menu.Trigger>
                      <Menu.Portal container={lane.current ?? undefined}>
                        <Menu.Content className="k-menu" align="start" side="top" sideOffset={6}>
                          <DiffThumb client={client} chip={c} renderer={props.renderer} env={props.env} />
                          <Menu.Item className="k-menu-item" onSelect={() => select(c.ids)}>
                            Show what it changed
                          </Menu.Item>
                          <Menu.CheckboxItem
                            className="k-menu-item"
                            checked={peek?.rev === c.rev}
                            onCheckedChange={() => before(c)}
                          >
                            Show the document before it<span className="mono">B</span>
                          </Menu.CheckboxItem>
                          {c.state !== "reverted" && (
                            <>
                              <Menu.Separator className="k-menu-sep" />
                              {c.state === "applied" && (
                                <Menu.Item className="k-menu-item" onSelect={() => accept([c.rev])}>
                                  Accept<span className="mono">Enter</span>
                                </Menu.Item>
                              )}
                              <Menu.Item className="k-menu-item" onSelect={() => revert(c)}>
                                Revert<span className="mono">Backspace</span>
                              </Menu.Item>
                            </>
                          )}
                          {c.kept.length > 0 && (
                            <Menu.Group>
                              <Menu.Separator className="k-menu-sep" />
                              <Menu.Label className="k-menu-label">
                                Kept, because it was changed after this
                              </Menu.Label>
                              {c.kept.map((k) => (
                                <Menu.Item
                                  key={`${k.id}/${k.prop ?? ""}`}
                                  className="k-menu-item k-menu-item--note"
                                  onSelect={() => select([k.id])}
                                >
                                  <span>
                                    {nameOf(k.id)}
                                    {k.prop ? ` · ${propLabel(k.prop)}` : ""}
                                  </span>
                                  <span className="c-3">{k.reason}</span>
                                </Menu.Item>
                              ))}
                            </Menu.Group>
                          )}
                          {c.script && (
                            <Menu.Group>
                              <Menu.Separator className="k-menu-sep" />
                              <Menu.Label className="k-menu-label">
                                Made by this script, seed {c.script.seed}
                              </Menu.Label>
                              <pre className="lane-script">{c.script.src}</pre>
                            </Menu.Group>
                          )}
                        </Menu.Content>
                      </Menu.Portal>
                    </Menu.Root>
                    {c.count > 1 && <Tip id={`tip-chip-${c.rev}`}>{c.count} layers</Tip>}
                  </motion.li>
                );
              })}
            </AnimatePresence>
          </ul>
          {waiting.length > 0 && (
            <button
              type="button"
              className="k-btn k-btn--primary k-btn--sm lane-accept"
              onClick={() => accept(waiting.map((c) => c.rev))}
            >
              Accept all
            </button>
          )}
        </>
      )}
    </section>
  );
}
