import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, type Id, type Op, openSession, parse, type ResolvedOp, serialize } from "@klein/core";
import { Refused, resolveInside } from "../src/sandbox.ts";
import { historyPath, journalPath, openWorkspace, type Workspace } from "../src/workspace.ts";

const me: Actor = { kind: "agent", id: "a1" };
const setX = (x: number): Op => ({ op: "set", id: "n_card" as Id, props: { x } });
const addRect: Op = { op: "create", kind: "rect", name: "Added", at: { parent: "n_home" as Id } };
const tx = (ops: Op[]) => ({ actor: me, label: "t", ops });

let root: string;
let journalDir: string;
let file: string;
let ws: Workspace;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "klein-ws-")));
  journalDir = join(root, "journal");
  file = join(root, "hello.klein");
  cpSync("fixtures/hello.klein", file);
  ws = openWorkspace({ journalDir });
});
afterEach(() => rmSync(root, { recursive: true }));

const disk = (path = file) => readFileSync(path, "utf8");
const names = (text: string) => {
  const r = parse(JSON.parse(text));
  if (!r.ok) throw new Error("does not parse");
  return [...r.doc.nodes.values()].map((n) => n.name);
};
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof Refused) return e.code;
    throw e;
  }
  return "allowed";
};

// chmod cannot make a folder unwritable on Windows, so the failure is not injected there
test.skipIf(process.platform === "win32")(
  "a save that fails keeps the edit once: a retry with the same key is not applied again, the next save keeps it",
  () => {
    const o = ws.use(file);
    const before = disk();
    chmodSync(root, 0o555); // the folder cannot take the save's temp file, as on a full disk
    try {
      expect(o.session.apply({ ...tx([addRect]), key: "k1" })).toMatchObject({ ok: true, rev: 1 });
      expect(ws.takeUnsaved(file)).toMatch(/EACCES/);
      expect(ws.takeUnsaved(file)).toBeUndefined();
      expect(o.session.apply({ ...tx([addRect]), key: "k1" })).toMatchObject({ ok: true, rev: 1 });
      expect(disk()).toBe(before);
    } finally {
      chmodSync(root, 0o755);
    }
    o.session.apply(tx([setX(5)]));
    expect(names(disk()).filter((n) => n === "Added")).toHaveLength(1);
    expect(disk()).toBe(serialize(o.session.doc));
  },
);

test("one session per real path, saved after every commit", () => {
  const a = ws.use(file);
  symlinkSync(file, join(root, "alias.klein"));
  expect(ws.use(resolveInside([root], "alias.klein").real).session).toBe(a.session);
  expect(ws.open).toBe(1);
  expect(a.assetsDir).toBe(`${file}.assets`);
  expect(a.session.apply(tx([setX(5)]))).toMatchObject({ ok: true, rev: 1 });
  expect(disk()).toBe(serialize(a.session.doc));
  expect(disk()).toContain('"x":5');
  expect(readdirSync(root).sort()).toEqual(["alias.klein", "hello.klein", "journal"]);
  expect(readdirSync(journalDir)).toEqual(["history"]); // the write-ahead journal is gone; the history stays
  expect(ws.use(file).session).toBe(a.session); // our own write is not an external change
});

test("an external change is reloaded: new content, later revision, no undo, stale base", () => {
  const before = disk();
  const a = ws.use(file);
  a.session.apply(tx([setX(5)]));
  writeFileSync(file, before); // what git checkout does
  const b = ws.use(file);
  expect(b.session).not.toBe(a.session);
  expect(b.session.rev).toBe(2);
  expect(b.session.doc.nodes.get("n_card" as Id)?.props).not.toHaveProperty("x");
  expect(b.session.undo(me)).toBeNull();
  expect(b.session.apply({ ...tx([addRect]), baseRev: 1 })).toMatchObject({ ok: false });
  expect(b.session.apply(tx([addRect]))).toMatchObject({ ok: true, rev: 3 });
  expect(names(disk())).toContain("Added");
  expect(disk()).not.toContain('"x":5');
});

test("a change between the check and the save is never overwritten: ours goes to a conflict file", () => {
  const a = ws.use(file);
  const theirs = disk().replace('"name":"Hello"', '"name":"Theirs"');
  expect(theirs).not.toBe(disk());
  writeFileSync(file, theirs);
  expect(a.session.apply(tx([setX(5)])).ok).toBe(true); // committed in memory before the save found out
  expect(disk()).toBe(theirs);
  const conflict = join(root, "hello.conflict.klein");
  expect(disk(conflict)).toContain('"x":5');
  expect(ws.takeConflict(file)).toBe(conflict);
  expect(ws.takeConflict(file)).toBeUndefined();
  const b = ws.use(file);
  expect(b.session).not.toBe(a.session);
  expect(b.session.rev).toBe(2);
  expect(b.session.doc.nodes.get(b.session.doc.root)?.name).toBe("Theirs");

  writeFileSync(file, disk().replace('"name":"Theirs"', '"name":"Theirs again"'));
  b.session.apply(tx([setX(6)]));
  expect(disk(join(root, "hello.conflict-2.klein"))).toContain('"x":6');
  expect(disk(conflict)).toContain('"x":5');
});

test("a deleted or broken file is reported, not recreated", () => {
  ws.use(file);
  rmSync(file);
  expect(code(() => ws.use(file))).toBe("not-found");
  expect(ws.open).toBe(0);
  writeFileSync(file, "{nope");
  expect(code(() => ws.use(file))).toBe("bad-file");
  writeFileSync(file, '{"format":"klein","version":99}');
  expect(code(() => ws.use(file))).toBe("bad-file");
});

test("create is exclusive", () => {
  const made = ws.create(join(root, "sub/new.klein"), "New");
  expect(made.session.rev).toBe(0);
  expect(names(disk(join(root, "sub/new.klein")))).toEqual(["New", "Page 1"]);
  expect(code(() => ws.create(file, "x"))).toBe("exists");
  expect(names(disk())).toContain("Hello");
});

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

describe("crash journal", () => {
  const committed = (): ResolvedOp[] => {
    const r = parse(JSON.parse(disk()));
    if (!r.ok) throw new Error("fixture");
    const s = openSession(r.doc);
    let ops: readonly ResolvedOp[] = [];
    s.subscribe((e) => {
      ops = e.ops;
    });
    s.apply(tx([addRect]));
    return [...ops];
  };

  test("commits that were journalled but not saved are replayed on open", () => {
    const journal = journalPath(journalDir, file);
    cpSync(file, join(root, "copy.klein"));
    ws.use(join(root, "copy.klein")); // makes the journal directory
    writeFileSync(journal, `${JSON.stringify({ base: sha(disk()), ops: committed() })}\n`);
    expect(names(ws.use(file).session.doc ? disk() : "")).toContain("Added");
    expect(existsSync(journal)).toBe(false);
  });

  test("a journal whose last line a crash cut short still replays the whole lines before it", () => {
    const journal = journalPath(journalDir, file);
    cpSync(file, join(root, "copy.klein"));
    ws.use(join(root, "copy.klein"));
    const base = sha(disk());
    writeFileSync(journal, `${JSON.stringify({ base, ops: committed() })}\n{"base":"${base.slice(0, 10)}`);
    expect(names(serialize(ws.use(file).session.doc))).toContain("Added");
    expect(existsSync(journal)).toBe(false);
  });

  test("a journal for a file that has moved on is dropped", () => {
    const journal = journalPath(journalDir, file);
    ws.create(join(root, "other.klein"), "x");
    writeFileSync(journal, `${JSON.stringify({ base: sha("something else"), ops: committed() })}\n`);
    expect(names(serialize(ws.use(file).session.doc))).not.toContain("Added");
    expect(existsSync(journal)).toBe(false);
  });
});

describe("history across a restart (M10 fix 5)", () => {
  /** A daemon that died: its workspace is dropped without closing, and a new one opens the same journal. */
  const restart = () => openWorkspace({ journalDir });

  test("rev continues, history is the same, revert and restore reach back past it", () => {
    const a = ws.use(file);
    for (let x = 1; x <= 5; x++) a.session.apply(tx([setX(x)]));
    const before = a.session.history();
    const b = restart().use(file);
    expect(b.session.rev).toBe(5);
    expect(b.session.history()).toEqual(before);
    expect(b.session.revert(me, 2)?.ok).toBe(true); // x was written again since: nothing to take back, but it is on the lane
    expect(b.session.restore(me, 1).ok).toBe(true);
    expect(b.session.doc.nodes.get("n_card" as Id)?.props.x).toBe(1);
    expect(b.session.undo(me)?.ok).toBe(true); // the restore
    expect(b.session.doc.nodes.get("n_card" as Id)?.props.x).toBe(5);
    // and once more, from the new daemon's own log
    const c = restart().use(file);
    expect(c.session.rev).toBe(b.session.rev);
    expect(c.session.history()).toEqual(b.session.history());
  });

  test("a transaction journalled but not saved when the daemon died is replayed into the history too", () => {
    const a = ws.use(file);
    for (let x = 1; x <= 3; x++) a.session.apply(tx([setX(x)]));
    const [saved, logged] = [disk(), readFileSync(historyPath(journalDir, file), "utf8")];
    a.session.apply(tx([setX(4)]));
    const before = a.session.history();
    // as if the daemon died after journalling rev 4 and before saving it: the file and the log are as rev 3 left them
    const { hash: _, ...event } = JSON.parse(
      readFileSync(historyPath(journalDir, file), "utf8").trim().split("\n").at(-1) as string,
    );
    writeFileSync(file, saved);
    writeFileSync(historyPath(journalDir, file), logged);
    writeFileSync(
      journalPath(journalDir, file),
      `${JSON.stringify({ base: sha(saved), ops: event.ops, event })}\n`,
    );
    const b = restart().use(file);
    expect(b.session.rev).toBe(4);
    expect(b.session.doc.nodes.get("n_card" as Id)?.props.x).toBe(4);
    expect(b.session.history()).toEqual(before);
    expect(b.session.undo(me)?.ok).toBe(true);
    expect(b.session.doc.nodes.get("n_card" as Id)?.props.x).toBe(3);
  });

  test("an edit while no daemon ran starts a new epoch above the old revisions; old base revs are stale", () => {
    const a = ws.use(file);
    for (let x = 1; x <= 3; x++) a.session.apply(tx([setX(x)]));
    writeFileSync(file, disk().replace('"x":3', '"x":30')); // git checkout, an editor, another tool
    const b = restart().use(file);
    expect(b.session.rev).toBe(4);
    expect(b.session.history()).toEqual([]);
    for (const base of [1, 2, 3]) expect(b.session.apply({ ...tx([addRect]), baseRev: base }).ok).toBe(false);
    // the epoch itself survives another restart before anything is committed
    expect(restart().use(file).session.rev).toBe(4);
  });

  // 1,200 commits are 1,200 saves, each synced to disk (save.ts): 21 s on the Windows runner, 0.2 s on Linux
  test("the log keeps the last 500 transactions and stays bounded", { timeout: 60_000 }, () => {
    const a = ws.use(file);
    for (let x = 1; x <= 1200; x++) a.session.apply(tx([setX(x)]));
    const lines = readFileSync(historyPath(journalDir, file), "utf8").trim().split("\n");
    expect(lines.length).toBeLessThanOrEqual(1000);
    const b = restart().use(file);
    expect(b.session.rev).toBe(1200);
    expect(b.session.history()).toHaveLength(500);
    expect(b.session.at(700)?.nodes.get("n_card" as Id)?.props.x).toBe(700);
  });

  // 33 saves of a document of 1 MiB, each synced to disk, and 65 MiB of log
  test("past 64 MiB the log keeps the newest transactions that fit in 32, and a restart goes on from them", {
    timeout: 60_000,
  }, () => {
    const a = ws.use(file);
    const content = (i: number) => String.fromCharCode(97 + (i % 26)).repeat(2 ** 20);
    for (let i = 1; i <= 33; i++)
      a.session.apply(tx([{ op: "set", id: "n_title" as Id, props: { content: content(i) } }]));
    const log = historyPath(journalDir, file);
    const lines = readFileSync(log, "utf8").trim().split("\n");
    expect(statSync(log).size).toBeLessThanOrEqual(32 * 2 ** 20);
    expect(JSON.parse(lines.at(-1) as string)).toMatchObject({ rev: 33 });
    const b = restart().use(file);
    expect(b.session.rev).toBe(33);
    expect(b.session.history()).toHaveLength(lines.length);
    expect(b.session.undo(me)?.ok).toBe(true);
    expect(b.session.doc.nodes.get("n_title" as Id)?.props.content).toBe(content(32));
  });
});

test("a history log that cannot be written does not fail a saved edit: it lands once and the caller hears ok", () => {
  const o = ws.use(file);
  mkdirSync(historyPath(journalDir, file)); // a directory where the log goes: every append fails
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    expect(o.session.apply({ ...tx([addRect]), key: "k1" })).toMatchObject({ ok: true, rev: 1 });
    expect(ws.takeUnsaved(file)).toBeUndefined();
    expect(names(disk()).filter((n) => n === "Added")).toHaveLength(1);
    expect(disk()).toBe(serialize(o.session.doc));
    expect(errors).toHaveBeenCalledWith(expect.stringMatching(/history/));
  } finally {
    errors.mockRestore();
  }
});

// chmod cannot make a folder unwritable on Windows, so the failure is not injected there
test.skipIf(process.platform === "win32")(
  "a conflict file that cannot be written does not throw out of the commit: the caller is told it is unsaved",
  () => {
    const o = ws.use(file);
    writeFileSync(file, `${disk()}\n`); // someone else changes the file
    chmodSync(root, 0o555);
    try {
      expect(o.session.apply(tx([addRect]))).toMatchObject({ ok: true, rev: 1 });
      expect(ws.takeUnsaved(file)).toMatch(/changed on disk.*EACCES/);
    } finally {
      chmodSync(root, 0o755);
    }
  },
);
