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

- [x] Memoise per subtree; a new `Doc` produced by a transaction reuses the previous `Doc`'s entries except for the
  touched ids and their ancestors (and everything that depends on a changed component, variable or mode).
- [x] Property test: random transaction sequences; incremental equals full evaluate.
- [x] Bench on an idle machine: one-`set` apply p50 ≤ 100 ms and p95 ≤ 250 ms at 49,898 nodes; no regression at
  10,000 (M10: 70.8 / 79.8 ms).

### Task 2: SDK v2 and the 2026-07-28 spec

**Files:** `packages/mcp/src/server.ts`, `cli.ts`, `package.json`, `e2e/harness.ts`, contract tests.

- [x] Replace `@modelcontextprotocol/sdk` with the v2 packages; register Klein's own `tools/list` (no `$schema`,
  no `execution`) and `tools/call` (Klein's `problems` for invalid input) through public API; delete the
  `_requestHandlers` override.
- [x] Contract tests against 2026-07-28 and 2025-11-25; a test that tools/list order is stable.
- [x] Roots no longer used: the workspace root is the server's working directory or `--root`.

### Task 3: Fold the tools (19 → 16), `outputSchema`, `fit`

**Files:** `packages/host/src/tools.ts`, `server.ts`, e2e, demos, docs, eval scripts.

- [x] `klein_render_filmstrip` → `klein_render_image frames: n`; `klein_suggest_camera` → `klein_render_image
  suggest_camera: true`; `klein_export_video` + `klein_export_code` → `klein_export format: mp4 | webm | gif |
  png-seq | react | html`.
- [x] `outputSchema` on `klein_apply`, `klein_export`, `klein_job`; the rest in `klein://schema/tools.json`.
- [x] `max_px` takes `fit: width | long-edge`.
- [x] Print the tools/list token count before and after.

### Task 4: Jobs: long-poll, progress, Tasks

- [x] `klein_job wait_seconds` (≤ 25 s) returns when the job ends or the wait runs out.
- [x] Progress notifications when the call carries a progress token.
- [x] The Tasks extension on `klein_export` where the client negotiates it; `klein_job` stays the fallback.
- [x] Contract tests for each with the SDK client.

### Task 5: Bind by `$ref` and name

- [x] `bind` values take a variable id, a `$ref` created earlier in the same call, or `name:<variable name>`.
- [x] Test: one apply creates 36 variables and binds them.

### Task 6: Resolved reads

- [x] `klein_get_nodes resolved: true` returns values after variables, overrides, modes and layout.
- [x] Unit test on an instance with an overridden binding.

### Task 7: Rendered diff per transaction

- [x] `klein_render_image compare_to: <rev> | <path>` returns before, after, a heat map and the changed boxes.
- [x] `klein diff a.klein b.klein -o diff.png`, exit 1 when the images differ.
- [x] The editor's lane chip shows the thumbnail.
- [x] Golden test: a colour change gives exactly one changed box.

### Task 8: Resources and prompts

- [x] Resources `klein://docs/{ops,motion,components,variables,export,camera,devices}`,
  `klein://schema/document.json`, `klein://schema/tools.json`, `klein://doc/{path}/outline`; each docs text is
  also `klein_get_schema topic:`. Subscriptions as the SDK offers them for 2026-07-28.
- [x] Prompts `design_screen`, `make_launch_video`, `review_design`, `theme_document`.
- [x] Contract tests read every resource and render every prompt.

### Task 9: Tool modes

- [x] `klein mcp --tools design | motion | review | all` (default `all`); `review` is read, render, history and
  revert only. Test: each mode is a subset of `all`; sizes printed.

### Task 10: The Klein skills

- [x] `skills/klein-design`, `klein-motion`, `klein-review` in the npm package, with the recipes the eval's agents
  rediscovered; `klein skill install` copies them for Claude Code.

### Task 11: `klein doctor`

- [x] Checks Node, Chrome and its GPU flags, WebGL2 hardware, `klein-encode`, NVENC or x264, fonts, the port;
  exits non-zero with a fix for each missing piece. Unit tests with fakes.

### Task 12: Three-OS CI

- [x] Matrix on Linux, macOS and Windows: unit tests, the build, the CLI still golden; e2e stays on Linux. Green,
  or each per-OS gap documented here.

### Task 13: White-canvas root cause (time-boxed: half a day)

- [x] Rerun the eval's separate-client scenario (5 of 7 tabs white); record what is found either way.

### Task 14: The agent benchmark

- [x] `bench/` with the five briefs, `runone.sh` (sealed: `--tools` limited to Klein, built-in tools disallowed),
  `analyze.py` and a script check per brief for the §4.3 pass criteria; `npm run bench`.
- [x] Smoke runs (1 brief, 1 run) while developing; the full benchmark (3 × 5, Opus) once, at the end.

### Task 15: Phase acceptance

- [x] `npm run check` and e2e green; CI green on all three runners (or gaps documented); tools/list size before
  and after; the bench table at 10,000 and 49,898 nodes; benchmark per brief with cost, turns and pass/fail.

## Deviations

- **Task 0:** both failures were the test reading too early, not product bugs. M10's measure cache (8faaf68) was
  not involved: it keeps plain line data, not the Skia paragraph the caret is measured on.
- **Task 1:** the profile, not the plan, chose the work. Of the 700 ms a `set` took at 49,898 nodes, lint was
  about 537 ms (360 of it moving each measure-cache hit to the back of a 20,000-entry Map), the save about 100 ms
  (serialise 83, hash 16), and the rest the limit check, re-reading the file and the destructive dry run. So beyond
  the subtree memo in evaluate, the measure cache keeps two generations (a hit is one Map get), a save reuses each
  unchanged node's line, the limit backstop runs only after a structural op, lint measures a text layer once, the
  workspace compares file text instead of hashing it, and `klein_apply` skips its dry run when it deletes
  nothing. Change detection compares the resolved document with the last one evaluated (identity, then deep
  equality) instead of taking the transaction's touched ids: about 3 ms at 50k nodes, and right for reverts,
  undo, reloads, component, variable and override edits with no special case. Scenes and images are not memoised
  (marked `shortcut:`). The property test (random sets, creates, moves, deletes, component edits, overrides,
  variable changes, undo, redo, revert; seven targets) found one real bug, fixed: a hidden top-level frame
  evaluated as its own target kept a box. One behaviour change: a plain `set` on a document already over the size
  limits no longer fails with `limit`. Measured on the idle reference machine (nothing else heavy running, load 1.7),
  `node scripts/bench-m10.ts 10000,49900`:

  | Nodes | One `set` apply p50 / p95 | 500-op batch | `klein_check` | M10 (set p50 / p95, batch, check) |
  |---|---|---|---|---|
  | 9,998 | 14.5 / 29.5 ms | 107 ms | 4.1 ms | 70.8 / 79.8 ms, 182 ms, 44 ms |
  | 49,898 | 83.0 / 105.6 ms | 324 ms | 24.1 ms | 700 / 783 ms, 1.08 s, 522 ms |

  Targets met: ≤ 100 ms p50 and ≤ 250 ms p95 at 49,898, no regression at 10,000. Agent edit to tab paint was not
  re-measured (M10: 125 ms at 10,000).
- **Task 2:** the v2 SDK's `serveStdio` serves 2026-07-28 and 2025-11-25 from one factory; `McpServer.connect`
  alone only serves the legacy version, so the contract tests use `serveStdio` with an in-memory transport. The
  e2e harness still negotiates 2025-11-25. Every tool now refuses arguments it does not take (`bad-value`), so
  review.spec's forged `approve: true` is refused at once instead of waiting for the person.
- **Task 3:** `klein_render_image` is now read-only; png and svg files are written by `klein_export format: png |
  svg` (read-only folds only into read-only). `webm`, `gif` and `html` are not built: the sidecar encodes only
  H.264, HEVC and AV1, and codegen writes only React (HTML is M13); `png-seq` was added. To fit the budget,
  read-only tools drop `destructiveHint` and `idempotentHint` (meaningless when `readOnlyHint` is true), what
  `doc`, `limit` and `cursor` mean is said once in the server instructions, and output schemas drop
  `additionalProperties: false`. `klein_get_schema kinds` is optional when `topic` is given. tools/list (bytes / 3):

  | Point | Tools | Tokens |
  |---|---|---|
  | Before M11 (2fafda5) | 19 | 4,981 |
  | After the fold | 16 | 4,667 |
  | Final, with `resolved`, `compare_to`, `wait_seconds`, `topic` | 16 | 4,836 |
  | Mode `design` / `motion` / `review` | 15 / 15 / 10 | 4,549 / 4,665 / 2,400 |

- **Task 4:** Tasks are the SDK's experimental `TasksExtension` (in-memory store), negotiated on 2026-07-28 only;
  a 2025-11-25 client gets a plain result and uses `klein_job`. The task follows the daemon's job with 1 s
  long-polls; cancelling the task cancels the job. Progress is sent while a `wait_seconds` call waits, each time
  the frame count rises.
- **Task 5:** binding by `$ref` already worked; `name:<variable name>` was added. An unknown or ambiguous name is
  `unknown-variable`.
- **Task 6:** `resolved` covers variables, overrides and layout; modes do not exist until M12 and will be picked up
  by the resolve step when they do. Scenes are read at rest.
- **Task 7:** the pixel comparison is `diffPixels` in `packages/render/src/diff.ts` (shared by the host and the
  editor), not a new `host/src/diff.ts`. `compare_to` is 2D only (a stage or svg is refused). The thumbnail is the
  first item of the lane chip's menu, drawn when the menu opens, so the chip's layout and the lane never wait.
- **Task 8:** outline subscriptions fire only for this session's own `klein_apply` and `klein_revert`; edits from
  the editor or another session are not pushed, because the front end does not hear the daemon's other changes.
- **Task 10:** the SDK has a Skills extension (SEP-2640), so `klein mcp` serves the three skills through it; clients
  without it see them as `skill://<name>/SKILL.md` resources (not `klein://skills/`). A test fails any skill that
  names a tool or argument that does not exist. The "with the skill vs without" benchmark comparison was not run
  (spend).
- **Task 11:** `klein doctor` exits 1 on any failure; WebGL2 in software only warns. The WebGL2 probe (one headless
  `--dump-dom`, about 0.6 s) always runs. Doctor gates CI on Linux and is printed, not gated, on macOS and Windows.
- **Task 12:** the `check` job (unit tests, build, the golden still byte for byte) is green on Linux, macOS and
  Windows; klein-encode and e2e stay on Linux (FFmpeg's development libraries are one apt line there, a separate
  build elsewhere). The runners found real product bugs, fixed: Chrome looked for only on PATH (Windows and macOS
  install elsewhere), `klein-encode.exe`, a drive root accepted as a workspace on Windows, no O_NOFOLLOW on
  Windows (discovery file and asset store read through symlinks; new `openNoFollow`), a cancel that threw EINVAL,
  and the daemon holding the project folder on Windows (it now starts in the home directory). Gaps on Windows,
  each skipped with its reason: tests whose stand-in encoder, browser or `claude` is a shell script; POSIX mode
  checks; "discovery file removed on SIGTERM". Doctor was not run on a real macOS or Windows GPU.
- **Task 13 (white canvas): root cause found.** The eval's white tabs were WebGL contexts lost in Chrome's first
  second, caused by the eval's own flags, not by Klein or the separate MCP client. With `--enable-features=Vulkan`
  on the reference laptop (hybrid NVIDIA and AMD), a fresh Chrome fails to start its display compositor on Vulkan
  ("Failed to initialize vulkan surface"); the GPU process restarts and every context made meanwhile is lost.
  `shared-shot.ts` and `watch.ts` navigated right after launch; `editor-shot.ts` started a daemon in between, so its
  context came after the restart. Before M10 nothing listened for the loss: Skia compiled shaders on a dead
  context, the probe counted pictures as drawn, and the canvas stayed blank. Each hypothesis tested in Chrome 159
  with one `klein mcp` client per tab: fresh launch with the demo flags, 6 of 6 lost (M10 falls back with a
  message); same with the loss listener disabled, 3 of 3 blank with 366 shader errors and no message (the eval's
  symptoms); a 3 s wait before navigating, 3 of 3 on the GPU; 20 tabs at once with default flags, 0 white; 19
  background tabs, each drew within 1.5 s of being shown; 16 extra contexts in one page evict the editor's ("Too
  many active WebGL contexts"), M10 falls back with a message; daemon killed with tabs open, old tabs keep their
  picture and say Klein stopped answering. Fix (`a516c82` on the agent branch): the editor default-prevents the
  loss and, on `webglcontextrestored` (about 1 s later in the eval's setup), makes a new CanvasKit context, drops
  the CPU overlay and draws on the GPU again, saying so; before, the tab stayed on the CPU for the session. A GPU
  that failed its first-frame readback stays unused. Not covered: a canvas that never reaches the compositor while
  readback works (seen only in tiny test pages with the demo flags); restore after a real GPU-process crash or
  suspend. Recommendation, taken: eval and demo scripts should not pass `--enable-features=Vulkan`.
- **Task 14:** M12 features the criteria need (variants, slots, modes) are detected by property name in
  `bench/score.ts` (marked `shortcut:`); until they exist, brief 4's variant check and brief 5's mode check fail
  with "needs M12". Brief 5's "animates the real page" cannot pass before M14. The "no phase worse by 15 %" rule
  is not implemented (no stored baseline). Built-in tools, ToolSearch and the MCP resource tools are denied, so
  `klein://` docs reach a run only through `klein_get_schema topic:`; the smoke run's init event confirmed the
  agent saw exactly the 16 Klein tools. Runs that started before `60cb419` shared the person's daemon runtime
  directory; from then on each run has its own and a stand-in browser.

### The benchmark, once, at the end of M11

`npm run bench` at `0ddfd9f` on the idle reference machine, headless Claude Code 2.1.349, Opus
(`claude-opus-5-5`), sealed (`--tools ""`, built-ins denied, `--strict-mcp-config`); brief 1's boxes measured
afterwards with `node bench/score.ts … --boxes`. Every run saw exactly the 16 Klein tools and made 0 non-Klein
calls. One smoke run before it (brief 2, $1.70, 22 calls, FAIL for a hand-built card). Total spend: $30.75 for the
benchmark, $32.45 with the smoke run.

| Brief | Run | Result | Cost | Turns | Calls | Refused | What failed |
|---|---|---|---|---|---|---|---|
| 1 Landing + export | 1 | FAIL | $1.89 | 35 | 34 | 3 | boxes 69.7 % of 274 within 1 px |
| | 2 | FAIL | $2.04 | 38 | 37 | 2 | boxes 87.5 % of 281 |
| | 3 | FAIL | $1.97 | 32 | 31 | 3 | boxes 93.4 % of 301 |
| 2 Five-screen flow | 1 | FAIL | $1.65 | 25 | 24 | 0 | Progress and Weekly chart cards hand-built (slots: M12) |
| | 2 | FAIL | $1.89 | 28 | 27 | 2 | Progress and Profile cards hand-built |
| | 3 | FAIL | $1.75 | 29 | 28 | 0 | Progress card hand-built |
| 3 18 s launch video | 1 | pass | $1.47 | 37 | 36 | 0 | |
| | 2 | pass | $1.34 | 35 | 34 | 0 | |
| | 3 | FAIL | $1.45 | 42 | 41 | 0 | 41 calls (≤ 40), 6 `klein_job` calls (≤ 3) |
| 4 Design-system sheet | 1 | FAIL | $2.51 | 33 | 32 | 0 | needs M12 variants; no `resolved` reads |
| | 2 | FAIL | $2.19 | 28 | 27 | 0 | needs M12 variants; no `resolved` reads |
| | 3 | FAIL | $1.99 | 31 | 30 | 1 | needs M12 variants |
| 5 Edit someone's file | 1 | FAIL | $2.98 | 71 | 70 | 1 | needs M12 modes; the device shows a copy (M14) |
| | 2 | FAIL | $2.95 | 74 | 73 | 2 | same |
| | 3 | FAIL | $2.68 | 69 | 68 | 1 | same |

Per pass (one run of each brief): 196, 198 and 198 calls at $10.50, $10.40 and $9.84 (eval baseline: 254 calls,
$13.87, 12 refusals; v1 target ≤ 170 calls and ≤ $10). Brief 3 passes 2 of 3: 34 to 41 calls against the eval's 95,
and its polling fell from 52 `klein_job` calls to at most 6 without the brief naming `wait_seconds`. Brief 1
passed every criterion but box accuracy: its component files are all exported now (the eval lost `PricingCard`),
and override `set`s are within 30. The box gap on fresh agent pages (69.7 to 93.4 %) is wider than on the eval's
run 1 sample after M10 (97.5 %) and is not chased in M11: it is codegen fidelity, M12's layout primitives and
codegen box tests. Briefs 2, 4 and 5 fail on features planned for M12 (slots, variants, modes) and M14 (a device
showing the live page); the scorer says so per run. Agents did not reach for `resolved` reads unprompted in brief
4 (1 run of 3): the Klein skills teach it, and the with-skill comparison is the first thing to run in M12's
benchmark.

