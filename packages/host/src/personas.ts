import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Kind, PROPS } from "@klein/core";
import { z } from "zod";
import { PERSONAS_FILE, Refused } from "./sandbox.ts";
import { TOOLS } from "./tools.ts";

/** What happens to a destructive transaction of one class: go ahead, ask the person, or refuse. */
const policy = z.enum(["auto", "ask", "deny"]);
const tool = z.enum(Object.keys(TOOLS) as [string, ...string[]]);
const kind = z.enum(Object.keys(PROPS) as [Kind, ...Kind[]]);
const entry = z.strictObject({
  tools: z.array(tool).optional(),
  /** Every node a transaction creates, sets, moves or deletes must be of one of these kinds. */
  only_kinds: z.array(kind).optional(),
  /** A transaction may not remove one of these: a kind, or `component` (a frame with component: true). */
  no_delete: z.array(z.union([kind, z.literal("component")])).optional(),
  /** `delete`: deleting a page or a scene; `restore`: klein_revert to_rev. */
  approvals: z.strictObject({ delete: policy, restore: policy }).partial().optional(),
});
const NAME = /^[a-z][a-z0-9-]{0,31}$/;
const file = z.strictObject({
  personas: z.record(z.string().regex(NAME), entry),
});

export type Persona = {
  name: string;
  tools: readonly string[];
  only_kinds?: readonly Kind[] | undefined;
  no_delete: readonly (Kind | "component")[];
  approvals: { delete: z.infer<typeof policy>; restore: z.infer<typeof policy> };
};

const ALL = Object.keys(TOOLS);
const READS = ALL.filter((n) => /^klein_(list|get|find|check|render)_|^klein_check$/.test(n));
const ASK = { delete: "ask", restore: "ask" } as const;
const DENY = { delete: "deny", restore: "deny" } as const;
/**
 * The built-in personas. A reviewer reads, looks and comments: klein_apply takes only comments, and
 * klein_revert only undoes its own steps (its own comments), since restoring a revision is denied.
 */
export const PERSONAS: Readonly<Record<string, Persona>> = {
  full: { name: "full", tools: ALL, no_delete: [], approvals: ASK },
  designer: { name: "designer", tools: ALL, no_delete: ["page", "component"], approvals: ASK },
  reviewer: {
    name: "reviewer",
    tools: [...READS, "klein_apply", "klein_revert"],
    only_kinds: ["comment"],
    no_delete: [],
    approvals: DENY,
  },
  exporter: {
    name: "exporter",
    tools: [...READS, "klein_export", "klein_job"],
    no_delete: [],
    approvals: DENY,
  },
};

/**
 * The persona `name` (default `full`) as the workspace at `root` defines it: the built-ins, with
 * `klein.agents.json` there redefining or adding. A field the file gives replaces the built-in's; a new persona
 * starts from `full`. Throws Refused `bad-persona` for a file that is not valid or a name it does not know.
 */
export function personaOf(root: string | undefined, name = "full"): Persona {
  const path = root === undefined ? undefined : join(root, PERSONAS_FILE);
  let text: string | undefined;
  try {
    text = path === undefined ? undefined : readFileSync(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT")
      throw new Refused("bad-persona", `${path}: ${(e as Error).message}`);
  }
  let defined: z.infer<typeof file>["personas"] = {};
  if (text !== undefined) {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch (e) {
      throw new Refused("bad-persona", `${path} is not JSON: ${(e as Error).message}`);
    }
    const parsed = file.safeParse(json);
    if (!parsed.success) {
      const i = parsed.error.issues[0];
      const why =
        i?.code === "invalid_key"
          ? "a persona name is a-z, 0-9 and -, from a letter, at most 32"
          : i?.message;
      throw new Refused("bad-persona", `${path}: ${i?.path.join(".") || "the file"}: ${why}`);
    }
    defined = parsed.data.personas;
  }
  const own = Object.hasOwn(defined, name) ? defined[name] : undefined;
  const base = Object.hasOwn(PERSONAS, name) ? PERSONAS[name] : own && PERSONAS.full;
  if (!base)
    throw new Refused(
      "bad-persona",
      `there is no persona named ${name}; the built-in ones are ${Object.keys(PERSONAS).join(", ")}${path ? `, and ${path} may add others` : ""}`,
    );
  return {
    name,
    tools: own?.tools ?? base.tools,
    only_kinds: own?.only_kinds ?? base.only_kinds,
    no_delete: own?.no_delete ?? base.no_delete,
    approvals: {
      delete: own?.approvals?.delete ?? base.approvals.delete,
      restore: own?.approvals?.restore ?? base.approvals.restore,
    },
  };
}
