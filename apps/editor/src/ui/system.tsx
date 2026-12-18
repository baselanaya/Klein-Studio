/**
 * The design system in the inspector: a component's axes, properties, variants and breakpoints; an instance's
 * variant and property values; and what a layer inside a component can be (a property, a slot).
 */
import { type Doc, type Id, type Node, type Op, variantOf } from "@klein/core";
import { Minus } from "lucide-react";
import type { Action } from "../actions.ts";
import type { CanvasView } from "../canvas.ts";
import type { DocClient } from "../doc-client.ts";
import { type Store, useUi } from "../store.ts";
import { componentOf, propertyName, variantKey } from "../system.ts";
import { Seg } from "./inspector.tsx";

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
