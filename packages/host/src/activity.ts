import type { Actor } from "@klein/core";
import { Refused, resolveInside } from "./sandbox.ts";

/**
 * What an agent is doing, for the tabs that show the document it works on: a tool call began, its last call in
 * flight ended, or it went away. Told and forgotten: the daemon keeps none of it, and no tool reads it.
 */
export type AgentActivity = {
  agent: string;
  name: string;
  state: "start" | "end" | "gone";
  /** The tool that began, or the one that ended. */
  tool?: string;
  /** The nodes a call names, where it names any: where the agent is looking. */
  ids?: string[];
};
/** A real path: the tabs of that document. Roots: the tabs of every document under one of them. */
export type Where = string | readonly string[];

// showing the document to the person is not work on it
const UNSEEN = new Set(["klein_open_in_editor"]);
const MAX_IDS = 8;

/**
 * Follows each connection's tool calls and says what the tabs should hear. A call that names no document (the
 * schema) is told where the connection last worked, or, before it has named one, to every tab under its roots.
 */
export function trackActivity(tell: (where: Where, a: AgentActivity) => void) {
  const conns = new Map<string, { calls: number; real?: string }>();
  const who = (actor: Actor) => ({ agent: actor.id, name: actor.name ?? actor.id });
  return {
    /** Before a tool runs. Returns what to call when it has ended, however it ended. */
    began(
      conn: { id: string; roots: readonly string[] },
      actor: Actor,
      tool: string,
      args: unknown,
    ): () => void {
      if (actor.kind !== "agent" || UNSEEN.has(tool)) return () => {};
      const c = conns.get(conn.id) ?? { calls: 0 };
      conns.set(conn.id, c);
      const a = (args ?? {}) as Record<string, unknown>;
      if (typeof a.doc === "string" && !a.doc.includes("#"))
        try {
          c.real = resolveInside(conn.roots, a.doc, { mustExist: true }).real;
        } catch (e) {
          if (!(e instanceof Refused)) throw e; // the tool itself will say what is wrong with the path
        }
      const where = c.real ?? conn.roots;
      const ids = [a.ids, a.target, a.root]
        .flat()
        .filter((v): v is string => typeof v === "string" && v.length <= 200)
        .slice(0, MAX_IDS);
      c.calls++;
      tell(where, { ...who(actor), state: "start", tool, ...(ids.length ? { ids } : {}) });
      return () => {
        // calls made side by side are one stretch of work: only the last to end is told
        if (--c.calls === 0) tell(where, { ...who(actor), state: "end", tool });
      };
    },
    left(conn: { id: string; roots: readonly string[] }, actor: Actor): void {
      if (conns.delete(conn.id)) tell(conn.roots, { ...who(actor), state: "gone" });
    },
  };
}
