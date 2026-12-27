# M19 Pass the Benchmark

**Goal:** every brief of the agent benchmark passes for reasons that hold for real users, and the benchmark
measures what its briefs ask. The owner's words: "we need to better improve the benchmarks ... search what are
the issues we are facing and audit the system and start fixing the findings."

**What the measurements say** (the M16 to M18 transcripts, 63 runs; the method is in Deviations):

- **The model changed under the benchmark.** The runner asked for the alias `opus`. Every M16 and M17 run used
  `claude-opus-5-5` and every M18 run `claude-opus-5-6`. Opus 5.6 makes 2.8 tool calls per response where 5.5
  made 1.35, so M18 did about the same calls in half the rounds (66 to 69 per pass against 117 to 138), for less
  money and about 300 s less wall time. The 170-call limit now counts calls a response makes at once.
- **Three of M18's eight failed runs were the scorer's errors.** Brief 1 run 3 drew 8 Lucide icons through
  `icon` ops inside scripts, which the transcript does not show. Brief 2 runs 2 and 3 were failed for
  "hand-built cards" that were a variant board, library sections and a radius swatch.
- **The real failures:** brief 1 run 2's React export puts 40 % of its boxes more than 1 px off; brief 4 run 1
  made no `resolved` read; brief 5 spends 44 to 63 ops on the dark theme against a limit of 20; no pass stays
  within 170 calls.
- **Where the calls go** (188.3 per pass in M18): 84.0 work, 41.3 verification the briefs ask for, 27.7 avoidable
  now and 35.3 avoidable with a tool change. The large items: renders of several sections of one page (23.7),
  checks that bring back the same advisories (about 10 of 15 lead to no write), one PNG export per call though
  export takes lists (9.7), applies split because a script must be alone (5.7), id lookups after scripts whose
  answers are hundreds of unnamed refs (about 6.7), and refusals (9.0).
- **What agents say** (the FRICTION section every run ends with): they cannot see what they exported (15 of 21
  runs), a deliberate overflow is an error they cannot silence (8), target-size fires on things that are not
  controls (8), reduced-motion fires on a scene that only becomes a video (9), one bad op refuses the whole
  batch (9), a variant cannot switch a nested instance's variant (6).

**Order.** The scorer and the harness first, because every later number is read through them. Then the fixes,
each in its own unit with a test that fails before it, in parallel where they do not share code. The benchmark
once, at the end.

## Global Constraints

- Everything in the M0 to M18 plans' Global Constraints still holds.
- `tools/list` stays under 5,000 tokens in every mode and persona, the preview's `_meta` included.
- A scorer change is made only where the scorer misreads a run against its brief's own words. Every such change
  has a passing and a failing seeded test, and every stored run (M13 to M18) is rescored with the old and new
  scorer; each changed verdict is checked in its file. The pass limits do not change in M19.
- No paid model run until the end. The benchmark runs once, on `claude-opus-5-6`, so it compares with M18.
- Ideas from other projects come in as ideas, never as code: Concat (AGPL-3.0) is studied by one agent and
  written up in words; Klein (MIT) is built from the write-up.

## Tasks

### Task 1: The scorer reads what the brief asks

- [x] Brief 1 counts the icons in the file, so an `icon` op inside a script counts.
- [x] Brief 2 looks for hand-built cards on the five 390 × 844 screens only, and a frame that lays out card
  instances is not a card.
- [x] Rescore M13 to M18 (105 runs): 4 verdicts change, each a false failure checked in its file.
- [x] Brief 5 counts M18's own `mode` and `bind` ops, which it missed, and names the scripts whose ops it cannot
  see. No stored verdict changes.

### Task 2: The harness

- [x] `bench/runone.sh` pins `claude-opus-5-6`. The scorer prints the model and says MIXED when runs differ.
- [x] A Rounds column and rounds per pass beside calls.
- [x] `digest.md` beside `score.json`: refusals by shape, calls by tool per brief, each run's FRICTION.
- [x] The M18 entry corrected: Opus 5.6, rounds, and what the rescoring found.

### Task 3: The React export's boxes (brief 1)

- [x] Find why 40 % of brief 1 run 2's boxes are off, fix the cause, and rerun the boxes on every stored brief 1
  run. All nine M16 to M18 runs are at 100 %; M18 run 2 was at 60.2 % and M17 run 3 at 77.3 %.

### Task 4: Refusals agents meet every run

- [x] "A variant cannot set variant" (5 runs) and "<component> holds nothing at <address>" (5 runs), with the
  hint that names a form that does not work (4 runs).
- [x] Lucide names agents expect ("person-standing", "waves", "circle-alert"), and an icon lookup an agent can
  reach through a tool.
- [x] The approval refused in a headless run (brief 4 run 3).
- [x] Stagger into an instance's layers, and the smaller refusals.

### Task 5: The theme in few ops (brief 5)

- [x] Find why no agent used `bind`, and make the short path the natural one.

### Task 6: Fewer calls

- [x] `klein_render_image` takes a list of targets, at a size the client keeps; the list forms of render and
  export are stated where agents read.
- [x] A script can stand among other ops; script answers name what they made; a copy maps old ids to new;
  a script error names its line.
- [x] klein_check: no overflow error under a clipping parent, target-size only on controls, reduced-motion only
  where it applies, scene lint over time, a way to mark one issue as intended, repeated issues as counts.

### Task 7: The stage

- [x] The camera suggestion that only centres the device or cuts it off (6 to 9 runs a milestone), the device's
  screen size agents cannot find (6), and 2D layers that draw over the 3D stage (5).

### Task 8: Acceptance

- [x] `npm run check`, build, untimed e2e (3 workers) and timed e2e (1 worker) pass.
- [x] The benchmark once, on `claude-opus-5-6`, scored with `--boxes`, with its digest.

## Deviations

- **The scorer review (Task 1).** Each failing criterion of M18 was read against its brief and checked in the
  run's own file. Brief 1's "icons from the icon op" failed run 3 with "0 icon ops; 7 ellipses of 48 px or less".
  The 7 ellipses were the points of a chart in the hero visual, and the feature cards held 8 Lucide paths made
  by `icon` ops inside `script` ops. Across every stored brief 1 run the small ellipses are window dots,
  avatars, chart points and pulses, never icons. Brief 2's "cards are instances" failed run 2 on one frame named
  "Card, tone" (a board laying out the card's variants) and run 3 on "radius-card" (a radius swatch), "Card" and
  "Card items" (a library section and its row). Brief 4 run 1 failed only "checks with resolved reads": it
  changed the brand variable once and exported a still, as the brief asks, with no change-render-revert checks.
  That criterion is the plan's own (v1-product §4.3) and is kept; so are the counts of override sets and theme
  ops, which count ops as sent and do not see a script's ops.
- **The call analysis (Task 2).** Every call of briefs 1 to 5 in M17 and M18 was classed as work, verification,
  avoidable now or avoidable with a tool change, from the transcripts alone; the scripts are kept with the run's
  notes. The model's reasoning is hidden, so every reason given for an agent's choice is inferred.
- **The boxes (Task 3).** The measurement was not at fault. Four faults in the class writer explain every
  misplaced layer, each reproduced in a small file measured in Chrome. In M18 run 2, an absolutely placed frame
  also got `relative`, which Tailwind lets win, so it sat in the flow and pushed 133 layers down; and a text set
  by a variant said the component's own words, so 28 layers had the wrong width. In M17 run 3, a column's fill
  items got a basis of 0, which CSS keeps while the column's height is not yet known (77 layers); and a nested
  instance hidden in the base but shown by a variant was dropped (2 layers). A fifth fault, a boolean property's
  layer left hidden by its variant, was found by reading code and has a test only. Two limits stay, marked as
  shortcuts: fill items in a row that hugs its width, and fill siblings with unequal padding in a column whose
  height is not decided. No stored run has either.
- **Component refusals (Task 4).** M18 read "a variant cannot set variant" as an agent's mix-up and reworded
  the hint. It was a gap: a variant could not choose a nested instance's variant, though resolve already drew
  one. The agents' detours made the designs worse: a featured card with its nested variant set on every placed
  copy, a dropped component, 8 tab instances for 4 tabs. Now a variant's address goes on through a nested
  instance, and the hint gives the `@` form that works. Replaying the transcripts' refused calls gives an
  estimate of 3 to 7 calls saved per pass.
- **Icons (Task 4).** The names agents reached for were Lucide's own, before Lucide 1.94 renamed them ("waves" is
  now "waves-horizontal"). The icon set kept the outlines and dropped the 325 old names. It keeps them now, from
  Lucide's own export map. The hint pointed at `klein://icons`, a resource the benchmark's client may not read;
  the search is now also `klein_get_schema` topic `icons:<word>`.
- **The headless approval (Task 4).** Brief 4 run 3 removed a scratch branch it had made and changed itself.
  Klein asked the client, and `claude -p` closes every question it is sent, 94 ms later; Klein read that as the
  person's no. Two changes: a cancel now says that nobody answered (it still refuses, since a person pressing
  Escape sends the same cancel), and removing a branch whose every change is the caller's own asks nobody, as
  undoing those changes would not. A consequence to know: a persona whose delete policy is `deny` may now remove
  a branch that holds only its own work.
- **The theme (Task 5).** The M18 theme ops were built on a page where each variable has one role. Brief 5's page
  names its variables by colour, and six play two roles: white is both the cards' fill and the buttons' text, so
  no one dark value fits it. Agents moved each binding with a `set`. `bind` now takes `from`, `to` and `kind`, and
  moves one role's bindings in one op: on the benchmark's page, 15 ops sent and 7 counted by the scorer, against
  the limit of 20 (measured in a test, not by a paid run).
- **Where the two met.** The component fix made the React export warn that it draws a variant's change to a
  nested instance as in the base. The box fix made the export draw a nested instance's place, size and
  visibility by variant. The warning now names only what the code still cannot draw, such as the nested
  instance's own variant.
- **Scripts (Task 6).** A script had to be alone in its call for a reason that did not hold. The real obstacle was
  ids: a dry run of the ops before a script made other random ids than the apply after it. Each call now draws one
  seed, so every run of it makes the same ids, and a script stands among other ops, sees what the ops before it
  made, and the call stays one transaction. A script answer keeps only the refs its source spells out, and lists
  what it made top levels first, with a parent id where no ref names a node. Replaying brief 4 run 3, the answers
  of its two big scripts fall from 8,644 and 7,742 characters to 4,453 and 5,222 (measured). The agent's estimate
  of calls saved is 1.3 to 3.7 a pass, net of the lookups the dropped refs may cost. Shared helpers between
  scripts (W4) are not built: later scripts repeat 10 % of earlier ones' source, and retries are where the bytes
  go.
- **Lint (Task 6).** Every state of the 21 M18 documents was rebuilt from its history (206 revisions) and linted
  with the old and the new rules. The new rules add no issue anywhere. In the final documents overflow falls from
  63 to 7, overlap from 15 to 0, reduced-motion from 9 to 0, target-size advisories from 116 to 77 and spacer
  from 20 to 11. A node's `intended` lists the codes that are the design, and a later klein_check counts the
  advisories it gave before instead of listing them again. The scorer reads no lint, so `intended` cannot move a
  verdict. Left for later: no export reads `reducedMotion` yet, so the advisory that remains for a scene shipped
  as code asks for a prop nothing uses; and the code export still makes an empty frame named "Content Button" a
  `<button>`, which lint no longer takes for a control.
- **The stage (Task 7).** The camera suggestion cut off a laptop's lid because the laptop's box was wrong: its
  centre sat 5 to 7 cm low and it was 6 to 7 cm too shallow, against the laptop the painter builds. The fit used
  the box's height alone, at 16:9 whatever the scene's shape. It now fits the device's real points, turned and in
  perspective, in the scene's shape, and three views join: `screen`, `device-left` and `device-right` (the device
  in one half, the other left for a headline). A page on a laptop was shown 1440 × 1200, the narrowest screen
  the model allows; it now takes the laptop's usual 16:10, 1440 × 900, as the docs had said. That 2D layers
  draw over the stage is now written where agents read. Letting a layer draw behind the 3D is a design change of
  about 2 to 3 days (depth of field, bloom and the floor's shadows assume an opaque stage) and waits for the
  owner; a cheaper first step is a check warning when an opaque layer covers a stage.
- **Looking (Task 6).** The task assumed the client shrinks a picture to 1,568 px. That is the API's standard
  tier; `claude-opus-5-6` is on the high-resolution tier (2,576 px and 4,784 squares of 28 px, per the vision
  docs), and 103 M18 pictures up to 2,521 px reached it unresized. So a look is now drawn as large as that tier
  keeps and no larger, and `klein_render_image` takes up to 8 targets, a PNG each, which folds a review of a
  page and its sections into one call (about 6.7 render calls a pass, inferred from the transcripts). The
  larger default costs image tokens. Priced on the M18 transcripts at Opus 5.6's cache rates, each default-size
  picture at its own size (a design 1,440 wide, a scene 1,920 x 1,080) adds $0.18 to $0.30 to a pass of briefs
  1 to 5, and $0.44 to $0.66 if every one grew to the bound; M18's dearest pass, $9.37, would be $9.67, near the
  $10 limit. It is kept because it is what agents asked for: 34 of 70 `klein_apply` renders used the default,
  and the other 36 all asked for more than it, 1,100 to 2,048 px.
  Pictures no longer show a strip of background along one edge, which three M18 runs chased, and a comparison
  shows dark text on a transparent frame. Not built: a sheet of frames decoded from a finished video. It needs
  a decode mode in `klein-encode` and output schema the `tools/list` budget cannot pay in this milestone.
- **Acceptance.** `npm run check` (1,392 tests), the build and the site build pass, and so do 204 untimed and 6
  timed e2e tests, the stage's 60 fps camera move among them. Three e2e tests followed what M19 changed on
  purpose: a phone's scroll test now scrolls a page in the phone's usual 390 x 844 screen, and two baselines of
  the change menu show the comparison's grey squares behind a transparent frame.
- **The benchmark (Task 8).** At `5e4642d`, `claude-opus-5-6` on every run, sealed, `--boxes`. 21 runs, $30.18
  (M18: $32.57).

  | Brief | Runs passed | Cost per run | Calls per run | What failed | M18 |
  |---|---|---|---|---|---|
  | 1 Landing + export | 3 / 3 | $2.27, $1.29, $1.62 | 25, 21, 30 | | 1 / 3 |
  | 2 Five-screen flow | 3 / 3 | $1.62, $1.95, $2.04 | 20, 22, 26 | | 1 / 3 |
  | 3 18 s launch video | 2 / 3 | $1.36, $1.69, $1.11 | 34, 43, 22 | run 2: 43 calls (≤ 40) | 3 / 3 |
  | 4 Design-system sheet | 1 / 3 | $1.28, $1.41, $1.56 | 20, 23, 25 | runs 1 and 3: no `resolved` read | 2 / 3 |
  | 5 Edit someone's file | 0 / 3 | $1.65, $1.87, $1.66 | 38, 40, 40 | dark theme in 24, 32 and 25 ops (≤ 20) | 0 / 3 |
  | 6 Launch video with music | 3 / 3 | $1.18, $1.43, $1.55 | 30, 35, 34 | | 3 / 3 |
  | 7 Import and HTML | 3 / 3 | $0.54, $0.50, $0.61 | 17, 14, 17 | | 3 / 3 |

  Per pass (briefs 1 to 5): 137, 149 and 143 calls in 55, 63 and 55 rounds, $8.18, $8.20 and $7.99. Every pass
  meets both limits; in M18 none met 170 calls. 15 of 21 runs pass (M18: 13), and 0 tool calls left Klein. Brief
  1's boxes are 97.7 %, 99.8 % and 100 % within 1 px. The benchmark fails on briefs 4 and 5, so the goal of this
  plan is not met. Each fails on one criterion of the v1 plan (§4.3), and the transcripts say why:
  - Brief 4 asks the agent to "change the brand colour variable once and confirm with a still". Runs 1 and 3 did
    that. They checked their bindings with plain reads (run 3 read `bind`, the fills, gaps, paddings and radii of
    each component) and made none of the change-render-revert loops the criterion was set against. The answer to
    the brand change asked for a `resolved` read in every run, but in run 1 it said that 2 nodes follow, the
    brand's swatch and its label, while every button, input and card followed: they bind role variables that
    alias the brand, and the count did not follow aliases (fixed below).
  - Brief 5: every run used `bind` with `from` and `to` (2 to 4 times) and made the dark theme in one call of 30
    to 36 ops. The page names its variables by colour, and the agents split each variable that plays two roles:
    10 to 12 new variables, one op each, then 8 to 15 bindings of single nodes (the footer, a sidebar, gradient
    stops, shadows) that no role move reached, so both versions stay driven by variables as the brief asks. The
    M19 test reached 4 counted ops by splitting one variable. The limit of 20 was set when the v1 plan expected
    one `set mode` per frame on a page whose variables each have one role; on this page, with every new
    variable counted, a theme as careful as the agents' does not fit in it.
  - Brief 3 run 2 made 43 calls in 18 rounds; the brief passes, 2 runs of 3.

  Two questions are the owner's, since the limits do not change in M19. Should brief 4 judge what the brief asks
  (every colour and spacing in the components bound, which the scorer can read in the file, and a still after the
  brand change) in place of a `resolved` read? Should brief 5 count new variables, or allow more than 20 ops for
  this page? Until the owner decides, both criteria stay as they are.

  Decided after M20, by the owner. Brief 4 now judges what the brief asks: every solid colour, padding and gap in
  the components bound to a variable, read in the file, and a still made after the last change to a colour
  variable, read in the transcript. The `resolved` read is no longer asked for. Brief 5's limit is 20 ops and 2
  more for each variable of the page that colours both text and surfaces, since splitting one takes a new
  variable and a `bind` move: 5 variables on this page, so 30. The M20 runs, rescored offline with `--boxes`:
  brief 4 goes from 1 of 3 to 3 of 3, and brief 5 from 0 of 3 to 2 of 3 (30, 33 and 24 ops). Every brief now
  passes, and the benchmark still fails on one pass of 179 calls, over the limit of 170.
- **After the benchmark.** Two fixes the run found, measured by tests, not by a paid run:
  - The answer to a change now counts what follows it as drawn: through every variable that aliases a changed
    one, in any mode, and into the layers of instances, named by the instance. A variant that drops the binding
    is not counted. On the M18 fixture, 28 nodes follow a change to `color/ink` where 17 bind it directly; a test
    that compares the drawn document before and after the change agrees.
  - The scorer counted the mobile page's mode, given spacing numbers only, and the frame that picks it as theme
    ops: 2 in every run, from item 2 of the brief. A mode given numbers only is now left out. The M19 runs,
    rescored with the old and the new scorer: brief 5's counts go from 26, 34 and 27 to 24, 32 and 25, and no
    verdict changes. The M13 to M18 transcripts were lost before this change, so only M19's runs were rescored.
    M18's counts were 44 to 63, which 2 ops a run cannot bring under 20.
- **Flaky tests.** A daemon test slept 30 and 50 ms for events and failed one run in three while other test
  runs loaded the machine, on m19 as on every branch. It now waits for the events. A Figma client test expected
  exactly one request at its test server and once heard a stray one under load; it now asserts what it is
  for, that a redirect's target is never asked. The pack test failed 2 times in 10 on this machine: a pack's
  MP4 and an export of the same scene differed, one file another size (732,124 bytes against 1,841,740) and
  every frame at 46 to 51 dB, as two encodings of one frame do. klein-encode falls back to software when NVENC
  does not open, and the test compared bytes as if one encoder always made both. That is likely, not proven:
  6 runs that logged the encoder all used NVENC and matched. The test now compares bytes when both name one
  encoder and asks for 40 dB otherwise, naming both, so the next mismatch says which it was.
  After the benchmark, the launch kit's hero-shot snapshot failed once in two full runs on three workers: 5 % of
  its pixels differed, all on edges and in the floor's shadow, and it passed alone three times and in the next
  full run. That reads as another rasterizer under load, which is a guess. The test is skipped on CI, which has
  no GPU.
- **Concat (ideas only).** One agent studied Concat, an AGPL-3.0 video editor with an MCP surface, for ideas. No
  code or close translation of its code comes into Klein. It will not fix the call count: its tool list alone is
  about 63,000 tokens, against Klein's 5,000. Its ideas, ranked by what they cost Klein:
  - Show the agent the file it exported: a done video job answers with a sheet of frames decoded from the file
    and facts measured on it. This answers the top FRICTION cluster (W1, 15 of 21 M18 runs).
  - The soundtrack as data for agents (loudness, onsets, tempo, beats), then beat marks and snapping in the
    timeline.
  - Timed text: a stagger by word, a captions op that takes cues or a .vtt file, and a .vtt beside video exports.
  - Retiming many blocks in one op, where one M18 apply held 12 retime sets.
  - Sound in the editor's playback, with the export's own gain and fade rules.

  Defects it found in Klein: a strip of background at a sheet's edge (D1) and compare sheets on a dark ground that
  hid dark text (D6), given to the render task; `klein_job` called destructive in mcp.md though a cancel takes
  away only its temp file (D7, fixed in the docs); the browser export writes no sound (D3, checked: it is the
  hosted demo's export and the dialog's "this browser" choice, not the only one on Linux, since the daemon falls
  back to x264). The other four (alpha in opaque outputs, no retry after an encoder crash, odd GIF rates, time
  origins) are unverified and wait for a later milestone. The docs' reason for cutting voiceover is corrected:
  offline models exist, at 0.3 to 1.1 GB with ONNX Runtime.
- **The pass limit.** M19 keeps calls ≤ 170 and cost ≤ $10 per pass. Rounds, cost and wall time measure what
  the limit was set for (v1-product §4.3, set when one call was one round) better than calls do with a model
  that calls tools in parallel. Whether a later milestone gates on rounds is the owner's call.
