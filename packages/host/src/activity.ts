import type { Actor } from "@klein/core";
import { Refused, resolveInside } from "./sandbox.ts";

/**
 * What an agent is doing, for the tabs that show the document it works on: a tool call began, its last call in
 * flight ended, or it went away. Told and forgotten: the daemon keeps none of it, and no tool reads it.
 */
export type AgentActivity = {
  agent: string;
  name: string;
  /** "job": how far the export this agent started has come. */
  state: "start" | "end" | "gone" | "job";
  /** The tool that began, or the one that ended. */
  tool?: string;
  /** The nodes a call names, where it names any: where the agent is looking. */
  ids?: string[];
  /** How the call that ended went. The reason for a refusal is the agent's to read, not the tab's. */
  ended?: "ok" | "refused";
  /** A job's frames so far, of how many. `over`: it has ended, however it ended. */
  frame?: number;
  frames?: number;
  over?: true;
};
/**
 * A real path: the tabs of that document. Roots: the tabs of every document under one of them. Told with
 * `exact` when the call named that very document, not a branch of it and not nothing (M20): a guest's tab hears
 * only those.
 */
export type Where = string | readonly string[];

// showing the document to the person is not work on it
const UNSEEN = new Set(["klein_open_in_editor"]);
const MAX_IDS = 8;
/** A running job is told to the tabs at most this often: four times a second reads as steady progress. */
const JOB_EVERY_MS = 250;

/**
 * Follows each connection's tool calls and says what the tabs should hear. A call that names no document (the
 * schema) is told where the connection last worked, or, before it has named one, to every tab under its roots.
 */
export function trackActivity(
  tell: (where: Where, a: AgentActivity, exact: boolean) => void,
  now: () => number = Date.now,
) {
  const conns = new Map<string, { calls: number; real?: string }>();
  const who = (actor: Actor) => ({ agent: actor.id, name: actor.name ?? actor.id });
  /** Who last asked for an export of each document: a job does not know its agent, and one runs per document. */
  const exporters = new Map<string, { agent: string; name: string; exact: boolean; job?: string }>();
  const told = new Map<string, number>();
  return {
    /** Before a tool runs. Returns what to call when it has ended, saying how where that is known. */
    began(
      conn: { id: string; roots: readonly string[] },
      actor: Actor,
      tool: string,
      args: unknown,
    ): (ended?: "ok" | "refused") => void {
      if (actor.kind !== "agent" || UNSEEN.has(tool)) return () => {};
      const c = conns.get(conn.id) ?? { calls: 0 };
      conns.set(conn.id, c);
      const a = (args ?? {}) as Record<string, unknown>;
      let exact = false;
      if (typeof a.doc === "string" && !a.doc.includes("#"))
        try {
          c.real = resolveInside(conn.roots, a.doc, { mustExist: true }).real;
          exact = true;
        } catch (e) {
          if (!(e instanceof Refused)) throw e; // the tool itself will say what is wrong with the path
        }
      const where = c.real ?? conn.roots;
      const ids = [a.ids, a.target, a.root]
        .flat()
        .filter((v): v is string => typeof v === "string" && v.length <= 200)
        .slice(0, MAX_IDS);
      c.calls++;
      const exporting = tool === "klein_export" ? c.real : undefined;
      if (exporting) exporters.set(exporting, { ...who(actor), exact });
      tell(where, { ...who(actor), state: "start", tool, ...(ids.length ? { ids } : {}) }, exact);
      return (ended) => {
        // an export that started no job (a still, a refusal): the next job of this document is someone else's
        if (exporting && exporters.get(exporting)?.job === undefined) exporters.delete(exporting);
        // calls made side by side are one stretch of work: only the last to end is told
        if (--c.calls === 0)
          tell(where, { ...who(actor), state: "end", tool, ...(ended ? { ended } : {}) }, exact);
      };
    },
    /** A job changed (Jobs.onChange). Told to its document's tabs if an agent asked for it, a person's own is not. */
    job(job: { id: string; state: string; frame: number; frames: number; doc?: string }): void {
      const by = job.doc === undefined ? undefined : exporters.get(job.doc);
      if (!by || job.doc === undefined) return;
      by.job ??= job.id;
      if (by.job !== job.id) return;
      const over = job.state !== "queued" && job.state !== "running";
      if (over) {
        told.delete(job.id);
        exporters.delete(job.doc);
      } else {
        if (now() - (told.get(job.id) ?? Number.NEGATIVE_INFINITY) < JOB_EVERY_MS) return;
        told.set(job.id, now());
      }
      const { agent, name, exact } = by;
      tell(
        job.doc,
        { agent, name, state: "job", frame: job.frame, frames: job.frames, ...(over ? { over } : {}) },
        exact,
      );
    },
    left(conn: { id: string; roots: readonly string[] }, actor: Actor): void {
      if (conns.delete(conn.id)) tell(conn.roots, { ...who(actor), state: "gone" }, false);
    },
  };
}
