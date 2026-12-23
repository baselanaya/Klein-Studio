// server.json against the MCP Registry's schema, and every place that names the release version agrees with
// packages/mcp/package.json, so a version bump that misses one fails here and not at publish time.
// schemas/server.schema.json is https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json as
// fetched on 2026-12-23, the newest dated schema then (the registry's docs/reference/server-json/CHANGELOG.md).
import { readFileSync } from "node:fs";
import { Validator } from "@cfworker/json-schema";
import { expect, test } from "vitest";

const read = (f: string) => JSON.parse(readFileSync(f, "utf8"));
const server = read("server.json");
const schema = read("scripts/release/schemas/server.schema.json");
const cli = read("packages/mcp/package.json");
const validator = new Validator(schema, "7", false);

test("server.json validates against the registry schema it names", () => {
  expect(server.$schema).toBe(schema.$id);
  const r = validator.validate(server);
  expect(r.errors).toEqual([]);
  expect(r.valid).toBe(true);
});

test("the schema check is not a no-op: a description over 100 characters and a name without a slash fail", () => {
  expect(validator.validate({ ...server, description: "x".repeat(101) }).valid).toBe(false);
  expect(validator.validate({ ...server, name: "klein-studio" }).valid).toBe(false);
});

test("server.json, the npm package and the Action name the same server and version", () => {
  // the registry checks that the npm package's mcpName is the server's name (ownership)
  expect(cli.mcpName).toBe(server.name);
  expect(server.name).toMatch(/^io\.github\.baselanaya\//);
  expect(server.version).toBe(cli.version);
  expect(server.packages).toEqual([
    expect.objectContaining({ registryType: "npm", identifier: cli.name, version: cli.version }),
  ]);
  const action = readFileSync("action.yml", "utf8");
  expect(action.match(/ {2}version:\n(?: {4}.*\n)*? {4}default: "([^"]+)"/)?.[1]).toBe(cli.version);
});
