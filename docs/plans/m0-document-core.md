# M0 Document Core Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A validated, versioned Klein document that can be loaded, edited through atomic transactions, undone and saved, driven from a CLI.

**Architecture:** One pure TypeScript package (`@klein/core`) holds a flat node table, four ops, a pure `applyBatch`, a `Session` that owns the live document, and a canonical JSON codec. A second package (`klein`) is a thin CLI over it. No renderer, no UI, no MCP yet.

**Tech Stack:** TypeScript 5.8+ (strict, ESM), Node 22.18+ (runs `.ts` sources directly), npm workspaces, zod 4, fractional-indexing, Vitest, fast-check, Biome, GitHub Actions.

**Spec:** [../architecture.md](../architecture.md) §3, §4.1 to §4.4, §4.6; [../roadmap.md](../roadmap.md) M0.

## Global Constraints

- M0 runs from TypeScript sources; nothing is published or built. Relative imports are written with the `.ts` extension. `tsconfig.base.json` sets `module: "NodeNext"`, `allowImportingTsExtensions`, `noEmit`, `erasableSyntaxOnly`, `verbatimModuleSyntax`, `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `types: ["vitest/globals", "node"]`. No `composite`, no `tsc -b`: type-checking is `tsc --noEmit -p .`. Vitest has `globals: true`.
- `packages/core` imports no Node built-ins, no DOM, no other Klein package. Only `zod` and `fractional-indexing`.
- Public surface of `@klein/core` is `packages/core/src/index.ts` only; `package.json#exports` exposes `"."` and nothing else.
- All document values are immutable; functions return new values.
- File format: `{"format":"klein","version":1,"root":<id>,"nodes":[...]}`, nodes in depth-first tree order sorted by `(order, id)`, one node per line, every node line after the first starting with its comma (so appending a node changes no existing line), keys in the fixed order `id, kind, name, parent, order, props`, `props` keys sorted, trailing newline.
- Ids match `/^[a-z][a-z0-9_]{0,31}$/`. Temp refs match `/^\$[A-Za-z][A-Za-z0-9_]*$/`.
- Colours are `#RRGGBB` or `#RRGGBBAA` strings (uppercase hex on output).
- Kinds in M0: `document`, `page`, `frame`, `rect`, `text`. `CHILD_KINDS`: document → page; page → frame, rect, text; frame → frame, rect, text; rect and text have no children.
- Stored `props` are sparse: only what was set. A property that is absent has its default; nothing ever writes defaults into a node.
- A failed transaction changes nothing and reports every problem.
- Test code inside a package may import that package's internal modules; code in other packages may import only the package root.
- Commit after each task; messages in Conventional Commits form.

## Review Focus

1. A file with two nodes sharing an id, or a node whose `parent` is missing: `parse` must report it, not build a broken tree. (Task 3)
2. A batch that uses a temp ref before the op that creates it, or creates the same ref twice: `unknown-node` / `duplicate-ref` at the right `opIndex`, nothing applied. (Task 4)
3. Moving a node into its own descendant: `cycle`, nothing applied. (Task 4)
4. Property or id strings such as `__proto__`, `constructor`, `toString`: must be rejected or treated as plain data, never touch object prototypes. (Tasks 3 and 4)
5. A file with `version` higher than this build supports, or not JSON at all: a clear problem and exit code 1, never a stack trace. (Tasks 3 and 6)

---

### Task 1: Workspace, tooling, CI

**Files:**
- Create: `package.json`, `tsconfig.base.json`, `biome.json`, `vitest.config.ts`, `.gitignore`, `.github/workflows/ci.yml`
- Create: `packages/core/package.json`, `packages/core/tsconfig.json`, `packages/core/src/index.ts`
- Test: `packages/core/test/smoke.test.ts`

**Interfaces:**
- Produces: root scripts `npm run check` (runs `biome check .`, `tsc --noEmit -p .`, `vitest run`), `npm test`.

- [ ] **Step 1: Create the workspace files and install.** Root `package.json`: `"private": true`, `"type": "module"`, `"workspaces": ["packages/*", "apps/*"]`, `"engines": {"node": ">=22.18"}`, dev dependencies `typescript`, `vitest`, `fast-check`, `@biomejs/biome`, `@types/node`. `tsconfig.base.json` as in Global Constraints; root `tsconfig.json` includes `packages/*/src` and `packages/*/test`. `packages/core/package.json`: name `@klein/core`, `"type": "module"`, `"exports": {".": "./src/index.ts"}`, dependencies `zod`, `fractional-indexing`. Leave `packages/core/src/index.ts` empty. Run `npm install` — expected: exit 0.
- [ ] **Step 2: Write the failing test**

```ts
import { FORMAT_VERSION } from "../src/index.ts";
test("core exports the format version", () => { expect(FORMAT_VERSION).toBe(1); });
```

- [ ] **Step 3: Run** `npx vitest run packages/core/test/smoke.test.ts` — expected: FAIL (`FORMAT_VERSION` is undefined).
- [ ] **Step 4: Export** `FORMAT_VERSION = 1` from `index.ts`; add `.github/workflows/ci.yml` (checkout, setup-node 22 with npm cache, `npm ci`, `npm run check`).
- [ ] **Step 5: Run** `npm run check` — expected: PASS, exit 0.
- [ ] **Step 6: Commit** `chore: workspace, tooling and CI`.

### Task 2: Property table and node types

**Files:**
- Create: `packages/core/src/schema.ts`, `packages/core/src/types.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/test/schema.test.ts`

**Interfaces:**
- Produces:
  - `PROPS: { readonly [K in Kind]: z.ZodObject }` — one strict zod object per kind; every field optional, none with a zod default.
  - `DEFAULTS: { readonly [K in Kind]: Readonly<Record<string, unknown>> }` — the default of every property; a test asserts its keys equal the schema's keys.
  - `CHILD_KINDS: Readonly<Record<Kind, readonly Kind[]>>`
  - `type Kind = "document" | "page" | "frame" | "rect" | "text"`
  - `type Id`, `type TempRef`, `type Actor`, `interface Node`, `interface Doc` exactly as in architecture §4.3.
  - `validateProps(kind: Kind, props: unknown): { ok: true } | { ok: false; issues: { path: string; message: string }[] }` — rejects unknown keys; never adds or changes anything.
  - `isId(s: string): s is Id`, `isTempRef(s: string): s is TempRef`.

M0 properties (name, type, default):
`frame`: `x, y` (number, 0), `w, h` (number ≥ 0 | "hug" | "fill", 100), `rotation` (0), `opacity` (0..1, 1), `visible` (true), `fills` (array of `{kind:"solid", color}`, []), `radius` (≥ 0, 0), `clip` (false), `layout` ("none" | "row" | "column", "none"), `gap` (≥ 0, 0), `padding` (4-tuple ≥ 0, [0,0,0,0]). `rect`: geometry, `opacity`, `visible`, `fills`, `radius`. `text`: geometry, `opacity`, `visible`, `fills`, `content` (string, ""), `size` (> 0, 16), `weight` (100..900, 400). `document`, `page`: no properties.

- [ ] **Step 1: Write the failing tests**

```ts
test("frame props validate and unknown keys are rejected", () => {
  expect(validateProps("frame", { w: 390, layout: "column", gap: 12 }).ok).toBe(true);
  const bad = validateProps("frame", { "padding-left": 4 });
  expect(bad.ok).toBe(false);
  if (!bad.ok) expect(bad.issues[0]!.path).toBe("padding-left");
});
test("prototype keys are rejected", () => {
  expect(validateProps("rect", JSON.parse('{"__proto__":{"x":1}}')).ok).toBe(false);
  expect(validateProps("rect", { constructor: 1 }).ok).toBe(false);
});
test("defaults cover exactly the schema and are valid", () => {
  for (const kind of Object.keys(PROPS) as Kind[]) {
    expect(Object.keys(DEFAULTS[kind]).sort()).toEqual(Object.keys(PROPS[kind].shape).sort());
    expect(validateProps(kind, DEFAULTS[kind]).ok).toBe(true);
  }
});
test("child kinds", () => {
  expect(CHILD_KINDS.page).toContain("frame");
  expect(CHILD_KINDS.text).toEqual([]);
});
test("id and ref syntax", () => {
  expect(isId("n_4kq2")).toBe(true); expect(isId("__proto__")).toBe(false);
  expect(isTempRef("$card")).toBe(true); expect(isTempRef("card")).toBe(false);
});
```

- [ ] **Step 2: Run** `npx vitest run packages/core/test/schema.test.ts` — expected: FAIL.
- [ ] **Step 3: Implement** `schema.ts` and `types.ts` with the signatures above; use `z.strictObject`.
- [ ] **Step 4: Run** the test file — expected: PASS.
- [ ] **Step 5: Commit** `feat(core): property table and node types`.

### Task 3: Codec

**Files:**
- Create: `packages/core/src/codec.ts`, `packages/core/src/index-derived.ts`, `fixtures/hello.klein`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/test/codec.test.ts`

**Interfaces:**
- Consumes: `PROPS`, `CHILD_KINDS`, `validateProps`, `Doc`, `Node` (Task 2).
- Produces:
  - `parse(json: unknown): { ok: true; doc: Doc } | { ok: false; problems: Problem[] }`
  - `serialize(doc: Doc): string`
  - `emptyDoc(name: string): Doc` — a document node `doc` and one page `p1`.
  - `type Problem = { opIndex: number; code: ProblemCode; path: string; message: string; hint?: string }` (for file problems `opIndex` is `-1` and `path` is like `nodes[3].props.w`).
  - `type ProblemCode` as in architecture §4.3, plus `"bad-file"`.
  - internal `childrenOf(doc: Doc, id: Id): readonly Node[]` in `index-derived.ts`, memoised in a `WeakMap<Doc, …>`, sorted by `(order, id)`. Not exported from `index.ts`.

`fixtures/hello.klein`, five node lines in this order: document `doc` (order `a0`); page `p1` (`a0`); frame `n_home` under `p1` (`a0`; `w` 390, `h` 844, `layout` column, `gap` 12); text `n_title` under `n_home` (`a0`; `content` "Hello"); rect `n_card` under `n_home` (`a1`). So `nodes[2]` is the frame, `nodes[3]` the text, `nodes[4]` the rect.

- [ ] **Step 1: Write the failing tests**

```ts
import { parse, serialize, emptyDoc } from "../src/codec.ts";
const raw = () => JSON.parse(readFileSync("fixtures/hello.klein", "utf8"));
test("round trip is byte-stable", () => {
  const text = readFileSync("fixtures/hello.klein", "utf8");
  const r = parse(JSON.parse(text)); expect(r.ok).toBe(true);
  if (r.ok) expect(serialize(r.doc)).toBe(text);
});
test("one node per line, tree order", () => {
  const lines = serialize(emptyDoc("A")).trimEnd().split("\n");
  expect(lines).toHaveLength(5);                     // header, "nodes":[ , doc, p1, ]}
  expect(lines[2]!.startsWith('{"id":"doc"')).toBe(true); expect(lines[3]!.startsWith(',{"id":"p1"')).toBe(true);
});
test("duplicate id is reported", () => {
  const j = raw(); j.nodes.push({ ...j.nodes[2] });
  const r = parse(j); expect(r.ok).toBe(false);
  if (!r.ok) expect(r.problems[0]!.code).toBe("bad-file");
});
test("missing parent, bad child kind, cycle are reported", () => {
  for (const mutate of [
    (j: any) => { j.nodes[3].parent = "nope"; },
    (j: any) => { j.nodes[2].parent = j.nodes[3].id; j.nodes[3].parent = j.nodes[2].id; },
    (j: any) => { j.nodes[1].parent = j.nodes[3].id; },           // page under text
  ]) { const j = raw(); mutate(j); expect(parse(j).ok).toBe(false); }
});
test("newer version and non-objects are rejected, all problems listed", () => {
  expect(parse({ format: "klein", version: 99, root: "doc", nodes: [] }).ok).toBe(false);
  expect(parse("nope").ok).toBe(false);
  const j = raw(); j.nodes[2].props.w = -1; j.nodes[3].props.size = 0;
  const r = parse(j); expect(r.ok).toBe(false); if (!r.ok) expect(r.problems.length).toBe(2);
});
```

- [ ] **Step 2: Run** `npx vitest run packages/core/test/codec.test.ts` — expected: FAIL.
- [ ] **Step 3: Implement** `parse`, `serialize`, `emptyDoc`, `childrenOf`. `parse` builds nodes into a `Map` (never a plain object keyed by id), validates ids with `isId`, props with `validateProps`, then tree shape, and stores `props` exactly as read. A `migrations` array exists and is empty at version 1.
- [ ] **Step 4: Run** the test file — expected: PASS.
- [ ] **Step 5: Commit** `feat(core): canonical codec and fixture`.

### Task 4: `applyBatch`

**Files:**
- Create: `packages/core/src/apply.ts`, `packages/core/src/order.ts`
- Test: `packages/core/test/apply.test.ts`

**Interfaces:**
- Consumes: Tasks 2 and 3.
- Produces (package-internal, not exported from `index.ts`):
  - `type Op`, `type Place`, `type Change` as in architecture §4.3 (exported as types from `index.ts`).
  - `type ResolvedOp = { op: "create"; id: Id; kind: Kind; name: string; parent: Id; order: string; props: Record<string, unknown> } | { op: "set"; id: Id; prop: string; value: unknown } | { op: "move"; id: Id; parent: Id; order: string } | { op: "delete"; id: Id }`
  - `applyBatch(doc: Doc, ops: readonly Op[], mint: () => Id): { ok: true; doc: Doc; refs: Record<TempRef, Id>; changes: Change[]; forward: ResolvedOp[]; inverse: ResolvedOp[] } | { ok: false; problems: Problem[] }`
  - `applyResolved(doc: Doc, ops: readonly ResolvedOp[]): Doc` — follows the convergence table in architecture §4.2.
  - `orderBetween(a: string | null, b: string | null): string` in `order.ts`, wrapping `generateKeyBetween`.

Rules the tests pin: default placement is last child; `set` with value `null` removes the key (back to default); `delete` removes the whole subtree from the table; the inverse of `delete` recreates every removed node with its original id, order and props, parents first; `document` and the last `page` cannot be deleted (`protected`); each `create` without `name` gets the kind as its name; refs are resolved only in `ref`, `id` and `at` (a text `content` of `"$12"` stays text); `applyResolved` treats an op on a missing node as a no-op.

- [ ] **Step 1: Write the failing tests**

```ts
import { applyBatch, applyResolved } from "../src/apply.ts";
const mint = (() => { let n = 0; return () => `t${++n}` as Id; });
const base = () => { const r = parse(JSON.parse(readFileSync("fixtures/hello.klein","utf8"))); if (!r.ok) throw 0; return r.doc; };

test("create with temp refs, later ops see earlier ones", () => {
  const r = applyBatch(base(), [
    { op: "create", ref: "$card", kind: "frame", at: { parent: "n_home" as Id }, props: { layout: "column" } },
    { op: "create", kind: "text", at: { parent: "$card" }, props: { content: "Pro" } },
    { op: "set", id: "$card", props: { gap: 8 } },
  ], mint());
  expect(r.ok).toBe(true); if (!r.ok) return;
  const card = r.doc.nodes.get(r.refs["$card"]!)!;
  expect(card.props).toMatchObject({ layout: "column", gap: 8 });
  expect(card.parent).toBe("n_home");
  expect(r.changes.filter(c => c.change === "created")).toHaveLength(2);
});
test("failure is atomic and lists every problem with its op index", () => {
  const d = base();
  const r = applyBatch(d, [
    { op: "set", id: "n_title" as Id, props: { size: 20 } },
    { op: "set", id: "$missing", props: { x: 1 } },
    { op: "set", id: "n_card" as Id, props: { nope: 1 } },
  ], mint());
  expect(r.ok).toBe(false); if (r.ok) return;
  expect(r.problems.map(p => [p.opIndex, p.code])).toEqual([[1, "unknown-node"], [2, "unknown-prop"]]);
  expect(serialize(d)).toBe(serialize(base()));
});
test("duplicate ref, ref used before creation, cycle, bad parent kind", () => {
  const cases: [Op[], ProblemCode][] = [
    [[{ op: "create", ref: "$a", kind: "rect", at: { parent: "n_home" as Id } }, { op: "create", ref: "$a", kind: "rect", at: { parent: "n_home" as Id } }], "duplicate-ref"],
    [[{ op: "set", id: "$a", props: {} }, { op: "create", ref: "$a", kind: "rect", at: { parent: "n_home" as Id } }], "unknown-node"],
    [[{ op: "create", ref: "$f", kind: "frame", at: { parent: "n_home" as Id } }, { op: "move", id: "n_home" as Id, at: { parent: "$f" } }], "cycle"],
    [[{ op: "create", kind: "rect", at: { parent: "n_title" as Id } }], "bad-parent"],
  ];
  for (const [ops, code] of cases) { const r = applyBatch(base(), ops, mint()); expect(r.ok).toBe(false); if (!r.ok) expect(r.problems[0]!.code).toBe(code); }
});
test("protected nodes, and a dollar sign in content is text", () => {
  const p = applyBatch(base(), [{ op: "delete", id: "p1" as Id }], mint()); expect(p.ok).toBe(false);
  if (!p.ok) expect(p.problems[0]!.code).toBe("protected");
  const r = applyBatch(base(), [{ op: "set", id: "n_title" as Id, props: { content: "$12 per month" } }], mint());
  expect(r.ok).toBe(true); if (r.ok) expect(r.doc.nodes.get("n_title" as Id)!.props.content).toBe("$12 per month");
});
test("set null removes the key; resolved ops on missing nodes are no-ops", () => {
  const r = applyBatch(base(), [{ op: "set", id: "n_home" as Id, props: { gap: null } }], mint()); if (!r.ok) throw 0;
  expect("gap" in r.doc.nodes.get("n_home" as Id)!.props).toBe(false);
  const d = base(); expect(serialize(applyResolved(d, [{ op: "set", id: "gone" as Id, prop: "x", value: 1 }, { op: "delete", id: "gone" as Id }]))).toBe(serialize(d));
});
test("placement: after and before", () => {
  const r = applyBatch(base(), [{ op: "create", ref: "$x", kind: "rect", at: { parent: "n_home" as Id, before: "n_title" as Id } }], mint());
  if (!r.ok) throw 0; expect(childrenOf(r.doc, "n_home" as Id)[0]!.id).toBe(r.refs["$x"]);
});
test("inverse restores the document byte for byte, including a deleted subtree", () => {
  const d = base();
  const r = applyBatch(d, [{ op: "delete", id: "n_home" as Id }], mint()); if (!r.ok) throw 0;
  expect(r.doc.nodes.has("n_title" as Id)).toBe(false);
  expect(serialize(applyResolved(r.doc, r.inverse))).toBe(serialize(d));
});
test("resolved ops are idempotent", () => {
  const r = applyBatch(base(), [{ op: "set", id: "n_card" as Id, props: { x: 5 } }], mint()); if (!r.ok) throw 0;
  expect(serialize(applyResolved(r.doc, r.forward))).toBe(serialize(r.doc));
});
```

- [ ] **Step 2: Run** `npx vitest run packages/core/test/apply.test.ts` — expected: FAIL.
- [ ] **Step 3: Implement** `apply.ts` and `order.ts`. Work on a copy-on-write `Map`; collect problems for all ops (an op that depends on a failed earlier op is skipped, not double-reported); commit only if there are none.
- [ ] **Step 4: Run** the test file — expected: PASS.
- [ ] **Step 5: Commit** `feat(core): atomic batch apply with temp refs and inverses`.

### Task 5: Session

**Files:**
- Create: `packages/core/src/session.ts`
- Modify: `packages/core/src/index.ts` (export `openSession`, `Session`, `Transaction`, `TxResult`, `UndoResult`, `Op`, `Change`, `Problem`, `parse`, `serialize`, `emptyDoc`)
- Test: `packages/core/test/session.test.ts`, `packages/core/test/session.property.test.ts`

**Interfaces:**
- Consumes: `applyBatch`, `applyResolved` (Task 4).
- Produces: `openSession(doc: Doc, opts?: { mint?: () => Id }): Session` with `doc`, `rev`, `apply`, `undo`, `redo`, `history`, `subscribe` as in architecture §4.3, and `type UndoResult = TxResult & { skipped: { id: Id; prop?: string; reason: string }[] }`. (`gesture`, `revert`, `restore` are added in M4 and M2; do not stub them.)

Rules:
- `rev` starts at 0 and increases by 1 per committed transaction, including undo and redo.
- A dry run returns `applied: false` with the same `refs`/`changes` shape, changes neither `doc` nor `rev`, and is never remembered.
- `Transaction.key` is optional. A committed transaction whose `(actor.id, key)` was seen before returns the first result and applies nothing. No key, no deduplication. The memory holds the last 1,000 keys.
- `baseRev` different from `rev` gives `stale-rev`.
- Undo is per `actor.id`; a new transaction by an actor clears that actor's redo stack; `undo` returns `null` when that actor has nothing to undo.
- Undo is compare-and-restore (architecture §4.2). Each history entry keeps, per cell it wrote, the value it wrote. On undo: a `set` cell is restored only if its current value deep-equals the value this transaction wrote; a created node is deleted only if no later transaction added children to it or changed it; a deleted subtree is recreated only if its former parent exists; a move is undone only if the node is still where this transaction put it and moving back makes no cycle. Everything not done is listed in `skipped`. An undo that skips everything still returns `ok: true` and consumes the entry.
- The default `mint` produces ids `n_` + 6 random base-32 characters and retries on collision.

- [ ] **Step 1: Write the failing tests**

```ts
const me = { kind: "user", id: "u1" } as const, bot = { kind: "agent", id: "a1" } as const;
const tx = (actor: Actor, ops: Op[], key?: string): Transaction => ({ actor, label: "t", ops, ...(key ? { key } : {}) });
const setX = (x: number): Op => ({ op: "set", id: "n_card" as Id, props: { x } });

test("apply, dry run, key, stale rev", () => {
  const s = openSession(base());
  const dry = s.apply(tx(me, [setX(9)], "k1"), { dryRun: true });
  expect(dry.ok).toBe(true); if (dry.ok) expect(dry.applied).toBe(false);
  expect(s.rev).toBe(0);
  const a = s.apply(tx(me, [setX(9)], "k1"));                    // the dry run did not consume the key
  expect(a.ok).toBe(true); if (a.ok) expect(a.applied).toBe(true);
  expect(s.apply(tx(me, [setX(9)], "k1"))).toEqual(a); expect(s.rev).toBe(1);
  s.apply(tx(bot, [setX(3)], "k1")); expect(s.rev).toBe(2);      // keys are per actor
  s.apply(tx(me, [setX(4)])); s.apply(tx(me, [setX(4)])); expect(s.rev).toBe(4);   // no key, no dedupe
  expect(s.apply({ ...tx(me, []), baseRev: 0 }).ok).toBe(false);
});
test("undo is per actor", () => {
  const s = openSession(base());
  s.apply(tx(me, [setX(1)]));
  s.apply(tx(bot, [{ op: "set", id: "n_title" as Id, props: { size: 30 } }]));
  s.undo(bot);
  expect(s.doc.nodes.get("n_card" as Id)!.props).toMatchObject({ x: 1 });
  expect("size" in s.doc.nodes.get("n_title" as Id)!.props).toBe(false);
  expect(s.undo(bot)).toBeNull();
  s.redo(bot); expect(s.doc.nodes.get("n_title" as Id)!.props).toMatchObject({ size: 30 });
});
test("undo never erases a later edit by someone else", () => {
  const s = openSession(base());
  s.apply(tx(bot, [setX(100)])); s.apply(tx(me, [setX(50)]));
  const u = s.undo(bot)!;
  expect(s.doc.nodes.get("n_card" as Id)!.props.x).toBe(50);
  expect(u.ok).toBe(true); expect(u.skipped).toEqual([{ id: "n_card", prop: "x", reason: expect.any(String) }]);
});
test("undo of a create keeps a node someone else built on", () => {
  const s = openSession(base());
  const c = s.apply(tx(bot, [{ op: "create", ref: "$f", kind: "frame", at: { parent: "n_home" as Id } }]));
  if (!c.ok) throw 0; const f = c.refs["$f"]!;
  s.apply(tx(me, [{ op: "create", kind: "text", at: { parent: f } }]));
  const u = s.undo(bot)!;
  expect(s.doc.nodes.has(f)).toBe(true); expect(u.skipped).toHaveLength(1);
});
test("subscribers get one event per commit and none for dry runs or failures", () => {
  const s = openSession(base()); const seen: number[] = []; s.subscribe(e => seen.push(e.rev));
  s.apply(tx(me, [{ op: "set", id: "nope" as Id, props: {} }]));
  s.apply(tx(me, [setX(2)]), { dryRun: true });
  s.apply(tx(me, [setX(2)]));
  expect(seen).toEqual([1]);
});
```

Property tests (fast-check, `session.property.test.ts`). Ops cannot be generated up front because valid ids depend on the document so far, so generate *intents* and resolve them against the live document when each is applied:

```ts
type Intent = { kind: "set" | "create" | "move" | "delete" | "bad"; a: number; b: number; v: number; actor: 0 | 1 };
const arbIntent: fc.Arbitrary<Intent> = fc.record({ kind: fc.constantFrom("set","create","move","delete","bad"), a: fc.nat(), b: fc.nat(), v: fc.nat(1000), actor: fc.constantFrom(0, 1) });
// toOps(doc, intent): picks nodes as ids[intent.a % ids.length] etc.; "bad" produces an op that must fail.
const actors = [me, bot];

test("invariants hold after any sequence of batches", () => fc.assert(fc.property(fc.array(arbIntent, { maxLength: 40 }), (intents) => {
  const s = openSession(base()); const start = serialize(s.doc);
  for (const it of intents) {
    const before = serialize(s.doc);
    const r = s.apply(tx(actors[it.actor]!, toOps(s.doc, it)));
    if (!r.ok) expect(serialize(s.doc)).toBe(before);                       // atomic
    const again = parse(JSON.parse(serialize(s.doc)));                       // tree valid, round-trips
    expect(again.ok).toBe(true); if (again.ok) expect(serialize(again.doc)).toBe(serialize(s.doc));
  }
  if (intents.every(i => i.actor === 0)) {                                   // single actor: undo all restores the start
    for (let i = 0; i <= intents.length && s.undo(me); i++) {}
    expect(serialize(s.doc)).toBe(start);
  }
}), { numRuns: 200 }));

test("undo by one actor never changes a cell the other wrote later", () => fc.assert(fc.property(fc.array(arbIntent, { maxLength: 30 }), (intents) => {
  const s = openSession(base()); const lastWriter = new Map<string, 0 | 1>();   // "id/prop" -> actor
  for (const it of intents) { const r = s.apply(tx(actors[it.actor]!, toOps(s.doc, it))); if (r.ok) for (const c of r.changes) if (c.change === "set") lastWriter.set(`${c.id}/${c.prop}`, it.actor); }
  const before = s.doc; s.undo(bot);
  for (const [cell, who] of lastWriter) if (who === 0 && before.nodes.has(cell.split("/")[0] as Id)) { const [id, prop] = cell.split("/") as [Id, string];
    expect(s.doc.nodes.get(id)?.props[prop]).toEqual(before.nodes.get(id)?.props[prop]); }
}), { numRuns: 200 }));
```

- [ ] **Step 2: Run** `npx vitest run packages/core/test/session` — expected: FAIL.
- [ ] **Step 3: Implement** `session.ts`: one mutable field for the current `Doc`; history entries `{ rev, actor, label, at, forward, inverse, wrote }` where `wrote` maps each written cell to the value written; `toOps` lives in `packages/core/test/intents.ts`.
- [ ] **Step 4: Run** `npx vitest run packages/core` — expected: PASS.
- [ ] **Step 5: Commit** `feat(core): session with per-actor compare-and-restore undo`.

### Task 6: CLI

**Files:**
- Create: `packages/mcp/package.json` (name `@klein/cli`, `"private": true` until a build exists in M2), `packages/mcp/src/cli.ts`
- Test: `packages/mcp/test/cli.test.ts`, `fixtures/tx-add-card.json`, `fixtures/bad-version.klein`

**Interfaces:**
- Consumes: `parse`, `serialize`, `openSession`, `emptyDoc` from `@klein/core`.
- Produces: `klein validate <file>`; `klein apply <file> <tx.json> [--dry-run]`; `klein new <file> [--name N]`. Exit code 0 on success, 1 on a document or transaction problem, 2 on usage or I/O errors. Problems print to stderr, one per line: `<path or op index>: <code>: <message>`. `apply` prints the `TxResult` as JSON on stdout. Saving writes to `<file>.tmp` then renames.

`fixtures/tx-add-card.json`: `{ "label": "Add card", "ops": [ <the three ops from Task 4's first test> ] }`; the CLI fills in `actor` (`{kind:"user", id:"cli"}`). `fixtures/bad-version.klein` is `hello.klein` with `"version":99`.

- [ ] **Step 1: Write the failing tests** (`run(args)` is `spawnSync(process.execPath, [cliPath, ...args], { cwd: dir, encoding: "utf8" })` in a temp copy of the fixtures; `cliPath` is the absolute path of `packages/mcp/src/cli.ts`)

```ts
test("validate ok and not ok", () => {
  expect(run(["validate", "hello.klein"]).status).toBe(0);
  const r = run(["validate", "bad-version.klein"]);
  expect(r.status).toBe(1); expect(r.stderr).toMatch(/bad-file/); expect(r.stderr).not.toMatch(/\n\s+at /);
});
test("not JSON and missing file", () => {
  writeFileSync(join(dir, "x.klein"), "{nope"); expect(run(["validate", "x.klein"]).status).toBe(1);
  expect(run(["validate", "missing.klein"]).status).toBe(2);
});
test("apply writes the file and the diff touches only new lines", () => {
  const before = read("hello.klein").split("\n");
  const r = run(["apply", "hello.klein", "tx-add-card.json"]);
  expect(r.status).toBe(0); expect(JSON.parse(r.stdout).ok).toBe(true);
  const after = read("hello.klein").split("\n");
  expect(after.length).toBe(before.length + 2);
  for (const line of before) expect(after).toContain(line);
});
test("dry run does not write", () => {
  const before = read("hello.klein");
  expect(run(["apply", "hello.klein", "tx-add-card.json", "--dry-run"]).status).toBe(0);
  expect(read("hello.klein")).toBe(before);
});
test("new creates a valid file", () => {
  expect(run(["new", "fresh.klein", "--name", "Fresh"]).status).toBe(0);
  expect(run(["validate", "fresh.klein"]).status).toBe(0);
});
```

- [ ] **Step 2: Run** `npx vitest run packages/mcp` — expected: FAIL.
- [ ] **Step 3: Implement** `cli.ts` with `node:util.parseArgs`; no CLI framework. Catch all errors at the top level and map them to exit codes.
- [ ] **Step 4: Run** `npm run check` — expected: PASS, exit 0.
- [ ] **Step 5: Commit** `feat(cli): validate, apply and new`.

---

## Done when

- `npm run check` is green locally and in GitHub Actions.
- `node packages/mcp/src/cli.ts validate fixtures/hello.klein` exits 0.
- `git diff` after `node packages/mcp/src/cli.ts apply fixtures/hello.klein fixtures/tx-add-card.json` shows two added lines and nothing else.

Not in M0, on purpose: the daemon (so the CLI writes the file directly; from M2 it goes through the daemon), `gesture`, `revert`, `restore`, `copy`, instances, variables, evaluate, a published package.

## Deviations

Recorded while implementing (2026-12-17). Each is the smallest change that kept the plan's intent.

1. **Tool versions.** npm resolved TypeScript 7.0.2, Vitest 5.1.2, zod 4.6.7, Biome 2.6.11, fast-check 5.0.0 and fractional-indexing 4.0.0; all are pinned exactly. `tsconfig.base.json` also sets `target: "ES2023"` and `skipLibCheck`. fast-check 5 has no default export, so tests use `import * as fc`. Biome 2.6 formats Markdown and rewrote `docs/` on its first run, so `biome.json` excludes `**/*.md`. CI uses `actions/checkout@v7` and `actions/setup-node@v7`.
2. **`Node.props` is `Readonly<Record<string, unknown>>`**, and `Node` is not generic. The plan types `PROPS` as `z.ZodObject` per kind, which leaves `PropsOf<K>` with no information, and the plan's own tests read `props.content` and `props[prop]` on a node of any kind. Per-kind prop types can come back when `evaluate` needs them (M1).
3. **`Problem` and `ProblemCode` live in `types.ts`**, not `codec.ts`. `parse` uses `bad-file` for the header, the envelope of a node and duplicate ids, and the specific codes (`unknown-prop`, `bad-value`, `bad-parent`, `cycle`) where they apply. `validateProps` issues carry that `code` next to `path` and `message`.
4. **`order.ts` was created in Task 3**, because `parse` checks that every `order` is a valid key (`isOrder`); otherwise a later insert beside it would throw.
5. **`applyBatch` checks the shape of each op** (zod) and reports `bad-value`, since ops arrive as JSON from the CLI and later from MCP. `Op` has no `copy` and no `NodeAddr` yet (M1 and M4).
6. **Placement.** `after: null` is first; `before: null`, or neither, is last; `after` wins if both are given. A sibling named in `after`/`before` that is not a child of `parent` is `bad-value`. Siblings with equal order keys cannot be split, so a node placed after one of them goes after all of them.
7. **History entries are `{ label, inverse, wrote }`.** `wrote` maps each node the transaction touched to the node as the transaction left it (or null if it deleted it); cells are compared against that. `forward`, `rev`, `actor` and `at` were not needed on the entry (`history()` reads a separate log). Redo is the same compare-and-restore as undo, applied to the undo. Undo and redo appear in `history()` and to subscribers as `Undo: <label>` and `Redo: <label>`, and always take a revision, even when everything was skipped.
8. **Property test "undo by one actor never changes a cell the other wrote later" allows one case.** Undo compares values, as the plan and architecture §4.2 say, so if the other actor writes a cell away from the value the transaction wrote and then back to exactly that value, undo cannot tell and restores the cell. The test skips cells in that state; `session.test.ts` pins the behaviour. Two properties were added: one actor undoing then redoing everything, and any interleaving of two actors' apply, undo and redo keeping the document valid.
9. **Colours are written in upper case by `serialize`; `parse` keeps props as read**, so a lower-case colour stays lower-case in memory until saved.
10. **CLI.** `packages/mcp/package.json` has `"bin": {"klein": "./src/cli.ts"}`, so `npx klein` works in the workspace. `klein new` refuses to overwrite an existing file (exit 2). A transaction file may omit `label`.
11. **Not done, and not in this plan:** the rule in architecture §4.2 that rewrites a parent's child orders when a key passes 32 characters; renaming a node (no op carries `name` after `create`).
