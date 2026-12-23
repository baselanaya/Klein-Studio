import { z } from "zod";
import { applyResolved, deepEqual, protectedReason, type ResolvedOp, step } from "./apply.ts";
import { childrenOf } from "./index-derived.ts";
import { pathOf } from "./schema.ts";
import { type Logged, openSession, type Session, type TxResult } from "./session.ts";
import type { Actor, Doc, Id, Node, Problem } from "./types.ts";

/** A branch's name: what a person or an agent calls it, and its file's name. */
export const BRANCH_NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;
export const MAX_BRANCHES = 16;
/** A branch's session remembers this many, so its fork, and so every transaction on it, can always be reached. */
export const MAX_BRANCH_TXS = 500;

export type Prefer = "ours" | "theirs";
/**
 * A cell both sides changed since the fork, or one the merge could not write. `cell` is "node" (that it exists),
 * "name", "place" (parent and order) or "p/<prop>"; a value of null is absent. On a "node" cell, `ours` and
 * `theirs` say what that side did: "created", "changed", "deleted" or "unchanged". `kept` is the side the target
 * now has; `reason` says why theirs could not be written even where it was wanted.
 */
export type Conflict = {
  id: Id;
  cell: string;
  ours: unknown;
  theirs: unknown;
  kept: Prefer;
  reason?: string;
};
export type MergeResult = TxResult & { conflicts: readonly Conflict[] };

/**
 * A branch's live session: `base` (main as revision `fork` left it) with `log`, its own transactions, replayed, so
 * undo, revert and `at` reach back to the fork. The log is trusted as the daemon's history log is.
 */
export function openBranch(
  base: Doc,
  fork: number,
  log: readonly Logged[],
  opts: { mint?: () => Id } = {},
): Session {
  const tip = log.reduce((doc, e) => applyResolved(doc, e.ops), base);
  return openSession(tip, {
    ...opts,
    rev: log.at(-1)?.rev ?? fork,
    history: log,
    last: fork + MAX_BRANCH_TXS,
  });
}

const same = (a: Node | undefined, b: Node | undefined) =>
  a === b ||
  (!!a &&
    !!b &&
    a.kind === b.kind &&
    a.name === b.name &&
    a.parent === b.parent &&
    a.order === b.order &&
    deepEqual(a.props, b.props));
const prop = (n: Node | undefined, key: string) => (n && Object.hasOwn(n.props, key) ? n.props[key] : null);
const placeOf = (n: Node | undefined) => (n ? { parent: n.parent, order: n.order } : null);
const createOf = (n: Node): ResolvedOp => ({
  ...n,
  op: "create",
  parent: n.parent as Id,
  props: { ...n.props },
});
const depthIn = (nodes: ReadonlyMap<Id, Node>, id: Id) => {
  let d = 0;
  for (let n = nodes.get(id); n?.parent; n = nodes.get(n.parent)) d++;
  return d;
};

/**
 * A three-way merge on cells: the ops that bring into `ours` what `theirs` changed since `base`. A cell only theirs
 * changed takes theirs; one both changed to different values is a conflict, kept as ours unless `prefer` is
 * "theirs". A node is created, recreated, moved or deleted as a whole: theirs deleting a node that ours changed, or
 * that holds something ours changed or added (or a comment or block on it), is a conflict on its "node" cell, and
 * so is ours deleting one theirs changed. What cannot be written (no parent, a cycle, the last page) stays as ours
 * and is a conflict with a reason. Deterministic: the same three documents give the same ops and conflicts.
 */
export function mergeOps(
  base: Doc,
  ours: Doc,
  theirs: Doc,
  prefer?: Prefer,
): { ops: ResolvedOp[]; conflicts: Conflict[] } {
  const B = base.nodes;
  const O = ours.nodes;
  const T = theirs.nodes;
  const nodes = new Map(O);
  const ops: ResolvedOp[] = [];
  const conflicts: Conflict[] = [];
  const run = (op: ResolvedOp) => {
    const done = step(nodes, op);
    if (done) ops.push(op);
    return !!done;
  };
  const oursChanged = (id: Id) => !same(O.get(id), B.get(id));
  /** One cell theirs changed: `take` writes theirs and answers why it could not, if it could not. */
  const cell = (id: Id, name: string, b: unknown, o: unknown, t: unknown, take: () => string | undefined) => {
    if (deepEqual(t, b) || deepEqual(o, t)) return;
    const both = !deepEqual(o, b);
    const reason = !both || prefer === "theirs" ? take() : undefined;
    if (!both && !reason) return;
    const kept = both && prefer === "theirs" && !reason ? "theirs" : "ours";
    conflicts.push({ id, cell: name, ours: o, theirs: t, kept, ...(reason ? { reason } : {}) });
  };
  const noParent = (n: Node) => `its parent "${n.parent}" is not there`;
  /**
   * Makes a node as theirs has it. `whole`: one ours deleted comes back with what it holds there, as ours deleted
   * that with it; a node theirs made gets only what theirs made in it, each in its turn.
   */
  const make = (t: Node, whole: boolean): string | undefined => {
    if (!run(createOf(t))) return noParent(t);
    if (whole) for (const kid of childrenOf(theirs, t.id)) if (!nodes.has(kid.id)) make(kid, true);
    return undefined;
  };

  // what theirs changed, in a fixed order: by depth, so a parent comes before what it holds, then by id
  const changed = [...T.values()].filter((t) => B.get(t.id) !== t && !same(t, B.get(t.id)));
  const depth = new Map(changed.map((t) => [t.id, depthIn(T, t.id)]));
  changed.sort((a, b) => (depth.get(a.id) ?? 0) - (depth.get(b.id) ?? 0) || (a.id < b.id ? -1 : 1));

  // nodes theirs made, and nodes ours deleted that theirs changed
  const made = new Set<Id>();
  for (const t of changed) {
    const o = O.get(t.id);
    const b = B.get(t.id);
    if (o && o.kind !== t.kind)
      conflicts.push({
        id: t.id,
        cell: "node",
        ours: "created",
        theirs: "created",
        kept: "ours",
        reason: "two nodes have this id",
      });
    if (o) continue;
    made.add(t.id);
    if (nodes.has(t.id)) continue; // brought back with a node that holds it
    cell(t.id, "node", b ? "unchanged" : null, b ? "deleted" : null, b ? "changed" : "created", () =>
      make(t, !!b),
    );
  }

  // names and props of nodes both have; places wait until everything that can be made is there
  const moves: Node[] = [];
  for (const t of changed) {
    const o = O.get(t.id);
    if (!o || made.has(t.id) || o.kind !== t.kind) continue;
    const b = B.get(t.id);
    cell(t.id, "name", b?.name ?? null, o.name, t.name, () => {
      run({ op: "rename", id: t.id, name: t.name });
      return undefined;
    });
    const keys = new Set([...Object.keys(t.props), ...Object.keys(b?.props ?? {})]);
    for (const key of [...keys].sort())
      cell(t.id, `p/${key}`, prop(b, key), prop(o, key), prop(t, key), () => {
        run({ op: "set", id: t.id, prop: key, value: prop(t, key) });
        return undefined;
      });
    if (!deepEqual(placeOf(t), placeOf(b))) moves.push(t);
  }
  // a move can wait on another (theirs swapped two nodes' nesting): tried again while any goes through
  const why = new Map<Id, string>();
  for (let left = moves, progress = true; left.length && progress; ) {
    progress = false;
    const next: Node[] = [];
    for (const t of left) {
      const o = O.get(t.id);
      const b = B.get(t.id);
      const both = !deepEqual(placeOf(o), placeOf(b)) && !deepEqual(placeOf(o), placeOf(t));
      if (deepEqual(placeOf(o), placeOf(t)) || (both && prefer !== "theirs")) continue;
      const parent = t.parent as Id;
      if (run({ op: "move", id: t.id, parent, order: t.order })) {
        progress = true;
        why.delete(t.id);
      } else {
        why.set(t.id, nodes.has(parent) ? "moving it there would put it inside itself" : noParent(t));
        next.push(t);
      }
    }
    left = next;
  }
  for (const t of moves) {
    const o = O.get(t.id);
    cell(t.id, "place", placeOf(B.get(t.id)), placeOf(o), placeOf(t), () => why.get(t.id));
  }

  // nodes theirs deleted, the outermost first: what one holds goes with it
  const kidsOf = new Map<Id, Id[]>();
  const naming: Node[] = []; // the comments and blocks that name a node, which go when it goes
  for (const n of nodes.values()) {
    if (n.parent !== null) {
      const kids = kidsOf.get(n.parent);
      if (kids) kids.push(n.id);
      else kidsOf.set(n.parent, [n.id]);
    }
    if (n.kind === "comment" || n.kind === "block") naming.push(n);
  }
  const gone = [...B.keys()].filter((id) => !T.has(id) && nodes.has(id));
  gone.sort((a, b) => depthIn(nodes, a) - depthIn(nodes, b) || (a < b ? -1 : 1));
  const settled = new Set<Id>();
  for (const id of gone) {
    if (!nodes.has(id) || settled.has(id)) continue;
    const inside: Id[] = [];
    for (const stack = [id]; stack.length; ) {
      const n = stack.pop() as Id;
      if (!nodes.has(n)) continue;
      inside.push(n);
      stack.push(...(kidsOf.get(n) ?? []));
    }
    const going = new Set(inside);
    const orphans = naming.filter(
      (n) =>
        nodes.has(n.id) &&
        !going.has(n.id) &&
        (n.kind === "comment"
          ? going.has(n.props.on as Id)
          : String(n.props.target)
              .split("/")
              .some((part) => going.has(part as Id))),
    );
    const touched = [...inside, ...orphans.map((n) => n.id)].some(oursChanged);
    const kept = [...inside, ...orphans.map((n) => n.id)].find((n) => T.has(n));
    const node = nodes.get(id) as Node;
    const reason = kept ? `it holds "${kept}", which both sides keep` : protectedReason(nodes, node);
    const ours = touched ? "changed" : "unchanged";
    if (reason || (touched && prefer !== "theirs")) {
      conflicts.push({
        id,
        cell: "node",
        ours,
        theirs: "deleted",
        kept: "ours",
        ...(reason ? { reason } : {}),
      });
      for (const n of inside) settled.add(n);
      continue;
    }
    for (const n of orphans) run({ op: "delete", id: n.id });
    run({ op: "delete", id });
    if (touched) conflicts.push({ id, cell: "node", ours, theirs: "deleted", kept: "theirs" });
  }
  return { ops, conflicts };
}

/**
 * Merges a branch into `target` (main, or another branch) as one transaction: the whole branch, from `base`
 * (its fork, unless the caller knows an older common one), or only the transactions `pick` names, each as the
 * cells it changed, in revision order. Conflicts are reported whether or not the merge applies.
 */
export function mergeBranch(
  target: Session,
  actor: Actor,
  from: { session: Session; fork: number },
  opts: { name: string; pick?: readonly number[]; prefer?: Prefer; base?: Doc; dryRun?: boolean },
): MergeResult {
  const fail = (code: Problem["code"], path: string, message: string): MergeResult => ({
    ok: false,
    problems: [{ opIndex: -1, code, path, message }],
    conflicts: [],
  });
  const revs = opts.pick ? [...new Set(opts.pick)].sort((a, b) => a - b) : undefined;
  const wrong = revs?.find((r) => !Number.isInteger(r) || r <= from.fork || r > from.session.rev);
  if (wrong !== undefined)
    return fail(
      "bad-value",
      "pick",
      `branch "${opts.name}" has transactions ${from.fork + 1} to ${from.session.rev}, not ${wrong}`,
    );
  const pairs = revs
    ? revs.map((r) => ({ base: from.session.at(r - 1), theirs: from.session.at(r) }))
    : [{ base: opts.base ?? from.session.at(from.fork), theirs: from.session.doc }];
  let ours = target.doc;
  const ops: ResolvedOp[] = [];
  const conflicts: Conflict[] = [];
  for (const { base, theirs } of pairs) {
    if (!base || !theirs)
      return fail("stale-rev", "branch", `branch "${opts.name}" no longer reaches back to its fork`);
    const r = mergeOps(base, ours, theirs, opts.prefer);
    ours = applyResolved(ours, r.ops);
    ops.push(...r.ops);
    conflicts.push(...r.conflicts);
  }
  const label = revs ? `Cherry-pick ${revs.join(", ")} from ${opts.name}` : `Merge ${opts.name}`;
  return { ...target.commit(actor, label, ops, opts.dryRun ? { dryRun: true } : {}), conflicts };
}

const name = z.string().regex(BRANCH_NAME, "a branch name is a-z or 0-9, then up to 31 of a-z, 0-9 and -");
const BranchOpShape = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("branch"), name, remove: z.literal(true).optional() }),
  z.strictObject({
    op: z.literal("merge"),
    branch: name,
    pick: z.array(z.number().int().positive()).min(1).max(MAX_BRANCH_TXS).optional(),
    prefer: z.enum(["ours", "theirs"]).optional(),
  }),
]);
/**
 * `{op:"branch", name}` forks main, and with `remove: true` deletes the branch; `{op:"merge", branch, pick?,
 * prefer?}` merges into the line the call is on.
 */
export type BranchOp = z.infer<typeof BranchOpShape>;
export function readBranchOp(op: unknown): { ok: true; op: BranchOp } | { ok: false; problems: Problem[] } {
  const r = BranchOpShape.safeParse(op);
  if (r.success) return { ok: true, op: r.data };
  return {
    ok: false,
    problems: r.error.issues.map((i) => ({
      opIndex: 0,
      code: "bad-value",
      path: pathOf(i.path) || "op",
      message: i.message,
    })),
  };
}
