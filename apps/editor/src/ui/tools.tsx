import { Hand, MousePointer2 } from "lucide-react";
import { type KeyboardEvent, useRef } from "react";
import { type Store, useUi } from "../store.ts";

/** Chrome 146+ moves focus between a toolbar's buttons itself (`focusgroup`); elsewhere the arrows do it here. */
const native = typeof HTMLElement !== "undefined" && "focusGroup" in HTMLElement.prototype;

/** M3 looks and does not edit, so there are two tools: pick layers, or move the canvas. */
export function Tools({ store }: { store: Store }) {
  const tool = useUi(store, (s) => s.tool);
  const ref = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: KeyboardEvent) => {
    if (native) return;
    const buttons = [...(ref.current?.querySelectorAll("button") ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const to =
      e.key === "ArrowRight"
        ? at + 1
        : e.key === "ArrowLeft"
          ? at - 1
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? buttons.length - 1
              : -2;
    if (to === -2) return;
    e.preventDefault();
    buttons[(to + buttons.length) % buttons.length]?.focus();
  };
  const items = [
    { id: "move" as const, label: "Move", key: "V", Icon: MousePointer2 },
    { id: "hand" as const, label: "Hand", key: "H", Icon: Hand },
  ];
  return (
    <div
      ref={ref}
      className="k-toolbar"
      role="toolbar"
      aria-label="Tools"
      onKeyDown={onKeyDown}
      {...({ focusgroup: "toolbar wrap" } as object)}
    >
      {items.map(({ id, label, key, Icon }) => (
        <button
          key={id}
          type="button"
          className="k-iconbtn"
          aria-pressed={tool === id}
          aria-label={label}
          aria-keyshortcuts={key}
          title={`${label} (${key})`}
          // without focusgroup, one tab stop: the pressed tool
          tabIndex={native || tool === id ? 0 : -1}
          onClick={() => store.set({ tool: id })}
        >
          <Icon className="i" aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
