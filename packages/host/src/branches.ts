import { createHash, randomBytes } from "node:crypto";
import { appendFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type Actor,
  BRANCH_NAME,
  type BranchOp,
  type Doc,
  type Logged,
  loggedOf,
  MAX_BRANCHES,
  type MergeResult,
  mergeBranch,
  openBranch,
  type Prefer,
  type Session,
  serialize,
} from "@klein/core";
import { Refused } from "./sandbox.ts";
import { saveFile } from "./save.ts";

/** `id` is random, made with the branch: one removed and made again under the same name is another branch. */
export type BranchInfo = { name: string; id: string; fork: number; rev: number };
/**
 * The branches of one document (M15 Explorations). Each forks main at a revision and has its own transactions and
 * session; main never sees them until one is merged.
 */
export interface Branches {
  list(): BranchInfo[];
  /** Forks main at its current revision. Refused: `bad-value` (the name), `exists`, `limit` (16 already). */
  create(name: string): BranchInfo;
  /**
   * The branch's live session, for reads, applies, undo and `at`; each commit is a line in its file. Refused:
   * `not-found`, or `stale-rev` when main's history no longer reaches its fork.
   */
  session(name: string): Session;
  /** Who made each of the branch's transactions, from its file: a branch main's history no longer reaches too. */
  actors(name: string): Actor[];
  /** Merges the branch, or the transactions `pick` names, into `into` (main if absent) as one transaction. */
  merge(
    name: string,
    actor: Actor,
    opts?: { into?: string; pick?: readonly number[]; prefer?: Prefer; dryRun?: boolean },
  ): MergeResult;
  remove(name: string): void;
  /** Runs a branch op from a call on line `on` (main if absent): a merge goes into that line. A removal answers what it removed. */
  run(op: BranchOp, actor: Actor, on?: string): BranchInfo | MergeResult;
}

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
/**
 * Where a document's branches are kept: beside its history log, in the daemon's private journal folder, because a
 * branch's fork names a revision of that log. One file per branch, `<name>.jsonl`: a first line with the fork
 * revision and the hash of main's file as that revision left it, then one line per transaction (a history line).
 */
export const branchesDir = (journalDir: string, real: string) => join(journalDir, "branches", sha(real));

type Header = { id: string; fork: number; hash: string };
type Open = { session: Session; header: Header; lines: Logged[]; saved: boolean };

/** `main` is the document's live session, as the workspace has it now; `changed` hears of every commit, making and removal. */
export function openBranches(
  dir: string,
  main: () => Session,
  changed: (name: string) => void = () => {},
): Branches {
  const open = new Map<string, Open>();
  const fileOf = (name: string) => {
    if (typeof name !== "string" || !BRANCH_NAME.test(name))
      throw new Refused(
        "bad-value",
        `"${name}" is not a branch name: a-z or 0-9, then up to 31 of a-z, 0-9 and -`,
      );
    return join(dir, `${name}.jsonl`);
  };
  /** A branch's file: its header, and its transactions up to the first line a crash cut short. */
  const read = (name: string): { header: Header; log: Logged[] } | undefined => {
    const file = fileOf(name);
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      return;
    }
    const [head = "", ...rest] = text.split("\n");
    try {
      const header = JSON.parse(head) as Header;
      if (typeof header.fork !== "number" || typeof header.hash !== "string") return;
      // a file from before ids: named by what it forked from, which no new branch's random id can equal
      if (typeof header.id !== "string") header.id = `${header.fork}-${header.hash}`;
      const log: Logged[] = [];
      for (const line of rest) {
        if (!line) continue;
        let e: Logged;
        try {
          e = JSON.parse(line);
        } catch {
          break;
        }
        if (e.rev !== header.fork + log.length + 1) break;
        log.push(e);
      }
      return { header, log };
    } catch {
      return;
    }
  };
  const names = () => {
    try {
      return readdirSync(dir)
        .filter((f) => f.endsWith(".jsonl") && BRANCH_NAME.test(f.slice(0, -6)))
        .map((f) => f.slice(0, -6))
        .sort();
    } catch {
      return [];
    }
  };
  const attach = (name: string, header: Header, base: Doc, log: Logged[]): Open => {
    const session = openBranch(base, header.fork, log);
    const entry: Open = { session, header, lines: [...log], saved: true };
    open.set(name, entry);
    session.subscribe((e) => {
      if (open.get(name) !== entry) return; // removed
      const line = loggedOf(e);
      entry.lines.push(line);
      const file = fileOf(name);
      try {
        if (entry.saved) appendFileSync(file, `${JSON.stringify(line)}\n`, { mode: 0o600 });
        else saveFile(file, [entry.header, ...entry.lines].map((l) => `${JSON.stringify(l)}\n`).join(""));
        entry.saved = true;
      } catch {
        // a full disk: the commit stands in memory, and the next one writes the whole file
        entry.saved = false;
      }
      changed(name);
    });
    return entry;
  };
  const entryOf = (name: string): Open => {
    const known = open.get(name);
    if (known) return known;
    const found = read(name);
    if (!found) throw new Refused("not-found", `there is no branch "${name}"`);
    const { header, log } = found;
    // shortcut: a branch is rebuilt from main's history, which keeps 500 transactions and nothing from before the
    // file changed outside Klein; keep the cells main changes after a fork in the branch file if branches must outlive that
    const base = main().at(header.fork);
    if (!base || sha(serialize(base)) !== header.hash)
      throw new Refused(
        "stale-rev",
        `branch "${name}" forked from revision ${header.fork}, which this document's history no longer reaches; its transactions are kept in ${fileOf(name)}`,
      );
    return attach(name, header, base, log);
  };

  const branches: Branches = {
    list: () =>
      names().flatMap((name) => {
        const known = open.get(name);
        if (known) return [{ name, id: known.header.id, fork: known.header.fork, rev: known.session.rev }];
        const found = read(name);
        const { id, fork } = found?.header ?? { id: "", fork: 0 };
        return found ? [{ name, id, fork, rev: fork + found.log.length }] : [];
      }),
    create(name) {
      const file = fileOf(name);
      const all = names();
      if (all.includes(name)) throw new Refused("exists", `branch "${name}" already exists`);
      if (all.length >= MAX_BRANCHES)
        throw new Refused(
          "limit",
          `a document has at most ${MAX_BRANCHES} branches; merge or remove one first`,
        );
      const m = main();
      const header: Header = {
        id: randomBytes(16).toString("hex"),
        fork: m.rev,
        hash: sha(serialize(m.doc)),
      };
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileSync(file, `${JSON.stringify(header)}\n`, { flag: "wx", mode: 0o600 });
      attach(name, header, m.doc, []);
      changed(name);
      return { name, id: header.id, fork: header.fork, rev: header.fork };
    },
    session: (name) => entryOf(name).session,
    actors: (name) => (open.get(name)?.lines ?? read(name)?.log ?? []).map((l) => l.actor),
    merge(name, actor, { into, pick, prefer, dryRun } = {}) {
      const { session, header } = entryOf(name);
      const from = { session, fork: header.fork };
      const other = into === undefined ? undefined : entryOf(into);
      const target = other?.session ?? main();
      // two branches meet at the older of their forks
      const base =
        other && other.header.fork < from.fork && !pick ? other.session.at(other.header.fork) : undefined;
      return mergeBranch(target, actor, from, {
        name,
        ...(pick ? { pick } : {}),
        ...(prefer ? { prefer } : {}),
        ...(base ? { base } : {}),
        ...(dryRun ? { dryRun } : {}),
      });
    },
    remove(name) {
      const file = fileOf(name);
      if (!read(name)) throw new Refused("not-found", `there is no branch "${name}"`);
      open.delete(name);
      rmSync(file, { force: true });
      changed(name);
    },
    run(op, actor, on) {
      if (op.op === "branch") {
        if (on !== undefined)
          throw new Refused("bad-value", "a branch forks from main: make or remove it from a call on main");
        if (!op.remove) return branches.create(op.name);
        const gone = branches.list().find((b) => b.name === op.name);
        branches.remove(op.name);
        return gone as BranchInfo;
      }
      return branches.merge(op.branch, actor, {
        ...(on === undefined ? {} : { into: on }),
        ...(op.pick ? { pick: op.pick } : {}),
        ...(op.prefer ? { prefer: op.prefer } : {}),
      });
    },
  };
  return branches;
}
