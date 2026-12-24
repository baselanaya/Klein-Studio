import type { Doc, Id } from "@klein/core";
import { useSyncExternalStore } from "react";
import type { Seated } from "./peers.ts";

export type Tool = "move" | "frame" | "rect" | "ellipse" | "line" | "pen" | "text" | "image" | "hand";
/** What the person is looking at and pointing at. The document is not here: it comes from the DocClient. */
export type UiState = {
  page: Id | null;
  selection: Id[];
  expanded: ReadonlySet<Id>;
  tool: Tool;
  zoom: number;
  /** The lane chip under the pointer or with focus (its revision), and what it touched. */
  hoverChip: number | null;
  hoverFlash?: { rev: number; ids: readonly Id[]; agent: number; label: string };
  /**
   * The lane chips the person has accepted, by revision.
   * shortcut: kept in this tab only, so a reload or a second tab shows them as applied again; keep it in the
   * daemon beside the history when review state has to be shared.
   */
  accepted: ReadonlySet<number>;
  /** Looking back: the document as it was before a transaction, shown in place of the live one. Read-only. */
  peek: { rev: number; label: string; doc: Doc } | null;
  /** The playhead, in seconds, while a scene is shown and not playing. While it plays the canvas has the time. */
  t: number;
  playing: boolean;
  /** The other people on this document. Set through `hearPeers` (peers.ts), which gives each a colour. */
  peers: readonly Seated[];
  loop: boolean;
  /** Record: a change made at the playhead becomes a pose there, not the layer's rest value. */
  recording: boolean;
  /** The block whose properties are shown: picked in the timeline, dropped when a layer is selected. */
  block: Id | null;
  /** A variant being edited: the inspector writes into it, for the component and the layers in it. */
  variant: { component: Id; values: Readonly<Record<string, string>> } | null;
  /**
   * The export dialog of the scene shown: 0 while shut, one more for each ask (the timeline's button, the palette's
   * "Export…"). Each ask mounts a fresh dialog, so one that comes before the last close event opens it again.
   */
  exporting: number;
  /** The characters last selected while typing in a text, kept after the typing ends: what a run colour goes on. */
  textRange: { id: Id; start: number; end: number } | null;
};
export type Store = {
  get(): UiState;
  set(patch: Partial<UiState>): void;
  subscribe(fn: () => void): () => void;
};

// A store this small does not need a library: one object, replaced on every change.
export function createStore(): Store {
  let state: UiState = {
    page: null,
    selection: [],
    expanded: new Set(),
    tool: "move",
    zoom: 1,
    hoverChip: null,
    accepted: new Set(),
    peek: null,
    t: 0,
    playing: false,
    peers: [],
    loop: false,
    recording: false,
    block: null,
    variant: null,
    exporting: 0,
    textRange: null,
  };
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(patch) {
      state = { ...state, ...patch };
      for (const fn of listeners) fn();
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
export const useUi = <T>(store: Store, pick: (s: UiState) => T): T =>
  useSyncExternalStore(store.subscribe, () => pick(store.get()));
