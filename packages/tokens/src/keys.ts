// The editor's shortcuts (M16): every command a key can run, with today's keys. Here, not in the editor, so the
// daemon checks a person's editor.json against the same table the tab runs from.

/** Where a key is heard: anywhere in the editor, or while typing into a text on the canvas. */
export type KeyContext = "editor" | "text";
export type Command = {
  id: string;
  label: string;
  group: "Edit" | "Arrange" | "Tools" | "View" | "Review" | "Text";
  context: KeyContext;
  /** In keysOf's form. Ctrl also means Cmd. */
  keys: readonly string[];
};

const editor = (group: Command["group"], id: string, label: string, ...keys: string[]): Command => ({
  id,
  label,
  group,
  context: "editor",
  keys,
});

export const commands: readonly Command[] = [
  editor("Edit", "undo", "Undo", "Ctrl+Z"),
  editor("Edit", "redo", "Redo", "Ctrl+Shift+Z", "Ctrl+Y", "Ctrl+Shift+Y"),
  editor("Edit", "duplicate", "Duplicate", "Ctrl+D"),
  editor("Edit", "cut", "Cut", "Ctrl+X"),
  editor("Edit", "delete", "Delete", "Delete", "Backspace", "Shift+Delete", "Shift+Backspace"),
  editor("Edit", "select-all", "Select all on this page", "Ctrl+A", "Ctrl+Shift+A"),
  editor("Edit", "new-scene", "New scene"),
  editor("Edit", "show-on-phone", "Show on a phone"),
  editor("Edit", "stagger", "Stagger in"),
  editor("Edit", "make-component", "Create component", "Ctrl+Alt+K"),
  editor("Edit", "create-instance", "Create instance"),
  editor("Edit", "go-to-component", "Go to component"),
  editor("Edit", "reset-overrides", "Reset overrides"),
  editor("Edit", "push-overrides", "Push overrides"),
  editor("Edit", "detach-instance", "Detach instance", "Ctrl+Alt+B"),
  editor("Arrange", "align-left", "Align left", "Alt+A"),
  editor("Arrange", "align-centerX", "Align horizontal centres", "Alt+H"),
  editor("Arrange", "align-right", "Align right", "Alt+D"),
  editor("Arrange", "align-top", "Align top", "Alt+W"),
  editor("Arrange", "align-centerY", "Align vertical centres", "Alt+V"),
  editor("Arrange", "align-bottom", "Align bottom", "Alt+S"),
  editor("Arrange", "distribute-x", "Distribute horizontally", "Alt+Shift+H"),
  editor("Arrange", "distribute-y", "Distribute vertically", "Alt+Shift+V"),
  editor("Arrange", "wrap", "Add auto layout", "Shift+A"),
  editor("Arrange", "boolean-union", "Union"),
  editor("Arrange", "boolean-subtract", "Subtract"),
  editor("Arrange", "boolean-intersect", "Intersect"),
  editor("Arrange", "boolean-exclude", "Exclude"),
  editor("Arrange", "outline-stroke", "Outline stroke"),
  editor("Arrange", "flatten", "Flatten"),
  editor("Tools", "tool-move", "Move tool", "V"),
  editor("Tools", "tool-frame", "Frame tool", "F"),
  editor("Tools", "tool-rect", "Rectangle tool", "R"),
  editor("Tools", "tool-ellipse", "Ellipse tool", "O"),
  editor("Tools", "tool-line", "Line tool", "L"),
  editor("Tools", "tool-pen", "Pen tool", "P"),
  editor("Tools", "tool-text", "Text tool", "T"),
  editor("Tools", "tool-image", "Image tool", "I"),
  editor("Tools", "tool-hand", "Hand tool", "H"),
  editor("View", "palette", "Command palette", "Ctrl+K"),
  editor("View", "present", "Present"),
  editor("View", "settings", "Settings"),
  editor("View", "shortcuts", "Keyboard shortcuts", "?"),
  editor("View", "export", "Export"),
  editor("View", "layout-design", "Layout: Design"),
  editor("View", "layout-motion", "Layout: Motion"),
  editor("View", "layout-review", "Layout: Review"),
  editor("View", "zoom-fit", "Zoom to fit", "Shift+1"),
  editor("View", "zoom-selection", "Zoom to selection", "Shift+2"),
  editor("View", "zoom-100", "Zoom to 100%", "0"),
  editor("View", "zoom-in", "Zoom in", "+", "="),
  editor("View", "zoom-out", "Zoom out", "-"),
  editor("Review", "back-to-now", "Back to now, from an earlier revision", "B"),
  editor("Review", "accept-all", "Accept all agent changes"),
  editor("Review", "approvals", "Ask before destructive changes, or stop asking"),
  ...(
    [
      ["text-bold", "Bold", "Ctrl+B"],
      ["text-italic", "Italic", "Ctrl+I"],
      ["text-underline", "Underline", "Ctrl+U"],
    ] as const
  ).map(([id, label, key]): Command => ({ id, label, group: "Text", context: "text", keys: [key] })),
];
const byId = new Map(commands.map((c) => [c.id, c]));

/**
 * The key a keydown means. Letters and digits by where they are on the keyboard, so Alt and Shift do not change
 * them; any other character as typed, without the Shift that made it ("+", not "Shift+="). With Ctrl, a Latin
 * letter is the one typed, as the browser reads its own Ctrl keys: on AZERTY the key labelled Z undoes, and the
 * one at QWERTY's Z, where Chrome closes the tab, is never heard as undo.
 */
export function keysOf(e: {
  key: string;
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}): string {
  const ctrl = e.ctrlKey || e.metaKey;
  const letter = ctrl && /^[a-z]$/i.test(e.key) ? e.key.toUpperCase() : null;
  const typed = !letter && !e.code.startsWith("Key") && !e.code.startsWith("Digit") && e.key.length === 1;
  const key = letter
    ? letter
    : e.code.startsWith("Key")
      ? e.code.slice(3)
      : e.code.startsWith("Digit")
        ? e.code.slice(5)
        : e.key === " "
          ? "Space"
          : typed
            ? e.key.toUpperCase()
            : e.key;
  const shift = e.shiftKey && !(typed && key !== "Space");
  return `${ctrl ? "Ctrl+" : ""}${e.altKey ? "Alt+" : ""}${shift ? "Shift+" : ""}${key}`;
}

const NAMED =
  /^(F([1-9]|1\d|2[0-4])|Space|Delete|Backspace|Insert|Home|End|PageUp|PageDown|Arrow(Up|Down|Left|Right)|Enter|Tab|Escape)$/;
/** A key in keysOf's form: Ctrl, Alt and Shift in that order, then one key. */
export function isKey(keys: string): boolean {
  const m = /^(Ctrl\+)?(Alt\+)?(Shift\+)?(.+)$/u.exec(keys);
  const base = m?.[4] ?? "";
  if (/^[A-Z0-9]$/.test(base) || NAMED.test(base)) return true;
  // any other single character, but never with Shift: keysOf leaves it out
  return [...base].length === 1 && !/\s|\p{Ll}/u.test(base) && !m?.[3];
}

/**
 * Kept for the browser, which closes, opens, reloads or zooms before a page hears them (Ctrl also means Cmd), and
 * the clipboard's own keys. The list is in docs/plans/m16-customization.md, Task 2.
 */
const BROWSER = new Set([
  ...["W", "T", "N", "Q", "R"].flatMap((k) => [`Ctrl+${k}`, `Ctrl+Shift+${k}`]),
  ...["L", "H", "J", "P", "F", "M", "C", "V", "=", "+", "-", "0"].map((k) => `Ctrl+${k}`),
  ...["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((k) => `Ctrl+${k}`),
  "Ctrl+Shift+I",
  "Ctrl+Shift+J",
  "Ctrl+Shift+C",
  "Ctrl+Shift+B",
  "Ctrl+Shift+Delete",
  "Alt+F4",
  "Alt+Home",
]);
/** The browser's whatever the modifiers. */
const BROWSER_KEYS = new Set(["F5", "F11", "F12"]);
/** How the keyboard gets around: the canvas, the panels and the dialogs all need these as they are. */
const MOVING = new Set(["Tab", "Escape", "Enter", "Space", "PageUp", "PageDown"]);

/** Why a key cannot be given to a command, or undefined if it can. */
export function reservedKey(keys: string): string | undefined {
  const base = keys.replace(/^(Ctrl\+)?(Alt\+)?(Shift\+)?/, "");
  if (BROWSER.has(keys) || BROWSER_KEYS.has(base)) return `${keys} belongs to the browser`;
  if (MOVING.has(base) || base.startsWith("Arrow")) return `${keys} moves around the editor`;
  return undefined;
}

/** A person's keys as stored: only what differs from the defaults, an action's one key or null for none. */
export type KeyChanges = Record<string, string | null>;

/** Every command's keys, the defaults with the changes over them. Ids this Klein does not know are ignored. */
export function bindings(changes: KeyChanges): Map<string, readonly string[]> {
  return new Map(
    commands.map((c) => {
      const v = Object.hasOwn(changes, c.id) ? changes[c.id] : undefined;
      return [c.id, v === undefined ? c.keys : v === null ? [] : [v]];
    }),
  );
}

/** The command that has this key in this context. */
export function holderOf(map: Map<string, readonly string[]>, keys: string, context: KeyContext) {
  return commands.find((c) => c.context === context && map.get(c.id)?.includes(keys));
}

/** The changes with this command's key set (null: none, undefined: back to the default), still only differences. */
export function bind(changes: KeyChanges, id: string, keys: string | null | undefined): KeyChanges {
  const { [id]: _, ...rest } = changes;
  const d = byId.get(id)?.keys;
  const same = keys === undefined || (keys === null ? d?.length === 0 : d?.length === 1 && d[0] === keys);
  return same ? rest : { ...rest, [id]: keys };
}

/** What is wrong with these changes, in a sentence, or undefined. Only known ids are looked at. */
export function keyProblem(changes: KeyChanges): string | undefined {
  for (const c of commands) {
    const v = Object.hasOwn(changes, c.id) ? changes[c.id] : undefined;
    if (typeof v !== "string") continue;
    if (!isKey(v)) return `${v} is not a key`;
    const why = reservedKey(v);
    if (why) return why;
  }
  const map = bindings(changes);
  const seen = new Map<string, Command>();
  for (const c of commands)
    for (const k of map.get(c.id) ?? []) {
      const at = `${c.context} ${k}`;
      const first = seen.get(at);
      if (first) return `${k} is both ${first.label} and ${c.label}`;
      seen.set(at, c);
    }
  return undefined;
}
