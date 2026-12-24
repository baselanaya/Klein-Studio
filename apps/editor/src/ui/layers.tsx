import { childrenOf, type Id, type Kind, type Op, type Place } from "@klein/core";
import {
  Box,
  ChevronDown,
  ChevronRight,
  Circle,
  Component,
  Diamond,
  Film,
  Frame,
  Group,
  Image,
  type LucideIcon,
  Minus,
  Scissors,
  Smartphone,
  Spline,
  Square,
  Type,
  Video,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { goTo } from "../actions.ts";
import type { CanvasView } from "../canvas.ts";
import type { DocClient } from "../doc-client.ts";
import { outermost } from "../manip.ts";
import { type Agent, type Drop, dropTarget, keyMove, moveTo, rows, treeKey } from "../model.ts";
import { type Store, useUi } from "../store.ts";
import { PageAgents } from "./agents.tsx";
import { tintStyle } from "./lane.tsx";
import { PeerDots } from "./peers.tsx";

const ICONS: Partial<Record<Kind, LucideIcon>> = {
  frame: Frame,
  rect: Square,
  ellipse: Circle,
  line: Minus,
  path: Spline,
  image: Image,
  text: Type,
  group: Group,
  stage: Box,
  camera: Video,
  video: Film,
  device: Smartphone,
};

/** The pages, and the layers of the page shown, as an ARIA tree with one tab stop. */
/** How near, in pixels, a dragged row must come to the list's top or bottom edge for the list to scroll. */
const EDGE = 28;
/** Escape in the panel's lists: back to the canvas, where the keys act on the document. */
const toCanvas = () => document.querySelector<HTMLElement>(".ed-canvas canvas")?.focus();
export function Layers(props: {
  client: DocClient;
  store: Store;
  canvas: CanvasView | null;
  touched: ReadonlyMap<Id, number>;
  agents: readonly Agent[];
}) {
  const { client, store } = props;
  const doc = client.doc;
  const page = useUi(store, (s) => s.page);
  const expanded = useUi(store, (s) => s.expanded);
  const selection = useUi(store, (s) => s.selection);
  const [focus, setFocus] = useState<Id | null>(null);
  const tree = useRef<HTMLDivElement>(null);
  const list = doc && page ? rows(doc, page, expanded, props.touched) : [];
  const pages = doc ? childrenOf(doc, doc.root).filter((p) => p.kind === "page" || p.kind === "scene") : [];
  // the row that takes Tab: the focused one, else the first selected one, else the first
  const stop =
    list.find((r) => r.id === focus)?.id ?? list.find((r) => selection.includes(r.id))?.id ?? list[0]?.id;

  // a layer picked on the canvas is opened up to in the tree and scrolled to
  const first = selection[0];
  useEffect(() => {
    const d = props.client.doc;
    if (!first || !d) return;
    const open = new Set(store.get().expanded);
    const before = open.size;
    for (let n = d.nodes.get(first); n?.parent; n = d.nodes.get(n.parent)) open.add(n.parent);
    if (open.size !== before) store.set({ expanded: open });
    requestAnimationFrame(() =>
      tree.current?.querySelector(`[data-id="${CSS.escape(first)}"]`)?.scrollIntoView({ block: "nearest" }),
    );
  }, [first, props.client, store]);

  /** What was just done here, for a screen reader. */
  const [said, setSaid] = useState("");
  const [renaming, setRenaming] = useState<Id | null>(null);
  /** A row being dragged: where it would land, and where on screen to show that. */
  const [drop, setDrop] = useState<(Drop & { y: number; level: number }) | null>(null);
  const [landed, setLanded] = useState<readonly Id[]>([]);
  const pull = useRef<{ ids: Id[]; x: number; y: number; moved: boolean } | null>(null);
  /** While a dragged row is near the top or bottom edge: how fast the list scrolls, and the frame that does it. */
  const edge = useRef({ speed: 0, frame: 0 });
  const dropRef = useRef(drop);
  dropRef.current = drop;
  const nameOf = (id: Id | null | undefined) => (id && doc?.nodes.get(id)?.name) || "layer";
  const whereOf = (parent: Id) => (parent === page ? "the page" : nameOf(parent));
  /** One change by the person; then the words for it. */
  const change = async (label: string, ops: Op[], words: string) => {
    const r = await client.apply(label, ops);
    setSaid(r.ok ? words : (r.message ?? "That could not be done"));
    return r.ok;
  };
  const transformOf = (id: Id) => props.canvas?.layerOf(id)?.transform;
  const move = (ids: Id[], place: Place, words: string) => {
    if (!doc) return;
    const reparented = ids.some((id) => doc.nodes.get(id)?.parent !== place.parent);
    if (place.parent !== page) toggle(place.parent as Id, true); // what is moved stays in sight
    setLanded(ids);
    change(
      reparented ? `Move ${nameOf(ids[0])}` : `Reorder ${nameOf(ids[0])}`,
      moveTo(doc, ids, place, transformOf),
      words,
    );
  };
  /**
   * A change is on screen at once, so the row it took the focus from is gone by the next frame: give the focus
   * to this one then. Not when the answer comes back: by then the person may be somewhere else.
   */
  const keepFocus = (id: Id | undefined) =>
    requestAnimationFrame(() => {
      if (!tree.current?.contains(document.activeElement)) focusRow(id);
    });
  const endPull = (commit: boolean) => {
    const p = pull.current;
    const to = dropRef.current;
    pull.current = null;
    window.removeEventListener("keydown", onEscape, true);
    setDrop(null);
    if (!commit || !p?.moved || !to) return;
    const what = p.ids.length === 1 ? nameOf(p.ids[0]) : `${p.ids.length} layers`;
    move(
      p.ids,
      { parent: to.parent, before: to.before },
      to.inside
        ? `Moved ${what} into ${whereOf(to.parent)}`
        : `Moved ${what}${to.before ? ` above ${nameOf(to.before)}` : ` to the end of ${whereOf(to.parent)}`}`,
    );
  };
  const endRef = useRef(endPull);
  endRef.current = endPull;
  // Escape while a row is held: the pointer has the capture, so the key is heard on the window. Listened for
  // from the press itself, not from an effect: the key may come before React has got round to one.
  const onEscape = useRef((e: KeyboardEvent) => {
    if (e.key !== "Escape" || !pull.current?.moved) return;
    e.stopPropagation();
    endRef.current(false);
    setSaid("Move cancelled");
  }).current;
  useEffect(() => () => window.removeEventListener("keydown", onEscape, true), [onEscape]);

  const toggle = (id: Id, open: boolean) => {
    const next = new Set(store.get().expanded);
    if (open) next.add(id);
    else next.delete(id);
    store.set({ expanded: next });
  };
  const focusRow = (id: Id | undefined) => {
    if (!id) return;
    setFocus(id);
    tree.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`)?.focus();
  };
  const select = (id: Id, add: boolean) => {
    const now = store.get().selection;
    store.set({ selection: add ? (now.includes(id) ? now.filter((s) => s !== id) : [...now, id]) : [id] });
  };

  return (
    <aside className="k-panel ed-left" aria-label="Layers">
      <div className="k-panel-head">
        <h2 className="t-strong" style={{ fontSize: "inherit" }}>
          Layers
        </h2>
      </div>
      {pages.length > 1 && (
        <nav
          className="pages"
          aria-label="Pages"
          // one tab stop, as the tree below: the arrows go from page to page, Escape goes back to the canvas
          onKeyDown={(e) => {
            const rows = [...e.currentTarget.querySelectorAll("button")];
            const at = rows.indexOf(e.target as HTMLButtonElement);
            if (e.key === "Escape") return toCanvas();
            const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[e.key];
            if (to === undefined || e.ctrlKey || e.metaKey || e.altKey) return;
            e.preventDefault();
            rows[Math.min(rows.length - 1, Math.max(0, to))]?.focus();
          }}
        >
          {pages.map((p) => {
            const count = childrenOf(doc as NonNullable<typeof doc>, p.id).length;
            return (
              <button
                key={p.id}
                type="button"
                className="k-tree-row"
                aria-current={p.id === page ? "page" : undefined}
                tabIndex={p.id === page ? 0 : -1}
                onClick={() => store.set(goTo(p.id))}
              >
                <span className={`trunc ${p.id === page ? "t-strong" : "c-2"}`}>{p.name}</span>
                {/* the name and the count are two things: read as "Screens, 3 layers", not "Screens3" */}
                <span className="sr-only">, </span>
                <span className="tail mono">
                  {p.kind === "scene" ? "scene" : count}
                  {p.kind !== "scene" && (
                    <span className="sr-only">{count === 1 ? " layer" : " layers"}</span>
                  )}
                  {p.id !== page && <PageAgents client={props.client} page={p.id} />}
                  {p.id !== page && <PeerDots store={store} page={p.id} />}
                </span>
              </button>
            );
          })}
        </nav>
      )}
      {list.length === 0 ? (
        <p className="c-3" style={{ padding: "12px" }}>
          {doc ? "No layers on this page." : "Opening the document."}
        </p>
      ) : (
        <div
          ref={tree}
          className="k-tree"
          role="tree"
          aria-label="Layers"
          aria-multiselectable="true"
          onPointerMove={(e) => {
            const p = pull.current;
            if (!p || !doc) return;
            if (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 4) return;
            // only now does the tree take the pointer (so the row can be dragged beyond the panel): a capture
            // taken on the press would take the click and the double click away from the row too
            if (!p.moved) e.currentTarget.setPointerCapture(e.pointerId);
            p.moved = true;
            const els = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-id]")];
            const box = e.currentTarget.getBoundingClientRect();
            // near the top or the bottom edge the list scrolls, faster the nearer; it goes on while the pointer rests there
            // shortcut: the drop line is found again only when the pointer next moves, not on every scrolled frame
            const [above, below] = [box.top + EDGE - e.clientY, e.clientY - (box.bottom - EDGE)];
            edge.current.speed = above > 0 ? -above / 3 : below > 0 ? below / 3 : 0;
            if (edge.current.speed && !edge.current.frame) {
              const el = e.currentTarget;
              const step = () => {
                edge.current.frame = 0;
                if (!pull.current?.moved || !edge.current.speed) return;
                el.scrollTop += edge.current.speed;
                edge.current.frame = requestAnimationFrame(step);
              };
              edge.current.frame = requestAnimationFrame(step);
            }
            const over = Math.max(
              0,
              els.findLastIndex((el) => el.getBoundingClientRect().top <= e.clientY),
            );
            const r = els[over]?.getBoundingClientRect();
            if (!r) return;
            const frac = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
            const to = dropTarget(doc, list, p.ids, over, frac);
            const line =
              to &&
              (els[to.line]?.getBoundingClientRect().top ?? els.at(-1)?.getBoundingClientRect().bottom ?? 0);
            const level = to
              ? (list.find((x) => x.id === to.before)?.level ??
                (list.find((x) => x.id === to.parent)?.level ?? 0) + 1)
              : 1;
            setDrop(
              to && line !== undefined
                ? { ...to, y: line - box.top + e.currentTarget.scrollTop, level }
                : null,
            );
            if (!to) dropRef.current = null;
          }}
          onPointerUp={() => endPull(true)}
          onLostPointerCapture={() => endPull(false)}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget && (e.target as HTMLElement).tagName === "INPUT") return; // renaming
            if (e.key === "Escape") return toCanvas();
            const at = list.findIndex((r) => r.id === (e.target as HTMLElement).dataset.id);
            const row = list[at];
            if (!row || !doc) return;
            if (e.altKey && !e.ctrlKey && !e.metaKey) {
              const way = ({ ArrowUp: "up", ArrowDown: "down", ArrowRight: "in", ArrowLeft: "out" } as const)[
                e.key
              ];
              if (!way) return;
              e.preventDefault();
              const place = keyMove(doc, row.id, way);
              if (!place)
                return setSaid(
                  `${row.name} cannot move ${way === "in" ? "into the layer above" : way === "out" ? "out any further" : way}`,
                );
              const words =
                way === "in"
                  ? `Moved ${row.name} into ${whereOf(place.parent as Id)}`
                  : way === "out"
                    ? `Moved ${row.name} out of ${nameOf(doc.nodes.get(row.id)?.parent)}`
                    : `Moved ${row.name} ${way}`;
              move([row.id], place, words);
              keepFocus(row.id);
              return;
            }
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            if (e.key === " ") {
              e.preventDefault();
              return select(row.id, e.shiftKey);
            }
            if (e.key === "Enter" || e.key === "F2") {
              e.preventDefault();
              return setRenaming(row.id);
            }
            if (e.key === "Delete" || e.key === "Backspace") {
              e.preventDefault();
              const ids = selection.includes(row.id) ? outermost(doc, selection) : [row.id];
              const words = ids.length === 1 ? `Deleted ${nameOf(ids[0])}` : `Deleted ${ids.length} layers`;
              const next =
                list.find((r, i) => i > at && !ids.includes(r.id) && r.level <= row.level) ?? list[at - 1];
              change(
                words.replace("Deleted", "Delete"),
                ids.map((id) => ({ op: "delete", id })),
                words,
              );
              keepFocus(next?.id);
              return;
            }
            const act = treeKey(list, at, e.key);
            if (act.expand) toggle(act.expand, true);
            else if (act.collapse) toggle(act.collapse, false);
            else if (act.focus !== undefined) focusRow(list[act.focus]?.id);
            else return;
            e.preventDefault();
          }}
        >
          {list.map((r) => {
            const Icon =
              r.kind === "instance"
                ? Diamond
                : r.kind === "frame" && doc?.nodes.get(r.id as Id)?.props.component === true
                  ? Component
                  : doc?.nodes.get(r.id as Id)?.props.mask === true
                    ? Scissors // a mask clips what comes after it
                    : (ICONS[r.kind] ?? Square);
            const agent = r.agent === undefined ? undefined : props.agents.find((a) => a.index === r.agent);
            return (
              // biome-ignore lint/a11y/useKeyWithClickEvents: the keys are handled once, on the tree
              <div
                key={r.id}
                data-id={r.id}
                role="treeitem"
                aria-level={r.level}
                aria-setsize={r.setsize}
                aria-posinset={r.posinset}
                aria-expanded={r.expanded}
                aria-selected={selection.includes(r.id)}
                tabIndex={r.id === stop ? 0 : -1}
                className={`k-tree-row${landed.includes(r.id) ? " is-landed" : ""}${drop?.inside && drop.parent === r.id ? " is-target" : ""}`}
                style={{ "--d": r.level - 1 } as React.CSSProperties}
                onAnimationEnd={() => setLanded([])}
                onFocus={() => setFocus(r.id)}
                onDoubleClick={() => setRenaming(r.id)}
                onPointerDown={(e) => {
                  if (e.button !== 0 || renaming || !doc || (e.target as HTMLElement).closest(".chev"))
                    return;
                  const ids = selection.includes(r.id) ? outermost(doc, selection) : [r.id];
                  pull.current = { ids, x: e.clientX, y: e.clientY, moved: false };
                  window.addEventListener("keydown", onEscape, true);
                }}
                onClick={(e) => {
                  if (renaming) return;
                  setFocus(r.id);
                  select(r.id, e.shiftKey || e.metaKey || e.ctrlKey);
                }}
              >
                {r.expanded === undefined ? (
                  <span className="chev" />
                ) : (
                  // not a tab stop: the arrow keys open and close a row
                  <span
                    className="chev"
                    aria-hidden="true"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggle(r.id, !r.expanded);
                    }}
                  >
                    {r.expanded ? <ChevronDown className="i" /> : <ChevronRight className="i" />}
                  </span>
                )}
                <Icon className="i" aria-hidden="true" />
                {renaming === r.id ? (
                  <input
                    className="k-tree-name"
                    aria-label="Layer name"
                    defaultValue={r.name}
                    maxLength={200}
                    // biome-ignore lint/a11y/noAutofocus: the field appears because the person asked to rename this row
                    autoFocus
                    onFocus={(e) => e.target.select()}
                    onClick={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                    onPointerDown={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                      if (e.key !== "Enter" && e.key !== "Escape") return;
                      e.preventDefault();
                      e.stopPropagation();
                      if (e.key === "Escape") e.currentTarget.value = r.name; // the blur below then changes nothing
                      focusRow(r.id);
                    }}
                    onBlur={(e) => {
                      const name = e.target.value.trim();
                      setRenaming(null);
                      if (name && name !== r.name)
                        change(`Rename ${r.name}`, [{ op: "set", id: r.id, name }], `Renamed to ${name}`);
                    }}
                  />
                ) : (
                  <span className={`trunc${r.level === 1 ? " t-strong" : ""}`}>{r.name}</span>
                )}
                {agent && (
                  <span className="tail">
                    <span
                      className="dot-agent"
                      role="img"
                      style={tintStyle(agent.index)}
                      aria-label={`changed by ${agent.name}`}
                    />
                  </span>
                )}
              </div>
            );
          })}
          {drop && !drop.inside && (
            <div
              className="k-tree-drop"
              style={{ top: drop.y, "--d": drop.level - 1 } as React.CSSProperties}
            />
          )}
        </div>
      )}
      <span className="sr-only" aria-live="polite">
        {said}
      </span>
    </aside>
  );
}
