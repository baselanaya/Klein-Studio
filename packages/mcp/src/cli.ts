#!/usr/bin/env node
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { parseArgs } from "node:util";
import {
  type Doc,
  emptyDoc,
  openSession,
  type Problem,
  parse,
  serialize,
  type Transaction,
} from "@klein/core";

const USAGE = `usage:
  klein validate <file>
  klein apply <file> <tx.json> [--dry-run]
  klein new <file> [--name <name>]`;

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

function main(argv: string[]): void {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { "dry-run": { type: "boolean" }, name: { type: "string" } },
  });
  const [command, file, txFile, ...rest] = positionals;
  const expected = { validate: 2, apply: 3, new: 2 }[command ?? ""];
  if (!file || positionals.length !== expected || rest.length) throw new Failure(2, USAGE);

  if (command === "validate") {
    load(file);
  } else if (command === "new") {
    const name = values.name ?? basename(file).replace(/\.klein$/, "");
    writeFileSync(file, serialize(emptyDoc(name)), { flag: "wx" }); // never over an existing file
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
  main(process.argv.slice(2));
} catch (e) {
  const usage = (e as { code?: unknown }).code?.toString().startsWith("ERR_PARSE_ARGS");
  console.error(
    e instanceof Failure ? e.message : `klein: ${(e as Error).message}${usage ? `\n${USAGE}` : ""}`,
  );
  process.exitCode = e instanceof Failure ? e.code : 2;
}
