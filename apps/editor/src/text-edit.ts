import type { Id } from "@klein/core";
import type { ClientGesture, DocClient, Edit } from "./doc-client.ts";
import { commandOf } from "./keymap.ts";
import { diffText, type Run, shiftRuns, toggleRun } from "./runs.ts";

/**
 * Typing on the canvas (risks.md, text): one real `<textarea>` over the text layer holds the words while they
 * are edited, so the browser does what only it can: input methods, the clipboard, dictation, the keys of each
 * platform. Every `input` event is previewed into the document; the canvas draws the text, the caret and the
 * selection, and the textarea itself is invisible. Leaving it is one transaction.
 */
export interface TextEdit {
  /** The text layer being edited. */
  readonly id: Id | null;
  /** `fresh`: the layer was made for this, so leaving it empty removes it. `all`: start with everything selected. */
  start(
    id: Id,
    name: string,
    content: string,
    opts?: { fresh?: boolean; all?: boolean; caret?: number; runs?: readonly Run[] },
  ): void;
  /** Ends the editing: what changed is committed as one change. */
  stop(): void;
  /** Where the layer is on screen and how its text is set, so the input method's window sits at the words. */
  place(box: { x: number; y: number; w: number; h: number }, font: string, px: number, line: number): void;
  range(): readonly [number, number];
  setRange(from: number, to: number): void;
  destroy(): void;
}

export function createTextEdit(
  host: HTMLElement,
  deps: {
    client: DocClient;
    /** The words or the selection changed: draw again. */
    changed(): void;
    said(r: Edit): void;
    /** Editing ended by a key: the canvas takes the focus back. */
    ended(): void;
  },
): TextEdit {
  const el = document.createElement("textarea");
  el.className = "ed-text";
  el.hidden = true;
  el.spellcheck = false;
  el.autocapitalize = "off";
  el.setAttribute("autocomplete", "off");
  host.append(el);
  let editing: {
    id: Id;
    original: string;
    fresh: boolean;
    gesture: ClientGesture | null;
    /** The runs as the typing has moved them, and the text they were last moved for. */
    runs: readonly Run[];
    was: string;
    ran: readonly Run[];
  } | null = null;
  /** Runs are written only once they have changed, so a plain text stays without them. */
  const ops = (e: NonNullable<typeof editing>) => [
    {
      op: "set" as const,
      id: e.id,
      props: { content: el.value, ...(e.runs !== e.ran ? { runs: e.runs.length ? e.runs : null } : {}) },
    },
  ];

  const stop = () => {
    const e = editing;
    if (!e) return;
    editing = null;
    el.hidden = true;
    if (e.fresh && el.value === "") {
      // a text layer that never got any words is not kept
      e.gesture?.cancel();
      deps.client.apply("Delete text", [{ op: "delete", id: e.id }]).then(deps.said);
    } else if (!e.gesture || (el.value === e.original && e.runs === e.ran)) e.gesture?.cancel();
    else {
      e.gesture.preview(ops(e));
      e.gesture.commit().then(deps.said);
    }
    deps.changed();
  };
  const onInput = () => {
    const e = editing;
    if (!e) return;
    // also while an input method composes: its provisional text is shown as it would be, and written only at the end
    e.gesture ??= deps.client.gesture("Edit text");
    if (e.runs.length) {
      const d = diffText(e.was, el.value);
      e.runs = shiftRuns(e.runs, d.at, d.removed, d.inserted);
    }
    e.was = el.value;
    e.gesture.preview(ops(e));
    deps.changed();
  };
  /** Ctrl+B, Ctrl+I and Ctrl+U: bold (weight 700), italic or underline on the selected characters, or off them. */
  const style = (key: "weight" | "italic" | "underline") => {
    const e = editing;
    if (!e || el.selectionStart === el.selectionEnd) return;
    e.runs = toggleRun(
      e.runs,
      el.value.length,
      el.selectionStart,
      el.selectionEnd,
      key,
      key === "weight" ? 700 : true,
    );
    e.gesture ??= deps.client.gesture("Edit text");
    e.gesture.preview(ops(e));
    deps.changed();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    // a key that the input method is using (to pick a candidate, to give up) is not ours: keyCode 229 covers
    // the browsers that end the composition before they deliver the key
    if (e.isComposing || e.keyCode === 229) return;
    const styles = { "text-bold": "weight", "text-italic": "italic", "text-underline": "underline" } as const;
    const command = commandOf(e, "text");
    if (command && command in styles) {
      e.preventDefault();
      e.stopPropagation(); // not the canvas's keys
      style(styles[command as keyof typeof styles]);
      return;
    }
    if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) {
      e.preventDefault();
      stop();
      deps.ended();
    }
  };
  const onSelect = () => {
    if (editing && document.activeElement === el) deps.changed();
  };
  el.addEventListener("input", onInput);
  el.addEventListener("keydown", onKeyDown);
  el.addEventListener("blur", stop);
  document.addEventListener("selectionchange", onSelect);

  return {
    get id() {
      return editing?.id ?? null;
    },
    start(id, name, content, opts = {}) {
      stop();
      const runs = opts.runs ?? [];
      editing = {
        id,
        original: content,
        fresh: opts.fresh ?? false,
        gesture: null,
        runs,
        was: content,
        ran: runs,
      };
      el.value = content;
      el.setAttribute("aria-label", `Text of ${name}`);
      el.hidden = false;
      el.focus({ preventScroll: true });
      const at = opts.caret ?? content.length;
      if (opts.all) el.select();
      else el.setSelectionRange(at, at);
      deps.changed();
    },
    stop,
    place(box, font, px, line) {
      el.style.left = `${box.x}px`;
      el.style.top = `${box.y}px`;
      el.style.width = `${Math.max(box.w, 2)}px`;
      el.style.height = `${Math.max(box.h, 2)}px`;
      el.style.font = `${Math.max(px, 1)}px/${line} "${font.replace(/["\\]/g, "")}", sans-serif`;
    },
    range: () => [el.selectionStart, el.selectionEnd],
    setRange(from, to) {
      el.setSelectionRange(Math.min(from, to), Math.max(from, to), to < from ? "backward" : "forward");
      deps.changed();
    },
    destroy() {
      stop();
      document.removeEventListener("selectionchange", onSelect);
      el.remove();
    },
  };
}
