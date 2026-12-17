import type { ReactNode } from "react";

/** Spread on a button: interest in it (hover, focus, a long press) shows the `<Tip>` with this id. */
export const tip = (id: string) => ({ interestfor: id }) as object;

/**
 * A tooltip: the browser's hint popover, anchored to the button that shows interest in it. It names what the
 * button already names for a screen reader (`aria-label`), so it adds nothing there; the keys are for the eye,
 * and `aria-keyshortcuts` on the button says them.
 * Where `interestfor` is not supported there is no tooltip, and the button keeps its name.
 */
export function Tip({ id, keys, children }: { id: string; keys?: string | undefined; children: ReactNode }) {
  return (
    <span id={id} className="k-tip" {...({ popover: "hint" } as object)}>
      {children}
      {keys && (
        <span className="keys" aria-hidden="true">
          {(keys === "+" ? ["+"] : keys.split(/[ +]/)).map((k) => (
            <kbd key={k} className="k-kbd">
              {k}
            </kbd>
          ))}
        </span>
      )}
    </span>
  );
}
