import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, type Id, type Op, openSession, parse, type ResolvedOp, serialize } from "@klein/core";
import { Refused, resolveInside } from "../src/sandbox.ts";
import { journalPath, openWorkspace, type Workspace } from "../src/workspace.ts";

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
  expect(readdirSync(journalDir)).toEqual([]);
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

describe("crash journal", () => {
  const sha = (text: string) => createHash("sha256").update(text).digest("hex");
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

  test("a journal for a file that has moved on is dropped", () => {
    const journal = journalPath(journalDir, file);
    ws.create(join(root, "other.klein"), "x");
    writeFileSync(journal, `${JSON.stringify({ base: sha("something else"), ops: committed() })}\n`);
    expect(names(serialize(ws.use(file).session.doc))).not.toContain("Added");
    expect(existsSync(journal)).toBe(false);
  });
});
