import { bind, bindings, commands, holderOf, isKey, keyProblem, keysOf, reservedKey } from "../src/keys.ts";

const press = (
  key: string,
  code: string,
  mods: { ctrl?: boolean; meta?: boolean; alt?: boolean; shift?: boolean } = {},
) =>
  keysOf({
    key,
    code,
    ctrlKey: !!mods.ctrl,
    metaKey: !!mods.meta,
    altKey: !!mods.alt,
    shiftKey: !!mods.shift,
  });

test("the table: one entry per id, every default a key keysOf can make, none reserved, no two alike", () => {
  const ids = commands.map((c) => c.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const c of commands)
    for (const k of c.keys) {
      expect(isKey(k), `${c.id}: ${k}`).toBe(true);
      expect(reservedKey(k), `${c.id}: ${k}`).toBeUndefined();
    }
  expect(keyProblem({})).toBeUndefined();
  // today's keys, unchanged
  const of = (id: string) => commands.find((c) => c.id === id)?.keys;
  expect(of("undo")).toEqual(["Ctrl+Z"]);
  expect(of("redo")).toEqual(["Ctrl+Shift+Z", "Ctrl+Y", "Ctrl+Shift+Y"]);
  expect(of("palette")).toEqual(["Ctrl+K"]);
  expect(of("tool-rect")).toEqual(["R"]);
  expect(of("zoom-in")).toEqual(["+", "="]);
  expect(of("delete")).toEqual(["Delete", "Backspace", "Shift+Delete", "Shift+Backspace"]);
  expect(of("text-bold")).toEqual(["Ctrl+B"]);
});

test("keysOf: letters and digits by position, Cmd as Ctrl, Shift only where it is not in the character", () => {
  expect(press("d", "KeyD", { ctrl: true })).toBe("Ctrl+D");
  expect(press("d", "KeyD", { meta: true })).toBe("Ctrl+D");
  expect(press("å", "KeyA", { alt: true })).toBe("Alt+A");
  expect(press("Z", "KeyZ", { ctrl: true, shift: true })).toBe("Ctrl+Shift+Z");
  expect(press("!", "Digit1", { shift: true })).toBe("Shift+1");
  expect(press("+", "Equal", { shift: true })).toBe("+");
  expect(press("=", "Equal")).toBe("=");
  expect(press(" ", "Space")).toBe("Space");
  expect(press("Delete", "Delete")).toBe("Delete");
  expect(press("F2", "F2", { alt: true })).toBe("Alt+F2");
});

test("keysOf: with Ctrl a Latin letter is the one typed, as the browser's own keys are", () => {
  // AZERTY: the key labelled Z is at QWERTY's W, and the one labelled W at QWERTY's Z
  expect(press("z", "KeyW", { ctrl: true })).toBe("Ctrl+Z");
  expect(press("w", "KeyZ", { ctrl: true })).toBe("Ctrl+W");
  expect(press("Z", "KeyW", { ctrl: true, shift: true })).toBe("Ctrl+Shift+Z");
  // a layout without Latin letters, and letters without Ctrl, go by position
  expect(press("я", "KeyZ", { ctrl: true })).toBe("Ctrl+Z");
  expect(press("a", "KeyQ")).toBe("Q");
});

test("isKey takes what keysOf makes and nothing else", () => {
  for (const k of [
    "A",
    "Ctrl+Alt+Shift+K",
    "0",
    "+",
    "[",
    "F12",
    "Shift+F3",
    "Space",
    "Alt+ArrowUp",
    "Delete",
  ])
    expect(isKey(k), k).toBe(true);
  for (const k of [
    "",
    "a",
    "Ctrl+",
    "Shift+Ctrl+A",
    "Shift++",
    "Ctrl",
    "Meta+A",
    "Dead",
    "Ctrl+Ctrl+A",
    "AB",
  ])
    expect(isKey(k), k).toBe(false);
});

test("reserved: the browser's keys and the keys that move around the editor", () => {
  for (const k of [
    "Ctrl+W",
    "Ctrl+T",
    "Ctrl+N",
    "Ctrl+Q",
    "Ctrl+Shift+T",
    "Ctrl+R",
    "F5",
    "Shift+F5",
    "Ctrl+1",
  ])
    expect(reservedKey(k), k).toMatch(/browser/);
  for (const k of ["Tab", "Shift+Tab", "Escape", "Enter", "Space", "ArrowLeft", "Shift+ArrowUp", "PageDown"])
    expect(reservedKey(k), k).toMatch(/moves around/);
  expect(reservedKey("Ctrl+Shift+D")).toBeUndefined();
});

test("bind stores only the differences, and a default is no difference", () => {
  expect(bind({}, "duplicate", "Ctrl+Shift+D")).toEqual({ duplicate: "Ctrl+Shift+D" });
  expect(bind({ duplicate: "Ctrl+Shift+D" }, "duplicate", "Ctrl+D")).toEqual({});
  expect(bind({ duplicate: "Ctrl+Shift+D" }, "duplicate", undefined)).toEqual({});
  expect(bind({}, "duplicate", null)).toEqual({ duplicate: null });
  // an action with two default keys given one of them has changed: it now has only that one
  expect(bind({}, "redo", "Ctrl+Y")).toEqual({ redo: "Ctrl+Y" });
  // ids from another version are kept as they are
  expect(bind({ "from-later": "Ctrl+E" }, "present", "Shift+P")).toEqual({
    "from-later": "Ctrl+E",
    present: "Shift+P",
  });
});

test("bindings: the defaults with the differences over them; unknown ids are ignored", () => {
  const map = bindings({ duplicate: "Ctrl+Shift+D", "tool-hand": null, "from-later": "D" });
  expect(map.get("duplicate")).toEqual(["Ctrl+Shift+D"]);
  expect(map.get("tool-hand")).toEqual([]);
  expect(map.get("tool-move")).toEqual(["V"]);
  expect(map.has("from-later")).toBe(false);
  expect(holderOf(map, "Ctrl+Shift+D", "editor")?.label).toBe("Duplicate");
  expect(holderOf(map, "Ctrl+D", "editor")).toBeUndefined();
  expect(holderOf(map, "H", "editor")).toBeUndefined();
});

test("keyProblem names a conflict in one context, a reserved key and a key that is not one", () => {
  expect(keyProblem({ cut: "Ctrl+D" })).toBe("Ctrl+D is both Duplicate and Cut");
  expect(keyProblem({ duplicate: "Ctrl+X", cut: "Ctrl+D" })).toBeUndefined(); // swapped
  expect(keyProblem({ duplicate: "Ctrl+W" })).toMatch(/Ctrl\+W belongs to the browser/);
  expect(keyProblem({ duplicate: "ctrl+d" })).toBe("ctrl+d is not a key");
  // another context: bold while typing is no conflict with a key on the canvas
  expect(keyProblem({ "text-bold": "Ctrl+D" })).toBeUndefined();
  expect(keyProblem({ "text-bold": "Ctrl+I" })).toBe("Ctrl+I is both Bold and Italic");
  // an id from another version is not looked at
  expect(keyProblem({ "from-later": "Ctrl+W" })).toBeUndefined();
});
