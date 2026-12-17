import {
  DEFAULTS,
  type Id,
  type Kind,
  type Node,
  type Op,
  type Paint,
  PROPS,
  type Shadow,
} from "@klein/core";
import { FONTS } from "@klein/render";
import { CornerUpRight, Minus, Plus, Scan } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import type { CanvasView } from "../canvas.ts";
import { parseColor } from "../color.ts";
import type { ClientGesture, DocClient, Edit } from "../doc-client.ts";
import { type Store, useUi } from "../store.ts";
import { Swatch } from "./picker.tsx";
import { Scrub } from "./scrub.tsx";

const KINDS: Record<Kind, string> = {
  document: "Document",
  page: "Page",
  frame: "Frame",
  rect: "Rectangle",
  ellipse: "Ellipse",
  line: "Line",
  path: "Path",
  image: "Image",
  text: "Text",
  group: "Group",
};
const NEW_PAINT: Paint = { kind: "solid", color: "#D9D9D9" };
const NEW_SHADOW: Shadow = { x: 0, y: 4, blur: 12, color: "#00000040" };
const n = (v: number) => String(Math.round(v * 100) / 100);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** The alpha of #RRGGBB or #RRGGBBAA, 0..100. */
const alphaOf = (hex: string) =>
  hex.length > 7 ? Math.round((Number.parseInt(hex.slice(7, 9), 16) / 255) * 100) : 100;
const withAlpha = (hex: string, percent: number) =>
  hex.slice(0, 7) +
  (percent >= 100
    ? ""
    : Math.round((percent / 100) * 255)
        .toString(16)
        .padStart(2, "0")
        .toUpperCase());

/** One of several: a radio group whose arrows move the choice, as a native one's do. */
function Seg<T extends string>(props: {
  label: string;
  options: readonly (readonly [T, string])[];
  value: T | null;
  onChange(v: T): void;
}) {
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const by =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? 1
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? -1
          : 0;
    if (!by) return;
    e.preventDefault();
    const at = Math.max(
      0,
      props.options.findIndex(([v]) => v === props.value),
    );
    const next = props.options[(at + by + props.options.length) % props.options.length];
    if (!next) return;
    props.onChange(next[0]);
    (e.currentTarget.children[props.options.indexOf(next)] as HTMLElement | undefined)?.focus();
  };
  return (
    <div className="k-seg" role="radiogroup" aria-label={props.label} onKeyDown={onKeyDown}>
      {props.options.map(([v, text], i) => (
        // biome-ignore lint/a11y/useSemanticElements: the design system's segmented control; arrows and roving focus are handled above
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={props.value === v}
          tabIndex={props.value === v || (props.value === null && i === 0) ? 0 : -1}
          onClick={() => props.onChange(v)}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/** The selected layers' properties. Every field writes to all of them, as the person, one change at a time. */
export function Inspector({
  client,
  store,
  canvas,
}: {
  client: DocClient;
  store: Store;
  canvas: CanvasView | null;
}) {
  const selection = useUi(store, (s) => s.selection);
  const doc = client.doc;
  const nodes = selection.flatMap((id) => doc?.nodes.get(id) ?? []);
  const key = selection.join(" ");

  // A drag on a grip or in the picker previews through one gesture; letting go commits it.
  const live = useRef<ClientGesture | null>(null);
  const [problem, setProblem] = useState("");
  // biome-ignore lint/correctness/useExhaustiveDependencies: a different selection ends whatever was in progress
  useEffect(() => {
    setProblem("");
    return () => {
      live.current?.cancel();
      live.current = null;
    };
  }, [key]);
  const told = (r: Edit) => setProblem(r.ok ? "" : (r.message ?? "That could not be changed"));
  const edit = <T,>(label: string, ops: (v: T) => Op[]) => ({
    onPreview: (v: T) => {
      live.current ??= client.gesture(label);
      live.current.preview(ops(v));
    },
    onCommit: (v: T) => {
      const g = live.current;
      live.current = null;
      if (!g) return void client.apply(label, ops(v)).then(told);
      g.preview(ops(v));
      g.commit().then(told);
    },
    onCancel: () => {
      live.current?.cancel();
      live.current = null;
    },
  });

  if (!nodes.length) {
    return (
      <aside className="k-panel ed-right" aria-label="Properties">
        <div className="k-panel-head">
          <h2 className="t-strong" style={{ fontSize: "inherit" }}>
            Properties
          </h2>
        </div>
        <p className="c-3" style={{ padding: 12 }}>
          Select a layer on the canvas or in the list to change its properties.
        </p>
      </aside>
    );
  }

  const read = (node: Node) => ({ ...DEFAULTS[node.kind], ...node.props }) as Record<string, unknown>;
  /** Every selected layer has this property. */
  const has = (prop: string) => nodes.every((node) => prop in PROPS[node.kind].shape);
  /** The value they share; null when they differ. */
  const shared = <T,>(of: (node: Node) => T): T | null => {
    const first = of(nodes[0] as Node);
    return nodes.every((node) => same(of(node), first)) ? first : null;
  };
  const prop = <T,>(name: string) => shared((node) => read(node)[name] as T);
  /** Sets one property on every selected layer. */
  const set = (name: string, value: unknown): Op[] =>
    nodes.map((node) => ({ op: "set", id: node.id, props: { [name]: value } }));
  /** A size that is "hug" or "fill" shows what it came to; typing a number fixes it. */
  const sizeOf = (node: Node, side: "w" | "h") => {
    const v = read(node)[side];
    return typeof v === "number" ? v : (canvas?.layerOf(node.id as Id)?.size[side] ?? 0);
  };
  const number = (
    label: string,
    name: string,
    grip: ReactNode,
    more: {
      unit?: string;
      min?: number;
      max?: number;
      step?: number;
      scale?: number;
      of?: (node: Node) => number;
    } = {},
  ) => {
    const scale = more.scale ?? 1;
    const value = shared(more.of ?? ((node) => Number(read(node)[name])));
    return (
      <Scrub
        label={label}
        grip={grip}
        value={value === null ? null : value * scale}
        unit={more.unit}
        min={more.min}
        max={more.max}
        step={more.step}
        {...edit(`Set ${label.toLowerCase()}`, (v: number) => set(name, v / scale))}
      />
    );
  };

  /** Fill or stroke: a list of paints. The list is written whole, to every selected layer. */
  const paints = (title: "Fill" | "Stroke", name: "fills" | "strokes") => {
    const list = prop<Paint[]>(name);
    const lower = title.toLowerCase();
    const write = (label: string) => edit(label, (next: Paint[]) => set(name, next));
    const put = (i: number, paint: Paint) => (list ?? []).map((p, j) => (j === i ? paint : p));
    return (
      <div className="k-section">
        <div className="k-section-head">
          {title}
          <button
            type="button"
            className="k-iconbtn k-iconbtn--sm"
            aria-label={`Add ${lower}`}
            title={`Add ${lower}`}
            onClick={() => write(`Add ${lower}`).onCommit([...(list ?? []), NEW_PAINT])}
          >
            <Plus className="i" aria-hidden="true" />
          </button>
        </div>
        {list === null && <p className="c-3">Mixed. Add one to replace them all.</p>}
        {list?.map((p, i) => {
          const nth = list.length > 1 ? ` ${i + 1}` : "";
          const colour = write(`Set ${lower}`);
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: paints have no identity but their place
            <div key={i} className="k-row k-row--fill">
              {p.kind === "solid" ? (
                <>
                  <div className="k-field">
                    <Swatch
                      color={p.color}
                      label={`${title}${nth} colour`}
                      onPreview={(hex) => colour.onPreview(put(i, { kind: "solid", color: hex }))}
                      onCommit={(hex) => colour.onCommit(put(i, { kind: "solid", color: hex }))}
                      onCancel={colour.onCancel}
                    />
                    <Hex
                      label={`${title}${nth} hex`}
                      color={p.color}
                      onCommit={(hex) => colour.onCommit(put(i, { kind: "solid", color: hex }))}
                    />
                  </div>
                  <Scrub
                    label={`${title}${nth} opacity`}
                    value={alphaOf(p.color)}
                    unit="%"
                    min={0}
                    max={100}
                    onPreview={(v) =>
                      colour.onPreview(put(i, { kind: "solid", color: withAlpha(p.color, v) }))
                    }
                    onCommit={(v) => colour.onCommit(put(i, { kind: "solid", color: withAlpha(p.color, v) }))}
                    onCancel={colour.onCancel}
                  />
                </>
              ) : (
                <span className="c-2" style={{ gridColumn: "span 2" }}>
                  {p.kind === "image" ? "Image" : "Gradient"}
                </span>
              )}
              <button
                type="button"
                className="k-iconbtn k-iconbtn--sm"
                aria-label={`Remove ${lower}${nth}`}
                title={`Remove ${lower}`}
                onClick={() => write(`Remove ${lower}`).onCommit(list.filter((_, j) => j !== i))}
              >
                <Minus className="i" aria-hidden="true" />
              </button>
            </div>
          );
        })}
        {name === "strokes" && list && list.length > 0 && (
          <div className="k-row k-row--label">
            <span className="c-2">Width</span>
            {number("Stroke width", "strokeWidth", undefined, { min: 0 })}
          </div>
        )}
      </div>
    );
  };

  const shadows = prop<Shadow[]>("shadows");
  const shadow = edit("Set shadow", (next: Shadow[]) => set("shadows", next));
  const putShadow = (i: number, change: Partial<Shadow>) =>
    (shadows ?? []).map((s, j) => (j === i ? { ...s, ...change } : s));
  const only = nodes.length === 1 ? nodes[0] : undefined;
  const family = prop<string>("font");
  const text = edit("Edit text", (content: string) => set("content", content));

  return (
    <aside className="k-panel ed-right" aria-label="Properties">
      <div className="k-panel-head">
        <h2 className="t-strong trunc" style={{ fontSize: "inherit" }}>
          {only ? only.name : `${nodes.length} layers`}
        </h2>
        {only && (
          <span className="c-3" style={{ marginLeft: 4 }}>
            {KINDS[only.kind]}
          </span>
        )}
      </div>
      {problem && (
        <p className="k-section c-danger" role="alert" style={{ paddingTop: 8 }}>
          {problem}
        </p>
      )}
      {has("x") && (
        <div className="k-section" style={{ paddingTop: 12 }}>
          <div className="k-row">
            {number("X", "x", "X")}
            {number("Y", "y", "Y")}
          </div>
          {has("w") && (
            <div className="k-row">
              {number("Width", "w", "W", { min: 0, of: (node) => sizeOf(node, "w") })}
              {number("Height", "h", "H", { min: 0, of: (node) => sizeOf(node, "h") })}
            </div>
          )}
          <div className="k-row">
            {number("Rotation", "rotation", <CornerUpRight className="i i--sm" />, { unit: "°" })}
            {has("radius") && number("Corner radius", "radius", <Scan className="i i--sm" />, { min: 0 })}
          </div>
          <div className="k-row k-row--label">
            <span className="c-2">Opacity</span>
            {number("Opacity", "opacity", undefined, { unit: "%", min: 0, max: 100, scale: 100 })}
          </div>
        </div>
      )}
      {only?.kind === "frame" && read(only).layout !== "none" && (
        // shortcut: read-only; the controls for auto layout are M5's
        <div className="k-section">
          <div className="k-section-head">Layout</div>
          <dl className="props">
            <dt>Direction</dt>
            <dd className="mono">{String(read(only).layout)}</dd>
            <dt>Gap</dt>
            <dd className="mono">{n(Number(read(only).gap))}</dd>
            <dt>Padding</dt>
            <dd className="mono">{(read(only).padding as number[]).map(n).join(" ")}</dd>
          </dl>
        </div>
      )}
      {has("content") && (
        <div className="k-section">
          <div className="k-section-head">Text</div>
          <div className="k-row k-row--one">
            <Content key={key} value={prop<string>("content")} {...text} />
          </div>
          <div className="k-row">
            <label className="k-field k-select">
              <select
                aria-label="Font"
                value={family ?? ""}
                onChange={(e) => edit("Set font", (v: string) => set("font", v)).onCommit(e.target.value)}
              >
                {family === null && <option value="">Mixed</option>}
                {FONTS.map((f) => (
                  <option key={f.family}>{f.family}</option>
                ))}
              </select>
            </label>
            <label className="k-field k-select">
              <select
                aria-label="Weight"
                value={prop<number>("weight") ?? ""}
                onChange={(e) =>
                  edit("Set weight", (v: number) => set("weight", v)).onCommit(Number(e.target.value))
                }
              >
                {prop<number>("weight") === null && <option value="">Mixed</option>}
                {(FONTS.find((f) => f.family === family) ?? FONTS[0])?.weights.map((w) => (
                  <option key={w}>{w}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="k-row">
            {number("Font size", "size", "Size", { min: 1 })}
            {number("Line height", "lineHeight", "Line", { min: 0.1, step: 0.05 })}
          </div>
          <div className="k-row k-row--one">
            <Seg
              label="Alignment"
              options={[
                ["left", "Left"],
                ["center", "Centre"],
                ["right", "Right"],
              ]}
              value={prop<"left" | "center" | "right">("align")}
              onChange={(v) => edit("Set alignment", (a: string) => set("align", a)).onCommit(v)}
            />
          </div>
        </div>
      )}
      {has("fills") && paints("Fill", "fills")}
      {has("strokes") && paints("Stroke", "strokes")}
      {has("shadows") && (
        <div className="k-section">
          <div className="k-section-head">
            Effects
            <button
              type="button"
              className="k-iconbtn k-iconbtn--sm"
              aria-label="Add shadow"
              title="Add shadow"
              onClick={() =>
                edit("Add shadow", (next: Shadow[]) => set("shadows", next)).onCommit([
                  ...(shadows ?? []),
                  NEW_SHADOW,
                ])
              }
            >
              <Plus className="i" aria-hidden="true" />
            </button>
          </div>
          {shadows === null && <p className="c-3">Mixed. Add one to replace them all.</p>}
          {shadows?.map((s, i) => {
            const nth = shadows.length > 1 ? ` ${i + 1}` : "";
            const field = (label: string, name: "x" | "y" | "blur", grip: string) => (
              <Scrub
                label={`Shadow${nth} ${label}`}
                grip={grip}
                value={s[name]}
                min={name === "blur" ? 0 : undefined}
                onPreview={(v) => shadow.onPreview(putShadow(i, { [name]: v }))}
                onCommit={(v) => shadow.onCommit(putShadow(i, { [name]: v }))}
                onCancel={shadow.onCancel}
              />
            );
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: shadows have no identity but their place
              <div key={i} className="k-row k-row--shadow">
                <Swatch
                  color={s.color}
                  label={`Shadow${nth} colour`}
                  onPreview={(hex) => shadow.onPreview(putShadow(i, { color: hex }))}
                  onCommit={(hex) => shadow.onCommit(putShadow(i, { color: hex }))}
                  onCancel={shadow.onCancel}
                />
                {field("X", "x", "X")}
                {field("Y", "y", "Y")}
                {field("blur", "blur", "B")}
                <button
                  type="button"
                  className="k-iconbtn k-iconbtn--sm"
                  aria-label={`Remove shadow${nth}`}
                  title="Remove shadow"
                  onClick={() =>
                    edit("Remove shadow", (next: Shadow[]) => set("shadows", next)).onCommit(
                      shadows.filter((_, j) => j !== i),
                    )
                  }
                >
                  <Minus className="i" aria-hidden="true" />
                </button>
              </div>
            );
          })}
          <div className="k-row k-row--label">
            <span className="c-2">Layer blur</span>
            {number("Layer blur", "blur", undefined, { min: 0 })}
          </div>
        </div>
      )}
    </aside>
  );
}

/** The six or eight hex digits beside a swatch. Six keep the opacity the colour had. */
function Hex({ label, color, onCommit }: { label: string; color: string; onCommit(hex: string): void }) {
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

/** What a text layer says. The canvas follows each keystroke; leaving the field makes it one change. */
function Content(props: {
  value: string | null;
  onPreview(v: string): void;
  onCommit(v: string): void;
  onCancel(): void;
}) {
  const [text, setText] = useState<string | null>(null);
  /** What it said before the typing began: the preview changes `value` itself, so that cannot be compared with. */
  const was = useRef<string | null>(null);
  return (
    <textarea
      id="ed-content"
      className="k-textarea"
      aria-label="Content"
      rows={3}
      placeholder={props.value === null ? "Mixed" : undefined}
      value={text ?? props.value ?? ""}
      onChange={(e) => {
        if (text === null) was.current = props.value;
        setText(e.target.value);
        props.onPreview(e.target.value);
      }}
      onBlur={() => {
        if (text !== null && text !== was.current) props.onCommit(text);
        else if (text !== null) props.onCancel();
        setText(null);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && text !== null) {
          e.stopPropagation();
          props.onCancel();
          setText(null);
        } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) e.currentTarget.blur();
      }}
    />
  );
}
