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
  layout: () => {},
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
  // a page is gone to by its name, not by a key: there are as many as the document has
  for (const a of actions(ctx()))
    if (a.id !== "edit-text" && !a.id.startsWith("page-")) expect(table.has(a.id), a.id).toBe(true);
});

test("a guest is offered none of the owner's commands: no export, approvals setting or image (M20)", () => {
  const owners = ["export", "approvals", "tool-image"];
  const ids = (guest: boolean) => actions({ ...ctx(), guest }).map((a) => a.id);
  expect(owners.filter((id) => ids(false).includes(id))).toEqual(owners);
  expect(owners.filter((id) => ids(true).includes(id))).toEqual([]);
  expect(ids(true)).toEqual(ids(false).filter((id) => !owners.includes(id)));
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

test("with Ctrl a letter is the one printed on the key (AZERTY); plain tool keys stay by place", () => {
  expect(commandOf(press("z", "KeyW", true))).toBe("undo");
  expect(commandOf(press("w", "KeyZ", true))).toBeUndefined();
  expect(commandOf(press("Z", "KeyW", true, true))).toBe("redo");
  expect(commandOf(press("я", "KeyZ", true))).toBe("undo"); // no Latin letter: the place
  expect(commandOf(press("a", "KeyQ"))).toBeUndefined();
  expect(commandOf(press("q", "KeyA", false, true))).toBe("wrap");
  // the looser matches of before
  expect(commandOf(press("Y", "KeyY", true, true))).toBe("redo");
  expect(pressed("delete", press("Delete", "Delete", false, true))).toBe(true);
  expect(pressed("select-all", press("A", "KeyA", true, true))).toBe(true);
});
