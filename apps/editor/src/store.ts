import type { Doc, Id } from "@klein/core";
import { useSyncExternalStore } from "react";

export type Tool = "move" | "frame" | "rect" | "ellipse" | "line" | "text" | "image" | "hand";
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
