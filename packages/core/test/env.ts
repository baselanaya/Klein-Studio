import { orderBetween } from "../src/order.ts";
import type { Env, LineBox } from "../src/scene.ts";
import type { Doc, Id, Kind, Node } from "../src/types.ts";

export const HASH = "ab".repeat(32);

/** Every character is size/2 wide, a line is size*lineHeight high, lines break at spaces. */
export const fakeEnv: Env = {
  text: {
    families: ["Hanken Grotesk"],
    measure(run, maxWidth) {
      const advance = run.size / 2;
      const height = run.size * run.lineHeight;
      const rows: string[] = [];
      for (const paragraph of run.content.split("\n")) {
        let row = "";
        for (const word of paragraph.split(" ")) {
          const next = row ? `${row} ${word}` : word;
          if (row && maxWidth !== null && next.length * advance > maxWidth) {
            rows.push(row);
            row = word;
          } else row = next;
        }
        rows.push(row);
      }
      const w = Math.max(...rows.map((r) => r.length * advance));
      const free = (line: number) => (maxWidth === null ? 0 : maxWidth - line);
      const lines: LineBox[] = rows.map((text, i) => ({
        text,
        w: text.length * advance,
        x: { left: 0, center: free(text.length * advance) / 2, right: free(text.length * advance) }[
          run.align
        ],
        baseline: i * height + run.size,
      }));
      return { w, h: rows.length * height, lines };
    },
  },
  assets: { size: (hash) => (hash === HASH ? { w: 64, h: 48 } : null) },
};

/** A node written as [kind, id, props, children]. */
export type T = [kind: Kind, id: string, props?: Record<string, unknown>, children?: T[]];

/** A document with one page `p1` holding the given trees. */
export function docOf(...top: T[]): Doc {
  const nodes = new Map<Id, Node>();
  const add = (list: T[], parent: Id | null) => {
    let order: string | null = null;
    for (const [kind, id, props = {}, children = []] of list) {
      order = orderBetween(order, null);
      nodes.set(id as Id, { id: id as Id, kind, name: id, parent, order, props });
      add(children, id as Id);
    }
  };
  add([["document", "doc", {}, [["page", "p1", {}, top]]]], null);
  return { version: 1, root: "doc" as Id, nodes };
}

/** A document with an empty page `p1` and a scene `s1` holding the given trees (layers and blocks). */
export function sceneOf(props: Record<string, unknown>, ...top: T[]): Doc {
  const nodes = new Map<Id, Node>();
  const add = (list: T[], parent: Id | null) => {
    let order: string | null = null;
    for (const [kind, id, p = {}, children = []] of list) {
      order = orderBetween(order, null);
      nodes.set(id as Id, { id: id as Id, kind, name: id, parent, order, props: p });
      add(children, id as Id);
    }
  };
  add(
    [
      [
        "document",
        "doc",
        {},
        [
          ["page", "p1"],
          ["scene", "s1", props, top],
        ],
      ],
    ],
    null,
  );
  return { version: 1, root: "doc" as Id, nodes };
}
