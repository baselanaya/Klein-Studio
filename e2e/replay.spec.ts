// v1-product §13.2: the session replay film. An agent builds a card in five transactions; the replay of that
// session decodes to the same frames twice, lasts steps x seconds within a frame, and its WebVTT has one cue per
// transaction, in order, at the frames the step starts and ends on.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { type Klein, startKlein } from "./harness.ts";

const doc = "hello.klein";
const solid = (color: string) => [{ kind: "solid", color }];
let klein: Klein;
test.beforeEach(async () => {
  klein = await startKlein("fixtures/hello.klein");
});
test.afterEach(async () => klein.stop());

type Agent = Awaited<ReturnType<Klein["agent"]>>;
async function finished(agent: Agent, id: string) {
  for (const end = Date.now() + 60_000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    const job = await agent.call("klein_job", { id });
    if (!["queued", "running"].includes(job.state)) return job;
  }
  throw new Error("the replay did not end in time");
}
/** Every decoded frame's MD5, in order. */
const frameHashes = (file: string) =>
  execFileSync("ffmpeg", ["-v", "error", "-i", file, "-f", "framemd5", "-"], { encoding: "utf8" })
    .split("\n")
    .filter((l) => l && !l.startsWith("#"))
    .map((l) => l.split(",").at(-1)?.trim());
/** Every decoded frame, shrunk to 64 px wide, RGB. */
const smallFrames = (file: string) => {
  const raw = execFileSync("ffmpeg", [
    "-v",
    "error",
    "-i",
    file,
    "-vf",
    "scale=64:-2",
    "-f",
    "rawvideo",
    "-pix_fmt",
    "rgb24",
    "-",
  ]);
  const size = raw.length / frameHashes(file).length;
  return Array.from({ length: raw.length / size }, (_, k) => raw.subarray(k * size, (k + 1) * size));
};
const maxDiff = (a: Uint8Array, b: Uint8Array) =>
  a.reduce((m, v, i) => Math.max(m, Math.abs(v - (b[i] as number))), 0);
const seconds = (stamp: string) => {
  const [h, m, s] = stamp.split(":").map(Number) as [number, number, number];
  return h * 3600 + m * 60 + s;
};

test("replay: the same frames twice, steps x seconds long, one cue per transaction at its frames", async () => {
  test.setTimeout(120_000);
  const agent = await klein.agent();
  const page = (await agent.call("klein_get_outline", { doc, depth: 1 })).nodes.find(
    (n: { kind: string }) => n.kind === "page",
  ).id;
  const made = await agent.apply(doc, "A card", [
    {
      op: "create",
      ref: "$card",
      kind: "frame",
      name: "Card",
      at: { parent: page },
      props: { w: 320, h: 200, fills: solid("#1F2937"), radius: 16 },
    },
  ]);
  const card = made.refs.$card;
  const labels = ["A title", "A <b>bold</b> button", "The button turns green", "A softer corner"];
  await agent.apply(doc, labels[0] as string, [
    {
      op: "create",
      kind: "text",
      at: { parent: card },
      props: { x: 20, y: 20, content: "Pricing", size: 28, fills: solid("#F8FAFC") },
    },
  ]);
  const made2 = await agent.apply(doc, labels[1] as string, [
    {
      op: "create",
      ref: "$b",
      kind: "rect",
      at: { parent: card },
      props: { x: 20, y: 130, w: 120, h: 44, fills: solid("#3B82F6") },
    },
  ]);
  await agent.apply(doc, labels[2] as string, [
    { op: "set", id: made2.refs.$b, props: { fills: solid("#22C55E") } },
  ]);
  await agent.apply(doc, labels[3] as string, [{ op: "set", id: card, props: { radius: 32 } }]);
  const t = 0.5;

  const films: string[] = [];
  for (const name of ["a.mp4", "b.mp4"]) {
    const started = await agent.call("klein_export", {
      doc,
      target: card,
      format: "replay",
      save_as: name,
      t,
    });
    expect(started.files).toEqual([`klein-out/${name}`, `klein-out/${name.replace(".mp4", ".vtt")}`]);
    const job = await finished(agent, started.job);
    expect(job.state, job.error).toBe("done");
    films.push(join(klein.root, "klein-out", name));
  }
  const [a, b] = films.map(frameHashes) as [string[], string[]];
  expect(a).toHaveLength(5 * t * 30);
  expect(b).toEqual(a);
  const small = smallFrames(films[0] as string);

  const duration = Number(
    execFileSync(
      "ffprobe",
      ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", films[0] as string],
      {
        encoding: "utf8",
      },
    ),
  );
  expect(Math.abs(duration - 5 * t)).toBeLessThanOrEqual(1 / 30);

  const vtt = readFileSync(films[0]?.replace(".mp4", ".vtt") as string, "utf8");
  const cues = vtt
    .split("\n\n")
    .slice(1)
    .map((c) => c.split("\n"));
  expect(cues.map((c) => c[2])).toEqual(
    ["A card", ...labels].map((l) => `claude-code: ${l.replace(/</g, "&lt;").replace(/>/g, "&gt;")}`),
  );
  for (const [k, c] of cues.entries()) {
    const [start, end] = (c[1] as string).split(" --> ").map(seconds) as [number, number];
    expect(Math.abs(start - k * t)).toBeLessThanOrEqual(1 / 30);
    expect(Math.abs(end - (k + 1) * t)).toBeLessThanOrEqual(1 / 30);
    // a step holds one picture from its cue's start to its end, and it is not the step before's
    const [first, last] = [small[Math.round(start * 30)], small[Math.round(end * 30) - 1]] as [
      Uint8Array,
      Uint8Array,
    ];
    expect(maxDiff(first, last)).toBeLessThan(24);
    if (k) expect(maxDiff(first, small[Math.round(start * 30) - 1] as Uint8Array)).toBeGreaterThan(48);
  }
});
