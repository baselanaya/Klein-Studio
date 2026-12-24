import { readFileSync } from "node:fs";
import {
  type Doc,
  type Id,
  openSession,
  parse,
  type ReplicaMessage,
  serialize,
  snapshotOf,
  txOf,
} from "@klein/core";
import { localDoc, remoteDoc, STOPPED_MS } from "../src/doc-client.ts";

const base = (): Doc => {
  const r = parse(JSON.parse(readFileSync("fixtures/hello.klein", "utf8")));
  if (!r.ok) throw new Error("fixture");
  return r.doc;
};
const bot = { kind: "agent" as const, id: "a1", name: "bot" };
/** Whoever signs in with the daemon's code: its owner, by the name the settings give. */
const person = { kind: "user" as const, id: "editor", name: "Owner" };
/** What the daemon says first on a connection: who the tab is, and the tab's own name for this connection. */
const hello = (tab: string) => ({ type: "hello", you: person, role: "owner", tab });
const setX = (x: number) => ({
  actor: bot,
  label: `x ${x}`,
  ops: [{ op: "set" as const, id: "n_card" as Id, props: { x } }],
});

/** Stands in for the browser's WebSocket: the test plays the server. */
class FakeSocket {
  static all: FakeSocket[] = [];
  static OPEN = 1;
  readyState = 1;
  sent: unknown[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e?: { code: number }) => void) | null = null;
  url: string;
  constructor(url: string) {
    this.url = url;
    FakeSocket.all.push(this);
  }
  send(text: string) {
    this.sent.push(JSON.parse(text));
  }
  close() {
    this.closed = true;
    this.readyState = 3;
    this.onclose?.();
  }
  receive(m: unknown) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
}
beforeEach(() => {
  FakeSocket.all = [];
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());
const connect = () => remoteDoc("ws://x/ws?doc=k", FakeSocket as unknown as typeof WebSocket);

test("a remote document follows the daemon: snapshot, then transactions, telling its listeners", () => {
  const session = openSession(base());
  const messages: ReplicaMessage[] = [];
  session.subscribe((e) => messages.push(txOf(e)));
  const client = connect();
  const seen: (number | undefined)[] = [];
  client.subscribe((change) => seen.push(change.tx?.rev));
  const socket = FakeSocket.all[0]!;
  expect([client.status, client.doc]).toEqual(["connecting", null]);
  socket.onopen?.();
  socket.receive(snapshotOf(session));
  expect(client.status).toBe("live");
  session.apply(setX(5));
  socket.receive(messages[0]);
  expect(serialize(client.doc!)).toBe(serialize(session.doc));
  expect([client.rev, client.history.length]).toEqual([1, 1]);
  expect(seen).toEqual([undefined, 1]);
  client.close();
  expect(socket.closed).toBe(true);
});

test("a gap is not applied: the tab asks for the document again", () => {
  const session = openSession(base());
  const messages: ReplicaMessage[] = [];
  session.subscribe((e) => messages.push(txOf(e)));
  const client = connect();
  const socket = FakeSocket.all[0]!;
  socket.receive(snapshotOf(session));
  session.apply(setX(1));
  session.apply(setX(2));
  socket.receive(messages[1]);
  expect(client.rev).toBe(0);
  expect(socket.sent).toEqual([{ type: "resync" }]);
  socket.receive(snapshotOf(session));
  expect(client.rev).toBe(2);
});

test("what the person looks at is sent, and only when it changed", () => {
  const client = connect();
  const socket = FakeSocket.all[0]!;
  socket.onopen?.();
  socket.receive(hello("t1"));
  const state = {
    visible: true,
    page: "p1",
    selection: ["n_card"],
    viewport: [0, 0, 10, 10] as [number, number, number, number],
  };
  client.send(state);
  client.send({ ...state });
  client.send({ ...state, selection: [] });
  expect(socket.sent).toEqual([
    { type: "state", ...state },
    { type: "state", ...state, selection: [] },
  ]);
});

test("a tab asks for nothing until the daemon has said who it is", async () => {
  const client = connect();
  const socket = FakeSocket.all[0] as FakeSocket;
  socket.onopen?.();
  client.send({ visible: true, selection: [] });
  expect(await client.apply("Move Card", moveCard(5))).toMatchObject({ ok: false }); // said at once
  expect([socket.sent, client.you]).toEqual([[], null]);
  socket.receive(hello("t1"));
  expect([socket.sent, client.you]).toEqual([[{ type: "state", visible: true, selection: [] }], person]);
});

test("a change larger than the daemon takes, in UTF-8, is refused by the tab itself, which stays connected", async () => {
  const client = connect();
  const socket = FakeSocket.all[0] as FakeSocket;
  socket.onopen?.();
  // the daemon closes a guest's tab over a message of more than a MiB: here, over 400 bytes
  socket.receive({ ...hello("t1"), role: "guest", most: 400 });
  socket.receive(snapshotOf(openSession(base())));
  const named = (name: string) => [{ op: "set" as const, id: "n_card" as Id, props: { name } }];
  // under 400 characters, but each é is 2 bytes
  expect(await client.apply("Rename", named("é".repeat(200)))).toEqual({
    ok: false,
    message: "This change is too large to send at once. Change fewer layers at a time.",
  });
  client.send({ visible: true, selection: ["n_card".repeat(100)] });
  expect([socket.sent, socket.closed, client.status]).toEqual([[], false, "live"]);
  client.apply("Rename", named("é".repeat(100)));
  expect(socket.sent).toMatchObject([{ type: "apply", label: "Rename" }]);
});

test("nothing is sent on a socket that is closing, which Chrome would log as an error (M20)", async () => {
  const client = connect();
  const socket = FakeSocket.all[0] as FakeSocket;
  socket.onopen?.();
  socket.receive(hello("t1"));
  socket.receive(snapshotOf(openSession(base())));
  const sent = [...socket.sent];
  // the daemon's close frame is in, and its close event is not yet
  socket.readyState = 2;
  client.send({ visible: true, selection: [] });
  const moved = client.apply("Move", [{ op: "set", id: "n_card" as Id, props: { x: 1 } }]);
  expect(socket.sent).toEqual(sent);
  expect(await moved).toMatchObject({ ok: false });
});

test("signed out, a guest is told to ask for a new link and the owner to open it again: neither tries again", () => {
  const told = {
    guest: "The share ended, or you were signed out. Ask whoever shared the document for a new link",
    owner: "You were signed out. Open the document again with `klein open` or from your agent.",
  };
  for (const role of ["guest", "owner"] as const) {
    const client = connect();
    const socket = FakeSocket.all.at(-1);
    socket?.receive({ ...hello("t1"), role });
    socket?.receive(snapshotOf(openSession(base())));
    socket?.onclose?.({ code: 4401 });
    expect([client.status, client.message]).toEqual(["gone", told[role]]);
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.all.at(-1)).toBe(socket);
    client.close();
  }
});

test("a lost connection is offline, keeps the document, and connects again", () => {
  const session = openSession(base());
  const client = connect();
  FakeSocket.all[0]!.receive(snapshotOf(session));
  FakeSocket.all[0]!.close();
  expect(client.status).toBe("offline");
  expect(client.doc).not.toBeNull();
  vi.advanceTimersByTime(600);
  expect(FakeSocket.all).toHaveLength(2);
  FakeSocket.all[1]!.receive(snapshotOf(session));
  expect(client.status).toBe("live");
  client.close();
  vi.advanceTimersByTime(60_000);
  expect(FakeSocket.all).toHaveLength(2); // closed for good
});

test("a daemon out of reach for five seconds has stopped: the tab says so, and still takes it back", () => {
  const session = openSession(base());
  const client = connect();
  const heard: string[] = [];
  client.subscribe(() => heard.push(client.status));
  FakeSocket.all[0]!.receive(snapshotOf(session));
  FakeSocket.all[0]!.close();
  // each try fails as the first did
  for (let t = 0; t < STOPPED_MS - 100; t += 100) {
    vi.advanceTimersByTime(100);
    const s = FakeSocket.all.at(-1)!;
    if (!s.closed) s.close();
  }
  expect(client.status).toBe("offline");
  vi.advanceTimersByTime(200);
  expect(client.status).toBe("stopped");
  expect(client.doc).not.toBeNull();
  expect(heard).toContain("stopped");
  // the same daemon, back within reach (the machine slept): the next try is answered
  vi.advanceTimersByTime(5000);
  const back = FakeSocket.all.at(-1)!;
  expect(back.closed).toBe(false);
  back.onopen?.();
  back.receive(snapshotOf(session));
  expect(client.status).toBe("live");
  client.close();
});

test("a try that hangs is no answer either: the tab says stopped on time", () => {
  const client = connect();
  FakeSocket.all[0]!.close();
  vi.advanceTimersByTime(STOPPED_MS - 10);
  expect(client.status).toBe("offline");
  vi.advanceTimersByTime(20);
  expect(client.status).toBe("stopped");
  client.close();
});

test("a document that went away is gone, with the reason, and the last picture stays", () => {
  const client = connect();
  const socket = FakeSocket.all[0]!;
  socket.receive(snapshotOf(openSession(base())));
  socket.receive({ type: "gone", message: "the file does not exist any more" });
  expect([client.status, client.message]).toEqual(["gone", "the file does not exist any more"]);
  expect(client.doc).not.toBeNull();
  socket.receive(snapshotOf(openSession(base())));
  expect(client.status).toBe("live");
});

test("a local document is a session in the tab behind the same interface", () => {
  const client = localDoc(base());
  const seen: (string | undefined)[] = [];
  client.subscribe((c) => seen.push(c.tx?.label));
  client.session.apply(setX(9));
  expect(client.status).toBe("live");
  expect(client.doc).toBe(client.session.doc);
  expect([client.rev, client.history.map((h) => h.label), seen]).toEqual([1, ["x 9"], ["x 9"]]);
});

// --- writing: the same behaviour whether the Session is in the daemon or in the tab -------------------
const x = (id: string) => (client: { doc: Doc | null }) => client.doc?.nodes.get(id as Id)?.props.x;
const moveCard = (to: number) => [{ op: "set" as const, id: "n_card" as Id, props: { x: to } }];

/**
 * A remote client with the test playing the daemon: `answer` handles what the tab has asked for so far, and the
 * transaction of an apply names the tab and the request it answers, as the daemon's does.
 */
function remote(tab = "t1") {
  const session = openSession(base());
  const client = connect();
  const socket = FakeSocket.all.at(-1)!;
  socket.onopen?.();
  socket.receive(hello(tab));
  socket.receive(snapshotOf(session));
  session.subscribe((e) => socket.receive(txOf(e)));
  let handled = 0;
  const answer = () => {
    for (const m of socket.sent.slice(handled) as { type: string; n: number; label: string; ops: never }[]) {
      handled++;
      const result =
        m.type === "apply"
          ? session.apply({ actor: person, label: m.label, ops: m.ops, tag: `${tab}:${m.n}` })
          : m.type === "undo"
            ? session.undo(person)
            : m.type === "redo"
              ? session.redo(person)
              : undefined;
      if (result !== undefined) socket.receive({ type: "result", n: m.n, result });
    }
  };
  return { client, session, answer, socket };
}
function local() {
  const client = localDoc(base());
  return { client, session: client.session, answer: () => {}, socket: undefined };
}

describe.each([
  ["remote", remote],
  ["local", local],
] as const)("editing through a %s document", (_, make) => {
  test("a preview shows at once, tells what it touched, and reaches nobody until it is committed", async () => {
    const { client, session, answer } = make();
    const told: (readonly string[] | undefined)[] = [];
    client.subscribe((c) => told.push(c.ids));
    const g = client.gesture("Move Card");
    expect(g.preview(moveCard(5))).toBe(true);
    expect(g.preview(moveCard(8))).toBe(true);
    expect(x("n_card")(client)).toBe(8);
    expect(client.busy).toBe(true);
    expect(told).toEqual([["n_card"], ["n_card"]]);
    expect(session.rev).toBe(0);
    const done = g.commit();
    answer();
    expect(await done).toMatchObject({ ok: true });
    expect([session.rev, session.history().length, client.busy]).toEqual([1, 1, false]);
    expect(session.history()[0]).toMatchObject({ actor: person, label: "Move Card" });
    expect(x("n_card")(client)).toBe(8);
  });

  test("an agent's change during a drag shows under it and survives the commit", async () => {
    const { client, session, answer } = make();
    const g = client.gesture("Move Card");
    g.preview(moveCard(5));
    session.apply({
      actor: bot,
      label: "Round",
      ops: [{ op: "set", id: "n_card" as Id, props: { radius: 8 } }],
    });
    session.apply(setX(3)); // the agent even writes the cell being dragged: the drag is on top while it lasts
    expect(client.doc?.nodes.get("n_card" as Id)?.props).toEqual({ radius: 8, x: 5 });
    g.preview(moveCard(9));
    const done = g.commit();
    answer();
    await done;
    expect(session.doc.nodes.get("n_card" as Id)?.props).toEqual({ radius: 8, x: 9 });
    expect(serialize(client.doc!)).toBe(serialize(session.doc));
  });

  test("cancel restores the document; a layer deleted under a drag ends the drag", async () => {
    const { client, session, answer } = make();
    const g = client.gesture("Move Card");
    g.preview(moveCard(5));
    g.cancel();
    expect([x("n_card")(client), client.busy]).toEqual([undefined, false]);
    const h = client.gesture("Move Card");
    h.preview(moveCard(5));
    session.apply({ actor: bot, label: "Delete", ops: [{ op: "delete", id: "n_card" as Id }] });
    expect(client.busy).toBe(false);
    expect(h.preview(moveCard(6))).toBe(false);
    const done = h.commit();
    answer();
    expect((await done).ok).toBe(false);
    expect(session.history().map((e) => e.label)).toEqual(["Delete"]);
  });

  test("a created layer keeps one id through its previews, and the commit says its real one", async () => {
    const { client, session, answer } = make();
    const g = client.gesture("Draw rectangle");
    const draw = (w: number) => [
      {
        op: "create" as const,
        ref: "$new" as const,
        kind: "rect" as const,
        at: { parent: "n_home" as Id },
        props: { w },
      },
    ];
    g.preview(draw(10));
    const before = [...client.doc!.nodes.keys()];
    g.preview(draw(20));
    expect([...client.doc!.nodes.keys()]).toEqual(before);
    const done = g.commit();
    answer();
    const edit = await done;
    expect(session.doc.nodes.get(edit.refs?.$new as Id)?.props).toEqual({ w: 20 });
    expect(client.doc!.nodes.size).toBe(session.doc.nodes.size); // the draft is not left beside the real one
  });

  test("a layer changed before its create is answered: the change reaches its real id", async () => {
    const { client, session, answer } = make();
    const before = new Set(client.doc!.nodes.keys());
    const made = client.apply("Add rectangle", [
      { op: "create", kind: "rect", at: { parent: "n_home" as Id }, props: { w: 10 } },
    ]);
    const shown = [...client.doc!.nodes.keys()].find((id) => !before.has(id)) ?? "";
    const set = client.apply("Widen", [{ op: "set", id: shown as Id, props: { w: 40 } }]);
    answer();
    await made;
    answer();
    expect(await set).toEqual({ ok: true, refs: {} });
    const added = [...session.doc.nodes.values()].filter((n) => !before.has(n.id));
    expect(added.map((n) => n.props.w)).toEqual([40]);
  });

  test("changes made faster than they are answered build on each other", async () => {
    const { client, session, answer } = make();
    // a held arrow key: each press reads the document and adds one, before any answer has come back
    const step = () => client.apply("Nudge", moveCard(Number(x("n_card")(client) ?? 0) + 1));
    const sent = [step(), step(), step()];
    expect(x("n_card")(client)).toBe(3); // shown at once
    const g = client.gesture("Move Card"); // and a drag begun on top of them
    g.preview(moveCard(Number(x("n_card")(client) ?? 0) + 10));
    expect(x("n_card")(client)).toBe(13);
    answer();
    expect((await Promise.all(sent)).every((r) => r.ok)).toBe(true);
    expect(x("n_card")(session)).toBe(3);
    expect(x("n_card")(client)).toBe(13); // the drag is still on screen
    const done = g.commit();
    answer();
    await done;
    expect([x("n_card")(session), x("n_card")(client), client.busy]).toEqual([13, 13, false]);
    expect(session.history().map((e) => e.label)).toEqual(["Nudge", "Nudge", "Nudge", "Move Card"]);
  });

  test("apply, undo and redo are the person's own", async () => {
    const { client, session, answer } = make();
    const a = client.apply("Move Card", moveCard(4));
    answer();
    expect(await a).toMatchObject({ ok: true });
    session.apply({
      actor: bot,
      label: "Round",
      ops: [{ op: "set", id: "n_card" as Id, props: { radius: 8 } }],
    });
    const u = client.undo();
    answer();
    expect(await u).toMatchObject({ ok: true, skipped: 0 });
    expect(client.doc?.nodes.get("n_card" as Id)?.props).toEqual({ radius: 8 });
    const r = client.redo();
    answer();
    expect(await r).toMatchObject({ ok: true });
    const bad = client.apply("Nothing", [{ op: "delete", id: "nope" as Id }]);
    answer();
    expect(await bad).toMatchObject({ ok: false, message: expect.stringContaining("nope") });
    const twice = [client.undo(), client.undo()];
    answer();
    expect(await twice[1]).toBeNull(); // nothing left to undo
  });
});

test("two tabs of one person: a tab's change stays on screen until its own transaction lands, not the other tab's", async () => {
  const { client, session, answer } = remote("A");
  const g = client.gesture("Move Card");
  g.preview(moveCard(5));
  const done = g.commit(); // sent, and the daemon has not got round to it
  // the same person's other tab: the same actor, its own tag
  const round = [{ op: "set" as const, id: "n_card" as Id, props: { radius: 8 } }];
  session.apply({ actor: person, label: "Round", ops: round, tag: "B:1" });
  expect([client.doc?.nodes.get("n_card" as Id)?.props, client.busy]).toEqual([{ radius: 8, x: 5 }, true]);
  answer();
  expect(await done).toMatchObject({ ok: true });
  expect([client.doc?.nodes.get("n_card" as Id)?.props, client.busy]).toEqual([{ radius: 8, x: 5 }, false]);
  expect(client.you).toEqual(person); // as the daemon said
});

test("a new connection is a new tab: a change sent on the old one fails, and the new name is the one matched", async () => {
  const session = openSession(base());
  const client = connect();
  /** The daemon takes the newest connection: it says who the tab is, then sends the document. */
  const accept = (tab: string) => {
    const socket = FakeSocket.all.at(-1) as FakeSocket;
    socket.onopen?.();
    socket.receive(hello(tab));
    socket.receive(snapshotOf(session));
    return socket;
  };
  const old = accept("A");
  const lost = client.apply("Move Card", moveCard(5));
  old.close(); // before the daemon answered
  expect(await lost).toMatchObject({ ok: false });
  expect([x("n_card")(client), client.busy]).toEqual([undefined, false]);
  vi.advanceTimersByTime(600);
  const now = accept("A2");
  session.subscribe((e) => now.receive(txOf(e)));
  const sent = client.apply("Move Card", moveCard(7));
  const asked = now.sent.find((m) => (m as { type: string }).type === "apply") as { n: number };
  const ops = [{ op: "set" as const, id: "n_card" as Id, props: { y: 1 } }];
  session.apply({ actor: person, label: "Lift", ops, tag: `A:${asked.n}` }); // the old name: not this change
  expect([x("n_card")(client), client.busy]).toEqual([7, true]);
  const busy: boolean[] = [];
  client.subscribe((c) => c.tx && busy.push(client.busy));
  const result = session.apply({ actor: person, label: "Move Card", ops: moveCard(7), tag: `A2:${asked.n}` });
  expect(busy).toEqual([false]); // done with when its transaction lands, before the answer comes
  now.receive({ type: "result", n: asked.n, result });
  expect(await sent).toMatchObject({ ok: true });
});

test("a change or a look back the daemon refuses leaves nothing on screen, and says why", async () => {
  const { client, socket } = remote();
  const why = "Too many changes at once. Wait a moment.";
  const refused = { ok: false, problems: [{ opIndex: -1, code: "not-allowed", path: "op", message: why }] };
  const answer = (result: unknown) =>
    socket.receive({ type: "result", n: (socket.sent.at(-1) as { n: number }).n, result });
  const moved = client.apply("Move Card", moveCard(5));
  expect(x("n_card")(client)).toBe(5);
  answer(refused);
  expect(await moved).toEqual({ ok: false, message: why });
  expect([x("n_card")(client), client.busy]).toEqual([undefined, false]);
  const back = client.at(0);
  answer(refused);
  expect(await back).toBe(why);
  const before = client.at(0);
  answer(null); // a revision the daemon no longer remembers
  expect(await before).toBeNull();
});

test("a connection lost while a change is on its way fails the change and drops its preview", async () => {
  const { client, socket } = remote();
  const g = client.gesture("Move Card");
  g.preview(moveCard(5));
  const done = g.commit();
  socket.close();
  expect(await done).toMatchObject({ ok: false });
  expect([x("n_card")(client), client.busy]).toEqual([undefined, false]);
  expect(await client.apply("Move Card", moveCard(1))).toMatchObject({ ok: false }); // offline: said at once
});

test("what agents are doing is kept as the daemon tells it, and forgotten when the connection goes", () => {
  const client = connect();
  const socket = FakeSocket.all[0];
  const told: unknown[] = [];
  client.subscribe((change) => told.push(change));
  socket?.onopen?.();
  const a = { type: "activity", agent: "agent:claude-code:1", name: "claude-code" };
  socket?.receive({ ...a, state: "start", tool: "klein_get_schema" });
  expect(client.activity).toMatchObject([{ agent: a.agent, tool: "klein_get_schema", last: null }]);
  socket?.receive({ ...a, state: "end", tool: "klein_get_schema" });
  expect(client.activity).toMatchObject([{ tool: null, last: "klein_get_schema" }]);
  expect(told).toEqual([{ activity: true }, { activity: true }]); // so the panels are not drawn again for it
  socket?.onclose?.();
  expect(client.activity).toEqual([]);
  client.close();
});

test("the others are followed, told of apart from the document, and forgotten with the connection", () => {
  const sam = { kind: "user", id: "guest:sam", name: "Sam" };
  const client = connect();
  const socket = FakeSocket.all[0] as FakeSocket;
  const changes: unknown[] = [];
  client.subscribe((change) => changes.push(change));
  vi.setSystemTime(1000);
  socket.receive(hello("t1"));
  socket.receive({ type: "peers", list: [] });
  socket.receive({ type: "peer", peer: { actor: sam, selection: [], pointer: [1, 2] } });
  expect(client.peers).toEqual([{ actor: sam, selection: [], pointer: [1, 2], at: 1000 }]);
  expect(changes.slice(1)).toEqual([{ peers: true }, { peers: true }]);
  socket.onclose?.();
  expect(client.peers).toEqual([]);
  vi.advanceTimersByTime(500);
  const again = FakeSocket.all[1] as FakeSocket;
  again.receive(hello("t2"));
  again.receive({ type: "peers", list: [{ actor: sam, selection: ["n_card"] }] });
  expect(client.peers).toMatchObject([{ actor: sam, selection: ["n_card"] }]);
  client.close();
});
