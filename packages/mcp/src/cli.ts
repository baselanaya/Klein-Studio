#!/usr/bin/env node
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  appendFileSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  type Actor,
  type Doc,
  emptyDoc,
  type Id,
  openSession,
  type Problem,
  parse,
  serialize,
  type Transaction,
} from "@klein/core";
import {
  type Approval,
  type Ask,
  type Conn,
  callTool,
  check,
  checkRoot,
  codeFiles,
  connectDaemon,
  createJobs,
  type DaemonClient,
  doctor,
  type EditorServer,
  exportToFigma,
  type FrameSpec,
  figmaKey,
  findEncoder,
  type Headless,
  headlessChrome,
  importFromApi,
  importFromJson,
  journalDir,
  openWorkspace,
  type Persona,
  personaOf,
  publishHttpToken,
  Refused,
  type RenderRequest,
  readDiscovery,
  renderDiff,
  renderStill,
  report,
  resolveInside,
  runtimeDir,
  type Shared,
  saveFile,
  startDaemon,
  startEditorServer,
  stateDir,
  stopEncoders,
  systemProbes,
  type ToolProblem,
  type ToolResult,
  trackActivity,
  type Verdict,
  warm,
} from "@klein/host";
import { loadSkills } from "@modelcontextprotocol/server/ext/skills/node";
import { InMemoryTaskStore } from "@modelcontextprotocol/server/ext/tasks";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import pkg from "../package.json" with { type: "json" };
import { serveHttp } from "./http.ts";
import { type Film, pack } from "./pack.ts";
import { encodePackage, inRepo } from "./repo.ts";
import { createServer, type JobEvent, jobEvent, MODES, type Mode } from "./server.ts";
import { installSkills, SKILLS_DIR } from "./skills.ts";

const USAGE = `usage:
  klein validate <file>
  klein apply <file> <tx.json> [--dry-run]
  klein new <file> [--name <name>]
  klein render <file> --node <id> -o <out.png|out.svg> [--scale <n>]
  klein check <file> [--node <id>]
  klein diff <a.klein> <b.klein> [-o <diff.png>] [--node <id>]
                                           compare the pictures: exit 0 the same, 1 changed, 2 error
  klein open <file>                        show the document in the browser, live
  klein share <file> --listen <addr> --cert <cert.pem> --key <key.pem> [--port <n>] [--name <guest>]
                                           let one guest edit the document with you, over TLS at the
                                           address their browser reaches: prints a link that works once,
                                           for 15 minutes. Ctrl-C stops sharing
  klein export video <file> --scene <id> -o <name.mp4> [--scale <n>] [--codec h264|hevc|av1]
                                           an MP4 in klein-out/ beside the file
  klein export code <file> --node <id> --format react|html -o <dir>
                                           a frame as React + Tailwind or HTML + CSS files in a new folder
  klein import figma <link|key|export.json> [-o <out.klein>] [--node <id>]...
                                           a Figma file as a new document: through Figma's REST API with a
                                           personal access token in FIGMA_TOKEN (scope file_content:read), or
                                           from the Klein Figma plugin's export (no token); what Klein cannot
                                           hold is listed as warnings
  klein export figma <file> [--node <id>] -o <out.json>
                                           the document in Figma's file shape, for the Klein Figma plugin
  klein pack <file> -o <dir> [--force]     a folder that needs no server: a viewer (index.html), an MP4 per
                                           scene, the code of each frame of the document's code manifest, and
                                           pack.json with a SHA-256 per file; --force replaces a folder that is
                                           not empty
  klein mcp [--root <dir>] [--tools all|design|motion|review] [--as <persona>]
                                           the MCP server for agents, on stdio; the workspace is --root or the
                                           folder it runs in; --tools offers a subset (review: read, look, undo);
                                           --as works as a persona of klein.agents.json (reviewer, designer,
                                           exporter, full: the default)
  klein serve --http [--root <dir>] [--tools <mode>] [--as <persona>] [--port <n>]
              [--listen <addr> --cert <cert.pem> --key <key.pem>]
                                           the same MCP server over Streamable HTTP, on 127.0.0.1; prints the URL
                                           and the file that holds its bearer token (one per persona); --listen
                                           serves another address, over TLS only, for the owner's own tunnel
  klein skill install [--dir <path>] [--force]
                                           copy the Klein skills into ~/.claude/skills (or --dir) for Claude Code
  klein daemon                             the background process that owns open documents (started by klein mcp)
  klein doctor                             checks this machine has what Klein needs, with a fix for each missing piece
  klein --help | --version`;

// Exit codes: 0 done, 1 the document or the transaction has problems, 2 usage or I/O error.
class Failure extends Error {
  code: 1 | 2;
  constructor(code: 1 | 2, message: string) {
    super(message);
    this.code = code;
  }
}

const describe = (p: Problem) =>
  `${p.opIndex < 0 ? p.path : `ops[${p.opIndex}].${p.path}`}: ${p.code}: ${p.message}`;
const problemsText = (problems: readonly Problem[]) => problems.map(describe).join("\n");

function readJson(file: string): unknown {
  const text = readFileSync(file, "utf8"); // an unreadable file is an I/O error: exit 2
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Failure(1, `${file}: bad-file: not JSON (${(e as Error).message})`);
  }
}

function load(file: string): Doc {
  const r = parse(readJson(file));
  if (!r.ok) throw new Failure(1, problemsText(r.problems));
  return r.doc;
}

/** The node a --node option names, which must be in the document. */
function nodeIn(doc: Doc, id: string): Id {
  if (!doc.nodes.has(id as Id)) throw new Failure(1, `--node: unknown-node: node "${id}" does not exist`);
  return id as Id;
}

const CLI_NAME = "klein-cli";

/**
 * The sidecar: KLEIN_ENCODE, else the platform package npm installed, else the repository's release build
 * (packages/mcp/{src,dist} → target), else PATH. KLEIN_ENCODE comes first so a person's own build (with x264, say)
 * can stand in for the packaged one.
 */
const encoder = () =>
  findEncoder(
    process.env,
    [
      encodePackage(),
      inRepo(`target/release/klein-encode${process.platform === "win32" ? ".exe" : ""}`),
    ].filter((c) => c !== undefined),
  );

/**
 * A connection to the daemon that is already running, for a command on the file at a real path: null if there is none, or if
 * it will not serve the file's folder (the home directory, say). The caller then works on the file itself,
 * which a daemon notices as an external change.
 */
async function runningDaemon(real: string): Promise<DaemonClient | null> {
  try {
    if (!readDiscovery(runtimeDir())) return null;
    return await connectDaemon({
      runtimeDir: runtimeDir(),
      version: pkg.version,
      name: CLI_NAME,
      roots: [dirname(real)],
      spawn() {
        throw new Error("gone");
      },
    });
  } catch {
    return null;
  }
}

/** Starts the person's browser on a URL: `KLEIN_BROWSER <url>` if set, else the system's opener. */
const launch = (url: string) =>
  new Promise<boolean>((done) => {
    const [command, ...args] = process.env.KLEIN_BROWSER
      ? [process.env.KLEIN_BROWSER]
      : process.platform === "darwin"
        ? ["open"]
        : process.platform === "win32"
          ? ["cmd", "/c", "start", ""]
          : ["xdg-open"];
    const child = spawn(command as string, [...args, url], { detached: true, stdio: "ignore" });
    child.once("error", () => done(false));
    child.once("spawn", () => {
      child.unref();
      done(true);
    });
  });

/**
 * Detached and with no stdio of ours, so it outlives this process and never writes to our stdout. Started in the
 * home directory: on Windows a process's working directory cannot be removed or renamed, and neither the project
 * nor the runtime directory may be held by the daemon or the browsers it starts.
 */
const spawnDaemon = () =>
  spawn(process.execPath, [process.argv[1] as string, "daemon"], {
    detached: true,
    stdio: "ignore",
    cwd: homedir(),
  }).unref();

/**
 * One actor per front end: the CLI is a person at a terminal; every other front end is an agent client. A front
 * end that gave a session id is the same actor on every connection it makes, so its history and its undo
 * steps are still its own after the daemon restarts (M18).
 */
const actorOf = (conn: Conn): Actor => {
  const kind = conn.name === CLI_NAME ? "user" : "agent";
  return { kind, id: `${kind}:${conn.name}:${conn.session ?? conn.id}`, name: conn.name };
};
/** Runs until idle. Exits 0 at once if another daemon already holds the discovery file. */
async function daemon(): Promise<void> {
  const dir = runtimeDir();
  const journal = journalDir(stateDir(), dir);
  const workspace = openWorkspace({ journalDir: journal });
  // the editor is served from the first time someone asks to see a document
  let server: Promise<EditorServer> | undefined;
  let serving: EditorServer | undefined;
  // bought device models (docs/devices.md): KLEIN_DEVICES_DIR, else the repository's gitignored assets/devices
  const devices = process.env.KLEIN_DEVICES_DIR ?? inRepo("assets/devices");
  const serve = async () => {
    // beside this file in the sources and in the published bundle alike: packages/mcp/editor
    server ??= startEditorServer({
      workspace,
      staticDir: fileURLToPath(new URL("../editor", import.meta.url)),
      ...(devices && existsSync(devices) ? { devicesDir: devices } : {}),
      // the export dialog: the person's own export of the tab's document, into klein-out/ beside it
      tool: async (real, name, args, actor) => {
        let roots: string[];
        try {
          roots = [checkRoot(dirname(real))];
        } catch (e) {
          return { problems: [{ code: "bad-root", message: (e as Error).message }] };
        }
        const own = name === "klein_export" ? { doc: basename(real) } : {};
        return callTool({ actor, roots, workspace, editor, video }, name, {
          ...(args as Record<string, unknown>),
          ...own,
        });
      },
    });
    serving = await server;
    return serving;
  };
  /** One headless Chrome per document whose 3D stills it paints; past three, the least recently used one not painting an export goes. */
  const browsers = new Map<string, Headless>();
  const painting = new Set<string>(); // documents whose export frames a browser is painting now: one at a time
  const headless = (real: string) => {
    let b = browsers.get(real);
    browsers.delete(real);
    b ??= headlessChrome({ idleMs: 120_000, gpu: process.env.KLEIN_CHROME_GPU !== "0" });
    browsers.set(real, b);
    for (const [path, old] of browsers)
      if (browsers.size > 3 && path !== real && !painting.has(path)) {
        browsers.delete(path);
        void old.stop();
      }
    return b;
  };
  const stopBrowsers = () => Promise.all([...browsers.values()].map((b) => b.stop()));
  const jobs = createJobs();
  /** Ends every export (its sidecar killed, its temp file removed) and every headless browser. */
  const stopAll = () => {
    stopEncoders();
    return Promise.all([jobs.stopAll(), stopBrowsers()]);
  };
  const video = {
    jobs,
    get encoder() {
      return encoder();
    },
  };
  const editor = {
    async paint(real: string, req: RenderRequest): Promise<Uint8Array> {
      const s = await serve();
      // a visible tab paints with the person's own GPU; a hidden one is throttled and is not asked
      const shown = await s.render(real, req, "visible", 10_000);
      if (shown) return shown;
      const b = headless(real);
      await b.ensure(() => s.link(real, { render: true }));
      for (const end = Date.now() + 20_000; !s.rendering(real) && Date.now() < end; )
        await new Promise((r) => setTimeout(r, 50));
      const painted = await s.render(real, req, "render", 30_000);
      b.touch();
      if (!painted) throw new Error("the headless browser did not paint the still in time; try again");
      return painted;
    },
    /** A video's frames: always the headless browser, so the person's tab is never frozen by an export. */
    async frames(
      real: string,
      spec: FrameSpec,
      put: (rgba: Uint8Array, i: number) => Promise<void>,
      signal: AbortSignal,
    ) {
      const s = await serve();
      const b = headless(real);
      painting.add(real);
      const awake = setInterval(() => b.touch(), 30_000); // a long export is not idle
      try {
        await b.ensure(() => s.link(real, { render: true }));
        for (const end = Date.now() + 20_000; !s.rendering(real) && Date.now() < end; )
          await new Promise((r) => setTimeout(r, 50));
        await s.frames(real, spec, put, signal);
      } finally {
        painting.delete(real);
        clearInterval(awake);
        b.touch();
      }
    },
    async show(real: string) {
      serving = await serve();
      if (serving.attached(real)) return { opened: false, attached: true };
      return { opened: await launch(serving.link(real)), attached: false };
    },
    state: (real: string) => serving?.state(real),
    approve: async (real: string, ask: Approval): Promise<Verdict> =>
      serving ? serving.approve(real, ask) : "nobody",
  };
  mkdirSync(join(dir, "calls"), { recursive: true, mode: 0o700 });
  // what each agent is doing, for the tabs that watch it; with no editor served there is nobody to tell
  const activity = trackActivity((where, a, exact) => serving?.activity(where, a, exact));
  jobs.onChange(activity.job);
  /**
   * `klein share` (M20): one guest let in to a document for as long as this call runs, which is as long as the
   * command does. A method of the CLI's and not a tool: only the CLI names itself klein-cli (frontEnd renames an
   * MCP client that tries), so no agent lets anyone in. The link goes to this connection alone, as an event.
   */
  const share = async (conn: Conn, args: unknown, signal?: AbortSignal) => {
    if (conn.name !== CLI_NAME || !signal)
      throw new Refused("not-allowed", "only the klein share command lets a guest in");
    const { doc, listen, port, cert, key, name } = (args ?? {}) as Record<string, unknown>;
    if (
      [doc, listen, cert, key, name].some((v) => typeof v !== "string") ||
      !Number.isInteger(port) ||
      (port as number) < 0 ||
      (port as number) > 65535
    )
      throw new Refused("bad-value", "share takes doc, listen, port, cert, key and name");
    const { real } = resolveInside(conn.roots, doc as string, { mustExist: true });
    if (!real.endsWith(".klein")) throw new Refused("bad-value", `${doc} is not a .klein document`);
    let end = () => {};
    try {
      end = invite(
        conn,
        await (await serve()).share(real, {
          listen: listen as string,
          port: port as number,
          cert: cert as string,
          key: key as string,
          name: name as string,
        }),
        real,
      );
      await new Promise((done) =>
        signal.aborted ? done(null) : signal.addEventListener("abort", done, { once: true }),
      );
    } finally {
      end();
    }
    return null;
  };
  /**
   * Keeps a copy of the document, then tells the klein share command its invite and where the copy is. Of the
   * share it keeps only the end: a link held while the share waits would be the invite itself, where the daemon
   * means to keep only its hash.
   */
  const invite = (conn: Conn, { end, link, name, expires }: Shared, real: string) => {
    let copy: string;
    try {
      copy = keepCopy(real);
    } catch (e) {
      end();
      throw new Refused("io", `cannot keep a copy of ${basename(real)} to share it: ${(e as Error).message}`);
    }
    started?.tell((c) => c === conn, { share: { link, name, expires, copy } });
    return end;
  };
  /**
   * The document as a share starts, beside the history logs: a guest's changes can push the owner's own out of the
   * 500 revisions the daemon remembers. Its assets stay in the document's assets folder, which Klein only adds to.
   * shortcut: a copy is never removed; keep only the newest few if people share often.
   */
  const keepCopy = (real: string) => {
    const folder = join(journal, "shared");
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const at = new Date().toISOString().replace(/[:.]/g, "-"); // a file name on every system
    const copy = join(folder, `${basename(real, ".klein")}.${at}.klein`);
    copyFileSync(real, copy, constants.COPYFILE_EXCL);
    return copy;
  };
  const started = await startDaemon({
    runtimeDir: dir,
    version: pkg.version,
    idleMs: Number(process.env.KLEIN_IDLE_MS) || 600_000,
    busy: () => (serving?.tabs ?? 0) > 0 || jobs.busy(),
    async handler(conn, tool, args, ask, signal) {
      // not a tool: neither an agent's activity nor a line of the call log
      if (tool === "share") return share(conn, args, signal);
      const actor = actorOf(conn);
      const began = performance.now();
      let outcome = "threw";
      let bytes = 0;
      const ended = activity.began(conn, actor, tool, args);
      try {
        const result = await callTool(
          {
            actor,
            roots: conn.roots,
            persona: conn.persona,
            workspace,
            editor,
            video,
            ...(ask && { client: ask }),
            ...(signal && { signal }),
          },
          tool,
          args,
        );
        outcome = "problems" in result ? result.problems.map((p) => p.code).join(",") : "ok";
        bytes = JSON.stringify(result).length;
        return result;
      } finally {
        ended(outcome === "ok" ? "ok" : outcome === "threw" ? undefined : "refused");
        // one line per call, one file per connection (architecture §14). Arguments and answers are not logged.
        // shortcut: the files only grow and are never removed; rotate them when a daemon runs for weeks.
        const line = {
          at: new Date().toISOString(),
          actor: actor.id,
          tool,
          ms: Math.round(performance.now() - began),
          bytes,
          outcome,
        };
        appendFileSync(join(dir, "calls", `${conn.id}.jsonl`), `${JSON.stringify(line)}\n`, { mode: 0o600 });
      }
    },
    onDisconnect(conn) {
      workspace.dropLeases(actorOf(conn).id);
      activity.left(conn, actorOf(conn));
    },
    onExit: () => void stopAll().then(() => process.exit(0)),
  });
  if (!started) return;
  // A job's progress, pushed to the front ends that may see it (its workspace root), so none has to ask: every
  // change of state, and the frame count at most 4 times a second.
  const told = new Map<string, number>();
  jobs.onChange((job) => {
    const moving = job.state === "running" && job.frame > 0;
    const now = performance.now();
    if (moving && now - (told.get(job.id) ?? 0) < 250) return;
    if (moving) told.set(job.id, now);
    else told.delete(job.id);
    const { id, state, frame, frames } = job;
    started.tell((conn) => conn.roots.includes(job.root), { job: { id, state, frame, frames } });
  });
  // CanvasKit and the fonts, off the path of any call: the first still does not wait for them
  void warm().catch(() => {});
  for (const signal of ["SIGTERM", "SIGINT"] as const)
    process.on(signal, () => void Promise.all([started.close(), stopAll()]).then(() => process.exit(0)));
}

/** Shows a document in the person's browser, through the daemon (starting one if needed). */
async function open(file: string): Promise<void> {
  let real: string;
  try {
    real = realpathSync(file);
  } catch {
    throw new Failure(1, `${file}: not-found: the file does not exist`);
  }
  const client = await connectDaemon({
    runtimeDir: runtimeDir(),
    version: pkg.version,
    name: CLI_NAME,
    roots: [dirname(real)],
    spawn: spawnDaemon,
  }).catch((e) => {
    throw new Failure(2, `klein open: ${(e as Error).message}`);
  });
  const r = (await client
    .call("klein_open_in_editor", { doc: basename(real) })
    .finally(() => client.close())) as ToolResult | { problems: ToolProblem[] };
  if ("problems" in r) throw new Failure(1, r.problems.map((p) => `${p.code}: ${p.message}`).join("\n"));
  const name = basename(file);
  if (r.structured.attached) console.log(`${name} is already open in a browser tab`);
  else if (r.structured.opened) console.log(`Opened ${name} in the browser`);
  else
    throw new Failure(
      2,
      "klein open: could not start a browser. Set KLEIN_BROWSER to the command that opens a URL.",
    );
}

/**
 * Lets one guest in to a document through the daemon (started if needed), until Ctrl-C or until the daemon goes:
 * the share lasts as long as this command's call. The invite link is the one secret it prints.
 */
async function share(
  file: string,
  o: { listen?: string; port?: string; cert?: string; key?: string; name?: string },
): Promise<void> {
  if (o.listen === undefined)
    throw new Failure(
      2,
      "klein share: give --listen: the name or address the guest's browser reaches you at",
    );
  if (o.cert === undefined || o.key === undefined)
    throw new Failure(2, "klein share: a guest is reached over TLS only: give --cert and --key (PEM files)");
  const port = Number(o.port ?? 0);
  if (!/^\d+$/.test(o.port ?? "0") || port > 65535)
    throw new Failure(2, "klein share: --port is a whole number from 0 (any free port) to 65535");
  const pem = (flag: string, path: string) => {
    try {
      return readFileSync(path, "utf8");
    } catch (e) {
      throw new Failure(2, `klein share: ${flag} ${path}: ${(e as Error).message}`);
    }
  };
  const [cert, key] = [pem("--cert", o.cert), pem("--key", o.key)];
  let real: string;
  try {
    real = realpathSync(file);
  } catch {
    throw new Failure(1, `${file}: not-found: the file does not exist`);
  }
  const doc = basename(real);
  const client = await connectDaemon({
    runtimeDir: runtimeDir(),
    version: pkg.version,
    name: CLI_NAME,
    roots: [dirname(real)],
    spawn: spawnDaemon,
    onEvent(event) {
      const told = (
        event as { share?: { link?: unknown; name?: unknown; expires?: unknown; copy?: unknown } }
      ).share;
      if (
        typeof told?.link !== "string" ||
        typeof told.name !== "string" ||
        typeof told.expires !== "number" ||
        typeof told.copy !== "string"
      )
        return;
      const minutes = Math.round((told.expires - Date.now()) / 60_000);
      console.log(`Sharing ${doc} with ${told.name}. Send them this link: it works once, for ${minutes} minutes.

  ${told.link}

Kept a copy of ${doc} as it is now: ${told.copy}
Ctrl-C stops sharing and signs ${told.name} out.`);
    },
  }).catch((e) => {
    throw new Failure(2, `klein share: ${(e as Error).message}`);
  });
  const stop = () => {
    client.close();
    process.exit(0);
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    await client.call("share", { doc, listen: o.listen, port, cert, key, name: o.name ?? "" });
  } catch (e) {
    const code = (e as { code?: unknown }).code;
    if (code === "daemon-restarted")
      throw new Failure(2, "klein share: the Klein daemon stopped, and sharing with it");
    throw new Failure(code === "not-found" ? 1 : 2, `klein share: ${(e as Error).message}`);
  } finally {
    client.close(); // a refused share must not keep the process open on its connection
  }
}

/** The daemon, for a command on the file at a real path, started if there is none. */
const daemonFor = (real: string, command: string) =>
  connectDaemon({
    runtimeDir: runtimeDir(),
    version: pkg.version,
    name: CLI_NAME,
    roots: [dirname(real)],
    spawn: spawnDaemon,
  }).catch((e) => {
    throw new Failure(2, `klein ${command}: ${(e as Error).message}`);
  });

/**
 * One MP4 export job through the daemon, which paints the frames in its headless browser and encodes them, until
 * it ends: progress on stderr; Ctrl-C cancels it and leaves no file. Returns the finished job.
 */
async function film(client: DaemonClient, command: string, args: Record<string, unknown>) {
  const call = async (tool: string, args: Record<string, unknown>) => {
    const r = (await client.call(tool, args)) as ToolResult | { problems: ToolProblem[] };
    if ("problems" in r) throw new Failure(1, r.problems.map((p) => `${p.code}: ${p.message}`).join("\n"));
    return r.structured;
  };
  let cancelled = false;
  let id = "";
  const cancel = () => {
    cancelled = true;
    if (id) void client.call("klein_job", { id, cancel: true }).catch(() => {});
  };
  process.once("SIGINT", cancel);
  try {
    const started = await call("klein_export", { ...args, format: "mp4" });
    id = started.job as string;
    if (cancelled) cancel();
    for (;;) {
      const job = await call("klein_job", { id });
      process.stderr.write(`\r${job.frame} / ${job.frames} frames ${job.encoder ?? ""}   `);
      if (job.state === "done") {
        process.stderr.write("\n");
        return job;
      }
      if (job.state === "failed" || job.state === "cancelled") {
        process.stderr.write("\n");
        throw new Failure(
          1,
          job.state === "failed" ? `klein ${command}: ${job.error}` : "Cancelled: no file was written.",
        );
      }
      await new Promise((r) => setTimeout(r, 200));
    }
  } finally {
    process.off("SIGINT", cancel);
  }
}

/** `klein export video`: a scene as an MP4 in klein-out/ beside the file. */
async function exportVideo(
  file: string,
  o: { scene: string; out: string; scale?: string | undefined; codec?: string | undefined },
): Promise<void> {
  let real: string;
  try {
    real = realpathSync(file);
  } catch {
    throw new Failure(1, `${file}: not-found: the file does not exist`);
  }
  const client = await daemonFor(real, "export");
  try {
    const job = await film(client, "export", {
      doc: basename(real),
      target: o.scene,
      save_as: o.out,
      ...(o.scale === undefined ? {} : { scale: Number(o.scale) }),
      ...(o.codec === undefined ? {} : { codec: o.codec }),
    });
    console.log(`${job.path}: ${job.frames} frames, ${job.encoder}, ${job.seconds} s`);
  } finally {
    client.close();
  }
}

/**
 * `klein pack`: the folder pack.ts writes. Its MP4s are filmed by the daemon into a folder of klein-out/ of their
 * own, then moved into the pack; with no encoder on this machine there are none, and a warning says so.
 */
async function packFile(file: string, out: string, force: boolean): Promise<void> {
  let real: string;
  try {
    real = realpathSync(file);
  } catch {
    throw new Failure(1, `${file}: not-found: the file does not exist`);
  }
  const began = performance.now();
  const scratch = `pack-${randomBytes(6).toString("hex")}`;
  let client: DaemonClient | undefined;
  const filmed: Film = async (scene, n) => {
    client ??= await daemonFor(real, "pack");
    const job = await film(client, "pack", {
      doc: basename(real),
      target: scene,
      save_as: `${scratch}/${n}.mp4`,
    });
    return join(dirname(real), job.path as string);
  };
  try {
    const r = await pack(file, out, {
      force,
      // beside this file in the sources and in the published bundle alike: packages/mcp/viewer
      viewer: fileURLToPath(new URL("../viewer/viewer.html", import.meta.url)),
      film: encoder() ? filmed : undefined,
    }).catch((e) => {
      throw e instanceof Failure ? e : new Failure(1, `klein pack: ${(e as Error).message}`);
    });
    for (const w of r.warnings) console.error(`warning: ${w}`);
    const mb = (r.bytes / 1e6).toFixed(1);
    console.log(
      `${out}: ${Object.keys(r.files).length} files, ${mb} MB, ${((performance.now() - began) / 1000).toFixed(1)} s`,
    );
  } finally {
    client?.close();
    rmSync(join(dirname(real), "klein-out", scratch), { recursive: true, force: true });
  }
}

/**
 * `klein export code`: a frame as React or HTML files, the same as klein_export writes, into a folder the person
 * names. It must not exist or be empty; the files are written beside it first and put in its place whole.
 */
async function exportCode(file: string, id: string, format: "react" | "html", out: string): Promise<void> {
  const doc = load(file);
  const node = doc.nodes.get(nodeIn(doc, id));
  if (node?.kind !== "frame" && node?.kind !== "instance")
    throw new Failure(1, `--node: bad-value: "${id}" is a ${node?.kind}; export a frame or an instance`);
  const dir = resolve(out);
  if (existsSync(dir) && readdirSync(dir).length)
    throw new Failure(1, `${out}: exists and is not empty; name a new or an empty folder`);
  const { files, warnings } = await codeFiles(doc, node.id, `${file}.assets`, format).catch((e) => {
    throw new Failure(1, (e as Error).message);
  });
  const part = join(dirname(dir), `.${basename(dir)}.${process.pid}.part`);
  try {
    for (const f of files) {
      mkdirSync(dirname(join(part, f.path)), { recursive: true });
      writeFileSync(join(part, f.path), f.bytes, { flag: "wx" });
    }
    if (existsSync(dir)) rmSync(dir, { recursive: true }); // empty, checked above
    renameSync(part, dir);
  } finally {
    rmSync(part, { recursive: true, force: true });
  }
  for (const w of warnings) console.error(`warning: ${w}`);
  console.log(`${out}: ${files.map((f) => f.path).join(", ")}`);
}

/**
 * `klein import figma`: a new document from a Figma link or key (Figma's REST API, the token from FIGMA_TOKEN) or
 * from a file the plugin exported. Never over an existing file; the images go in `<out>.assets` beside it.
 */
async function importFigma(source: string, out: string | undefined, nodes: string[]): Promise<void> {
  const local = /\.json$/i.test(source) && existsSync(source);
  let result: Awaited<ReturnType<typeof importFromApi>>;
  let target = out;
  const assetsFor = (o: string) => `${o}.assets`;
  try {
    if (local) {
      target ??= `${basename(source).replace(/(\.figma)?\.json$/i, "")}.klein`;
      if (existsSync(target)) throw new Failure(1, `${target}: exists; name a new file with -o`);
      result = importFromJson(readJson(source), { nodes, assetsDir: assetsFor(target) });
    } else {
      const link = figmaKey(source);
      const token = process.env.FIGMA_TOKEN;
      if (!token)
        throw new Failure(
          2,
          "klein import figma: set FIGMA_TOKEN to a Figma personal access token with the file_content:read scope (Figma: Settings, Security, Personal access tokens), or import the Klein plugin's export file",
        );
      target ??= `${link.key}.klein`;
      if (existsSync(target)) throw new Failure(1, `${target}: exists; name a new file with -o`);
      result = await importFromApi(link.key, {
        token,
        nodes: nodes.length ? nodes : link.nodes,
        assetsDir: assetsFor(target),
      });
    }
  } catch (e) {
    if (e instanceof Failure) throw e;
    // the client's and the translator's messages never hold the token (client.ts)
    throw new Failure(1, `klein import figma: ${(e as Error).message}`);
  }
  writeFileSync(target, serialize(result.doc), { flag: "wx" });
  for (const w of result.warnings) console.error(`warning: ${w}`);
  const pages = [...result.doc.nodes.values()].filter((n) => n.kind === "page").length;
  console.log(
    `${target}: ${result.doc.nodes.size} nodes on ${pages} page${pages === 1 ? "" : "s"}, ${result.images} image${result.images === 1 ? "" : "s"}, ${result.warnings.length} kind${result.warnings.length === 1 ? "" : "s"} of warning`,
  );
}

/** `klein export figma`: the document in Figma's file shape, for the plugin's "From Klein". */
async function exportFigma(file: string, node: string | undefined, out: string): Promise<void> {
  const doc = load(file);
  if (node) nodeIn(doc, node);
  const { file: figmaFile, warnings } = await exportToFigma(
    doc,
    `${file}.assets`,
    node as Id | undefined,
  ).catch((e: unknown) => {
    throw new Failure(1, `klein export figma: ${(e as Error).message}`);
  });
  writeFileSync(out, JSON.stringify(figmaFile), { flag: "wx" });
  for (const w of warnings) console.error(`warning: ${w}`);
  console.log(`${out}: for the Klein Figma plugin (From Klein)`);
}

/**
 * A front end's workspace root and persona, and its calls to the daemon, connected on the first call (when the
 * client has said who it is) and again after a failure. The workspace root is `--root`, else the folder it was
 * started in; MCP roots are not used (deprecated in 2026-07-28).
 */
function frontEnd(command: string, dir: string, as: string | undefined) {
  let root: string;
  let persona: Persona;
  try {
    root = checkRoot(dir);
    // read here only to list the persona's tools: the daemon reads it again and enforces it
    persona = personaOf(root, as);
  } catch (e) {
    throw new Failure(2, `klein ${command}: ${(e as Error).message}`);
  }
  // The daemon starts now, not inside the first tool call: a model takes longer to write that call than the
  // daemon takes to start. The connection still waits for the first call, which says who the client is.
  try {
    if (!readDiscovery(runtimeDir())) spawnDaemon();
  } catch {
    // a discovery file that cannot be trusted: the first call says so
  }
  let client: Promise<DaemonClient> | undefined;
  const session = randomBytes(16).toString("hex");
  // what the daemon says unasked: a job's progress, to whoever follows that job
  const following = new Set<(job: JobEvent) => void>();
  const onEvent = (event: unknown) => {
    const job = jobEvent(event);
    if (job) for (const fn of following) fn(job);
  };
  const call = async (tool: string, args: unknown, name: string, ask?: Ask, signal?: AbortSignal) => {
    // the client chose its name, and the daemon makes a person of the CLI's (actorOf): read as the daemon reads
    // it, a client that chose the CLI's is renamed and stays an agent
    const own = String(name ?? "client").slice(0, 64);
    client ??= connectDaemon({
      runtimeDir: runtimeDir(),
      version: pkg.version,
      name: own === CLI_NAME ? `${CLI_NAME} (an MCP client)` : own,
      roots: [root],
      ...(as === undefined ? {} : { as }),
      spawn: spawnDaemon,
      session,
      onEvent,
    });
    client.catch(() => {
      client = undefined; // try again on the next call
    });
    return (await client).call(tool, args, ask, signal);
  };
  const jobs = (fn: (job: JobEvent) => void) => {
    following.add(fn);
    return () => void following.delete(fn);
  };
  return { root, persona, call, jobs };
}

/** The stdio MCP server: a front end that forwards every tool call to the daemon, starting one if needed. */
async function mcp(dir: string, mode: Mode, as: string | undefined): Promise<void> {
  const { persona, call, jobs } = frontEnd("mcp", dir, as);
  process.stdin.on("close", () => process.exit(0)); // the client has gone
  // one catalog for every connection; read once, at start
  const skills = await loadSkills(SKILLS_DIR, { strict: true });
  // one server per connection, answering 2026-07-28 and the 2025 handshake alike
  serveStdio(() => createServer(call, pkg.version, mode, skills, persona, undefined, jobs), {
    onerror: (e) => console.error(`klein mcp: ${e.message}`),
  });
}

/**
 * `klein serve --http`: the same front end over Streamable HTTP. It is one daemon connection, so every client of
 * one server is one actor to the daemon, with the persona its token names.
 */
async function serve(
  dir: string,
  mode: Mode,
  as: string | undefined,
  o: {
    port?: string | undefined;
    listen?: string | undefined;
    cert?: string | undefined;
    key?: string | undefined;
  },
): Promise<void> {
  const port = Number(o.port ?? 0);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Failure(2, USAGE);
  if (o.listen !== undefined && (o.cert === undefined || o.key === undefined))
    throw new Failure(2, "klein serve: --listen needs TLS: give --cert and --key (PEM files)");
  if ((o.cert === undefined) !== (o.key === undefined))
    throw new Failure(2, "klein serve: --cert and --key go together (PEM files)");
  const { root, persona, call, jobs } = frontEnd("serve", dir, as);
  let tls: { cert: Buffer; key: Buffer } | undefined;
  try {
    if (o.cert !== undefined && o.key !== undefined)
      tls = { cert: readFileSync(o.cert), key: readFileSync(o.key) };
  } catch (e) {
    throw new Failure(2, `klein serve: ${(e as Error).message}`);
  }
  const token = randomBytes(32).toString("hex");
  const skills = await loadSkills(SKILLS_DIR, { strict: true });
  const store = new InMemoryTaskStore(); // a task outlives the request that started it
  const served = await serveHttp({
    factory: () => createServer(call, pkg.version, mode, skills, persona, store, jobs),
    token,
    port,
    ...(o.listen === undefined ? {} : { listen: o.listen }),
    ...(tls ? { tls } : {}),
  }).catch((e) => {
    throw new Failure(2, `klein serve: ${(e as Error).message}`);
  });
  let file: string;
  try {
    file = publishHttpToken(runtimeDir(), Number(new URL(served.url).port), token);
  } catch (e) {
    await served.close();
    throw new Failure(2, `klein serve: ${(e as Error).message}`);
  }
  // the token itself is never printed: terminals and their scrollback are logs
  console.log(`Klein MCP over Streamable HTTP, as ${persona.name}, workspace ${root}
url:   ${served.url}
token: ${file} (send it as Authorization: Bearer <token>; a new one each time this server starts)
For Claude Code (export is a shell builtin, so the token is in no process's arguments; Claude Code expands the
variable when it loads the config, so start it from the same shell):
  export KLEIN_TOKEN="$(cat ${file})"
  claude mcp add --transport http klein ${served.url} --header 'Authorization: Bearer \${KLEIN_TOKEN}'`);
  for (const signal of ["SIGTERM", "SIGINT"] as const)
    process.on(
      signal,
      () =>
        void served.close().then(() => {
          rmSync(file, { force: true });
          process.exit(0);
        }),
    );
}

/**
 * Compares two documents' pictures of one node (default: b's first page) and prints the changed boxes. Exit 1
 * means changed, as `diff` does, so a failure to compare is 2.
 */
async function diff(a: string, b: string, node: string | undefined, out: string | undefined) {
  let boxes: number[][];
  let target: Id;
  try {
    const [before, after] = [load(a), load(b)];
    const page = [...after.nodes.values()]
      .filter((n) => n.kind === "page")
      .sort((x, y) => (x.order < y.order ? -1 : 1))[0];
    target = node ? nodeIn(after, node) : (page?.id as Id);
    // shortcut: images are looked up beside b only; content-addressed, so a's are usually there too
    const r = await renderDiff(before, after, target, { assetsDir: `${b}.assets` });
    if (out) writeFileSync(out, r.png);
    boxes = r.boxes;
  } catch (e) {
    throw new Failure(2, e instanceof Failure ? e.message : `klein diff: ${(e as Error).message}`);
  }
  console.log(
    `${target}: ${boxes.length ? `${boxes.length} changed: ${boxes.map((x) => JSON.stringify(x)).join(" ")}` : "no change"}`,
  );
  if (boxes.length) process.exitCode = 1;
}

async function main(argv: string[]): Promise<void> {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      "dry-run": { type: "boolean" },
      name: { type: "string" },
      // repeatable for import figma; every other command takes the last
      node: { type: "string", multiple: true },
      out: { type: "string", short: "o" },
      scale: { type: "string" },
      scene: { type: "string" },
      codec: { type: "string" },
      format: { type: "string" },
      root: { type: "string" },
      tools: { type: "string" },
      as: { type: "string" },
      dir: { type: "string" },
      force: { type: "boolean" },
      http: { type: "boolean" },
      port: { type: "string" },
      listen: { type: "string" },
      cert: { type: "string" },
      key: { type: "string" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean" },
    },
  });
  if (values.help) return console.log(USAGE);
  const node = values.node?.at(-1);
  if (values.version) return console.log(pkg.version);
  const [command, file, txFile, ...rest] = positionals;
  const expected = {
    validate: 2,
    apply: 3,
    new: 2,
    render: 2,
    check: 2,
    open: 2,
    share: 2,
    mcp: 1,
    serve: 1,
    daemon: 1,
    doctor: 1,
    export: 3,
    import: 3,
    diff: 3,
    skill: 2,
    pack: 2,
  }[command ?? ""];
  if (positionals.length !== expected || rest.length) throw new Failure(2, USAGE);
  if (command === "skill") {
    if (file !== "install") throw new Failure(2, USAGE);
    let done: ReturnType<typeof installSkills>;
    try {
      done = installSkills(values.dir ?? join(homedir(), ".claude", "skills"), values.force ?? false);
    } catch (e) {
      throw new Failure(1, `klein skill install: ${(e as Error).message}`);
    }
    for (const { path, state } of done) console.log(`${state === "written" ? "wrote" : "unchanged"} ${path}`);
    return;
  }
  if (command === "daemon") return daemon();
  if (command === "mcp") {
    const mode = values.tools ?? "all";
    if (!Object.hasOwn(MODES, mode)) throw new Failure(2, USAGE);
    return mcp(values.root ?? process.cwd(), mode as Mode, values.as);
  }
  if (command === "serve") {
    const mode = values.tools ?? "all";
    if (!values.http || !Object.hasOwn(MODES, mode)) throw new Failure(2, USAGE);
    return serve(values.root ?? process.cwd(), mode as Mode, values.as, values);
  }
  if (command === "doctor") {
    const { text, code } = report(await doctor(systemProbes(encoder)));
    console.log(text);
    process.exitCode = code;
    return;
  }
  if (!file) throw new Failure(2, USAGE);
  if (command === "open") return open(file);
  if (command === "share") return share(file, values);
  if (command === "pack") {
    if (!values.out) throw new Failure(2, USAGE);
    return packFile(file, values.out, values.force ?? false);
  }
  if (command === "diff") return diff(file, txFile as string, node, values.out);
  if (command === "export" && file === "code") {
    if (!txFile || !node || !values.out || (values.format !== "react" && values.format !== "html"))
      throw new Failure(2, USAGE);
    return exportCode(txFile, node, values.format, values.out);
  }
  if (command === "import") {
    if (file !== "figma" || !txFile) throw new Failure(2, USAGE);
    return importFigma(txFile, values.out, values.node ?? []);
  }
  if (command === "export" && file === "figma") {
    if (!txFile || !values.out) throw new Failure(2, USAGE);
    return exportFigma(txFile, node, values.out);
  }
  if (command === "export") {
    if (file !== "video" || !txFile || !values.scene || !values.out) throw new Failure(2, USAGE);
    return exportVideo(txFile, {
      scene: values.scene,
      out: values.out,
      scale: values.scale,
      codec: values.codec,
    });
  }

  if (command === "validate") {
    load(file);
  } else if (command === "new") {
    const name = values.name ?? basename(file).replace(/\.klein$/, "");
    writeFileSync(file, serialize(emptyDoc(name)), { flag: "wx" }); // never over an existing file
  } else if (command === "render") {
    const format = values.out?.match(/\.(png|svg)$/)?.[1] as "png" | "svg" | undefined;
    const scale = Number(values.scale ?? 1);
    if (!node || !format || !(scale > 0 && scale <= 4)) throw new Failure(2, USAGE);
    const doc = load(file);
    const target = nodeIn(doc, node);
    const still = await renderStill(doc, target, { assetsDir: `${file}.assets`, format, scale }).catch(
      (e) => {
        throw new Failure(1, `klein render: ${(e as Error).message}`);
      },
    );
    writeFileSync(values.out as string, still);
  } else if (command === "check") {
    const doc = load(file);
    const targets = node
      ? [nodeIn(doc, node)]
      : [...doc.nodes.values()].filter((n) => n.kind === "page").map((n) => n.id);
    for (const target of targets)
      for (const issue of await check(doc, target, `${file}.assets`)) {
        console.log(`${issue.id}: ${issue.code}: ${issue.message}`);
        process.exitCode = 1;
      }
  } else {
    const tx = readJson(txFile as string) as Partial<Transaction> | null;
    if (!tx || !Array.isArray(tx.ops) || (tx.label !== undefined && typeof tx.label !== "string"))
      throw new Failure(1, `${txFile}: bad-value: expected {"label": string, "ops": [...]}`);
    const label = tx.label ?? "klein apply";
    const dryRun = values["dry-run"] ?? false;
    // the daemon is the only writer of a file it has open (architecture §7), so go through it if it is there
    // resolved once: the folder and the name must be those of the same file, also when `file` is a link
    const real = realpathSync(file);
    const live = await runningDaemon(real);
    if (live) {
      const args = { doc: basename(real), label, ops: tx.ops, dry_run: dryRun };
      const r = (await live.call("klein_apply", args).finally(() => live.close())) as
        | ToolResult
        | { problems: ToolProblem[] };
      if ("problems" in r) {
        console.log(JSON.stringify({ ok: false, problems: r.problems }));
        const where = (p: ToolProblem) => (p.op_index < 0 ? p.path : `ops[${p.op_index}].${p.path}`);
        throw new Failure(1, r.problems.map((p) => `${where(p)}: ${p.code}: ${p.message}`).join("\n"));
      }
      const { rev, applied, refs } = r.structured;
      console.log(JSON.stringify({ ok: true, rev, applied, refs }));
      return;
    }
    const session = openSession(load(real));
    const result = session.apply({ actor: { kind: "user", id: "cli" }, label, ops: tx.ops }, { dryRun });
    console.log(JSON.stringify(result));
    if (!result.ok) throw new Failure(1, problemsText(result.problems));
    if (result.applied) saveFile(real, serialize(session.doc)); // through a link, not over it
  }
}

try {
  await main(process.argv.slice(2));
} catch (e) {
  const usage = (e as { code?: unknown }).code?.toString().startsWith("ERR_PARSE_ARGS");
  console.error(
    e instanceof Failure ? e.message : `klein: ${(e as Error).message}${usage ? `\n${USAGE}` : ""}`,
  );
  process.exitCode = e instanceof Failure ? e.code : 2;
}
