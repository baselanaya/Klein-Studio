import { closeSync, fsyncSync, openSync, renameSync, rmSync, statSync, writeSync } from "node:fs";
import { dirname } from "node:path";

let synced = 0;
/** How long this process has waited on the disk to sync, in ms, since it started. */
export const syncedMs = () => synced;
const sync = (fd: number) => {
  const t = performance.now();
  fsyncSync(fd);
  synced += performance.now() - t;
};

/**
 * Replaces a file so that a crash or a power cut leaves either the old text or the new, never half of one:
 * written beside it, flushed, renamed over it, and the directory flushed so the rename itself is on disk.
 */
export function saveFile(path: string, text: string | Uint8Array): void {
  const tmp = `${path}.tmp`;
  rmSync(tmp, { force: true });
  // the mode the file had: a document its owner made private stays private (a new file gets the default)
  const mode = statSync(path, { throwIfNoEntry: false })?.mode;
  const fd = openSync(tmp, "wx", mode); // exclusive: never through a link left under that name
  try {
    // a string is written as it is: Buffer.from would copy a large document once more on every save
    if (typeof text === "string") writeSync(fd, text);
    else writeSync(fd, text);
    sync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path);
  let dir: number | undefined;
  try {
    dir = openSync(dirname(path), "r");
    sync(dir);
  } catch {
    // Windows cannot open a directory; the rename is still atomic there
  } finally {
    if (dir !== undefined) closeSync(dir);
  }
}
