# M11 Agent Surface Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** agents get more capability while the tool definitions stay under the 5,000-token budget, and a sealed,
repeatable agent benchmark measures the result ([v1-product.md](v1-product.md) §4). The cost of a one-`set`
apply also stops growing with the board (M10's skipped fix 8b).

**Architecture:** the MCP server moves to the v2 SDK (`@modelcontextprotocol/server` and `/client`, spec
2026-07-28, 2025-11-25 still answered) and registers Klein's own `tools/list` and `tools/call` handlers through the
public API. The tool table in `packages/host/src/tools.ts` stays the single source: folds and new arguments land
there, the server only shapes requests and answers. Resources, prompts and skills are text generated from the same
sources as `klein_get_schema`, so every fact stays reachable from a tool (mcp.md §7). Evaluate memoises each
subtree's layers per document and reuses them across transactions that did not touch them. The benchmark moves
from `docs/evaluation/` to `bench/` and runs sealed to Klein's tools.

**Tech Stack:** as M10, with the MCP SDK replaced by its v2 packages (the only dependency change).

**Spec:** [v1-product.md](v1-product.md) §4 (and §12, §13 for what M11 must not foreclose);
[../evaluation/limits-2026-12.md](../evaluation/limits-2026-12.md) (the five briefs, frictions on polling,
bindings and verification); [../research/landscape-2026-12.md](../research/landscape-2026-12.md) §5 (2026-07-28
practice); [../mcp.md](../mcp.md) §7 (resources and prompts promised); [m10-fix-first.md](m10-fix-first.md)
Deviations (8b and `fit` carried over).

## Global Constraints

- Everything in the M0 to M10 plans' Global Constraints still holds; one dark theme only.
- `tools/list` stays under 5,000 tokens (bytes / 3), measured by the existing test in `packages/mcp/test/mcp.test.ts`,
  in every mode. Order of preference for new capability: an op, an argument on a tool with matching annotations,
  a resource plus a `klein_get_schema` topic, a prompt or skill, and only then a new tool.
- Folds keep annotations: read-only folds into read-only; destructive folds into nothing.
- Agents' existing workflows keep working or are migrated in the same commit: docs, skills, demo scripts, e2e and
  the eval scripts that call a renamed tool.
- Performance numbers are recorded only from runs on an idle machine; a contended number moves no threshold.
- Root causes, not patches.

## File Structure

```
packages/core/src/evaluate.ts          per-subtree memo, reused across Docs; invalidated by touched ids and ancestors
packages/core/test/evaluate.incremental.property.test.ts   incremental equals full evaluate (new)
packages/core/src/apply.ts             bind by `$ref` and `name:<variable>`
packages/host/src/tools.ts             folds (19 → 16), klein_export, fit, wait_seconds, resolved, compare_to, outputs
packages/host/src/jobs.ts              progress listeners; waitFor(id, seconds)
packages/host/src/diff.ts              before/after/heat map and changed boxes (new)
packages/host/src/docs.ts              resource and prompt texts, shared with klein_get_schema topics (new)
packages/mcp/src/server.ts             v2 SDK; own tools/list and tools/call; resources, prompts, progress, Tasks; modes
packages/mcp/src/cli.ts                `klein mcp --tools`, `klein diff`, `klein doctor`, `klein skill install`
packages/mcp/skills/klein-{design,motion,review}/SKILL.md   the Klein skills (new, shipped in the package)
apps/editor/src/                       the lane chip shows the transaction's diff thumbnail
bench/                                 briefs, runone.sh, analyze.py, pass checks (moved from docs/evaluation, new checks)
.github/workflows/ci.yml               Linux, macOS, Windows matrix
```

## Review Focus

1. **Incremental equals full:** for any sequence of transactions, the memoised evaluate gives the same layers as a
   fresh one (property test), including after reverts, moves between parents, component edits that change
   instances elsewhere, and variable or mode changes (which touch no node id but change resolved values).
2. **No private SDK internals:** `grep -r _requestHandlers packages` is empty; the server answers both protocol
   versions; tools/list order is stable.
3. **Folds lose nothing:** every call the old tools accepted has an equivalent on the new ones, with the same
   annotations; docs, e2e, demos and skills use the new names.
4. **Budget:** the token count before and after, in every mode, is printed by the test.
5. **The benchmark is sealed:** runs are limited to `mcp__klein__*` with built-in tools disallowed; a run that calls
   anything else fails.

### Task 0: CI green on 39b7122's successor

- [x] Root-cause the two e2e failures of run 50296419329: the stand-in browser created `opened-url` before writing
  it (a test could read ""), and text.spec read the caret probe one frame early on software GL. Not M10's measure
  cache. Fixed in the harness and the spec; the assertion is unchanged.

### Task 1: Incremental evaluate (M10 fix 8b)

**Files:** `packages/core/src/evaluate.ts`, a new property test, `scripts/bench-m10.ts`.

- [ ] Memoise per subtree; a new `Doc` produced by a transaction reuses the previous `Doc`'s entries except for the
  touched ids and their ancestors (and everything that depends on a changed component, variable or mode).
- [ ] Property test: random transaction sequences; incremental equals full evaluate.
- [ ] Bench on an idle machine: one-`set` apply p50 ≤ 100 ms and p95 ≤ 250 ms at 49,898 nodes; no regression at
  10,000 (M10: 70.8 / 79.8 ms).

### Task 2: SDK v2 and the 2026-07-28 spec

**Files:** `packages/mcp/src/server.ts`, `cli.ts`, `package.json`, `e2e/harness.ts`, contract tests.

- [ ] Replace `@modelcontextprotocol/sdk` with the v2 packages; register Klein's own `tools/list` (no `$schema`,
  no `execution`) and `tools/call` (Klein's `problems` for invalid input) through public API; delete the
  `_requestHandlers` override.
- [ ] Contract tests against 2026-07-28 and 2025-11-25; a test that tools/list order is stable.
- [ ] Roots no longer used: the workspace root is the server's working directory or `--root`.

### Task 3: Fold the tools (19 → 16), `outputSchema`, `fit`

**Files:** `packages/host/src/tools.ts`, `server.ts`, e2e, demos, docs, eval scripts.

- [ ] `klein_render_filmstrip` → `klein_render_image frames: n`; `klein_suggest_camera` → `klein_render_image
  suggest_camera: true`; `klein_export_video` + `klein_export_code` → `klein_export format: mp4 | webm | gif |
  png-seq | react | html`.
- [ ] `outputSchema` on `klein_apply`, `klein_export`, `klein_job`; the rest in `klein://schema/tools.json`.
- [ ] `max_px` takes `fit: width | long-edge`.
- [ ] Print the tools/list token count before and after.

### Task 4: Jobs: long-poll, progress, Tasks

- [ ] `klein_job wait_seconds` (≤ 25 s) returns when the job ends or the wait runs out.
- [ ] Progress notifications when the call carries a progress token.
- [ ] The Tasks extension on `klein_export` where the client negotiates it; `klein_job` stays the fallback.
- [ ] Contract tests for each with the SDK client.

### Task 5: Bind by `$ref` and name

- [ ] `bind` values take a variable id, a `$ref` created earlier in the same call, or `name:<variable name>`.
- [ ] Test: one apply creates 36 variables and binds them.

### Task 6: Resolved reads

- [ ] `klein_get_nodes resolved: true` returns values after variables, overrides, modes and layout.
- [ ] Unit test on an instance with an overridden binding.

### Task 7: Rendered diff per transaction

- [ ] `klein_render_image compare_to: <rev> | <path>` returns before, after, a heat map and the changed boxes.
- [ ] `klein diff a.klein b.klein -o diff.png`, exit 1 when the images differ.
- [ ] The editor's lane chip shows the thumbnail.
- [ ] Golden test: a colour change gives exactly one changed box.

### Task 8: Resources and prompts

- [ ] Resources `klein://docs/{ops,motion,components,variables,export,camera,devices}`,
  `klein://schema/document.json`, `klein://schema/tools.json`, `klein://doc/{path}/outline`; each docs text is
  also `klein_get_schema topic:`. Subscriptions as the SDK offers them for 2026-07-28.
- [ ] Prompts `design_screen`, `make_launch_video`, `review_design`, `theme_document`.
- [ ] Contract tests read every resource and render every prompt.

### Task 9: Tool modes

- [ ] `klein mcp --tools design | motion | review | all` (default `all`); `review` is read, render, history and
  revert only. Test: each mode is a subset of `all`; sizes printed.

### Task 10: The Klein skills

- [ ] `skills/klein-design`, `klein-motion`, `klein-review` in the npm package, with the recipes the eval's agents
  rediscovered; `klein skill install` copies them for Claude Code.

### Task 11: `klein doctor`

- [ ] Checks Node, Chrome and its GPU flags, WebGL2 hardware, `klein-encode`, NVENC or x264, fonts, the port;
  exits non-zero with a fix for each missing piece. Unit tests with fakes.

### Task 12: Three-OS CI

- [ ] Matrix on Linux, macOS and Windows: unit tests, the build, the CLI still golden; e2e stays on Linux. Green,
  or each per-OS gap documented here.

### Task 13: White-canvas root cause (time-boxed: half a day)

- [ ] Rerun the eval's separate-client scenario (5 of 7 tabs white); record what is found either way.

### Task 14: The agent benchmark

- [x] `bench/` with the five briefs, `runone.sh` (sealed: `--tools` limited to Klein, built-in tools disallowed),
  `analyze.py` and a script check per brief for the §4.3 pass criteria; `npm run bench`.
- [ ] Smoke runs (1 brief, 1 run) while developing; the full benchmark (3 × 5, Opus) once, at the end.

### Task 15: Phase acceptance

- [ ] `npm run check` and e2e green; CI green on all three runners (or gaps documented); tools/list size before
  and after; the bench table at 10,000 and 49,898 nodes; benchmark per brief with cost, turns and pass/fail.

## Deviations

Filled in as the tasks land.
