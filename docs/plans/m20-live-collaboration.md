# M20 Live Collaboration

**Goal:** two people work on one document at once. Each sees where the other is: their cursor, their selection,
their page and their playhead. Each person's undo takes back only their own steps. The second person reaches the
first person's daemon over TLS with an invite the first person makes, and nothing is hosted (decision 11). The
v1 plan's words: "two people live on one document (presence, cursors, playheads) on the replica protocol"
([v1-product.md](v1-product.md) §11, decision 10).

**What the code says.** Three read-only explorations, of the sync protocol, of how tabs and agents connect, and of
what the editor shows about others. Every point is from reading the code; none was run.

- **The daemon is already the relay.** It orders every write and sends the resolved ops to every tab. A tab keeps
  a read-only replica and draws its unanswered edits on top of it, again on each new state. Its own values stay on
  screen until they land, which is the client half of the design architecture §8 cites. Tabs never rebase.
- **Every tab is one actor.** It is `PERSON`, id `editor`, name "You", written into both the daemon and the editor.
  With two people there would be one undo stack, so either one's undo takes back the other's last edit.
- **A tab takes any edit by `editor` as its own.** With two tabs, one tab's edit drops the other's pending edit
  from its screen early. The pending edit flickers until its own transaction arrives. This already happens with one
  person's two tabs; no test covers it.
- **Only agents have presence.** `activity`, cursors, tints, chips and the build-in all check `kind === "agent"`. A
  tab sends its selection, page and viewport to the daemon, which keeps them per tab and relays them to no one.
  The pointer and the playhead never leave the tab.
- **The editor is reachable from this machine only.** It listens on 127.0.0.1, and its sign-in is a one-use
  code that lives 30 s, which the daemon opens in the local browser. A cookie session carries no identity. The one
  remote path is `klein serve --http --listen`, which serves MCP with TLS and a token.
- **Whoever has a tab acts as the owner.** Any tab writes the owner's `editor.json`, switches approvals for every
  document, answers an agent's approval, and exports into the owner's folder.
- **The CLI's name is chosen by the client.** An MCP client that calls itself `klein-cli` becomes a person. It
  cannot skip an approval or widen its persona, but its edits draw no agent cursor, tint or chip.

## Decisions

The owner gave product decisions to the lead (decisions.md rows 10 to 20).

1. **The owner's daemon is the relay.** No client gets a Session of its own. Architecture §8 planned one per
   client and a relay "deployed on a small host", because a single writer would not survive network latency.
   Decision 11 has since ruled out the host. The tab's overlay already keeps its unanswered edits on screen, which
   is the reason §8 gave for a Session per client. M20 measures this at 150 ms of added latency (Task 5).
2. **A guest reaches it over TLS, with an invite.** The owner names the address and the certificate. The daemon
   prints a one-use link in the owner's terminal. No tool makes an invite, so an agent cannot let anyone in.
3. **Identity.** The owner stays `editor`, so the history and undo stacks of every existing document still match. A
   guest is `guest:<invite id>`, with the name the owner gives. "You" is said by the viewer's own tab, not stored.
4. **A guest edits and looks.** A guest can apply, undo and redo their own steps, revert, and view a revision.
   Approvals, the approvals setting, settings, exports, uploads, device models, branches and merges stay the owner's.
   Bought device models are licensed to the owner (decisions 8 and 13), so a guest's tab draws the built-in devices.
5. **Presence is told and forgotten.** It works like `activity`, plus a list of who is here when a tab connects.
6. **Colours.** Pink means an agent. A person is shown in one of the accents the viewer did not pick, in the order
   people joined.

## Data shapes

```ts
type Role = "owner" | "guest";
/** What a cookie session carries from M20: the person it signs in. */
type Signed = { keys: Set<string>; render: boolean; created: number; seen: number; actor: Actor; role: Role };

// daemon to tab, first on every connection
type Hello = { type: "hello"; you: Actor; role: Role; tab: string };
// a transaction from a tab names the tab and the request it answers
type Tx = { type: "tx"; ops: readonly ResolvedOp[]; tag?: string } & HistoryEntry; // tag: `${tab}:${n}`
// tab to daemon: on change, the pointer at most 30 times a second
type Presence = {
  type: "presence";
  page?: string;
  pointer?: [number, number]; // page space
  selection: string[];
  viewport?: [number, number, number, number];
  t?: number;
  playing?: boolean;
};
// daemon to every other tab of the document; a person's own other tabs are not told of them
type Peer = Omit<Presence, "type"> & { actor: Actor; at: number };
type PeerMessage = { type: "peer"; peer: Peer } | { type: "peers"; list: Peer[] } | { type: "peer-left"; id: string };

type Invite = { id: string; key: string; name: string; expires: number }; // key: the document's
```

## Global Constraints

- Everything in the M0 to M19 plans' Global Constraints still holds.
- `tools/list` does not change. No tool is added: the budget has 15 tokens left with the preview.
- No hosted service and no accounts. Any listener off loopback needs TLS, as `klein serve --http --listen` does.
- An agent can neither make an invite nor read a guest's view. `klein_get_editor_state` reads the owner's tabs.
- Presence costs no frame while nothing moves, and the 60 fps budgets of architecture §11 hold with a peer moving.
- The benchmark runs once at the end, on `claude-opus-5-6`.

## Tasks

### Task 1: Each person is their own actor

- [x] A tab is told who it is (`hello`). A transaction from a tab names the tab and the request (`tag`), and the
  overlay matches its own edit by the tag. A test with two tabs of one person first shows the flicker.
- [x] The person's actor comes from the session. Undo, revert, merge, comments and the lane use it, and the
  owner is `editor` as before. "You" is said by the tab. The owner's name is set in Settings and is "Owner" until
  then, so a guest's tab names the owner's edits.
- [x] An MCP client cannot call itself `klein-cli`: only the CLI is a person at a terminal.

### Task 2: A guest reaches the document

- [ ] `klein share <doc> --listen <host:port> --cert <file> --key <file> [--name <guest>]`. The daemon serves the
  editor over TLS at that address and prints one invite link.
- [ ] `/join?invite=` signs in a guest to that document only, with a `Secure` cookie. Host and Origin are the
  listen address's. An invite works once, within its time limit, and a guest session ends as an owner's does
  (8 h idle, 24 h).
- [ ] Every route and message is checked for a guest, by the daemon, and the owner's things are refused.
- [ ] The threat model in docs/security, a security review of the branch, and limits on failed joins and on
  guest sessions.

### Task 3: Presence between people

- [x] `presence` from each tab, relayed as `peer` to the document's other tabs, `peers` on connect and
  `peer-left` on close, bounded as `cleanState` bounds the state today.
- [ ] Approvals go to the owner's tabs, and `klein_get_editor_state` reads them.

### Task 4: Seeing each other

- [x] A peer's cursor, named and smoothed, shown while they are on the same page; their selection outlined;
  their page in the Pages list; their playhead in the timeline; who is here in the top bar, with a way to go to
  them.
- [x] A peer's edit never moves the view.
- [x] A screen reader hears when someone joins or leaves.

### Task 5: Acceptance

- [ ] Two people in e2e: the owner on loopback, a guest through an invite over TLS. Each sees the other's cursor
  within 150 ms on this machine, each one's undo takes back only their own edit, and at 150 ms of added latency an
  edit in flight stays on screen while the other person's lands.
- [ ] `npm run check`, build, untimed and timed e2e, and the benchmark once.

## Deviations

Filled in as each task is built.

- **Skipped.** No `architect` bakeoff: the data shapes above follow from the code as it is, and no choice in them
  is open between designs. The listen mode gets a security review of the branch instead (Task 2).
- **Task 1: a tab opens on `hello`.** A tab asks the daemon for nothing until `hello` has come, rather than from
  the socket's open. So the tag of each request is known as it goes. A change made before then is refused at once,
  as one made offline is.
- **Task 1: only an apply is tagged.** An undo, redo, revert or merge from a tab carries no tag. The overlay holds
  only applies, so nothing waits to match the others, and the core's undo and merge take no tag.
- **Task 1: no person is named on screen yet.** Only the undo counts read the tab's own actor. The lane, the
  activity chips and approvals name agents only, so the tab draws no "You" today. Task 4 names peers by `you`.
- **Task 1: the owner's name is read at sign-in.** The daemon reads it from the settings when a code is redeemed,
  and a saved name changes every owner session at once, so the next change carries it. A tab keeps the `you` its
  `hello` gave until it connects again; it reads only the id.
- **Task 1: `session()` on the editor server.** The one function that makes a session is inside the editor
  server. `EditorServer.session(real, actor, role)` lets the daemon make one with no code, so the test of two
  people signs in a second actor before invites exist. Nothing a tab or an agent sends reaches it.
- **A peer's `at` is stamped by the tab that receives it** (Task 4), not by the daemon. A guest's machine has
  its own clock, and the fade and the playing playhead compare `at` with the viewer's.
- **Colours are kept while a person is there** (Task 4). A newcomer takes the lowest free one, so no one changes
  colour when someone else leaves. Each tab counts what it was told, so `peers` should be sent in the order
  people joined.
- **Holding the view covers more than the refit** (Task 4). The first layers another person puts on an empty
  page already shown are not fitted either, and their edit counts as already seen, so a later redraw does not
  pull the view to it. Any actor but the tab's own is someone else, which includes the CLI.
- **Names keep their letters** (Task 4). `monogram` and `displayName` split on ASCII only, which cut a name such
  as Zoë short.
- **Task 3: `state` is extended; there is no `presence` message.** A tab already sends what it shows, so it gains
  `pointer`, `t` and `playing`. The daemon keeps those three apart from the editor state, so
  `klein_get_editor_state` answers as before.
- **Task 3: `t` is the playhead as the message is sent.** A receiver moves a playing head on from when it heard it,
  so a `t` kept from when play began would send the head back with every move of the pointer. A tab still sends
  nothing per frame. The daemon moves a playing `t` on by its own clock for someone who joins later.
- **Task 3: a newcomer is told of at once.** The others get a `peer` with an empty selection before the tab has
  said anything, so who is here does not wait for it.
- **Task 3: two people in a browser without an invite.** `e2e/peers.spec.ts` runs the editor server in the test and
  signs each in with `session()`. Task 5 covers the invite and TLS.
