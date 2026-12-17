import { readFileSync } from "node:fs";
import { childrenOf, type Doc, type Id, openSession, parse } from "@klein/core";
import { copyData, pasteOps } from "../src/clipboard.ts";

const doc = ((): Doc => {
  const r = parse(JSON.parse(readFileSync("fixtures/hello.klein", "utf8")));
  if (!r.ok) throw new Error("fixture");
  return r.doc;
})();
const me = { kind: "user" as const, id: "editor", name: "You" };

test("what is copied pastes as the same layers, children and all, under new ids", () => {
  const text = copyData(doc, ["n_home" as Id]);
  const pasted = pasteOps(text, { parent: "p1" as Id });
  expect(pasted?.refs).toEqual(["$paste0"]);
  const session = openSession(doc);
  const r = session.apply({ actor: me, label: "Paste", ops: pasted?.ops ?? [] });
  expect(r.ok).toBe(true);
  const frames = childrenOf(session.doc, "p1" as Id);
  expect(frames.map((n) => n.name)).toEqual(["Home", "Home"]);
  const [was, copy] = frames;
  expect(copy?.id).not.toBe(was?.id);
  expect(copy?.props).toEqual(was?.props);
  const inside = (id?: Id) => childrenOf(session.doc, id as Id).map((n) => [n.kind, n.name, n.props]);
  expect(inside(copy?.id)).toEqual(inside(was?.id));
});

test("a layer and something inside it, both selected, are copied once", () => {
  const ops = pasteOps(copyData(doc, ["n_card", "n_home"] as Id[]), { parent: "p1" as Id })?.ops ?? [];
  expect(ops).toHaveLength(3); // the frame and its two layers
});

test("text that is not Klein's is not layers: it is pasted as words", () => {
  expect(pasteOps("Account settings", { parent: "p1" as Id })).toBeNull();
  expect(pasteOps('{"klein":"clip","version":99,"nodes":[]}', { parent: "p1" as Id })).toBeNull();
  expect(
    pasteOps('{"klein":"clip","version":1,"nodes":[{"kind":"page"}]}', { parent: "p1" as Id }),
  ).toBeNull();
});
