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
  /** `delete`: deleting a page or a scene; `restore`: klein_revert to_rev; `brand`: an apply that adds brand issues. */
  approvals: z
    .strictObject({ delete: policy, restore: policy, brand: z.enum(["auto", "deny"]) })
    .partial()
    .optional(),
  /** Only `false`: the file can take the script op away, never give it. */
  script: z.literal(false).optional(),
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
  approvals: { delete: Policy; restore: Policy; brand: "auto" | "deny" };
  /** May run the script op (v1-product.md M15): a permission of its own, since a script writes many ops at once. */
  script: boolean;
};

const ALL = Object.keys(TOOLS);
const READS = ALL.filter((n) => /^klein_(list|get|find|check|render)_|^klein_check$/.test(n));
// brand issues are reported, not refused, unless the workspace file says deny: rules may be stricter than what
// a document already holds, and an agent fixing it a step at a time would be stopped
const ASK = { delete: "ask", restore: "ask", brand: "auto" } as const;
const DENY = { delete: "deny", restore: "deny", brand: "deny" } as const;
/**
 * The built-in personas. A reviewer reads, looks and comments: klein_apply takes only comments, and
 * klein_revert only undoes its own steps (its own comments), since restoring a revision is denied.
 */
export const PERSONAS: Readonly<Record<string, Persona>> = {
  full: { name: "full", tools: ALL, no_delete: [], approvals: ASK, script: true },
  designer: { name: "designer", tools: ALL, no_delete: ["page", "component"], approvals: ASK, script: true },
  reviewer: {
    name: "reviewer",
    tools: [...READS, "klein_apply", "klein_revert"],
    only_kinds: ["comment"],
    no_delete: [],
    approvals: DENY,
    script: false,
  },
  exporter: {
    name: "exporter",
    tools: [...READS, "klein_export", "klein_job"],
    no_delete: [],
    approvals: DENY,
    script: false,
  },
};

/**
 * The persona `name` (default `full`) as the workspace at `root` defines it: the built-ins, with
 * `klein.agents.json` there narrowing or adding. A field the file gives narrows the built-in's (fewer tools and
 * kinds, more it may not delete, stricter approvals); a new persona starts from `full`. Throws Refused `bad-persona` for a file that is not valid or a name it does not know.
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
  // the file sits in the workspace, where a cloned repository can put one: it only narrows what the person chose,
  // and never relaxes an approval. shortcut: no file can grant `auto`; read it from a user-level config if wanted
  const kinds = own?.only_kinds;
  return {
    name,
    tools: own?.tools ? base.tools.filter((t) => own.tools?.includes(t)) : base.tools,
    only_kinds:
      kinds && base.only_kinds
        ? base.only_kinds.filter((k) => kinds.includes(k))
        : (kinds ?? base.only_kinds),
    no_delete: [...new Set([...base.no_delete, ...(own?.no_delete ?? [])])],
    approvals: {
      delete: stricter(base.approvals.delete, own?.approvals?.delete),
      restore: stricter(base.approvals.restore, own?.approvals?.restore),
      brand: stricter(base.approvals.brand, own?.approvals?.brand) === "deny" ? "deny" : "auto",
    },
    script: base.script && own?.script !== false,
  };
}

const RANK = { auto: 0, ask: 1, deny: 2 } as const;
type Policy = z.infer<typeof policy>;
const stricter = (a: Policy, b: Policy | undefined): Policy => (b !== undefined && RANK[b] > RANK[a] ? b : a);
