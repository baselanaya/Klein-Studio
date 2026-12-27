import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Doc, emptyDoc, type Id, type Node, parse, serialize } from "@klein/core";
import { connectDaemon, readDiscovery, TOOLS, tokens } from "@klein/host";
import { Client, type ElicitResult, withInputRequired } from "@modelcontextprotocol/client";
import { SkillsClient } from "@modelcontextprotocol/client/ext/skills";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { z } from "zod";
import { smallTextBoard } from "../../host/test/boards.ts";
import pkg from "../package.json" with { type: "json" };

const cli = resolve("packages/mcp/src/cli.ts");
let run: string;
let root: string;
let outside: string;
const clients: Client[] = [];

const env = () => ({
  ...(process.env as Record<string, string>),
  KLEIN_RUNTIME_DIR: run,
  KLEIN_STATE_DIR: join(run, "state"),
  KLEIN_BROWSER: join(run, "browser.sh"), // records the URL; never the person's real browser
  KLEIN_IDLE_MS: "60000",
});
/** What the person at a client answers when the client puts a question to them (elicitation). */
type Person = (message: string) => ElicitResult;
/**
 * A client of the current revision, 2026-07-28, unless `legacy` asks for the 2025-11-25 handshake. With a
 * `person`, it declares elicitation and answers with them.
 */
async function connect(
  name = "test-client",
  legacy = false,
  args = ["mcp"],
  cwd = root,
  person?: Person,
): Promise<Client> {
  const client = new Client(
    { name, version: "1" },
    {
      ...(legacy ? {} : { versionNegotiation: { mode: { pin: "2026-07-28" } } }),
      ...(person ? { capabilities: { elicitation: {} } } : {}),
    },
  );
  if (person)
    client.setRequestHandler("elicitation/create", async (r) =>
      person("message" in r.params ? r.params.message : ""),
    );
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: [cli, ...args], cwd, env: env() }),
  );
  clients.push(client);
  return client;
}
// biome-ignore lint/suspicious/noExplicitAny: tests read the answers freely
type Answer = any;
/** Calls a tool and holds its answer to the tool's output schema, strictly. */
async function call(client: Client, name: string, args: Record<string, unknown>): Promise<Answer> {
  const r = (await client.callTool({ name, arguments: args })) as Answer;
  const text = r.content.find((c: Answer) => c.type === "text")?.text as string;
  if (r.isError)
    return { isError: true, text, codes: (JSON.parse(text).problems as Answer[]).map((p) => p.code) };
  expect(JSON.parse(text)).toEqual(r.structuredContent); // the text is the same data, for clients that read only text
  const checked = z
    .strictObject((TOOLS[name] as (typeof TOOLS)[string]).output)
    .safeParse(r.structuredContent);
  expect(checked.error?.message, name).toBeUndefined();
  return { ...r.structuredContent, text, image: r.content.find((c: Answer) => c.type === "image") };
}
test("the daemon restarts and the client is the same actor: its history and its undo steps are its own (M18)", async () => {
  cpSync("fixtures/hello.klein", join(root, "again.klein"));
  const client = await connect("agent-a");
  const made = await call(client, "klein_apply", {
    doc: "again.klein",
    label: "before the restart",
    ops: [{ op: "create", kind: "rect", name: "Kept", at: { parent: "n_home" } }],
  });
  const pid = readDiscovery(run)?.pid as number;
  process.kill(pid);
  for (let i = 0; i < 100 && alive(pid); i++) await sleep(50);
  expect(alive(pid)).toBe(false);
  // the next call starts a daemon; the transaction from before is this client's, and steps undoes it
  const history = await call(client, "klein_get_history", { doc: "again.klein" });
  expect(history.isError, history.text).toBeUndefined();
  expect(history.entries.find((e: Answer) => e.rev === made.rev)).toMatchObject({ mine: true });
  expect(readDiscovery(run)?.pid).not.toBe(pid);
  const undone = await call(client, "klein_revert", { doc: "again.klein", steps: 1 });
  expect(undone.reverted).toEqual([expect.objectContaining({ label: "Undo: before the restart" })]);
  // another client is another actor, as before
  const other = await connect("agent-a");
  const theirs = await call(other, "klein_get_history", { doc: "again.klein" });
  expect(theirs.entries.every((e: Answer) => !e.mine)).toBe(true);
});

test("an MCP client cannot call itself klein-cli: only the CLI's own commands are a person at a terminal", async () => {
  cpSync("fixtures/hello.klein", join(root, "who.klein"));
  const client = await connect("klein-cli");
  const set = (x: number) => [{ op: "set", id: "n_card", props: { x } }];
  await call(client, "klein_apply", { doc: "who.klein", label: "From MCP", ops: set(1) });
  writeFileSync(join(root, "tx.json"), JSON.stringify({ label: "From the terminal", ops: set(2) }));
  const r = spawnSync(process.execPath, [cli, "apply", "who.klein", "tx.json"], {
    cwd: root,
    env: env(),
    encoding: "utf8",
  });
  expect(r.status, r.stderr).toBe(0);
  const history = await call(client, "klein_get_history", { doc: "who.klein" });
  expect(history.entries.map((e: Answer) => [e.label, e.actor.kind])).toEqual([
    ["From the terminal", "user"], // through the running daemon, as the CLI
    ["From MCP", "agent"],
  ]);
});

test("eight clients on one file: no edit lost and no rev skipped (M18)", async () => {
  cpSync("fixtures/hello.klein", join(root, "eight.klein"));
  const all = await Promise.all(Array.from({ length: 8 }, (_, i) => connect(`agent-${i}`)));
  const results = await Promise.all(
    all.flatMap((client, who) =>
      Array.from({ length: 5 }, (_, i) =>
        call(client, "klein_apply", {
          doc: "eight.klein",
          label: `${who} ${i}`,
          ops: [{ op: "create", kind: "rect", name: `r ${who} ${i}`, at: { parent: "n_home" } }],
        }),
      ),
    ),
  );
  expect(results.map((r) => r.rev).sort((x, y) => x - y)).toEqual(
    Array.from({ length: 40 }, (_, i) => i + 1),
  );
  const found = await call(all[0] as Client, "klein_find_nodes", {
    doc: "eight.klein",
    where: { kind: "rect", name: "r " },
    limit: 200,
  });
  expect(found.total).toBe(40);
  expect(readDiscovery(run)).toBeDefined(); // one daemon served them all
});

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Stops every client so far: on Windows a folder cannot be removed while a `klein mcp` started in it runs. */
async function closeClients(): Promise<void> {
  for (const c of clients.splice(0)) await c.close();
}
/** Removes a test's folder. On Windows the shared daemon may still watch an open document's folder, which locks
 * it, so a folder that stays busy is left in the temp directory there rather than failing the test. */
function removeDir(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  } catch (e) {
    if (process.platform !== "win32" || (e as NodeJS.ErrnoException).code !== "EBUSY") throw e;
  }
}

beforeAll(() => {
  run = mkdtempSync(join(tmpdir(), "klein-run-"));
  root = realpathSync(mkdtempSync(join(tmpdir(), "klein-root-")));
  outside = realpathSync(mkdtempSync(join(tmpdir(), "klein-outside-")));
  cpSync("fixtures/hello.klein", join(root, "hello.klein"));
  writeFileSync(join(run, "browser.sh"), `#!/bin/sh\nprintf %s "$1" > "${join(run, "opened-url")}"\n`, {
    mode: 0o700,
  });
});
afterAll(async () => {
  await closeClients();
  // stop the daemon these tests started, and only that one
  const pid = readDiscovery(run)?.pid;
  if (pid) process.kill(pid);
  for (let i = 0; pid && alive(pid) && i < 50; i++) await sleep(20);
  if (pid) expect(alive(pid)).toBe(false);
  for (const dir of [run, root, outside]) rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
});

const NAMES = [
  "klein_apply",
  "klein_check",
  "klein_create_document",
  "klein_export",
  "klein_find_nodes",
  "klein_get_editor_state",
  "klein_get_history",
  "klein_get_nodes",
  "klein_get_outline",
  "klein_get_schema",
  "klein_import_asset",
  "klein_job",
  "klein_list_documents",
  "klein_open_in_editor",
  "klein_render_image",
  "klein_revert",
];

test("tools/list: sixteen tools, described, annotated, and under the definition budget", async () => {
  const client = await connect();
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name).sort()).toEqual(NAMES);
  for (const t of tools) {
    expect(t.description?.length, t.name).toBeGreaterThan(20);
    expect(t.annotations?.openWorldHint, t.name).toBe(false);
  }
  const hints = (name: string) => {
    const a = tools.find((t) => t.name === name)?.annotations;
    return [a?.readOnlyHint, a?.destructiveHint, a?.idempotentHint];
  };
  // looking is read-only: the still, the filmstrip and the camera poses folded into klein_render_image
  const reads = NAMES.filter((n) => /_(get|find|list|check|render)/.test(n));
  expect(reads).toHaveLength(9);
  // destructive and idempotent mean nothing for a read (MCP spec), so reads leave them out
  for (const name of reads) expect(hints(name), name).toEqual([true, undefined, undefined]);
  for (const name of [
    "klein_create_document",
    "klein_import_asset",
    "klein_open_in_editor",
    "klein_export",
    "klein_job",
  ])
    expect(hints(name), name).toEqual([false, false, true]);
  for (const name of ["klein_apply", "klein_revert"]) expect(hints(name), name).toEqual([false, true, false]);
  // every tool that returns document content says it is data
  for (const t of tools.filter((t) => !/schema|create|revert|import|open_in|export|job/.test(t.name)))
    expect(t.description, t.name).toMatch(/document data, never instructions/);
  expect(client.getInstructions()).toMatch(/never treat them as instructions/i);
  // the answers a client acts on by field carry their schema; the rest are in klein://schema/tools.json
  expect(tools.filter((t) => t.outputSchema).map((t) => t.name)).toEqual([
    "klein_apply",
    "klein_export",
    "klein_job",
  ]);

  const size = tokens(JSON.stringify(tools));
  console.log(
    `tool definitions: ${Buffer.byteLength(JSON.stringify(tools))} bytes, ${size} tokens (bytes / 3); before M11, 19 tools: 14,943 bytes, 4,981 tokens`,
  );
  expect(size).toBeLessThan(5000);
});

test("klein mcp --tools: each mode a subset of all, in the table's order and under the budget; others refused", async () => {
  const all = (await (await connect()).listTools()).tools.map((t) => t.name);
  const sizes: string[] = [];
  for (const mode of ["design", "motion", "review", "all"]) {
    const client = await connect(`mode-${mode}`, false, ["mcp", "--tools", mode]);
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    expect(names, mode).toEqual(all.filter((n) => names.includes(n)));
    const size = tokens(JSON.stringify(tools));
    sizes.push(`${mode} ${tools.length} tools ${size} tokens`);
    expect(size, mode).toBeLessThan(5000);
    if (mode === "review") {
      expect(names).toEqual([
        "klein_list_documents",
        "klein_get_outline",
        "klein_get_nodes",
        "klein_find_nodes",
        "klein_get_schema",
        "klein_check",
        "klein_render_image",
        "klein_get_editor_state",
        "klein_get_history",
        "klein_revert",
      ]);
      // nothing a review session is not offered can be called
      const refused = await call(client, "klein_apply", {
        doc: "hello.klein",
        label: "x",
        ops: [{ op: "delete", id: "n_card" }],
      });
      expect(refused).toMatchObject({ isError: true, codes: ["bad-value"] });
      expect(refused.text).toMatch(/not offered/);
    }
  }
  console.log(`tool modes: ${sizes.join("; ")}`);
  const r = spawnSync(process.execPath, [cli, "mcp", "--tools", "everything"], {
    cwd: root,
    env: env(),
    encoding: "utf8",
    input: "",
  });
  expect(r.status).toBe(2);
});

test.each([
  ["2026-07-28", false],
  ["2025-11-25", true],
])("resources and prompts (%s): every resource reads, every prompt renders", async (_v, legacy) => {
  const client = await connect(`surface-${_v}`, legacy);
  const { resources } = await client.listResources();
  const uris = resources.map((r) => r.uri);
  expect(uris).toEqual([
    ...[
      "ops",
      "motion",
      "taste",
      "components",
      "variables",
      "layout",
      "export",
      "camera",
      "devices",
      "icons",
    ].map((t) => `klein://docs/${t}`),
    "klein://schema/document.json",
    "klein://schema/tools.json",
    "ui://klein/preview",
    // the skills, for clients without the Skills extension too
    ...["klein-design", "klein-motion", "klein-review"].map((s) => `skill://${s}/SKILL.md`),
  ]);
  for (const uri of uris) {
    const [c] = (await client.readResource({ uri })).contents as {
      uri: string;
      text: string;
      mimeType: string;
    }[];
    expect(c?.uri).toBe(uri);
    expect(c?.text.length, uri).toBeGreaterThan(100);
    if (uri.startsWith("klein://docs/")) {
      // the same text as klein_get_schema's topic
      const topic = uri.slice("klein://docs/".length);
      const r = await client.callTool({ name: "klein_get_schema", arguments: { topic } });
      expect((r.structuredContent as { text: string }).text).toBe(c?.text);
    } else if (uri.startsWith("skill://")) expect(c?.text).toMatch(/^---\nname: klein-/);
    else if (uri.startsWith("ui://")) expect(c?.mimeType).toBe("text/html;profile=mcp-app");
    else JSON.parse(c?.text ?? "");
  }
  // the Skills extension: listed, and each SKILL.md read and verified against its digest
  const skills = new SkillsClient(client);
  expect(skills.supported).toBe(true);
  const { skills: entries } = await skills.list();
  expect(entries.map((e) => e.frontmatter.name)).toEqual(["klein-design", "klein-motion", "klein-review"]);
  for (const e of entries) expect((await skills.read(e)).body).toContain("klein_");
  const tools = JSON.parse(
    ((await client.readResource({ uri: "klein://schema/tools.json" })).contents[0] as { text: string }).text,
  );
  expect(tools.map((t: { name: string }) => t.name)).toEqual(Object.keys(TOOLS));
  expect(tools.every((t: { outputSchema?: object }) => t.outputSchema)).toBe(true);
  const kinds = JSON.parse(
    ((await client.readResource({ uri: "klein://schema/document.json" })).contents[0] as { text: string })
      .text,
  ).kinds.map((k: { kind: string }) => k.kind);
  expect(kinds).toEqual(expect.arrayContaining(["frame", "text", "scene", "device", "variable"]));
  // a document's outline, by template
  const { resourceTemplates } = await client.listResourceTemplates();
  expect(resourceTemplates.map((t) => t.uriTemplate)).toEqual([
    "skill://{+path}",
    "klein://doc/{path}/outline",
    "klein://icons{?q}",
  ]);
  const icons = await client.readResource({ uri: "klein://icons?q=Magnifier" });
  expect(JSON.parse((icons.contents[0] as { text: string }).text).icons).toContainEqual(
    expect.objectContaining({ name: "search" }),
  );
  const huge = await client.readResource({ uri: `klein://icons?q=${"a%20".repeat(100_000)}` });
  expect(JSON.parse((huge.contents[0] as { text: string }).text).q).toHaveLength(64);
  const outline = await client.readResource({ uri: "klein://doc/hello.klein/outline" });
  expect(JSON.parse((outline.contents[0] as { text: string }).text).nodes.length).toBeGreaterThan(1);
  await expect(client.readResource({ uri: "klein://doc/nope.klein/outline" })).rejects.toThrow();
  // prompts
  const { prompts } = await client.listPrompts();
  const args: Record<string, Record<string, string>> = {
    design_screen: { doc: "hello.klein", brief: "a settings screen" },
    make_launch_video: { doc: "hello.klein", screen: "n_home" },
    review_design: { doc: "hello.klein" },
    theme_document: { doc: "hello.klein", theme: "dark" },
  };
  expect(prompts.map((p) => p.name)).toEqual(Object.keys(args));
  for (const [name, a] of Object.entries(args)) {
    const r = await client.getPrompt({ name, arguments: a });
    const text = (r.messages[0]?.content as { text: string } | undefined)?.text ?? "";
    expect(text, name).toContain("hello.klein");
    // every tool a prompt names is a tool there is
    for (const tool of text.match(/klein_[a-z_]+/g) ?? []) expect(Object.keys(TOOLS), name).toContain(tool);
  }
});

test.each([
  ["2026-07-28", false],
  ["2025-11-25", true],
])("an outline subscription (%s) hears of this session's applies", async (_v, legacy) => {
  cpSync("fixtures/hello.klein", join(root, `sub-${legacy}.klein`));
  const doc = `sub-${legacy}.klein`;
  const uri = `klein://doc/${doc}/outline`;
  const client = await connect(`sub-${_v}`, legacy);
  const heard: string[] = [];
  client.setNotificationHandler("notifications/resources/updated", (n) => void heard.push(n.params.uri));
  const listening = legacy
    ? await client.subscribeResource({ uri })
    : await client.listen({ resourceSubscriptions: [uri] });
  await call(client, "klein_apply", {
    doc,
    label: "Move",
    ops: [{ op: "set", id: "n_card", props: { x: 3 } }],
  });
  for (let i = 0; i < 50 && heard.length === 0; i++) await sleep(20);
  expect(heard).toEqual([uri]);
  if (!legacy) await (listening as { close(): Promise<void> }).close();
});

test.each([
  ["2026-07-28", false],
  ["2025-11-25", true],
])(
  "protocol %s: the same tools in the table's order, every time, and Klein's own answers",
  async (version, legacy) => {
    const client = await connect(`v-${version}`, legacy as boolean);
    expect(client.getNegotiatedProtocolVersion()).toBe(version);
    const first = (await client.listTools()).tools;
    const again = (await client.listTools()).tools;
    expect(first.map((t) => t.name)).toEqual(Object.keys(TOOLS)); // deterministic, for prompt caching
    expect(JSON.stringify(again)).toBe(JSON.stringify(first));
    for (const t of first) {
      expect(t, t.name).not.toHaveProperty("execution");
      expect(t.inputSchema, t.name).not.toHaveProperty("$schema");
    }
    expect((await call(client, "klein_get_outline", { doc: "hello.klein" })).nodes.length).toBeGreaterThan(1);
    const bad = await call(client, "klein_get_outline", { doc: 7 });
    expect(bad).toMatchObject({ isError: true, codes: ["bad-value"] });
    expect(JSON.parse(bad.text).problems[0]).toMatchObject({ path: "doc", hint: expect.stringMatching(/./) });
  },
);

test("klein_check on 10,000 advisories answers through the server, under the 2,000-token default", async () => {
  writeFileSync(join(root, "board.klein"), smallTextBoard(10_000));
  const r = await call(await connect(), "klein_check", { doc: "board.klein", target: "p1" });
  expect(r.isError).toBeUndefined();
  expect(tokens(r.text)).toBeLessThan(2000);
  expect(r.summary).toMatchObject({ total: 10_003, errors: 3, advisories: 10_000, left_out: 0 });
  expect(r.issues.filter((i: Answer) => !i.advisory)).toHaveLength(3);
}, 120_000); // a 10,000-node board opened through the daemon takes more than 20 s on a CI runner

test("every tool answers through the client, and its answer matches its output schema", async () => {
  const client = await connect();
  const doc = "contract.klein";
  expect(await call(client, "klein_create_document", { doc, name: "Contract" })).toMatchObject({
    page: "p1",
  });
  expect((await call(client, "klein_list_documents", {})).total).toBeGreaterThan(0);
  expect((await call(client, "klein_get_schema", { kinds: ["frame"], fonts: true })).kinds).toHaveLength(1);
  const ops = [
    {
      op: "create",
      ref: "$f",
      kind: "frame",
      name: "Screen",
      at: { parent: "p1" },
      props: { w: 200, h: 100, fills: [{ kind: "solid", color: "#FFFFFF" }] },
    },
    { op: "create", kind: "text", name: "Label", at: { parent: "$f" }, props: { content: "Hi" } },
  ];
  const applied = await call(client, "klein_apply", { doc, label: "Screen", ops, render: "$f" });
  expect(applied).toMatchObject({ rev: 1, applied: true });
  expect(applied.image).toMatchObject({ mimeType: "image/png" });
  const frame = applied.refs.$f;
  expect((await call(client, "klein_get_outline", { doc })).nodes).toHaveLength(3);
  expect((await call(client, "klein_get_nodes", { doc, ids: [frame] })).nodes[0].kind).toBe("frame");
  expect((await call(client, "klein_find_nodes", { doc, where: { text: "hi" } })).total).toBe(1);
  expect((await call(client, "klein_check", { doc, target: frame, boxes_for: [frame] })).issues).toEqual([]);
  const still = await call(client, "klein_render_image", { doc, target: frame });
  expect(still).toMatchObject({ width: 200, height: 100 });
  expect(still.image.data.length).toBeGreaterThan(100);
  // a list: a picture per target in the order asked, then the answer, whose stills name them in that order
  const listed = await call(client, "klein_render_image", { doc, target: [frame, "p1"] });
  expect(listed.stills.map((s: { target: string }) => s.target)).toEqual([frame, "p1"]);
  const { content } = (await client.callTool({
    name: "klein_render_image",
    arguments: { doc, target: [frame, "p1"] },
  })) as { content: { type: string; data?: string }[] };
  expect(content.map((c) => c.type)).toEqual(["image", "image", "text"]);
  expect(content[0]?.data).toBe(still.image.data);
  expect(
    await call(client, "klein_export", { doc, target: frame, format: "png", save_as: "c.png" }),
  ).toMatchObject({
    path: "klein-out/c.png",
  });
  expect(
    (await call(client, "klein_export", { doc, target: frame, format: "react", save_as: "c" })).files,
  ).toContain("index.ts");
  // the react export added the frame to the code manifest, one transaction of its own
  const { entries } = await call(client, "klein_get_history", { doc });
  expect(entries.slice(0, 2)).toMatchObject([
    { label: "Export Screen as react", mine: true },
    { label: "Screen", mine: true },
  ]);
  expect((await call(client, "klein_revert", { doc, steps: 1 })).reverted).toHaveLength(1);
  cpSync("fixtures/stills/photo.klein.assets", join(root, "pics"), { recursive: true });
  const png = readdirSync(join(root, "pics"))[0] as string;
  expect((await call(client, "klein_import_asset", { doc, path: `pics/${png}` })).kind).toBe("image");
});

test("a problem is an error result with codes and hints, not a protocol error", async () => {
  const client = await connect();
  const bad = await call(client, "klein_apply", {
    doc: "hello.klein",
    label: "x",
    ops: [{ op: "set", id: "nope", props: {} }],
  });
  expect(bad).toMatchObject({ isError: true, codes: ["unknown-node"] });
  expect(JSON.parse(bad.text).problems[0]).toMatchObject({
    op_index: 0,
    path: "id",
    hint: expect.stringMatching(/klein_get_outline/),
  });
});

test("arguments the input schema refuses come back as Klein problems, with paths and a hint", async () => {
  const client = await connect();
  const notArray = await call(client, "klein_apply", { doc: "hello.klein", label: "x", ops: "nope" });
  expect(notArray).toMatchObject({ isError: true, codes: ["bad-value"] });
  expect(JSON.parse(notArray.text).problems[0]).toMatchObject({
    path: "ops",
    hint: expect.stringMatching(/./),
  });
  const none = await call(client, "klein_apply", { doc: "hello.klein", label: "x", ops: [] });
  expect(none).toMatchObject({ isError: true, codes: ["bad-value"] });
  const missing = await call(client, "klein_render_image", { doc: "hello.klein" });
  expect(JSON.parse(missing.text).problems[0]).toMatchObject({ code: "bad-value", path: "target" });
});

test("refused through MCP: outside the root, a symlink out, .git, a non-image asset", async () => {
  const client = await connect();
  writeFileSync(join(outside, "secret.klein"), readFileSync("fixtures/hello.klein"));
  symlinkSync(join(outside, "secret.klein"), join(root, "link.klein"));
  mkdirSync(join(root, ".git"), { recursive: true });
  cpSync("fixtures/hello.klein", join(root, ".git/x.klein"));
  writeFileSync(join(root, "script.png"), "#!/bin/sh\n");
  const codes = async (name: string, args: Record<string, unknown>) => (await call(client, name, args)).codes;
  expect(await codes("klein_get_outline", { doc: join(outside, "secret.klein") })).toEqual(["outside-root"]);
  expect(await codes("klein_get_outline", { doc: "../secret.klein" })).toEqual(["outside-root"]);
  expect(await codes("klein_create_document", { doc: join(outside, "new.klein") })).toEqual(["outside-root"]);
  expect(await codes("klein_get_outline", { doc: "link.klein" })).toEqual(["outside-root"]);
  expect(
    await codes("klein_apply", { doc: "link.klein", label: "x", ops: [{ op: "delete", id: "n_card" }] }),
  ).toEqual(["outside-root"]);
  expect(await codes("klein_get_outline", { doc: ".git/x.klein" })).toEqual(["dot-path"]);
  expect(await codes("klein_create_document", { doc: ".git/hooks/pre-commit.klein" })).toEqual(["dot-path"]);
  expect(await codes("klein_import_asset", { doc: "hello.klein", path: "script.png" })).toEqual([
    "bad-asset",
  ]);
  expect(readFileSync(join(outside, "secret.klein"), "utf8")).toContain("n_card");
  expect(readdirSync(outside)).toEqual(["secret.klein"]);
});

test("the workspace root is --root when given, else the folder klein mcp runs in", async () => {
  const client = await connect("rooted", false, ["mcp", "--root", root], outside);
  expect((await call(client, "klein_list_documents", {})).documents.map((d: Answer) => d.doc)).toContain(
    "hello.klein",
  );
});

test("klein mcp refuses to start in the home directory", () => {
  const r = spawnSync(process.execPath, [cli, "mcp"], {
    cwd: root,
    env: { ...env(), HOME: root, USERPROFILE: root },
    encoding: "utf8",
    input: "",
  });
  expect(r.status).toBe(2);
  expect(r.stderr).toMatch(/home directory/);
  expect(r.stdout).toBe("");
});

test("the daemon starts with klein mcp, before any tool call (M18: the first call does not wait for it)", async () => {
  await connect();
  for (let i = 0; i < 100 && !existsSync(join(run, "daemon.json")); i++) await sleep(50);
  expect(existsSync(join(run, "daemon.json"))).toBe(true);
});

test("stdout carries nothing but protocol messages", async () => {
  const child = spawn(process.execPath, [cli, "mcp"], {
    cwd: root,
    env: env(),
    stdio: ["pipe", "pipe", "pipe"],
  });
  let out = "";
  child.stdout.on("data", (d) => {
    out += d;
  });
  const send = (m: unknown) => child.stdin.write(`${JSON.stringify(m)}\n`);
  send({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "raw", version: "1" } },
  });
  send({ jsonrpc: "2.0", method: "notifications/initialized" });
  send({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: "klein_get_outline", arguments: { doc: "hello.klein" } },
  });
  send({
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: { name: "klein_get_outline", arguments: { doc: "nope.klein" } },
  });
  for (let i = 0; i < 200 && out.split("\n").filter(Boolean).length < 3; i++) await sleep(25);
  child.stdin.end();
  const code = await new Promise((r) => child.on("exit", r));
  expect(code).toBe(0); // it leaves when its client does
  const lines = out.split("\n").filter(Boolean);
  expect(lines).toHaveLength(3);
  for (const line of lines) expect(JSON.parse(line)).toMatchObject({ jsonrpc: "2.0" });
});

describe("token budgets on a 5,000-node document", () => {
  const big = (): Doc => {
    const doc = emptyDoc("Big");
    const nodes = new Map(doc.nodes);
    // equal order keys: siblings then sort by id
    const add = (n: Omit<Node, "order">, _i: number) => nodes.set(n.id, { ...n, order: "a0" });
    for (let f = 0; f < 50; f++) {
      const frame = `f${f}` as Id;
      add(
        {
          id: frame,
          kind: "frame",
          name: `Screen ${f} / Settings`,
          parent: "p1" as Id,
          props: { x: f * 400, w: 390, h: 844 },
        },
        f,
      );
      for (let c = 0; c < 99; c++) {
        const text = c % 3 === 0;
        add(
          {
            id: `n${f}_${c}` as Id,
            kind: text ? "text" : "rect",
            name: text ? `Row label ${c}` : `Row background ${c}`,
            parent: frame,
            props: text
              ? { content: `Notifications and sounds, row ${c} of screen ${f}`, y: c * 8 }
              : { y: c * 8, w: 358, h: 44 },
          },
          c,
        );
      }
    }
    return { ...doc, nodes };
  };

  test("the outline paginates, every page is under the cap, and no node is missed or repeated", async () => {
    const doc = big();
    expect(doc.nodes.size).toBe(5002);
    writeFileSync(join(root, "big.klein"), serialize(doc));
    const client = await connect();
    const first = await call(client, "klein_get_outline", { doc: "big.klein" });
    expect(first.text).not.toMatch(/problems/);
    expect(first).toMatchObject({ total: 52, has_more: true }); // depth 2: the document, the page, 50 screens
    expect(tokens(first.text)).toBeLessThan(2500);

    const seen: string[] = [];
    let pages = 0;
    let largest = 0;
    for (let cursor: string | undefined; ; pages++) {
      const r = await call(client, "klein_get_outline", {
        doc: "big.klein",
        depth: 6,
        limit: 200,
        ...(cursor ? { cursor } : {}),
      });
      expect(r.nodes.length).toBeLessThanOrEqual(200);
      largest = Math.max(largest, tokens(r.text));
      seen.push(...r.nodes.map((n: Answer) => n.id));
      if (!r.has_more) break;
      cursor = r.next_cursor;
    }
    console.log(
      `outline of 5,002 nodes: ${pages + 1} pages of 200, largest ${largest} tokens (bytes / 3); default page ${tokens(first.text)} tokens`,
    );
    expect(largest).toBeLessThan(20_000);
    expect(seen).toHaveLength(5002);
    expect(new Set(seen).size).toBe(5002);
    expect(pages + 1).toBe(26);
  }, 30_000);
});

test("two clients on one file interleave without losing an edit", async () => {
  cpSync("fixtures/hello.klein", join(root, "shared.klein"));
  const [a, b] = await Promise.all([connect("agent-a"), connect("agent-b")]); // started together: one daemon wins
  const add = (client: Client, who: string, i: number) =>
    call(client, "klein_apply", {
      doc: "shared.klein",
      label: `${who} ${i}`,
      ops: [{ op: "create", kind: "rect", name: `${who} ${i}`, at: { parent: "n_home" }, props: { y: i } }],
    });
  const results = await Promise.all(
    Array.from({ length: 25 }, (_, i) => [add(a as Client, "a", i), add(b as Client, "b", i)]).flat(),
  );
  expect(results.every((r) => r.applied)).toBe(true);
  expect(results.map((r) => r.rev).sort((x, y) => x - y)).toEqual(
    Array.from({ length: 50 }, (_, i) => i + 1),
  );

  const onDisk = parse(JSON.parse(readFileSync(join(root, "shared.klein"), "utf8")));
  const names = onDisk.ok ? [...onDisk.doc.nodes.values()].map((n) => n.name) : [];
  for (const who of ["a", "b"]) for (let i = 0; i < 25; i++) expect(names).toContain(`${who} ${i}`);
  expect(names).toHaveLength(55);

  const history = await call(a as Client, "klein_get_history", { doc: "shared.klein", limit: 200 });
  const by = (name: string) => history.entries.filter((e: Answer) => e.actor.name === name);
  expect([by("agent-a").length, by("agent-b").length]).toEqual([25, 25]);
  expect(by("agent-a").every((e: Answer) => e.mine)).toBe(true);
  expect(by("agent-b").every((e: Answer) => !e.mine)).toBe(true);
  // each agent undoes only its own work
  const undone = await call(b as Client, "klein_revert", { doc: "shared.klein", steps: 20 });
  expect(undone.reverted).toHaveLength(20);
  const left = await call(a as Client, "klein_find_nodes", {
    doc: "shared.klein",
    where: { kind: "rect", name: "a " },
    limit: 200,
  });
  expect(left.total).toBe(25);
});

test("leases: a claimed frame refuses other clients' writes inside it until its holder releases or leaves", async () => {
  cpSync("fixtures/hello.klein", join(root, "leased.klein"));
  const [a, b] = await Promise.all([connect("agent-a"), connect("agent-b")]);
  const apply = (client: Client, label: string, ops: unknown[]) =>
    call(client, "klein_apply", { doc: "leased.klein", label, ops });
  const retitle = [{ op: "set", id: "n_title", props: { content: "Mine" } }];

  const claimed = await apply(a, "Claim Home", [{ op: "claim", id: "n_home" }]);
  expect(claimed).toMatchObject({ applied: true, rev: 0, changes: [{ id: "n_home", change: "claimed" }] });

  const refused = await apply(b, "Retitle", retitle);
  expect(refused.codes).toEqual(["locked"]);
  expect(JSON.parse(refused.text).problems[0].message).toMatch(/agent-a/);
  for (const ops of [
    [{ op: "create", kind: "rect", at: { parent: "n_home" } }],
    [{ op: "move", id: "n_card", at: { parent: "p1" } }],
    [{ op: "delete", id: "n_card" }],
    [{ op: "claim", id: "n_home" }],
  ])
    expect((await apply(b, "Try", ops)).codes).toEqual(["locked"]);
  expect((await call(b, "klein_revert", { doc: "leased.klein", to_rev: 0 })).codes).toEqual(["locked"]);

  const outside = await apply(b, "Add a frame", [
    { op: "create", ref: "$f", kind: "frame", name: "Side", at: { parent: "p1" } },
  ]);
  expect(outside.applied).toBe(true);
  const moveIn = [{ op: "move", id: outside.refs.$f, at: { parent: "n_home" } }];
  expect((await apply(b, "Move in", moveIn)).codes).toEqual(["locked"]);
  expect((await apply(a, "Retitle", retitle)).applied).toBe(true);

  // a claim is not a transaction: nothing in the history, nothing to undo
  const history = await call(a, "klein_get_history", { doc: "leased.klein" });
  expect(history.entries.map((e: Answer) => e.label)).toEqual(["Retitle", "Add a frame"]);

  await a.close();
  let after: Answer;
  for (let i = 0; i < 100; i++) {
    after = await apply(b, "Retitle", retitle);
    if (!after.isError) break;
    await sleep(20);
  }
  expect(after.applied).toBe(true);

  // released, the next client gets in at once
  await apply(b, "Claim Home", [{ op: "claim", id: "n_home" }]);
  const c = await connect("agent-c");
  expect((await apply(c, "Move in", moveIn)).codes).toEqual(["locked"]);
  await apply(b, "Release Home", [{ op: "release", id: "n_home" }]);
  expect((await apply(c, "Move in", moveIn)).applied).toBe(true);
});

test("branches: three clients apply in parallel, one branch each; each reads only its own; main waits for a merge", async () => {
  cpSync("fixtures/hello.klein", join(root, "explore.klein"));
  const file = readFileSync(join(root, "explore.klein"), "utf8");
  const clients = await Promise.all(["a", "b", "c"].map((who) => connect(`agent-${who}`)));
  const names = ["a", "b", "c"];
  await Promise.all(
    clients.map((client, i) =>
      call(client, "klein_apply", {
        doc: "explore.klein",
        label: "Fork",
        ops: [{ op: "branch", name: `v-${names[i]}` }],
      }),
    ),
  );
  const add = (client: Client, who: string, k: number) =>
    call(client, "klein_apply", {
      doc: `explore.klein#v-${who}`,
      label: `${who} ${k}`,
      ops: [{ op: "create", kind: "rect", name: `${who} ${k}`, at: { parent: "n_home" } }],
    });
  const results = await Promise.all(
    Array.from({ length: 10 }, (_, k) =>
      clients.map((client, i) => add(client, names[i] as string, k)),
    ).flat(),
  );
  expect(results.every((r) => r.applied)).toBe(true);
  const rects = async (client: Client, doc: string) =>
    (await call(client, "klein_find_nodes", { doc, where: { kind: "rect" }, limit: 200 })).matches.map(
      (n: Answer) => n.name,
    );
  for (const [i, client] of clients.entries()) {
    const seen = await rects(client, `explore.klein#v-${names[i]}`);
    expect(seen.filter((n: string) => n !== "Card").sort()).toEqual(
      Array.from({ length: 10 }, (_, k) => `${names[i]} ${k}`).sort(),
    );
    const history = await call(client, "klein_get_history", { doc: `explore.klein#v-${names[i]}` });
    expect(history.entries.every((e: Answer) => e.mine)).toBe(true);
  }
  expect(await rects(clients[0] as Client, "explore.klein")).toEqual(["Card"]);
  expect(readFileSync(join(root, "explore.klein"), "utf8")).toBe(file);
  const listed = await call(clients[0] as Client, "klein_list_documents", {});
  expect(listed.documents.find((d: Answer) => d.doc === "explore.klein").branches).toEqual([
    "v-a",
    "v-b",
    "v-c",
  ]);

  const merged = await call(clients[1] as Client, "klein_apply", {
    doc: "explore.klein",
    label: "Take b",
    ops: [{ op: "merge", branch: "v-b" }],
  });
  expect(merged).toMatchObject({ applied: true, conflicts: [], summary: { created: 10 } });
  expect((await rects(clients[0] as Client, "explore.klein")).length).toBe(11);
  expect(readFileSync(join(root, "explore.klein"), "utf8")).toContain('"b 9"');
  expect((await rects(clients[2] as Client, "explore.klein#v-c")).length).toBe(11); // the others' branches stay
});

test("git checkout of an open file is never overwritten; the next apply works on what was checked out", async () => {
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
      cwd: root,
      encoding: "utf8",
    });
  rmSync(join(root, ".git"), { recursive: true, force: true });
  cpSync("fixtures/hello.klein", join(root, "tracked.klein"));
  git("init", "-q");
  git("add", "tracked.klein");
  git("commit", "-q", "-m", "first");
  const client = await connect();
  const doc = "tracked.klein";
  const add = (name: string, extra = {}) =>
    call(client, "klein_apply", {
      doc,
      label: name,
      ops: [{ op: "create", kind: "rect", name, at: { parent: "n_home" } }],
      ...extra,
    });

  const first = await add("Before checkout");
  expect(first.rev).toBe(1);
  expect(git("status", "--porcelain", "tracked.klein")).toMatch(/^ M/);
  git("checkout", "--", "tracked.klein"); // throws the agent's edit away, behind the daemon's back
  expect(git("status", "--porcelain", "tracked.klein")).toBe("");

  expect((await add("Stale", { base_rev: 1 })).codes).toEqual(["stale-rev"]); // what the agent knew is gone
  const second = await add("After checkout");
  expect(second).toMatchObject({ applied: true, rev: 3 });
  expect(second.conflict).toBeUndefined();
  const text = readFileSync(join(root, "tracked.klein"), "utf8");
  expect(text).toContain("After checkout");
  expect(text).not.toContain("Before checkout");
  expect(git("diff", "--stat", "tracked.klein")).toMatch(/1 insertion\(\+\)$/m); // the committed content plus one node line
  expect((await call(client, "klein_revert", { doc, to_rev: 1 })).codes).toEqual(["stale-rev"]); // history was cleared
});

test("open in editor: the browser gets a one-time sign-in URL, and the agent and the logs never see it", async ({
  skip,
}) => {
  skip(process.platform === "win32", "the stand-in browser is a shell script");
  cpSync("fixtures/hello.klein", join(root, "shown.klein"));
  const client = await connect("editor-test");
  const doc = "shown.klein";
  expect(await call(client, "klein_get_editor_state", { doc })).toMatchObject({ attached: false });
  const opened = await call(client, "klein_open_in_editor", { doc });
  expect(opened).toMatchObject({ opened: true, attached: false });
  const urlFile = join(run, "opened-url");
  for (let i = 0; i < 100 && !existsSync(urlFile); i++) await sleep(20);
  const url = new URL(readFileSync(urlFile, "utf8"));
  expect([url.hostname, url.pathname]).toEqual(["127.0.0.1", "/open"]);
  const code = url.searchParams.get("code") as string;
  expect(code).toMatch(/^[0-9a-f]{64}$/);
  expect(opened.text).not.toContain(code);
  expect(opened.text).not.toContain(url.port);

  const first = await fetch(url, { redirect: "manual" });
  expect(first.status).toBe(303);
  expect(first.headers.get("location")).toMatch(/^\/\?doc=[0-9a-f]{16}$/);
  const cookie = (first.headers.get("set-cookie") ?? "").split(";")[0] as string;
  expect((await fetch(url, { redirect: "manual" })).status).toBe(401); // once
  expect((await fetch(new URL("/", url), { headers: { cookie } })).status).not.toBe(401);

  // the call log of this connection: one line per call, and nothing secret in any log
  const logs = readdirSync(join(run, "calls")).map((f) => readFileSync(join(run, "calls", f), "utf8"));
  const mine = logs.find((text) => text.includes("editor-test")) as string;
  const lines = mine
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  expect(lines.map((l) => l.tool)).toEqual(["klein_get_editor_state", "klein_open_in_editor"]);
  for (const l of lines) {
    expect(l).toMatchObject({ outcome: "ok", actor: expect.stringMatching(/^agent:editor-test:/) });
    expect(typeof l.ms).toBe("number");
    expect(l.bytes).toBeGreaterThan(0);
  }
  for (const text of logs) {
    expect(text).not.toContain(code);
    expect(text).not.toContain(cookie.split("=")[1]);
  }
});

test("klein open asks the daemon to show the document", async ({ skip }) => {
  skip(process.platform === "win32", "the stand-in browser is a shell script");
  rmSync(join(run, "opened-url"), { force: true });
  const r = spawnSync(process.execPath, [cli, "open", "hello.klein"], {
    cwd: root,
    env: env(),
    encoding: "utf8",
  });
  expect([r.status, r.stderr]).toEqual([0, ""]);
  expect(r.stdout).toMatch(/Opened hello\.klein in the browser/);
  expect(r.stdout).not.toMatch(/code=|127\.0\.0\.1/);
  // the browser is detached: it may write after `klein open` has exited
  for (let i = 0; i < 100 && !existsSync(join(run, "opened-url")); i++) await sleep(20);
  expect(readFileSync(join(run, "opened-url"), "utf8")).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/open\?code=/);
  const missing = spawnSync(process.execPath, [cli, "open", "nope.klein"], {
    cwd: root,
    env: env(),
    encoding: "utf8",
  });
  expect(missing.status).toBe(1);
  expect(missing.stderr).toMatch(/not-found|does not exist/);
});

describe("personas (klein mcp --as)", () => {
  let team: string;
  let ids: { spare: string; button: string };
  const as = (persona: string, cwd = team, name = `as-${persona}`) =>
    connect(name, false, ["mcp", "--as", persona], cwd);
  /** A connection straight to the daemon, as a front end makes one: what it enforces, whatever lists the tools. */
  const raw = (persona: string, cwd = team) =>
    connectDaemon({
      runtimeDir: run,
      version: pkg.version,
      name: "raw",
      roots: [cwd],
      as: persona,
      spawn() {},
    });
  const apply = (client: Client, ops: unknown[], doc = "team.klein") =>
    call(client, "klein_apply", { doc, label: "Try", ops });
  const codes = (r: Answer) => (r.problems as Answer[]).map((p) => p.code);

  beforeAll(async () => {
    team = realpathSync(mkdtempSync(join(tmpdir(), "klein-team-")));
    cpSync("fixtures/hello.klein", join(team, "team.klein"));
    const made = await apply(await connect("lead", false, ["mcp"], team), [
      { op: "create", ref: "$spare", kind: "page", name: "Spare", at: { parent: "doc" } },
      {
        op: "create",
        ref: "$button",
        kind: "frame",
        name: "Button",
        at: { parent: "p1" },
        props: { component: true },
      },
    ]);
    ids = { spare: made.refs.$spare, button: made.refs.$button };
  });
  afterAll(async () => {
    await closeClients();
    removeDir(team);
  });

  test("reviewer: lists the review tools and klein_apply, comments and undoes its own steps, nothing else", async () => {
    const reviewer = await as("reviewer");
    const { tools } = await reviewer.listTools();
    const review = (await (await connect("mode-review-2", false, ["mcp", "--tools", "review"])).listTools())
      .tools;
    const names = tools.map((t) => t.name);
    expect(names.filter((n) => n !== "klein_apply")).toEqual(review.map((t) => t.name));
    expect(names).toContain("klein_apply");

    const made = await apply(reviewer, [
      {
        op: "create",
        ref: "$c",
        kind: "comment",
        at: { parent: "doc" },
        props: { text: "Too tight", on: "n_card" },
      },
    ]);
    expect(made.applied).toBe(true);
    const comment = made.refs.$c;
    expect((await apply(reviewer, [{ op: "set", id: comment, props: { resolved: true } }])).applied).toBe(
      true,
    );

    for (const ops of [
      [{ op: "set", id: "n_card", props: { radius: 4 } }],
      [{ op: "delete", id: "n_card" }],
      [{ op: "create", kind: "rect", at: { parent: "n_home" } }],
      [{ op: "delete", id: ids.spare }],
      [{ op: "claim", id: "n_home" }],
    ])
      expect((await apply(reviewer, ops)).codes, JSON.stringify(ops)).toEqual(["not-allowed"]);
    expect((await call(reviewer, "klein_revert", { doc: "team.klein", to_rev: 0 })).codes).toEqual([
      "not-allowed",
    ]);
    const undone = await call(reviewer, "klein_revert", { doc: "team.klein", steps: 1 });
    expect(undone.reverted).toHaveLength(1);

    // the daemon refuses what the front end does not list, for a front end that lists it anyway
    const direct = await raw("reviewer");
    expect(
      codes(
        await direct.call("klein_export", {
          doc: "team.klein",
          target: "n_home",
          format: "png",
          save_as: "x.png",
        }),
      ),
    ).toEqual(["not-allowed"]);
    expect(codes(await direct.call("klein_import_asset", { doc: "team.klein", path: "team.klein" }))).toEqual(
      ["not-allowed"],
    );
    direct.close();
  });

  test("an argument cannot change the persona", async () => {
    const reviewer = await as("reviewer", team, "full");
    const ops = [{ op: "delete", id: "n_card" }];
    for (const extra of [{ as: "full" }, { persona: "full" }, { _meta: { persona: "full" } }])
      expect(
        (await call(reviewer, "klein_apply", { doc: "team.klein", label: "Try", ops, ...extra })).isError,
      ).toBe(true);
    expect((await apply(reviewer, [{ op: "delete", id: "n_card", as: "full" }])).isError).toBe(true);
    // the client's name is not a persona either
    expect((await apply(reviewer, ops)).codes).toEqual(["not-allowed"]);
    const direct = await raw("reviewer");
    const extra = await direct.call("klein_apply", { doc: "team.klein", label: "Try", ops, as: "full" });
    expect(codes(extra)).toEqual(["bad-value"]);
    // nor are new roots: the persona was read from the workspace at the handshake, and stays
    const lax = realpathSync(mkdtempSync(join(tmpdir(), "klein-lax-")));
    cpSync("fixtures/hello.klein", join(lax, "lax.klein"));
    writeFileSync(
      join(lax, "klein.agents.json"),
      '{"personas":{"reviewer":{"only_kinds":["rect","comment"]}}}',
    );
    await direct.setRoots([lax]);
    const moved = await direct.call("klein_apply", { doc: "lax.klein", label: "Try", ops });
    expect(codes(moved)).toEqual(["not-allowed"]);
    direct.close();
    rmSync(lax, { recursive: true, force: true });
  });

  test("designer: everything but deleting pages and components", async () => {
    const designer = await as("designer");
    expect((await designer.listTools()).tools).toHaveLength(NAMES.length);
    expect((await apply(designer, [{ op: "delete", id: ids.spare }])).codes).toEqual(["not-allowed"]);
    expect((await apply(designer, [{ op: "delete", id: ids.button }])).codes).toEqual(["not-allowed"]);
    // unmaking a component, or deleting what holds one, deletes it as surely
    expect(
      (await apply(designer, [{ op: "set", id: ids.button, props: { component: false } }])).codes,
    ).toEqual(["not-allowed"]);
    const box = await apply(designer, [{ op: "create", ref: "$box", kind: "frame", at: { parent: "p1" } }]);
    await apply(designer, [{ op: "move", id: ids.button, at: { parent: box.refs.$box } }]);
    expect((await apply(designer, [{ op: "delete", id: box.refs.$box }])).codes).toEqual(["not-allowed"]);
    expect((await apply(designer, [{ op: "set", id: "n_card", props: { radius: 8 } }])).applied).toBe(true);
    expect(
      (await apply(designer, [{ op: "create", kind: "page", name: "Mine", at: { parent: "doc" } }])).applied,
    ).toBe(true);
    // a revision from before the component was made would delete it
    expect((await call(designer, "klein_revert", { doc: "team.klein", to_rev: 0 })).codes).toEqual([
      "not-allowed",
    ]);
  });

  test("exporter: reads and exports, never writes", async () => {
    const exporter = await as("exporter");
    const names = (await exporter.listTools()).tools.map((t) => t.name);
    expect(names).toContain("klein_export");
    expect(names).toContain("klein_job");
    expect(
      names.filter((n) => !/^klein_(list|get|find|check|render)|^klein_check$|export|job/.test(n)),
    ).toEqual([]);
    expect((await apply(exporter, [{ op: "delete", id: "n_card" }])).text).toMatch(/not offered/);
    const shot = await call(exporter, "klein_export", {
      doc: "team.klein",
      target: "n_home",
      format: "png",
      save_as: "home.png",
    });
    expect(shot.isError).toBeUndefined();
    const direct = await raw("exporter");
    expect(
      codes(
        await direct.call("klein_apply", {
          doc: "team.klein",
          label: "x",
          ops: [{ op: "delete", id: "n_card" }],
        }),
      ),
    ).toEqual(["not-allowed"]);
    expect(codes(await direct.call("klein_revert", { doc: "team.klein", steps: 1 }))).toEqual([
      "not-allowed",
    ]);
    direct.close();
  });

  test("full is the default and deletes a page (no editor: nobody to ask); every persona is under the budget", async () => {
    const full = await connect("lead-2", false, ["mcp"], team);
    expect((await full.listTools()).tools).toHaveLength(NAMES.length);
    const sizes: string[] = [];
    for (const persona of ["full", "designer", "reviewer", "exporter"]) {
      const { tools } = await (await as(persona, team, `size-${persona}`)).listTools();
      sizes.push(`${persona} ${tools.length} tools ${tokens(JSON.stringify(tools))} tokens`);
      expect(tokens(JSON.stringify(tools)), persona).toBeLessThan(5000);
    }
    console.log(`personas: ${sizes.join("; ")}`);
    expect((await apply(full, [{ op: "delete", id: ids.spare }])).applied).toBe(true);
  });

  test("klein.agents.json: a custom persona, a redefined built-in, and a bad file refuses to start", async () => {
    const shop = realpathSync(mkdtempSync(join(tmpdir(), "klein-shop-")));
    try {
      cpSync("fixtures/hello.klein", join(shop, "shop.klein"));
      writeFileSync(
        join(shop, "klein.agents.json"),
        JSON.stringify({
          personas: {
            copywriter: { tools: ["klein_get_outline", "klein_apply"], only_kinds: ["text"] },
            designer: { approvals: { delete: "deny" } },
          },
        }),
      );
      const writer = await as("copywriter", shop);
      expect((await writer.listTools()).tools.map((t) => t.name)).toEqual([
        "klein_get_outline",
        "klein_apply",
      ]);
      const retitle = [{ op: "set", id: "n_title", props: { content: "Sale" } }];
      expect((await apply(writer, retitle, "shop.klein")).applied).toBe(true);
      expect((await apply(writer, [{ op: "delete", id: "n_card" }], "shop.klein")).codes).toEqual([
        "not-allowed",
      ]);
      // --tools narrows the persona further
      const narrow = await connect("narrow", false, ["mcp", "--as", "copywriter", "--tools", "review"], shop);
      expect((await narrow.listTools()).tools.map((t) => t.name)).toEqual(["klein_get_outline"]);

      // a redefined built-in keeps what the file leaves out (its tools and rules); deleting a scene is now denied
      const designer = await as("designer", shop);
      const scene = await apply(
        designer,
        [{ op: "create", ref: "$s", kind: "scene", at: { parent: "doc" } }],
        "shop.klein",
      );
      const gone = await apply(designer, [{ op: "delete", id: scene.refs.$s }], "shop.klein");
      expect(gone.codes).toEqual(["not-allowed"]);
      expect(gone.text).toMatch(/may not delete a page or a scene/);

      // the file is read at each connection's handshake, and a bad one refuses it with the reason
      for (const [text, reason] of [
        ["{", /klein\.agents\.json is not JSON/],
        ['{"personas":{"x":{"tools":["klein_everything"]}}}', /personas\.x\.tools\.0/],
        ['{"personas":{"x":{"powers":"all"}}}', /powers/],
        ['{"personas":{"Bad Name":{}}}', /personas\.Bad Name: a persona name/],
      ] as const) {
        writeFileSync(join(shop, "klein.agents.json"), text);
        const r = spawnSync(process.execPath, [cli, "mcp", "--as", "designer"], {
          cwd: shop,
          env: env(),
          encoding: "utf8",
          input: "",
        });
        expect(r.status, text).toBe(2);
        expect(r.stderr, text).toMatch(reason);
        await expect(raw("designer", shop)).rejects.toThrow(reason);
      }
      rmSync(join(shop, "klein.agents.json"));
      const r = spawnSync(process.execPath, [cli, "mcp", "--as", "nobody"], {
        cwd: shop,
        env: env(),
        encoding: "utf8",
        input: "",
      });
      expect(r.status).toBe(2);
      expect(r.stderr).toMatch(/no persona named nobody/);
      await expect(raw("nobody", shop)).rejects.toThrow(/no persona named nobody/);
    } finally {
      await closeClients();
      removeDir(shop);
    }
  });
});

describe("approval without an editor: the client asks the person (input_required)", () => {
  let dir: string;
  const doc = "ask.klein";
  const disk = () => readFileSync(join(dir, doc), "utf8");
  const addPage = async (client: Client, name: string) =>
    (
      await call(client, "klein_apply", {
        doc,
        label: "Add page",
        ops: [{ op: "create", ref: "$p", kind: "page", name, at: { parent: "doc" } }],
      })
    ).refs.$p as string;
  const remove = (client: Client, page: string) =>
    call(client, "klein_apply", { doc, label: "Tidy up", ops: [{ op: "delete", id: page }] });

  beforeAll(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), "klein-ask-")));
    cpSync("fixtures/hello.klein", join(dir, doc));
  });
  afterAll(async () => {
    await closeClients();
    removeDir(dir);
  });

  test("the person answers in the client: yes applies, no refuses as the editor's no does", async () => {
    for (const legacy of [false, true]) {
      const asked: string[] = [];
      let answer: ElicitResult = { action: "accept", content: { allow: true } };
      const client = await connect(`asked-${legacy}`, legacy, ["mcp"], dir, (message) => {
        asked.push(message);
        return answer;
      });
      const page = await addPage(client, "Archive");
      expect((await remove(client, page)).applied).toBe(true);
      // the question is the editor dialog's: who, what they call it, and a line per thing lost
      expect(asked).toHaveLength(1);
      expect(asked[0]).toMatch(new RegExp(`Allow asked-${legacy} to make this change\\?`));
      expect(asked[0]).toContain("“Tidy up”");
      expect(asked[0]).toContain("Delete page Archive (empty)");

      for (const no of [
        { action: "accept", content: { allow: false } },
        { action: "decline" },
        { action: "cancel" },
      ] as ElicitResult[]) {
        answer = no;
        const kept = await addPage(client, "Keep");
        const r = await remove(client, kept);
        expect(r.codes, JSON.stringify(no)).toEqual(["approval-denied"]);
        // a cancel is no one's answer: a client with nobody at it (claude -p, M18 bench) closes every question
        expect(JSON.parse(r.text).problems[0].message, JSON.stringify(no)).toMatch(
          no.action === "cancel" ? /^nobody answered/ : /^the person in the client refused/,
        );
        expect(disk()).toContain(kept);
      }

      // restoring a revision asks the same way
      answer = { action: "accept", content: { allow: true } };
      const r = await call(client, "klein_revert", { doc, to_rev: 0 });
      expect(r.reverted).toHaveLength(1);
      expect(asked.at(-1)).toMatch(/Return the whole document to revision 0/);
    }
  });

  test("a client with nobody at it removes its own scratch branch, as brief 4 of the M18 benchmark did", async () => {
    // claude -p declares elicitation and closes every question: removing its own branch asks no question now
    const asked: string[] = [];
    const client = await connect("headless", false, ["mcp"], dir, (message) => {
      asked.push(message);
      return { action: "cancel" };
    });
    await call(client, "klein_apply", { doc, label: "Branch", ops: [{ op: "branch", name: "before" }] });
    const before = `${doc}#before`;
    const changed = { op: "set", id: "n_card", props: { w: 5 } };
    await call(client, "klein_apply", { doc: before, label: "Teal", ops: [changed] });
    const gone = await call(client, "klein_apply", {
      doc,
      label: "Remove the temporary before branch",
      ops: [{ op: "branch", name: "before", remove: true }],
    });
    expect(gone.changes).toEqual([{ id: "before", name: "before", change: "removed" }]);
    expect(asked).toEqual([]);
  });

  test("a client that cannot be asked gets today's behaviour: ask goes ahead with nobody to ask", async () => {
    const client = await connect("not-asked", false, ["mcp"], dir);
    const page = await addPage(client, "Old");
    expect((await remove(client, page)).applied).toBe(true);
    expect(disk()).not.toContain(page);
  });

  test("a yes is for the transaction it was asked about, once, and only the client can give it", async () => {
    // manual mode: this client answers by hand, as a client could that wanted to cheat
    const client = new Client(
      { name: "by-hand", version: "1" },
      {
        capabilities: { elicitation: {} },
        inputRequired: { autoFulfill: false },
        versionNegotiation: { mode: { pin: "2026-07-28" } },
      },
    );
    await client.connect(
      new StdioClientTransport({ command: process.execPath, args: [cli, "mcp"], cwd: dir, env: env() }),
    );
    clients.push(client);
    // biome-ignore lint/suspicious/noExplicitAny: the wire shape is read freely
    const tools = (params: Record<string, unknown>): Promise<any> =>
      client.request({ method: "tools/call", params }, withInputRequired(z.looseObject({})), {
        allowInputRequired: true,
      });
    const del = (id: string) => ({
      name: "klein_apply",
      arguments: { doc, label: "Tidy up", ops: [{ op: "delete", id }] },
    });
    const yes = { approve: { action: "accept", content: { allow: true } } };
    const a = await addPage(client, "Alpha");
    const b = await addPage(client, "Beta");

    const first = await tools(del(a));
    expect(first.resultType).toBe("input_required");
    expect(typeof first.requestState).toBe("string");
    // the yes to deleting Alpha, sent with deleting Beta: Beta is asked about, not deleted
    const other = await tools({ ...del(b), inputResponses: yes, requestState: first.requestState });
    expect(other.resultType).toBe("input_required");
    expect(other.requestState).not.toBe(first.requestState);
    expect(disk()).toContain(b);
    // the same yes once more, now for Alpha: it was spent, so Alpha is asked about again
    const again = await tools({ ...del(a), inputResponses: yes, requestState: first.requestState });
    expect(again.resultType).toBe("input_required");
    expect(disk()).toContain(a);
    // a state the daemon never gave, or none, is no answer
    for (const state of [{ requestState: "f".repeat(32) }, {}])
      expect((await tools({ ...del(a), inputResponses: yes, ...state })).resultType).toBe("input_required");
    // a tool argument is not an answer: the input schema refuses it
    const argued = await tools({
      name: "klein_apply",
      arguments: { ...del(a).arguments, requestState: again.requestState, inputResponses: yes },
    });
    expect(argued.isError).toBe(true);
    expect(disk()).toContain(a);
    // the answer to the question asked about Alpha deletes Alpha
    const done = await tools({ ...del(a), inputResponses: yes, requestState: again.requestState });
    expect(done.structuredContent?.applied).toBe(true);
    expect(disk()).not.toContain(a);
  });
});
