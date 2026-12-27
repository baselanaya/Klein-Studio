import { createHash } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  type Actor,
  applyResolved,
  type Doc,
  emptyDoc,
  type Id,
  type Logged,
  loggedOf,
  openSession,
  parse,
  type ResolvedOp,
  type Session,
  type SessionEvent,
  serialize,
} from "@klein/core";
import { type Branches, branchesDir, openBranches } from "./branches.ts";
import { Refused } from "./sandbox.ts";
import { saveFile } from "./save.ts";

export interface OpenDoc {
  /** The real path of the file. */
  readonly path: string;
  readonly session: Session;
  readonly assetsDir: string;
}
/** The documents the daemon has open: one Session per real path, and the only writer of each file. */
export interface Workspace {
  /** The live document at a real path: opens it, or reloads it if the file changed underneath. Throws Refused. */
  use(real: string): OpenDoc;
  /** Makes a new document file, empty or holding `doc`; refuses an existing one. */
  create(real: string, name: string, doc?: Doc): OpenDoc;
  /** The conflict file the last commit on this path had to write, once. */
  takeConflict(real: string): string | undefined;
  /** Why the last commit on this path could not be saved, once. Its edit stays in memory and in the journal. */
  takeUnsaved(real: string): string | undefined;
  readonly open: number;
  /** Frames claimed per real path, and who holds each: daemon state, never saved and never undone. */
  readonly leases: Map<string, Map<Id, Actor>>;
  /** The branches of the document at a real path; they outlive a reload of the file. */
  branches(real: string): Branches;
  /** Ends every lease this actor holds: its connection has closed. */
  dropLeases(actorId: string): void;
  /**
   * Tells `fn` what happens to documents, in order: a committed transaction (`event`), a document opened or
   * replaced by what is on disk (`doc`), a path that can no longer be opened (`gone`), or a branch of it committed,
   * made or removed (`branch`; main never sees a branch's commits until a merge).
   */
  watch(fn: (e: WatchEvent) => void): () => void;
}
export type WatchEvent =
  | { path: string; event: SessionEvent }
  | { path: string; doc: OpenDoc }
  | { path: string; gone: string }
  | { path: string; branch: string };

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
export const journalPath = (journalDir: string, real: string) => join(journalDir, `${sha(real)}.jsonl`);
/**
 * The history log of a document (M10 fix 5): one line per transaction saved, with the hash of the file it left, so
 * a restarted daemon goes on from the same revision with the same lane. An `epoch` line marks a start that has no
 * history to restore (the file changed while nobody watched); revisions still count on from it.
 */
export const historyPath = (journalDir: string, real: string) =>
  join(journalDir, "history", `${sha(real)}.jsonl`);
type HistoryLine = (Logged & { hash: string }) | { epoch: number; hash: string };
const KEPT = 500; // transactions a restart restores; the session remembers as many
/** A history log this long is cut back to its newest lines that fit in half: a line holds a whole transaction. */
const MAX_LOG_BYTES = 64 * 2 ** 20;
const revOf = (l: HistoryLine) => ("epoch" in l ? l.epoch : l.rev);
function readHistory(path: string): HistoryLine[] {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return [];
  }
  const lines: HistoryLine[] = [];
  for (const line of text.split("\n"))
    try {
      if (line) lines.push(JSON.parse(line) as HistoryLine);
    } catch {
      // a line cut short by a crash; what came before it still stands
    }
  return lines;
}

function load(real: string, text: string): Doc {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    throw new Refused("bad-file", `${real} is not JSON (${(e as Error).message})`);
  }
  const r = parse(json);
  if (r.ok) return r.doc;
  const first = r.problems.slice(0, 5).map((p) => `${p.path}: ${p.message}`);
  throw new Refused("bad-file", `${real} is not a valid Klein document: ${first.join("; ")}`);
}
/** The file's text, and its hash once asked for: hashing a large file costs far more than comparing its text. */
const read = (real: string): { text: string; readonly hash: string } | undefined => {
  let text: string;
  try {
    text = readFileSync(real, "utf8");
  } catch {
    return;
  }
  let hash: string | undefined;
  return {
    text,
    get hash() {
      hash ??= sha(text);
      return hash;
    },
  };
};
/** The file is as the entry last saw it: compared by text when the entry knows it, else by hash. */
const unchanged = (entry: { hash: string; text?: string }, now: { text: string; hash: string }) =>
  entry.text === undefined ? entry.hash === now.hash : entry.text === now.text;
export function openWorkspace(opts: { journalDir: string }): Workspace {
  mkdirSync(join(opts.journalDir, "history"), { recursive: true, mode: 0o700 });
  // shortcut: a document stays in memory until the daemon exits; close idle ones if a daemon ever holds many.
  // `text`: the file as this daemon last read or wrote it, when known
  const entries = new Map<string, { doc: OpenDoc; hash: string; text?: string }>();
  const conflicts = new Map<string, string>();
  const unsaved = new Map<string, string>();
  const leases = new Map<string, Map<Id, Actor>>();
  const branches = new Map<string, Branches>();
  /** The last revision each path has had, so a reload never reuses a number an agent may still hold. */
  const revs = new Map<string, number>();

  const watchers = new Set<(e: WatchEvent) => void>();
  const tell = (e: WatchEvent) => {
    for (const fn of watchers) fn(e);
  };

  const drop = (real: string) => {
    const entry = entries.get(real);
    if (entry) revs.set(real, entry.doc.session.rev);
    entries.delete(real);
  };

  /** Our document, written beside the file under a name that is not taken. */
  const writeConflict = (real: string, text: string): string => {
    const stem = real.replace(/\.klein$/, "");
    for (let n = 1; ; n++) {
      const path = `${stem}.conflict${n > 1 ? `-${n}` : ""}.klein`;
      try {
        writeFileSync(path, text, { flag: "wx" });
        return path;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      }
    }
  };

  /** The lines and bytes in each open document's history log, to know when to cut it back. */
  const logged = new Map<string, { lines: number; bytes: number }>();
  const sizeOf = (log: string) => statSync(log, { throwIfNoEntry: false })?.size ?? 0;
  const attach = (real: string, doc: Doc, hash: string): OpenDoc => {
    const known = revs.get(real);
    const log = historyPath(opts.journalDir, real);
    const lines = readHistory(log);
    const last = lines.at(-1);
    let session: Session;
    if (known === undefined && last?.hash === hash) {
      // the file is as the last logged transaction left it: go on from there, history and all
      const since = lines.slice(lines.findLastIndex((l) => "epoch" in l) + 1) as Logged[];
      session = openSession(doc, { rev: revOf(last), history: since.slice(-KEPT) });
      logged.set(real, { lines: lines.length, bytes: sizeOf(log) });
    } else {
      // a file nobody logged, or one changed underneath: a new epoch, above every revision handed out before
      const top = Math.max(known ?? -1, last ? revOf(last) : -1);
      session = openSession(doc, { rev: top + 1 });
      if (top >= 0) saveFile(log, `${JSON.stringify({ epoch: top + 1, hash })}\n`);
      else rmSync(log, { force: true });
      logged.set(real, { lines: top >= 0 ? 1 : 0, bytes: sizeOf(log) });
    }
    const entry: { doc: OpenDoc; hash: string; text?: string } = {
      doc: { path: real, session, assetsDir: `${real}.assets` },
      hash,
    };
    entries.set(real, entry);
    session.subscribe((e) => {
      if (entries.get(real) !== entry) return; // replaced by a reload: no longer the owner of the file
      const journal = journalPath(opts.journalDir, real);
      const ours = serialize(session.doc);
      const now = read(real);
      if (now && unchanged(entry, now)) {
        try {
          // the whole transaction, so that a crash before the save still leaves it in the history (recover)
          appendFileSync(
            journal,
            `${JSON.stringify({ base: entry.hash, ops: e.ops, event: loggedOf(e) })}\n`,
            {
              mode: 0o600,
            },
          );
          saveFile(real, ours);
        } catch (err) {
          // a full disk or a read-only folder: the edit stands in memory, as the caller is told, and the next
          // commit saves the whole document; the journal is kept so a restart before then recovers it
          unsaved.set(real, (err as Error).message);
          tell({ path: real, event: e });
          return;
        }
        entry.hash = sha(ours);
        entry.text = ours;
        try {
          logHistory(real, loggedOf(e), entry.hash);
        } catch (err) {
          // the edit is saved: a throw now would make the caller send it again and land it twice. A restart
          // then starts a new epoch, as for a file nobody logged
          console.error(`klein: the history log of ${real} could not be written (${(err as Error).message})`);
        }
        tell({ path: real, event: e });
      } else {
        // something else changed the file since we read it: it wins, and ours is kept beside it
        try {
          conflicts.set(real, writeConflict(real, ours));
        } catch (err) {
          // the edit stands in memory, as the caller is told; throwing here would end the daemon from a tab
          unsaved.set(
            real,
            `the file changed on disk and ours could not be kept beside it: ${(err as Error).message}`,
          );
          tell({ path: real, event: e });
          return;
        }
        drop(real);
        try {
          if (now) attach(real, load(real, now.text), now.hash);
        } catch (err) {
          if (!(err instanceof Refused)) throw err; // a broken file is reported by the next `use`
        }
      }
      rmSync(journal, { force: true });
    });
    tell({ path: real, doc: entry.doc });
    return entry.doc;
  };

  /**
   * Appends a saved transaction to the document's history log. Past 1,000 lines or MAX_LOG_BYTES, cuts it back to
   * the newest 500 that fit in half of MAX_LOG_BYTES, and the newest always.
   * shortcut: a restart after large transactions restores fewer than 500 of them; keep large transactions' ops apart
   * from the log if undo must reach further back after one.
   */
  const logHistory = (real: string, e: Logged, hash: string) => {
    const log = historyPath(opts.journalDir, real);
    const line: HistoryLine = { ...e, hash };
    const text = `${JSON.stringify(line)}\n`;
    appendFileSync(log, text, { mode: 0o600 });
    const n = logged.get(real) ?? { lines: 0, bytes: 0 };
    n.lines += 1;
    n.bytes += Buffer.byteLength(text);
    logged.set(real, n);
    if (n.lines <= 2 * KEPT && n.bytes <= MAX_LOG_BYTES) return;
    const kept: string[] = [];
    let bytes = 0;
    for (const l of readHistory(log).reverse()) {
      const t = `${JSON.stringify(l)}\n`;
      const size = Buffer.byteLength(t);
      if (kept.length && (kept.length === KEPT || bytes + size > MAX_LOG_BYTES / 2)) break;
      kept.push(t);
      bytes += size;
    }
    saveFile(log, kept.reverse().join(""));
    logged.set(real, { lines: kept.length, bytes });
  };

  /** Commits a crashed daemon journalled but did not save, if the file is still the one they were made on. */
  const recover = (real: string, doc: Doc, hash: string): { doc: Doc; hash: string } => {
    const journal = journalPath(opts.journalDir, real);
    if (!existsSync(journal)) return { doc, hash };
    try {
      const entries: { base: string; ops: ResolvedOp[]; event?: Logged }[] = [];
      for (const line of readFileSync(journal, "utf8").split("\n")) {
        if (!line) continue;
        try {
          entries.push(JSON.parse(line));
        } catch {
          break; // a crash cut this append short: the whole lines before it still count
        }
      }
      if (entries[0]?.base !== hash) return { doc, hash };
      const text = serialize(entries.reduce((d, entry) => applyResolved(d, entry.ops), doc));
      const recovered = load(real, text); // a journal is not trusted more than a file
      saveFile(real, text);
      // the history goes on through them when it ended where they began; otherwise attach starts a new epoch
      const after = sha(text);
      if (
        readHistory(historyPath(opts.journalDir, real)).at(-1)?.hash === hash &&
        entries.every((e) => e.event)
      )
        for (const entry of entries) logHistory(real, entry.event as Logged, after);
      return { doc: recovered, hash: after };
    } catch {
      return { doc, hash }; // an unreadable journal loses at most what was never acknowledged
    } finally {
      rmSync(journal, { force: true });
    }
  };

  return {
    use(real) {
      const now = read(real);
      const entry = entries.get(real);
      if (!now) {
        drop(real);
        tell({ path: real, gone: "the file does not exist any more" });
        throw new Refused("not-found", `${real} does not exist`);
      }
      if (entry && unchanged(entry, now)) {
        entry.text = now.text;
        return entry.doc;
      }
      // shortcut: reads the file on every call; compare mtime and size first if reading large files gets slow.
      drop(real);
      let fresh: { doc: Doc; hash: string };
      try {
        fresh = { doc: load(real, now.text), hash: now.hash };
      } catch (e) {
        tell({ path: real, gone: "the file is not a valid Klein document any more" });
        throw e;
      }
      const { doc, hash } = entry ? fresh : recover(real, fresh.doc, fresh.hash);
      return attach(real, doc, hash);
    },
    create(real, name, doc) {
      const text = serialize(doc ?? emptyDoc(name));
      mkdirSync(dirname(real), { recursive: true });
      try {
        writeFileSync(real, text, { flag: "wx" });
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
        throw new Refused("exists", `${real} already exists`);
      }
      drop(real);
      return attach(real, load(real, text), sha(text));
    },
    takeConflict(real) {
      const path = conflicts.get(real);
      conflicts.delete(real);
      return path;
    },
    takeUnsaved(real) {
      const why = unsaved.get(real);
      unsaved.delete(real);
      return why;
    },
    get open() {
      return entries.size;
    },
    leases,
    branches(real) {
      let b = branches.get(real);
      if (!b) {
        b = openBranches(
          branchesDir(opts.journalDir, real),
          () => this.use(real).session,
          (branch) => tell({ path: real, branch }),
        );
        branches.set(real, b);
      }
      return b;
    },
    dropLeases(actorId) {
      for (const held of leases.values())
        for (const [id, who] of held) if (who.id === actorId) held.delete(id);
    },
    watch(fn) {
      watchers.add(fn);
      return () => watchers.delete(fn);
    },
  };
}
