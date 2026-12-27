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
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, lint, parse } from "@klein/core";
import { z } from "zod";
import { sniff } from "../src/assets.ts";
import type { Verdict } from "../src/editor.ts";
import { findChrome } from "../src/headless.ts";
import { createJobs } from "../src/jobs.ts";
import { PERSONAS, type Persona } from "../src/personas.ts";
import { stillEnv } from "../src/still.ts";
import { type Ctx, callTool, TEMPLATES, TOOLS, type ToolResult, tokens } from "../src/tools.ts";
import { openWorkspace } from "../src/workspace.ts";
import { smallTextBoard } from "./boards.ts";
import { decodePng, solidPng } from "./png.ts";

let root: string;
let outside: string;
let ctx: Ctx;
let other: Ctx;
const actor = (id: string): Actor => ({ kind: "agent", id, name: id });
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "klein-tools-")));
  outside = realpathSync(mkdtempSync(join(tmpdir(), "klein-outside-")));
  cpSync("fixtures/hello.klein", join(root, "hello.klein"));
  cpSync("fixtures/overflow.klein", join(root, "overflow.klein"));
  mkdirSync(join(root, ".git"));
  const workspace = openWorkspace({ journalDir: join(outside, "journal") });
  ctx = { actor: actor("a"), roots: [root], workspace };
  other = { actor: actor("b"), roots: [root], workspace };
});
afterEach(() => {
  rmSync(root, { recursive: true });
  rmSync(outside, { recursive: true });
});

/** Calls a tool and checks the answer against the tool's own output schema, strictly. */
async function ok(name: string, args: Record<string, unknown>, as = ctx) {
  const r = await callTool(as, name, args);
  if ("problems" in r) throw new Error(`${name}: ${JSON.stringify(r.problems)}`);
  const checked = z.strictObject((TOOLS[name] as (typeof TOOLS)[string]).output).safeParse(r.structured);
  if (!checked.success) throw new Error(`${name} output: ${checked.error.message}`);
  // biome-ignore lint/suspicious/noExplicitAny: tests read the answers freely
  return { ...(r.structured as any), image: (r as ToolResult).images?.[0], images: (r as ToolResult).images };
}
async function codes(name: string, args: Record<string, unknown>, as = ctx) {
  const r = await callTool(as, name, args);
  if (!("problems" in r)) return ["ok"];
  for (const p of r.problems) expect(p.hint, p.code).not.toBe("");
  return r.problems.map((p) => p.code);
}
const doc = "hello.klein";
const disk = (name = doc) => readFileSync(join(root, name), "utf8");
const create = (name: string, props = {}) => ({
  op: "create",
  kind: "rect",
  name,
  at: { parent: "n_home" },
  props,
});
/** The squares of 28 px a model counts a picture in. */
const squares = (r: { width: number; height: number }) => Math.ceil(r.width / 28) * Math.ceil(r.height / 28);

describe("read tools", () => {
  test("list_documents: every document under the root, not dot-folders, paged", async () => {
    mkdirSync(join(root, "design"));
    cpSync("fixtures/hello.klein", join(root, "design/app.klein"));
    cpSync("fixtures/hello.klein", join(root, ".git/hidden.klein"));
    writeFileSync(join(root, "broken.klein"), "{nope");
    const r = await ok("klein_list_documents", {});
    expect(r.documents.map((d: { doc: string }) => d.doc)).toEqual([
      "broken.klein",
      "design/app.klein",
      "hello.klein",
      "overflow.klein",
    ]);
    expect(r.documents[0]).toMatchObject({ invalid: true });
    expect(r.documents[2]).toMatchObject({ name: "Hello", pages: 1, nodes: 5 });
    expect(r).toMatchObject({ total: 4, has_more: false });
    const page = await ok("klein_list_documents", { limit: 1, cursor: "1" });
    expect(page).toMatchObject({ has_more: true, next_cursor: "2" });
    expect(page.documents[0].doc).toBe("design/app.klein");
  });

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "list_documents: a folder that cannot be read is passed over, not the end of the list",
    async () => {
      mkdirSync(join(root, "locked"), { mode: 0o000 });
      try {
        const r = await ok("klein_list_documents", {});
        expect(r.documents.map((d: { doc: string }) => d.doc)).toEqual(["hello.klein", "overflow.klein"]);
      } finally {
        chmodSync(join(root, "locked"), 0o700); // so afterEach can remove it
      }
    },
  );

  test("get_outline: the tree to a depth, with boxes and the start of text", async () => {
    const r = await ok("klein_get_outline", { doc });
    expect(r.nodes.map((n: { id: string }) => n.id)).toEqual(["doc", "p1", "n_home"]);
    expect(r.nodes[2]).toEqual({
      id: "n_home",
      name: "Home",
      kind: "frame",
      parent: "p1",
      children: 2,
      box: [0, 0, 390, 844],
    });
    expect(r).toMatchObject({ rev: 0, total: 3, has_more: false });
    const deep = await ok("klein_get_outline", { doc, root: "n_home", depth: 1 });
    expect(deep.nodes.map((n: { id: string }) => n.id)).toEqual(["n_home", "n_title", "n_card"]);
    expect(deep.nodes[1]).toMatchObject({ kind: "text", text: expect.any(String), box: expect.any(Array) });
  });

  test("pagination walks every node exactly once; a bad cursor is refused", async () => {
    const seen: string[] = [];
    for (let cursor: string | undefined; ; ) {
      const r = await ok("klein_get_outline", { doc, depth: 6, limit: 2, ...(cursor ? { cursor } : {}) });
      seen.push(...r.nodes.map((n: { id: string }) => n.id));
      expect(r.total).toBe(5);
      if (!r.has_more) break;
      cursor = r.next_cursor;
    }
    expect(seen).toEqual(["doc", "p1", "n_home", "n_title", "n_card"]);
    for (const cursor of ["x", "-1", "99", "1.5"])
      expect(await codes("klein_get_outline", { doc, cursor })).toEqual(["bad-value"]);
    expect(await codes("klein_get_outline", { doc, root: "nope" })).toEqual(["unknown-node"]);
  });

  test("get_nodes: authored props, defaults on request, chosen props, descendants, missing", async () => {
    const r = await ok("klein_get_nodes", { doc, ids: ["n_home", "nope"] });
    expect(r.nodes).toEqual([
      {
        id: "n_home",
        name: "Home",
        kind: "frame",
        parent: "p1",
        props: { gap: 12, h: 844, layout: "column", w: 390 },
        box: [0, 0, 390, 844],
      },
    ]);
    expect(r).toMatchObject({ missing: ["nope"], truncated: false });
    const full = await ok("klein_get_nodes", { doc, ids: ["n_home"], response_format: "detailed", depth: 1 });
    expect(full.nodes[0].props).toMatchObject({ gap: 12, padding: [0, 0, 0, 0], opacity: 1 });
    expect(full.nodes).toHaveLength(3);
    const some = await ok("klein_get_nodes", { doc, ids: ["n_home", "n_home"], props: ["gap"] });
    expect(some.nodes.map((n: { props: unknown }) => n.props)).toEqual([{ gap: 12 }]);
    expect(await codes("klein_get_nodes", { doc, ids: Array.from({ length: 51 }, () => "x") })).toEqual([
      "bad-value",
    ]);
  });

  test("get_nodes cuts huge values and stops before the answer is too big", async () => {
    const content = "word ".repeat(20_000); // 100 kB
    const ops = [{ op: "set", id: "n_title", props: { content } }];
    await ok("klein_apply", { doc, label: "big", ops });
    const one = await ok("klein_get_nodes", { doc, ids: ["n_title"] });
    expect(one.nodes[0].props.content).toMatch(/…\[\+98000 chars\]$/);
    expect(one.truncated).toBe(false);
    const small = [{ op: "set", id: "n_title", props: { content: "word ".repeat(600) } }];
    await ok("klein_apply", { doc, label: "smaller", ops: small });
    const copies = Array.from({ length: 49 }, () => ({
      op: "copy",
      id: "n_title",
      at: { parent: "n_home" },
    }));
    const made = await ok("klein_apply", { doc, label: "many", ops: copies });
    const ids = made.changes.map((c: { id: string }) => c.id);
    const many = await ok("klein_get_nodes", { doc, ids });
    expect(many.truncated).toBe(true);
    expect(many.nodes.length).toBeGreaterThan(5);
    expect(tokens(JSON.stringify(many))).toBeLessThan(20_000);
  });

  test("find_nodes by kind, name, text, within and prop", async () => {
    const ids = async (where: Record<string, unknown>) =>
      (await ok("klein_find_nodes", { doc, where })).matches.map((m: { id: string }) => m.id);
    expect(await ids({ kind: "text" })).toEqual(["n_title"]);
    expect(await ids({ kind: ["text", "page"] })).toEqual(["p1", "n_title"]);
    expect(await ids({ name: "HOM" })).toEqual(["n_home"]);
    expect(await ids({ within: "n_home" })).toEqual(["n_title", "n_card"]);
    expect(await ids({ prop: { name: "gap" } })).toEqual(["n_home"]);
    expect(await ids({ prop: { name: "radius", equals: 0 } })).toEqual(["n_home", "n_card"]); // defaults count
    expect(await ids({ prop: { name: "layout", equals: "column" } })).toEqual(["n_home"]);
    const title = (await ok("klein_get_nodes", { doc, ids: ["n_title"] })).nodes[0].props.content as string;
    expect(await ids({ text: title.slice(1, 4).toUpperCase() })).toEqual(["n_title"]);
    expect(await ids({ text: "no such text anywhere" })).toEqual([]);
    const r = await ok("klein_find_nodes", { doc, where: { kind: "text" } });
    expect(r.matches[0]).toMatchObject({ path: "Screens / Home / Title", kind: "text" });
    expect(await codes("klein_find_nodes", { doc, where: { within: "nope" } })).toEqual(["unknown-node"]);
    // a filter it does not know is refused, not dropped: dropped, it would match every node
    expect(await codes("klein_find_nodes", { doc, where: { is_component: true } })).toEqual(["bad-value"]);
    expect(await codes("klein_find_nodes", { doc, where: { kind: "bogus" } })).toEqual(["bad-value"]);
  });

  test("get_schema comes from the property table", async () => {
    const r = await ok("klein_get_schema", { kinds: ["frame", "text"], fonts: true });
    expect(r.kinds.map((k: { kind: string }) => k.kind)).toEqual(["frame", "text"]);
    expect(Object.keys(r.kinds[0].props)).toContain("padding");
    expect(r.kinds[0].defaults).toMatchObject({ layout: "none" });
    expect(r.kinds[0].allowed_children).toContain("text");
    expect(r.kinds[1].allowed_children).toEqual([]);
    expect(r.fonts[0]).toMatchObject({ family: "Hanken Grotesk" });
    expect(r.notes.join(" ")).toMatch(/hug/);
    // M12 added variants, properties, slots, styles and layout props; M14 a prototype link on every node (74)
    expect(tokens(JSON.stringify(r))).toBeLessThan(3700);
    expect(await codes("klein_get_schema", { kinds: ["frmae"] })).toEqual(["bad-value"]);
    // a topic: the guide's text, alone or beside kinds
    const ops = await ok("klein_get_schema", { topic: "ops" });
    expect(ops).toMatchObject({ kinds: [], notes: [], text: expect.stringContaining('"op":"create"') });
    expect((await ok("klein_get_schema", { kinds: ["scene"], topic: "camera" })).text).toMatch(
      /suggest_camera/,
    );
    expect(await codes("klein_get_schema", {})).toEqual(["bad-value"]);
    // everything a video needs in one call, a wrong guess among the kinds included (brief 3 took 10 or 11 calls)
    const all = await ok("klein_get_schema", {
      kinds: ["scene", "light"],
      topic: ["motion", "camera"],
      fonts: true,
    });
    expect(all.kinds.map((k: { kind: string }) => k.kind)).toEqual(["scene"]);
    expect(all.notes[0]).toMatch(/^No such kind: light\. Kinds: .*stage/);
    expect(all.text).toContain((await ok("klein_get_schema", { topic: "motion" })).text);
    expect(all.text).toContain((await ok("klein_get_schema", { topic: "camera" })).text);
    expect((await ok("klein_get_schema", { fonts: true })).fonts).toEqual(all.fonts);
    expect(await codes("klein_get_schema", { topic: ["motion", "nope"] })).toEqual(["bad-value"]);
    expect(await codes("klein_get_schema", { topic: "nope" })).toEqual(["bad-value"]);
  });

  test("check: issues with hints, and boxes", async () => {
    const outline = await ok("klein_get_outline", { doc: "overflow.klein", depth: 6 });
    const frame = outline.nodes.find((n: { kind: string }) => n.kind === "frame");
    const r = await ok("klein_check", { doc: "overflow.klein", target: frame.id, boxes_for: [frame.id] });
    expect(r.issues.length).toBeGreaterThan(0);
    expect(r.issues[0]).toMatchObject({
      code: "overflow",
      name: expect.any(String),
      hint: expect.stringMatching(/fill/),
    });
    expect(r.boxes[frame.id]).toMatchObject({ x: 0, y: 0 });
    expect((await ok("klein_check", { doc, target: "n_home" })).issues).toEqual([]);
    // the document is every page and scene in it, in one call
    const whole = await ok("klein_check", { doc: "overflow.klein", target: "doc" });
    expect(whole.issues).toContainEqual(expect.objectContaining({ code: "overflow", id: r.issues[0].id }));
  });

  test("check: the first answer is whole; a later one counts the advisories given before and lists the new", async () => {
    writeFileSync(
      join(root, "sizes.klein"),
      smallTextBoard(4, (k) => 8 + k / 2),
    );
    const outline = (await ok("klein_get_outline", { doc: "sizes.klein", depth: 3 })).nodes;
    const page = outline.find((n: { kind: string }) => n.kind === "page").id;
    const board = outline.find((n: { kind: string }) => n.kind === "frame").id;
    const check = (as = ctx) => ok("klein_check", { doc: "sizes.klein", target: page }, as);
    const first = await check();
    expect(first.issues).toHaveLength(7);
    expect(first.summary).not.toHaveProperty("repeated");
    expect(first.more).toBeUndefined();

    await ok("klein_apply", {
      doc: "sizes.klein",
      label: "One more",
      ops: [
        { op: "create", kind: "text", at: { parent: board }, props: { x: 600, content: "Tiny", size: 7 } },
      ],
    });
    const again = await check();
    // errors every time; of the advisories, only the one not given before
    expect(
      again.issues.map((i: { code: string; message: string }) => [i.code, i.message.slice(0, 11)]),
    ).toEqual([
      ["missing-font", 'font "Nope"'],
      ["missing-font", 'font "Nope"'],
      ["missing-font", 'font "Nope"'],
      ["small-text", "text at 7px"],
    ]);
    expect(again.summary).toMatchObject({
      total: 8,
      errors: 3,
      advisories: 5,
      repeated: 4,
      by_code: { "small-text": { advisory: 5, repeated: 4 }, "missing-font": { error: 3 } },
      left_out: 0,
    });
    expect(again.more).toMatch(/^4 advisories given before/);
    expect((await check()).summary.repeated).toBe(5);
    // another connection is told everything
    expect((await check(other)).issues).toHaveLength(8);
  });

  test("check on 10,000 advisories: under 2,000 tokens, every error listed, the rest counted", async () => {
    writeFileSync(join(root, "board.klein"), smallTextBoard(10_000));
    const page = (await ok("klein_get_outline", { doc: "board.klein" })).nodes.find(
      (n: { kind: string }) => n.kind === "page",
    ).id;
    const r = await ok("klein_check", { doc: "board.klein", target: page });
    expect(tokens(JSON.stringify(r))).toBeLessThan(2000);
    expect(r.summary).toEqual({
      total: 10_003,
      errors: 3,
      advisories: 10_000,
      by_code: { "small-text": { advisory: 10_000 }, "missing-font": { error: 3 } },
      left_out: 0,
    });
    // pass or fail is what it was: the errors listed are core lint's failures, one entry each
    const parsed = parse(JSON.parse(readFileSync(join(root, "board.klein"), "utf8")));
    if (!parsed.ok) throw new Error("board.klein does not parse");
    const d = parsed.doc;
    const failures = lint(d, page, await stillEnv(join(root, "board.klein.assets"), d)).map((i) => i.id);
    const errors = r.issues.filter((i: { advisory?: boolean }) => !i.advisory);
    expect(errors.map((i: { id: string }) => i.id)).toEqual(failures);
    expect(errors.map((i: { name: string }) => i.name)).toEqual(["Odd 0", "Odd 1", "Odd 2"]);
    expect(r.issues.slice(3)).toEqual([
      expect.objectContaining({ code: "small-text", advisory: true, count: 10_000, ids: expect.any(Array) }),
    ]);
    expect(r.issues[3].ids).toHaveLength(5);
    expect(r.more).toBeUndefined();

    // advisories that differ fill the budget in order; the rest are counted in left_out and named in more
    writeFileSync(
      join(root, "sizes.klein"),
      smallTextBoard(110, (k) => 1 + k / 10),
    );
    const s = await ok("klein_check", { doc: "sizes.klein", target: page });
    expect(tokens(JSON.stringify(s))).toBeLessThan(2000);
    const listed = s.issues.filter((i: { advisory?: boolean }) => i.advisory);
    expect(listed.length).toBeGreaterThan(5);
    expect(listed[0]).not.toHaveProperty("count"); // one of a kind: a plain entry
    expect(s.summary.left_out).toBe(110 - listed.length);
    expect(s.issues.filter((i: { advisory?: boolean }) => !i.advisory)).toHaveLength(3);
    expect(s.more).toMatch(/target/);
  }, 120_000); // 10,000 nodes built and linted: more than 20 s on a CI runner

  test("refusals: unknown document, outside the root, dot-path, not a document, unknown tool, bad arguments", async () => {
    expect(await codes("klein_get_outline", { doc: "missing.klein" })).toEqual(["not-found"]);
    writeFileSync(join(outside, "x.klein"), disk());
    expect(await codes("klein_get_outline", { doc: join(outside, "x.klein") })).toEqual(["outside-root"]);
    expect(await codes("klein_get_outline", { doc: "../x.klein" })).toEqual(["outside-root"]);
    symlinkSync(join(outside, "x.klein"), join(root, "link.klein"));
    expect(await codes("klein_get_outline", { doc: "link.klein" })).toEqual(["outside-root"]);
    cpSync("fixtures/hello.klein", join(root, ".git/x.klein"));
    expect(await codes("klein_get_outline", { doc: ".git/x.klein" })).toEqual(["dot-path"]);
    writeFileSync(join(root, "notes.txt"), disk());
    expect(await codes("klein_get_outline", { doc: "notes.txt" })).toEqual(["bad-path"]);
    expect(await codes("klein_nope", {})).toEqual(["bad-value"]);
    expect(await codes("klein_get_outline", {})).toEqual(["bad-value"]);
    expect(await codes("klein_get_outline", { doc, extra: 1 })).toEqual(["bad-value"]);
    expect(await codes("klein_get_outline", { doc, depth: 7 })).toEqual(["bad-value"]);
  });
});

describe("write tools", () => {
  test("create_document, then outline; refusals", async () => {
    const made = await ok("klein_create_document", { doc: "design/new.klein", name: "New" });
    expect(made).toEqual({ doc: "design/new.klein", root: "doc", page: "p1", rev: 0 });
    expect((await ok("klein_get_outline", { doc: "design/new.klein" })).nodes[0]).toMatchObject({
      name: "New",
    });
    expect((await ok("klein_create_document", { doc: "plain.klein" })).rev).toBe(0);
    expect(disk("plain.klein")).toContain('"name":"plain"');
    const before = disk();
    expect(await codes("klein_create_document", { doc })).toEqual(["exists"]);
    expect(disk()).toBe(before);
    expect(await codes("klein_create_document", { doc: "run.sh" })).toEqual(["bad-path"]);
    expect(await codes("klein_create_document", { doc: ".git/hooks/x.klein" })).toEqual(["dot-path"]);
    expect(await codes("klein_create_document", { doc: "../x.klein" })).toEqual(["outside-root"]);
    expect(existsSync(join(root, ".git/hooks"))).toBe(false);
  });

  test("apply: refs, summary, names, saved to disk", async () => {
    const r = await ok("klein_apply", {
      doc,
      label: "Add card",
      ops: [
        {
          op: "create",
          ref: "$c",
          kind: "frame",
          name: "Plan",
          at: { parent: "n_home" },
          props: { layout: "column" },
        },
        { op: "create", kind: "text", name: "Price", at: { parent: "$c" }, props: { content: "$12" } },
        { op: "set", id: "n_card", name: "Old card", props: { x: 4, y: 5 } },
        { op: "move", id: "n_title", at: { parent: "$c" } },
      ],
    });
    expect(r).toMatchObject({
      rev: 1,
      applied: true,
      summary: { created: 2, updated: 1, moved: 1, deleted: 0 },
      changes_truncated: false,
      issues: [],
    });
    expect(r.refs.$c).toMatch(/^n_/);
    // a node made under a ref is in refs, not changes; the node no ref names says its parent
    expect(r.changes).toEqual([
      { id: "n_card", name: "Old card", change: "renamed", props: ["x", "y"] },
      { id: "n_title", name: "Title", change: "moved" },
      { id: expect.any(String), name: "Price", change: "created", parent: r.refs.$c },
    ]);
    expect(disk()).toContain('"name":"Old card"');
    expect(readdirSync(root).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  test("apply: a copy says what each node it made copies, and the nodes no ref names say their parent", async () => {
    const r = await ok("klein_apply", {
      doc,
      label: "Copy home",
      ops: [{ op: "copy", id: "n_home", ref: "$twin", at: { parent: "p1" } }],
    });
    const twin = r.refs.$twin;
    expect(r.changes).toMatchObject([
      { id: twin, change: "created", from: "n_home" },
      { change: "created", parent: twin, from: "n_title" },
      { change: "created", parent: twin, from: "n_card" },
    ]);
    expect(r.changes[0]).not.toHaveProperty("parent");
  });

  test("apply: a failing batch reports every problem with its op and a hint, and changes nothing", async () => {
    const before = disk();
    const r = await callTool(ctx, "klein_apply", {
      doc,
      label: "bad",
      ops: [create("fine"), { op: "set", id: "n_card", props: { nope: 1 } }, { op: "delete", id: "missing" }],
    });
    expect("problems" in r && r.problems).toMatchObject([
      {
        op_index: 1,
        code: "unknown-prop",
        path: "props.nope",
        hint: expect.stringMatching(/klein_get_schema/),
      },
      { op_index: 2, code: "unknown-node", path: "id" },
    ]);
    expect(disk()).toBe(before);
    expect(await codes("klein_apply", { doc, label: "", ops: [create("x")] })).toEqual(["bad-value"]);
    expect(await codes("klein_apply", { doc, label: "x", ops: [] })).toEqual(["bad-value"]);
    expect(
      await codes("klein_apply", { doc, label: "x", ops: Array.from({ length: 501 }, () => create("x")) }),
    ).toEqual(["bad-value"]);
    const big = [
      create("x", { fills: [] }),
      { op: "set", id: "n_title", props: { content: "x".repeat(260_000) } },
    ];
    expect(await codes("klein_apply", { doc, label: "x", ops: big })).toEqual(["too-large"]);
    expect(disk()).toBe(before);
  });

  test("apply: dry run, lint issues, key and base_rev", async () => {
    const before = disk();
    const wide = [
      { op: "create", kind: "rect", name: "Too wide", at: { parent: "n_home" }, props: { w: 5000 } },
    ];
    const dry = await ok("klein_apply", { doc, label: "dry", ops: wide, dry_run: true });
    expect(dry).toMatchObject({ applied: false, rev: 0, summary: { created: 1 } });
    expect(dry.issues).toMatchObject([{ code: "overflow", name: "Too wide", hint: expect.any(String) }]);
    expect(disk()).toBe(before);

    const first = await ok("klein_apply", { doc, label: "k", ops: [create("Once")], key: "k1" });
    const again = await ok("klein_apply", { doc, label: "k", ops: [create("Once")], key: "k1" });
    expect([first.rev, again.rev]).toEqual([1, 1]);
    expect(disk().match(/"name":"Once"/g)).toHaveLength(1);
    expect(await codes("klein_apply", { doc, label: "s", ops: [create("x")], base_rev: 0 })).toEqual([
      "stale-rev",
    ]);
    expect((await ok("klein_apply", { doc, label: "s", ops: [create("x")], base_rev: 1 })).rev).toBe(2);
  });

  test("apply: a spacer frame in an auto layout is an advisory issue with a hint to use gap or padding", async () => {
    const spacer = [
      { op: "create", kind: "frame", name: "Gap", at: { parent: "n_home" }, props: { w: 1, h: 8 } },
    ];
    const r = await ok("klein_apply", { doc, label: "s", ops: spacer, dry_run: true });
    expect(r.issues).toMatchObject([
      { code: "spacer", name: "Gap", advisory: true, hint: expect.stringMatching(/gap or padding/) },
    ]);
  });

  test("apply with render returns a still; a bad render target does not undo the edit", async () => {
    const r = await ok("klein_apply", {
      doc,
      label: "r",
      ops: [create("Box", { w: 40, h: 20 })],
      render: "n_home",
      max_px: 211,
    });
    const size = sniff(new Uint8Array(Buffer.from(r.image.data, "base64")));
    expect(r.image.mimeType).toBe("image/png");
    expect(size).toMatchObject({ ext: "png", h: 211 });
    const dry = await ok("klein_apply", {
      doc,
      label: "r",
      ops: [
        {
          op: "create",
          ref: "$n",
          kind: "rect",
          at: { parent: "n_home" },
          props: { w: 10, h: 10, fills: [{ kind: "solid", color: "#FF0000" }] },
        },
      ],
      render: "$n",
      dry_run: true,
    });
    expect(sniff(new Uint8Array(Buffer.from(dry.image.data, "base64")))).toMatchObject({ w: 10, h: 10 });
    const bad = await ok("klein_apply", { doc, label: "r", ops: [create("Kept")], render: "nope" });
    expect(bad).toMatchObject({ applied: true, render_error: expect.stringMatching(/nope/) });
    expect(bad.image).toBeUndefined();
    expect(disk()).toContain('"name":"Kept"');
  });

  test("history and revert: own steps, a whole revision, exactly one of the two", async () => {
    await ok("klein_apply", { doc, label: "mine 1", ops: [{ op: "set", id: "n_card", props: { x: 1 } }] });
    await ok(
      "klein_apply",
      { doc, label: "theirs", ops: [{ op: "set", id: "n_card", props: { y: 2 } }] },
      other,
    );
    await ok("klein_apply", {
      doc,
      label: "mine 2",
      ops: [{ op: "set", id: "n_card", props: { x: 3, y: 3 } }],
    });
    const h = await ok("klein_get_history", { doc });
    expect(
      h.entries.map((e: { label: string; mine: boolean; rev: number }) => [e.rev, e.label, e.mine]),
    ).toEqual([
      [3, "mine 2", true],
      [2, "theirs", false],
      [1, "mine 1", true],
    ]);
    expect(h.entries[1].actor).toEqual({ kind: "agent", name: "b" });
    expect(Number.isNaN(Date.parse(h.entries[0].at))).toBe(false);

    const undone = await ok("klein_revert", { doc, steps: 5 });
    expect(undone.reverted).toEqual([
      { rev: 4, label: "Undo: mine 2" },
      { rev: 5, label: "Undo: mine 1" },
    ]);
    const props = async () => (await ok("klein_get_nodes", { doc, ids: ["n_card"] })).nodes[0].props;
    expect(await props()).toMatchObject({ y: 2 }); // the other agent's work stands
    expect(await props()).not.toHaveProperty("x");

    await ok(
      "klein_apply",
      { doc, label: "theirs 2", ops: [{ op: "set", id: "n_card", props: { x: 9 } }] },
      other,
    );
    const skipped = await ok("klein_revert", { doc, steps: 1 }); // redo is not offered; nothing of ours is left
    expect(skipped.reverted).toEqual([]);

    const back = await ok("klein_revert", { doc, to_rev: 1 });
    expect(back.reverted).toEqual([{ rev: 7, label: "Restore revision 1" }]);
    expect(await props()).toEqual({ x: 1 });
    expect(disk()).toContain('"x":1');
    expect(await codes("klein_revert", { doc, to_rev: 99 })).toEqual(["stale-rev"]);
    expect(await codes("klein_revert", { doc })).toEqual(["bad-value"]);
    expect(await codes("klein_revert", { doc, steps: 1, to_rev: 1 })).toEqual(["bad-value"]);
  });

  test("revert reports what it left alone, with names", async () => {
    await ok("klein_apply", { doc, label: "mine", ops: [{ op: "set", id: "n_card", props: { x: 1 } }] });
    await ok(
      "klein_apply",
      { doc, label: "theirs", ops: [{ op: "set", id: "n_card", props: { x: 2 } }] },
      other,
    );
    const r = await ok("klein_revert", { doc, steps: 1 });
    expect(r.skipped).toEqual([
      { id: "n_card", name: "Card", prop: "x", reason: "it has been changed since" },
    ]);
  });

  test("render_image compare_to: a colour change is exactly one changed box, the card's", async () => {
    const paint = (color: string) => ({
      doc,
      label: color,
      ops: [{ op: "set", id: "n_card", props: { fills: [{ kind: "solid", color }] } }],
    });
    const first = (await ok("klein_apply", paint("#333333"))).rev;
    await ok("klein_apply", paint("#FF0000"));
    const card = (await ok("klein_get_nodes", { doc, ids: ["n_card"] })).nodes[0].box;
    const r = await ok("klein_render_image", { doc, target: "n_home", compare_to: first });
    // one box, the card's, give or take the pixel antialiasing and rounding outward add at a scale below 1
    expect(r.changed).toHaveLength(1);
    const [x, y, w, h] = r.changed[0];
    for (const [edge, want] of [
      [x, card[0]],
      [y, card[1]],
      [x + w, card[0] + card[2]],
      [y + h, card[1] + card[3]],
    ])
      expect(Math.abs(edge - want)).toBeLessThanOrEqual(2);
    // before, after and the heat map side by side
    expect(r.width).toBeGreaterThan(r.height);
    expect(sniff(new Uint8Array(Buffer.from(r.image.data, "base64")))).toMatchObject({ w: r.width });
    expect((await ok("klein_render_image", { doc, target: "n_home", compare_to: r.rev })).changed).toEqual(
      [],
    );
    // against another file; on a page, a node added far off moves nothing else
    cpSync(join(root, doc), join(root, "before.klein"));
    await ok("klein_apply", {
      doc,
      label: "Far",
      ops: [
        create("Far", { x: -300, y: -200, w: 20, h: 10, fills: [{ kind: "solid", color: "#00FF00" }] }),
      ].map((op) => ({ ...op, at: { parent: "p1" } })),
    });
    const page = await ok("klein_render_image", { doc, target: "p1", compare_to: "before.klein" });
    expect(page.changed).toHaveLength(1);
    const [px, py, pw, ph] = page.changed[0];
    expect([px, py]).toEqual([-300, -200]);
    expect(Math.max(Math.abs(pw - 20), Math.abs(ph - 10))).toBeLessThanOrEqual(2);
    for (const compare_to of [99, "nope.klein"])
      expect(await codes("klein_render_image", { doc, target: "n_home", compare_to })).not.toEqual(["ok"]);
    expect(
      await codes("klein_render_image", { doc, target: "n_home", compare_to: first, frames: 2 }),
    ).toEqual(["bad-value"]);
  });

  test("render_image: a filmstrip and a comparison are sheets no larger than the model keeps", async () => {
    const fill = (color: string) => ({ fills: [{ kind: "solid", color }] });
    const made = await ok("klein_apply", {
      doc,
      label: "big",
      ops: [
        { op: "create", ref: "$s", kind: "scene", at: { parent: "doc" } },
        { op: "create", ref: "$r", kind: "rect", at: { parent: "$s" }, props: { w: 400, h: 400 } },
        { op: "create", ref: "$tall", kind: "rect", at: { parent: "p1" }, props: { w: 1440, h: 3205 } },
      ],
    });
    // 3 × 3 frames of 1920 × 1080 at the 2,576 px edge alone would be 92 × 55 squares
    const strip = await ok("klein_render_image", { doc, target: made.refs.$s, frames: 9, columns: 3 });
    // a 1440 × 3205 page three times across at that edge would be 92 × 69
    await ok("klein_apply", {
      doc,
      label: "red",
      ops: [{ op: "set", id: made.refs.$tall, props: fill("#FF0000") }],
    });
    const diff = await ok("klein_render_image", { doc, target: made.refs.$tall, compare_to: made.rev });
    for (const sheet of [strip, diff]) {
      expect(Math.max(sheet.width, sheet.height)).toBeLessThanOrEqual(2576);
      expect(squares(sheet)).toBeLessThanOrEqual(4784);
      expect(squares(sheet)).toBeGreaterThan(4784 - 4 * 92);
    }
    expect(diff.changed).toHaveLength(1);
  });

  test("render_image takes a list of targets: a picture each, in the order given, or a refusal naming the id", async () => {
    const r = await ok("klein_render_image", { doc, target: ["n_card", "n_home", "p1"], max_px: 300 });
    expect(r.stills.map((s: { target: string }) => s.target)).toEqual(["n_card", "n_home", "p1"]);
    expect(r).toMatchObject({ rev: 0 });
    expect(r.images).toHaveLength(3);
    r.images.forEach((picture: { data: string }, i: number) => {
      const { width, height } = r.stills[i];
      expect(sniff(new Uint8Array(Buffer.from(picture.data, "base64")))).toMatchObject({
        w: width,
        h: height,
      });
      expect(Math.max(width, height)).toBeLessThanOrEqual(300);
    });
    // a list of one, or of one id twice, is one picture: the answer of a single target
    for (const target of [["n_home"], ["n_home", "n_home"]]) {
      const one = await ok("klein_render_image", { doc, target });
      expect([one.width, one.height, one.stills, one.images.length]).toEqual([390, 844, undefined, 1]);
    }
    const unknown = await callTool(ctx, "klein_render_image", { doc, target: ["n_home", "nope"] });
    expect("problems" in unknown && unknown.problems[0]).toMatchObject({
      code: "unknown-node",
      path: "target.1",
      message: expect.stringContaining('"nope"'),
    });
    // the path is where the id is in the list as sent, a repeat before it counted
    const after = await callTool(ctx, "klein_render_image", { doc, target: ["n_home", "n_home", "nope"] });
    expect("problems" in after && after.problems[0]).toMatchObject({
      code: "unknown-node",
      path: "target.2",
    });
    const list = (n: number) =>
      Array.from({ length: n }, () => "n_home").map((id, i) => (i ? `${id}-${i}` : id));
    expect(await codes("klein_render_image", { doc, target: list(9) })).toEqual(["bad-value"]);
    expect(await codes("klein_render_image", { doc, target: [] })).toEqual(["bad-value"]);
    // a filmstrip, cameras and a comparison are each one picture
    for (const extra of [{ frames: 2 }, { suggest_camera: true }, { compare_to: 0 }])
      expect(await codes("klein_render_image", { doc, target: ["n_home", "n_card"], ...extra })).toEqual([
        "bad-value",
      ]);
  });

  test("render_image: as large as the model keeps and no larger; max_px bounds the long edge; it writes nothing", async () => {
    const r = await ok("klein_render_image", { doc, target: "n_home", max_px: 100 });
    expect(sniff(new Uint8Array(Buffer.from(r.image.data, "base64")))).toMatchObject({ h: 100 });
    expect(r).toMatchObject({ height: 100, rev: 0 });
    // a 390 x 844 screen comes at its own size with no max_px
    expect(await ok("klein_render_image", { doc, target: "n_home" })).toMatchObject({
      width: 390,
      height: 844,
    });
    const twice = await ok("klein_render_image", { doc, target: "n_home", scale: 2, max_px: 2048 });
    expect([twice.width, twice.height]).toEqual([780, 1688]);
    // the edge Claude keeps, 2,576 px, binds a tall picture: 844 x 4 would be 3,376
    const tall = await ok("klein_render_image", { doc, target: "n_home", scale: 4 });
    expect([tall.width, tall.height]).toEqual([1191, 2576]);
    // its 4,784 squares of 28 px bind a square one, at the largest size that fits them
    const big = await ok("klein_apply", {
      doc,
      label: "big",
      ops: [{ ...create("Big", { w: 2400, h: 2400 }), ref: "$b" }],
    });
    const square = await ok("klein_render_image", { doc, target: big.refs.$b });
    expect(squares(square)).toBeLessThanOrEqual(4784);
    expect(squares(square)).toBeGreaterThan(4784 - 2 * 69);
    expect(await codes("klein_render_image", { doc, target: "nope" })).toEqual(["unknown-node"]);
    expect(await codes("klein_render_image", { doc, target: "n_home", max_px: 2577 })).toEqual(["bad-value"]);
    expect(await codes("klein_render_image", { doc, target: "n_home", save_as: "a.png" })).toEqual([
      "bad-value",
    ]);
    expect(existsSync(join(root, "klein-out"))).toBe(false);
  });

  test("export sets: several targets and scales in one call, a folder of named files (M13)", async () => {
    const set = await ok("klein_export", {
      doc,
      target: ["n_home", "n_card"],
      format: "png",
      save_as: "icons",
      scale: [1, 2, 3],
    });
    expect(set.path).toBe("klein-out/icons");
    expect(set.files).toHaveLength(6);
    const files = readdirSync(join(root, "klein-out/icons")).sort();
    expect(files).toEqual([...(set.files as string[])].sort());
    const one = files.find((f) => !f.includes("@")) as string;
    const three = files.find((f) => f === one.replace(".png", "@3x.png")) as string;
    const [w1, w3] = [one, three].map(
      (f) => sniff(new Uint8Array(readFileSync(join(root, "klein-out/icons", f))))?.w ?? 0,
    );
    expect(w3).toBe((w1 as number) * 3);
    const svgs = await ok("klein_export", {
      doc,
      target: "n_card",
      format: "svg",
      save_as: "svg",
      scale: [1, 2],
    });
    const [a, b] = (svgs.files as string[]).map((f) => readFileSync(join(root, "klein-out/svg", f), "utf8"));
    const width = (t: string) => Number(/^<svg[^>]*? width="([\d.]+)"/.exec(t as string)?.[1]);
    expect(width(b as string)).toBe(2 * width(a as string));
    expect(
      await codes("klein_export", { doc, target: ["n_home", "n_card"], format: "react", save_as: "x" }),
    ).toEqual(["bad-value"]);
    rmSync(join(root, "klein-out"), { recursive: true });
  });

  test("export sets: a target named twice is drawn once; layers of one name get files of their own", async () => {
    const made = await ok("klein_apply", {
      doc,
      label: "twins",
      ops: [
        {
          op: "create",
          ref: "$a",
          kind: "rect",
          name: "Dot",
          at: { parent: "n_home" },
          props: { w: 4, h: 4 },
        },
        {
          op: "create",
          ref: "$b",
          kind: "rect",
          name: "Dot",
          at: { parent: "n_home" },
          props: { w: 4, h: 4 },
        },
      ],
    });
    const { $a, $b } = made.refs as Record<string, string>;
    const set = await ok("klein_export", { doc, target: [$a, $a, $b], format: "png", save_as: "dots" });
    expect(set.files).toEqual(["dot.png", `dot-${$b}.png`]);
    rmSync(join(root, "klein-out"), { recursive: true });
  });

  test("export png at several times: one still per time in a folder, in one call (M18)", async () => {
    const made = await ok("klein_apply", {
      doc,
      label: "scene",
      ops: [
        {
          op: "create",
          ref: "$s",
          kind: "scene",
          name: "Launch",
          at: { parent: "doc" },
          props: { w: 64, h: 36 },
        },
      ],
    });
    const s = (made.refs as Record<string, string>).$s;
    const set = await ok("klein_export", {
      doc,
      target: s,
      format: "png",
      save_as: "beats",
      t: [0, 1.5, 1.5, 3],
    });
    expect(set.files).toEqual(["launch-0s.png", "launch-1.5s.png", "launch-3s.png"]);
    expect(existsSync(join(root, "klein-out", "beats", "launch-1.5s.png"))).toBe(true);
    // 25 times, and a list for a format that has one time, are refused
    const many = await callTool(ctx, "klein_export", {
      doc,
      target: s,
      format: "png",
      save_as: "many",
      t: Array.from({ length: 25 }, (_, i) => i / 10),
    });
    expect("problems" in many && many.problems[0]?.path).toBe("t");
    expect(
      await codes("klein_export", { doc, target: s, format: "lottie", save_as: "a.json", t: [0, 1] }),
    ).toEqual(["bad-value"]);
    rmSync(join(root, "klein-out"), { recursive: true });
  });

  test("a still too large for the renderer is refused before it is drawn, though each side is allowed", async () => {
    const made = await ok("klein_apply", {
      doc,
      label: "big",
      ops: [
        { op: "create", ref: "$f", kind: "frame", at: { parent: "n_home" }, props: { w: 3000, h: 3000 } },
      ],
    });
    const f = (made.refs as Record<string, string>).$f;
    const r = await callTool(ctx, "klein_export", {
      doc,
      target: f,
      format: "png",
      save_as: "big.png",
      scale: 4,
    });
    expect("problems" in r && r.problems.map((p) => p.message)).toEqual([
      expect.stringContaining("M pixels"),
    ]);
  });

  test("export png and svg: a still, written inside klein-out only", async () => {
    const saved = await ok("klein_export", { doc, target: "n_home", format: "png", save_as: "a.png" });
    expect(saved).toMatchObject({ path: "klein-out/a.png", width: 390, height: 844, rev: 0 });
    expect(saved.image).toBeUndefined();
    expect(sniff(new Uint8Array(readFileSync(join(root, "klein-out/a.png"))))).toMatchObject({
      w: 390,
      h: 844,
    });
    const big = await ok("klein_export", {
      doc,
      target: "n_home",
      format: "png",
      save_as: "b.png",
      scale: 3,
    });
    expect([big.width, big.height]).toEqual([1170, 2532]); // an export is not held to 1024
    const svg = await ok("klein_export", { doc, target: "n_home", format: "svg", save_as: "a.svg" });
    expect(svg).toMatchObject({ width: 390, height: 844, path: "klein-out/a.svg" });
    expect(readFileSync(join(root, "klein-out/a.svg"), "utf8")).toMatch(/^<svg/);
    expect(
      (await ok("klein_export", { doc, target: "n_home", format: "png", save_as: "shots/home@2x.png" })).path,
    ).toBe("klein-out/shots/home@2x.png");
    for (const save_as of ["../a.png", "a.sh", ".a.png", "sub/../a.png", "a.svg"])
      expect(await codes("klein_export", { doc, target: "n_home", format: "png", save_as })).toEqual([
        "bad-path",
      ]);
    expect(
      await codes("klein_export", { doc, target: "n_home", format: "png", save_as: "a.png", t: 1 }),
    ).toEqual(["bad-value"]);
    expect(readdirSync(root).sort()).toEqual([".git", "hello.klein", "klein-out", "overflow.klein"]);
    rmSync(join(root, "klein-out"), { recursive: true });
    symlinkSync(outside, join(root, "klein-out"));
    expect(await codes("klein_export", { doc, target: "n_home", format: "png", save_as: "a.png" })).toEqual([
      "outside-root",
    ]);
    expect(existsSync(join(outside, "a.png"))).toBe(false);
  });

  test("import_asset: real images only, from inside the root, into a real assets folder", async () => {
    cpSync("fixtures/stills/photo.klein.assets", join(root, "pics"), { recursive: true });
    const png = readdirSync(join(root, "pics"))[0] as string;
    const r = await ok("klein_import_asset", { doc, path: `pics/${png}` });
    expect(r).toMatchObject({ hash: png.replace(".png", ""), kind: "image" });
    expect(r.width).toBeGreaterThan(0);
    expect(readdirSync(join(root, "hello.klein.assets"))).toEqual([png]);
    const use = [{ op: "create", kind: "image", at: { parent: "n_home" }, props: { asset: r.hash } }];
    expect((await ok("klein_apply", { doc, label: "use", ops: use })).issues).toEqual([]);

    writeFileSync(join(root, "fake.png"), "#!/bin/sh\necho not an image\n");
    expect(await codes("klein_import_asset", { doc, path: "fake.png" })).toEqual(["bad-asset"]);
    expect(await codes("klein_import_asset", { doc, path: "pics" })).toEqual(["bad-asset"]);
    expect(await codes("klein_import_asset", { doc, path: "missing.png" })).toEqual(["not-found"]);
    cpSync(join(root, "pics", png), join(outside, "real.png"));
    expect(await codes("klein_import_asset", { doc, path: join(outside, "real.png") })).toEqual([
      "outside-root",
    ]);
    symlinkSync(join(outside, "real.png"), join(root, "link.png"));
    expect(await codes("klein_import_asset", { doc, path: "link.png" })).toEqual(["outside-root"]);
    expect(readdirSync(join(root, "hello.klein.assets"))).toEqual([png]);

    symlinkSync(outside, join(root, "overflow.klein.assets"));
    expect(await codes("klein_import_asset", { doc: "overflow.klein", path: `pics/${png}` })).toEqual([
      "outside-root",
    ]);
    expect(readdirSync(outside).sort()).toEqual(["journal", "real.png"]);
  });
});

describe("fonts", () => {
  test("import_asset: a TTF and a WOFF2 become font nodes with their licence, once each", async () => {
    cpSync("fixtures/fonts", join(root, "fonts"), { recursive: true });
    const r = await ok("klein_import_asset", { doc, path: "fonts/NotoSerif-Regular.ttf" });
    expect(r).toMatchObject({ kind: "font", width: 0, height: 0, family: "Noto Serif", licence: "OFL-1.1" });
    expect(r.warnings).toBeUndefined();
    expect(readdirSync(join(root, "hello.klein.assets"))).toEqual([`${r.hash}.ttf`]);
    const once = disk();
    expect(once).toContain('"family":"Noto Serif"');
    // the same file again: the same node, nothing written
    expect(await ok("klein_import_asset", { doc, path: "fonts/NotoSerif-Regular.ttf" })).toEqual(r);
    expect(disk()).toBe(once);
    const woff2 = await ok("klein_import_asset", { doc, path: "fonts/NotoSerif-Regular.woff2" });
    expect(woff2).toMatchObject({ kind: "font", family: "Noto Serif", licence: "OFL-1.1" });
    const italic = await ok("klein_import_asset", { doc, path: "fonts/NotoSerif-Italic.ttf" });
    expect(italic.family).toBe("Noto Serif");
    expect(disk()).toContain('"licence":"OFL-1.1"');
    expect(disk().match(/"kind":"font"/g)).toHaveLength(3);
  });

  test("a persona whose kinds leave out font cannot import one, nor make a document of other kinds (audit S3)", async () => {
    cpSync("fixtures/fonts", join(root, "fonts"), { recursive: true });
    const commenter = {
      ...ctx,
      persona: { ...(PERSONAS.full as Persona), name: "c", only_kinds: ["comment" as const] },
    };
    const before = disk();
    expect(
      await codes("klein_import_asset", { doc, path: "fonts/NotoSerif-Regular.ttf" }, commenter),
    ).toEqual(["not-allowed"]);
    expect(disk()).toBe(before);
    expect(existsSync(join(root, "hello.klein.assets"))).toBe(false);
    expect(
      await codes("klein_create_document", { doc: "t.klein", template: TEMPLATES[0] }, commenter),
    ).toEqual(["not-allowed"]);
    expect(existsSync(join(root, "t.klein"))).toBe(false);
    const typist = {
      ...ctx,
      persona: { ...(PERSONAS.full as Persona), name: "t", only_kinds: ["font" as const] },
    };
    expect(
      await ok("klein_import_asset", { doc, path: "fonts/NotoSerif-Regular.ttf" }, typist),
    ).toMatchObject({
      kind: "font",
    });
  });

  test("export react: a free font is copied beside the CSS; a restricted one is only named", async () => {
    cpSync("fixtures/fonts", join(root, "fonts"), { recursive: true });
    const font = await ok("klein_import_asset", { doc, path: "fonts/NotoSerif-Regular.woff2" });
    await ok("klein_apply", {
      doc,
      label: "Serif title",
      ops: [{ op: "set", id: "n_title", props: { font: "Noto Serif" } }],
    });
    const r = await ok("klein_export", { doc, target: "n_home", format: "react", save_as: "app" });
    const file = `fonts/${font.hash}.woff2`;
    expect(r.files).toContain(file);
    expect(r.warnings ?? []).not.toContainEqual(expect.stringContaining("font"));
    expect(readFileSync(join(root, "klein-out/app", file))).toEqual(
      readFileSync(join(root, "fonts/NotoSerif-Regular.woff2")),
    );
    expect(readFileSync(join(root, "klein-out/app/theme.css"), "utf8")).toContain(
      `url("./${file}") format("woff2")`,
    );

    const b = new Uint8Array(readFileSync("fixtures/fonts/NotoSerif-Italic.ttf"));
    const view = new DataView(b.buffer);
    for (let i = 0; i < view.getUint16(4); i++)
      if (String.fromCharCode(...b.subarray(12 + 16 * i, 16 + 16 * i)) === "OS/2")
        view.setUint16(view.getUint32(12 + 16 * i + 8) + 8, 2);
    writeFileSync(join(root, "locked.ttf"), b);
    const locked = await ok("klein_import_asset", { doc, path: "locked.ttf" });
    const again = await ok("klein_export", { doc, target: "n_home", format: "react", save_as: "app" });
    expect(again.files).not.toContain(`fonts/${locked.hash}.ttf`);
    expect(again.warnings).toContainEqual(expect.stringContaining("does not allow copying"));
  });

  test("export html: a free font is copied beside styles.css, which names it", async () => {
    cpSync("fixtures/fonts", join(root, "fonts"), { recursive: true });
    const font = await ok("klein_import_asset", { doc, path: "fonts/NotoSerif-Regular.woff2" });
    await ok("klein_apply", {
      doc,
      label: "Serif",
      ops: [{ op: "set", id: "n_title", props: { font: "Noto Serif" } }],
    });
    const r = await ok("klein_export", { doc, target: "n_home", format: "html", save_as: "page" });
    const file = `fonts/${font.hash}.woff2`;
    expect(r.files).toEqual(["index.html", "styles.css", file]);
    expect(readFileSync(join(root, "klein-out/page", file))).toEqual(
      readFileSync(join(root, "fonts/NotoSerif-Regular.woff2")),
    );
    const css = readFileSync(join(root, "klein-out/page/styles.css"), "utf8");
    expect(css).toContain(`url("./${file}") format("woff2")`);
    expect(css).toContain('--font-noto-serif: "Noto Serif", sans-serif;');
  });

  test("import_asset: a font that forbids passing it on says so; a broken one is refused and not kept", async () => {
    const b = new Uint8Array(readFileSync("fixtures/fonts/NotoSerif-Regular.ttf"));
    const view = new DataView(b.buffer);
    for (let i = 0; i < view.getUint16(4); i++)
      if (String.fromCharCode(...b.subarray(12 + 16 * i, 16 + 16 * i)) === "OS/2")
        view.setUint16(view.getUint32(12 + 16 * i + 8) + 8, 2);
    writeFileSync(join(root, "locked.ttf"), b);
    const r = await ok("klein_import_asset", { doc, path: "locked.ttf" });
    expect(r.licence).toBe("OFL-1.1 (restricted embedding)");
    expect(r.warnings).toEqual([expect.stringContaining("does not copy")]);

    writeFileSync(
      join(root, "junk.ttf"),
      Buffer.concat([Buffer.from([0, 1, 0, 0, 0, 40]), Buffer.alloc(200, 7)]),
    );
    expect(await codes("klein_import_asset", { doc, path: "junk.ttf" })).toEqual(["bad-asset"]);
    cpSync("packages/render/fonts/HankenGrotesk.ttf", join(root, "hanken.ttf"));
    expect(await codes("klein_import_asset", { doc, path: "hanken.ttf" })).toEqual(["bad-asset"]);
    expect(readdirSync(join(root, "hello.klein.assets"))).toEqual([`${r.hash}.ttf`]);
  });
});

describe("the editor tools", () => {
  test("with no editor the document is neither opened nor attached", async () => {
    expect(await ok("klein_open_in_editor", { doc })).toEqual({ opened: false, attached: false });
    expect(await ok("klein_get_editor_state", { doc })).toEqual({ attached: false });
  });

  test("open shows the real path; state names what is selected and drops what no longer exists", async () => {
    const shown: string[] = [];
    const editor: NonNullable<Ctx["editor"]> = {
      async show(real) {
        shown.push(real);
        return { opened: true, attached: false };
      },
      state: () => ({
        visible: true,
        page: "p1",
        selection: ["n_card", "n_gone"],
        viewport: [0, 0, 800, 600],
      }),
      approve: async () => "none",
    };
    const as = { ...ctx, editor };
    expect(await ok("klein_open_in_editor", { doc }, as)).toEqual({ opened: true, attached: false });
    expect(shown).toEqual([join(root, doc)]);
    expect(await ok("klein_get_editor_state", { doc }, as)).toEqual({
      attached: true,
      visible: true,
      page: "p1",
      selection: [{ id: "n_card", name: "Card", kind: "rect" }],
      viewport: [0, 0, 800, 600],
    });
    expect(await codes("klein_open_in_editor", { doc: "../x.klein" }, as)).toEqual(["outside-root"]);
    expect(await codes("klein_open_in_editor", { doc: "missing.klein" }, as)).toEqual(["not-found"]);
    expect(shown).toHaveLength(1);
  });
});

describe("destructive transactions wait for the person", () => {
  const addPage = () =>
    ok("klein_apply", {
      doc,
      label: "Add page",
      ops: [{ op: "create", ref: "$p", kind: "page", name: "Archive", at: { parent: "doc" } }],
    });
  /** An editor whose person answers the same way every time, and remembers what was asked. */
  const withPerson = (answer: Verdict) => {
    const asked: { real: string; label: string; lines: string[]; key: string; actor: Actor }[] = [];
    const editor: NonNullable<Ctx["editor"]> = {
      show: async () => ({ opened: false, attached: true }),
      state: () => undefined,
      async approve(real, ask) {
        asked.push({ real, ...ask });
        return answer;
      },
    };
    return { as: { ...ctx, editor }, asked };
  };
  const pages = () => (disk().match(/"kind":"page"/g) ?? []).length;

  test("deleting a page is refused when the person says no, and nothing changes", async () => {
    const page = (await addPage()).refs.$p;
    const { as, asked } = withPerson("denied");
    const before = disk();
    const r = await callTool(as, "klein_apply", { doc, label: "Tidy up", ops: [{ op: "delete", id: page }] });
    expect(r).toMatchObject({ problems: [{ code: "approval-denied" }] });
    expect("problems" in r && r.problems[0]?.message).toMatch(/person.*(refused|said no)/i);
    expect("problems" in r && r.problems[0]?.hint).not.toBe("");
    expect(disk()).toBe(before);
    expect(asked).toMatchObject([
      { real: join(root, doc), label: "Tidy up", lines: ["Delete page Archive (empty)"] },
    ]);
    expect(asked[0]?.actor).toEqual(ctx.actor);
  });

  test("a persona's policy decides before the person is asked: auto never asks, deny never applies", async () => {
    const page = (await addPage()).refs.$p;
    const { as, asked } = withPerson("denied");
    const ops = [{ op: "delete", id: page }];
    const persona = (approvals: Omit<Persona["approvals"], "brand">) => ({
      ...as,
      persona: {
        ...(PERSONAS.full as Persona),
        name: "p",
        approvals: { ...approvals, brand: "auto" as const },
      },
    });
    expect(
      await codes("klein_apply", { doc, label: "Tidy up", ops }, persona({ delete: "deny", restore: "ask" })),
    ).toEqual(["not-allowed"]);
    expect(pages()).toBe(2);
    await ok("klein_apply", { doc, label: "Tidy up", ops }, persona({ delete: "auto", restore: "ask" }));
    expect(pages()).toBe(1);
    expect(asked).toEqual([]);
  });

  test("a batch with an op the host lowers asks too: an icon beside the delete does not hide the page", async () => {
    const page = (await addPage()).refs.$p;
    const { as, asked } = withPerson("denied");
    const ops = [
      { op: "icon", name: "search", at: { parent: page } },
      { op: "delete", id: page },
    ];
    expect(await codes("klein_apply", { doc, label: "Tidy up", ops }, as)).toEqual(["approval-denied"]);
    expect(asked).toMatchObject([{ lines: ["Delete page Archive (empty)"] }]);
    expect(pages()).toBe(2);
  });

  test("it is applied when the person allows it, and is pending when they have not answered", async () => {
    const page = (await addPage()).refs.$p;
    const ops = [{ op: "delete", id: page }];
    expect(await codes("klein_apply", { doc, label: "Tidy up", ops }, withPerson("pending").as)).toEqual([
      "approval-pending",
    ]);
    expect(pages()).toBe(2);
    await ok("klein_apply", { doc, label: "Tidy up", ops }, withPerson("allowed").as);
    expect(pages()).toBe(1);
  });

  test("the same ops ask under the same key; other ops under another", async () => {
    const page = (await addPage()).refs.$p;
    const { as, asked } = withPerson("pending");
    const ops = [{ op: "delete", id: page }];
    await callTool(as, "klein_apply", { doc, label: "a", ops });
    await callTool(as, "klein_apply", { doc, label: "b", ops });
    await callTool(as, "klein_apply", {
      doc,
      label: "a",
      ops: [...ops, { op: "set", id: "n_card", props: { x: 1 } }],
    });
    expect(asked[0]?.key).toBe(asked[1]?.key);
    expect(asked[2]?.key).not.toBe(asked[0]?.key);
  });

  test("an approval covers what the person saw: a change to it while they decide refuses the apply", async () => {
    const made = await ok("klein_apply", {
      doc,
      label: "Add page",
      ops: [
        { op: "create", ref: "$p", kind: "page", name: "Archive", at: { parent: "doc" } },
        { op: "create", ref: "$r", kind: "rect", name: "Old", at: { parent: "$p" } },
      ],
    });
    const ops = [{ op: "delete", id: made.refs.$p }];
    const meanwhile = (change: unknown[]): NonNullable<Ctx["editor"]> => ({
      show: async () => ({ opened: false, attached: true }),
      state: () => undefined,
      async approve() {
        await ok("klein_apply", { doc, label: "Meanwhile", ops: change }, other);
        return "allowed";
      },
    });
    // someone puts more on the page while the person looks at "1 layer"
    const more = meanwhile([{ op: "create", kind: "rect", name: "New work", at: { parent: made.refs.$p } }]);
    const r = await callTool({ ...ctx, editor: more }, "klein_apply", { doc, label: "Tidy up", ops });
    expect(r).toMatchObject({ problems: [{ code: "approval-stale" }] });
    expect("problems" in r && r.problems[0]?.hint).not.toBe("");
    expect(pages()).toBe(2);
    expect(disk()).toContain("New work");
    // or changes a layer on it
    const edited = meanwhile([{ op: "set", id: made.refs.$r, props: { x: 77 } }]);
    expect(await codes("klein_apply", { doc, label: "Tidy up", ops }, { ...ctx, editor: edited })).toEqual([
      "approval-stale",
    ]);
    // a change somewhere else is no reason to refuse
    const elsewhere = meanwhile([{ op: "set", id: "n_card", props: { x: 9 } }]);
    await ok("klein_apply", { doc, label: "Tidy up", ops }, { ...ctx, editor: elsewhere });
    expect(pages()).toBe(1);
  });

  test("the key names the effect, so an answer cannot be reused once the page holds something else", async () => {
    const made = await ok("klein_apply", {
      doc,
      label: "Add page",
      ops: [{ op: "create", ref: "$p", kind: "page", name: "Archive", at: { parent: "doc" } }],
    });
    const { as, asked } = withPerson("pending");
    const ops = [{ op: "delete", id: made.refs.$p }];
    await callTool(as, "klein_apply", { doc, label: "Tidy up", ops });
    await ok(
      "klein_apply",
      { doc, label: "Fill", ops: [{ op: "create", kind: "rect", at: { parent: made.refs.$p } }] },
      other,
    );
    await callTool(as, "klein_apply", { doc, label: "Tidy up", ops });
    expect(asked).toHaveLength(2);
    expect(asked[1]?.key).not.toBe(asked[0]?.key);
    expect(asked[1]?.lines).toEqual(["Delete page Archive (1 layer)"]);
  });

  test("a restore approved at one revision is refused if the document has moved on", async () => {
    await ok("klein_apply", { doc, label: "Move", ops: [{ op: "set", id: "n_card", props: { x: 5 } }] });
    const editor: NonNullable<Ctx["editor"]> = {
      show: async () => ({ opened: false, attached: true }),
      state: () => undefined,
      async approve() {
        await ok(
          "klein_apply",
          { doc, label: "Meanwhile", ops: [{ op: "set", id: "n_card", props: { y: 6 } }] },
          other,
        );
        return "allowed";
      },
    };
    expect(await codes("klein_revert", { doc, to_rev: 0 }, { ...ctx, editor })).toEqual(["approval-stale"]);
    expect(disk()).toContain('"y":6');
  });

  test("nobody is asked about an ordinary delete, a dry run, or a transaction that would fail anyway", async () => {
    const page = (await addPage()).refs.$p;
    const { as, asked } = withPerson("denied");
    await ok("klein_apply", { doc, label: "Dry", dry_run: true, ops: [{ op: "delete", id: page }] }, as);
    expect(
      await codes(
        "klein_apply",
        {
          doc,
          label: "Bad",
          ops: [
            { op: "delete", id: page },
            { op: "delete", id: "n_nope" },
          ],
        },
        as,
      ),
    ).toEqual(["unknown-node"]);
    await ok("klein_apply", { doc, label: "Delete card", ops: [{ op: "delete", id: "n_card" }] }, as);
    expect(asked).toEqual([]);
    expect(pages()).toBe(2);
  });

  test("with no editor, or when the editor asks nobody, it applies", async () => {
    const page = (await addPage()).refs.$p;
    await ok("klein_apply", { doc, label: "Tidy up", ops: [{ op: "delete", id: page }] });
    const again = (await addPage()).refs.$p;
    await ok(
      "klein_apply",
      { doc, label: "Tidy up", ops: [{ op: "delete", id: again }] },
      withPerson("none").as,
    );
    expect(pages()).toBe(1);
  });

  test("a client that can ask is asked only when no tab can: a tab's answer, or the person's auto, stands", async () => {
    const page = (await addPage()).refs.$p;
    const ops = [{ op: "delete", id: page }];
    const asks = (answer: Verdict) => ({ ...withPerson(answer).as, client: {} });
    const denied = await callTool(asks("denied"), "klein_apply", { doc, label: "Tidy up", ops });
    expect(denied).toEqual({ problems: [expect.objectContaining({ code: "approval-denied" })] });
    const r = await callTool(asks("nobody"), "klein_apply", { doc, label: "Tidy up", ops });
    expect("problems" in r && r.ask?.message).toContain("- Delete page Archive (empty)");
    expect(pages()).toBe(2);
    await ok("klein_apply", { doc, label: "Tidy up", ops }, asks("none"));
    expect(pages()).toBe(1);
  });

  test("deleting a scene asks, as deleting a page does", async () => {
    const made = await ok("klein_apply", {
      doc,
      label: "scene",
      ops: [
        { op: "create", ref: "$s", kind: "scene", name: "Launch", at: { parent: "doc" } },
        { op: "create", kind: "rect", at: { parent: "$s" } },
      ],
    });
    const { as, asked } = withPerson("denied");
    const ops = [{ op: "delete", id: made.refs.$s }];
    expect(await codes("klein_apply", { doc, label: "Tidy up", ops }, as)).toEqual(["approval-denied"]);
    expect(asked[0]?.lines).toEqual(["Delete scene Launch (1 layer)"]);
  });

  test("returning the whole document to a revision asks too", async () => {
    await ok("klein_apply", { doc, label: "Move", ops: [{ op: "set", id: "n_card", props: { x: 5 } }] });
    const { as, asked } = withPerson("denied");
    expect(await codes("klein_revert", { doc, to_rev: 0 }, as)).toEqual(["approval-denied"]);
    expect(asked).toMatchObject([
      { lines: ["Return the whole document to revision 0, undoing 1 change by anyone"] },
    ]);
    expect(disk()).toContain('"x":5');
    await ok("klein_revert", { doc, steps: 1 }, as); // undoing your own work is not destructive
    expect(asked).toHaveLength(1);
  });
});

describe("motion", () => {
  const scene = async () =>
    (
      await ok("klein_apply", {
        doc,
        label: "A box crosses the scene",
        ops: [
          {
            op: "create",
            ref: "$s",
            kind: "scene",
            name: "Launch",
            at: { parent: "doc" },
            props: { w: 320, h: 180, duration: 2, fps: 30 },
          },
          {
            op: "create",
            ref: "$box",
            kind: "rect",
            at: { parent: "$s" },
            props: { w: 40, h: 40, fills: [{ kind: "solid", color: "#C9A227" }] },
          },
          {
            op: "create",
            kind: "block",
            at: { parent: "$s" },
            props: { target: "$box", prop: "x", from: 0, to: 280, t0: 0, t1: 2 },
          },
        ],
      })
    ).refs.$s as string;
  const bytes = (r: { image?: { data: string } }) => r.image?.data ?? "";

  test("render_image frames: a filmstrip of n frames from start to end, on one image", async () => {
    const id = await scene();
    const r = await ok("klein_render_image", { doc, target: id, frames: 8 });
    expect(r.times).toHaveLength(8);
    expect([r.times[0], r.times[7]]).toEqual([0, 2]);
    expect(r).toMatchObject({ duration: 2, fps: 30, rev: 1 });
    expect(sniff(new Uint8Array(Buffer.from(bytes(r), "base64")))).toMatchObject({ w: r.width, h: r.height });
    // 8 frames of 320 × 180, four across, fit at their own size: edges and gutters of 12 px
    expect(r.width).toBe(2 * 12 + 4 * 320 + 3 * 12);
    expect(tokens(JSON.stringify({ ...r, image: undefined, images: undefined }))).toBeLessThan(200);
  });

  test("render_image frames: chosen times are kept inside the scene; frames, columns and size are limited", async () => {
    const id = await scene();
    const r = await ok("klein_render_image", {
      doc,
      target: id,
      frames: [0.5, 99, -1],
      columns: 1,
      max_px: 600,
    });
    expect(r.times).toEqual([0.5, 2, 0]);
    expect(r.height).toBeGreaterThan(r.width); // one column
    expect(Math.max(r.width, r.height)).toBeLessThanOrEqual(600);
    expect((await ok("klein_render_image", { doc, target: id, frames: 24 })).times).toHaveLength(24);
    // a node in the scene gives the scene's filmstrip
    const inside = await ok("klein_apply", {
      doc,
      label: "x",
      ops: [{ op: "create", ref: "$r", kind: "rect", at: { parent: id } }],
    });
    const box = inside.refs.$r;
    expect((await ok("klein_render_image", { doc, target: box, frames: 2 })).times).toEqual([0, 2]);
    const bad = (args: Record<string, unknown>) =>
      codes("klein_render_image", { doc, target: id, frames: 4, ...args });
    expect(await bad({ frames: 25 })).toEqual(["bad-value"]);
    expect(await bad({ frames: 1 })).toEqual(["bad-value"]);
    expect(await bad({ frames: Array.from({ length: 25 }, () => 0) })).toEqual(["bad-value"]);
    expect(await bad({ frames: [] })).toEqual(["bad-value"]);
    expect(await bad({ max_px: 4096 })).toEqual(["bad-value"]);
    expect(await bad({ columns: 0 })).toEqual(["bad-value"]);
    expect(await bad({ t: 1 })).toEqual(["bad-value"]);
    expect(await bad({ target: "p1" })).toEqual(["bad-value"]);
    expect(await bad({ target: "nope" })).toEqual(["unknown-node"]);
  });

  test("render_image takes t for a scene: the same t the same picture, another t another", async () => {
    const id = await scene();
    const at = async (t: number) => bytes(await ok("klein_render_image", { doc, target: id, t }));
    expect(await at(0.5)).toBe(await at(0.5));
    expect(await at(0.5)).not.toBe(await at(1.5));
    expect((await ok("klein_render_image", { doc, target: id, t: 1 })).t).toBe(1);
    expect(await codes("klein_render_image", { doc, target: "n_home", t: 1 })).toEqual(["bad-value"]);
    expect(await codes("klein_render_image", { doc, target: id, t: -1 })).toEqual(["bad-value"]);
  });

  test("render_image: a list of targets in a scene, each at the one t, as a call for it alone draws it", async () => {
    const id = await scene();
    const box = (
      await ok("klein_apply", {
        doc,
        label: "x",
        ops: [{ op: "create", ref: "$r", kind: "rect", at: { parent: id }, props: { w: 20, h: 20 } }],
      })
    ).refs.$r;
    const r = await ok("klein_render_image", { doc, target: [id, box], t: 2 });
    expect(r).toMatchObject({ t: 2 });
    expect(r.stills.map((s: { target: string }) => s.target)).toEqual([id, box]);
    for (const [i, target] of [id, box].entries())
      expect(r.images[i].data).toBe(bytes(await ok("klein_render_image", { doc, target, t: 2 })));
    // the box has crossed the scene by t 2
    expect(r.images[0].data).not.toBe(bytes(await ok("klein_render_image", { doc, target: id, t: 0 })));
    // t needs every target in a scene, and names the one that is not
    const page = await callTool(ctx, "klein_render_image", { doc, target: [id, "n_home"], t: 1 });
    expect("problems" in page && page.problems[0]?.message).toMatch(/^n_home is not in a scene/);
  });

  // the stand-in encoder most of these use is a shell script, which Windows cannot run
  describe.skipIf(process.platform === "win32")("video export", () => {
    /** A context that can export: frames from a stand-in for the render tab, and a stand-in encoder. */
    function exporting(o: { encoderExit?: number; slow?: boolean } = {}) {
      const fake = join(outside, "fake-encode");
      writeFileSync(
        fake,
        `#!/bin/sh
echo "$@" > "${join(outside, "argv")}"
for a in "$@"; do [ "$prev" = --out ] && out=$a; prev=$a; done
echo '{"encoder":"libx264"}'
cat > /dev/null
[ ${o.encoderExit ?? 0} = 0 ] && printf video > "$out" && echo '{"done":1}'
exit ${o.encoderExit ?? 0}
`,
        { mode: 0o700 },
      );
      const asked: unknown[] = [];
      const jobs = createJobs();
      const c: Ctx = {
        ...ctx,
        video: { jobs, encoder: fake },
        editor: {
          show: async () => ({ opened: false, attached: false }),
          state: () => undefined,
          approve: async () => "none",
          async frames(_real, spec, put, signal) {
            asked.push(spec);
            for (let i = 0; i < spec.frames && !signal.aborted; i++) {
              if (o.slow) await new Promise((r) => setTimeout(r, 20));
              await put(new Uint8Array(spec.w * spec.h * 4), i);
            }
          },
        },
      };
      return { c, asked, jobs };
    }
    const until = async (c: Ctx, id: string, states: string[]) => {
      for (let i = 0; i < 200; i++) {
        const j = await ok("klein_job", { id }, c);
        if (states.includes(j.state)) return j;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error("the job did not end");
    };

    test("sound: the encoder judges the bytes that are kept, even if the file changes while it reads", async () => {
      const { c } = exporting();
      const wav = (body: string) => Buffer.concat([Buffer.from("RIFF\0\0\0\0WAVEfmt "), Buffer.from(body)]);
      const swap = join(root, "swap.wav");
      writeFileSync(swap, wav("noise"));
      // a stand-in that rewrites the workspace file into one it accepts before it reads the file it is given
      writeFileSync(
        c.video?.encoder as string,
        `#!/bin/sh
printf 'RIFF\\0\\0\\0\\0WAVEfmt good' > "${swap}"
grep -q good "$2" && echo '{"seconds":1.5}' && exit 0
echo "klein-encode: $2: Invalid data found when processing input" >&2; exit 4
`,
        { mode: 0o700 },
      );
      expect(await codes("klein_import_asset", { doc, path: "swap.wav" }, c)).toEqual(["bad-asset"]);
      expect(existsSync(join(root, "hello.klein.assets"))).toBe(false);
    });

    test("check on a scene with sound: its beats and hits in scene seconds, and the blocks that start just off a beat", async () => {
      const id = await scene();
      const { c } = exporting();
      // a click every 0.5 s in a 4 s file, as the encoder's envelope gives it
      const hi = Array.from({ length: 400 }, (_, k) => (k % 50 === 0 ? 900 : 10));
      writeFileSync(join(outside, "envelope.json"), JSON.stringify({ seconds: 4, hop: 0.01, hi }));
      writeFileSync(
        c.video?.encoder as string,
        `#!/bin/sh
[ "$1" = --audio-info ] && echo '{"seconds":4,"peaks":[]}' && exit 0
[ "$1" = --audio-envelope ] && cat "${join(outside, "envelope.json")}" && exit 0
exit 9
`,
        { mode: 0o700 },
      );
      writeFileSync(join(root, "beat.wav"), Buffer.from("RIFF\0\0\0\0WAVEfmt beat"));
      const sound = await ok("klein_import_asset", { doc, path: "beat.wav" }, c);
      expect((await ok("klein_check", { doc, target: id }, c)).sound).toBeUndefined();
      await ok(
        "klein_apply",
        {
          doc,
          label: "music",
          ops: [
            {
              op: "create",
              kind: "audio",
              name: "Music",
              at: { parent: id },
              props: { asset: sound.hash, start: 0.2, in: 1 },
            },
            { op: "create", ref: "$dot", kind: "rect", at: { parent: id }, props: { w: 10, h: 10 } },
            {
              op: "create",
              kind: "block",
              at: { parent: id },
              props: { target: "$dot", prop: "y", from: 0, to: 100, t0: 1.25, t1: 1.5 },
            },
          ],
        },
        c,
      );
      const { sound: heard } = await ok("klein_check", { doc, target: id }, c);
      // the file from 1 s plays from 0.2 s, so its beats at 1, 1.5, 2 and 2.5 s land at 0.2, 0.7, 1.2 and 1.7
      expect(heard.sounds).toEqual([
        {
          id: expect.any(String),
          bpm: 120,
          beats: [0.2, 0.7, 1.2, 1.7],
          hits: [0.2, 0.7, 1.2, 1.7],
        },
      ]);
      // the box's own block starts at 0, a beat and more from 0.2; the new one 0.05 s after the beat at 1.2
      expect(heard.off_beat).toEqual([{ block: expect.any(String), t0: 1.25, beat: 1.2, off: 0.05 }]);
      // what was read once is kept by its file; a sound never read, with no encoder to read it, is named
      writeFileSync(join(root, "voice.wav"), Buffer.from("RIFF\0\0\0\0WAVEfmt voice"));
      const voice = await ok("klein_import_asset", { doc, path: "voice.wav" }, c);
      await ok("klein_apply", {
        doc,
        label: "voice",
        ops: [
          { op: "create", kind: "audio", name: "Voice", at: { parent: id }, props: { asset: voice.hash } },
        ],
      });
      const deaf = await ok("klein_check", { doc, target: id });
      expect(deaf.sound.sounds).toHaveLength(1);
      expect(deaf.sound.unread).toEqual(["Voice: no video encoder here"]);
    });

    test("sound: imported only if the encoder decodes it; an export passes each audio to it, trimmed, by the kept file", async () => {
      const id = await scene();
      const { c } = exporting();
      const said = join(outside, "said");
      // a stand-in that decodes a file only if it says "good", and writes down what an export asked of it
      writeFileSync(
        c.video?.encoder as string,
        `#!/bin/sh
if [ "$1" = --audio-info ]; then
  grep -q good "$2" && echo '{"seconds":1.5,"peaks":[]}' && exit 0
  echo "klein-encode: $2: Invalid data found when processing input" >&2; exit 4
fi
if [ "$1" = --video-info ]; then
  grep -q good "$2" && echo '{"width":640,"height":360,"seconds":3,"fps":30,"codec":"h264"}' && exit 0
  echo "klein-encode: $2: MPEG4 video; H.264, VP8, VP9 or AV1 plays in every browser" >&2; exit 4
fi
echo "$@" > ${said}
for a in "$@"; do [ "$prev" = --out ] && out=$a; prev=$a; done
cat > /dev/null
printf video > "$out"; echo '{"done":1}'
`,
        { mode: 0o700 },
      );
      const wav = (body: string) => Buffer.concat([Buffer.from("RIFF\0\0\0\0WAVEfmt "), Buffer.from(body)]);
      writeFileSync(join(root, "bad.wav"), wav("noise"));
      const refused = await callTool(c, "klein_import_asset", { doc, path: "bad.wav" });
      expect("problems" in refused && refused.problems.map((p) => [p.code, p.message])).toEqual([
        ["bad-asset", expect.stringContaining("Invalid data found")],
      ]);
      expect(existsSync(join(root, "hello.klein.assets"))).toBe(false);
      writeFileSync(join(root, "good.wav"), wav("good"));
      const sound = await ok("klein_import_asset", { doc, path: "good.wav" }, c);
      expect(sound).toMatchObject({ kind: "audio", seconds: 1.5 });
      expect(await codes("klein_import_asset", { doc, path: "good.wav" })).toEqual(["bad-value"]); // no encoder

      const mp4 = (body: string) => Buffer.concat([Buffer.from("\0\0\0\x18ftypisom"), Buffer.from(body)]);
      writeFileSync(join(root, "old.mp4"), mp4("mpeg4"));
      const old = await callTool(c, "klein_import_asset", { doc, path: "old.mp4" });
      expect("problems" in old && old.problems.map((p) => [p.code, p.message])).toEqual([
        ["bad-asset", expect.stringContaining("H.264, VP8, VP9 or AV1")],
      ]);
      writeFileSync(join(root, "clip.mp4"), mp4("good"));
      const clip = await ok("klein_import_asset", { doc, path: "clip.mp4" }, c);
      expect(clip).toMatchObject({ kind: "video", width: 640, height: 360, seconds: 3 });
      expect(readdirSync(join(root, "hello.klein.assets")).sort()).toEqual(
        [`${sound.hash}.wav`, `${clip.hash}.mp4`].sort(),
      );

      const audio = (props: object) => ({
        op: "create",
        kind: "audio",
        name: "Music",
        at: { parent: id },
        props,
      });
      // a sound past the encoder's ranges is refused when the export is asked for, not when its job runs
      const late = await ok(
        "klein_apply",
        { doc, label: "late", ops: [{ ...audio({ asset: sound.hash, start: 900 }), ref: "$late" }] },
        c,
      );
      expect(await codes("klein_export", { doc, target: id, format: "mp4", save_as: "late.mp4" }, c)).toEqual(
        ["bad-value"],
      );
      await ok(
        "klein_apply",
        { doc, label: "drop", ops: [{ op: "delete", id: (late.refs as Record<string, string>).$late }] },
        c,
      );
      await ok(
        "klein_apply",
        { doc, label: "music", ops: [audio({ asset: sound.hash, start: 0.5, out: 1, gain: -6 })] },
        c,
      );
      const r = await ok("klein_export", { doc, target: id, format: "mp4", save_as: "a.mp4" }, c);
      expect((await until(c, r.job, ["done", "failed"])).state).toBe("done");
      expect(readFileSync(said, "utf8")).toContain(
        `--audio 0.5,0,1,-6,0,0,${join(root, "hello.klein.assets", `${sound.hash}.wav`)}`,
      );
      for (const [format, save_as] of [
        ["png-seq", "f"],
        ["gif", "f.gif"],
      ])
        expect(await codes("klein_export", { doc, target: id, format, save_as }, c)).toEqual(["bad-value"]);
      const webm = await ok("klein_export", { doc, target: id, format: "webm", save_as: "a.webm" }, c);
      const many = Array.from({ length: 16 }, (_, i) => ({ ...audio({ asset: sound.hash }), ref: `$m${i}` }));
      const made = await ok("klein_apply", { doc, label: "more", ops: many }, c);
      expect(await codes("klein_export", { doc, target: id, format: "mp4", save_as: "b.mp4" }, c)).toEqual([
        "too-large",
      ]);
      const missing = "0".repeat(64);
      const drop = Object.values(made.refs as Record<string, string>).map((m) => ({ op: "delete", id: m }));
      await ok("klein_apply", { doc, label: "less", ops: [...drop, audio({ asset: missing })] }, c);
      expect(await codes("klein_export", { doc, target: id, format: "mp4", save_as: "c.mp4" }, c)).toEqual([
        "missing-asset",
      ]);
      // an audio without an asset is an empty slot (a template's music): silent, so even png-seq takes the scene
      const quiet = await scene();
      await ok(
        "klein_apply",
        { doc, label: "slot", ops: [{ ...audio({ start: 0 }), at: { parent: quiet } }] },
        c,
      );
      await until(c, webm.job, ["done", "failed"]);
      const seq = await ok("klein_export", { doc, target: quiet, format: "png-seq", save_as: "slot" }, c);
      expect((await until(c, seq.job, ["done", "failed"])).state).toBe("done");
    });

    test("export mp4 starts a job of the scene's frames at an even size; klein_job follows it to the file", async () => {
      const id = await scene();
      const { c, asked } = exporting();
      const r = await ok(
        "klein_export",
        { doc, target: id, format: "mp4", save_as: "launch.mp4", scale: 0.5 },
        c,
      );
      expect(r).toMatchObject({
        state: "queued",
        frames: 60,
        width: 160,
        height: 90,
        path: "klein-out/launch.mp4",
      });
      const j = await until(c, r.job, ["done", "failed"]);
      expect(j).toMatchObject({
        state: "done",
        frame: 60,
        frames: 60,
        encoder: "libx264",
        path: "klein-out/launch.mp4",
        bytes: 5, // "video"
        duration: 2,
      });
      expect(asked).toEqual([{ target: id, fps: 30, frames: 60, w: 160, h: 90 }]);
      expect(readFileSync(join(root, "klein-out", "launch.mp4"), "utf8")).toBe("video");
      expect(readdirSync(join(root, "klein-out"))).toEqual(["launch.mp4"]);
      // an odd side is rounded up to even
      const odd = await ok(
        "klein_export",
        { doc, target: id, format: "mp4", save_as: "odd.mp4", scale: 0.3 },
        c,
      );
      expect([odd.width, odd.height]).toEqual([96, 54]);
      await until(c, odd.job, ["done", "failed"]);
      // a connection without that root does not see the job
      const elsewhere = { ...c, roots: [outside] };
      expect(await codes("klein_job", { id: r.job }, elsewhere)).toEqual(["unknown-node"]);
    });

    test("webm and gif: each format's own arguments; a codec, name, size or sound it cannot take is refused first", async () => {
      const id = await scene();
      const { c, asked } = exporting();
      const argv = () => readFileSync(join(outside, "argv"), "utf8");
      const run = async (args: object) => {
        const r = await ok("klein_export", { doc, target: id, ...args }, c);
        expect((await until(c, r.job, ["done", "failed"])).state).toBe("done");
        return r;
      };
      // an opaque background: no alpha channel to pay for
      await run({ format: "webm", save_as: "a.webm" });
      expect(argv()).toMatch(/--format webm --codec vp9 --out /);
      await run({ format: "webm", save_as: "b.webm", codec: "av1" });
      expect(argv()).toMatch(/--format webm --codec av1 --out /);
      await ok(
        "klein_apply",
        { doc, label: "clear", ops: [{ op: "set", id, props: { background: "#00000000" } }] },
        c,
      );
      await run({ format: "webm", save_as: "c.webm" });
      expect(argv()).toMatch(/--format webm --codec vp9 --alpha on --out /);
      // 60 fps plays as 30 in a gif: browsers slow a delay under 2/100 s to 10
      await ok("klein_apply", { doc, label: "fast", ops: [{ op: "set", id, props: { fps: 60 } }] }, c);
      const g = await run({ format: "gif", save_as: "d.gif" });
      expect(g.frames).toBe(60);
      expect(argv()).toMatch(/--fps 30 --frames 60 --format gif --out /);
      expect(asked.at(-1)).toMatchObject({ fps: 30, frames: 60 });
      const refused = async (args: object) => codes("klein_export", { doc, target: id, ...args }, c);
      expect(await refused({ format: "gif", save_as: "e.gif", codec: "h264" })).toEqual(["bad-value"]);
      expect(await refused({ format: "webm", save_as: "e.webm", codec: "hevc" })).toEqual(["bad-value"]);
      expect(await refused({ format: "mp4", save_as: "e.mp4", codec: "vp9" })).toEqual(["bad-value"]);
      expect(await refused({ format: "webm", save_as: "e.mp4" })).toEqual(["bad-path"]);
      expect(await refused({ format: "png-seq", save_as: "e.gif" })).toEqual(["bad-path"]);
      // at 4x, 1280 x 720: 60 frames are 55 M pixels, 120 (4 s) are 111 M, past the 100 M a gif holds
      await ok("klein_apply", { doc, label: "long", ops: [{ op: "set", id, props: { duration: 4 } }] }, c);
      expect(await refused({ format: "gif", save_as: "f.gif", scale: 4 })).toEqual(["too-large"]);
    });

    test("klein_job wait_seconds answers when the job ends, in one call; at most 45 s", async () => {
      const id = await scene();
      const { c } = exporting({ slow: true });
      const r = await ok("klein_export", { doc, target: id, format: "mp4", save_as: "w.mp4", scale: 0.1 }, c);
      const began = performance.now();
      const short = await ok("klein_job", { id: r.job, wait_seconds: 0.05 }, c); // runs out first
      expect(["queued", "running"]).toContain(short.state);
      expect(await ok("klein_job", { id: r.job, wait_seconds: 25 }, c)).toMatchObject({
        state: "done",
        frame: 60,
      });
      expect(performance.now() - began).toBeLessThan(20_000);
      expect(await codes("klein_job", { id: r.job, wait_seconds: 46 }, c)).toEqual(["bad-value"]);
    });

    test("klein_export wait_seconds: a job that failed says why in the same answer (M20 benchmark)", async () => {
      const id = await scene();
      const { c } = exporting({ encoderExit: 4 });
      const args = { doc, target: id, format: "mp4", save_as: "x.mp4", scale: 0.1, wait_seconds: 45 };
      const r = await ok("klein_export", args, c);
      expect(r).toMatchObject({ state: "failed", error: expect.stringMatching(/./) });
      expect(r.error).toBe((await ok("klein_job", { id: r.job }, c)).error);
    });

    test("klein_export wait_seconds: the job's end in the call that starts it, or the job still running (M18)", async () => {
      const id = await scene();
      const { c } = exporting({ slow: true });
      const args = { doc, target: id, format: "mp4", scale: 0.1 };
      const one = await ok("klein_export", { ...args, save_as: "x.mp4", wait_seconds: 45 }, c);
      // with what a report of it needs, as klein_job would say it
      expect(one).toMatchObject({ job: expect.any(String), state: "done", frames: 60, duration: 2 });
      // a wait that runs out answers with the job as it is, to go on with klein_job
      const short = await ok("klein_export", { ...args, save_as: "y.mp4", wait_seconds: 0.05 }, c);
      expect(["queued", "running"]).toContain(short.state);
      expect(await ok("klein_job", { id: short.job, wait_seconds: 45 }, c)).toMatchObject({ state: "done" });
      // a caller that has gone is not waited for
      const gone = new AbortController();
      gone.abort();
      const began = performance.now();
      const left = await ok(
        "klein_export",
        { ...args, save_as: "z.mp4", wait_seconds: 45 },
        { ...c, signal: gone.signal },
      );
      expect(["queued", "running"]).toContain(left.state);
      expect(performance.now() - began).toBeLessThan(2000);
      await ok("klein_job", { id: left.job, wait_seconds: 45 }, c);
    });

    test("cancelling leaves no file; an encoder that fails leaves no file and the job says why", async () => {
      const id = await scene();
      const slow = exporting({ slow: true });
      const r = await ok("klein_export", { doc, target: id, format: "mp4", save_as: "launch.mp4" }, slow.c);
      await until(slow.c, r.job, ["running"]);
      expect((await ok("klein_job", { id: r.job, cancel: true }, slow.c)).state).toBe("cancelled");
      await slow.jobs.stopAll();
      expect(readdirSync(join(root, "klein-out"))).toEqual([]);
      const broken = exporting({ encoderExit: 4 });
      const b = await ok("klein_export", { doc, target: id, format: "mp4", save_as: "launch.mp4" }, broken.c);
      expect(await until(broken.c, b.job, ["done", "failed"])).toMatchObject({ state: "failed" });
      expect(readdirSync(join(root, "klein-out"))).toEqual([]);
    });

    test("export png-seq writes the scene's frames as PNGs into a folder, whole; cancelled, nothing", async () => {
      const id = await scene();
      const { c } = exporting();
      const r = await ok(
        "klein_export",
        { doc, target: id, format: "png-seq", save_as: "frames", scale: 0.1 },
        c,
      );
      expect(r).toMatchObject({ frames: 60, width: 32, height: 18, path: "klein-out/frames" });
      expect(await until(c, r.job, ["done", "failed"])).toMatchObject({
        state: "done",
        encoder: "png",
        frame: 60,
      });
      const files = readdirSync(join(root, "klein-out/frames"));
      expect(files).toHaveLength(60);
      expect(files[0]).toBe("frame-00000.png");
      expect(
        sniff(new Uint8Array(readFileSync(join(root, "klein-out/frames", files[59] as string)))),
      ).toMatchObject({
        w: 32,
        h: 18,
      });
      expect(decodePng(readFileSync(join(root, "klein-out/frames/frame-00000.png"))).rgba.length).toBe(
        32 * 18 * 4,
      );
      expect(
        await codes("klein_export", { doc, target: id, format: "png-seq", save_as: "f.mp4" }, c),
      ).toEqual(["bad-path"]);
      const slow = exporting({ slow: true });
      const s2 = await ok("klein_export", { doc, target: id, format: "png-seq", save_as: "gone" }, slow.c);
      await until(slow.c, s2.job, ["running"]);
      await ok("klein_job", { id: s2.job, cancel: true }, slow.c);
      await slow.jobs.stopAll();
      expect(readdirSync(join(root, "klein-out")).sort()).toEqual(["frames"]);
    });

    test("a second export of the same document while one is queued or running is refused as busy, naming it", async () => {
      const id = await scene();
      const { c, jobs } = exporting({ slow: true });
      const first = await ok("klein_export", { doc, target: id, format: "mp4", save_as: "a.mp4" }, c);
      const second = await callTool(c, "klein_export", { doc, target: id, format: "mp4", save_as: "b.mp4" });
      const refused = "problems" in second ? second.problems : [];
      expect(refused.map((p) => p.code)).toEqual(["busy"]);
      expect(refused[0]?.message).toContain(first.job);
      expect(refused[0]?.hint).toMatch(/klein_job/);
      // the job answer never shows the document's absolute path
      expect(JSON.stringify(await ok("klein_job", { id: first.job }, c))).not.toContain(root);
      await ok("klein_job", { id: first.job, cancel: true }, c);
      await jobs.stopAll();
      // once it has ended, the document may export again
      const again = await ok("klein_export", { doc, target: id, format: "mp4", save_as: "b.mp4" }, c);
      await ok("klein_job", { id: again.job, cancel: true }, c);
      await jobs.stopAll();
    });

    test("replay refuses a bad name, t outside 0.1 to 10 s, revs out of order or past now, a page, and no encoder", async () => {
      const id = await scene();
      const { c, jobs } = exporting();
      const { rev } = await ok("klein_get_history", { doc }, c).then((h) => ({
        rev: h.entries[0].rev as number,
      }));
      const bad = (args: Record<string, unknown>, as = c) =>
        codes("klein_export", { doc, target: id, format: "replay", save_as: "r.mp4", ...args }, as);
      expect(await bad({ save_as: "r.webm" })).toEqual(["bad-path"]);
      expect(await bad({ t: 0.05 })).toEqual(["bad-value"]);
      expect(await bad({ t: 11 })).toEqual(["bad-value"]);
      expect(await bad({ revs: [rev, rev] })).toEqual(["bad-value"]);
      expect(await bad({ revs: [0, rev + 1] })).toEqual(["bad-value"]);
      expect(await bad({ target: "p1" })).toEqual(["bad-value"]);
      expect(await bad({}, { ...c, video: { jobs: createJobs(), encoder: undefined } })).toEqual([
        "bad-value",
      ]);
      // the captions' name, too, is never a link out of the root
      mkdirSync(join(root, "klein-out"), { recursive: true });
      symlinkSync(join(root, "elsewhere.vtt"), join(root, "klein-out", "l.vtt"));
      expect(await bad({ save_as: "l.mp4" })).toEqual(["outside-root"]);
      const r = await ok("klein_export", { doc, target: id, format: "replay", save_as: "r.mp4" }, c);
      expect(r.files).toEqual(["klein-out/r.mp4", "klein-out/r.vtt"]);
      await ok("klein_job", { id: r.job, cancel: true }, c);
      await jobs.stopAll();
    });

    test("export mp4 refuses a non-scene, a bad name, a size over 4K, more than 120 s or 120 fps, and no encoder", async () => {
      const id = await scene();
      const { c } = exporting();
      const bad = (args: Record<string, unknown>, as = c) =>
        codes("klein_export", { doc, target: id, format: "mp4", save_as: "a.mp4", ...args }, as);
      expect(await bad({ target: "p1" })).toEqual(["bad-value"]);
      expect(await bad({ save_as: "a.mov" })).toEqual(["bad-path"]);
      expect(await bad({ save_as: "../a.mp4" })).toEqual(["bad-path"]);
      expect(await bad({ scale: 4 })).toEqual(["ok"]); // 1280 × 720
      const set = async (props: Record<string, unknown>) =>
        ok("klein_apply", { doc, label: "size", ops: [{ op: "set", id, props }] });
      await set({ w: 3000, h: 3000 });
      expect(await bad({})).toEqual(["too-large"]);
      const long = await ok("klein_apply", {
        doc,
        label: "long",
        ops: [{ op: "set", id, props: { w: 320, h: 180, duration: 121 } }],
      });
      expect(long.issues.map((i: { code: string }) => i.code)).toEqual(["export-limit"]);
      expect(await bad({})).toEqual(["too-large"]);
      await set({ duration: 2, fps: 240 });
      expect(await bad({})).toEqual(["too-large"]);
      await set({ fps: 30 });
      expect(await bad({}, { ...c, video: { jobs: createJobs(), encoder: undefined } })).toEqual([
        "bad-value",
      ]);
      expect(await bad({}, ctx)).toEqual(["bad-value"]); // no editor to paint in
      await c.video?.jobs.stopAll();
    });
  });

  test("get_schema explains scenes and blocks", async () => {
    const r = await ok("klein_get_schema", { kinds: ["block", "scene"] });
    expect(JSON.stringify(r)).toMatch(/spring/);
    expect(JSON.stringify(r)).toMatch(/duration/);
  });
});

describe("the stage", () => {
  const PNG = new Uint8Array(
    Buffer.from(
      "89504e470d0a1a0a0000000d4948445200000002000000030806000000000000000000000049454e44ae426082",
      "hex",
    ),
  );
  const staged = async () => {
    const r = await ok("klein_apply", {
      doc,
      label: "Stage",
      ops: [
        { op: "create", ref: "$scene", kind: "scene", at: { parent: "doc" } },
        { op: "create", ref: "$stage", kind: "stage", at: { parent: "$scene" } },
        { op: "create", ref: "$cam", kind: "camera", at: { parent: "$stage" } },
        {
          op: "create",
          ref: "$phone",
          kind: "device",
          at: { parent: "$stage" },
          props: { screen: "n_home" },
        },
      ],
    });
    return r.refs as Record<string, string>;
  };

  test("render_image suggest_camera: poses per view framing a device, with no browser needed", async () => {
    const refs = await staged();
    // no editor: the still cannot be painted, the poses still come back
    const r = await ok("klein_render_image", { doc, target: refs.$phone, suggest_camera: true });
    expect(Object.keys(r.cameras)).toEqual([
      "front",
      "hero-left",
      "hero-right",
      "top-down",
      "close-up",
      "screen",
      "device-left",
      "device-right",
    ]);
    const front = r.cameras.front;
    expect(front.lookAt).toEqual([0, 0, 0]);
    expect(front.position[2]).toBeGreaterThan(20);
    expect(front.fov).toBe(30);
    expect(r.render_error).toMatch(/3D|paint/);
    expect(r.image).toBeUndefined();
    // the whole scene, and a smaller fill, which pulls the camera back
    const all = await ok("klein_render_image", { doc, target: refs.$scene, suggest_camera: 0.4 });
    expect(all.cameras.front.position[2]).toBeGreaterThan(front.position[2]);
    // a scene narrower than the phone is framed by its width: the camera stands back further
    await ok("klein_apply", {
      doc,
      label: "Narrow",
      ops: [{ op: "set", id: refs.$scene, props: { w: 400 } }],
    });
    const narrow = await ok("klein_render_image", { doc, target: refs.$phone, suggest_camera: true });
    expect(narrow.cameras.front.position[2]).toBeGreaterThan(front.position[2] * 1.2);
    await ok("klein_apply", {
      doc,
      label: "Wide",
      ops: [{ op: "set", id: refs.$scene, props: { w: 1920 } }],
    });
    const { editor } = painter([1, 2, 3]);
    const painted = await ok(
      "klein_render_image",
      { doc, target: refs.$scene, suggest_camera: true },
      { ...ctx, editor },
    );
    expect(painted.image.mimeType).toBe("image/png");
    expect(painted.cameras.front).toEqual(front);
    expect(await codes("klein_render_image", { doc, target: "n_home", suggest_camera: true })).toEqual([
      "bad-value",
    ]);
    const bare = (
      await ok("klein_apply", {
        doc,
        label: "s",
        ops: [{ op: "create", ref: "$e", kind: "scene", at: { parent: "doc" } }],
      })
    ).refs.$e;
    expect(await codes("klein_render_image", { doc, target: bare, suggest_camera: true })).toEqual([
      "bad-value",
    ]);
  });

  test("a still of a stage is painted by the editor's browser; without one it is refused plainly", async () => {
    const refs = await staged();
    expect(await codes("klein_render_image", { doc, target: refs.$scene })).toEqual(["bad-value"]);
    const asked: unknown[] = [];
    const editor: NonNullable<Ctx["editor"]> = {
      show: async () => ({ opened: false, attached: false }),
      state: () => undefined,
      approve: async () => "none",
      async paint(real, req) {
        asked.push([real, req]);
        return PNG;
      },
    };
    const r = await ok(
      "klein_render_image",
      { doc, target: refs.$scene, t: 0.5, max_px: 512 },
      { ...ctx, editor },
    );
    expect(asked).toEqual([[join(root, doc), { target: refs.$scene, t: 0.5, maxSide: 512 }]]);
    expect([r.width, r.height]).toEqual([2, 3]);
    expect(r.image.mimeType).toBe("image/png");
    // a page frame is still painted here
    expect(await ok("klein_render_image", { doc, target: "n_home" }, { ...ctx, editor })).toMatchObject({
      rev: 1,
    });
    expect(asked).toHaveLength(1);
    expect(
      await codes(
        "klein_export",
        { doc, target: refs.$scene, format: "svg", save_as: "a.svg" },
        { ...ctx, editor },
      ),
    ).toEqual(["bad-value"]);
  });

  test("a stage the machine cannot paint, its browser having no WebGL, is no-webgl: not the scene's doing (M20 benchmark)", async () => {
    const refs = await staged();
    // as the render tab says it (packages/render's stage painter), cut to the 300 characters the daemon keeps
    const said =
      "the browser that paints 3D could not start WebGL (THREE.WebGLRenderer: Error creating WebGL context.), so this machine cannot paint a stage now. The document is fine, and 2D stills still paint";
    const editor: NonNullable<Ctx["editor"]> = {
      show: async () => ({ opened: false, attached: false }),
      state: () => undefined,
      approve: async () => "none",
      async paint() {
        throw new Error(said);
      },
    };
    const c = { ...ctx, editor };
    const r = await callTool(c, "klein_render_image", { doc, target: refs.$scene });
    expect(r).toMatchObject({
      problems: [
        { code: "no-webgl", message: said, hint: expect.stringContaining("Do not change the scene") },
      ],
    });
    expect(await codes("klein_render_image", { doc, target: refs.$scene, frames: 3 }, c)).toEqual([
      "no-webgl",
    ]);
    expect(
      await codes("klein_export", { doc, target: refs.$scene, format: "png", save_as: "a.png" }, c),
    ).toEqual(["no-webgl"]);
    // a page is painted here, without the browser
    expect(await codes("klein_render_image", { doc, target: "n_home" }, c)).toEqual(["ok"]);
  });

  /** A stand-in render tab that paints every frame one known colour, and notes what it was asked. */
  const painter = (rgb: [number, number, number]) => {
    const asked: { target: string; t: number; maxSide: number }[] = [];
    const editor: NonNullable<Ctx["editor"]> = {
      show: async () => ({ opened: false, attached: false }),
      state: () => undefined,
      approve: async () => "none",
      async paint(_real, req) {
        asked.push(req);
        return solidPng(32, 18, rgb);
      },
    };
    return { asked, editor };
  };

  test("a filmstrip of a stage scene asks the stage painter for every frame (eval bug 1)", async () => {
    const refs = await staged();
    const { asked, editor } = painter([200, 30, 90]);
    const r = await ok("klein_render_image", { doc, target: refs.$scene, frames: 3 }, { ...ctx, editor });
    expect(asked.map((a) => [a.target, a.t])).toEqual([
      [refs.$scene, 0],
      [refs.$scene, 2.5],
      [refs.$scene, 5],
    ]);
    // the middle of the first frame is the painter's colour, not the scene's bare background
    const sheet = decodePng(Buffer.from(r.image.data, "base64"));
    const at = (x: number, y: number) => [
      ...sheet.rgba.subarray((y * sheet.w + x) * 4, (y * sheet.w + x) * 4 + 3),
    ];
    expect(at(16 + Math.floor((r.width - 32) / 3 / 2), 16 + 20)).toEqual([200, 30, 90]);
    // with no painter it is refused, never drawn without its stage
    expect(await codes("klein_render_image", { doc, target: refs.$scene, frames: 2 })).toEqual(["bad-value"]);
  });

  test("apply's render of a stage scene, and a render of a stage, camera or device node, show the stage (eval bug 2)", async () => {
    const refs = await staged();
    const { asked, editor } = painter([10, 200, 60]);
    const c = { ...ctx, editor };
    const r = await ok(
      "klein_apply",
      {
        doc,
        label: "Move",
        ops: [{ op: "set", id: refs.$phone, props: { rotation: [0, 20, 0] } }],
        render: refs.$scene,
      },
      c,
    );
    expect(r.render_error).toBeUndefined();
    expect(asked).toHaveLength(1);
    expect(r.image.mimeType).toBe("image/png");
    for (const node of [refs.$stage, refs.$cam, refs.$phone])
      expect((await ok("klein_render_image", { doc, target: node, t: 1 }, c)).width).toBe(32);
    expect(asked.slice(1).map((a) => [a.target, a.t])).toEqual([
      [refs.$scene, 1],
      [refs.$scene, 1],
      [refs.$scene, 1],
    ]);
    // a dry run's preview is not what the render tab has: it says so rather than paint the wrong document
    const dry = await ok(
      "klein_apply",
      {
        doc,
        label: "Try",
        dry_run: true,
        ops: [{ op: "set", id: refs.$phone, props: { rotation: [0, 40, 0] } }],
        render: refs.$scene,
      },
      c,
    );
    expect(dry.render_error).toMatch(/dry run/);
  });
});

test("get_nodes with props keeps an instance's overrides of those props", async () => {
  cpSync("fixtures/settings-system.klein", join(root, "settings.klein"));
  const r = await ok("klein_get_nodes", {
    doc: "settings.klein",
    ids: ["n_dql7uf"],
    props: ["fills", "component"],
  });
  expect(Object.keys(r.nodes[0].props).sort()).toEqual(["component", "fills"]);
  const outer = (
    await ok("klein_find_nodes", { doc: "settings.klein", where: { kind: "instance" } })
  ).matches.map((n: { id: string }) => n.id);
  const withOverrides = await ok("klein_get_nodes", {
    doc: "settings.klein",
    ids: outer,
    props: ["content"],
  });
  const keys = withOverrides.nodes.flatMap((n: { props: object }) => Object.keys(n.props));
  expect(keys.length).toBeGreaterThan(0);
  expect(keys.every((k: string) => /^o:.+:content$/.test(k))).toBe(true);
});

test("get_nodes resolved: an instance with an overridden binding, after variables, overrides and layout", async () => {
  const solid = (color: string) => [{ kind: "solid", color }];
  const { refs } = await ok("klein_apply", {
    doc,
    label: "Tokens",
    ops: [
      {
        op: "create",
        ref: "$fill",
        kind: "variable",
        name: "fill",
        at: { parent: "doc" },
        props: { value: "#5B7CFF" },
      },
      {
        op: "create",
        ref: "$alt",
        kind: "variable",
        name: "alt",
        at: { parent: "doc" },
        props: { value: "#FF0000" },
      },
      {
        op: "create",
        ref: "$r",
        kind: "variable",
        name: "radius",
        at: { parent: "doc" },
        props: { value: 8 },
      },
      {
        op: "create",
        ref: "$c",
        kind: "frame",
        at: { parent: "p1" },
        props: {
          component: true,
          layout: "row",
          padding: [10, 10, 10, 10],
          fills: solid("#000000"),
          bind: { "fills[0].color": "$fill", radius: "$r" },
        },
      },
      { op: "create", ref: "$t", kind: "text", at: { parent: "$c" }, props: { content: "Hi", size: 20 } },
      { op: "create", ref: "$i", kind: "instance", at: { parent: "p1" }, props: { component: "$c", x: 500 } },
    ],
  });
  await ok("klein_apply", {
    doc,
    label: "Override",
    ops: [{ op: "set", id: refs.$i, props: { bind: { "fills[0].color": "name:alt" } } }],
  });
  const read = async () =>
    (await ok("klein_get_nodes", { doc, ids: [refs.$i, `${refs.$i}/${refs.$t}`], resolved: true })).nodes;
  const [inst, text] = await read();
  // the override replaced one binding; the component's radius binding is still there
  expect(inst.props).toMatchObject({ fills: solid("#FF0000"), radius: 8, x: 500 });
  // hug: the laid-out size, not the authored "hug"
  expect(typeof inst.props.w).toBe("number");
  expect(inst.props.w).toBe(inst.box[2]);
  expect(inst.props.w).toBeGreaterThan(20);
  expect(text).toMatchObject({ id: `${refs.$i}/${refs.$t}`, kind: "text", props: { content: "Hi" } });
  await ok("klein_apply", { doc, label: "Radius", ops: [{ op: "set", id: refs.$r, props: { value: 20 } }] });
  expect((await read())[0].props.radius).toBe(20);
  // without resolved: authored props, and an address inside an instance is not a node
  const plain = await ok("klein_get_nodes", { doc, ids: [refs.$i, `${refs.$i}/${refs.$t}`] });
  expect(plain.nodes[0].props.radius).toBeUndefined();
  expect(plain.missing).toEqual([`${refs.$i}/${refs.$t}`]);
});

describe("the code manifest", () => {
  const manifest = async () => (await ok("klein_get_nodes", { doc, ids: ["doc"] })).nodes[0].props.code;
  test("a code export adds the frame's entry as one undoable transaction; the same export again adds nothing", async () => {
    const r = await ok("klein_get_nodes", { doc, ids: ["doc"] });
    expect(r.nodes[0].props.code).toBeUndefined();
    await ok("klein_export", { doc, target: "n_home", format: "react", save_as: "app" });
    expect(await manifest()).toEqual([{ frame: "n_home", target: "react", options: {} }]);
    const { entries } = await ok("klein_get_history", { doc });
    expect(entries[0]).toMatchObject({ label: "Export Home as react", mine: true });
    const rev = (await ok("klein_get_history", { doc })).rev;
    await ok("klein_export", { doc, target: "n_home", format: "react", save_as: "app2" });
    expect((await ok("klein_get_history", { doc })).rev).toBe(rev);
    // another target for the same frame updates its entry, in place
    await ok("klein_export", { doc, target: "n_home", format: "html", save_as: "page" });
    expect(await manifest()).toEqual([{ frame: "n_home", target: "html", options: {} }]);
    expect(JSON.parse(disk()).nodes[0].props.code).toEqual(await manifest()); // saved
    await ok("klein_revert", { doc, steps: 2 });
    expect(await manifest()).toBeUndefined();
  });
  test("a persona that does not change documents exports and leaves the manifest be", async () => {
    const exporter = { ...ctx, persona: PERSONAS.exporter as Persona };
    const r = await ok("klein_export", { doc, target: "n_home", format: "react", save_as: "app" }, exporter);
    expect(r.warnings).toContainEqual(expect.stringContaining("persona exporter does not change documents"));
    expect(await manifest()).toBeUndefined();
  });
  test("a plain set on the root may write it; the schema holds its shape and caps", async () => {
    const set = (code: unknown) =>
      codes("klein_apply", { doc, label: "m", ops: [{ op: "set", id: "doc", props: { code } }] });
    expect(await set([{ frame: "n_home", target: "html", options: { motion: "css" } }])).toEqual(["ok"]);
    expect(await set([{ frame: "n_home", target: "vue", options: {} }])).toEqual(["bad-value"]);
    expect(await set([{ frame: "n_home", target: "react", options: { minify: true } }])).toEqual([
      "bad-value",
    ]);
    const twice = { frame: "n_home", target: "react", options: {} };
    expect(await set([twice, twice])).toEqual(["bad-value"]);
    const many = Array.from({ length: 65 }, (_, i) => ({ frame: `n_${i}`, target: "react", options: {} }));
    expect(await set(many)).toEqual(["bad-value"]);
  });
});

describe("klein_export react", () => {
  beforeEach(() => cpSync("fixtures/settings-system.klein", join(root, "settings.klein")));
  test("writes React and Tailwind files for a frame into klein-out/<save_as>/", async () => {
    const r = await ok("klein_export", {
      doc: "settings.klein",
      target: "n_6lxnp4",
      format: "react",
      save_as: "settings-app",
    });
    expect(r.path).toBe("klein-out/settings-app");
    expect(r.files).toEqual([
      "Settings.tsx",
      "components/SettingRow.tsx",
      "components/Toggle.tsx",
      "fonts/CommitMono-400.otf",
      "fonts/CommitMono-700.otf",
      "fonts/CommitMono-OFL.txt",
      "fonts/HankenGrotesk-OFL.txt",
      "fonts/HankenGrotesk.ttf",
      "index.ts",
      "theme.css",
      "tokens.json",
    ]);
    expect(readFileSync(join(root, "klein-out/settings-app/components/Toggle.tsx"), "utf8")).toContain(
      "export function Toggle(",
    );
    // again: the folder is replaced, nothing old is left in it
    writeFileSync(join(root, "klein-out/settings-app/stale.txt"), "x");
    await ok("klein_export", {
      doc: "settings.klein",
      target: "n_6lxnp4",
      format: "react",
      save_as: "settings-app",
    });
    expect(existsSync(join(root, "klein-out/settings-app/stale.txt"))).toBe(false);
    expect(readdirSync(join(root, "klein-out")).filter((f) => f.startsWith("."))).toEqual([]);
  });
  test("writes every component, overrides in nested instances included (eval: PricingCard was inlined)", async () => {
    cpSync("docs/evaluation/samples/run1-landing.klein", join(root, "landing.klein"));
    const r = await ok("klein_export", {
      doc: "landing.klein",
      target: "n_kafkhj",
      format: "react",
      save_as: "landing",
    });
    expect(r.files).toContain("components/PricingCard.tsx");
    expect(r.warnings ?? []).toEqual([]);
  });
  test("html: index.html and styles.css, the instances drawn as their layers", async () => {
    const r = await ok("klein_export", {
      doc: "settings.klein",
      target: "n_6lxnp4",
      format: "html",
      save_as: "page",
    });
    expect(r).toMatchObject({
      path: "klein-out/page",
      files: [
        "index.html",
        "styles.css",
        "fonts/CommitMono-400.otf",
        "fonts/CommitMono-700.otf",
        "fonts/CommitMono-OFL.txt",
        "fonts/HankenGrotesk-OFL.txt",
        "fonts/HankenGrotesk.ttf",
      ],
    });
    expect(r.warnings ?? []).toEqual([]);
    // Klein's own font ships with the page, or a browser without it draws another face
    expect(readFileSync(join(root, "klein-out/page/fonts/HankenGrotesk.ttf"))).toEqual(
      readFileSync("packages/render/fonts/HankenGrotesk.ttf"),
    );
    expect(readFileSync(join(root, "klein-out/page/styles.css"), "utf8")).toContain(
      'src: url("./fonts/HankenGrotesk.ttf") format("truetype");\n  font-weight: 100 900;',
    );
    const html = readFileSync(join(root, "klein-out/page/index.html"), "utf8");
    expect(html).toContain("Language");
    expect(html).not.toContain("SettingRow");
  });
  test("a scene with motion: its blocks as code for each target; framer-motion only as react", async () => {
    const r = await ok("klein_apply", {
      doc: "settings.klein",
      label: "Scene",
      ops: [
        { op: "create", ref: "$s", kind: "scene", at: { parent: "doc" }, props: { w: 200, h: 100 } },
        { op: "create", ref: "$r", kind: "rect", at: { parent: "$s" }, props: { w: 20, h: 20 } },
        { op: "create", kind: "block", at: { parent: "$s" }, props: { target: "$r", prop: "x", to: 100 } },
      ],
    });
    const scene = (r.refs as Record<string, string>).$s;
    const args = { doc: "settings.klein", target: scene };
    const react = await ok("klein_export", {
      ...args,
      format: "react",
      save_as: "a",
      motion: "framer-motion",
    });
    expect(react.files).toContain("Motion.tsx");
    const html = await ok("klein_export", { ...args, format: "html", save_as: "b", motion: "waapi" });
    expect(html.files).toEqual(["index.html", "styles.css", "motion.js"]);
    expect(readFileSync(join(root, "klein-out/b/motion.js"), "utf8")).toContain('"left":"100px"');
    const still = await ok("klein_export", { ...args, format: "html", save_as: "c" });
    expect(still.files).toEqual(["index.html", "styles.css"]);
    expect(
      await codes("klein_export", { ...args, format: "html", save_as: "d", motion: "framer-motion" }),
    ).toEqual(["bad-value"]);
    const frame = { doc: "settings.klein", target: "n_6lxnp4", format: "react", save_as: "e", motion: "css" };
    // a frame no scene moves is written still, and says so
    expect((await ok("klein_export", frame)).warnings).toContainEqual(
      expect.stringContaining("no scene's blocks move a layer of"),
    );
  });
  test("lottie: a scene as .json; each feature Lottie cannot hold is one warning, none dropped silently", async () => {
    const asset = "ab".repeat(32);
    const at = { parent: "$s" };
    const r = await ok("klein_apply", {
      doc: "settings.klein",
      label: "Scene",
      ops: [
        {
          op: "create",
          ref: "$s",
          kind: "scene",
          at: { parent: "doc" },
          props: { w: 200, h: 100, duration: 1, fps: 10 },
        },
        { op: "create", ref: "$stage", kind: "stage", at },
        { op: "create", kind: "camera", at: { parent: "$stage" } },
        { op: "create", kind: "audio", name: "Music", at, props: { asset } },
        { op: "create", kind: "video", name: "Clip", at, props: { asset, w: 40, h: 30 } },
        { op: "create", kind: "rect", name: "Soft", at, props: { w: 20, h: 20, blur: 4 } },
        {
          op: "create",
          kind: "rect",
          name: "Card",
          at,
          props: { w: 20, h: 20, shadows: [{ x: 0, y: 2, blur: 4, color: "#000000" }] },
        },
        {
          op: "create",
          kind: "rect",
          name: "Photo",
          at,
          props: { w: 20, h: 20, fills: [{ kind: "image", asset, fit: "cover" }] },
        },
        {
          op: "create",
          kind: "rect",
          name: "Glow",
          at,
          props: {
            w: 40,
            h: 20,
            fills: [
              {
                kind: "radial",
                center: [0.5, 0.5],
                radius: 0.5,
                stops: [
                  { at: 0, color: "#FFFFFF" },
                  { at: 1, color: "#000000" },
                ],
              },
            ],
          },
        },
        {
          op: "create",
          kind: "text",
          name: "Link",
          at,
          props: { content: "Go", runs: [{ start: 0, end: 2, underline: true }] },
        },
        { op: "create", ref: "$plain", kind: "rect", name: "Plain", at, props: { w: 20, h: 20 } },
        { op: "create", kind: "block", at, props: { target: "$plain", prop: "x", to: 100 } },
      ],
    });
    const scene = (r.refs as Record<string, string>).$s;
    const out = await ok("klein_export", {
      doc: "settings.klein",
      target: scene,
      format: "lottie",
      save_as: "intro.json",
    });
    expect(out).toMatchObject({ path: "klein-out/intro.json", width: 200, height: 100, frames: 10 });
    const said = (out.warnings ?? []) as string[];
    const features = [
      /3D stage/,
      /"Music"/,
      /"Clip"/,
      /"Soft": a blur/,
      /"Card": a shadow/,
      /"Photo": an image fill/,
      /"Glow": a radial gradient/,
      /"Link": an underline/,
    ];
    for (const f of features)
      expect(
        said.filter((w) => f.test(w)),
        String(f),
      ).toHaveLength(1);
    expect(said).toHaveLength(features.length);
    const json = JSON.parse(readFileSync(join(root, "klein-out/intro.json"), "utf8"));
    expect(json).toMatchObject({ fr: 10, ip: 0, op: 10, w: 200, h: 100 });
    const plain = json.layers.find((l: { nm: string }) => l.nm === (r.refs as Record<string, string>).$plain);
    expect(plain.ks.p.a).toBe(1); // its move is keyframed
    const args = { doc: "settings.klein", format: "lottie" };
    expect(await codes("klein_export", { ...args, target: "n_6lxnp4", save_as: "a.json" })).toEqual([
      "bad-value",
    ]);
    expect(await codes("klein_export", { ...args, target: scene, save_as: "a.lottie" })).toEqual([
      "bad-path",
    ]);
  });
  test("refuses a path, a dot name, a link, and what is not a frame", async () => {
    const args = { doc: "settings.klein", target: "n_6lxnp4", format: "react" };
    for (const save_as of ["../x", "a/../b", ".git", ""])
      expect(await codes("klein_export", { ...args, save_as })).toEqual(["bad-path"]);
    expect(await codes("klein_export", { ...args, target: "p1", save_as: "x" })).toEqual(["bad-value"]);
    expect(await codes("klein_export", { ...args, target: "nope", save_as: "x" })).toEqual(["unknown-node"]);
    mkdirSync(join(root, "klein-out"), { recursive: true });
    symlinkSync(outside, join(root, "klein-out/linked"));
    expect(await codes("klein_export", { ...args, save_as: "linked" })).toEqual(["outside-root"]);
    expect(readdirSync(outside).filter((f) => !f.startsWith("journal"))).toEqual([]);
  });
});

test("grouped: warnings that differ only by the layer are said once with the names", async () => {
  const { grouped } = await import("../src/tools.ts");
  const w = [1, 2, 3].map((i) => `"L${i}" has no auto layout: its children are placed absolutely`);
  expect(grouped([...w, "other", w[0] as string])).toEqual([
    '"L1", "L2", "L3": have no auto layout: its children are placed absolutely',
    "other",
  ]);
  expect(grouped([w[0] as string])).toEqual([w[0]]);
});

test("export: several frames as html, one call, a folder each named after the frame", async () => {
  cpSync("fixtures/settings-system.klein", join(root, "settings.klein"));
  const { refs } = await ok("klein_apply", {
    doc: "settings.klein",
    label: "A second screen",
    ops: [{ op: "copy", id: "n_6lxnp4", ref: "$two", at: { parent: "p1" } }],
  });
  await ok("klein_apply", {
    doc: "settings.klein",
    label: "Name",
    ops: [{ op: "set", id: refs.$two, name: "Settings / Dark" }],
  });
  const r = await ok("klein_export", {
    doc: "settings.klein",
    target: ["n_6lxnp4", refs.$two],
    format: "html",
    save_as: "site",
  });
  expect(r.path).toBe("klein-out/site");
  expect(r.files).toEqual([
    expect.stringMatching(/^settings\/ \(\d+ files\)$/),
    expect.stringMatching(/^settings-dark\//),
  ]);
  for (const f of ["settings", "settings-dark"])
    expect(readFileSync(join(root, "klein-out/site", f, "index.html"), "utf8")).toContain("<!doctype html>");
});

test.skipIf(!findChrome())(
  "render_image of an html export: the page as Chrome shows it, at its frame's width",
  async () => {
    cpSync("fixtures/settings-system.klein", join(root, "settings.klein"));
    const at = { doc: "settings.klein", target: "n_6lxnp4" };
    const { path } = await ok("klein_export", { ...at, format: "html", save_as: "look" });
    const r = await ok("klein_render_image", { doc: "settings.klein", target: path });
    const width = (await ok("klein_get_nodes", { doc: "settings.klein", ids: ["n_6lxnp4"] })).nodes[0].props
      .w;
    expect(r.width).toBe(width);
    expect(r.height).toBeGreaterThan(100);
    expect(r.image).toBeDefined();
    expect(await codes("klein_render_image", { doc: "settings.klein", target: "klein-out/nothing" })).toEqual(
      ["bad-path"],
    );
  },
  60_000,
);
