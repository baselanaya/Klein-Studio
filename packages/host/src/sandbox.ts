import { existsSync, lstatSync, mkdirSync, realpathSync, statSync } from "node:fs";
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

/** The path from `root` down to `path`, or undefined if `path` is not `root` or below it. Lexical. */
const below = (root: string, path: string): string | undefined => {
  const rel = relative(root, path);
  return rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel) ? undefined : rel;
};
const hasDot = (rel: string) => rel.split(sep).some((part) => part.startsWith("."));

/** The real path of a workspace root. `/`, the home directory and its ancestors are never roots. */
export function checkRoot(dir: string): string {
  let real: string;
  try {
    real = realpathSync(dir);
    if (!statSync(real).isDirectory()) throw new Error("not a directory");
  } catch {
    throw new Refused("bad-root", `${dir} is not a directory`);
  }
  if (below(real, realpathSync(homedir())) !== undefined)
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

/** The path of a file in the export directory, `<root>/klein-out`, which is made if needed. `name` is a plain file name. */
export function exportPath(root: string, name: string): string {
  if (typeof name !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(name))
    throw new Refused("bad-path", "expected a plain file name: letters, digits, dot, dash and underscore");
  const dir = join(root, "klein-out");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  if (realpathSync(dir) !== dir || lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink())
    throw new Refused(
      "outside-root",
      "the export directory klein-out is a link; Klein writes only inside the root",
    );
  return file;
}
