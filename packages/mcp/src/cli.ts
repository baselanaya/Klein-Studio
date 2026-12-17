#!/usr/bin/env node
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { parseArgs } from "node:util";
import {
  type Doc,
  emptyDoc,
  type Id,
  openSession,
  type Problem,
  parse,
  serialize,
  type Transaction,
} from "@klein/core";
import { check, renderStill, runtimeDir, startDaemon } from "@klein/host";
import pkg from "../package.json" with { type: "json" };

const USAGE = `usage:
  klein validate <file>
  klein apply <file> <tx.json> [--dry-run]
  klein new <file> [--name <name>]
  klein render <file> --node <id> -o <out.png|out.svg> [--scale <n>]
  klein check <file> [--node <id>]
  klein mcp                                the MCP server for agents, on stdio; run it in the project folder
  klein daemon                             the background process that owns open documents (started by klein mcp)`;

// Exit codes: 0 done, 1 the document or the transaction has problems, 2 usage or I/O error.
class Failure extends Error {
  code: 1 | 2;
  constructor(code: 1 | 2, message: string) {
    super(message);
    this.code = code;
  }
}

const describe = (p: Problem) =>
  `${p.opIndex < 0 ? p.path : `ops[${p.opIndex}].${p.path}`}: ${p.code}: ${p.message}`;
const problemsText = (problems: readonly Problem[]) => problems.map(describe).join("\n");

function readJson(file: string): unknown {
  const text = readFileSync(file, "utf8"); // an unreadable file is an I/O error: exit 2
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Failure(1, `${file}: bad-file: not JSON (${(e as Error).message})`);
  }
}

function load(file: string): Doc {
  const r = parse(readJson(file));
  if (!r.ok) throw new Failure(1, problemsText(r.problems));
  return r.doc;
}

/** The node a --node option names, which must be in the document. */
function nodeIn(doc: Doc, id: string): Id {
  if (!doc.nodes.has(id as Id)) throw new Failure(1, `--node: unknown-node: node "${id}" does not exist`);
  return id as Id;
}

/** Runs until idle. Exits 0 at once if another daemon already holds the discovery file. */
async function daemon(): Promise<void> {
  const started = await startDaemon({
    runtimeDir: runtimeDir(),
    version: pkg.version,
    idleMs: Number(process.env.KLEIN_IDLE_MS) || 600_000,
    handler: async (_conn, method) => {
      throw new Error(`unknown method ${method}`);
    },
    onExit: () => process.exit(0),
  });
  if (!started) return;
  for (const signal of ["SIGTERM", "SIGINT"] as const)
    process.on(signal, () => void started.close().then(() => process.exit(0)));
}

async function main(argv: string[]): Promise<void> {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      "dry-run": { type: "boolean" },
      name: { type: "string" },
      node: { type: "string" },
      out: { type: "string", short: "o" },
      scale: { type: "string" },
    },
  });
  const [command, file, txFile, ...rest] = positionals;
  const expected = { validate: 2, apply: 3, new: 2, render: 2, check: 2, mcp: 1, daemon: 1 }[command ?? ""];
  if (positionals.length !== expected || rest.length) throw new Failure(2, USAGE);
  if (command === "daemon") return daemon();
  if (!file) throw new Failure(2, USAGE);

  if (command === "validate") {
    load(file);
  } else if (command === "new") {
    const name = values.name ?? basename(file).replace(/\.klein$/, "");
    writeFileSync(file, serialize(emptyDoc(name)), { flag: "wx" }); // never over an existing file
  } else if (command === "render") {
    const format = values.out?.match(/\.(png|svg)$/)?.[1] as "png" | "svg" | undefined;
    const scale = Number(values.scale ?? 1);
    if (!values.node || !format || !(scale > 0 && scale <= 4)) throw new Failure(2, USAGE);
    const doc = load(file);
    const target = nodeIn(doc, values.node);
    const still = await renderStill(doc, target, { assetsDir: `${file}.assets`, format, scale }).catch(
      (e) => {
        throw new Failure(1, `klein render: ${(e as Error).message}`);
      },
    );
    writeFileSync(values.out as string, still);
  } else if (command === "check") {
    const doc = load(file);
    const targets = values.node
      ? [nodeIn(doc, values.node)]
      : [...doc.nodes.values()].filter((n) => n.kind === "page").map((n) => n.id);
    for (const target of targets)
      for (const issue of await check(doc, target, `${file}.assets`)) {
        console.log(`${issue.id}: ${issue.code}: ${issue.message}`);
        process.exitCode = 1;
      }
  } else {
    const session = openSession(load(file));
    const tx = readJson(txFile as string) as Partial<Transaction> | null;
    if (!tx || !Array.isArray(tx.ops) || (tx.label !== undefined && typeof tx.label !== "string"))
      throw new Failure(1, `${txFile}: bad-value: expected {"label": string, "ops": [...]}`);
    const result = session.apply(
      { actor: { kind: "user", id: "cli" }, label: tx.label ?? "klein apply", ops: tx.ops },
      { dryRun: values["dry-run"] ?? false },
    );
    console.log(JSON.stringify(result));
    if (!result.ok) throw new Failure(1, problemsText(result.problems));
    if (result.applied) {
      // write beside the file, then rename, so a crash never leaves half a document
      writeFileSync(`${file}.tmp`, serialize(session.doc));
      renameSync(`${file}.tmp`, file);
    }
  }
}

try {
  await main(process.argv.slice(2));
} catch (e) {
  const usage = (e as { code?: unknown }).code?.toString().startsWith("ERR_PARSE_ARGS");
  console.error(
    e instanceof Failure ? e.message : `klein: ${(e as Error).message}${usage ? `\n${USAGE}` : ""}`,
  );
  process.exitCode = e instanceof Failure ? e.code : 2;
}
