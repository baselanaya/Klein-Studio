import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PROPS } from "@klein/core";
import { LOWERINGS, TOOLS, TOPICS } from "@klein/host";
import { loadSkills } from "@modelcontextprotocol/server/ext/skills/node";
import { installSkills, SKILLS, SKILLS_DIR } from "../src/skills.ts";

const read = (name: string) => readFileSync(join(SKILLS_DIR, name, "SKILL.md"), "utf8");

/** The top-level keys of the object literal that starts at text[at] ("{"). */
function keysAt(text: string, at: number): string[] {
  const keys: string[] = [];
  let depth = 0;
  let expectKey = false;
  for (let i = at; i < text.length; i++) {
    const c = text[i] as string;
    if (c === "{" || c === "[") {
      depth++;
      expectKey = depth === 1;
    } else if (c === "}" || c === "]") {
      if (--depth === 0) return keys;
    } else if (c === "," && depth === 1) expectKey = true;
    else if (c === '"' && !expectKey) i = text.indexOf('"', i + 1);
    else if (expectKey && /[A-Za-z_"]/.test(c)) {
      const key = /^"?([A-Za-z_][A-Za-z0-9_]*)/.exec(text.slice(i))?.[1] as string;
      keys.push(key);
      i += key.length - 1 + (c === '"' ? 2 : 0); // past a quoted key's closing quote
      expectKey = false;
    }
  }
  throw new Error(`unclosed object at ${at}`);
}

test("the three skills are there, valid for the MCP Skills extension", async () => {
  expect(readdirSync(SKILLS_DIR).sort()).toEqual([...SKILLS].sort());
  // strict: any problem (a frontmatter YAML cannot read, a name that is not its folder's) throws
  const catalog = await loadSkills(SKILLS_DIR, { strict: true });
  expect(catalog.entries.map((s) => s.frontmatter.name)).toEqual([...SKILLS]);
});

test.each(SKILLS)("%s: frontmatter, length, and every tool, argument and guide it names exist", (name) => {
  const text = read(name);
  const front = /^---\nname: ([a-z-]+)\ndescription: (.+)\n---\n/.exec(text);
  expect(front?.[1]).toBe(name);
  expect(front?.[2]?.length).toBeGreaterThan(50);
  expect(front?.[2]?.length).toBeLessThanOrEqual(1024);
  expect(text.split("\n").length).toBeLessThan(150);
  // tools
  for (const tool of text.match(/klein_[a-z_]+/g) ?? []) expect(Object.keys(TOOLS), name).toContain(tool);
  // arguments: every `klein_x { ... }` call's top-level keys are inputs of that tool
  let calls = 0;
  for (const m of text.matchAll(/(klein_[a-z_]+) \{/g)) {
    const input = Object.keys(TOOLS[m[1] as string]?.input ?? {});
    for (const key of keysAt(text, (m.index as number) + m[0].length - 1))
      expect(input, `${name}: ${m[1]} { ${key} }`).toContain(key);
    calls++;
  }
  expect(calls).toBeGreaterThan(5);
  // guides
  for (const [, topic] of text.matchAll(/klein:\/\/docs\/([a-z]+)/g))
    expect(Object.keys(TOPICS)).toContain(topic);
  for (const [, topic] of text.matchAll(/topic: "([a-z]+)"/g)) expect(Object.keys(TOPICS)).toContain(topic);
  // ops, and the top-level keys of every props object: each is a property of some kind
  const ops = ["create", "set", "copy", "move", "delete", "script", ...Object.keys(LOWERINGS)];
  for (const [, op] of text.matchAll(/"op": ?"([a-z]+)"/g)) expect(ops, `${name}: op ${op}`).toContain(op);
  const props = new Set(Object.values(PROPS).flatMap((p) => Object.keys(p.shape)));
  for (const m of text.matchAll(/"?props"?: \{/g))
    for (const key of keysAt(text, (m.index as number) + m[0].length - 1))
      expect(props.has(key), `${name}: prop ${key}`).toBe(true);
});

test("the argument check catches a wrong argument", () => {
  const text = 'klein_job { id: "j", wait: 25, cancel: true }';
  expect(keysAt(text, text.indexOf("{"))).toEqual(["id", "wait", "cancel"]);
  const nested = 'klein_find_nodes { doc, where: { kind: "text", within: "x" }, "limit": 2 }';
  expect(keysAt(nested, nested.indexOf("{"))).toEqual(["doc", "where", "limit"]);
});

test("install: writes, leaves identical skills alone, refuses a different one unless forced", () => {
  const dir = mkdtempSync(join(tmpdir(), "klein-skills-"));
  try {
    expect(installSkills(dir, false)).toEqual(SKILLS.map((s) => ({ path: join(dir, s), state: "written" })));
    expect(readFileSync(join(dir, "klein-design", "SKILL.md"), "utf8")).toBe(read("klein-design"));
    expect(installSkills(dir, false).map((r) => r.state)).toEqual(["unchanged", "unchanged", "unchanged"]);
    writeFileSync(join(dir, "klein-motion", "SKILL.md"), "mine");
    expect(() => installSkills(dir, false)).toThrow(/klein-motion.*--force/s);
    expect(readFileSync(join(dir, "klein-motion", "SKILL.md"), "utf8")).toBe("mine"); // nothing written
    expect(installSkills(dir, true).map((r) => r.state)).toEqual(["unchanged", "written", "unchanged"]);
    expect(readFileSync(join(dir, "klein-motion", "SKILL.md"), "utf8")).toBe(read("klein-motion"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("klein skill install --dir: prints what it wrote; exit 1 on a different skill", () => {
  const dir = mkdtempSync(join(tmpdir(), "klein-skills-"));
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [resolve("packages/mcp/src/cli.ts"), "skill", "install", ...args], {
      encoding: "utf8",
    });
  try {
    const r = run("--dir", dir);
    expect([r.status, r.stderr]).toEqual([0, ""]);
    expect(r.stdout).toBe(SKILLS.map((s) => `wrote ${join(dir, s)}\n`).join(""));
    writeFileSync(join(dir, "klein-review", "SKILL.md"), "mine");
    const refused = run("--dir", dir);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toMatch(/klein-review/);
    expect(run("--dir", dir, "--force").status).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
