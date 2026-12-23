import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PERSONAS, personaOf } from "../src/personas.ts";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "klein-personas-"));
});
afterEach(() => rmSync(root, { recursive: true }));
const file = (personas: object) =>
  writeFileSync(join(root, "klein.agents.json"), JSON.stringify({ personas }));

test("a workspace file narrows a built-in persona and never widens it or relaxes an approval", () => {
  file({
    reviewer: {
      tools: ["klein_apply", "klein_export", "klein_get_outline"],
      only_kinds: ["comment", "frame"],
      no_delete: ["page"],
      approvals: { delete: "auto", restore: "auto", brand: "auto" },
    },
    full: { approvals: { delete: "auto" } },
  });
  const reviewer = personaOf(root, "reviewer");
  expect(reviewer.tools).toEqual(["klein_get_outline", "klein_apply"]);
  expect(reviewer.only_kinds).toEqual(["comment"]);
  expect(reviewer.no_delete).toEqual(["page"]);
  expect(reviewer.approvals).toEqual({ delete: "deny", restore: "deny", brand: "deny" });
  expect(personaOf(root, "full").approvals).toEqual(PERSONAS.full?.approvals);
});

test("a persona the file adds starts from full and cannot be given auto", () => {
  file({ copywriter: { only_kinds: ["text"], approvals: { delete: "auto", restore: "deny" } } });
  expect(personaOf(root, "copywriter")).toMatchObject({
    only_kinds: ["text"],
    approvals: { delete: "ask", restore: "deny" },
  });
});
