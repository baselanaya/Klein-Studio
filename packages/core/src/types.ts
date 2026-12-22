export type Id = string & { readonly __brand: "Id" };
/** A batch-local name for a node created earlier in the same transaction. */
export type TempRef = `$${string}`;
export type Actor = { kind: "user" | "agent"; id: string; name?: string };
export type Kind =
  | "document"
  | "page"
  | "frame"
  | "rect"
  | "ellipse"
  | "line"
  | "path"
  | "image"
  | "text"
  | "group"
  | "instance"
  | "variable"
  | "collection"
  | "style"
  | "font"
  | "comment"
  | "scene"
  | "block"
  | "audio"
  | "video"
  | "stage"
  | "camera"
  | "device";

export interface Node {
  readonly id: Id;
  readonly kind: Kind;
  readonly name: string;
  readonly parent: Id | null;
  /** Fractional index among siblings; ties are broken by id. */
  readonly order: string;
  /** Sparse: an absent property has its default from DEFAULTS. */
  readonly props: Readonly<Record<string, unknown>>;
}

export interface Doc {
  /** File format version. */
  readonly version: number;
  readonly root: Id;
  readonly nodes: ReadonlyMap<Id, Node>;
}

export type ProblemCode =
  | "unknown-node"
  | "unknown-variable"
  | "unknown-prop"
  | "bad-value"
  | "bad-parent"
  | "cycle"
  | "duplicate-ref"
  | "stale-rev"
  | "protected"
  | "limit"
  | "bad-file";

/** `opIndex` is -1 for problems that do not belong to one op (file problems, stale-rev). */
export type Problem = { opIndex: number; code: ProblemCode; path: string; message: string; hint?: string };
