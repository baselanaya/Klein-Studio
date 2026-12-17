import { type ReactNode, useEffect, useRef, useState } from "react";
import { evaluateExpr } from "../expr.ts";

const tidy = (v: number) => Math.round(v * 100) / 100;

/**
 * A number field: type a number or a sum and press Enter, step with the arrow keys (Shift: ten at a time),
 * or drag its grip sideways. A drag previews as it goes and is one change when let go; Escape puts it back.
 */
export function Scrub(props: {
  /** The accessible name: the grip is only a hint for the eye. */
  label: string;
  grip?: ReactNode;
  /** Null: the selected layers differ. */
  value: number | null;
  unit?: string | undefined;
  min?: number | undefined;
  max?: number | undefined;
  step?: number | undefined;
  onPreview(v: number): void;
  onCommit(v: number): void;
  onCancel(): void;
}) {
  const { value, step = 1, min = -1e9, max = 1e9 } = props;
  /** What is being typed; null when the field just shows the value. */
  const [text, setText] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);
  const drag = useRef<{ x: number; from: number; last: number; moved: boolean } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  // What was last asked for from the keyboard. The answer takes a round trip to the daemon, and a held key repeats
  // faster than that: the next step counts from here, not from the value still on its way.
  const sent = useRef<number | null>(null);
  if (sent.current === value) sent.current = null;
  const clamp = (v: number) => tidy(Math.min(max, Math.max(min, v)));

  const typed = (): boolean => {
    if (text === null) return true;
    const v = evaluateExpr(text, value ?? 0);
    if (v === null) return false;
    if (clamp(v) !== (sent.current ?? value)) {
      sent.current = clamp(v);
      props.onCommit(sent.current);
    }
    setText(null);
    return true;
  };
  const stop = (commit: boolean) => {
    const d = drag.current;
    drag.current = null;
    setScrubbing(false);
    if (!d?.moved) return;
    if (commit) props.onCommit(d.last);
    else props.onCancel();
  };
  const stopRef = useRef(stop);
  stopRef.current = stop;
  // Escape while the grip is held: the pointer has the capture, so the key is heard on the window
  useEffect(() => {
    if (!scrubbing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      stopRef.current(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [scrubbing]);

  return (
    <label className={`k-field k-scrub${invalid ? " is-invalid" : ""}${scrubbing ? " is-scrubbing" : ""}`}>
      {props.grip !== undefined && (
        // shortcut: the pointer stops at the screen's edge and so does the drag; use pointer lock when
        // people run out of room
        <span
          className="k-scrub-grip"
          aria-hidden="true"
          onPointerDown={(e) => {
            if (value === null || e.button !== 0) return;
            e.preventDefault(); // the drag is not a text selection
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { x: e.clientX, from: value, last: value, moved: false };
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d) return;
            const dx = Math.round(e.clientX - d.x);
            if (!d.moved && Math.abs(dx) < 3) return;
            d.moved = true;
            setScrubbing(true);
            d.last = clamp(d.from + dx * step * (e.shiftKey ? 10 : 1));
            props.onPreview(d.last);
          }}
          onPointerUp={() => {
            const clicked = drag.current && !drag.current.moved;
            stop(true);
            if (clicked) input.current?.select();
          }}
          onLostPointerCapture={() => stop(false)}
        >
          {props.grip}
        </span>
      )}
      <input
        ref={input}
        aria-label={props.label}
        aria-invalid={invalid || undefined}
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        placeholder={value === null ? "Mixed" : undefined}
        value={text ?? (value === null ? "" : String(tidy(sent.current ?? value)))}
        onChange={(e) => {
          setText(e.target.value);
          setInvalid(false);
        }}
        onFocus={(e) => e.target.select()}
        onBlur={() => {
          sent.current = null;
          if (!typed()) setText(null); // what could not be read is dropped, not kept as a trap
          setInvalid(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            setInvalid(!typed());
            e.currentTarget.select();
          } else if (e.key === "Escape" && text !== null) {
            e.stopPropagation(); // this Escape only takes the typing back
            setText(null);
            setInvalid(false);
          } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            const base =
              (text === null ? null : evaluateExpr(text, value ?? 0)) ?? sent.current ?? value ?? 0;
            const by = (e.key === "ArrowUp" ? 1 : -1) * step * (e.shiftKey ? 10 : 1);
            setText(null);
            setInvalid(false);
            sent.current = clamp(base + by);
            props.onCommit(sent.current);
          }
        }}
      />
      {props.unit && (
        <span className="k-scrub-unit" aria-hidden="true">
          {props.unit}
        </span>
      )}
    </label>
  );
}
