# M5 Review, Text and Layout Comfort Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** agent work can be reviewed (accept, revert, before and after, approval for destructive transactions), and designing a real screen by hand is comfortable (typing on the canvas, auto-layout and sizing controls, snapping, alignment, copy and paste, a command palette).

**Architecture:** The Session learns who wrote each cell last: a write stamp (actor and sequence) per cell, restored together with the value when a transaction is taken back, so undo and the new out-of-order `revert` decide by stamp, not by comparing values. The daemon still owns the Session; a tab gains three requests (`revert`, `at`, `approve`) and one setting (`approvals`). A destructive `klein_apply` is found by a dry run (it deletes a page), then waits in the daemon for a tab's answer; the answer can only arrive over a tab's WebSocket, which an MCP client cannot open. Everything on the canvas that is geometry (snapping, distances, align, distribute, paste) is pure code beside `manip.ts`; typing goes through one hidden `<textarea>` whose value is previewed into the document on every `input` event, so the browser owns IME, clipboard and selection.

**Tech Stack:** as M4. No new dependency: the approval prompt and the command palette are native `<dialog>`; the chip menu is the Radix dropdown already installed.

**Spec:** [../roadmap.md](../roadmap.md) M5; [../architecture.md](../architecture.md) §4.2, §4.3, §10; [../mcp.md](../mcp.md) §6; [../design-system.md](../design-system.md) (canvas table, Command palette, Dialog, Agent lane chip); [m4-direct-manipulation.md](m4-direct-manipulation.md) Deviations.

## Global Constraints

- Everything in the M0 to M4 plans' Global Constraints still holds.
- A tab may also send `{ type: "revert", n, rev }`, `{ type: "at", n, rev }`, `{ type: "approve", id, allow }` and `{ type: "approvals", value: "ask" | "auto" }`. All arrive on the WebSocket that already passed Host, Origin and the session cookie; none is reachable from an MCP tool. No new HTTP route.
- Destructive means structural (mcp.md §6): the transaction deletes a page, or it is `klein_revert` with `to_rev`. With a tab attached and the setting `ask` (the default) the call waits up to 25 s; then `approval-pending`; a denial is `approval-denied`. With no tab, or `auto`, it applies.
- An agent can never approve: the decision is read only from a tab message, and the actor of a tab is fixed by the daemon.
- Ultramarine is the person (selection, guides, distances, caret), rose is agents (chips, the approval prompt's agent mark), gold is time (unused here). Colours and sizes from `@klein/tokens` only.
- One gesture is one undo step: a text editing session (focus to blur) is one transaction.
- Snap threshold 6 px on screen; guides 1 px `guideSnap` with 4 px ticks, only while dragging; Ctrl held turns snapping off for that drag (Alt is the distance readout).
- New surfaces pass axe with zero violations and have baselines in light and dark.
- Tests start and stop their own daemons and browsers; nothing is left running.

## File Structure

```
packages/core/src/session.ts          write stamps; revert(actor, rev); at(rev); HistoryEntry.reverts/unreverts/skipped
packages/core/src/replica.ts          txOf carries the new history fields
packages/host/src/editor.ts           tab: revert, at, approve, approvals; EditorServer.approve()
packages/host/src/tools.ts            destructive check and wait in klein_apply and klein_revert(to_rev)
packages/mcp/src/cli.ts               passes editor.approve into Ctx
apps/editor/src/doc-client.ts         revert(rev), at(rev), approvals; pending approval requests
apps/editor/src/snap.ts               pure: snapMove, snapPoint, distances
apps/editor/src/manip.ts              + alignOps, distributeOps, duplicateOps, wrapOps
apps/editor/src/clipboard.ts          pure: copyData(doc, ids), pasteOps(data, parent)
apps/editor/src/text-edit.ts          the hidden textarea and the editing session
apps/editor/src/actions.ts            every action once: id, label, keys, enabled, run (keys and palette share it)
apps/editor/src/canvas.ts             guides, distances, caret, text editing, duplicate/copy/paste keys, peek mode
apps/editor/src/ui/lane.tsx           chip states, menu (accept, revert, before), kept list, Accept all
apps/editor/src/ui/approval.tsx       the approval prompt (<dialog>) and the ask/auto setting
apps/editor/src/ui/palette.tsx        the command palette (<dialog>, combobox, listbox)
apps/editor/src/ui/inspector.tsx      align row, auto-layout section, sizing modes
e2e/review.spec.ts                    revert a chip; approval allow, deny, auto, bypass attempts
e2e/text.spec.ts                      typing and IME composition on the canvas
e2e/rebuild.spec.ts                   the settings screen rebuilt by hand, steps counted
scripts/demo-m5.ts                    docs/demo/m5-*.png and m5-review.webm
```

## Review Focus

1. **A→B→A by another actor.** The person moves a layer, an agent moves it away and back: the person's undo must leave it alone and say so (Task 1 property test). The same for a chip revert.
2. **Undo after undo.** Create, set, undo, undo: the second undo must still delete the layer (stamps go back with values) (Task 1).
3. **An approval nobody answers, or answered late.** The call returns `approval-pending` at the timeout; a later Allow lets the identical retry through once; a later Deny refuses the retry (Task 2).
4. **An agent trying to approve itself.** A raw WebSocket without the cookie, with another Origin, and an MCP call with extra arguments: none approves (Task 2 unit, Task 3 e2e).
5. **Composition that is cancelled, and text emptied.** A composition that ends with nothing inserts nothing; a text edited to empty keeps the layer with empty content only if it had content before, else the new layer is removed (Task 4).

---

### Task 1: Core — write stamps, revert out of order, the document at a revision

**Files:** Modify `packages/core/src/session.ts`, `replica.ts`, `index.ts`. Test `packages/core/test/session.test.ts`, `session.property.test.ts`.

**Interfaces — produces:**

```ts
export type HistoryEntry = { rev; actor; label; at; ids;
  reverts?: number;      // this transaction took back that revision (a chip revert)
  unreverts?: number;    // this one put it back (the revert undone)
  skipped?: readonly Skipped[] }; // what a revert left alone, at most 50
interface Session {
  /** Takes back one past transaction, whoever made it, as `actor`. Null: the session no longer remembers it. */
  revert(actor: Actor, rev: number): UndoResult | null;
  /** The document as it was at a revision; null if not remembered. Changes nothing. */
  at(rev: number): Doc | null;
}
```

A cell is `<id>/node`, `<id>/place`, `<id>/name` or `<id>/p/<prop>`. A stamp is `{ actor: string; seq: number }`. Every commit stamps the cells of its changes and remembers, per cell, the stamp it replaced. Taking an entry back acts on a cell only if the cell still carries the stamp the entry wrote, and puts the replaced stamp back. A created node is deleted only if every stamp on it is the entry's own.

- [x] Tests (red first): "another actor's A→B→A is not undone over" (unit and fast-check: for any interleaving of two actors' sets on one cell, undo by X changes the cell only if X wrote it last); "create, set, undo, undo deletes the layer"; "revert of an old agent transaction keeps what a later edit wrote and lists it"; "revert is undoable by the person and leaves the agent's undo stack without it"; "`at(rev)` equals the document recorded at that revision" (property: replay random transactions, compare with snapshots); "history marks reverts and unreverts".
- [x] Implement; `npm run check`; commit `feat(core): write stamps decide undo; revert out of order; at(rev)`.

### Task 2: Host — a tab reverts, peeks and approves; destructive calls wait

**Files:** Modify `packages/host/src/editor.ts`, `tools.ts`, `packages/mcp/src/cli.ts`. Test `packages/host/test/editor.test.ts`, `tools.test.ts`.

**Interfaces — produces:**

```ts
// editor.ts
approve(real: string, ask: { actor: Actor; label: string; lines: string[]; key: string }, waitMs?: number):
  Promise<"none" | "allowed" | "denied" | "pending">;   // "none": no tab, or the setting is auto
// tab ← daemon: { type: "approval", id, agent, label, lines }, { type: "approval-done", id }, { type: "settings", approvals }
// tab → daemon: revert, at (answered with { type: "result", n, result }), approve, approvals
// Ctx.editor gains approve(real, ask)
```

`key` is the actor id and a hash of the ops: an answer given after the wait ran out is kept for five minutes and used once by the identical retry.

- [x] Tests: a tab's `revert` commits as the person; `at` answers the serialized document and changes nothing; `approve` with no tab is "none"; with a tab it sends `approval`, and `allow: true` resolves "allowed", `false` "denied", silence "pending"; a late Allow lets the same key through once; `approvals: "auto"` makes it "none"; `klein_apply` deleting a page returns `approval-denied` on denial with the document unchanged, applies on allow, and an ordinary delete never asks; `dry_run` never asks; `klein_revert to_rev` asks.
- [x] Implement; commit `feat(host): destructive transactions wait for the person; a tab reverts and peeks`.

### Task 3: Editor — the lane reviews; the approval prompt

**Files:** Modify `doc-client.ts`, `model.ts`, `store.ts`, `ui/lane.tsx`, `ui/app.tsx`, `canvas.ts`, `styles.css`. Create `ui/approval.tsx`, `e2e/review.spec.ts`. Test `test/model.test.ts`, `test/doc-client.test.ts`.

- `chips()` gives each chip `state: "applied" | "accepted" | "reverted"` and `kept: Skipped[]`. Accepted is the person's own note, kept in the tab (`shortcut:` not shared between tabs).
- A chip is a button with a menu: Accept (Enter), Revert (Backspace), Show before (B, a toggle: the canvas shows `at(rev - 1)`, read-only, with a banner). "Accept all" at the right. A reverted chip that kept something shows "kept n" and its menu lists each (layer, property, reason).
- The approval prompt is a modal `<dialog>`: the agent's mark, "Claude Code wants to delete page Archive", the lines, Deny (focused first) and "Delete page". The setting lives in the View menu ("Ask before destructive changes").
- [x] e2e (red first): revert a chip after a later edit by the person on another property: the agent's effect is gone, the person's stays, the chip reads reverted and "kept 1" with the reason. Approval: the agent's page delete waits; Deny → the tool call fails with `approval-denied` and the page is there; Allow → it is gone; with `auto` no prompt. A WebSocket opened without the cookie is refused.
- [x] Baselines and axe for the lane and the prompt. Commit `feat(editor): review in the lane; approval prompt`.

### Task 4: Typing on the canvas

**Files:** Create `apps/editor/src/text-edit.ts`, `e2e/text.spec.ts`. Modify `canvas.ts`, `ui/app.tsx`, `packages/render/src/paint.ts` (`Renderer.paragraph(run, width)` for the caret).

- Double-click or Enter on a text layer, or drawing one with the Text tool, starts editing: a `<textarea>` over the layer (transparent, the browser's caret hidden, positioned so the IME window sits at the text), `value` the content. Each `input` previews `set content`; blur, Escape or Ctrl+Enter commits one transaction "Edit text". The canvas draws the caret and the selection from `selectionStart/End`; a click in the layer places the caret.
- [x] e2e (red first): type into a new text layer and into an existing one, one undo step each; CDP `Input.imeSetComposition` then `Input.insertText` gives exactly the committed text; a cancelled composition inserts nothing; paste into the text inserts the clipboard text.
- [x] Commit `feat(editor): text is typed on the canvas`.

### Task 5: Snapping, guides and distances

**Files:** Create `apps/editor/src/snap.ts`, `test/snap.test.ts`. Modify `canvas.ts`.

```ts
export type Guide = { axis: "x" | "y"; at: number; from: number; to: number };   // a line at x (or y) = at
export function snapMove(box: Rect, others: readonly Rect[], reach: number): { dx: number; dy: number; guides: Guide[] };
export function snapPoint(p: Point, others: readonly Rect[], reach: number): { x: number; y: number; guides: Guide[] };
export function distances(a: Rect, b: Rect): { x1; y1; x2; y2; value: number }[];  // the gaps between two boxes, or to the edges of a box that holds the other
```

- [x] Unit tests (red first): an edge within reach snaps and one outside does not; centres snap; the nearest candidate wins; x and y are independent; the guide spans both boxes; distances between side-by-side, stacked, overlapping and nested boxes.
- [x] Canvas: a move snaps the selection's box to its siblings and its parent; drawing and resizing snap the moving edge (`snapPoint`); Ctrl held turns it off; Alt with a selection shows distances to the layer under the pointer. Probe gains `guides`. Commit `feat(editor): snapping, smart guides, distance readouts`.

### Task 6: Layout comfort — align, distribute, auto-layout, sizing, duplicate, copy and paste

**Files:** Modify `manip.ts`, `ui/inspector.tsx`, `canvas.ts`. Create `clipboard.ts`, `actions.ts`. Tests `test/manip.test.ts`, `test/clipboard.test.ts`.

```ts
export function alignOps(items: readonly Item[], edge: "left" | "center" | "right" | "top" | "middle" | "bottom", within?: Rect): Op[];
export function distributeOps(items: readonly Item[], axis: "x" | "y"): Op[];
export function duplicateOps(doc: Doc, ids: readonly Id[]): Op[];            // copies after each original, refs $copy0…; offset 10,10 outside auto-layout
export function wrapOps(doc: Doc, items: readonly Item[], name: string): Op[]; // a column frame around the selection, hugging
export function copyData(doc: Doc, ids: readonly Id[]): string;              // JSON, { klein: 1, nodes }
export function pasteOps(text: string, parent: Id): Op[] | null;             // null: not ours
```

- Inspector: an Align row (six buttons, two distribute); for a frame an "Auto layout" section (direction None/Row/Column, gap, padding as four fields, main and cross alignment); W and H each get a mode menu Fixed / Hug / Fill (Fill only inside an auto-layout frame).
- Keys: Ctrl+D duplicate, Ctrl+C/X/V through the clipboard events, Shift+A wrap in auto layout.
- [x] Unit tests red first for each pure function; e2e in `edit.spec.ts` for duplicate, copy/paste and the auto-layout section. Commit `feat(editor): align, distribute, auto-layout and sizing controls, duplicate, copy and paste`.

### Task 7: Command palette

**Files:** Create `ui/palette.tsx`. Modify `ui/app.tsx`, `actions.ts`.

- Ctrl/Cmd+K opens a `<dialog>`; an input with `role="combobox"`, a `listbox`, `aria-activedescendant`; arrows, Enter, Escape; "No actions match 'x'". It lists every action in `actions.ts` with its keys; disabled ones are left out.
- [x] e2e: open, type "dup", Enter duplicates the selection; axe; baselines. Commit `feat(editor): command palette`.

### Task 8: Fold-ins

- [x] The pan test: measure which frames miss and why; fix the cause, or set the threshold from the measurement.
- [x] A press on a frame's name wins over the rotate zone of the selection beside it; dragging a layer row near the list's edge scrolls it.
- [x] Commit each.

### Task 9: Acceptance, demo, docs

- [x] `e2e/rebuild.spec.ts`: the settings screen by hand, every pointer and key action counted; the result is compared with `fixtures/settings.klein`.
- [x] `scripts/demo-m5.ts`; README, GLOSSARY, architecture §4.2/4.3, mcp.md §6 as built; Deviations below.

## Left out on purpose

Scrubbing the lane through history, rich text within one layer, equal-spacing guides, ruler guides, a pen tool, approval through MCP elicitation.

## Deviations (as built)

- **Trailer.** Commits carry `Co-Authored-By: Claude Fable 5.2`, the model that wrote them, as every earlier commit does.
- **Accepted is tab-local.** Accepting a chip is kept in the tab, not in the document or the daemon; a reload forgets it. Revert state is real history and survives.
- **Before** shows `at(rev - 1)`: the whole document before that chip, read-only, with a banner. Not a per-layer diff. The properties panel still shows the live values while it is up.
- **Approval.** `approval-stale` is a third problem code; `klein_revert to_rev` asks as page deletion does; a prompt left unanswered stays for 5 minutes and its late answer is kept for one retry. See mcp.md §13.
- **Reverted chips** use the secondary text colour, not the tertiary one: tertiary failed axe contrast on the lane.
- **Typing.** A hidden textarea over the layer owns the caret, selection, IME and clipboard; the canvas draws them. One undo step per editing session ("Edit text"). No rich text within a layer.
- **Snapping** targets are siblings, ancestors and page-level layers; threshold 6 screen px; Ctrl moves free; Alt shows distances. No equal-spacing guides.
- **Duplicate and paste** land in place (same x, y), after the original; no offset.
- **Cut** writes through the async clipboard on the key press: Chrome fires no `cut` event on a canvas.
- **Palette** lists only what can run now; unavailable actions are hidden, not greyed.
- **Sizing** selects are labelled "Horizontal sizing" and "Vertical sizing" ("Width sizing" collided with "Width").
- **Wrap in auto layout** (Shift+A) centres across only for a row; a column keeps its children's left edge.
- **Pan test (fold-in).** Cause: with the whole page in view every pan frame replayed all 5,000 layers (about 9 ms replay plus 3 to 7 ms flush of a 16.7 ms frame), and the kept pixels that zoom already used were not used for pan; the test also began inside the 130 ms settle window after load. Fix: pan draws the kept pixels while moving, a wheel that changes nothing does not repaint, and the test waits for `settled`. Late frames over 5 runs: pan 9 to 12 before, 0 after; zoom 3 to 5 before, 1 after. The threshold is unchanged.
- **Drag test on CI** has a 180 s timeout: software GL takes 40 to 53 s there against a 60 s default, as it did at M4.
- **Rebuild.** `e2e/rebuild.spec.ts` builds the body of the settings screen (title, three sections, seven rows with icon tile, label and value) in 129 counted steps and compares it with the fixture: 36 of the fixture's 88 layers. Left out: status bar, profile card, footer, footnote, dividers, switches, and the 11 icon glyphs, which are paths and there is no pen tool. The five-minute run by hand is the owner's.
- Tasks 6 and 7 went in one commit. `text.spec.ts` was written first but first seen failing only after the implementation, by stashing it (5 of 5 failed).
