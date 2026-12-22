import { closeSync, fsyncSync, openSync, renameSync, rmSync, writeSync } from "node:fs";
import { dirname } from "node:path";

/**
 * Replaces a file so that a crash or a power cut leaves either the old text or the new, never half of one:
 * written beside it, flushed, renamed over it, and the directory flushed so the rename itself is on disk.
 */
export function saveFile(path: string, text: string | Uint8Array): void {
  const tmp = `${path}.tmp`;
  rmSync(tmp, { force: true });
  const fd = openSync(tmp, "wx"); // exclusive: never through a link left under that name
  try {
    writeSync(fd, typeof text === "string" ? Buffer.from(text) : text);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path);
  let dir: number | undefined;
  try {
    dir = openSync(dirname(path), "r");
    fsyncSync(dir);
  } catch {
    // Windows cannot open a directory; the rename is still atomic there
  } finally {
    if (dir !== undefined) closeSync(dir);
  }
}
