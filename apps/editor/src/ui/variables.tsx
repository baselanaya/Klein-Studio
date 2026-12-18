import { childrenOf, type Doc, type Node } from "@klein/core";
import { Hexagon, Unlink } from "lucide-react";
import { type CSSProperties, type KeyboardEvent, useId, useRef } from "react";
import { Tip, tip } from "./tip.tsx";

export type VarType = "color" | "number";
const isColor = (v: unknown) => typeof v === "string" && /^#[0-9a-fA-F]{6,8}$/.test(v);
/** The document's variables of one type, in their order, those in collections after the loose ones. */
export const variablesOf = (doc: Doc, type: VarType): Node[] =>
  childrenOf(doc, doc.root)
    .flatMap((n) => (n.kind === "collection" ? childrenOf(doc, n.id) : [n]))
    .filter(
      (n) =>
        n.kind === "variable" &&
        (type === "number" ? typeof n.props.value === "number" : isColor(n.props.value)),
    );

/**
 * The button beside a field that binds it to a variable: a menu of the variables that fit, opened from the button
 * as the browser's popover, with the arrow keys moving between them.
 */
export function BindMenu(props: { label: string; variables: Node[]; onPick(variable: Node): void }) {
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);
  const items = () => [...(menu.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? [])];
  const keys = (e: KeyboardEvent) => {
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const to =
      e.key === "ArrowDown"
        ? at + 1
        : e.key === "ArrowUp"
          ? at - 1
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? -1
              : null;
    if (to === null) return;
    e.preventDefault();
    all.at(to % all.length)?.focus();
  };
  return (
    <>
      <button
        type="button"
        className="k-iconbtn k-iconbtn--sm"
        aria-label={props.label}
        aria-haspopup="menu"
        popoverTarget={id}
        {...tip(`${id}-tip`)}
      >
        <Hexagon className="i" aria-hidden="true" />
      </button>
      <Tip id={`${id}-tip`}>{props.label}</Tip>
      <div
        id={id}
        ref={menu}
        popover="auto"
        className="k-picker k-varmenu"
        onToggle={(e) => e.newState === "open" && items()[0]?.focus()}
      >
        <div role="menu" aria-label={props.label} tabIndex={-1} onKeyDown={keys}>
          {props.variables.length === 0 && (
            <p className="c-3">No variables of this kind yet. Add one with nothing selected.</p>
          )}
          {props.variables.map((v) => (
            <button
              key={v.id}
              type="button"
              role="menuitem"
              className="k-varmenu-item"
              onClick={() => {
                menu.current?.hidePopover();
                props.onPick(v);
              }}
            >
              <Chip value={v.props.value} />
              <span className="trunc">{v.name}</span>
              <span className="c-3 mono">{show(v.props.value)}</span>
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

/** A field that is bound: the variable's name in place of the value, and the way to detach it. */
export function Pill(props: { variable: Node | undefined; onDetach(): void }) {
  const id = useId();
  const name = props.variable?.name ?? "Missing variable";
  return (
    <div className="k-pill">
      <Chip value={props.variable?.props.value} />
      <span className="trunc">{name}</span>
      <button
        type="button"
        className="k-iconbtn k-iconbtn--sm"
        aria-label={`Detach ${name}`}
        {...tip(`${id}-tip`)}
        onClick={props.onDetach}
      >
        <Unlink className="i" aria-hidden="true" />
      </button>
      <Tip id={`${id}-tip`}>Detach {name}: keep its value as a plain one</Tip>
    </div>
  );
}

const show = (value: unknown) =>
  typeof value === "string" ? value.slice(1, 7).toUpperCase() : String(value);
function Chip({ value }: { value: unknown }) {
  return typeof value === "string" ? (
    <span className="k-swatch k-swatch--alpha" style={{ "--c": value } as CSSProperties} aria-hidden="true" />
  ) : (
    <span className="k-varchip" aria-hidden="true">
      #
    </span>
  );
}
