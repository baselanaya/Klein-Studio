import { useCallback, useState } from "react";

/**
 * Where a menu is put: in the landmark its button is in, not at the end of the page outside every landmark,
 * where a screen reader's list of regions would not have it. Returns a ref for the button and the element for
 * the menu's portal (undefined until the button is there: the page's end, as before).
 */
export function useLandmark(): [(node: HTMLElement | null) => void, HTMLElement | undefined] {
  const [el, setEl] = useState<HTMLElement>();
  const ref = useCallback(
    (node: HTMLElement | null) =>
      setEl(node?.closest<HTMLElement>("header, main, aside, footer, nav, section") ?? undefined),
    [],
  );
  return [ref, el];
}
