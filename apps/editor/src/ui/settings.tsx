import {
  type Accent,
  accents,
  type Backdrop,
  backdrops,
  bind,
  bindings,
  type Command,
  commands,
  holderOf,
  isKey,
  type KeyChanges,
  keysOf,
  type Preset,
  presetOf,
  presets,
  reservedKey,
} from "@klein/tokens";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import type { Settings } from "../settings.ts";
import { Seg } from "./inspector.tsx";

const ACCENTS: Record<Accent, string> = {
  ultramarine: "Ultramarine",
  teal: "Teal",
  azure: "Azure",
  violet: "Violet",
};
const BACKDROPS: Record<Backdrop, string> = { dark: "Dark", black: "Black", grey: "Grey" };
const LAYOUTS: Record<Preset, string> = { design: "Design", motion: "Motion", review: "Review" };

const swatch = (color: string, label: string) => (
  <>
    <span className="st-swatch" style={{ background: color }} aria-hidden="true" />
    {label}
  </>
);

/**
 * The person's settings, for every document. A pick applies at once and is saved; there is nothing to confirm.
 * Rose (agents) and gold (time) are not here: each colour means one thing.
 */
export function SettingsDialog(props: {
  settings: Settings;
  /** "keys": it opens at the list of shortcuts, the focus on the first of them. */
  /** Where it opens. A new object for each ask, so an ask that comes before the last close event opens it again. */
  open: { at: "all" | "keys" };
  onChange(change: Partial<Settings>): void;
  onClose(): void;
  /** A guest's tab (M20): their name is the one the owner shared with, so there is none to set. */
  guest?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const name = useRef<HTMLInputElement>(null);
  const ids = useId();
  // kept when it is done with, not per key: a save per key could land out of order
  const keepName = () => {
    const value = name.current?.value;
    if (value !== undefined && value !== props.settings.name) props.onChange({ name: value });
  };
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    if (props.open.at === "keys") dialog.current?.querySelector<HTMLElement>(".st-key")?.focus();
  }, [props.open]);
  return (
    <dialog
      ref={dialog}
      className="k-dialog st-dialog"
      aria-labelledby={`${ids}-title`}
      onClose={(e) => {
        // a close event that arrives after the dialog was asked for again is not this one's
        if (e.currentTarget.open) return;
        keepName();
        props.onClose();
      }}
    >
      <h1 id={`${ids}-title`} className="t-title">
        Settings
      </h1>
      <div className="ex-form">
        {!props.guest && (
          <>
            <label className="ex-label" htmlFor={`${ids}-name`}>
              Your name
            </label>
            <span className="k-field k-field--md">
              <input
                ref={name}
                id={`${ids}-name`}
                defaultValue={props.settings.name}
                maxLength={64}
                spellCheck={false}
                autoComplete="name"
                aria-describedby={`${ids}-name-hint`}
                onBlur={keepName}
                onKeyDown={(e) => e.key === "Enter" && keepName()}
              />
            </span>
            <p id={`${ids}-name-hint`} className="ex-hint">
              Your changes carry it, so agents see who made them.
            </p>
          </>
        )}
        <span className="ex-label">Accent</span>
        <Seg<Accent>
          label="Accent"
          value={props.settings.accent}
          options={(Object.keys(ACCENTS) as Accent[]).map((a) => [a, swatch(accents[a][400], ACCENTS[a])])}
          onChange={(accent) => props.onChange({ accent })}
        />
        <span className="ex-label">Backdrop</span>
        <Seg<Backdrop>
          label="Canvas backdrop"
          value={props.settings.backdrop}
          options={(Object.keys(BACKDROPS) as Backdrop[]).map((b) => [b, swatch(backdrops[b], BACKDROPS[b])])}
          onChange={(backdrop) => props.onChange({ backdrop })}
        />
        <p className="ex-hint">Yours in every document. Selection, handles and focus take the accent.</p>
        <span className="ex-label">Layout</span>
        <Seg<Preset>
          label="Layout"
          value={presetOf(props.settings.layout)}
          options={(Object.keys(LAYOUTS) as Preset[]).map((p) => [p, LAYOUTS[p]])}
          onChange={(p) => props.onChange({ layout: presets[p] })}
        />
        <p className="ex-hint">
          Design is the default. Motion gives the timeline room, Review folds all but the canvas, the lane and
          the properties. Drag a panel's edge to resize it; double-click it, or Enter on it, to fold it.
        </p>
      </div>
      <Shortcuts keys={props.settings.keys} onChange={(keys) => props.onChange({ keys })} />
      <form method="dialog" className="k-dialog-actions">
        <button type="submit" className="k-btn k-btn--primary k-btn--lg">
          Done
        </button>
      </form>
    </dialog>
  );
}

const GROUPS = [...new Set(commands.map((c) => c.group))];
const HEADS: Partial<Record<Command["group"], string>> = { Text: "While typing in a text" };
const MODIFIERS = new Set(["Control", "Shift", "Alt", "Meta", "AltGraph", "CapsLock", "Fn", "OS"]);

/**
 * Every command and its key. Choose a key's button, then press the new one: it is taken unless another command
 * where it is heard has it, or the browser or the editor's own moving around needs it. Escape gives up.
 */
function Shortcuts(props: { keys: KeyChanges; onChange(keys: KeyChanges): void }) {
  const ids = useId();
  const [recording, setRecording] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const map = bindings(props.keys);
  const known = new Set(commands.map((c) => c.id));
  const changed = Object.keys(props.keys).some((id) => known.has(id));
  const shown = (c: Command) => map.get(c.id)?.[0];

  const record = (c: Command, e: KeyboardEvent<HTMLButtonElement>) => {
    if (recording !== c.id || e.key === "Tab") return; // Tab still leaves, and the blur stops recording
    e.preventDefault();
    e.stopPropagation(); // not the editor's keys, and not the dialog's Escape
    if (e.key === "Escape") {
      setRecording(null);
      return setSaid(`Cancelled. ${c.label} keeps ${shown(c) ?? "no key"}.`);
    }
    if (MODIFIERS.has(e.key) || e.nativeEvent.isComposing) return; // the key that comes with them
    const keys = keysOf(e);
    const holder = holderOf(map, keys, c.context);
    const refused = !isKey(keys)
      ? `${keys} cannot be used`
      : (reservedKey(keys) ?? (holder && holder.id !== c.id ? `${keys} is already ${holder.label}'s` : ""));
    if (refused) return setSaid(`${refused}. Press another key, or Escape.`);
    setRecording(null);
    props.onChange(bind(props.keys, c.id, keys));
    setSaid(`${c.label}: ${keys}.`);
  };

  return (
    <section className="st-keys" aria-labelledby={`${ids}-keys`}>
      <div className="st-keys-head">
        <h2 id={`${ids}-keys`}>Shortcuts</h2>
        <button
          type="button"
          className="k-btn k-btn--secondary k-btn--sm"
          disabled={!changed}
          onClick={() => {
            // ids from another version are not this one's to reset
            props.onChange(Object.fromEntries(Object.entries(props.keys).filter(([id]) => !known.has(id))));
            setSaid("Every shortcut is back to its default.");
          }}
        >
          Reset all
        </button>
      </div>
      <p className="ex-hint">Choose a key, then press the new one. Escape cancels.</p>
      <div className="st-keys-list">
        <table>
          {GROUPS.map((group) => (
            <tbody key={group}>
              <tr>
                <th scope="rowgroup" colSpan={3}>
                  {HEADS[group] ?? group}
                </th>
              </tr>
              {commands
                .filter((c) => c.group === group)
                .map((c) => {
                  const key = shown(c);
                  const on = recording === c.id;
                  return (
                    <tr key={c.id}>
                      <th scope="row">{c.label}</th>
                      <td>
                        <button
                          type="button"
                          className={`k-btn k-btn--ghost k-btn--sm st-key${on ? " is-recording" : ""}`}
                          aria-label={`${c.label}: ${on ? "Press a key" : (key ?? "None")}`}
                          aria-pressed={on}
                          onClick={() => {
                            if (on) return;
                            setRecording(c.id);
                            setSaid(`Press the new key for ${c.label}, or Escape.`);
                          }}
                          onKeyDown={(e) => record(c, e)}
                          onBlur={() => on && setRecording(null)}
                        >
                          {on ? (
                            "Press a key"
                          ) : key ? (
                            <kbd className="k-kbd">{key}</kbd>
                          ) : (
                            <span className="c-3">None</span>
                          )}
                        </button>
                      </td>
                      <td>
                        {Object.hasOwn(props.keys, c.id) && (
                          <button
                            type="button"
                            className="k-btn k-btn--link k-btn--sm"
                            aria-label={`Reset ${c.label}`}
                            onClick={() => {
                              props.onChange(bind(props.keys, c.id, undefined));
                              setSaid(`${c.label}: back to ${c.keys[0] ?? "no key"}.`);
                            }}
                          >
                            Reset
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          ))}
        </table>
      </div>
      <output className="st-said">{said}</output>
    </section>
  );
}
