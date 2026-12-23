import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { type AgentActivity, trackActivity, type Where } from "../src/activity.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "klein-activity-")));
writeFileSync(join(root, "a.klein"), "{}");
const conn = { id: "c1", roots: [root] };
const agent = { kind: "agent", id: "agent:claude-code:c1", name: "claude-code" } as const;
const told = () => {
  const out: [Where, AgentActivity][] = [];
  return { out, track: trackActivity((where, a) => out.push([where, a])) };
};

test("a call is told to the tabs of the document it names, with the nodes it names", () => {
  const { out, track } = told();
  const end = track.began(conn, agent, "klein_render_image", { doc: "a.klein", target: "n1" });
  end();
  expect(out).toEqual([
    [
      join(root, "a.klein"),
      { agent: agent.id, name: "claude-code", state: "start", tool: "klein_render_image", ids: ["n1"] },
    ],
    [
      join(root, "a.klein"),
      { agent: agent.id, name: "claude-code", state: "end", tool: "klein_render_image" },
    ],
  ]);
});

test("a call that names no document goes where the agent last worked, or to its roots before that", () => {
  const { out, track } = told();
  track.began(conn, agent, "klein_get_schema", {})();
  track.began(conn, agent, "klein_get_outline", { doc: "a.klein" })();
  track.began(conn, agent, "klein_get_schema", {})();
  expect(out.map(([where]) => where)).toEqual([
    [root],
    [root],
    join(root, "a.klein"),
    join(root, "a.klein"),
    join(root, "a.klein"),
    join(root, "a.klein"),
  ]);
});

test("calls side by side end once; opening the editor, a person and a branch are not told", () => {
  const { out, track } = told();
  const [one, two] = [
    track.began(conn, agent, "klein_check", {}),
    track.began(conn, agent, "klein_check", {}),
  ];
  one();
  expect(out.filter(([, a]) => a.state === "end")).toHaveLength(0);
  two();
  expect(out.filter(([, a]) => a.state === "end")).toHaveLength(1);
  out.length = 0;
  track.began(conn, agent, "klein_open_in_editor", { doc: "a.klein" })();
  track.began(conn, { kind: "user", id: "user:klein:c2" }, "klein_check", { doc: "a.klein" })();
  expect(out).toEqual([]);
  // a branch is its own copy: the tab shows main, so the call is told where the agent worked before (its roots)
  track.began({ id: "c3", roots: [root] }, agent, "klein_get_outline", { doc: "a.klein#try" })();
  expect(out.every(([where]) => Array.isArray(where))).toBe(true);
});

test("an agent that leaves is told once, and only if it was ever seen", () => {
  const { out, track } = told();
  track.left(conn, agent);
  expect(out).toEqual([]);
  track.began(conn, agent, "klein_check", { doc: "a.klein" })();
  track.left(conn, agent);
  expect(out.at(-1)).toEqual([[root], { agent: agent.id, name: "claude-code", state: "gone" }]);
});
