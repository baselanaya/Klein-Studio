import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Ctx, callTool, openWorkspace } from "@klein/host";

// The evaluation questions are for a model. This test answers each the way a model would have to, with
// read-only tool calls, so an answer in the file cannot go stale.
const pairs = [
  ...readFileSync("fixtures/evals/m2.xml", "utf8").matchAll(
    /<question>(.*?)<\/question>\s*<answer>(.*?)<\/answer>/gs,
  ),
].map((m) => ({ question: m[1] as string, answer: m[2] as string }));
const doc = "settings.klein";
let root: string;
let ctx: Ctx;
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "klein-evals-")));
  cpSync("fixtures/settings.klein", join(root, doc));
  const workspace = openWorkspace({ journalDir: join(root, "journal") });
  ctx = { actor: { kind: "agent", id: "eval" }, roots: [root], workspace };
});
afterAll(() => rmSync(root, { recursive: true }));

// biome-ignore lint/suspicious/noExplicitAny: answers are read freely
async function ask(name: string, args: Record<string, unknown>): Promise<any> {
  const r = await callTool(ctx, name, args);
  if ("problems" in r) throw new Error(JSON.stringify(r.problems));
  return r.structured;
}
type Row = { id: string; name: string; parent: string; props: Record<string, unknown> };
const find = async (where: Record<string, unknown>): Promise<{ id: string; name: string; path: string }[]> =>
  (await ask("klein_find_nodes", { doc, where, limit: 200 })).matches;
const nodes = async (ids: string[], format = "detailed"): Promise<Row[]> =>
  (await ask("klein_get_nodes", { doc, ids, response_format: format })).nodes;
const fillOf = (n: Row) => JSON.stringify(n.props.fills);

const solvers: (() => Promise<string>)[] = [
  async () => String((await find({ name: "Toggle (on)" })).length),
  async () => {
    const labels = await nodes((await find({ kind: "text", name: "Label" })).map((m) => m.id));
    const odd = labels.filter((l) => labels.filter((o) => fillOf(o) === fillOf(l)).length === 1);
    return odd.map((l) => l.props.content).join("|");
  },
  async () => {
    const [note] = await find({ kind: "text", name: "Footnote text" });
    const screen = (await ask("klein_get_outline", { doc, depth: 2 })).nodes.find(
      (n: { kind: string }) => n.kind === "frame",
    );
    const { boxes } = await ask("klein_check", { doc, target: screen.id, boxes_for: [note?.id] });
    const box = boxes[note?.id as string];
    return `${box.lines},${box.h}`;
  },
  async () => {
    const texts = await nodes((await find({ kind: "text" })).map((m) => m.id));
    const families = texts.map((t) => t.props.font);
    const lone = texts.filter((t) => families.filter((f) => f === t.props.font).length === 1);
    return lone.map((t) => `${t.props.font}: ${t.props.content}`).join("|");
  },
  async () => {
    const [avatar] = await nodes((await find({ name: "Avatar" })).map((m) => m.id));
    const toggles = await nodes((await find({ name: "Toggle" })).map((m) => m.id));
    const same = toggles.filter((t) => fillOf(t) === fillOf(avatar as Row));
    const rows = await nodes(same.map((t) => t.parent));
    return rows.map((r) => r.name).join("|");
  },
];

test("there are five questions, each with a solver", () => {
  expect(pairs).toHaveLength(5);
  expect(solvers).toHaveLength(pairs.length);
});
test.each(pairs.map((p, i) => [i + 1, p.question, p.answer] as const))(
  "question %i: %s",
  async (i, _q, answer) => {
    expect(await (solvers[i - 1] as () => Promise<string>)()).toBe(answer);
  },
);
