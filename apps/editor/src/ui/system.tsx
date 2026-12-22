/**
 * The design system in the inspector: a component's axes, properties, variants and breakpoints; an instance's
 * variant and property values; and what a layer inside a component can be (a property, a slot).
 */
import { childrenOf, type Doc, type Id, type Node, type Op, variantOf } from "@klein/core";
import { FolderPlus, Hash, Minus, Palette, Type } from "lucide-react";
import type { Action } from "../actions.ts";
import type { CanvasView } from "../canvas.ts";
import type { DocClient } from "../doc-client.ts";
import { type Store, useUi } from "../store.ts";
import { componentOf, propertyName, variantKey } from "../system.ts";
import { Seg } from "./inspector.tsx";
import { Hex, Swatch } from "./picker.tsx";
import { Scrub } from "./scrub.tsx";
import { Tip, tip } from "./tip.tsx";

type Put = (label: string, ops: Op[]) => void;
type Axes = Record<string, string[]>;
type Defs = Record<string, { type: "text" | "boolean" | "swap"; node: string }>;

/** Words typed into a field, written when it is left or Enter is pressed. */
export function Field(props: {
  label: string;
  value: string;
  placeholder?: string;
  onCommit(v: string): void;
}) {
  return (
    <input
      className="k-field"
      aria-label={props.label}
      defaultValue={props.value}
      key={props.value}
      placeholder={props.placeholder}
      maxLength={10_000}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      onBlur={(e) => {
        const v = e.target.value.trim();
        if (v !== props.value) props.onCommit(v);
        // a field that adds (New axis, Breakpoint width) shows nothing, and must not add the same again
        if (!props.value) e.target.value = "";
      }}
    />
  );
}

/** One of a list, as the browser's select. */
export function Choose(props: {
  label: string;
  value: string;
  options: readonly (readonly [string, string])[];
  onChange(v: string): void;
}) {
  return (
    <label className="k-field k-select">
      <select aria-label={props.label} value={props.value} onChange={(e) => props.onChange(e.target.value)}>
        {props.options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

const components = (doc: Doc) =>
  [...doc.nodes.values()].filter((n) => n.kind === "frame" && n.props.component === true);
const axesOf = (n: Node | undefined) => (n?.props.axes ?? {}) as Axes;
const valuesText = (values: readonly string[]) => values.join(", ");
const parseValues = (text: string) => [...new Set(text.split(/[,\s]+/).filter(Boolean))];

/** A component's, an instance's, or a component layer's part of the inspector; null for any other layer. */
export function ComponentSection(props: {
  node: Node;
  doc: Doc;
  actions: Action[];
  client: DocClient;
  store: Store;
  canvas: CanvasView | null;
  put: Put;
}) {
  const { node, doc, put } = props;
  const button = (id: string) => {
    const a = props.actions.find((x) => x.id === id);
    return (
      a?.enabled && (
        <button
          key={id}
          type="button"
          className="k-btn k-btn--sm k-btn--secondary"
          onClick={a.run}
          title={a.keys}
        >
          {a.title}
        </button>
      )
    );
  };
  if (node.id.includes("/")) return <Override node={node} doc={doc} put={put} />;
  if (node.kind === "frame" && node.props.component === true) return <Component {...props} button={button} />;
  if (node.kind === "instance") return <Instance node={node} doc={doc} put={put} button={button} />;
  const owner = componentOf(doc, node.id);
  return owner ? <InComponent node={node} owner={owner} put={put} /> : null;
}

/** A layer inside an instance: what is set here is an override on the outermost instance, for it alone. */
function Override({ node, doc, put }: { node: Node; doc: Doc; put: Put }) {
  const [head, ...rest] = node.id.split("/");
  const instance = doc.nodes.get(head as Id);
  const mine = Object.keys(instance?.props ?? {}).filter((k) => k.startsWith(`o:${rest.join("/")}:`));
  return (
    <div className="k-section" style={{ paddingTop: 8 }}>
      <div className="k-section-head">Override</div>
      <p className="c-3">
        Inside {instance?.name ?? "an instance"}: changes here apply to this instance only.
      </p>
      {instance && mine.length > 0 && (
        <div className="k-actions">
          <button
            type="button"
            className="k-btn k-btn--sm k-btn--secondary"
            onClick={() =>
              put(`Reset ${node.name}`, [
                { op: "set", id: instance.id, props: Object.fromEntries(mine.map((k) => [k, null])) },
              ])
            }
          >
            Reset overrides
          </button>
        </div>
      )}
    </div>
  );
}

/** An instance: its component, the variant it shows and its property values. */
function Instance(props: { node: Node; doc: Doc; put: Put; button: (id: string) => unknown }) {
  const { node, doc, put } = props;
  const component = doc.nodes.get(node.props.component as Id);
  const axes = axesOf(component);
  const picked = component ? variantOf(component, node.props.variant) : {};
  const defs = (component?.props.properties ?? {}) as Defs;
  const values = (node.props.properties ?? {}) as Record<string, unknown>;
  const setValue = (name: string, v: unknown) =>
    put(`Set ${name}`, [{ op: "set", id: node.id, props: { properties: { ...values, [name]: v } } }]);
  return (
    <div className="k-section" style={{ paddingTop: 8 }}>
      <div className="k-section-head">Instance</div>
      <p className="c-2 trunc">{component ? `Instance of ${component.name}` : "Its component is gone"}</p>
      {Object.entries(axes).map(([axis, list]) => (
        <div key={axis} className="k-row k-row--label">
          <span className="c-2 trunc">{axis}</span>
          <Choose
            label={`Variant ${axis}`}
            value={picked[axis] ?? ""}
            options={list.map((v) => [v, v])}
            onChange={(v) =>
              put(`Set ${axis} to ${v}`, [
                {
                  op: "set",
                  id: node.id,
                  props: { variant: { ...(node.props.variant as object), [axis]: v } },
                },
              ])
            }
          />
        </div>
      ))}
      {Object.entries(defs).map(([name, def]) => {
        const at = component && doc.nodes.get(def.node.split("/")[0] as Id);
        const v = values[name];
        return (
          <div key={name} className="k-row k-row--label">
            <span className="c-2 trunc">{name}</span>
            {def.type === "text" ? (
              <Field
                label={`Property ${name}`}
                value={typeof v === "string" ? v : String(at?.props.content ?? "")}
                onCommit={(text) => setValue(name, text)}
              />
            ) : def.type === "boolean" ? (
              <Seg
                label={`Property ${name}`}
                options={[
                  ["on", "Shown"],
                  ["off", "Hidden"],
                ]}
                value={(typeof v === "boolean" ? v : at?.props.visible !== false) ? "on" : "off"}
                onChange={(to) => setValue(name, to === "on")}
              />
            ) : (
              <Choose
                label={`Property ${name}`}
                value={typeof v === "string" ? v : String(at?.props.component ?? "")}
                options={components(doc).map((c) => [c.id, c.name])}
                onChange={(to) => setValue(name, to)}
              />
            )}
          </div>
        );
      })}
      <div className="k-actions">
        {props.button("go-to-component") as never}
        {props.button("reset-overrides") as never}
        {props.button("push-overrides") as never}
        {props.button("detach-instance") as never}
      </div>
    </div>
  );
}

/**
 * A component: its axes and the variant being edited, its properties, and breakpoints when it has a width axis.
 * While a variant is picked, the inspector writes into it for the component and every layer in it.
 */
function Component(props: {
  node: Node;
  doc: Doc;
  store: Store;
  canvas: CanvasView | null;
  put: Put;
  button: (id: string) => unknown;
}) {
  const { node, doc, store, put } = props;
  const axes = axesOf(node);
  const defs = (node.props.properties ?? {}) as Defs;
  const editing = useUi(store, (s) => s.variant);
  const picked = editing?.component === node.id ? editing.values : {};
  const key = variantKey(axes, picked);
  const variants = (node.props.variants ?? {}) as Record<string, unknown>;
  /** Axes as they will be, with the variant layers that no longer fit them dropped. */
  const setAxes = (label: string, next: Axes) => {
    const fits = (k: string) =>
      k.split(",").every((p) => next[p.split("=")[0] as string]?.includes(p.split("=")[1] as string));
    const kept = Object.fromEntries(Object.entries(variants).filter(([k]) => fits(k)));
    put(label, [
      {
        op: "set",
        id: node.id,
        props: {
          axes: Object.keys(next).length ? next : null,
          ...(Object.keys(kept).length !== Object.keys(variants).length
            ? { variants: Object.keys(kept).length ? kept : null }
            : {}),
        },
      },
    ]);
  };
  const breakpoint = (width: number) => {
    const w = String(Math.round(width));
    const list = axes.width ?? [];
    const box = props.canvas?.layerOf(node.id)?.rect;
    const instances = [...doc.nodes.values()].filter(
      (n) => n.kind === "instance" && n.props.component === node.id && n.parent === node.parent,
    );
    // beside the component and every breakpoint already there
    const right = Math.max(
      (box?.x ?? Number(node.props.x) ?? 0) + (box?.w ?? 0),
      ...instances.map((n) => {
        const r = props.canvas?.layerOf(n.id)?.rect;
        return r ? r.x + r.w : 0;
      }),
    );
    const ops: Op[] = [
      ...(list.includes(w)
        ? []
        : [{ op: "set" as const, id: node.id, props: { axes: { ...axes, width: [...list, w] } } }]),
      {
        op: "create",
        kind: "instance",
        name: `${node.name} ${w}`,
        at: { parent: node.parent as Id },
        props: {
          component: node.id,
          variant: { width: w },
          w: Number(w),
          x: Math.round(right + 40),
          y: Number(node.props.y) || 0,
        },
      },
    ];
    put(`Add breakpoint ${w}`, ops);
  };
  return (
    <div className="k-section" style={{ paddingTop: 8 }}>
      <div className="k-section-head">Component</div>
      <p className="c-3">Every instance shows this frame. Change it here and they all follow.</p>
      <div className="k-row k-row--one">{props.button("create-instance") as never}</div>

      <div className="c-2 k-label">Variants</div>
      {Object.entries(axes).map(([axis, list]) => (
        <div key={axis} className="k-row k-row--var">
          <span className="trunc">{axis}</span>
          <Field
            label={`Values of ${axis}`}
            value={valuesText(list)}
            onCommit={(text) => {
              const values = parseValues(text);
              const { [axis]: _, ...others } = axes;
              setAxes(`Set ${axis} values`, values.length ? { ...axes, [axis]: values } : others);
            }}
          />
          <button
            type="button"
            className="k-iconbtn k-iconbtn--sm"
            aria-label={`Remove axis ${axis}`}
            onClick={() => {
              const { [axis]: _, ...others } = axes;
              setAxes(`Remove axis ${axis}`, others);
            }}
          >
            <Minus className="i" aria-hidden="true" />
          </button>
        </div>
      ))}
      <div className="k-row">
        <Field
          label="New axis"
          value=""
          placeholder="Add axis: size: md, sm"
          onCommit={(text) => {
            const [name = "", values = ""] = text.split(":");
            const list = parseValues(values);
            if (name.trim())
              setAxes(`Add axis ${name.trim()}`, {
                ...axes,
                [name.trim()]: list.length ? list : ["default"],
              });
          }}
        />
      </div>
      {Object.keys(axes).length > 0 && (
        <>
          <div className="c-2 k-label">Edit variant</div>
          {Object.entries(axes).map(([axis, list]) => (
            <div key={axis} className="k-row k-row--label">
              <span className="c-2 trunc">{axis}</span>
              <Choose
                label={`Edit ${axis}`}
                value={picked[axis] ?? list[0] ?? ""}
                options={list.map((v, i) => [v, i ? v : `${v} (base)`])}
                onChange={(v) =>
                  store.set({ variant: { component: node.id, values: { ...picked, [axis]: v } } })
                }
              />
            </div>
          ))}
          <p className="c-3">
            {key
              ? `Editing ${key}: what you change on this component now is kept for that variant only.`
              : "Editing the base: every variant follows what you change."}
          </p>
          {key && (
            <div className="k-actions">
              <button
                type="button"
                className="k-btn k-btn--sm k-btn--secondary"
                onClick={() => store.set({ variant: null })}
              >
                Base
              </button>
            </div>
          )}
        </>
      )}

      {Object.keys(defs).length > 0 && <div className="c-2 k-label">Properties</div>}
      {Object.entries(defs).map(([name, def]) => (
        <div key={name} className="k-row k-row--var">
          <span className="trunc">{name}</span>
          <span className="c-3 trunc">
            {def.type} of {doc.nodes.get(def.node.split("/")[0] as Id)?.name ?? def.node}
          </span>
          <button
            type="button"
            className="k-iconbtn k-iconbtn--sm"
            aria-label={`Remove property ${name}`}
            onClick={() => {
              const { [name]: _, ...others } = defs;
              put(`Remove property ${name}`, [
                {
                  op: "set",
                  id: node.id,
                  props: { properties: Object.keys(others).length ? others : null },
                },
              ]);
            }}
          >
            <Minus className="i" aria-hidden="true" />
          </button>
        </div>
      ))}

      {axes.width && (
        <>
          <div className="c-2 k-label">Breakpoints</div>
          <p className="c-3">
            A width axis makes a responsive set: each breakpoint is an instance at that width. Edit the
            component once and every width follows; what differs goes on the width&rsquo;s variant.
          </p>
          <div className="k-row">
            <Field
              label="Breakpoint width"
              value=""
              placeholder="390"
              onCommit={(text) => {
                const w = Number(text);
                if (w > 0) breakpoint(w);
              }}
            />
            <button
              type="button"
              className="k-btn k-btn--sm k-btn--secondary"
              onClick={() => breakpoint(390)}
            >
              Add breakpoint
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/** A layer inside a component: it can be one of the component's properties, and a frame can be a slot. */
function InComponent({ node, owner, put }: { node: Node; owner: Node; put: Put }) {
  const defs = (owner.props.properties ?? {}) as Defs;
  const named = Object.entries(defs).find(([, d]) => d.node === node.id)?.[0];
  const type = node.kind === "text" ? "text" : node.kind === "instance" ? "swap" : "boolean";
  return (
    <div className="k-section" style={{ paddingTop: 8 }}>
      <div className="k-section-head">In {owner.name}</div>
      {named ? (
        <p className="c-3">Instances set this as the property {named}.</p>
      ) : (
        <div className="k-actions">
          <button
            type="button"
            className="k-btn k-btn--sm k-btn--secondary"
            onClick={() => {
              const name = propertyName(node.name, Object.keys(defs));
              put(`Add property ${name}`, [
                {
                  op: "set",
                  id: owner.id,
                  props: { properties: { ...defs, [name]: { type, node: node.id } } },
                },
              ]);
            }}
          >
            {type === "text"
              ? "Add text property"
              : type === "swap"
                ? "Add swap property"
                : "Add show/hide property"}
          </button>
        </div>
      )}
      {node.kind === "frame" && (
        <div className="k-row k-row--label">
          <span className="c-2">Slot</span>
          <Seg
            label="Slot"
            options={[
              ["off", "No"],
              ["on", "Slot"],
            ]}
            value={node.props.slot === true ? "on" : "off"}
            onChange={(v) =>
              put(v === "on" ? `Make ${node.name} a slot` : `${node.name} is no slot`, [
                { op: "set", id: node.id, props: { slot: v === "on" ? true : null } },
              ])
            }
          />
        </div>
      )}
    </div>
  );
}

type Edit3<T> = { onPreview(v: T): void; onCommit(v: T): void; onCancel(): void };
export type EditOf = <T>(label: string, ops: (v: T) => Op[]) => Edit3<T>;
type Kind = "color" | "number" | "string";
const WORD: Record<Kind, string> = { color: "Colour", number: "Number", string: "Text" };
const FIRST: Record<Kind, unknown> = { color: "#3358F0", number: 8, string: "Text" };
const kindOf = (v: unknown): Kind =>
  typeof v === "number"
    ? "number"
    : typeof v === "string" && /^#[0-9a-fA-F]{6,8}$/.test(v)
      ? "color"
      : "string";

/** An icon button with its tip. */
function Icon(props: { label: string; icon: typeof Palette; onClick(): void }) {
  const id = `tip-${props.label.replace(/\W+/g, "-").toLowerCase()}`;
  return (
    <>
      <button
        type="button"
        className="k-iconbtn k-iconbtn--sm"
        aria-label={props.label}
        {...tip(id)}
        onClick={props.onClick}
      >
        <props.icon className="i" aria-hidden="true" />
      </button>
      <Tip id={id}>{props.label}</Tip>
    </>
  );
}

/**
 * With nothing selected: the document's variables, and its collections with a value per mode, to add, rename,
 * change and remove. A frame picks a mode for what is inside it in its own section.
 */
export function Variables({ doc, client, edit }: { doc: Doc; client: DocClient; edit: EditOf }) {
  const loose = childrenOf(doc, doc.root).filter((n) => n.kind === "variable");
  const collections = childrenOf(doc, doc.root).filter((n) => n.kind === "collection");
  const add = (kind: Kind, parent: Node) => {
    const n = [...doc.nodes.values()].filter(
      (v) => v.kind === "variable" && kindOf(v.props.value) === kind,
    ).length;
    client.apply(`Add ${WORD[kind].toLowerCase()} variable`, [
      {
        op: "create",
        kind: "variable",
        name: `${WORD[kind]} ${n + 1}`,
        at: { parent: parent.id },
        props: { value: FIRST[kind] },
      },
    ]);
  };
  const addCollection = () =>
    client.apply("Add collection", [
      {
        op: "create",
        kind: "collection",
        name: `Collection ${collections.length + 1}`,
        at: { parent: doc.root },
        props: { modes: ["light", "dark"] },
      },
    ]);
  const rename = (v: Node) => (
    <input
      className="k-field"
      aria-label={`Name of ${v.name}`}
      defaultValue={v.name}
      key={v.name}
      maxLength={200}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      onBlur={(e) => {
        const name = e.target.value.trim();
        if (name && name !== v.name) client.apply(`Rename ${v.name}`, [{ op: "set", id: v.id, name }]);
      }}
    />
  );
  const remove = (v: Node) => (
    <button
      type="button"
      className="k-iconbtn k-iconbtn--sm"
      aria-label={`Remove ${v.name}`}
      onClick={() => client.apply(`Remove ${v.name}`, [{ op: "delete", id: v.id }])}
    >
      <Minus className="i" aria-hidden="true" />
    </button>
  );
  /** The value of a variable in one mode: the first mode's is `value`, the others' are in `values`. */
  const value = (v: Node, mode: string | null, label: string) => {
    const values = (v.props.values ?? {}) as Record<string, unknown>;
    const now = mode !== null && Object.hasOwn(values, mode) ? values[mode] : v.props.value;
    const write = edit(`Set ${v.name}`, (x: unknown): Op[] => [
      { op: "set", id: v.id, props: mode === null ? { value: x } : { values: { ...values, [mode]: x } } },
    ]);
    const kind = kindOf(v.props.value);
    if (typeof now === "object") return <span className="c-3">Alias</span>;
    return kind === "color" ? (
      <div className="k-field">
        <Swatch color={String(now)} label={`${label} colour`} {...write} />
        <Hex label={`${label} hex`} color={String(now)} onCommit={(hex) => write.onCommit(hex)} />
      </div>
    ) : kind === "number" ? (
      <Scrub label={`${label} value`} value={Number(now)} {...write} />
    ) : (
      <Field label={`${label} text`} value={String(now)} onCommit={(t) => write.onCommit(t)} />
    );
  };
  return (
    <div className="k-section">
      <div className="k-section-head">
        Variables
        <span style={{ display: "flex", marginLeft: "auto" }}>
          <Icon
            label="Add colour variable"
            icon={Palette}
            onClick={() => add("color", doc.nodes.get(doc.root) as Node)}
          />
          <Icon
            label="Add number variable"
            icon={Hash}
            onClick={() => add("number", doc.nodes.get(doc.root) as Node)}
          />
          <Icon label="Add collection" icon={FolderPlus} onClick={addCollection} />
        </span>
      </div>
      {loose.length === 0 && collections.length === 0 && (
        <p className="c-3">
          A variable is a colour or number that layers share: change it once, and every layer bound to it
          follows. A collection gives its variables a value per mode, such as light and dark.
        </p>
      )}
      {loose.map((v, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a new row is drawn under a draft id first; keyed by id, it remounts when the real id lands and drops what is being typed
        <div key={i} className="k-row k-row--var">
          {rename(v)}
          {value(v, null, v.name)}
          {remove(v)}
        </div>
      ))}
      {collections.map((c, ci) => {
        const modes = (c.props.modes ?? ["Default"]) as string[];
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: keyed by place, as the rows above
          <div key={ci} style={{ marginTop: 12 }}>
            <div className="k-row k-row--var">
              {rename(c)}
              <span style={{ display: "flex", justifyContent: "flex-end" }}>
                <Icon
                  label={`Add colour variable to ${c.name}`}
                  icon={Palette}
                  onClick={() => add("color", c)}
                />
                <Icon
                  label={`Add number variable to ${c.name}`}
                  icon={Hash}
                  onClick={() => add("number", c)}
                />
                <Icon label={`Add text variable to ${c.name}`} icon={Type} onClick={() => add("string", c)} />
              </span>
              {remove(c)}
            </div>
            <div className="k-row k-row--label" style={{ marginTop: 4 }}>
              <span className="c-2">Modes</span>
              <Field
                label={`Modes of ${c.name}`}
                value={modes.join(", ")}
                onCommit={(text) => {
                  const next = parseValues(text);
                  if (next.length)
                    client.apply(`Set modes of ${c.name}`, [{ op: "set", id: c.id, props: { modes: next } }]);
                }}
              />
            </div>
            {childrenOf(doc, c.id).map((v, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: keyed by place, as the rows above
              <div key={i} style={{ marginTop: 8 }}>
                <div className="k-row k-row--var">
                  {rename(v)}
                  <span />
                  {remove(v)}
                </div>
                {modes.map((m, i) => (
                  <div key={m} className="k-row k-row--label" style={{ marginTop: 4 }}>
                    <span className="c-3 trunc">{m}</span>
                    {value(v, i ? m : null, `${v.name} ${m}`)}
                  </div>
                ))}
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

const TEXT_PROPS = ["font", "size", "weight", "lineHeight", "letterSpacing"] as const;
const EFFECT_PROPS = ["shadows", "blur"] as const;
const STYLE = { text: ["textStyle", TEXT_PROPS], effect: ["effectStyle", EFFECT_PROPS] } as const;
const stylesOf = (doc: Doc, kind: "text" | "effect") =>
  childrenOf(doc, doc.root).filter(
    (n) => n.kind === "style" && STYLE[kind][1].some((p) => Object.hasOwn(n.props, p)),
  );

/**
 * The text or effect style the selected layers use: pick one, detach (its values stay, as plain ones), or make
 * one from the first layer's own values and use it.
 */
export function StylePick(props: {
  kind: "text" | "effect";
  doc: Doc;
  nodes: readonly Node[];
  read(node: Node): Record<string, unknown>;
  put: Put;
}) {
  const { kind, doc, nodes, put } = props;
  const [prop, keys] = STYLE[kind];
  const word = kind === "text" ? "Text style" : "Effect style";
  const styles = stylesOf(doc, kind);
  const now = nodes.every((n) => n.props[prop] === nodes[0]?.props[prop])
    ? String(nodes[0]?.props[prop] ?? "")
    : "";
  const first = nodes[0];
  const create = () => {
    if (!first) return;
    const values = props.read(first);
    const own = Object.fromEntries(keys.flatMap((k) => (values[k] === undefined ? [] : [[k, values[k]]])));
    put(`Create ${word.toLowerCase()}`, [
      {
        op: "create",
        ref: "$style",
        kind: "style",
        name: `${word} ${stylesOf(doc, kind).length + 1}`,
        at: { parent: doc.root },
        props: own,
      },
      ...nodes.map((n): Op => ({ op: "set", id: n.id, props: { [prop]: "$style" } })),
    ]);
  };
  return (
    <div className="k-row k-row--font">
      <Choose
        label={word}
        value={now}
        options={[["", "No style"], ...styles.map((s): [string, string] => [s.id, s.name])]}
        onChange={(id) => {
          const was = doc.nodes.get(now as Id);
          // detached: the layer keeps the look the style gave it
          const kept = was
            ? Object.fromEntries(keys.flatMap((k) => (k in was.props ? [[k, was.props[k]]] : [])))
            : {};
          put(id ? `Apply ${doc.nodes.get(id as Id)?.name}` : `Detach ${word.toLowerCase()}`, [
            ...nodes.map(
              (n): Op => ({ op: "set", id: n.id, props: id ? { [prop]: id } : { [prop]: null, ...kept } }),
            ),
          ]);
        }}
      />
      <button
        type="button"
        className="k-btn k-btn--sm k-btn--secondary"
        aria-label={`Create ${word.toLowerCase()}`}
        onClick={create}
      >
        Create
      </button>
    </div>
  );
}

/** With nothing selected: the document's text and effect styles, to rename and remove. */
export function Styles({ doc, client }: { doc: Doc; client: DocClient }) {
  const styles = childrenOf(doc, doc.root).filter((n) => n.kind === "style");
  if (!styles.length) return null;
  const sum = (s: Node) =>
    [
      s.props.font,
      s.props.size && `${s.props.size}`,
      s.props.weight,
      Array.isArray(s.props.shadows) && `${s.props.shadows.length} shadow`,
      s.props.blur && `blur ${s.props.blur}`,
    ]
      .filter(Boolean)
      .join(" · ");
  return (
    <div className="k-section">
      <div className="k-section-head">Styles</div>
      {styles.map((s, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a new row is drawn under a draft id first; keyed by id, it remounts when the real id lands and drops what is being typed
        <div key={i} className="k-row k-row--var">
          <input
            className="k-field"
            aria-label={`Name of ${s.name}`}
            defaultValue={s.name}
            key={s.name}
            maxLength={200}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            onBlur={(e) => {
              const name = e.target.value.trim();
              if (name && name !== s.name) client.apply(`Rename ${s.name}`, [{ op: "set", id: s.id, name }]);
            }}
          />
          <span className="c-3 trunc">{sum(s)}</span>
          <button
            type="button"
            className="k-iconbtn k-iconbtn--sm"
            aria-label={`Remove ${s.name}`}
            onClick={() => client.apply(`Remove ${s.name}`, [{ op: "delete", id: s.id }])}
          >
            <Minus className="i" aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}
