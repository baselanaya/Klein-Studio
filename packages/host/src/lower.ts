import type { Doc, Env, Id, Lower, Op, ProblemCode } from "@klein/core";
import type { CanvasKit } from "canvaskit-wasm";
import { assetStore } from "./assets.ts";
import { canvasKit, stillEnv } from "./still.ts";

/** What a lowering needs besides the op: the batch's working document, CanvasKit, layout and the assets. */
export type LowerCtx = {
  doc: Doc;
  ref: (name: string) => Id | undefined;
  ck: CanvasKit;
  env: Env;
  /** The bytes of an asset beside the document, by hash; null if there is none. */
  asset: (hash: string) => Uint8Array | null;
  /** What a translation left out or changed (an unknown class, a filter): returned to the caller as warnings. */
  warn: (message: string) => void;
};
type Problem = { code?: ProblemCode; path: string; message: string };
export type LowerResult = { ops: Op[] } | { problems: Problem[] };
/** One op `klein_apply` knows that core does not: it returns the core ops that do the same. */
export type Lowering = (op: Record<string, unknown>, ctx: LowerCtx) => LowerResult;

/** The ops the host lowers, by name. Each lives in its own module and registers here. */
export const LOWERINGS: Record<string, Lowering> = {};

/** At most this many warnings come back from one apply. */
const MAX_WARNINGS = 50;

/** CanvasKit and layout per assets folder, once loaded: what a synchronous caller (the editor's tab) can use. */
const ready = new Map<string, { ck: CanvasKit; env: Env }>();

/**
 * The `lower` for one apply on a document whose assets are in `assetsDir`, and the warnings it collects. With
 * `doc`, text is measured in its fonts too.
 */
export async function lowerFor(assetsDir: string, doc?: Doc): Promise<{ lower: Lower; warnings: string[] }> {
  const [ck, env] = await Promise.all([canvasKit(), stillEnv(assetsDir, doc)]);
  ready.set(assetsDir, { ck, env });
  return made(assetsDir, ck, env);
}
/** As lowerFor, if it has run for this folder before; else undefined (call lowerFor to warm it). */
export function lowerNow(assetsDir: string): { lower: Lower; warnings: string[] } | undefined {
  const r = ready.get(assetsDir);
  return r && made(assetsDir, r.ck, r.env);
}

function made(assetsDir: string, ck: CanvasKit, env: Env): { lower: Lower; warnings: string[] } {
  const store = assetStore(assetsDir);
  const warnings: string[] = [];
  const warn = (m: string) => {
    if (warnings.length < MAX_WARNINGS && !warnings.includes(m)) warnings.push(m);
  };
  const lower: Lower = (op, at) => {
    const name = typeof op.op === "string" ? op.op : "";
    const lowering = Object.hasOwn(LOWERINGS, name) ? LOWERINGS[name] : undefined;
    if (!lowering) {
      const known = ["create", "set", "copy", "move", "delete", ...Object.keys(LOWERINGS)].join(", ");
      return { problems: [{ path: "op", message: `there is no op "${name}" (ops: ${known})` }] };
    }
    try {
      return lowering(op, { ...at, ck, env, warn, asset: (hash) => store.read(hash)?.bytes ?? null });
    } catch (e) {
      // a translation that throws is a problem with this op, never a crash of the call
      return { problems: [{ path: "op", message: (e as Error).message }] };
    }
  };
  return { lower, warnings };
}
