import type { Doc, Env, Id } from "@klein/core";
import type { CodeFile, Options } from "./index.ts";

/** A frame as plain HTML and CSS, no build step: index.html and styles.css. */
export function generateHtml(_doc: Doc, _target: Id, _env: Env, _opts: Options = {}): CodeFile[] {
  throw new Error("html export is not built yet");
}
