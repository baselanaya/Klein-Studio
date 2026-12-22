import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { checkRoot, exportPath, Refused, resolveInside } from "../src/sandbox.ts";

let root: string;
let outside: string;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "klein-root-")));
  outside = realpathSync(mkdtempSync(join(tmpdir(), "klein-outside-")));
  writeFileSync(join(outside, "secret.klein"), "x");
  mkdirSync(join(root, "design"));
  writeFileSync(join(root, "design/app.klein"), "x");
  mkdirSync(join(root, ".git"));
});
afterEach(() => {
  rmSync(root, { recursive: true });
  rmSync(outside, { recursive: true });
});

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof Refused) return e.code;
    throw e;
  }
  return "allowed";
};
const inside = (path: string, opts?: { mustExist?: boolean }) =>
  code(() => resolveInside([root], path, opts));

test("paths inside the root resolve to real paths", () => {
  expect(resolveInside([root], "design/app.klein")).toEqual({ real: join(root, "design/app.klein"), root });
  expect(resolveInside([root], join(root, "design/app.klein")).real).toBe(join(root, "design/app.klein"));
  expect(resolveInside([root], "new/deeper/x.klein").real).toBe(join(root, "new/deeper/x.klein"));
  expect(resolveInside([root], "design/../design/app.klein").real).toBe(join(root, "design/app.klein"));
  symlinkSync(join(root, "design"), join(root, "alias"));
  expect(resolveInside([root], "alias/app.klein").real).toBe(join(root, "design/app.klein"));
});

test("a relative path is looked for in each root", () => {
  const second = realpathSync(mkdtempSync(join(tmpdir(), "klein-root2-")));
  writeFileSync(join(second, "only-here.klein"), "x");
  expect(resolveInside([root, second], "only-here.klein")).toEqual({
    real: join(second, "only-here.klein"),
    root: second,
  });
  expect(resolveInside([root, second], "nowhere.klein").root).toBe(root);
  rmSync(second, { recursive: true });
});

test("refused: outside the root", () => {
  expect(inside("../x.klein")).toBe("outside-root");
  expect(inside("design/../../x.klein")).toBe("outside-root");
  expect(inside(join(outside, "secret.klein"))).toBe("outside-root");
  expect(inside("/etc/passwd")).toBe("outside-root");
  expect(code(() => resolveInside([], "x.klein"))).toBe("outside-root");
});

test("refused: symlinks that leave the root", () => {
  symlinkSync(join(outside, "secret.klein"), join(root, "link.klein"));
  expect(inside("link.klein")).toBe("outside-root");
  symlinkSync(outside, join(root, "dir"));
  expect(inside("dir/secret.klein")).toBe("outside-root");
  expect(inside("dir/new.klein")).toBe("outside-root");
  symlinkSync(join(outside, "not-there-yet.klein"), join(root, "dangling.klein"));
  expect(inside("dangling.klein")).toBe("outside-root");
});

test("refused: anything through a dot-directory or named with a leading dot", () => {
  expect(inside(".git/x.klein")).toBe("dot-path");
  expect(inside("design/.claude/x.klein")).toBe("dot-path");
  expect(inside(".hidden.klein")).toBe("dot-path");
  symlinkSync(join(root, ".git"), join(root, "plain"));
  expect(inside("plain/x.klein")).toBe("dot-path");
});

test("mustExist and odd input", () => {
  expect(inside("design/missing.klein", { mustExist: true })).toBe("not-found");
  expect(inside("design/app.klein", { mustExist: true })).toBe("allowed");
  expect(inside("")).toBe("bad-path");
  expect(inside("a\0b")).toBe("bad-path");
});

test("refused roots: /, the home directory, its ancestors, a file", () => {
  expect(checkRoot(root)).toBe(root);
  for (const dir of ["/", homedir(), dirname(homedir()), join(root, "design/app.klein"), join(root, "nope")])
    expect(code(() => checkRoot(dir))).toBe("bad-root");
  symlinkSync(homedir(), join(root, "home"));
  expect(code(() => checkRoot(join(root, "home")))).toBe("bad-root");
});

test("the export directory takes names with @ in up to 3 sub-folders, never a dot name or a symlink", () => {
  expect(exportPath(root, "a.png")).toBe(join(root, "klein-out/a.png"));
  expect(exportPath(root, "shots/mobile/home@2x.png")).toBe(join(root, "klein-out/shots/mobile/home@2x.png"));
  expect(existsSync(join(root, "klein-out/shots/mobile"))).toBe(true);
  for (const name of [
    "../a.png",
    "a/../b.png",
    "a/.git/b.png",
    ".a.png",
    "",
    "a b.png",
    "/a.png",
    "a//b.png",
    "klein.agents.json", // the personas file is never written by a tool, even in klein-out
    "a/klein.agents.json",
  ])
    expect(code(() => exportPath(root, name))).toBe("bad-path");
  expect(code(() => exportPath(root, "a/b/c/d/e.png"))).toBe("bad-path");
  symlinkSync(outside, join(root, "klein-out/out"));
  expect(code(() => exportPath(root, "out/a.png"))).toBe("outside-root");
  rmSync(join(root, "klein-out"), { recursive: true });
  symlinkSync(outside, join(root, "klein-out"));
  expect(code(() => exportPath(root, "a.png"))).toBe("outside-root");
});
