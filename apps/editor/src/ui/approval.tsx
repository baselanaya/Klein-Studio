import { useEffect, useRef } from "react";
import type { ApprovalRequest, DocClient } from "../doc-client.ts";
import { type Agent, displayName, monogram } from "../model.ts";
import { tintStyle } from "./lane.tsx";

/**
 * An agent wants to make a destructive change and the daemon is holding it for the person. A modal dialog: the
 * browser keeps the focus inside, and Escape is the safe answer. Only this tab's answer reaches the daemon.
 */
export function ApprovalPrompt({ client, agents }: { client: DocClient; agents: readonly Agent[] }) {
  const request = client.requests[0];
  const dialog = useRef<HTMLDialogElement>(null);
  const deny = useRef<HTMLButtonElement>(null);
  /** The request the open dialog is about; null once it has been answered or withdrawn. */
  const shown = useRef<ApprovalRequest | null>(null);
  const id = request?.id;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a request is the same request while its id is
  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (request) {
      shown.current = request;
      if (!d.open) d.showModal();
      deny.current?.focus(); // the safe answer first
    } else if (d.open) {
      shown.current = null; // withdrawn by the daemon: nothing to answer
      d.close();
    }
  }, [id]);
  const who = request ? displayName(request.name) : "";
  const index = agents.find((a) => a.id === request?.agent)?.index ?? 0;

  return (
    <dialog
      ref={dialog}
      className="k-dialog"
      aria-labelledby="approval-title"
      aria-describedby="approval-what"
      onClose={(e) => {
        const answered = shown.current;
        shown.current = null;
        // Escape, or anything but the Allow button, is a no
        if (answered) client.answer(answered.id, e.currentTarget.returnValue === "allow");
        e.currentTarget.returnValue = "";
      }}
    >
      {request && (
        <form method="dialog">
          <h1 id="approval-title" className="t-title">
            <span className="k-agent-mono" style={tintStyle(index)} aria-hidden="true">
              {monogram(request.name)}
            </span>
            Allow {who} to make this change?
          </h1>
          <div id="approval-what">
            <p>
              {who} asks to “{request.label}”. It waits for your answer and does nothing until you give one.
            </p>
            <ul className="k-dialog-lines">
              {request.lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
          <div className="k-dialog-actions">
            <button type="submit" ref={deny} value="deny" className="k-btn k-btn--secondary k-btn--lg">
              Deny
            </button>
            <button type="submit" value="allow" className="k-btn k-btn--primary k-btn--lg">
              Allow change
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}
