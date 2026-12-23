// The person's keys (M16): the table in @klein/tokens with their changes over it. Every handler that runs a
// command from a key asks here, so a rebinding reaches all of them at once.
import { bindings, holderOf, type KeyChanges, type KeyContext, keysOf } from "@klein/tokens";

type Press = Parameters<typeof keysOf>[0];

let map = bindings({});
export const setKeys = (changes: KeyChanges) => {
  map = bindings(changes);
};

/** The key shown for a command: its first. */
export const keyFor = (id: string): string | undefined => map.get(id)?.[0];

/** The same key in aria-keyshortcuts' words: "Control+Z", "Plus". */
export const ariaKeysFor = (id: string): string | undefined =>
  keyFor(id)
    ?.replace(/^Ctrl\+/, "Control+")
    .replace(/(^|\+)\+$/, "$1Plus");

/** The command this press runs in this context, if any. */
export const commandOf = (e: Press, context: KeyContext = "editor"): string | undefined =>
  holderOf(map, keysOf(e), context)?.id;

/** Whether this press is one of the command's keys. */
export const pressed = (id: string, e: Press): boolean => map.get(id)?.includes(keysOf(e)) ?? false;
