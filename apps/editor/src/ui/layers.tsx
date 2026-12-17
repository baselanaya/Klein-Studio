import { childrenOf, type Id, type Kind } from "@klein/core";
import {
  ChevronDown,
  ChevronRight,
  Circle,
  Frame,
  Group,
  Image,
  type LucideIcon,
  Minus,
  Spline,
  Square,
  Type,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { CanvasView } from "../canvas.ts";
import type { DocClient } from "../doc-client.ts";
import { type Agent, rows, treeKey } from "../model.ts";
import { type Store, useUi } from "../store.ts";
import { tintStyle } from "./lane.tsx";

const ICONS: Partial<Record<Kind, LucideIcon>> = {
  frame: Frame,
  rect: Square,
  ellipse: Circle,
  line: Minus,
  path: Spline,
  image: Image,
  text: Type,
  group: Group,
};

/** The pages, and the layers of the page shown, as an ARIA tree with one tab stop. */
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
  const pages = doc ? childrenOf(doc, doc.root) : [];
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
        <nav className="pages" aria-label="Pages">
          {pages.map((p) => (
            <button
              key={p.id}
              type="button"
              className="k-tree-row"
              aria-current={p.id === page ? "page" : undefined}
              onClick={() => store.set({ page: p.id, selection: [] })}
            >
              <span className={`trunc ${p.id === page ? "t-strong" : "c-2"}`}>{p.name}</span>
              <span className="tail mono">{childrenOf(doc as NonNullable<typeof doc>, p.id).length}</span>
            </button>
          ))}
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
          onKeyDown={(e) => {
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            const at = list.findIndex((r) => r.id === (e.target as HTMLElement).dataset.id);
            const row = list[at];
            if (!row) return;
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              return select(row.id, e.shiftKey);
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
            const Icon = ICONS[r.kind] ?? Square;
            const agent = r.agent === undefined ? undefined : props.agents.find((a) => a.index === r.agent);
            return (
              // biome-ignore lint/a11y/useKeyWithClickEvents: the keys are handled once, on the tree
              <div
                key={r.id}
                data-id={r.id}
                className="k-tree-row"
                role="treeitem"
                aria-level={r.level}
                aria-setsize={r.setsize}
                aria-posinset={r.posinset}
                aria-expanded={r.expanded}
                aria-selected={selection.includes(r.id)}
                tabIndex={r.id === stop ? 0 : -1}
                style={{ "--d": r.level - 1 } as React.CSSProperties}
                onFocus={() => setFocus(r.id)}
                onClick={(e) => {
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
                <span className={`trunc${r.level === 1 ? " t-strong" : ""}`}>{r.name}</span>
                {agent && (
                  <span className="tail">
                    <span
                      className="dot-agent"
                      role="img"
                      style={tintStyle(agent.index)}
                      aria-label={`changed by ${agent.name}`}
                      title={`Changed by ${agent.name}`}
                    />
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </aside>
  );
}
