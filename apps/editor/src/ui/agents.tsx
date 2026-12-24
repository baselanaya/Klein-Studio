import type { Id } from "@klein/core";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { DocClient } from "../doc-client.ts";
import { agentPlace, present, statusOf } from "../model.ts";
import { pieces } from "../presence.ts";
import { tintStyle } from "./lane.tsx";

/**
 * Who is here and what each is doing, with an ear of its own on the client: what agents do changes with every
 * tool call, and nothing else in the editor is drawn again for it.
 */
function useAgents(client: DocClient) {
  const version = useRef(0);
  useSyncExternalStore(
    (fn) =>
      client.subscribe((change) => {
        if (change.peers) return;
        version.current++;
        fn();
      }),
    () => version.current,
  );
  const [now, setNow] = useState(() => Date.now());
  const who = present(client.history, client.activity);
  const clock = Math.max(now, Date.now());
  const doing = who.map((a) => statusOf(a, clock));
  // "working" and what an agent last did go quiet by themselves
  const until = Math.min(...doing.map((d) => d.until));
  useEffect(() => {
    if (until === Number.POSITIVE_INFINITY) return;
    const t = setTimeout(() => setNow(Date.now()), Math.max(0, until - Date.now()) + 20);
    return () => clearTimeout(t);
  }, [until]);
  return { who, doing };
}

/** A sentence with its numbers in the mono face, so a count does not jitter as it climbs. */
const Said = ({ text }: { text: string }) =>
  pieces(text).map((p, i) =>
    p.num ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one sentence, in order
      <span key={i} className="mono">
        {p.text}
      </span>
    ) : (
      p.text
    ),
  );

/** The agents in the top bar: who is here and what each is doing, in the words its cursor shows. */
export function AgentStatus({ client }: { client: DocClient }) {
  const { who, doing } = useAgents(client);
  // a screen reader hears when agents start and when they have gone quiet, not every call in between
  const [said, setSaid] = useState("");
  const busy = doing.some((d) => d.text !== "idle");
  const names = who.map((a) => a.name).join(" and ");
  const changes = who.reduce((n, a) => n + a.changes, 0);
  const heardBusy = useRef(false);
  const changesBefore = useRef(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: said once when agents start or stop, not when a name or a count moves
  useEffect(() => {
    if (busy === heardBusy.current) return;
    heardBusy.current = busy;
    if (busy) {
      changesBefore.current = changes;
      return setSaid(`${names} ${who.length === 1 ? "is" : "are"} working on this document`);
    }
    const made = changes - changesBefore.current;
    setSaid(
      `${names} ${who.length === 1 ? "has" : "have"} gone quiet${made ? ` after ${made} ${made === 1 ? "change" : "changes"}` : ""}`,
    );
  }, [busy]);
  // and a refusal, once for each call refused: the person would otherwise wait for a change that is not coming
  const refused = who
    .filter((a) => a.activity?.refused && a.activity.tool === null)
    .map((a) => `${a.name}:${a.activity?.ended}`)
    .join(" ");
  // biome-ignore lint/correctness/useExhaustiveDependencies: said once per refused call, not when anything else moves
  useEffect(() => {
    const last = who
      .filter((a) => a.activity?.refused)
      .sort((a, b) => (b.activity?.ended ?? 0) - (a.activity?.ended ?? 0))[0];
    if (refused && last) setSaid(`${last.name} was refused`);
  }, [refused]);
  if (!who.length) return null;
  return (
    <>
      <span className="vr" />
      {who.map((a, i) => (
        <span key={a.id} className="k-agent" style={{ marginRight: 6, ...tintStyle(a.index) }}>
          <span className="k-agent-mono">{a.mono}</span>
          {a.name}
          <span className="c-3" style={{ fontWeight: 400 }}>
            <Said text={doing[i]?.text ?? ""} />
          </span>
        </span>
      ))}
      <span className="sr-only" aria-live="polite">
        {said}
      </span>
    </>
  );
}

/**
 * The agents at work on a page that is not the one shown: a dot in each one's tint, in the Pages list. Their
 * cursors are on that page, so here there is nothing else to say where they are.
 */
export function PageAgents({ client, page }: { client: DocClient; page: Id }) {
  const { who, doing } = useAgents(client);
  const doc = client.doc;
  if (!doc) return null;
  return who.map((a, i) =>
    a.activity && doing[i]?.text !== "idle" && agentPlace(doc, client.history, a).page === page ? (
      <span
        key={a.id}
        className="dot-agent"
        role="img"
        style={tintStyle(a.index)}
        aria-label={`${a.name} is working here`}
      />
    ) : null,
  );
}
