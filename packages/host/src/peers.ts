/**
 * What people see of each other (M20): each tab of theirs says where it is, and the daemon tells the document's
 * other people. Told and forgotten: nothing is stored, and no tool reads it.
 */
import type { Actor } from "@klein/core";
import type { WebSocket } from "ws";
import type { EditorState } from "./editor.ts";

/** Where a person is, as one tab of theirs last said. */
export type Presence = Omit<EditorState, "visible"> & {
  /** Page space; absent while their pointer is not over the canvas. */
  pointer?: [number, number];
  /** The playhead, in seconds, when the tab sent this. */
  t?: number;
  playing?: boolean;
};
export type Peer = Presence & { actor: Actor };

/** The tab's state without `visible`, and the fields only other people are told, each checked. */
export function presenceOf({ visible: _, ...seen }: EditorState, m: Record<string, unknown>): Presence {
  const p = m.pointer;
  const pointer = Array.isArray(p) && p.length === 2 && p.every((n) => Number.isFinite(n));
  const time = Number.isFinite(m.t) && (m.t as number) >= 0;
  return {
    ...seen,
    ...(pointer ? { pointer: p as [number, number] } : {}),
    ...(time ? { t: m.t as number, playing: m.playing === true } : {}),
  };
}

/**
 * A tab's state is relayed at most once every 30 ms; what comes between is replaced by the newest. The editor tells
 * it at most every 33 ms (app.tsx), so a tab at its own limit never waits here: a limit longer than the tab's held
 * each message a little longer than the last, up to a whole interval (M20 Task 5).
 */
const EVERY_MS = 30;
/**
 * shortcut: a tab this far behind in reading misses updates until the next one; send it the newest once it has
 * caught up if a slow link leaves cursors in the wrong place.
 */
const MAX_BACKLOG = 2 ** 20;

type Tab = {
  ws: WebSocket;
  /** The tab's session: its actor is read when sending, as a new name in the settings changes it. */
  signed: { actor: Actor };
  state: Presence;
  /**
   * When `state` came, and when it was last told: by the monotonic clock, as the system's may be put back while
   * people work. `heard` is 0 until the tab has said anything.
   */
  heard: number;
  sent: number;
  timer?: ReturnType<typeof setTimeout> | undefined;
};
/** `from`: the tab whose state is this person's, the one that spoke last. `told`: what the others were last told. */
type Person = { tabs: Set<Tab>; from: Tab; told: string };

/** `send`: the editor server's one way to a tab, which cuts off a tab far behind in reading (editor.ts). */
export function presenceRelay(send: (ws: WebSocket, text: string) => void) {
  /** Document key → actor id → that person, in the order they joined. */
  const docs = new Map<string, Map<string, Person>>();
  const tabs = new Map<WebSocket, { key: string; id: string; tab: Tab }>();

  /** A playing head has moved on since the tab told of it. */
  const peerOf = ({ signed, state, heard }: Tab): Peer => ({
    actor: signed.actor,
    ...state,
    ...(state.playing && state.t !== undefined ? { t: state.t + (performance.now() - heard) / 1000 } : {}),
  });
  const tellOthers = (key: string, id: string, message: unknown, droppable = false) => {
    const text = JSON.stringify(message);
    for (const [other, person] of docs.get(key) ?? [])
      if (other !== id)
        for (const t of person.tabs) if (!droppable || t.ws.bufferedAmount < MAX_BACKLOG) send(t.ws, text);
  };
  const flush = (key: string, id: string, tab: Tab) => {
    tab.timer = undefined;
    const person = docs.get(key)?.get(id);
    if (person?.from !== tab) return; // another tab of theirs has spoken since
    const told = JSON.stringify({ actor: tab.signed.actor, ...tab.state });
    if (told === person.told) return;
    person.told = told;
    tab.sent = performance.now();
    tellOthers(key, id, { type: "peer", peer: peerOf(tab) }, true);
  };

  return {
    /** A person's tab has connected: it is told who else is here, and they of this person if they are new. */
    join(key: string, ws: WebSocket, signed: { actor: Actor }) {
      const id = signed.actor.id;
      const people = docs.get(key) ?? new Map<string, Person>();
      docs.set(key, people);
      const list = [...people].filter(([other]) => other !== id).map(([, p]) => peerOf(p.from));
      send(ws, JSON.stringify({ type: "peers", list }));
      const tab: Tab = { ws, signed, state: { selection: [] }, heard: 0, sent: 0 };
      tabs.set(ws, { key, id, tab });
      const person = people.get(id);
      if (person) return void person.tabs.add(tab);
      people.set(id, { tabs: new Set([tab]), from: tab, told: "" });
      tellOthers(key, id, { type: "peer", peer: peerOf(tab) });
    },
    /** A tab that did not join (a render tab, or one signed out) is not heard. */
    say(ws: WebSocket, state: Presence) {
      const at = tabs.get(ws);
      if (!at) return;
      const { key, id, tab } = at;
      const person = docs.get(key)?.get(id);
      if (!person) return;
      tab.state = state;
      tab.heard = performance.now();
      person.from = tab;
      if (tab.timer) return; // the flush to come takes the newest
      const wait = tab.sent + EVERY_MS - performance.now();
      if (wait <= 0) flush(key, id, tab);
      else tab.timer = setTimeout(flush, wait, key, id, tab);
    },
    /** A tab has closed or been signed out. Its person has left when it was their last. */
    leave(ws: WebSocket) {
      const at = tabs.get(ws);
      if (!at) return;
      tabs.delete(ws);
      const { key, id, tab } = at;
      clearTimeout(tab.timer);
      const people = docs.get(key);
      const person = people?.get(id);
      if (!people || !person) return;
      person.tabs.delete(tab);
      if (!person.tabs.size) {
        people.delete(id);
        if (!people.size) docs.delete(key);
        return tellOthers(key, id, { type: "peer-left", id });
      }
      if (person.from !== tab) return;
      // what the closed tab showed is not where they are: the latest of the tabs still open is
      person.from = [...person.tabs].reduce((a, b) => (b.heard > a.heard ? b : a));
      clearTimeout(person.from.timer);
      flush(key, id, person.from);
    },
    close() {
      for (const { tab } of tabs.values()) clearTimeout(tab.timer);
      tabs.clear();
      docs.clear();
    },
  };
}
