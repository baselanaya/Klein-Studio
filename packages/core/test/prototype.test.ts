import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { applyBatch } from "../src/apply.ts";
import { parse } from "../src/codec.ts";
import { ease } from "../src/motion.ts";
import { easeCss, linkAt, linkedFrames, linkMotion, linksIn } from "../src/prototype.ts";
import type { Doc, Id } from "../src/types.ts";
import { docOf, fakeEnv } from "./env.ts";

let n = 0;
const mint = () => `l${++n}` as Id;
const hello = () => {
  const r = parse(JSON.parse(readFileSync("fixtures/hello.klein", "utf8")));
  if (!r.ok) throw new Error("fixture does not parse");
  return r.doc as Doc;
};
const frame = (ref: `$${string}`, x: number) => ({
  op: "create" as const,
  ref,
  kind: "frame" as const,
  at: { parent: "p1" as Id },
  props: { x, y: 0, w: 200, h: 400 },
});
/** Three screens: Home's card goes to Detail, the card's button to Settings; Detail goes back Home. */
const flow = () => {
  const r = applyBatch(
    hello(),
    [
      frame("$home", 1000),
      frame("$detail", 1300),
      frame("$settings", 1600),
      {
        op: "create",
        ref: "$card",
        kind: "frame",
        at: { parent: "$home" },
        props: { x: 20, y: 100, w: 160, h: 200, link: { to: "$detail", transition: "push" } },
      },
      {
        op: "create",
        ref: "$button",
        kind: "rect",
        at: { parent: "$card" },
        props: { x: 10, y: 150, w: 140, h: 40, link: { to: "$settings", on: "hover" } },
      },
      {
        op: "create",
        kind: "rect",
        at: { parent: "$detail" },
        props: { w: 200, h: 60, link: { to: "$home", transition: "slide", from: "left" } },
      },
    ],
    mint,
  );
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  return { doc: r.doc, ...(r.refs as Record<"$home" | "$detail" | "$settings" | "$card" | "$button", Id>) };
};

test("a link names a frame, by $ref in the batch; anything else is refused where it is written", () => {
  const f = flow();
  expect(f.doc.nodes.get(f.$card)?.props.link).toEqual({ to: f.$detail, transition: "push" });
  const bad = applyBatch(f.doc, [{ op: "set", id: f.$card, props: { link: { to: f.$button } } }], mint);
  expect(!bad.ok && bad.problems.map((p) => [p.code, p.path])).toEqual([["bad-value", "props.link.to"]]);
  const odd = applyBatch(
    f.doc,
    [{ op: "set", id: f.$card, props: { link: { to: f.$home, transition: "fold" } } }],
    mint,
  );
  expect(odd.ok).toBe(false);
});

test("the link under a point: the innermost linked node; a node without one passes the click to its parent", () => {
  const f = flow();
  // the button is at 30, 250 … 170, 290 in Home: the card's 20, 100 plus its own 10, 150
  expect(linkAt(f.doc, f.$home, fakeEnv, 100, 270)).toMatchObject({
    id: f.$button,
    link: { to: f.$settings },
  });
  expect(linkAt(f.doc, f.$home, fakeEnv, 100, 120)).toMatchObject({ id: f.$card, link: { to: f.$detail } });
  expect(linkAt(f.doc, f.$home, fakeEnv, 5, 5)).toBeUndefined();
  expect(linkedFrames(f.doc, f.$home)).toEqual([f.$home, f.$detail, f.$settings]);
  expect(linkedFrames(f.doc, f.$settings)).toEqual([f.$settings]);
});

test("each transition's keyframes; the easing is the ease, sampled", () => {
  const to = "x" as Id;
  expect(linkMotion({ to })).toMatchObject({
    on: "click",
    duration: 300,
    in: [{ opacity: 0 }, { opacity: 1 }],
  });
  expect(linkMotion({ to, transition: "instant" })).toMatchObject({ duration: 0, in: [] });
  expect(linkMotion({ to, transition: "slide", from: "bottom" })).toEqual(
    expect.objectContaining({ in: [{ transform: "translateY(100%)" }, { transform: "translate(0, 0)" }] }),
  );
  const push = linkMotion({ to, transition: "push", duration: 0.5 });
  expect(push.duration).toBe(500);
  expect(push.out).toEqual([{ transform: "translate(0, 0)" }, { transform: "translateX(-100%)" }]);
  const spring = { spring: { bounce: 0.4 } } as const;
  const points = easeCss(spring).slice(7, -1).split(", ").map(Number);
  expect(points).toHaveLength(41);
  expect(points[20]).toBeCloseTo(ease(spring, 0.5), 3);
  expect(Math.max(...points)).toBeGreaterThan(1); // the overshoot survives
  expect(easeCss("linear")).toBe("linear");
});

test("a link on a layer of a component plays in every instance, by its address; one on an instance plays too", () => {
  const doc = docOf(
    [
      "frame",
      "nav",
      { w: 100, h: 20, component: true },
      [["rect", "go", { w: 20, h: 20, link: { to: "b" } }]],
    ],
    [
      "frame",
      "f",
      { w: 100, h: 100 },
      [
        ["instance", "i", { component: "nav", w: 100, h: 20 }],
        [
          "instance",
          "j",
          { component: "nav", y: 40, w: 100, h: 20, link: { to: "b" }, "o:go:link": { to: "f" } },
        ],
      ],
    ],
    ["frame", "b", { x: 300, w: 100, h: 100 }, []],
  );
  expect(linksIn(doc, "f" as Id, fakeEnv).map((l) => [l.id, l.link.to])).toEqual([
    ["i/go", "b"],
    ["j", "b"],
    ["j/go", "f"],
  ]);
  expect(linkAt(doc, "f" as Id, fakeEnv, 5, 5)?.id).toBe("i/go");
  expect(linkedFrames(doc, "i" as Id)).toEqual(["i", "b"]);
});
