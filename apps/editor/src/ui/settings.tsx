import { type Accent, accents, type Backdrop, backdrops } from "@klein/tokens";
import { useEffect, useId, useRef } from "react";
import type { Settings } from "../settings.ts";
import { Seg } from "./inspector.tsx";

const ACCENTS: Record<Accent, string> = {
  ultramarine: "Ultramarine",
  teal: "Teal",
  azure: "Azure",
  violet: "Violet",
};
const BACKDROPS: Record<Backdrop, string> = { dark: "Dark", black: "Black", grey: "Grey" };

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
  onChange(change: Partial<Settings>): void;
  onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const ids = useId();
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="k-dialog st-dialog"
      aria-labelledby={`${ids}-title`}
      onClose={props.onClose}
    >
      <h1 id={`${ids}-title`} className="t-title">
        Settings
      </h1>
      <div className="ex-form">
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
      </div>
      <form method="dialog" className="k-dialog-actions">
        <button type="submit" className="k-btn k-btn--primary k-btn--lg">
          Done
        </button>
      </form>
    </dialog>
  );
}
