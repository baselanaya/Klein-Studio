import { constants, existsSync, lstatSync, mkdirSync, openSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

/** A refusal the caller is told about. `code` is the problem code. */
export class Refused extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/**
 * Opens a file to read, never through a symlink. Windows has no O_NOFOLLOW: there the name is looked at first
 * (a link swapped in between needs write access to the folder, which these folders do not give others).
 */
export function openNoFollow(path: string): number {
  if (!constants.O_NOFOLLOW && lstatSync(path).isSymbolicLink())
    throw Object.assign(new Error(`${path} is a symbolic link`), { code: "ELOOP" });
  return openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
}

/** The path from `root` down to `path`, or undefined if `path` is not `root` or below it. Lexical. */
const below = (root: string, path: string): string | undefined => {
  const rel = relative(root, path);
  return rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel) ? undefined : rel;
};
const hasDot = (rel: string) => rel.split(sep).some((part) => part.startsWith("."));

/** The real path of a workspace root. `/` (or a drive), the home directory and its ancestors are never roots. */
export function checkRoot(dir: string): string {
  let real: string;
  try {
    real = realpathSync(dir);
    if (!statSync(real).isDirectory()) throw new Error("not a directory");
  } catch {
    throw new Refused("bad-root", `${dir} is not a directory`);
  }
  if (dirname(real) === real || below(real, realpathSync(homedir())) !== undefined)
    throw new Refused(
      "bad-root",
      `${dir} is the home directory or contains it; start Klein in a project folder instead`,
    );
  return real;
}

/** The real path of something that may not exist yet: its deepest existing ancestor, resolved, plus the rest. */
function realOf(path: string): string {
  const rest: string[] = [];
  for (let p = path; ; p = dirname(p)) {
    try {
      return join(realpathSync(p), ...rest);
    } catch {
      // there but not resolvable: a symlink to nowhere, which a later write would follow
      if (lstatSync(p, { throwIfNoEntry: false }))
        throw new Refused("outside-root", `${path} goes through a link that cannot be resolved`);
      if (dirname(p) === p) throw new Refused("outside-root", `${path} is not inside a workspace root`);
      rest.unshift(basename(p));
    }
  }
}

/**
 * Where a path a tool was given really is. It must be inside one of `roots` (real paths) after every symlink
 * is resolved, and no part of it below the root may start with a dot, as written or as resolved. A relative
 * path is looked for in each root: the first where it exists, else the first.
 */
export function resolveInside(
  roots: readonly string[],
  path: string,
  opts: { mustExist?: boolean } = {},
): { real: string; root: string } {
  if (typeof path !== "string" || !path || path.includes("\0"))
    throw new Refused("bad-path", "expected a path");
  let found: { real: string; root: string } | undefined;
  let refusal: Refused | undefined;
  for (const base of isAbsolute(path) ? [undefined] : roots) {
    try {
      const written = base === undefined ? resolve(path) : resolve(base, path);
      const real = realOf(written);
      const root = roots.find((r) => below(r, real) !== undefined);
      if (root === undefined)
        throw new Refused("outside-root", `${path} is not inside a workspace root (${roots.join(", ")})`);
      if (hasDot(below(root, real) as string) || hasDot(below(base ?? root, written) ?? ""))
        throw new Refused("dot-path", `${path} goes through a name that starts with a dot; Klein never does`);
      if (existsSync(real)) return { real, root };
      found ??= { real, root };
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
      refusal ??= e;
    }
  }
  if (found && opts.mustExist) throw new Refused("not-found", `${path} does not exist`);
  if (found) return found;
  throw refusal ?? new Refused("outside-root", `${path}: this connection has no workspace root`);
}

/** The workspace file that names personas (personas.ts): read by Klein, never written by a Klein tool. */
export const PERSONAS_FILE = "klein.agents.json";

/** The path of a file in the export directory, `<root>/klein-out`, which is made if needed. `name` is a plain file name. */
/** One folder or file name under klein-out: never a dot name, so never `..` or `.git`. */
const EXPORT_NAME = /^[A-Za-z0-9@][A-Za-z0-9@._-]{0,99}$/;
export function exportPath(root: string, name: string): string {
  const parts = typeof name === "string" ? name.split("/") : [];
  // never the personas file, even in klein-out: a workspace opened at a klein-out folder reads it there
  if (
    !parts.length ||
    parts.length > 4 ||
    name.length > 200 ||
    !parts.every((p) => EXPORT_NAME.test(p)) ||
    parts.at(-1) === PERSONAS_FILE
  )
    throw new Refused(
      "bad-path",
      "expected a file name of letters, digits, @ . - _, in at most 3 sub-folders of klein-out (shots/home@2x.png)",
    );
  let dir = join(root, "klein-out");
  mkdirSync(dir, { recursive: true });
  const linked = () =>
    new Refused("outside-root", "a folder in klein-out is a link; Klein writes only inside the root");
  if (realpathSync(dir) !== dir) throw linked();
  for (const part of parts.slice(0, -1)) {
    dir = join(dir, part);
    if (lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) throw linked();
    mkdirSync(dir, { recursive: true });
    if (realpathSync(dir) !== dir) throw linked();
  }
  const file = join(dir, parts.at(-1) as string);
  if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) throw linked();
  return file;
}
