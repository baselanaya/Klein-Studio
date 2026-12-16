# 0003. No CRDT library; server-ordered last-writer-wins

Date: 2026-12-16. Status: proposed.

## Context
Agents and a person edit one live document at launch. People on different machines come later.

## Decision
At launch the daemon's Session owns each open file and orders all transactions; editor tabs are read replicas of
its ordered ops. For multi-machine
collaboration a relay will order resolved ops and clients will resolve conflicts last-writer-wins per (node, property)
with fractional indexing for sibling order, as Figma describes for its own system. No CRDT library is used.

## Why
- It is enough for this document shape and is a published, proven design.
- The file stays plain JSON with no binary history.
- It needs no change to the document or ops, which were designed for it.

## Consequences
- Collaboration needs a relay; there is no peer-to-peer mode.
- Offline edits replay as last-writer-wins on reconnect; no character-level text merging.
- Two diverged copies of a file are merged by git as text.

## Rejected
Loro (best fit if peer-to-peer or offline merge is ever required; the fallback), Yjs (no native tree move),
Automerge (no confirmed tree move).
