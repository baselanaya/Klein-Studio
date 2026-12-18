import { type CSSProperties, useEffect, useId, useRef, useState } from "react";
import { type Hsva, parseColor, toHex, toHsva } from "../color.ts";

type Handlers = { onPreview(hex: string): void; onCommit(hex: string): void; onCancel(): void };
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const pct = (v: number) => `${Math.round(v * 100)}%`;

/**
 * A colour, shown as a swatch that opens a picker beside it. The picker is the browser's own popover: it
 * closes on Escape or a click elsewhere and gives the focus back to the swatch, with no code here.
 */
export function Swatch({ color, label, ...handlers }: { color: string; label: string } & Handlers) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="k-swatch k-swatch--alpha"
        style={{ "--c": color } as CSSProperties}
        aria-label={label}
        aria-haspopup="dialog"
        popoverTarget={id}
      />
      <div
        id={id}
        popover="auto"
        className="k-picker"
        role="dialog"
        aria-label={label}
        onToggle={(e) => setOpen(e.newState === "open")}
      >
        {open && <Picker color={color} {...handlers} />}
      </div>
    </>
  );
}

/** A native range input that previews while it moves and commits when let go (the DOM's `change`, not React's). */
function Range(props: {
  label: string;
  className: string;
  style?: CSSProperties;
  max: number;
  value: number;
  text: string;
  onPreview(v: number): void;
  onCommit(v: number): void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const commit = useRef(props.onCommit);
  commit.current = props.onCommit;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const done = () => commit.current(Number(el.value));
    el.addEventListener("change", done);
    return () => el.removeEventListener("change", done);
  }, []);
  return (
    <input
      ref={ref}
      type="range"
      className={props.className}
      style={props.style}
      min={0}
      max={props.max}
      value={props.value}
      aria-label={props.label}
      aria-valuetext={props.text}
      onChange={(e) => props.onPreview(Number(e.target.value))}
    />
  );
}

function Picker({ color, onPreview, onCommit, onCancel }: { color: string } & Handlers) {
  const [c, setC] = useState<Hsva>(() => toHsva(color));
  const [hex, setHex] = useState<string | null>(null);
  const area = useRef<HTMLDivElement>(null);
  const held = useRef(false);
  /** A preview is showing that nothing has committed yet. */
  const loose = useRef(false);
  // an undo, or an agent, may change the colour under the open picker; a grey keeps the hue it was reached from
  useEffect(() => {
    setC((now) => (toHex(now) === color.toUpperCase() ? now : toHsva(color)));
  }, [color]);
  const cancel = useRef(onCancel);
  cancel.current = onCancel;
  useEffect(() => {
    area.current?.focus();
    return () => {
      if (loose.current) cancel.current(); // closed in the middle of a drag
    };
  }, []);

  const put = (next: Hsva, done: boolean) => {
    setC(next);
    setHex(null);
    loose.current = !done;
    (done ? onCommit : onPreview)(toHex(next));
  };
  const at = (e: { clientX: number; clientY: number }): Hsva => {
    const r = (area.current as HTMLDivElement).getBoundingClientRect();
    return {
      ...c,
      s: clamp01((e.clientX - r.left) / r.width),
      v: 1 - clamp01((e.clientY - r.top) / r.height),
    };
  };
  const solid = toHex({ ...c, a: 1 });
  return (
    <>
      <div
        ref={area}
        className="k-picker-area"
        style={{ "--hue": c.h, "--c": solid } as CSSProperties}
        role="slider"
        tabIndex={0}
        aria-label="Saturation and brightness"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(c.s * 100)}
        aria-valuetext={`Saturation ${pct(c.s)}, brightness ${pct(c.v)}`}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          held.current = true;
          put(at(e), false); // the colour under the pointer at once, before any movement
        }}
        onPointerMove={(e) => held.current && put(at(e), false)}
        onPointerUp={(e) => {
          if (!held.current) return;
          held.current = false;
          put(at(e), true);
        }}
        onLostPointerCapture={() => {
          if (!held.current) return;
          held.current = false;
          loose.current = false;
          onCancel();
        }}
        onKeyDown={(e) => {
          const by = e.shiftKey ? 0.1 : 0.01;
          const move: Record<string, [number, number]> = {
            ArrowLeft: [-by, 0],
            ArrowRight: [by, 0],
            ArrowUp: [0, by],
            ArrowDown: [0, -by],
          };
          const d = move[e.key];
          if (!d) return;
          e.preventDefault();
          put({ ...c, s: clamp01(c.s + d[0]), v: clamp01(c.v + d[1]) }, true);
        }}
      >
        <span className="k-picker-thumb" style={{ left: pct(c.s), top: pct(1 - c.v) }} />
      </div>
      <Range
        label="Hue"
        className="k-range k-range--hue"
        max={360}
        value={Math.round(c.h)}
        text={`${Math.round(c.h)} degrees`}
        onPreview={(h) => put({ ...c, h }, false)}
        onCommit={(h) => put({ ...c, h }, true)}
      />
      <Range
        label="Opacity"
        className="k-range k-range--alpha"
        style={{ "--c": solid } as CSSProperties}
        max={100}
        value={Math.round(c.a * 100)}
        text={pct(c.a)}
        onPreview={(a) => put({ ...c, a: a / 100 }, false)}
        onCommit={(a) => put({ ...c, a: a / 100 }, true)}
      />
      <label className={`k-field${hex !== null && !parseColor(hex) ? " is-invalid" : ""}`}>
        <span className="c-3" aria-hidden="true">
          #
        </span>
        <input
          className="mono"
          aria-label="Hex"
          spellCheck={false}
          autoComplete="off"
          maxLength={9}
          value={hex ?? toHex(c).slice(1)}
          onChange={(e) => setHex(e.target.value)}
          onFocus={(e) => e.target.select()}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            const parsed = hex === null ? null : parseColor(hex);
            if (parsed) put(toHsva(parsed), true);
          }}
          onBlur={() => {
            const parsed = hex === null ? null : parseColor(hex);
            if (parsed && parsed !== toHex(c)) put(toHsva(parsed), true);
            else setHex(null);
          }}
        />
      </label>
    </>
  );
}

/** The six or eight hex digits beside a swatch. Six keep the opacity the colour had. */
export function Hex({
  label,
  color,
  onCommit,
}: {
  label: string;
  color: string;
  onCommit(hex: string): void;
}) {
  const [text, setText] = useState<string | null>(null);
  const done = () => {
    const parsed = text === null ? null : parseColor(text);
    setText(null);
    if (!parsed) return;
    const next = parsed.length === 7 ? parsed + color.slice(7).toUpperCase() : parsed;
    if (next !== color.toUpperCase()) onCommit(next);
  };
  return (
    <input
      className="mono"
      aria-label={label}
      aria-invalid={(text !== null && !parseColor(text)) || undefined}
      spellCheck={false}
      autoComplete="off"
      maxLength={9}
      value={text ?? color.slice(1, 7).toUpperCase()}
      onChange={(e) => setText(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={done}
      onKeyDown={(e) => {
        if (e.key === "Enter") done();
        else if (e.key === "Escape" && text !== null) {
          e.stopPropagation();
          setText(null);
        }
      }}
    />
  );
}
