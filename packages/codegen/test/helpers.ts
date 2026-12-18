import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CodeFile } from "../src/index.ts";

export const repo = resolve(import.meta.dirname, "../../..");
export const byPath = (files: readonly CodeFile[]) => Object.fromEntries(files.map((f) => [f.path, f.text]));
export const write = (files: readonly CodeFile[]) => {
  const dir = mkdtempSync(join(tmpdir(), "klein-codegen-"));
  for (const f of files) {
    mkdirSync(dirname(join(dir, f.path)), { recursive: true });
    writeFileSync(join(dir, f.path), f.text);
  }
  return dir;
};
/** `tsc --noEmit` on the files in a project of their own: strict, react-jsx, the repository's React types. */
export const compile = (files: readonly CodeFile[]) => {
  const dir = write(files);
  const types = join(repo, "node_modules/@types/react");
  writeFileSync(
    join(dir, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        noUncheckedIndexedAccess: true,
        exactOptionalPropertyTypes: true,
        jsx: "react-jsx",
        module: "esnext",
        moduleResolution: "bundler",
        target: "es2022",
        noEmit: true,
        skipLibCheck: true,
        types: [],
        paths: { react: [types], "react/*": [`${types}/*`] },
      },
      include: ["**/*.ts", "**/*.tsx"],
    }),
  );
  try {
    execFileSync(process.execPath, [join(repo, "node_modules/typescript/bin/tsc"), "-p", dir], {
      encoding: "utf8",
      stdio: "pipe",
    });
    return "";
  } catch (e) {
    return String((e as { stdout?: string }).stdout ?? e);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};
/** The screen rendered to HTML on the server, through the generated modules. */
export const render = async (files: readonly CodeFile[], name: string) => {
  const dir = write(files);
  try {
    const mod = (await import(join(dir, `${name}.tsx`))) as Record<string, () => unknown>;
    return renderToStaticMarkup(createElement(mod[name] as () => null));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};
