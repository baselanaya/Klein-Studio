import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, childrenOf, type Id } from "@klein/core";
import * as fc from "fast-check";
import { personaOf } from "../src/personas.ts";
import { Refused } from "../src/sandbox.ts";
import { inWorker, runScript } from "../src/script.ts";
import { type Ctx, callTool } from "../src/tools.ts";
import { openWorkspace } from "../src/workspace.ts";

let root: string;
let ctx: Ctx;
const actor: Actor = { kind: "agent", id: "agent:a:1", name: "a" };
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "klein-script-")));
  cpSync("fixtures/hello.klein", join(root, "hello.klein"));
  mkdirSync(join(root, ".git"));
  ctx = { actor, roots: [root], workspace: openWorkspace({ journalDir: join(root, ".git/j") }) };
});
afterEach(() => rmSync(root, { recursive: true }));

const snapshot = { id: "n_home", kind: "frame", name: "Home", props: { w: 390 }, children: [] };
let n = 0;
/** Runs a script on its own key, so tests never meet the one-at-a-time rule unless they mean to. */
const run = (src: string, seed = 0) => runScript(`test-${n++}`, { src, seed, snapshot });
/** The refusal a script ends in: its code and message. */
const refusal = async (src: string) => {
  try {
    await run(src);
  } catch (e) {
    if (e instanceof Refused) return { code: e.code, message: e.message };
    throw e;
  }
  throw new Error("the script was not refused");
};
const apply = async (c: Ctx, ops: unknown[], extra = {}) => {
  const r = await callTool(c, "klein_apply", { doc: "hello.klein", label: "Cards", ops, ...extra });
  return "problems" in r ? { codes: r.problems.map((p) => p.code), problems: r.problems } : r.structured;
};

test("200 cards from one script are one transaction that stores the source and reverts in one step", async () => {
  const src = `for (let i = 0; i < 200; i++)
    emit({ op: "create", kind: "frame", name: "Card " + i, at: { parent: snapshot.id }, props: { w: 80, h: 40 } });`;
  const before = await callTool(ctx, "klein_get_history", { doc: "hello.klein" });
  const r = (await apply(ctx, [{ op: "script", id: "n_home", src, seed: 7 }])) as {
    rev: number;
    summary: { created: number };
  };
  expect(r.summary.created).toBe(200);
  const history = await callTool(ctx, "klein_get_history", { doc: "hello.klein" });
  if ("problems" in history || "problems" in before) throw new Error("no history");
  const entries = history.structured.entries as { rev: number; script?: unknown }[];
  expect(entries.length).toBe((before.structured.entries as unknown[]).length + 1);
  expect(entries[0]).toMatchObject({ rev: r.rev, script: { src, seed: 7 } });
  const { session } = ctx.workspace.use(join(root, "hello.klein"));
  expect(session.history().at(-1)?.script).toEqual({ src, seed: 7 });
  // and a daemon started again reads it back from the history log
  const again = openWorkspace({ journalDir: join(root, ".git/j") }).use(join(root, "hello.klein"));
  expect(again.session.history().at(-1)).toMatchObject({ rev: r.rev, script: { src, seed: 7 } });
  expect(await callTool(ctx, "klein_revert", { doc: "hello.klein", steps: 1 })).toMatchObject({
    structured: { reverted: [{ label: "Undo: Cards" }] },
  });
  expect([...session.doc.nodes.values()].filter((x) => x.name.startsWith("Card ")).length).toBe(0);
});

test("the same source, snapshot and seed give the same ops; another seed others", async () => {
  const src = `for (let i = 0; i < 20; i++) emit({ op: "set", id: snapshot.id, props: { x: Math.random() } });`;
  await fc.assert(
    fc.asyncProperty(fc.integer({ min: 0, max: 2 ** 32 - 1 }), async (seed) => {
      expect(await run(src, seed)).toEqual(await run(src, seed));
    }),
    { numRuns: 5 },
  );
  expect(await run(src, 1)).not.toEqual(await run(src, 2));
});

test("a script may return its ops instead of emitting them, and sees a frozen snapshot", async () => {
  expect(await run(`return [{ op: "set", id: snapshot.id, props: { w: snapshot.props.w * 2 } }]`)).toEqual([
    { op: "set", id: "n_home", props: { w: 780 } },
  ]);
  expect(
    await run(`"use strict"; try { snapshot.props.w = 1 } catch (e) { return [{ op: "x", e: String(e) }] }`),
  ).toMatchObject([{ op: "x" }]);
});

describe("escape suite", () => {
  test("nothing of the host is reachable: no process, require, timers, fetch, Date or real random", async () => {
    const names = [
      "process",
      "require",
      "module",
      "globalThis.process",
      "setTimeout",
      "setInterval",
      "queueMicrotask",
      "fetch",
      "Date",
      "WeakRef",
      "FinalizationRegistry",
      "WebAssembly",
      "SharedArrayBuffer",
      "Atomics",
      "std",
      "os",
      "Buffer",
      "console",
      "performance",
    ];
    const probe = names
      .map((x) => `(() => { try { return typeof ${x} } catch (e) { return "throws" } })()`)
      .join(",");
    const [found] = await run(`return [{ op: "probe", found: [${probe}] }]`);
    expect(found?.found).toEqual(names.map(() => "undefined"));
  });

  test("the constructor chain and Function reach only the sandbox's own global", async () => {
    const [out] = await run(`
      const g = (function () {}).constructor("return this")();
      const g2 = [].constructor.constructor("return globalThis")();
      return [{ op: "probe", same: g === globalThis && g2 === globalThis,
        process: typeof g.process, keys: Object.getOwnPropertyNames(g).filter((k) => !/^[A-Z]/.test(k)).sort() }];`);
    expect(out).toMatchObject({ same: true, process: "undefined" });
    // what is left are the language's own: no __klein name, nothing the host put there
    expect(
      (out?.keys as string[] | undefined)?.filter(
        (k) => !/^(globalThis|eval|is|parse|decode|encode|escape|unescape|NaN|Infinity|undefined)/.test(k),
      ),
    ).toEqual([]);
  });

  test("import loads nothing: there is no module loader and promises never run", async () => {
    expect(
      await run(`let r = "none"; import("node:fs").then(() => { r = "loaded" }, () => { r = "refused" });
        Promise.resolve().then(() => { r = "ran" }); return [{ op: "probe", r }]`),
    ).toEqual([{ op: "probe", r: "none" }]);
    expect((await refusal(`return import("node:fs")`)).code).toBe("script-failed");
    expect((await refusal(`import fs from "node:fs"`)).message).toMatch(/SyntaxError/);
  });

  test("prototype pollution inside the sandbox or in its result never reaches the host", async () => {
    const ops = await run(`Object.prototype.polluted = 1; Array.prototype.op = "delete";
      return JSON.parse('[{"op":"set","id":"n_home","__proto__":{"polluted":2},"props":{"constructor":{"prototype":{"polluted":3}}}}]')`);
    expect(({} as { polluted?: number }).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(ops[0])).toBe(Object.prototype);
    expect((ops[0] as { polluted?: number }).polluted).toBeUndefined();
    expect(ops[0]?.props).toEqual({ constructor: { prototype: { polluted: 3 } } });
  });

  test("getters, proxies and toJSON run inside the sandbox; the host gets plain data", async () => {
    const ops = await run(`
      const op = new Proxy({}, { get: (_, k) => k === "toJSON" ? undefined : k === "op" ? "set" : undefined,
        ownKeys: () => ["op"], getOwnPropertyDescriptor: () => ({ value: "set", enumerable: true, configurable: true }) });
      return [op, { get op() { return "set" }, id: "n_home" }, { toJSON() { return { op: "set", id: "n_home" } } }]`);
    expect(ops).toEqual([{ op: "set" }, { op: "set", id: "n_home" }, { op: "set", id: "n_home" }]);
    expect((await refusal(`return [{ toJSON() { for (;;) {} } }]`)).message).toMatch(/2 s/);
  });

  test("an endless loop is stopped at 2 s, even one that catches", async () => {
    const t = Date.now();
    expect(await refusal(`for (;;) {}`)).toMatchObject({ code: "script-failed", message: /2 s/ });
    expect((await refusal(`for (;;) { try { for (;;) {} } catch (e) {} }`)).message).toMatch(/2 s/);
    expect(Date.now() - t).toBeLessThan(8000);
  });

  test("a worker that never yields is terminated, not asked", async () => {
    const stuck = `const { parentPort } = process.getBuiltinModule("node:worker_threads");
      parentPort.postMessage({ ready: true }); for (;;) {}`;
    const t = Date.now();
    await expect(inWorker({ src: "", seed: 0, snapshot: "{}" }, stuck)).rejects.toThrow(/2 s/);
    expect(Date.now() - t).toBeLessThan(4000);
  });

  test("memory is capped at 64 MB", async () => {
    expect((await refusal(`const a = []; for (;;) a.push("x".repeat(1 << 20) + a.length)`)).message).toMatch(
      /memory/,
    );
    expect((await refusal(`return ["x".repeat(2 ** 28)]`)).message).toMatch(/memory/);
    expect((await refusal(`const a = []; a.length = 2 ** 32 - 1; a.fill(0); return a`)).message).toMatch(
      /memory/,
    );
  });

  test("deep recursion ends in a refusal, even one that catches and recurses again", async () => {
    expect((await refusal(`function f() { return f() + 1 } f()`)).message).toMatch(/stack/);
    expect(
      (await refusal(`function f(d) { try { return f(d + 1) } catch (e) { return f(d + 1) } } f(0)`)).code,
    ).toBe("script-failed");
  });

  test("at most 2,000 ops, by emit or by return", async () => {
    const one = `{ op: "set", id: snapshot.id, props: { x: 1 } }`;
    expect((await run(`for (let i = 0; i < 2000; i++) emit(${one})`)).length).toBe(2000);
    expect((await refusal(`for (let i = 0; i < 2001; i++) emit(${one})`)).message).toMatch(/2,000/);
    expect((await refusal(`return Array.from({ length: 2001 }, () => (${one}))`)).message).toMatch(/2,000/);
  });

  test("the source is at most 256 kB", async () => {
    expect((await refusal(`//${"x".repeat(256_000)}`)).code).toBe("too-large");
  });

  test("the result must be ops: plain objects with an op, never a script, a claim or a release", async () => {
    expect((await refusal(`return 1`)).code).toBe("script-failed");
    expect((await refusal(`return [1]`)).code).toBe("script-failed");
    expect((await refusal(`return [{}]`)).code).toBe("script-failed");
    expect((await refusal(`return Promise.resolve([])`)).code).toBe("script-failed");
    for (const op of ["script", "claim", "release"])
      expect((await refusal(`return [{ op: "${op}", id: "n_home", src: "" }]`)).code).toBe("script-failed");
    expect((await refusal(`throw new Error("no")`)).message).toMatch(/no/);
    expect((await refusal(`return [`)).message).toMatch(/SyntaxError/);
  });

  test("a script that throws says on which line of its source, and from where it was called (M18 bench)", async () => {
    // the M18 benchmark's brief 4 threw from its own helper in a 7.5 kB script and could not find where
    const src = `const val = (n) => {
  throw new Error("no var " + n);
};
const mk = (o) => val("color/" + o.fill);

mk({});`;
    expect((await refusal(src)).message).toBe(
      "the script failed: Error: no var color/undefined (at line 2, called from line 4, 6)",
    );
    expect((await refusal(`const ok = 1;\nlet x = ;`)).message).toMatch(
      /^the script failed: SyntaxError: .* \(at line 2\)$/,
    );
  });

  test("one script at a time per document; the daemon answers while it runs", async () => {
    const first = apply(ctx, [{ op: "script", id: "n_home", src: "for (;;) {}" }]);
    await new Promise((r) => setTimeout(r, 100));
    expect(
      (await apply(ctx, [{ op: "script", id: "n_home", src: "return []" }])) as { codes: string[] },
    ).toMatchObject({ codes: ["busy"] });
    const t = Date.now();
    expect(await callTool(ctx, "klein_get_outline", { doc: "hello.klein" })).toHaveProperty("structured");
    expect(Date.now() - t).toBeLessThan(500);
    expect(await first).toMatchObject({ codes: ["script-failed"] });
    // and once it has ended, the next runs
    expect(await apply(ctx, [{ op: "script", id: "n_home", src: "return []" }])).toMatchObject({
      applied: true,
    });
  });

  test("a script changes only its target and what is inside it", async () => {
    const outside = [
      `emit({ op: "set", id: "p1", name: "Elsewhere" })`,
      `emit({ op: "move", id: "n_card", at: { parent: "p1" } })`,
      `emit({ op: "move", id: snapshot.id, at: { parent: "p1" } })`,
      `emit({ op: "create", kind: "frame", at: { parent: "p1" } })`,
      `emit({ op: "delete", id: "n_home" })`,
    ];
    for (const src of outside) {
      const r = (await apply(ctx, [{ op: "script", id: "n_card", src }])) as { codes: string[] };
      expect(new Set(r.codes)).toEqual(new Set(["bad-value"]));
    }
    expect(
      await apply(ctx, [
        {
          op: "script",
          id: "n_home",
          src: `emit({ op: "move", id: "n_card", at: { parent: snapshot.id, after: null } })`,
        },
      ]),
    ).toMatchObject({ applied: true });
  });

  test("a script op is checked before any worker starts: one per call, on a node that is there", async () => {
    const s = { op: "script", id: "n_home", src: "for (;;) {}" };
    expect(await apply(ctx, [s, s])).toMatchObject({ problems: [{ op_index: 1, code: "bad-value" }] });
    expect(await apply(ctx, [{ ...s, id: "nope" }])).toMatchObject({ codes: ["unknown-node"] });
    expect(await apply(ctx, [{ ...s, id: "$nope" }])).toMatchObject({
      problems: [{ op_index: 0, message: "no earlier op in this batch creates $nope" }],
    });
    expect(await apply(ctx, [{ ...s, seed: -1 }])).toMatchObject({ codes: ["bad-value"] });
    expect(await apply(ctx, [{ ...s, src: 1 }])).toMatchObject({ codes: ["bad-value"] });
    expect(await apply(ctx, [{ ...s, extra: 1 }])).toMatchObject({ codes: ["bad-value"] });
  });

  test("a dry run runs the script and changes nothing", async () => {
    const src = `emit({ op: "create", kind: "frame", at: { parent: snapshot.id } })`;
    expect(await apply(ctx, [{ op: "script", id: "n_home", src }], { dry_run: true })).toMatchObject({
      applied: false,
      summary: { created: 1 },
    });
  });
});

type Answer = { rev: number; refs: Record<string, string>; changes: { id: string; name: string }[] };

describe("a script among other ops (M19)", () => {
  const doc = () => ctx.workspace.use(join(root, "hello.klein")).session.doc;
  const fill = `const [head] = snapshot.children;
    emit({ op: "set", id: head.id, props: { content: head.props.content + " in " + snapshot.name } });
    emit({ op: "create", ref: "$cell", kind: "rect", name: "Cell", at: { parent: snapshot.id } });`;

  test("it sees what the ops before it made, and the ops after it use what it made, in one undo step", async () => {
    const r = (await apply(ctx, [
      { op: "create", ref: "$grid", kind: "frame", name: "Grid", at: { parent: "n_home" } },
      { op: "create", kind: "text", name: "Head", at: { parent: "$grid" }, props: { content: "Hi" } },
      { op: "script", id: "$grid", src: fill },
      { op: "set", id: "$cell", props: { w: 40 } },
      { op: "set", id: "n_title", props: { content: "After" } },
    ])) as Answer;
    const grid = r.refs.$grid as Id;
    expect(childrenOf(doc(), grid).map((n) => [n.name, n.props])).toEqual([
      ["Head", { content: "Hi in Grid" }],
      ["Cell", { w: 40 }],
    ]);
    expect(doc().nodes.get("n_title" as Id)?.props.content).toBe("After");
    const { session } = ctx.workspace.use(join(root, "hello.klein"));
    expect(session.history().at(-1)).toMatchObject({ rev: r.rev, script: { src: fill, seed: 0 } });
    await callTool(ctx, "klein_revert", { doc: "hello.klein", steps: 1 });
    expect(doc().nodes.has(grid)).toBe(false);
    expect(doc().nodes.get("n_title" as Id)?.props.content).not.toBe("After");
  });

  test("the call stays atomic: a failing op anywhere refuses it all, told by the call's op and the script's", async () => {
    const rev = ctx.workspace.use(join(root, "hello.klein")).session.rev;
    const r = (await apply(ctx, [
      { op: "set", id: "n_title", props: { content: "x" } },
      {
        op: "script",
        id: "n_home",
        src: `emit({ op: "set", id: snapshot.id, props: { w: 10 } }); emit({ op: "set", id: "nope", props: {} });`,
      },
      { op: "delete", id: "missing" },
    ])) as { problems: { op_index: number; script_op?: number; code: string }[] };
    expect(r.problems.map(({ op_index, script_op, code }) => ({ op_index, script_op, code }))).toEqual([
      { op_index: 1, script_op: 1, code: "unknown-node" },
      { op_index: 2, script_op: undefined, code: "unknown-node" },
    ]);
    expect(ctx.workspace.use(join(root, "hello.klein")).session.rev).toBe(rev);
    expect(doc().nodes.get("n_title" as Id)?.props.content).not.toBe("x");
  });

  test("an op before it that fails is the answer, and the script does not run", async () => {
    // the script would end in script-failed after 2 s; the op before it is refused first
    const r = await apply(ctx, [
      { op: "delete", id: "missing" },
      { op: "script", id: "n_home", src: "for (;;) {}" },
    ]);
    expect(r).toMatchObject({ codes: ["unknown-node"], problems: [{ op_index: 0 }] });
  });

  test("only the script's own ops are held to its node, wherever it stands", async () => {
    const theirs = `emit({ op: "set", id: "n_title", props: { content: "Theirs" } })`;
    expect(
      await apply(ctx, [
        { op: "set", id: "n_title", props: { content: "Mine" } },
        { op: "script", id: "n_card", src: theirs },
        { op: "set", id: "n_home", props: { gap: 4 } },
      ]),
    ).toMatchObject({
      problems: [{ op_index: 1, message: "a script changes only n_card and what is inside it, not n_title" }],
    });
    const mine = `emit({ op: "set", id: snapshot.id, props: { x: 1 } })`;
    expect(
      await apply(ctx, [
        { op: "set", id: "n_title", props: { content: "Mine" } },
        { op: "script", id: "n_card", src: mine },
        { op: "move", id: "n_card", at: { parent: "n_home", after: null } },
      ]),
    ).toMatchObject({ applied: true });
    expect(doc().nodes.get("n_card" as Id)?.props.x).toBe(1);
  });
});

describe("a script's answer (M19)", () => {
  test("refs: the call's own and those its source spells out; changes: top levels first, the rest by parent", async () => {
    const src = `emit({ op: "create", ref: "$hero", kind: "frame", name: "Hero", at: { parent: snapshot.id } });
      for (let s = 0; s < 3; s++) {
        const section = "$s" + s;
        emit({ op: "create", ref: section, kind: "frame", name: "Section " + s, at: { parent: snapshot.id } });
        for (let i = 0; i < 30; i++)
          emit({ op: "create", ref: section + "_" + i, kind: "rect", name: "Cell " + i, at: { parent: section } });
      }`;
    const r = (await apply(ctx, [
      { op: "create", ref: "$sheet", kind: "frame", name: "Sheet", at: { parent: "p1" } },
      { op: "script", id: "$sheet", src },
    ])) as Answer & { summary: { created: number }; changes_truncated: boolean };
    expect(Object.keys(r.refs).sort()).toEqual(["$hero", "$sheet"]);
    expect(r.summary.created).toBe(95);
    expect(r.changes).toHaveLength(50);
    expect(r.changes_truncated).toBe(true);
    const section0 = r.changes[2]?.id;
    expect(r.changes.slice(0, 6)).toEqual([
      { id: r.refs.$sheet, name: "Sheet", change: "created" },
      { id: r.refs.$hero, name: "Hero", change: "created" },
      ...[0, 1, 2].map((s) => ({
        id: expect.any(String),
        name: `Section ${s}`,
        change: "created",
        parent: r.refs.$sheet,
      })),
      { id: expect.any(String), name: "Cell 0", change: "created", parent: section0 },
    ]);
  });
});

describe("personas", () => {
  const src = `emit({ op: "create", kind: "comment", at: { parent: "doc" }, props: { text: "hi", on: snapshot.id } })`;
  test("a reviewer never runs a script, even one that only writes comments", async () => {
    const r = await apply({ ...ctx, persona: personaOf(undefined, "reviewer") }, [
      { op: "script", id: "n_home", src },
    ]);
    expect(r).toMatchObject({ codes: ["not-allowed"] });
  });
  test("a persona's op rules apply to what the script makes", async () => {
    const copy = {
      ...ctx,
      persona: { ...personaOf(undefined), name: "copy", only_kinds: ["text" as const] },
    };
    const frame = `emit({ op: "create", kind: "frame", at: { parent: snapshot.id } })`;
    expect(await apply(copy, [{ op: "script", id: "n_home", src: frame }])).toMatchObject({
      codes: ["not-allowed"],
    });
    const designer = { ...ctx, persona: personaOf(undefined, "designer") };
    expect(
      await apply(designer, [
        { op: "script", id: "n_home", src: `emit({ op: "set", id: "n_title", props: { content: "Hi" } })` },
      ]),
    ).toMatchObject({ applied: true });
  });
  test("the workspace file can turn scripts off for a persona, never on", () => {
    writeFileSync(
      join(root, "klein.agents.json"),
      JSON.stringify({ personas: { full: { script: false }, cautious: { script: false } } }),
    );
    expect(personaOf(root, "full").script).toBe(false);
    expect(personaOf(root, "cautious").script).toBe(false);
    expect(personaOf(root, "designer").script).toBe(true);
    writeFileSync(
      join(root, "klein.agents.json"),
      JSON.stringify({ personas: { reviewer: { script: true } } }),
    );
    expect(() => personaOf(root, "reviewer")).toThrow(Refused);
  });
});

test("fuzz: sources from a small grammar end in ops that pass the schema or a clean refusal", async () => {
  const expr = fc.letrec((tie) => ({
    e: fc.oneof(
      { depthSize: "small", withCrossShrink: true },
      fc.constantFrom(
        "1",
        "-0",
        "NaN",
        '"s"',
        "snapshot",
        "snapshot.id",
        "Math.random()",
        "[]",
        "{}",
        "null",
        "undefined",
        "this",
        "globalThis",
        "emit",
        "arguments",
        "new Proxy({}, {})",
        "Symbol()",
        "10n",
        "({ op: 'set', id: snapshot.id })",
        "({ op: 'script', src: '' })",
        "({ get op() { throw 1 } })",
        "Object.prototype",
      ),
      fc.tuple(tie("e"), tie("e")).map(([a, b]) => `(${a}) + (${b})`),
      fc.tuple(tie("e"), tie("e")).map(([a, b]) => `[${a}, ${b}]`),
      fc.tuple(tie("e"), tie("e")).map(([a, b]) => `({ op: ${a}, id: ${b} })`),
      tie("e").map((a) => `JSON.parse(JSON.stringify(${a}) ?? "0")`),
      tie("e").map((a) => `(${a}).constructor`),
    ),
  })).e;
  const stmt = fc.oneof(
    expr.map((e) => `emit(${e});`),
    expr.map((e) => `return ${e};`),
    expr.map((e) => `return [${e}];`),
    expr.map((e) => `Object.assign(Object.prototype, ${e});`),
    expr.map((e) => `for (let i = 0; i < 3; i++) emit(${e});`),
    expr.map((e) => `throw ${e};`),
  );
  await fc.assert(
    fc.asyncProperty(fc.array(stmt, { minLength: 1, maxLength: 4 }), async (body) => {
      try {
        const ops = await run(body.join("\n"));
        expect(Array.isArray(ops)).toBe(true);
        for (const op of ops) {
          expect(Object.getPrototypeOf(op)).toBe(Object.prototype);
          expect(typeof op.op).toBe("string");
          expect(["script", "claim", "release"]).not.toContain(op.op);
        }
      } catch (e) {
        expect(e).toBeInstanceOf(Refused);
      }
    }),
    { numRuns: 60 },
  );
}, 120_000);
