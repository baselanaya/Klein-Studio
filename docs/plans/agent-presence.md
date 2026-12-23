# Agent presence: design note and plan

**Goal:** watching an agent design is the moment people share. Today a change appears in one jump, with a tinted
edge that fades; the canvas says nothing while the agent reads or writes its next call. After this, the agent is
somewhere on the canvas, what it makes arrives part by part, what it changes is wiped over, and a quiet stretch
says what the agent last did.

**What the recorded session showed** (`docs/demo/live/klein-live.mp4`, six minutes of a real model):

- 34 s of an empty canvas while the agent reads. Nothing says an agent is there.
- Gaps of 20 to 40 s while the model writes a large call. The top bar says "idle", which is wrong.
- Every transaction lands in one frame. A section of 14 layers and a sky of 120 stars look the same: a cut.

**Architecture:** three small parts, each with one job.

- `packages/host/src/activity.ts`: the daemon tells the document's tabs when an agent's tool call begins and
  when its last call in flight ends, and when the agent leaves. One typed WebSocket message, `activity`. Told and
  forgotten: no tool reads it, `tools/list` is unchanged.
- `apps/editor/src/presence.ts`: the timing model and the words. Pure, unit tested: the build-in schedule, the
  cursor's path, and each tool as a person would say it.
- `apps/editor/src/canvas.ts`: draws it in the render loop that is already there. A top-level layer that is
  building in is drawn from a few pictures in place of its one picture, and goes back to the one picture when it
  has settled. The cursor is an element over the canvas, moved by the canvas's frames, so a cursor at rest costs
  no frames.

**Spec:** [../architecture.md](../architecture.md) §8, §11, §15; [../design-system.md](../design-system.md)
(canvas table, Agent lane chip); [m3-viewer-live-agent.md](m3-viewer-live-agent.md) and
[m5-review-comfort.md](m5-review-comfort.md) Deviations.

## Directions weighed

| Direction | What a person sees | Verdict |
|---|---|---|
| A. Better marks | The change still cuts in. The tinted edge draws on, the label holds longer, the top bar says what the agent is doing. | Cheap and safe, and it fixes the wrong "idle". It does not fix the cut, and the agent is still nowhere. Kept as the floor: its top bar text is part of what was built. |
| B. Cursor and assembly | The agent has a cursor with its name, in its tint. What a transaction makes builds in, in document order, with the cursor going from part to part. What it changes is wiped over from the old picture. Between calls the cursor rests and says what it last did. | **Built.** The document on screen is always the real one, at once: the motion is how it arrives, never a delay. Each effect is tied to a fact the editor has (a transaction, a tool call). |
| C. Replay theatre | Transactions are held back and acted out: the cursor drags out each rectangle, text is typed a letter at a time. | The most watchable for ten seconds. Rejected: the screen would lag the document by seconds on a large transaction, a person could select a layer that is not drawn yet, and the 100 ms edit-to-screen budget would hold only in name. |

Two choices inside B needed their own decision.

- **What to say between calls.** The daemon knows when a call ends. It cannot know whether the model is thinking
  or has finished its turn. "Thinking" would be a guess, and wrong for 45 s after every turn. So between calls
  the cursor says what the agent did, in the past tense ("read the schema", "rendered a still"), which is always
  true, and it stays for 45 s: long enough to cover the gap before the next call.
- **Canvas or element for the cursor.** Drawn in CanvasKit, a resting cursor that breathes would repaint a
  5,000-node page 60 times a second for 45 s. As an element it rests for free, its dots animate on the
  compositor, and it sits above the empty-page card. The canvas still decides where it is, each frame it paints.

## Global Constraints

- Everything in the M0 to M17 plans' Global Constraints still holds.
- The document shown is the daemon's document from the first frame. A build-in only changes how a layer is
  drawn for under a second; hit testing, selection, the layers panel and every probe see the layer at once.
- When a build-in ends, the layer is drawn from the same one picture as before this work. A test compares the
  canvas with a fresh load, pixel for pixel.
- The person's view is never moved once they have moved it (the M3 rule). Their own edits get no agent effects.
  When they take the canvas (a pointer down, a key that changes the document), resting cursors step aside.
- `prefers-reduced-motion`: no build-in, no wipe, no glide, no dots. The same information: the change is whole
  in its first frame, the edge and label show as before, the cursor is where the change is and says the same.
- One part builds in for 320 ms. A transaction's parts start at most 70 ms apart. The whole of it is over in
  900 ms, however many layers it made: past 24 parts, layers build in runs.
- Budgets in architecture §11 hold. Nothing re-renders React per frame.
- No new dependency. No new MCP tool. `tools/list` unchanged.

## What a person sees

1. **The agent arrives.** Its first call that is about this document puts its cursor on the canvas: a pointer
   and a tag in its tint, "Claude Code reading the schema", with three dots while the call runs. Before it has
   made anything the cursor waits a little under the middle of the view. The top bar says the same in words.
2. **It reads.** A call that names layers (a still's target, `klein_get_nodes`) takes the cursor there and holds
   them in the corners of a viewfinder for as long as the call runs.
3. **It goes quiet.** The dots stop. The tag says what it did: "read the outline". It stays put.
4. **A transaction lands.** The cursor glides to it. New layers build in, in the order the page draws them: a
   frame first, then what is in it. A text is written from its first letter. A shape grows from its corner, as a
   drag would draw it. Each part's place is marked in the agent's tint, which gives way as the part arrives. The
   cursor is at the far corner of the part being placed. The step's label sits above the frame, as before.
5. **A change lands.** The old picture is wiped away left to right under the changed layer's box, behind a line
   in the agent's tint.
6. **Many layers.** 120 stars build in as 24 runs of 5 over 900 ms, and the cursor wanders the sky with them.
7. **It finishes.** The cursor rests on the last thing it touched for 45 s, then fades. A screen reader heard
   "Claude Code is working on this document" at the start and "has gone quiet after 6 changes" at the end.
8. **Looking back.** With B on a chip, Left and Right step from chip to chip and the canvas steps with them. A
   step forward replays that transaction's build-in. Right from the newest chip is back to now.

## Tasks

- [x] **Daemon.** `trackActivity` (host): per connection, calls in flight and the document last named.
  `EditorServer.activity(where, a)` sends it to the person's tabs, never to the render tab. A call that names no
  document goes where the agent last worked, or to the tabs under its roots. `klein_open_in_editor` is not told:
  showing the document is not work on it. Unit tests.
- [x] **Model.** `presence.ts`: `schedule`, `progress`, `aimed`, `glide`, `heard`, `doing`. `model.ts`:
  `present` (agents that have only read take the next tints), `statusOf` (the top bar), `replayed` (a step
  forward while looking back). Unit tests.
- [x] **Client.** `DocClient.activity`, kept from the `activity` messages and dropped when the socket closes.
- [x] **Canvas.** `setDoc(doc, page, changed, by)` takes the agent's transaction; `flash` is gone. `buildIn`
  records the new layers in runs and keeps the old picture of what changed; `drawBuild` draws them; `endBuild`
  goes back to the one picture. `presence(list)` and the cursor elements. `takeOver` where the person works.
- [x] **Chrome.** Top bar status, one live region, cursor styles, lane Left and Right, the hint in the banner.
- [x] **Tests.** `e2e/presence.spec.ts`: builds in then equals a fresh load; a change is wiped; reduced motion;
  the view is not moved; two agents, two tints; stepping replays.
- [x] **Film.** `scripts/demo-live.ts --dry` plays a session shaped like a real one (reads, quiet gaps, sections,
  120 stars, a still, a recolour) and writes beside the raw take, never over the committed film.

## Left out on purpose

- A value that morphs (a layer sliding to its new place, a number counting up). The wipe is one effect that is
  right for every kind of change; a morph needs a rule per property.
- An edge marker for a cursor that is out of sight. The cursor is on the page, so it can be off screen.
- The tool in flight for a tab that opens mid-call. It hears of the next one.
- Showing what the model is writing before it calls. MCP gives the server nothing until the call arrives.
- A new film of a real model. That is a paid run and the owner's call.

## Deviations (as built)

- **Trailer.** Commits carry `Co-Authored-By: Claude Fable 5.2`, the model that wrote them.
- **The label stays above the frame.** The note asked whether the step's label should travel with the cursor.
  It stays on the label row (the M3 rule: outside the artwork, never on it). The cursor's tag says who and what
  kind of work; the label says which step.
- **The wash is for changes only.** What an agent made used to be washed in its tint for 1.5 s. With a build-in
  that coloured each new layer as it arrived, so made layers keep the edge and lose the wash, and one under 12 px
  on screen gets neither.
- **The fit spring ends on its target.** The view's spring to fit stopped at its first pass over the target, a
  fraction of a page unit beyond it. It now ends on the fit itself. Found by the pixel comparison.
- **`--dry` writes to the work directory.** It used to overwrite `docs/demo/live/klein-live.mp4` and its poster.
- **Wide transactions are not built in.** One that changes a variable or a component redraws every layer on the
  page; it shows the edge and the label, and the cursor, with no build-in.
- **Blend modes during a build-in.** A part is faded in a layer of its own, so a blend mode inside it meets the
  page only once it has settled (a `shortcut` in `drawBuild`).
