import { z } from "zod";
import type { Id, Kind, TempRef } from "./types.ts";

const size = z.union([z.number().min(0), z.literal("hug"), z.literal("fill")]);
const color = z.string().regex(/^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, "expected #RRGGBB or #RRGGBBAA");
const gap = z.number().min(0);
const shared = {
  x: z.number(),
  y: z.number(),
  w: size,
  h: size,
  rotation: z.number(),
  opacity: z.number().min(0).max(1),
  visible: z.boolean(),
  fills: z.array(z.strictObject({ kind: z.literal("solid"), color })),
};
const sharedDefaults = { x: 0, y: 0, w: 100, h: 100, rotation: 0, opacity: 1, visible: true, fills: [] };

/** The one table of property names and types per kind. Every property is optional; defaults live in DEFAULTS. */
export const PROPS: { readonly [K in Kind]: z.ZodObject } = {
  document: z.strictObject({}),
  page: z.strictObject({}),
  frame: z
    .strictObject({
      ...shared,
      radius: gap,
      clip: z.boolean(),
      layout: z.enum(["none", "row", "column"]),
      gap,
      padding: z.tuple([gap, gap, gap, gap]),
    })
    .partial(),
  rect: z.strictObject({ ...shared, radius: gap }).partial(),
  text: z
    .strictObject({
      ...shared,
      content: z.string(),
      size: z.number().positive(),
      weight: z.number().min(100).max(900),
    })
    .partial(),
};

export const DEFAULTS: { readonly [K in Kind]: Readonly<Record<string, unknown>> } = {
  document: {},
  page: {},
  frame: { ...sharedDefaults, radius: 0, clip: false, layout: "none", gap: 0, padding: [0, 0, 0, 0] },
  rect: { ...sharedDefaults, radius: 0 },
  text: { ...sharedDefaults, content: "", size: 16, weight: 400 },
};

export const CHILD_KINDS: Readonly<Record<Kind, readonly Kind[]>> = {
  document: ["page"],
  page: ["frame", "rect", "text"],
  frame: ["frame", "rect", "text"],
  rect: [],
  text: [],
};

export const KINDS = Object.keys(PROPS) as [Kind, ...Kind[]];
export const isId = (s: string): s is Id => /^[a-z][a-z0-9_]{0,31}$/.test(s);
export const isTempRef = (s: string): s is TempRef => /^\$[A-Za-z][A-Za-z0-9_]*$/.test(s);

/** "fills[0].color" from ["fills", 0, "color"]. */
export const pathOf = (parts: readonly PropertyKey[]): string =>
  parts.map((p, i) => (typeof p === "number" ? `[${p}]` : i ? `.${String(p)}` : String(p))).join("");

export type PropIssue = { path: string; message: string; code: "unknown-prop" | "bad-value" };

/** Checks props against the kind's schema. Reads only own keys and never adds or changes anything. */
export function validateProps(kind: Kind, props: unknown): { ok: true } | { ok: false; issues: PropIssue[] } {
  const proto = typeof props === "object" && props !== null ? Object.getPrototypeOf(props) : undefined;
  if (proto !== Object.prototype && proto !== null)
    return { ok: false, issues: [{ path: "", message: "props must be a plain object", code: "bad-value" }] };
  const shape = PROPS[kind].shape;
  const issues: PropIssue[] = [];
  for (const [key, value] of Object.entries(props as object)) {
    const schema = Object.hasOwn(shape, key) ? shape[key] : undefined;
    if (!schema) {
      const known = Object.keys(shape).join(", ") || "none";
      issues.push({
        path: key,
        message: `${kind} has no property "${key}" (it has: ${known})`,
        code: "unknown-prop",
      });
      continue;
    }
    // the schemas are optional, which would let undefined through, and undefined cannot be saved
    const r = value === undefined ? undefined : schema.safeParse(value);
    if (!r) issues.push({ path: key, message: "value is undefined", code: "bad-value" });
    else if (!r.success)
      for (const i of r.error.issues)
        issues.push({ path: pathOf([key, ...i.path]), message: i.message, code: "bad-value" });
  }
  return issues.length ? { ok: false, issues } : { ok: true };
}
