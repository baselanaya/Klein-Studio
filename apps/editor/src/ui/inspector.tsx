import {
  BLENDS,
  blockName,
  DEFAULTS,
  type Id,
  type Kind,
  type Node,
  type Op,
  type Paint,
  PROPS,
  resolveDoc,
  type Shadow,
  sampleScene,
  snapTime,
} from "@klein/core";
import { FONTS } from "@klein/render";
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceAround,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
  CornerUpRight,
  type LucideIcon,
  Minus,
  MoveHorizontal,
  MoveVertical,
  Plus,
  Scan,
  SquareDashed,
  SquaresExclude,
  SquaresIntersect,
  SquaresSubtract,
  SquaresUnite,
} from "lucide-react";
import { Fragment, type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { type ActionContext, actions as actionsOf } from "../actions.ts";
import type { CanvasView } from "../canvas.ts";
import type { ClientGesture, DocClient, Edit } from "../doc-client.ts";
import { bindWithout } from "../model.ts";
import { blockOf, sceneOf, trackLabel } from "../motion.ts";
import { axisOf, withAxis } from "../padding.ts";
import { type Run, setRun } from "../runs.ts";
import { type Store, useUi } from "../store.ts";
import { retargeted, variantAddr, variantKey, variantProps } from "../system.ts";
import { Hex, Swatch } from "./picker.tsx";
import { Scrub } from "./scrub.tsx";
import { ComponentSection, type EditOf, StylePick, Styles, Variables } from "./system.tsx";
import { Tip, tip } from "./tip.tsx";
import { BindMenu, Pill, type VarType, variablesOf } from "./variables.tsx";

/** What "Curve" starts as: the editor's own ease-out. */
const EASE_OUT = [0.2, 0, 0, 1];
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
  instance: "Instance",
  variable: "Variable",
  collection: "Collection",
  style: "Style",
  font: "Font",
  comment: "Comment",
  scene: "Scene",
  block: "Block",
  stage: "Stage",
  camera: "Camera",
  device: "Device",
  audio: "Audio",
  video: "Video",
};
/** The buttons that line layers up, in the order they are read: across, then down, then spacing. */
const ARRANGE: readonly (readonly [string, LucideIcon])[] = [
  ["align-left", AlignStartVertical],
  ["align-centerX", AlignCenterVertical],
  ["align-right", AlignEndVertical],
  ["align-top", AlignStartHorizontal],
  ["align-centerY", AlignCenterHorizontal],
  ["align-bottom", AlignEndHorizontal],
  ["distribute-x", AlignHorizontalSpaceAround],
  ["distribute-y", AlignVerticalSpaceAround],
];
/** The boolean buttons: shapes into one path, through Skia's PathOps in the daemon. */
const BOOLEANS: readonly (readonly [string, LucideIcon])[] = [
  ["boolean-union", SquaresUnite],
  ["boolean-subtract", SquaresSubtract],
  ["boolean-intersect", SquaresIntersect],
  ["boolean-exclude", SquaresExclude],
];
const NEW_PAINT: Paint = { kind: "solid", color: "#D9D9D9" };
const NEW_SHADOW: Shadow = { x: 0, y: 4, blur: 12, color: "#00000040" };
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
export function Seg<T extends string>(props: {
  label: string;
  options: readonly (readonly [T, ReactNode])[];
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
  client: source,
  store,
  canvas,
  actions: ctx,
}: {
  client: DocClient;
  store: Store;
  canvas: CanvasView | null;
  /** What the arrange buttons need to find their actions: the same ones the keys and the palette run. */
  actions: ActionContext;
}) {
  const selection = useUi(store, (s) => s.selection);
  const textRange = useUi(store, (s) => s.textRange);
  const doc = source.doc;
  // a variant picked in the component section: edits on the component and the layers in it go to that variant
  const editing = useUi(store, (s) => s.variant);
  const owner = editing && doc ? doc.nodes.get(editing.component) : undefined;
  const vkey = owner
    ? variantKey((owner.props.axes ?? {}) as Record<string, string[]>, editing?.values ?? {})
    : "";
  const into = (id: string) => (owner && doc ? variantAddr(doc, owner, vkey, id) : id);
  const client = vkey ? retargeted(source, into) : source;
  const page = useUi(store, (s) => s.page);
  const t = useUi(store, (s) => s.t);
  // in a scene the fields show a layer as it is at the playhead, which is what a pose there changes
  const posed = doc && page && doc.nodes.get(page)?.kind === "scene" ? sampleScene(doc, page, t).doc : doc;
  // a layer inside an instance (a NodeAddr) is read as the instance shows it; a set on it is an override
  const nodes = selection.flatMap(
    (id) => (id.includes("/") && posed ? resolveDoc(posed) : posed)?.nodes.get(id) ?? [],
  );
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
  /** Whether padding shows its four sides. Null: not asked, so it follows the padding itself. */
  const [perSide, setPerSide] = useState<boolean | null>(null);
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

  const actions = actionsOf(ctx);
  const picked = useUi(store, (s) => s.block);
  const sceneNode = doc && page ? doc.nodes.get(page) : undefined;
  const blockNode = doc && picked ? doc.nodes.get(picked) : undefined;
  const alert = problem && (
    <p className="k-section c-danger" role="alert" style={{ paddingTop: 8 }}>
      {problem}
    </p>
  );
  if (
    doc &&
    blockNode?.kind === "block" &&
    sceneNode?.kind === "scene" &&
    blockNode.parent === sceneNode.id
  ) {
    const b = blockOf(blockNode);
    const { fps, duration } = sceneOf(sceneNode);
    const put = (label: string, props: (v: number) => Record<string, unknown>) =>
      edit(label, (v: number): Op[] => [{ op: "set", id: blockNode.id, props: props(v) }]);
    const kind = b.ease === "linear" ? "linear" : "cubic" in b.ease ? "cubic" : "spring";
    // opacity is kept from 0 to 1 and shown, as everywhere, in percent
    const scale = b.prop === "opacity" ? 100 : 1;
    const end = (label: "From" | "To", name: "from" | "to") =>
      typeof b[name] === "number" ? (
        <Scrub
          label={label}
          value={(b[name] as number) * scale}
          unit={scale === 100 ? "%" : undefined}
          {...put(`Set block ${name}`, (v) => ({ [name]: v / scale }))}
        />
      ) : (
        <span className="c-3 trunc">{b[name] === undefined ? "Where it is" : "Set by its pose"}</span>
      );
    return (
      <aside className="k-panel ed-right" aria-label="Properties">
        <div className="k-panel-head">
          <h2 className="t-strong trunc" style={{ fontSize: "inherit" }}>
            {blockNode.name && blockNode.name !== "block" ? blockNode.name : blockName(blockNode.props)}
          </h2>
          <span className="c-3" style={{ marginLeft: 4 }}>
            {KINDS.block}
          </span>
        </div>
        {alert}
        <div className="k-section" style={{ paddingTop: 8 }}>
          <div className="k-row k-row--label">
            <span className="c-2">Animates</span>
            <span className="trunc">
              {doc.nodes.get(b.target)?.name} <span className="c-3">{trackLabel(b.prop)}</span>
            </span>
          </div>
          <div className="k-row k-row--label">
            <span className="c-2">From</span>
            {end("From", "from")}
          </div>
          <div className="k-row k-row--label">
            <span className="c-2">To</span>
            {end("To", "to")}
          </div>
        </div>
        <div className="k-section">
          <div className="k-section-head">Time</div>
          <div className="k-row">
            {/* typed in seconds, kept on the scene's frames */}
            <Scrub
              label="Start"
              grip="S"
              value={b.t0}
              unit="s"
              min={0}
              max={b.t1 - 1 / fps}
              step={1 / fps}
              {...put("Set block start", (v) => ({ t0: snapTime(v, fps) }))}
            />
            <Scrub
              label="End"
              grip="E"
              value={b.t1}
              unit="s"
              min={b.t0 + 1 / fps}
              max={duration}
              step={1 / fps}
              {...put("Set block end", (v) => ({ t1: snapTime(v, fps) }))}
            />
          </div>
        </div>
        <div className="k-section">
          <div className="k-section-head">Ease</div>
          <div className="k-row k-row--one">
            <label className="k-field k-select">
              <select
                aria-label="Ease"
                value={kind}
                onChange={(e) => {
                  const to = e.target.value;
                  const ease =
                    to === "linear"
                      ? "linear"
                      : to === "cubic"
                        ? { cubic: EASE_OUT }
                        : { spring: { bounce: 0 } };
                  client
                    .apply("Set block ease", [{ op: "set", id: blockNode.id, props: { ease } }])
                    .then(told);
                }}
              >
                <option value="linear">Linear</option>
                <option value="cubic">Curve</option>
                <option value="spring">Spring</option>
              </select>
            </label>
          </div>
          {typeof b.ease === "object" && "spring" in b.ease && (
            <div className="k-row k-row--label">
              <span className="c-2">Bounce</span>
              <Scrub
                label="Bounce"
                value={b.ease.spring.bounce}
                min={0}
                max={0.8}
                step={0.05}
                {...put("Set block bounce", (v) => ({ ease: { spring: { bounce: v } } }))}
              />
            </div>
          )}
          {typeof b.ease === "object" && "cubic" in b.ease && (
            <div className="k-row" style={{ gridTemplateColumns: "repeat(4, 1fr)", gap: 4 }}>
              {b.ease.cubic.map((c, i) => (
                <Scrub
                  // biome-ignore lint/suspicious/noArrayIndexKey: the four numbers of a curve are their places
                  key={i}
                  label={`Curve ${["x1", "y1", "x2", "y2"][i]}`}
                  value={c}
                  min={i % 2 ? -2 : 0}
                  max={i % 2 ? 3 : 1}
                  step={0.05}
                  {...put("Set block curve", (v) => ({
                    ease: { cubic: (b.ease as { cubic: number[] }).cubic.map((x, j) => (j === i ? v : x)) },
                  }))}
                />
              ))}
            </div>
          )}
        </div>
      </aside>
    );
  }
  if (!nodes.length && sceneNode?.kind === "scene") {
    const s = sceneOf(sceneNode);
    const field = (label: string, name: "w" | "h" | "duration" | "fps", grip: string, more: object) => (
      <Scrub
        label={label}
        grip={grip}
        value={s[name]}
        {...more}
        {...edit(`Set scene ${label.toLowerCase()}`, (v: number): Op[] => [
          { op: "set", id: sceneNode.id, props: { [name]: name === "fps" ? Math.round(v) : v } },
        ])}
      />
    );
    return (
      <aside className="k-panel ed-right" aria-label="Properties">
        <div className="k-panel-head">
          <h2 className="t-strong trunc" style={{ fontSize: "inherit" }}>
            {sceneNode.name}
          </h2>
          <span className="c-3" style={{ marginLeft: 4 }}>
            {KINDS.scene}
          </span>
        </div>
        {alert}
        <div className="k-section" style={{ paddingTop: 8 }}>
          <div className="k-row">
            {field("Width", "w", "W", { min: 1 })}
            {field("Height", "h", "H", { min: 1 })}
          </div>
          <div className="k-row">
            {field("Duration", "duration", "D", { min: 0.1, max: 3600, step: 0.1, unit: "s" })}
            {field("Frame rate", "fps", "F", { min: 1, max: 240, unit: "fps" })}
          </div>
        </div>
        <p className="c-3" style={{ padding: 12 }}>
          Select a layer to change its properties, or a block in the timeline to change its timing.
        </p>
      </aside>
    );
  }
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
        {sceneNode?.kind === "page" && <PageBackground page={sceneNode} edit={edit as EditOf} />}
        {doc && <Variables doc={doc} client={client} edit={edit as EditOf} />}
        {doc && <Styles doc={doc} client={client} />}
      </aside>
    );
  }

  // an instance shows what it draws: its component's properties under its own
  const resolved = posed && nodes.some((n) => n.kind === "instance") ? resolveDoc(posed) : null;
  const read = (node: Node) =>
    (node.kind === "instance"
      ? { ...DEFAULTS.frame, ...resolved?.nodes.get(node.id)?.props }
      : {
          ...DEFAULTS[node.kind],
          ...node.props,
          ...(owner && into(node.id) !== node.id ? variantProps(owner, vkey, node.id) : {}),
        }) as Record<string, unknown>;
  const bindOf = (node: Node) => (node.props.bind ?? {}) as Record<string, string>;
  /** The variable every selected layer binds this property to; null when unbound or not the same. */
  const boundTo = (path: string) => {
    const id = shared((node) => bindOf(node)[path] ?? null);
    return id === null ? null : (doc?.nodes.get(id as Id) ?? null);
  };
  /** Binds a property path to a variable, or (null) detaches it, writing the variable's value as the plain one. */
  const bindOps = (path: string, to: Node | null, plain: (node: Node, value: unknown) => object): Op[] =>
    nodes.map((node) => {
      const { [path]: was, ...rest } = bindOf(node);
      const variable = to ?? (was ? doc?.nodes.get(was as Id) : undefined);
      const next = to ? { ...rest, [path]: to.id } : rest;
      return {
        op: "set",
        id: node.id,
        props: {
          bind: Object.keys(next).length ? next : null,
          ...(variable ? plain(node, variable.props.value) : {}),
        },
      };
    });
  /** A field that can be bound: the pill when it is, else the field and the button that binds it. */
  const bindable = (
    label: string,
    path: string,
    type: VarType,
    field: ReactNode,
    plain: (node: Node, value: unknown) => object,
  ) => {
    const variable = boundTo(path);
    const apply = (to: Node | null) =>
      client
        .apply(
          to ? `Bind ${label.toLowerCase()} to ${to.name}` : `Detach ${label.toLowerCase()}`,
          bindOps(path, to, plain),
        )
        .then(told);
    return variable ? (
      <Pill variable={variable} onDetach={() => apply(null)} />
    ) : (
      <div className="k-bindable">
        {field}
        <BindMenu
          label={`Apply variable to ${label.toLowerCase()}`}
          variables={doc ? variablesOf(doc, type) : []}
          onPick={apply}
        />
      </div>
    );
  };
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
      bind?: true;
    } = {},
  ): ReactNode => {
    const scale = more.scale ?? 1;
    const value = shared(more.of ?? ((node) => Number(read(node)[name])));
    if (more.bind) {
      const { bind: _, ...plain } = more;
      return bindable(label, name, "number", number(label, name, grip, plain), (_n, v) => ({ [name]: v }));
    }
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
            {...tip(`tip-add-${lower}`)}
            onClick={() => write(`Add ${lower}`).onCommit([...(list ?? []), NEW_PAINT])}
          >
            <Plus className="i" aria-hidden="true" />
          </button>
          <Tip id={`tip-add-${lower}`}>Add {lower}</Tip>
        </div>
        {list === null && <p className="c-3">Mixed. Add one to replace them all.</p>}
        {list?.map((p, i) => {
          const nth = list.length > 1 ? ` ${i + 1}` : "";
          const colour = write(`Set ${lower}`);
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: paints have no identity but their place
            <div key={i} className="k-row k-row--fill">
              {p.kind === "solid" && boundTo(`${name}[${i}].color`) ? (
                <div style={{ gridColumn: "span 2" }}>
                  {bindable(`${title}${nth} colour`, `${name}[${i}].color`, "color", null, (node, v) => ({
                    [name]: (read(node)[name] as Paint[]).map((x, j) =>
                      j === i && x.kind === "solid" ? { ...x, color: v } : x,
                    ),
                  }))}
                </div>
              ) : p.kind === "solid" ? (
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
                    <BindMenu
                      label={`Apply variable to ${lower}${nth}`}
                      variables={doc ? variablesOf(doc, "color") : []}
                      onPick={(v) =>
                        client
                          .apply(
                            `Bind ${lower} to ${v.name}`,
                            bindOps(`${name}[${i}].color`, v, (node, value) => ({
                              [name]: (read(node)[name] as Paint[]).map((x, j) =>
                                j === i && x.kind === "solid" ? { ...x, color: value } : x,
                              ),
                            })),
                          )
                          .then(told)
                      }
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
                {...tip(`tip-remove-${lower}-${i}`)}
                onClick={() =>
                  edit(`Remove ${lower}`, (next: Paint[]) =>
                    nodes.map((node): Op => {
                      // bindings name a paint by its place: they move with the paints, in the same change
                      const bind = node.props.bind ? { bind: bindWithout(bindOf(node), name, i) } : {};
                      return { op: "set", id: node.id, props: { [name]: next, ...bind } };
                    }),
                  ).onCommit(list.filter((_, j) => j !== i))
                }
              >
                <Minus className="i" aria-hidden="true" />
              </button>
              <Tip id={`tip-remove-${lower}-${i}`}>
                Remove {lower}
                {nth}
              </Tip>
            </div>
          );
        })}
        {name === "strokes" && list && list.length > 0 && (
          <>
            <div className="k-row k-row--label">
              <span className="c-2">Width</span>
              {number("Stroke width", "strokeWidth", undefined, { min: 0 })}
            </div>
            {has("strokeWidths") && (
              <div className="k-row" style={{ gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 4 }}>
                {(["top", "right", "bottom", "left"] as const).map((side, i) => {
                  const sides = (node: Node) => {
                    const r = read(node);
                    const w = Number(r.strokeWidth);
                    return (r.strokeWidths as number[] | undefined) ?? [w, w, w, w];
                  };
                  return (
                    <Scrub
                      key={side}
                      label={`Stroke ${side}`}
                      grip={side[0]?.toUpperCase()}
                      value={shared((node) => sides(node)[i] ?? 0)}
                      min={0}
                      {...edit("Set stroke sides", (v: number) =>
                        nodes.map((node) => ({
                          op: "set" as const,
                          id: node.id,
                          props: { strokeWidths: sides(node).map((x, j) => (j === i ? v : x)) },
                        })),
                      )}
                    />
                  );
                })}
              </div>
            )}
            {has("strokeCap") && nodes.every((n) => n.kind === "line" || n.kind === "path") && (
              <div className="k-row k-row--label">
                <span className="c-2">Cap</span>
                <Seg
                  label="Stroke cap"
                  options={[
                    ["butt", "Flat"],
                    ["round", "Round"],
                    ["square", "Square"],
                  ]}
                  value={prop<"butt" | "round" | "square">("strokeCap")}
                  onChange={(v) => edit("Set stroke cap", () => set("strokeCap", v)).onCommit(undefined)}
                />
              </div>
            )}
            {has("strokeDash") && (
              <div className="k-row">
                {(["Dash", "Dash gap"] as const).map((label, i) => (
                  <Scrub
                    key={label}
                    label={label}
                    grip={i ? "G" : "D"}
                    value={shared((node) => ((read(node).strokeDash as number[])[i] ?? 0) as number)}
                    min={0}
                    {...edit("Set dash", (v: number) =>
                      nodes.map((node) => {
                        const [d = 0, g = 0] = read(node).strokeDash as number[];
                        const next = i ? [d, v] : [v, g || v];
                        return {
                          op: "set" as const,
                          id: node.id,
                          props: { strokeDash: next[0] ? next : null },
                        };
                      }),
                    )}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </div>
    );
  };

  const layout = has("layout") ? prop<"none" | "row" | "column">("layout") : "none";
  /** One side of the padding; the four are written together. */
  const pad = (label: string, side: number, grip: string) => {
    const of = (node: Node) => (read(node).padding as number[])[side] as number;
    return (
      <Scrub
        label={label}
        grip={grip}
        value={shared(of)}
        min={0}
        {...edit("Set padding", (v: number) =>
          nodes.map((node) => ({
            op: "set" as const,
            id: node.id,
            props: { padding: (read(node).padding as number[]).map((p, i) => (i === side ? v : p)) },
          })),
        )}
      />
    );
  };
  /** Both sides of an axis in one field: what most padding is. Typing in it writes the two sides. */
  const padAxis = (label: string, axis: "x" | "y", grip: ReactNode) => (
    <Scrub
      label={label}
      grip={grip}
      value={shared((node) => axisOf(read(node).padding as number[], axis))}
      min={0}
      {...edit("Set padding", (v: number) =>
        nodes.map((node) => ({
          op: "set" as const,
          id: node.id,
          props: { padding: withAxis(read(node).padding as number[], axis, v) },
        })),
      )}
    />
  );
  // the four sides show when the person asks for them, and until then whenever two sides of an axis differ
  const uneven =
    has("layout") &&
    nodes.some((node) => {
      const p = read(node).padding as number[];
      return axisOf(p, "x") === null || axisOf(p, "y") === null;
    });
  const sides = perSide ?? uneven;
  /** In an auto-layout frame a layer may fill what is left; a frame that lays out, or a text, may hug what it holds. */
  const inLayout = nodes.every((node) => {
    const parent = node.parent ? doc?.nodes.get(node.parent) : undefined;
    return parent?.kind === "frame" && read(parent).layout !== "none";
  });
  const hugs = nodes.every(
    (node) => node.kind === "text" || (node.kind === "frame" && read(node).layout !== "none"),
  );
  const sizing = (label: "Width" | "Height", side: "w" | "h") => {
    const mode = shared((node) => {
      const v = read(node)[side];
      return typeof v === "number" ? "fixed" : (v as "hug" | "fill");
    });
    return (
      <label className="k-field k-select">
        <select
          // not "Width sizing": a label that contains "Width" would be a second field of that name
          aria-label={side === "w" ? "Horizontal sizing" : "Vertical sizing"}
          value={mode ?? ""}
          onChange={(e) => {
            const to = e.target.value;
            const ops: Op[] = nodes.map((node) => ({
              op: "set",
              id: node.id,
              // fixed where it stands now
              props: { [side]: to === "fixed" ? Math.round(sizeOf(node, side) * 100) / 100 : to },
            }));
            client.apply(`Set ${label.toLowerCase()} to ${to}`, ops).then(told);
          }}
        >
          {mode === null && <option value="">Mixed</option>}
          <option value="fixed">Fixed</option>
          {(hugs || mode === "hug") && <option value="hug">Hug</option>}
          {(inLayout || mode === "fill") && <option value="fill">Fill</option>}
        </select>
      </label>
    );
  };
  /** In a frame without auto layout: where a child keeps its place when the frame is resized. */
  const inFrame = nodes.every((node) => {
    const parent = node.parent ? doc?.nodes.get(node.parent) : undefined;
    return parent?.kind === "frame" && read(parent).layout === "none";
  });
  /** A min or max size; empty is none, and so is 0. */
  const limit = (label: string, name: string, grip: string) => (
    <Scrub
      label={label}
      grip={grip}
      value={shared((node) => (typeof read(node)[name] === "number" ? (read(node)[name] as number) : null))}
      placeholder="None"
      hint={label}
      min={0}
      {...edit(`Set ${label.toLowerCase()}`, (v: number) => set(name, v || null))}
    />
  );
  const constraint = (label: string, side: "h" | "v", options: readonly string[]) => {
    const of = (node: Node) => (read(node).constraints ?? {}) as Record<string, string>;
    return (
      <label className="k-field k-select">
        <select
          aria-label={label}
          value={shared((node) => of(node)[side] ?? options[0]) ?? ""}
          onChange={(e) =>
            client
              .apply(
                `Set ${label.toLowerCase()}`,
                nodes.map((node) => ({
                  op: "set" as const,
                  id: node.id,
                  props: { constraints: { ...of(node), [side]: e.target.value } },
                })),
              )
              .then(told)
          }
        >
          {options.map((o) => (
            <option key={o} value={o}>
              {o[0]?.toUpperCase() + o.slice(1)}
            </option>
          ))}
        </select>
      </label>
    );
  };
  const shadows = prop<Shadow[]>("shadows");
  const shadow = edit("Set shadow", (next: Shadow[]) => set("shadows", next));
  const putShadow = (i: number, change: Partial<Shadow>) =>
    (shadows ?? []).map((s, j) => (j === i ? { ...s, ...change } : s));
  const only = nodes.length === 1 ? nodes[0] : undefined;
  const family = prop<string>("font");
  /** Every mode of the document's collections: what a frame can show its subtree in. */
  const modes = [
    ...new Set(
      [...(doc?.nodes.values() ?? [])].flatMap((n) =>
        n.kind === "collection" ? ((n.props.modes ?? []) as string[]) : [],
      ),
    ),
  ];
  const text = edit("Edit text", (content: string) => set("content", content));
  /** The characters last selected while typing in the one selected text, if they are still there. */
  const chars =
    only?.kind === "text" &&
    textRange?.id === only.id &&
    textRange.end <= String(read(only).content ?? "").length
      ? textRange
      : null;
  const runsOf = (node: Node) => (read(node).runs ?? []) as Run[];
  const charsColour = edit("Set text colour", (hex: string): Op[] =>
    only && chars
      ? [
          {
            op: "set",
            id: only.id,
            props: {
              runs: setRun(
                runsOf(only),
                String(read(only).content).length,
                chars.start,
                chars.end,
                "color",
                hex,
              ),
            },
          },
        ]
      : [],
  );
  const shownColour = (() => {
    if (!only || !chars) return "#000000";
    const run = runsOf(only).findLast((r) => r.start <= chars.start && r.end > chars.start && r.color);
    const fill = (read(only).fills as Paint[] | undefined)?.find((p) => p.kind === "solid");
    return run?.color ?? (fill?.kind === "solid" ? fill.color : "#000000");
  })();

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
      {alert}
      {owner && nodes.some((n) => into(n.id) !== n.id) && (
        <div className="k-section" style={{ paddingTop: 8 }} role="status">
          <p className="c-2">
            Editing the variant <span className="t-strong">{vkey}</span> of {owner.name}: changes here go to
            that variant only.
          </p>
          <div className="k-actions">
            <button
              type="button"
              className="k-btn k-btn--sm k-btn--secondary"
              onClick={() => store.set({ variant: null })}
            >
              Back to base
            </button>
          </div>
        </div>
      )}
      {only && doc && (
        <ComponentSection
          node={only}
          doc={doc}
          actions={actions}
          client={source}
          store={store}
          canvas={canvas}
          put={(label, ops) => source.apply(label, ops).then(told)}
        />
      )}
      {has("x") && (
        <div className="k-section" style={{ paddingTop: 8 }}>
          <div className="k-arrange" role="toolbar" aria-label="Arrange">
            {ARRANGE.map(([id, Icon]) => {
              const action = actions.find((a) => a.id === id);
              return (
                action && (
                  <Fragment key={id}>
                    <button
                      type="button"
                      className="k-iconbtn k-iconbtn--sm"
                      aria-label={action.title}
                      {...tip(`tip-${id}`)}
                      disabled={!action.enabled}
                      onClick={action.run}
                    >
                      <Icon className="i" aria-hidden="true" />
                    </button>
                    <Tip id={`tip-${id}`} keys={action.keys}>
                      {action.title}
                    </Tip>
                  </Fragment>
                )
              );
            })}
          </div>
          {actions.some(
            (a) =>
              a.enabled && (a.id.startsWith("boolean-") || a.id === "outline-stroke" || a.id === "flatten"),
          ) && (
            <div
              className="k-arrange"
              role="toolbar"
              aria-label="Boolean"
              style={{ justifyContent: "flex-start", gap: 4 }}
            >
              {BOOLEANS.map(([id, Icon]) => {
                const action = actions.find((a) => a.id === id);
                return (
                  action && (
                    <Fragment key={id}>
                      <button
                        type="button"
                        className="k-iconbtn k-iconbtn--sm"
                        aria-label={action.title}
                        {...tip(`tip-${id}`)}
                        disabled={!action.enabled}
                        onClick={action.run}
                      >
                        <Icon className="i" aria-hidden="true" />
                      </button>
                      <Tip id={`tip-${id}`}>{action.title}</Tip>
                    </Fragment>
                  )
                );
              })}
              {["outline-stroke", "flatten"].map((id) => {
                const action = actions.find((a) => a.id === id);
                return (
                  action?.enabled && (
                    <button
                      key={id}
                      type="button"
                      className="k-btn k-btn--sm k-btn--secondary"
                      onClick={action.run}
                    >
                      {action.title}
                    </button>
                  )
                );
              })}
            </div>
          )}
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
          {has("w") && (
            <div className="k-row">
              {sizing("Width", "w")}
              {sizing("Height", "h")}
            </div>
          )}
          {has("minW") &&
            nodes.some((n) => typeof read(n).w !== "number" || typeof read(n).h !== "number") && (
              <>
                <div className="k-row">
                  {limit("Min width", "minW", "≥W")}
                  {limit("Max width", "maxW", "≤W")}
                </div>
                <div className="k-row">
                  {limit("Min height", "minH", "≥H")}
                  {limit("Max height", "maxH", "≤H")}
                </div>
              </>
            )}
          {has("absolute") && inLayout && (
            <div className="k-row k-row--one">
              <Seg
                label="Position in layout"
                options={[
                  ["flow", "In flow"],
                  ["absolute", "Absolute"],
                ]}
                value={prop<boolean>("absolute") ? "absolute" : "flow"}
                onChange={(v) =>
                  edit("Set position", () => set("absolute", v === "absolute" ? true : null)).onCommit(
                    undefined,
                  )
                }
              />
            </div>
          )}
          {has("constraints") && inFrame && (
            <div className="k-row">
              {constraint("Horizontal constraint", "h", ["left", "right", "center", "stretch", "scale"])}
              {constraint("Vertical constraint", "v", ["top", "bottom", "center", "stretch", "scale"])}
            </div>
          )}
          <div className="k-row">
            {number("Rotation", "rotation", <CornerUpRight className="i i--sm" />, { unit: "°" })}
            {has("radius") &&
              number("Corner radius", "radius", <Scan className="i i--sm" />, { min: 0, bind: true })}
          </div>
          <div className="k-row k-row--label">
            <span className="c-2">Opacity</span>
            {number("Opacity", "opacity", undefined, { unit: "%", min: 0, max: 100, scale: 100 })}
          </div>
          {has("blend") && (
            <div className="k-row k-row--label">
              <span className="c-2">Blend</span>
              <label className="k-field k-select">
                <select
                  aria-label="Blend mode"
                  value={prop<string>("blend") ?? ""}
                  onChange={(e) =>
                    client
                      // normal is the default: written as nothing
                      .apply(
                        "Set blend mode",
                        set("blend", e.target.value === "normal" ? null : e.target.value),
                      )
                      .then(told)
                  }
                >
                  {prop<string>("blend") === null && <option value="">Mixed</option>}
                  {BLENDS.map((b) => (
                    <option key={b} value={b}>
                      {b[0]?.toUpperCase() + b.slice(1).replace("-", " ")}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          {has("mask") && (
            <div className="k-row k-row--label">
              <span className="c-2">Mask</span>
              <Seg
                label="Use as mask"
                options={[
                  ["off", "Off"],
                  ["on", "Use as mask"],
                ]}
                value={prop<boolean>("mask") ? "on" : "off"}
                onChange={(v) =>
                  edit("Set mask", () => set("mask", v === "on" ? true : null)).onCommit(undefined)
                }
              />
            </div>
          )}
        </div>
      )}
      {has("layout") && (
        <div className="k-section">
          <div className="k-section-head">Auto layout</div>
          <div className="k-row k-row--one">
            <Seg
              label="Layout"
              options={[
                ["none", "None"],
                ["row", "Row"],
                ["column", "Column"],
              ]}
              value={layout}
              onChange={(v) => edit("Set layout", () => set("layout", v)).onCommit(undefined)}
            />
          </div>
          {layout !== "none" && (
            <>
              <div className="k-row k-row--label">
                <span className="c-2">Gap</span>
                {number("Gap", "gap", undefined, { min: -10_000, bind: true })}
              </div>
              <div className="k-row k-row--pad">
                {sides ? (
                  <>
                    {pad("Padding top", 0, "T")}
                    {pad("Padding right", 1, "R")}
                  </>
                ) : (
                  <>
                    {padAxis("Padding horizontal", "x", <MoveHorizontal className="i i--sm" />)}
                    {padAxis("Padding vertical", "y", <MoveVertical className="i i--sm" />)}
                  </>
                )}
                <button
                  type="button"
                  className="k-iconbtn k-iconbtn--sm"
                  aria-label="Padding per side"
                  aria-pressed={sides}
                  {...tip("tip-pad-sides")}
                  onClick={() => setPerSide(!sides)}
                >
                  <SquareDashed className="i" aria-hidden="true" />
                </button>
                <Tip id="tip-pad-sides">Padding per side</Tip>
                {sides && (
                  <>
                    {pad("Padding bottom", 2, "B")}
                    {pad("Padding left", 3, "L")}
                  </>
                )}
              </div>
              <div className="k-row k-row--one">
                <span className="c-2">Distribute</span>
                <Seg
                  label="Distribute children"
                  options={[
                    ["start", "Start"],
                    ["center", "Center"],
                    ["end", "End"],
                    ["space-between", "Between"],
                  ]}
                  value={prop<"start" | "center" | "end" | "space-between">("mainAlign")}
                  onChange={(v) => edit("Set distribution", () => set("mainAlign", v)).onCommit(undefined)}
                />
              </div>
              <div className="k-row k-row--one">
                <span className="c-2">Align</span>
                <Seg
                  label="Align children"
                  options={[
                    ["start", "Start"],
                    ["center", "Center"],
                    ["end", "End"],
                    ...(layout === "row" ? [["baseline", "Base"] as const] : []),
                  ]}
                  value={prop<"start" | "center" | "end" | "baseline">("crossAlign")}
                  onChange={(v) => edit("Set alignment", () => set("crossAlign", v)).onCommit(undefined)}
                />
              </div>
              {layout === "row" && (
                <div className="k-row k-row--one">
                  <span className="c-2">Wrap</span>
                  <Seg
                    label="Wrap"
                    options={[
                      ["off", "One line"],
                      ["on", "Wrap"],
                    ]}
                    value={prop<boolean>("wrap") ? "on" : "off"}
                    onChange={(v) =>
                      edit("Set wrap", () => set("wrap", v === "on" ? true : null)).onCommit(undefined)
                    }
                  />
                </div>
              )}
            </>
          )}
        </div>
      )}
      {has("mode") && modes.length > 0 && (
        <div className="k-section">
          <div className="k-section-head">Mode</div>
          <div className="k-row k-row--one">
            <label className="k-field k-select">
              <select
                aria-label="Mode"
                value={prop<string>("mode") ?? ""}
                onChange={(e) => client.apply("Set mode", set("mode", e.target.value || null)).then(told)}
              >
                <option value="">Inherit</option>
                {modes.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </label>
          </div>
        </div>
      )}
      {only && (only.kind === "stage" || only.kind === "camera" || only.kind === "device") && (
        <Stage3D
          node={only}
          read={read}
          frames={[...(doc?.nodes.values() ?? [])].filter(
            (n) => n.kind === "frame" && doc?.nodes.get(n.parent as Id)?.kind === "page",
          )}
          edit={(label, props) =>
            edit(label, (v: unknown) => [{ op: "set", id: only.id, props: props(v as never) }])
          }
        />
      )}
      {has("content") && (
        <div className="k-section">
          <div className="k-section-head">Text</div>
          <div className="k-row k-row--one">
            <Content key={key} value={prop<string>("content")} {...text} />
          </div>
          {chars && (
            <div className="k-row k-row--label">
              <span className="c-2 trunc">Selected</span>
              <div className="k-field">
                <Swatch color={shownColour} label="Selected text colour" {...charsColour} />
                <Hex label="Selected text hex" color={shownColour} onCommit={charsColour.onCommit} />
              </div>
            </div>
          )}
          {doc && has("textStyle") && (
            <StylePick
              kind="text"
              doc={doc}
              nodes={nodes}
              read={read}
              put={(l, ops) => client.apply(l, ops).then(told)}
            />
          )}
          <div className="k-row k-row--font">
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
          <div className="k-row k-row--label">
            <span className="c-2">Spacing</span>
            {number("Letter spacing", "letterSpacing", undefined, {
              min: -100,
              max: 100,
              step: 0.1,
              unit: "px",
            })}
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
              {...tip("tip-add-shadow")}
              onClick={() =>
                edit("Add shadow", (next: Shadow[]) => set("shadows", next)).onCommit([
                  ...(shadows ?? []),
                  NEW_SHADOW,
                ])
              }
            >
              <Plus className="i" aria-hidden="true" />
            </button>
            <Tip id="tip-add-shadow">Add shadow</Tip>
          </div>
          {doc && has("effectStyle") && (
            <StylePick
              kind="effect"
              doc={doc}
              nodes={nodes}
              read={read}
              put={(l, ops) => client.apply(l, ops).then(told)}
            />
          )}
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
                  {...tip(`tip-remove-shadow-${i}`)}
                  onClick={() =>
                    edit("Remove shadow", (next: Shadow[]) => set("shadows", next)).onCommit(
                      shadows.filter((_, j) => j !== i),
                    )
                  }
                >
                  <Minus className="i" aria-hidden="true" />
                </button>
                <Tip id={`tip-remove-shadow-${i}`}>Remove shadow{nth}</Tip>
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

type Edit3D = (
  label: string,
  props: (v: never) => Record<string, unknown>,
) => { onPreview(v: unknown): void; onCommit(v: unknown): void; onCancel(): void };
const AXES = ["X", "Y", "Z"] as const;
/**
 * The stage, its camera and a device: the 3D numbers in centimetres and degrees. Every one of them can be posed
 * at the playhead like any other property; the camera also moves by dragging on the scene.
 */
function Stage3D(props: {
  node: Node;
  read: (n: Node) => Record<string, unknown>;
  frames: Node[];
  edit: Edit3D;
}) {
  const { node, edit } = props;
  const p = props.read(node);
  const vec = (title: string, name: string, unit: string) => {
    const v = p[name] as [number, number, number];
    return (
      <div className="k-row k-row--vec">
        {AXES.map((axis, i) => (
          <Scrub
            key={axis}
            label={`${title} ${axis}`}
            grip={axis}
            value={v[i] ?? 0}
            unit={unit}
            step={unit === "°" ? 1 : 0.5}
            {...edit(`Set ${title.toLowerCase()}`, (n: number) => ({
              [name]: v.map((x, j) => (j === i ? n : x)),
            }))}
          />
        ))}
      </div>
    );
  };
  const one = (
    label: string,
    name: string,
    more: { unit?: string; min?: number; max?: number; step?: number; scale?: number } = {},
  ) => {
    const k = more.scale ?? 1;
    return (
      <div className="k-row k-row--label">
        <span className="c-2">{label}</span>
        <Scrub
          label={label}
          value={(p[name] as number) * k}
          unit={more.unit}
          min={more.min}
          max={more.max}
          step={more.step}
          {...edit(`Set ${label.toLowerCase()}`, (n: number) => ({ [name]: n / k }))}
        />
      </div>
    );
  };
  const choice = <T extends string>(
    label: string,
    name: string,
    options: readonly (readonly [T, string])[],
  ) => (
    <div className="k-row k-row--one">
      <Seg
        label={label}
        options={options}
        value={p[name] as T}
        onChange={(v) => edit(`Set ${label.toLowerCase()}`, () => ({ [name]: v })).onCommit(undefined)}
      />
    </div>
  );
  if (node.kind === "stage")
    return (
      <div className="k-section">
        <div className="k-section-head">Stage</div>
        {choice("Light", "environment", [
          ["studio", "Studio"],
          ["soft", "Soft"],
          ["night", "Night"],
        ])}
        {one("Shadow", "shadow", { unit: "%", min: 0, max: 100, scale: 100 })}
        {one("Floor", "floor", { unit: "cm", step: 0.5 })}
        {one("Glow", "bloom", { min: 0, max: 3, step: 0.05 })}
      </div>
    );
  if (node.kind === "camera")
    return (
      <div className="k-section">
        <div className="k-section-head">Camera</div>
        <p className="c-3">
          Drag on the scene to turn the camera; Shift slides it, Alt brings it nearer. With Record on, each
          move is a shot.
        </p>
        <div className="c-2 k-label">Position</div>
        {vec("Position", "position", "cm")}
        <div className="c-2 k-label">Looks at</div>
        {vec("Look at", "lookAt", "cm")}
        {one("Field of view", "fov", { unit: "°", min: 10, max: 100 })}
        {one("Focus", "focus", { unit: "cm", min: 0, step: 0.5 })}
        {one("Blur", "aperture", { unit: "%", min: 0, max: 100, scale: 100 })}
      </div>
    );
  const screen = typeof p.screen === "string" ? p.screen : "";
  return (
    <div className="k-section">
      <div className="k-section-head">Device</div>
      {choice("Model", "model", [
        ["phone", "Phone"],
        ["tablet", "Tablet"],
        ["laptop", "Laptop"],
      ])}
      {choice("Finish", "finish", [
        ["graphite", "Graphite"],
        ["silver", "Silver"],
        ["sand", "Sand"],
      ])}
      <div className="k-row k-row--one">
        <label className="k-field k-select">
          <select
            aria-label="Screen"
            value={screen}
            onChange={(e) =>
              edit("Set screen", () => ({ screen: e.target.value || null })).onCommit(undefined)
            }
          >
            <option value="">No screen</option>
            {props.frames.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="c-2 k-label">Position</div>
      {vec("Position", "position", "cm")}
      <div className="c-2 k-label">Rotation</div>
      {vec("Rotation", "rotation", "°")}
    </div>
  );
}

/** A page's own colour behind its layers; none is the canvas's. */
function PageBackground({ page, edit }: { page: Node; edit: EditOf }) {
  const color = typeof page.props.background === "string" ? page.props.background : null;
  const write = edit("Set page background", (hex: string | null): Op[] => [
    { op: "set", id: page.id, props: { background: hex } },
  ]);
  return (
    <div className="k-section">
      <div className="k-section-head">Page</div>
      <div className="k-row k-row--label">
        <span className="c-2">Background</span>
        {color ? (
          <div className="k-field">
            <Swatch color={color} label="Page background colour" {...write} />
            <Hex label="Page background hex" color={color} onCommit={(hex) => write.onCommit(hex)} />
            <button
              type="button"
              className="k-iconbtn k-iconbtn--sm"
              aria-label="Remove page background"
              onClick={() => write.onCommit(null)}
            >
              <Minus className="i" aria-hidden="true" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="k-btn k-btn--sm k-btn--secondary"
            onClick={() => write.onCommit("#FFFFFF")}
          >
            Add background
          </button>
        )}
      </div>
    </div>
  );
}
