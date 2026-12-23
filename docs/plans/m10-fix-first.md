# M10 Fix First Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** every bug the limits evaluation reproduced is fixed, the hard limits agree with each other, and the cost
of an agent call stops growing with the document ([v1-product.md](v1-product.md) §3).

**Architecture:** no new layer. Each fix lands where its cause is: the job queue (one export per document), the
resolve stage (bind maps merge per path), lint (time-aware, export limit, scoped), codegen (whitespace, line height,
hidden layers, warnings), the workspace (a persisted history journal beside the write-ahead journal), the host's
render routing (the stage painter for filmstrips and `apply`'s render), the editor's surface (a first-frame probe
and a CPU fallback), and evaluate (a shaped-paragraph cache, per-subtree memoisation). Lightest first, so each
commit is useful on its own; the browser and performance work comes last.

**Tech Stack:** as M9. No new runtime dependency.

**Spec:** [v1-product.md](v1-product.md) §3; [../evaluation/limits-2026-12.md](../evaluation/limits-2026-12.md)
(bugs 1 to 8, frictions 2, 3, 11, 12, Part 2 scale and robustness); [../mcp.md](../mcp.md) §6 (one job per
document); [../architecture.md](../architecture.md) §6 (evaluate), §11 (budgets).

## Global Constraints

- Everything in the M0 to M9 plans' Global Constraints still holds; one dark theme only.
- The MCP tool list does not grow and its definitions stay under 5,000 tokens (bytes / 3). New behaviour arrives as
  arguments, refusal codes and answer fields (M11 restructures the list).
- Files written before M10 keep their meaning. In particular an instance's `bind: {}`, which used to drop every
  inherited binding, still does.
- Performance numbers are recorded only from runs on an otherwise idle machine. A number taken while another heavy
  process runs is not recorded and does not move a threshold.
- Root causes, not patches: a fix that hides a symptom (a retry, a sleep, a wider tolerance) needs a line in
  Deviations saying why.

## File Structure

```
packages/host/src/jobs.ts              Job.doc; jobs.of(doc)
packages/host/src/tools.ts             busy refusal; apply render and filmstrip through the stage painter; hints
packages/core/src/schema.ts            bind values may be null; MAX_SCENE_SECONDS shared with export
packages/core/src/resolve.ts           bind maps merge per path on instances and overrides
packages/core/src/apply.ts             unknown-variable; NodeAddr bind overrides merge; finite numbers, no control chars
packages/core/src/lint.ts              export-limit; overlap and overflow only between layers visible together; scoped
packages/codegen/src/index.ts          whitespace-pre-wrap, per-line heights as Skia rounds them, hidden layers, warnings
packages/host/src/workspace.ts         history journal: rev and last 500 transactions per real path and content hash
packages/core/src/session.ts           openSession({ history }) restores the lane, revert and undo from the journal
packages/host/src/still.ts             filmstrip sheet from painted stage frames
packages/render/src/paint.ts           toSheet takes painted pictures; shaped-paragraph cache
packages/core/src/evaluate.ts          per-subtree memo invalidated by touched ids and their ancestors
apps/editor/src/canvas.ts              first-frame pixel probe, context-loss and shader-failure message, CPU fallback
e2e/stage-render.spec.ts               filmstrip and apply render of a phone scene against render_image (new)
e2e/blank-canvas.spec.ts               forced context loss: message within 1 s, canvas painted (new)
scripts/bench-m10.ts                   the four timings of fix 8 on the 49,898-node board (new)
```

## Review Focus

1. **Bind merge and old files:** `bind: {}` on an instance still drops every inherited binding; `{path: null}`
   drops one; a non-empty map merges (Task 2 tests, codegen snapshot unchanged).
2. **History restore never lies:** history is restored only when the file's hash equals the journal's last hash;
   otherwise a new epoch starts above the last revision, so no pre-crash `base_rev` can match again (Task 5).
3. **The stage painter on a dry run:** a dry run's preview is not the live document the render tab paints, so
   `apply` with `dry_run` and `render` of a stage scene says so in `render_error` rather than painting the wrong
   document (Task 7).
4. **Incremental evaluate equals full evaluate** after any random sequence of transactions (Task 9 property test).
5. **Refusals carry hints:** every new code (`busy`, `unknown-variable`) has a hint (the tools test checks hints are
   non-empty).

---

### Task 1: One export job per document (fix 4)

**Files:** `packages/host/src/jobs.ts`, `tools.ts`, `packages/host/test/tools.test.ts`.

- [x] Test (red first): two `klein_export_video` calls back to back on one document; the second is refused with
  `busy`, its message names the first job's id, its hint points at `klein_job`; after the first ends, a new export
  is accepted; `klein_job` never returns the document's absolute path.
- [x] `Job.doc` (the real path) and `jobs.of(doc)`, the queued or running job of a document. The tool refuses
  before starting; `klein_job` strips `doc` as it strips `root`.
- [x] Commit `fix(host): one export job per document; a second is refused as busy, naming the first`.

### Task 2: Bind overrides merge per path (fix 3)

**Files:** `packages/core/src/schema.ts`, `resolve.ts`, `apply.ts`, `types.ts`; tests in `resolve.test.ts`,
`components.test.ts`, `components.property.test.ts`.

- [x] Tests (red first): the eval's repro (component root binds fill and radius; the instance rebinds fill; the
  radius variable set to 40) gives radius 40 on the instance; the same for an override of a child (`o:dot:bind`);
  `{radius: null}` drops one inherited binding and lint does not call it an orphan; `{}` drops all, as before; a bind
  to a missing variable or to a node that is not a variable is refused with `unknown-variable`, also through a
  NodeAddr; two NodeAddr bind sets accumulate.
- [x] Property test: after any sequence of per-path overrides applied through `applyBatch`, every path not
  overridden resolves to the component's variable, a path set to null shows the plain value, and the rest show the
  last override's variable.
- [x] `bind` values are `id | null`. resolve overlays an instance's (or override's) bind map on the component's per
  path, an empty map still replacing all; `null` entries are skipped. apply checks each bind target and merges a
  NodeAddr bind set with the override already there. `unknown-variable` gets a hint; `klein_get_schema`'s system
  notes say how merging works.
- [x] Commit `fix(core): bind overrides merge per path; null drops one binding; unknown variables are refused`.

### Task 3: Export limit and time-aware scene lint (fix 9)

**Files:** `packages/core/src/schema.ts`, `limits.ts`, `lint.ts`, `packages/host/src/video.ts`, `tools.ts`; tests in
`lint.test.ts`, `tools.test.ts`.

- [x] Tests (red first): a 121 s scene reports `export-limit` in every apply that touches it and in `klein_check`;
  a 120 s scene does not; two texts at the same place that are never visible at the same time (one fades out at
  2 s, the other fades in at 2 s) report no overlap, and the same two visible together do; run 3's sample file
  (`docs/evaluation/samples/run3-launch.klein`) no longer reports overlap between its title and closing cards (it
  reported 5 overlaps before; `packages/host/test/lint-samples.test.ts`, real text measurement). `klein_apply` lints
  each scene it touched as well as each screen.
- [x] `MAX_SCENE_SECONDS = 120` in core, used by the scene schema's comment, export and lint (the schema keeps 3,600 s
  so long scenes can be drafted; the lint says they cannot be exported). Scene lint samples the scene at 0, every
  block's start and end and the midpoints between them (at most 64 times), and checks overlap and overflow among the
  layers visible (opacity above 0.01) at each time; issues are kept once per node and code.
- [x] Commit `fix(core): one scene length limit shared with export; scene lint only compares layers visible together`.

### Task 4: Code export matches the rendered boxes (fix 7)

**Files:** `packages/codegen/src/index.ts`, `packages/host/src/tools.ts` (`warnings` on `klein_export_code`),
`packages/codegen/test/codegen.test.ts`.

- [x] Tests (red first): a text `"a  ·  b"` exports with `whitespace-pre-wrap` and keeps both spaces; a multi-line
  text's line height is exported as the pixel value Skia lays each line at, so line `n` of a 20-line paragraph starts
  where Klein draws it (unit test against `env.text.measure`); a hidden layer (`visible: false`) is not exported (it already was not: the test guards it); a
  component that is inlined and a frame with absolute children in auto layout produce `warnings`, and the eval's
  run 1 landing page lists `PricingCard` as inlined (it is written out in full
  because it overrides nodes inside a nested instance). `klein_export_code` returns the list as `warnings`.
- [x] Commit `fix(codegen): keep spaces, match Skia's line heights, skip hidden layers, return warnings`.
- [x] The box check (`scripts/boxes.ts` on run 1's landing page: ≥ 280 of 285 boxes within 1 px, max delta ≤ 2 px)
  needs a browser: run it when the machine is free and record the numbers in Deviations.

### Task 5: Revisions and history survive a restart (fix 5)

**Files:** `packages/host/src/workspace.ts`, `packages/core/src/session.ts`; tests in `workspace.test.ts`,
`session.test.ts`.

```ts
// one line per committed transaction, appended after the file is saved
type Logged = { rev: number; actor: Actor; label: string; at: number; ids: Id[]; ops: ResolvedOp[];
                inverse: ResolvedOp[]; reverts?: number; unreverts?: number; hash: string /* file after it */ };
export function openSession(initial: Doc, opts: { mint?; rev?: number; history?: readonly Logged[] }): Session;
```

- [x] Tests (red first), with a simulated restart (a second `openWorkspace` on the same journal directory, the
  first one dropped without closing): `rev` continues; `history()` is the same; `klein_revert` and `restore` reach a
  revision from before the restart; the person's undo and redo work on pre-restart transactions; after the file is edited
  by something else while no daemon runs, `rev` is above the old last revision, history is empty, and a pre-restart
  `base_rev` gets `stale-rev`. The journal keeps the last 500 transactions; it stays at most 1,000 lines after 1,200 commits.
  Property test (`session.property.test.ts`): after any mix of applies, undos, redos and lane reverts by two actors,
  a session reopened from its log has the same history, and any further steps give both the same document.
- [x] `openSession({ history })` rewinds the current document through the logged inverses, replays the forward ops
  to rebuild stamps, lane entries and both undo stacks (undo, redo and revert records are run again through the
  same compare-and-restore), and checks
  that the replay lands on the current document; if it does not, the history is dropped and only `rev` is kept.
  `SessionEvent` carries `inverse` so the workspace can log it.
- [x] The workspace appends one line per commit to `<journalDir>/<sha(real)>.history.jsonl` after saving, with the
  saved file's hash, and rewrites it to the last 500 lines when it passes 1,000. On open it restores when the last
  line's hash is the file's; otherwise it starts a new epoch at the last revision + 1.
- [x] Commit `fix(host): revisions and history survive a daemon restart; an external edit starts a new epoch`.
- [x] The eval's kill -9 script (`docs/evaluation/scripts/robust.ts.txt`) and the idle-exit check of
  `editor-run5.jpg` run when the machine is free.

### Task 6: Papercuts

**Files:** `packages/host/src/sandbox.ts`, `tools.ts`, `still.ts`, `packages/core/src/schema.ts`, `limits.ts`,
`packages/mcp/src/server.ts`, `apps/editor/src/canvas.ts`; one test each.

- [x] `save_as` accepts sub-folders (`shots/home.png`, created inside `klein-out/`) and `@` (`icon@2x.png`); `..`,
  dot-names and absolute paths are still refused.
- [ ] Deferred to M11 (see Deviations): `max_px` gets `fit: "width" | "long-edge"` (default long-edge); a 390 px wide page with `fit: "width"` and
  `max_px: 390` renders 390 px wide.
- [x] Non-finite and huge numbers (`|x| > 1e7`) and control characters other than newline and tab in text are refused
  with `bad-value`.
- [x] The `limit` hint stops saying "split the work": it says what the limit is and that it is per document.
- [x] The SDK's own argument validation errors come back as Klein's `problems` (`bad-value`, the path, a hint).
- [x] `klein_job` reports `bytes` (the file's size) and `duration` (seconds of video) once done.
- [x] `klein_get_nodes` with `props` keeps `o:` override keys of an instance when `props` names the prop.
- [x] Canvas frame labels no longer overlap when frames sit close together: a label is cut to the frame's width
  and skipped when it would overlap the previous label on its row.
- [x] Commit per item or per small group, each `fix(...)`.

### Task 7: The stage in filmstrips and in apply's render (fixes 1 and 2)

**Files:** `packages/host/src/tools.ts`, `still.ts`, `packages/render/src/paint.ts`; `e2e/stage-render.spec.ts`.

- [x] `toSheet` takes optional painted pictures (PNG bytes per frame) and draws a picture fitted into its cell in
  place of the frame's background and layers.
- [x] `klein_render_filmstrip` of a scene with a stage asks the stage painter (the render tab) for each time and puts
  the pictures on the sheet; `klein_apply` with `render` of a stage scene uses the stage painter; a dry run with a
  stage scene says in `render_error` that a preview's stage is not painted; `klein_render_image` of a stage, camera
  or device renders its scene.
- [x] Unit tests with a stand-in painter (the host tests' `editor.paint`): the filmstrip asks for each time and the
  sheet holds the stand-in's pixels; apply's render goes to the painter for a stage scene.
- [x] e2e (`e2e/stage-render.spec.ts`, passing): a filmstrip of a phone scene; each frame matches
  `klein_render_image` at the same `t` at ≥ 40 dB PSNR, and no frame equals the bare background. The same for
  `apply` with `render`. Runs when the machine is free.
- [x] Commit `fix(host): filmstrips and apply's render paint the 3D stage; a stage node renders its scene`.

### Task 8: A blank canvas is detected, explained and replaced (fix 6)

**Files:** `apps/editor/src/canvas.ts`, `apps/editor/src/ui/` (the message), `e2e/blank-canvas.spec.ts`.

- [x] After the first paints on a GPU surface, read back one pixel of a known colour (the pasteboard); listen for
  `webglcontextlost`. (A shader that fails to compile shows up as a frame that does not read back, so the readback
  covers it; no console hook.) On any of them show a
  message in the canvas area ("The GPU canvas failed; drawing on the CPU instead") and remake the surface with
  `MakeSWCanvasSurface`. As built: a canvas that has given a WebGL context cannot give a 2D one, so the CPU draws
  on a second canvas laid over the first with `pointer-events: none`; `probe.fallback` says why.
- [x] e2e (`e2e/blank-canvas.spec.ts`, passing; two tests: a lost context, and readbacks that come back white): force context loss with `WEBGL_lose_context`; the message appears within 1 s and a pixel probe shows the
  canvas painted. Runs when the machine is free, with `watch.ts` for 20 tabs (0 white canvases without a message).
- [ ] The root-cause hunt for 5 of 7 tabs from a separate MCP client stays its own time-boxed task (half a day),
  results in Deviations.
- [x] Commit `fix(editor): probe the first frame; on GPU failure say so and draw on the CPU`.

### Task 9: Agent calls stop growing with the document (fix 8)

**Files:** `packages/render/src/paint.ts`, `packages/core/src/evaluate.ts`, `lint.ts`, `packages/host/src/tools.ts`;
tests in `evaluate.property.test.ts`, `lint.test.ts`, `packages/render/test/`; `scripts/bench-m10.ts`.

- [x] (a) Shaped-paragraph cache in `measure`, keyed by content, font, size, weight, line height, align and width
  (letter-spacing joins the key when M12 adds it), bounded (LRU, 20,000 entries). Unit test: equal results with and
  without the cache, and a second measure of the same run does not shape again. As built it caches the measure
  (sizes and lines), not the Skia paragraph, and replaces the editor's own `remember` wrapper, which held the
  same cache for the editor only.
- [ ] (b) Not built: the bench meets every target without it (see Deviations). Incremental evaluate: evaluate memoises each top-level subtree's layers per `Doc`; a new `Doc` reuses the
  previous one's entries for subtrees no transaction touched (touched ids and their ancestors invalidate). Property
  test: after any random sequence of transactions, incremental equals full evaluate.
- [x] (c) `apply` lints only the subtrees it touched (it already picks screens; it stops re-evaluating untouched
  ones); `klein_check` lints everything from the same caches. Test: scoped lint equals full lint on the touched
  screens. As built: apply already linted only the screens and scenes a transaction touched; what grew with the
  document inside lint was the text overlap check, every text against every other. It now uses a grid, with a
  property test that it gives the same issues as the check of every pair.
- [x] `scripts/bench-m10.ts` (written; smoke-run at 60 nodes only, numbers not kept) builds the eval's 49,898-node board and records: one-`set` apply p50 and p95, a 500-op
  batch, `klein_check` (in-process, no daemon), and agent edit to tab paint at 10,000 nodes (that one with the
  browser, `docs/evaluation/scripts/scale.ts.txt`). Targets: ≤ 100 ms and ≤ 250 ms, ≤ 1 s, ≤ 2 s,
  ≤ 300 ms. Measured only on a free machine; the numbers go into Deviations.
- [x] Commit per part (a), (c), then the bench script; (b) not needed (Deviations).

### Task 10: Phase acceptance

- [x] `npm run check` and `npm run e2e` green (561 unit tests, 77 e2e); `repro.ts` shows bugs 1, 2 and 8 fixed,
  bug 3 by unit and property tests, 4 and 7 by unit tests and `robust.ts`, 5 by `e2e/blank-canvas.spec.ts`, 6 by
  `boxes.ts`; the fix 8 table is in Deviations; mcp.md §17 and the tool hints cover `busy`, `unknown-variable`,
  bind merging, `bytes` and `duration`. `fit` moved to M11.

## Deviations

Filled in as the tasks land.

- **Task 5:** the history log lives in `<journalDir>/history/`, separate from the write-ahead journal (which is
  still deleted after each save). Each journal line carries the whole transaction, so one journalled but not yet
  saved when the daemon died is replayed into the file and into the history log. Idempotency keys are not restored.
  Verified with the eval's kill -9 script: 80 batches acknowledged, all on disk, the restart at rev 389 with the
  lane's last entries `389: stream 80`, `388: stream 79`; before M10 the restart was at rev 0 with no history.
- **Task 2:** an instance's `bind: {}` keeps its pre-M10 meaning (drop every inherited binding). The sample
  `fixtures/settings-system.klein` uses it on its toggles, and a per-path merge alone would have changed how they
  look. A non-empty map merges per path; `null` drops one path.
- **Task 6:** `fit: "width" | "long-edge"` on `max_px` is deferred to M11. The tool definitions measure 4,981 of
  the 5,000-token budget, and the new input does not fit; M11 restructures the tool list and takes it then. The
  `save_as` path rule as built: up to four segments, each `[A-Za-z0-9@][A-Za-z0-9@._-]*`, at most 200 characters;
  sub-folders are made inside `klein-out/` and a symlink on the way is refused.
- **Task 8:** the CPU fallback draws on a second canvas laid over the GPU one, because a canvas that has given a
  WebGL context cannot give a 2D one. Shader failures are caught by the readback, not a console hook.
- **Task 9:** (b), incremental evaluate per top-level subtree, is not built. The eval measured text shaping as
  2,318 of the ~2,400 ms of an evaluate of 5,000 nodes, and its board is a single top-level frame, so a
  per-top-level memo would not help it. With (a), the lint grid, and one more fix the bench found (a create built
  and sorted a child index of the whole table to find its place; now one pass), every target at 10,000 nodes is
  met, so (b) waits for a profile that asks for it. Measured on the idle reference machine (16 cores, a discrete GPU
  laptop GPU), `scripts/bench-m10.ts` in-process and `scale.ts` through the daemon and the editor:

  | Nodes | One `set` apply p50 / p95 | 500-op batch | `klein_check` | Agent edit → tab paint | Before M10 (set, check) |
  |---|---|---|---|---|---|
  | 1,000 | 6.9 / 10.1 ms | 141 ms | 5.1 ms | 27 ms | 0.31 s, 0.30 s |
  | 10,000 | 70.8 / 79.8 ms (daemon: 94, 140 ms) | 182 ms | 44 ms (daemon: 68 ms) | 125 ms | 3.2 s, 3.2 s |
  | 49,898 | 700 / 783 ms | 1.08 s | 522 ms | not measured | 19.5 s, 18.2 s |

  Targets at 10,000 nodes: apply ≤ 100 ms p50 and ≤ 250 ms p95, batch ≤ 1 s, check ≤ 2 s, tab paint ≤ 300 ms: all
  met. At 49,898 a `set` is still linear in the board (evaluate and lint of the one top-level frame it is in).
- **Task 4:** the box check on run 1's landing page against Chrome gives 278 of 285 boxes within 1 px (target
  280), max delta 1.8 px (target 2), mean 0.26 px; before M10: 126, 15.1 px, 2.85 px. Running it found one more
  cause, fixed: an instance that overrode a text's size kept the component's pixel line height. The 7 left are
  sub-pixel: Klein rounds a hugging text's width up to a whole pixel and the browser does not, and four such
  links in a centred row add up to 1.8 px. Writing fixed widths on text would close it and make the code worse.

### Checks run once the machine was free

The owner's machine was busy for most of this phase; these ran after it was free, on the reference machine.
The eval scripts are stored as `.txt`; each is copied to `test-results/klein-eval/<name>.ts` and run from the
repository root with `node`.

1. `npm run e2e` (it builds first): 77 of 77 passed, including `e2e/stage-render.spec.ts` (fixes 1 and 2: each
   filmstrip frame and apply's render match `klein_render_image` at ≥ 40 dB) and `e2e/blank-canvas.spec.ts`
   (fix 6: a lost context and white readbacks both fall back to the CPU, say so, and keep drawing).
2. `repro.ts`: apply's render of a stage scene is now the same picture as `klein_render_image` (bug 2); the
   filmstrip and a stage node render (bugs 1 and 8); `klein_job` reports `bytes` and `duration`.
3. `boxes.ts docs/evaluation/samples/run1-landing.klein n_kafkhj out.json`: see Task 4 above.
4. `robust.ts` (kill -9 while 100-node batches stream in): 80 batches acknowledged, none lost, the file valid,
   the restart at rev 389 with the lane intact (before M10: rev 0, history empty); kill -9 during an export
   leaves no stray encoder or Chrome and no partial file. It first found the crash-window gap in fix 5, fixed.
5. Twenty editor tabs, one document each, opened one after another and looked at again at the end: 20 of 20
   drew the document on the GPU, none fell back. The eval's white tabs came from a separate MCP client and did
   not reproduce here; the fallback now covers them if they recur, and the root-cause hunt stays its own task.
6. `node scripts/bench-m10.ts 1000,10000,49900` and `STEPS=1000,10000 node scale.ts`: the table in Task 9.
