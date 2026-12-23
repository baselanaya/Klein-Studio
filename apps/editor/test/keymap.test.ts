import { commands } from "@klein/tokens";
import { type ActionContext, actions } from "../src/actions.ts";
import type { DocClient } from "../src/doc-client.ts";
import { commandOf, keyFor, pressed, setKeys } from "../src/keymap.ts";
import { createStore } from "../src/store.ts";

const ctx = (): ActionContext => ({
  client: { doc: null, status: "live", history: [], approvals: "auto" } as unknown as DocClient,
  store: createStore(),
  canvas: null,
  travel: () => {},
  onError: () => {},
  present: () => {},
  settings: () => {},
});
const press = (key: string, code: string, ctrlKey = false, shiftKey = false) => ({
  key,
  code,
  ctrlKey,
  metaKey: false,
  altKey: false,
  shiftKey,
});
afterEach(() => setKeys({}));

test("every command in the palette is in the key table, so each can be given a key", () => {
  const table = new Set(commands.map((c) => c.id));
  for (const a of actions(ctx())) if (a.id !== "edit-text") expect(table.has(a.id), a.id).toBe(true);
});

test("a rebinding reaches the palette and the handlers, and the old key does nothing", () => {
  expect(actions(ctx()).find((a) => a.id === "duplicate")?.keys).toBe("Ctrl+D");
  setKeys({ duplicate: "Ctrl+Shift+D", "tool-hand": null });
  expect(actions(ctx()).find((a) => a.id === "duplicate")?.keys).toBe("Ctrl+Shift+D");
  expect(actions(ctx()).find((a) => a.id === "tool-hand")?.keys).toBeUndefined();
  expect(keyFor("duplicate")).toBe("Ctrl+Shift+D");
  expect(commandOf(press("D", "KeyD", true, true))).toBe("duplicate");
  expect(commandOf(press("d", "KeyD", true))).toBeUndefined();
  expect(commandOf(press("h", "KeyH"))).toBeUndefined();
  // the same key while typing in a text is another context
  expect(commandOf(press("b", "KeyB", true), "text")).toBe("text-bold");
  expect(pressed("delete", press("Backspace", "Backspace"))).toBe(true);
});
