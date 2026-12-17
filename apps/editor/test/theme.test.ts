import { applyTheme, readTheme, themeNow } from "../src/theme.ts";

const fakes = () => {
  const attrs = new Map<string, string>();
  const stored = new Map<string, string>();
  return {
    attrs,
    stored,
    root: {
      getAttribute: (k: string) => attrs.get(k) ?? null,
      setAttribute: (k: string, v: string) => void attrs.set(k, v),
      removeAttribute: (k: string) => void attrs.delete(k),
    },
    storage: {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: (k: string, v: string) => void stored.set(k, v),
      removeItem: (k: string) => void stored.delete(k),
    },
  };
};

test("a missing or unknown stored theme is System", () => {
  const f = fakes();
  expect(readTheme(f.storage)).toBe("system");
  f.stored.set("klein-theme", "sepia");
  expect(readTheme(f.storage)).toBe("system");
  expect(
    readTheme({
      getItem: () => {
        throw new Error("blocked");
      },
    }),
  ).toBe("system");
});

test("Dark pins data-theme and is remembered; System removes both", () => {
  const f = fakes();
  applyTheme("dark", f.root, f.storage);
  expect(f.attrs.get("data-theme")).toBe("dark");
  expect(readTheme(f.storage)).toBe("dark");
  expect(themeNow(f.root)).toBe("dark");
  applyTheme("light", f.root, f.storage);
  expect(themeNow(f.root)).toBe("light");
  applyTheme("system", f.root, f.storage);
  expect(f.attrs.has("data-theme")).toBe(false);
  expect(f.stored.size).toBe(0);
});
