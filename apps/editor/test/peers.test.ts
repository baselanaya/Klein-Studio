import { accents } from "@klein/tokens";
import { expect, test, vi } from "vitest";
import { displayName, monogram } from "../src/model.ts";
import {
  cameAndWent,
  cursorShown,
  headAt,
  heardPeers,
  hearPeers,
  PEER_COLOURS,
  PEER_FADE_MS,
  type Peer,
  peerAccent,
  throttled,
  viewAfter,
} from "../src/peers.ts";
import { createStore } from "../src/store.ts";

const peer = (id: string, more: Partial<Peer> = {}): Peer => ({
  actor: { kind: "user", id },
  at: 1000,
  selection: [],
  ...more,
});
const seats = (store: ReturnType<typeof createStore>) =>
  Object.fromEntries(store.get().peers.map((p) => [p.actor.id, p.seat]));

test("colours go in the order people joined, and nobody's changes when someone leaves", () => {
  const store = createStore();
  hearPeers(store, [peer("a")]);
  hearPeers(store, [peer("b"), peer("a")]); // the list's order does not move anyone
  expect(seats(store)).toEqual({ a: 0, b: 1 });
  hearPeers(store, [peer("b"), peer("c")]);
  expect(seats(store)).toEqual({ b: 1, c: 0 });
});

test("a person listed twice is one person, as last heard", () => {
  const store = createStore();
  hearPeers(store, [peer("a", { page: "p1" }), peer("a", { page: "p2" })]);
  expect(store.get().peers).toEqual([{ ...peer("a", { page: "p2" }), seat: 0 }]);
});

test("no one is drawn in the viewer's accent, and the accents left cycle", () => {
  expect(PEER_COLOURS).toBe(3);
  for (const own of Object.keys(accents) as (keyof typeof accents)[]) {
    const first = [0, 1, 2].map((seat) => peerAccent(own, seat));
    expect(new Set(first).size).toBe(3);
    expect(first).not.toContain(own);
    expect(peerAccent(own, 3)).toBe(first[0]);
  }
});

test("a cursor shows on this page with a pointer, and fades 10 s after it was last heard", () => {
  const p = peer("a", { page: "p1", pointer: [1, 2] });
  expect(cursorShown(p, "p1", 1000 + PEER_FADE_MS - 1)).toBe(true);
  expect(cursorShown(p, "p1", 1000 + PEER_FADE_MS)).toBe(false);
  expect(cursorShown(p, "p2", 1000)).toBe(false);
  expect(cursorShown(peer("a", { page: "p1" }), "p1", 1000)).toBe(false);
});

test("a playing playhead moves on by the clock and stops at the scene's end; a paused one stands", () => {
  expect(headAt(peer("a", { t: 1, playing: true }), 10, 3500)).toBe(3.5);
  expect(headAt(peer("a", { t: 9, playing: true }), 10, 60_000)).toBe(10);
  expect(headAt(peer("a", { t: 1 }), 10, 60_000)).toBe(1);
  expect(headAt(peer("a"), 10, 1000)).toBeNull();
});

test("only the tab's own edit keeps the view following", () => {
  const s = { fitted: true, following: true, me: "editor", agent: false, samePage: true, grown: true };
  const from = (id: string, kind: "user" | "agent" = "user") => ({ kind, id });
  expect(viewAfter(s)).toBe("follow"); // no transaction: the tab's own preview, a font that arrived
  expect(viewAfter({ ...s, from: from("editor") })).toBe("follow");
  expect(viewAfter({ ...s, from: from("guest:1") })).toBe("hold");
  expect(viewAfter({ ...s, from: from("editor"), me: "guest:1" })).toBe("hold");
  expect(viewAfter({ ...s, from: from("claude", "agent"), agent: true })).toBe("hold");
  expect(viewAfter({ ...s, following: false })).toBe("none");
});

test("first content is fitted, but not when another person puts it on a page already shown", () => {
  const s = { fitted: false, following: true, me: "editor", agent: false, samePage: true, grown: true };
  expect(viewAfter({ ...s, samePage: false })).toBe("first");
  expect(viewAfter({ ...s, from: { kind: "agent", id: "claude" }, agent: true })).toBe("first");
  expect(viewAfter({ ...s, from: { kind: "user", id: "guest:1" } })).toBe("hold");
  expect(viewAfter({ ...s, following: false })).toBe("hold");
});

test("a person's name keeps its letters in any script", () => {
  expect([displayName("Zoë"), monogram("Zoë")]).toEqual(["Zoë", "ZO"]);
  expect([displayName("Sam O'Brien"), monogram("Sam O'Brien")]).toEqual(["Sam O'Brien", "SO"]);
  expect(displayName("claude-code")).toBe("Claude Code");
});

test("who came and went is one line, and nothing when the same people are here", () => {
  const here = (...names: string[]) => new Map(names.map((n) => [n.toLowerCase(), n]));
  expect(cameAndWent(here(), here("Sam"))).toBe("Sam joined");
  expect(cameAndWent(here("Sam"), here("Ana", "Bo"))).toBe("Ana and Bo joined, Sam left");
  expect(cameAndWent(here("Sam"), here("Sam"))).toBe("");
});

test("the list is kept in join order, the last word of each winning, and a new `peers` starts it again", () => {
  const who = (id: string) => ({ kind: "user" as const, id });
  const of = (id: string, page: string) => ({ actor: who(id), selection: [], page });
  const pages = (list: readonly Peer[]) => list.map((p) => [p.actor.id, p.page, p.at]);
  let list = heardPeers([], { type: "peers", list: [of("a", "p1"), of("b", "p1")] }, 1);
  list = heardPeers(list, { type: "peer", peer: of("c", "p1") }, 2);
  list = heardPeers(list, { type: "peer", peer: of("a", "p2") }, 3);
  expect(pages(list)).toEqual([
    ["a", "p2", 3],
    ["b", "p1", 1],
    ["c", "p1", 2],
  ]);
  list = heardPeers(list, { type: "peer-left", id: "b" }, 4);
  expect(list.map((p) => p.actor.id)).toEqual(["a", "c"]);
  expect(pages(heardPeers(list, { type: "peers", list: [of("c", "p3")] }, 5))).toEqual([["c", "p3", 5]]);
});

test("the pointer is told at once, then at most 30 times a second, and where it ended is told", () => {
  vi.useFakeTimers();
  const sent: number[] = [];
  let x = 0;
  const say = throttled(() => sent.push(x), 1000 / 30);
  for (x = 1; x <= 1000; x++) {
    say();
    vi.advanceTimersByTime(1); // a second of a pointer that moves every millisecond
  }
  x = 1000;
  expect(sent[0]).toBe(1);
  expect(sent.length).toBeLessThanOrEqual(31);
  expect(sent.length).toBeGreaterThan(20);
  vi.advanceTimersByTime(100);
  expect(sent.at(-1)).toBe(1000);
  x = 7;
  say();
  expect(sent.at(-1)).toBe(7); // quiet since: at once again
  say();
  say.stop();
  const count = sent.length;
  vi.advanceTimersByTime(100);
  expect(sent).toHaveLength(count);
  vi.useRealTimers();
});
