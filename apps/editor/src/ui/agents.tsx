import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { DocClient } from "../doc-client.ts";
import { present, statusOf } from "../model.ts";
import { tintStyle } from "./lane.tsx";

/**
 * The agents in the top bar: who is here and what each is doing. A component of its own, with its own ear on the
 * client: what agents do changes with every tool call, and nothing else in the editor is drawn again for it.
 */
export function AgentStatus({ client }: { client: DocClient }) {
  const version = useRef(0);
  useSyncExternalStore(
    (fn) =>
      client.subscribe(() => {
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
  if (!who.length) return null;
  return (
    <>
      <span className="vr" />
      {who.map((a, i) => (
        <span key={a.id} className="k-agent" style={{ marginRight: 6, ...tintStyle(a.index) }}>
          <span className="k-agent-mono">{a.mono}</span>
          {a.name}
          <span className="c-3" style={{ fontWeight: 400 }}>
            {doing[i]?.text}
          </span>
        </span>
      ))}
      <span className="sr-only" aria-live="polite">
        {said}
      </span>
    </>
  );
}
