import {
  Circle,
  Frame,
  Hand,
  Image,
  type LucideIcon,
  Minus,
  MousePointer2,
  PenTool,
  Square,
  Type,
} from "lucide-react";
import { type KeyboardEvent, useEffect, useRef } from "react";
import { type Store, type Tool, useUi } from "../store.ts";
import { Tip, tip } from "./tip.tsx";

/** Chrome 146+ moves focus between a toolbar's buttons itself (`focusgroup`); elsewhere the arrows do it here. */
const native = typeof HTMLElement !== "undefined" && "focusGroup" in HTMLElement.prototype;

/** In groups: pick, draw, look. Each has one key, shown in its tooltip. */
const TOOLS: { id: Tool; label: string; key: string; Icon: LucideIcon; group: number }[] = [
  { id: "move", label: "Move", key: "V", Icon: MousePointer2, group: 0 },
  { id: "frame", label: "Frame", key: "F", Icon: Frame, group: 1 },
  { id: "rect", label: "Rectangle", key: "R", Icon: Square, group: 1 },
  { id: "ellipse", label: "Ellipse", key: "O", Icon: Circle, group: 1 },
  { id: "line", label: "Line", key: "L", Icon: Minus, group: 1 },
  { id: "pen", label: "Pen", key: "P", Icon: PenTool, group: 1 },
  { id: "text", label: "Text", key: "T", Icon: Type, group: 1 },
  { id: "image", label: "Image", key: "I", Icon: Image, group: 1 },
  { id: "hand", label: "Hand", key: "H", Icon: Hand, group: 2 },
];
/** The image tool is the file chooser: picking a file places it, and the Move tool comes back. */
export function Tools({ store, onImage }: { store: Store; onImage(file: File): void }) {
  const tool = useUi(store, (s) => s.tool);
  const ref = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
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
  // the I key picks the tool from anywhere; the chooser opens here and the tool in hand is Move again
  useEffect(() => {
    if (tool !== "image") return;
    file.current?.click();
    store.set({ tool: "move" });
  }, [tool, store]);
  return (
    <div
      ref={ref}
      className="k-toolbar"
      role="toolbar"
      aria-label="Tools"
      onKeyDown={onKeyDown}
      {...({ focusgroup: "toolbar wrap" } as object)}
    >
      {TOOLS.map(({ id, label, key, Icon, group }, i) => (
        <span key={id} style={{ display: "contents" }}>
          {i > 0 && TOOLS[i - 1]?.group !== group && <span className="k-toolbar-sep" aria-hidden="true" />}
          <button
            type="button"
            className="k-iconbtn"
            // the image tool acts at once and is never the tool in hand, so it is not a toggle
            aria-pressed={id === "image" ? undefined : tool === id}
            aria-label={label}
            aria-keyshortcuts={key}
            {...tip(`tip-tool-${id}`)}
            // without focusgroup, one tab stop: the pressed tool
            tabIndex={native || tool === id || (tool === "image" && id === "move") ? 0 : -1}
            onClick={() => store.set({ tool: id })}
          >
            <Icon className="i" aria-hidden="true" />
          </button>
          <Tip id={`tip-tool-${id}`} keys={key}>
            {label}
          </Tip>
        </span>
      ))}
      <input
        ref={file}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        hidden
        tabIndex={-1}
        aria-label="Image file"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          e.target.value = ""; // the same file can be placed twice
          if (picked) onImage(picked);
        }}
      />
    </div>
  );
}
