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
import { localDoc, remoteDoc } from "../src/doc-client.ts";

const base = (): Doc => {
  const r = parse(JSON.parse(readFileSync("fixtures/hello.klein", "utf8")));
  if (!r.ok) throw new Error("fixture");
  return r.doc;
};
const bot = { kind: "agent" as const, id: "a1", name: "bot" };
const setX = (x: number) => ({
  actor: bot,
  label: `x ${x}`,
  ops: [{ op: "set" as const, id: "n_card" as Id, props: { x } }],
});

/** Stands in for the browser's WebSocket: the test plays the server. */
class FakeSocket {
  static all: FakeSocket[] = [];
  sent: unknown[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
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
