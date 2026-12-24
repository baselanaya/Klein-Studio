/**
 * The other people on this document, as the editor draws them: who has which colour, when a cursor shows, where
 * a playhead has got to, and what their edits do to this view. Pure: no DOM, no clock of its own.
 */
import type { Actor } from "@klein/core";
import { type Accent, accents } from "@klein/tokens";
import { displayName, monogram } from "./model.ts";
import type { Store } from "./store.ts";

/** Another person, as the daemon tells a tab of them (M20). */
export type Peer = {
  actor: Actor;
  /** When this was heard, on this tab's clock: whoever hands the list in stamps it, so no other clock is compared. */
  at: number;
  page?: string;
  /** Page space. */
  pointer?: [number, number];
  selection: string[];
  viewport?: [number, number, number, number];
  t?: number;
  playing?: boolean;
};
/** What the daemon says of the others: a peer as it tells of them, with no time of this tab's yet. */
export type PeerMessage =
  | { type: "peers"; list: Omit<Peer, "at">[] }
  | { type: "peer"; peer: Omit<Peer, "at"> }
  | { type: "peer-left"; id: string };

/**
 * The list after one message, stamped `now`: in the order people joined, so news of someone already here leaves
 * them where they are.
 */
export function heardPeers(was: readonly Peer[], m: PeerMessage, now: number): readonly Peer[] {
  if (m.type === "peers") return m.list.map((p) => ({ ...p, at: now }));
  if (m.type === "peer-left") return was.filter((p) => p.actor.id !== m.id);
  const peer = { ...m.peer, at: now };
  const here = was.some((p) => p.actor.id === peer.actor.id);
  return here ? was.map((p) => (p.actor.id === peer.actor.id ? peer : p)) : [...was, peer];
}

/** `run` at once, then at most once every `ms`: what is asked for in between is run once, when the wait is over. */
export function throttled(run: () => void, ms: number) {
  let last = Number.NEGATIVE_INFINITY;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const now = () => {
    timer = undefined;
    last = Date.now();
    run();
  };
  const ask = () => {
    if (timer !== undefined) return;
    const wait = Math.min(ms, last + ms - Date.now()); // never longer, even if the clock is set back
    if (wait <= 0) now();
    else timer = setTimeout(now, wait);
  };
  ask.stop = () => clearTimeout(timer);
  return ask;
}

/** A peer with the colour it keeps for as long as it is here. */
export type Seated = Peer & { seat: number };

/** A cursor not heard of for this long fades. */
export const PEER_FADE_MS = 10_000;
/** How many colours people share: the accents, less the viewer's own. */
export const PEER_COLOURS = Object.keys(accents).length - 1;

/**
 * The new list, each in the seat they had, a newcomer in the lowest free one: seats are taken in the order
 * people joined, and nobody changes colour because someone else left.
 */
export function seated(was: readonly Seated[], list: readonly Peer[]): Seated[] {
  const latest = new Map(list.map((p) => [p.actor.id, p]));
  const had = new Map(was.map((p) => [p.actor.id, p.seat]));
  const taken = new Set([...latest.keys()].flatMap((id) => had.get(id) ?? []));
  return [...latest.values()].map((p) => {
    let seat = had.get(p.actor.id);
    if (seat === undefined) {
      seat = 0;
      while (taken.has(seat)) seat++;
      taken.add(seat);
    }
    return { ...p, seat };
  });
}
/** The one way in: the whole list of who else is here, whenever any of it changes. */
export const hearPeers = (store: Store, list: readonly Peer[]) =>
  store.set({ peers: seated(store.get().peers, list) });

/** The accent a seat is drawn in: never the viewer's, and round again past the last. */
export function peerAccent(own: Accent, seat: number): Accent {
  const free = (Object.keys(accents) as Accent[]).filter((a) => a !== own);
  return free[seat % free.length] as Accent; // seat is never negative, and three accents are always free
}

export const peerName = (actor: Actor) => displayName(actor.name ?? actor.id);
export const peerMono = (actor: Actor) => monogram(actor.name ?? actor.id);

export const cursorShown = (p: Peer, page: string | null, now: number): boolean =>
  !!p.pointer && p.page === page && now - p.at < PEER_FADE_MS;

/**
 * Where their playhead is in a scene this long: while it plays it has moved on since it was heard, by the clock.
 * Null: they have told of none.
 * shortcut: loop is not told, so a looping head waits at the end until they are heard again; send it with
 * `playing` if that shows.
 */
export function headAt(p: Peer, duration: number, now: number): number | null {
  if (p.t === undefined) return null;
  const t = p.playing ? p.t + Math.max(0, now - p.at) / 1000 : p.t;
  return Math.min(duration, Math.max(0, t));
}

/**
 * What a new document does to the view. "first": fit what has arrived. "follow": keep the whole page in sight.
 * "hold": someone else's edit, which the view takes as it is. "none": leave it.
 */
export function viewAfter(s: {
  /** The view has been fitted to something, or is the person's. */
  fitted: boolean;
  /** The person has not moved the view. */
  following: boolean;
  /** Who made the transaction, if one brought this document. */
  from?: Actor | undefined;
  /** This tab's own actor id. */
  me: string;
  /** An agent's transaction, shown as it lands. */
  agent: boolean;
  samePage: boolean;
  /** What is on the page is not what the view was last fitted to. */
  grown: boolean;
}): "first" | "follow" | "hold" | "none" {
  const theirs = s.from !== undefined && s.from.id !== s.me;
  if (!s.fitted) {
    // an agent's first layers are brought into sight; a person's, on a page already looked at, are not
    if (!s.following || (theirs && s.samePage && s.from?.kind === "user")) return "hold";
    return "first";
  }
  if (theirs) return "hold";
  return s.following && !s.agent && s.grown ? "follow" : "none";
}

/** One line for a screen reader about who has come and gone, by name under actor id; empty when no one has. */
export function cameAndWent(was: ReadonlyMap<string, string>, now: ReadonlyMap<string, string>): string {
  const only = (of: ReadonlyMap<string, string>, not: ReadonlyMap<string, string>) =>
    [...of].flatMap(([id, name]) => (not.has(id) ? [] : name)).join(" and ");
  const [joined, left] = [only(now, was), only(was, now)];
  return [joined && `${joined} joined`, left && `${left} left`].filter(Boolean).join(", ");
}
