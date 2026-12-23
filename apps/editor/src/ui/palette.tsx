import { Search } from "lucide-react";
import { Fragment, useEffect, useId, useRef, useState } from "react";
import type { Action } from "../actions.ts";

/** Every word of the query is somewhere in the title: "ali le" finds "Align left". */
export const matches = (title: string, query: string) => {
  const t = title.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => t.includes(word));
};

/** A key as keycaps: "Ctrl+D", "Ctrl++" and "+" each split where a "+" joins two keys. */
export const Keys = ({ keys }: { keys: string }) => (
  <span className="short" aria-hidden="true">
    {keys.split(/\+(?=.)/).map((k) => (
      <kbd key={k} className="k-kbd">
        {k}
      </kbd>
    ))}
  </span>
);

/**
 * The command palette: type a few letters of what you want, Enter runs it. A modal dialog, so the browser keeps
 * the focus inside, closes it on Escape and gives the focus back to where the person was. The list is a
 * listbox the input points into; the focus never leaves the input.
 */
export function Palette(props: {
  /** 0 for closed; a new number for each time it is asked for. */
  open: number;
  actions: readonly Action[];
  onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const id = useId();
  const filter = (q: string) =>
    props.actions.filter((a) => a.enabled && matches(`${a.title} ${a.words ?? ""}`, q.trim()));
  const found = filter(query);
  const active = found[Math.min(at, found.length - 1)];
  /** What to run once the dialog has closed and the focus is back where it was. */
  const chosen = useRef<Action | null>(null);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (props.open && !d.open) {
      setQuery("");
      setAt(0);
      d.showModal();
    } else if (!props.open && d.open) d.close();
  }, [props.open]);
  // keep the active row in view
  useEffect(() => {
    if (active) document.getElementById(`${id}-${active.id}`)?.scrollIntoView({ block: "nearest" });
  }, [active, id]);

  const pick = (a: Action | undefined) => {
    if (!a) return;
    chosen.current = a;
    dialog.current?.close();
  };
  let group = "";
  return (
    <dialog
      ref={dialog}
      className="k-cmd"
      aria-label="Command palette"
      // a click outside closes it, where the browser knows how; the click handler below is for the others
      {...({ closedby: "any" } as object)}
      onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
      onKeyDown={(e) => e.stopPropagation()} // the editor's own keys are not for here
      onClose={(e) => {
        const a = chosen.current;
        chosen.current = null;
        // cleared on the way out too: an open that races this close must not show the last search
        setQuery("");
        setAt(0);
        // a close event that arrives after the palette was asked for again is not this palette's
        if (!e.currentTarget.open) props.onClose();
        // after the browser has handed the focus back: a command may move it again (typing into a text)
        if (a) queueMicrotask(() => a.run());
      }}
    >
      <div className="k-cmd-input">
        <Search className="i" aria-hidden="true" />
        <input
          type="text"
          role="combobox"
          aria-label="Command"
          aria-expanded="true"
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={active ? `${id}-${active.id}` : undefined}
          placeholder="Search commands…"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setAt(0);
          }}
          onKeyDown={(e) => {
            // Enter and the arrows belong to an input method while it composes
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            const move = { ArrowDown: 1, ArrowUp: -1 }[e.key];
            // the input is the palette's one stop: Tab from it would leave the focus on nothing
            if (e.key === "Tab") return e.preventDefault();
            if (move && found.length)
              setAt((Math.min(at, found.length - 1) + move + found.length) % found.length);
            else if (e.key === "Home") setAt(0);
            else if (e.key === "End") setAt(found.length - 1);
            // the words typed may not have been rendered yet: run the first match for what the input says
            else if (e.key === "Enter")
              pick(e.currentTarget.value === query ? active : filter(e.currentTarget.value)[0]);
            else return;
            e.preventDefault();
          }}
        />
      </div>
      <div className="k-cmd-list" role="listbox" id={`${id}-list`} aria-label="Commands" tabIndex={-1}>
        {found.map((a) => {
          const head = a.group !== group ? a.group : "";
          group = a.group;
          return (
            <Fragment key={a.id}>
              {head && (
                <div className="k-cmd-group" role="presentation">
                  {head}
                </div>
              )}
              {/* biome-ignore lint/a11y/useKeyWithClickEvents: the keys are the input's; the focus stays there */}
              <div
                id={`${id}-${a.id}`}
                className={`k-cmd-item${a === active ? " is-active" : ""}`}
                role="option"
                tabIndex={-1}
                aria-selected={a === active}
                onPointerMove={() => setAt(found.indexOf(a))}
                onClick={() => pick(a)}
              >
                {a.title}
                {a.keys && <Keys keys={a.keys} />}
              </div>
            </Fragment>
          );
        })}
      </div>
      {!found.length && <output className="k-cmd-none">No command matches “{query.trim()}”</output>}
      <div className="k-cmd-foot" aria-hidden="true">
        <span>
          <kbd className="k-kbd">↑</kbd>
          <kbd className="k-kbd">↓</kbd>Move
        </span>
        <span>
          <kbd className="k-kbd">Enter</kbd>Run
        </span>
        <span>
          <kbd className="k-kbd">Esc</kbd>Close
        </span>
      </div>
    </dialog>
  );
}
