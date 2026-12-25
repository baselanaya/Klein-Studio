import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { request as httpsRequest } from "node:https";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { callTool, connectDaemon, openWorkspace } from "@klein/host";
import { selfSigned } from "../../host/test/tls.ts";
import pkg from "../package.json" with { type: "json" };

const cliPath = resolve("packages/mcp/src/cli.ts");
let dir: string;
let runtime: string;
let daemon: ChildProcess | undefined;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "klein-cli-"));
  runtime = mkdtempSync(join(tmpdir(), "klein-run-"));
  cpSync("fixtures", dir, { recursive: true });
});
afterEach(async () => {
  if (daemon && daemon.exitCode === null && daemon.signalCode === null) {
    daemon.kill(); // the one this test started
    await new Promise((done) => daemon?.once("exit", done));
  }
  daemon = undefined;
  // Windows releases a killed daemon's files a moment after it exits
  for (const d of [dir, runtime])
    rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});
// never the user's own runtime directory: a daemon of theirs must not be found
const env = () => ({
  ...process.env,
  KLEIN_RUNTIME_DIR: runtime,
  KLEIN_STATE_DIR: join(runtime, "state"),
  KLEIN_IDLE_MS: "60000",
});
const run = (args: string[]) =>
  spawnSync(process.execPath, [cliPath, ...args], { cwd: dir, encoding: "utf8", env: env() });
const read = (name: string) => readFileSync(join(dir, name), "utf8");
const write = (name: string, text: string) => writeFileSync(join(dir, name), text);
const noStack = (r: { stderr: string }) => expect(r.stderr).not.toMatch(/\n\s+at /);

test("validate ok and not ok", () => {
  const ok = run(["validate", "hello.klein"]);
  expect([ok.status, ok.stderr]).toEqual([0, ""]);
  const r = run(["validate", "bad-version.klein"]);
  expect(r.status).toBe(1);
  expect(r.stderr).toMatch(/^version: bad-file: /);
  noStack(r);
});

test("validate prints every problem with its path", () => {
  write(
    "x.klein",
    read("hello.klein")
      .replace('"w":390', '"w":-1')
      .replace('"parent":"n_home","order":"a1"', '"parent":"nope","order":"a1"'),
  );
  const r = run(["validate", "x.klein"]);
  expect(r.status).toBe(1);
  expect(r.stderr.trimEnd().split("\n")).toEqual([
    expect.stringMatching(/^nodes\[2\]\.props\.w: bad-value: /),
    expect.stringMatching(/^nodes\[4\]\.parent: bad-parent: /),
  ]);
});

test("not JSON and missing file", () => {
  write("x.klein", "{nope");
  const r = run(["validate", "x.klein"]);
  expect(r.status).toBe(1);
  expect(r.stderr).toMatch(/bad-file: not JSON/);
  noStack(r);
  const missing = run(["validate", "missing.klein"]);
  expect(missing.status).toBe(2);
  noStack(missing);
});

test("--help prints the usage and --version the version, both on stdout with exit 0", () => {
  for (const args of [["--help"], ["-h"], ["render", "--help"]]) {
    const r = run(args);
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/^usage:/);
    expect(r.stderr).toBe("");
  }
  const v = run(["--version"]);
  expect(v.status).toBe(0);
  expect(v.stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);
});

test("serve refuses a certificate without its key: it would serve plain HTTP unasked", () => {
  const r = run(["serve", "--http", "--cert", "cert.pem"]);
  expect(r.status).toBe(2);
  expect(r.stderr).toMatch(/--cert and --key/);
});

// one test each: a CLI start takes over a second on a Windows runner, and fourteen in one test passed its limit
test.each([
  [],
  ["frobnicate"],
  ["validate"],
  ["validate", "a", "b"],
  ["apply", "hello.klein"],
  ["validate", "hello.klein", "--nope"],
  ["export", "video", "hello.klein", "-o", "a.mp4"],
  ["export", "audio", "hello.klein", "--scene", "s", "-o", "a.mp4"],
  ["export", "video", "--scene", "s", "-o", "a.mp4"],
  ["export", "code", "hello.klein", "--node", "n_home", "-o", "out"],
  ["export", "code", "hello.klein", "--node", "n_home", "--format", "vue", "-o", "out"],
  ["export", "code", "hello.klein", "--format", "html", "-o", "out"],
  ["share"],
  ["share", "hello.klein", "other.klein", "--listen", "127.0.0.1"],
] as string[][])("usage errors exit 2: klein %s", (...args) => {
  const r = run(args);
  expect(r.status).toBe(2);
  expect(r.stderr).toMatch(/usage/i);
  noStack(r);
});

test("export video of something that is not a scene exits 1 with the reason, through a daemon it starts", async () => {
  const r = await new Promise<{ status: number | null; stderr: string }>((done) => {
    const child = spawn(
      process.execPath,
      [cliPath, "export", "video", "hello.klein", "--scene", "n_home", "-o", "a.mp4"],
      {
        cwd: dir,
        env: env(),
      },
    );
    let stderr = "";
    child.stderr.on("data", (d) => {
      stderr += d;
    });
    child.on("exit", (status) => done({ status, stderr }));
  });
  try {
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/bad-value: "n_home" is a frame, not a scene/);
    noStack(r);
  } finally {
    const { pid } = JSON.parse(readFileSync(join(runtime, "daemon.json"), "utf8"));
    process.kill(pid); // the daemon the command started, and only that one
  }
});

test("apply writes the file and the diff touches only new lines", () => {
  const before = read("hello.klein").split("\n");
  const r = run(["apply", "hello.klein", "tx-add-card.json"]);
  expect(r.status).toBe(0);
  expect(JSON.parse(r.stdout)).toMatchObject({
    ok: true,
    applied: true,
    rev: 1,
    refs: { $card: expect.stringMatching(/^n_/) },
  });
  const after = read("hello.klein").split("\n");
  expect(after.length).toBe(before.length + 2);
  for (const line of before) expect(after).toContain(line);
  expect(run(["validate", "hello.klein"]).status).toBe(0);
  expect(readdirSync(dir).filter((f) => f.endsWith(".tmp"))).toEqual([]);
});

const startDaemon = async () => {
  daemon = spawn(process.execPath, [cliPath, "daemon"], { cwd: dir, env: env(), stdio: "ignore" });
  for (let i = 0; i < 200 && !existsSync(join(runtime, "daemon.json")); i++)
    await new Promise((r) => setTimeout(r, 25));
};

test("apply on a link to a document edits the document it points at and makes no other file", async () => {
  mkdirSync(join(dir, "elsewhere"));
  renameSync(join(dir, "hello.klein"), join(dir, "elsewhere", "b.klein"));
  symlinkSync(join(dir, "elsewhere", "b.klein"), join(dir, "a.klein"));
  const before = read("elsewhere/b.klein").split("\n").length;
  for (const withDaemon of [false, true]) {
    if (withDaemon) await startDaemon();
    const r = run(["apply", "a.klein", "tx-add-card.json"]);
    expect([withDaemon, r.status, r.stderr]).toEqual([withDaemon, 0, ""]);
    expect(readdirSync(join(dir, "elsewhere"))).toEqual(["b.klein"]);
  }
  expect(read("elsewhere/b.klein").split("\n").length).toBe(before + 4);
  expect(read("a.klein")).toBe(read("elsewhere/b.klein")); // still the link
});

test("apply goes through a running daemon, so revisions keep counting", async () => {
  await startDaemon();
  const lines = read("hello.klein").split("\n").length;
  const first = run(["apply", "hello.klein", "tx-add-card.json"]);
  expect([first.status, first.stderr]).toEqual([0, ""]);
  expect(JSON.parse(first.stdout)).toMatchObject({ ok: true, applied: true, rev: 1 });
  // a second process sees the Session the first one changed: without the daemon this would be 1 again
  const dry = run(["apply", "hello.klein", "tx-add-card.json", "--dry-run"]);
  expect(JSON.parse(dry.stdout)).toMatchObject({ ok: true, applied: false, rev: 1 });
  const second = run(["apply", "hello.klein", "tx-add-card.json"]);
  expect(JSON.parse(second.stdout)).toMatchObject({
    ok: true,
    applied: true,
    rev: 2,
    refs: { $card: expect.stringMatching(/^n_/) },
  });
  expect(read("hello.klein").split("\n").length).toBe(lines + 4);
  expect(run(["validate", "hello.klein"]).status).toBe(0);

  write("tx.json", JSON.stringify({ ops: [{ op: "set", id: "$nope", props: {} }] }));
  const bad = run(["apply", "hello.klein", "tx.json"]);
  expect(bad.status).toBe(1);
  expect(bad.stderr).toMatch(/^ops\[0\]\.id: unknown-node: /);
  expect(JSON.parse(bad.stdout).ok).toBe(false);
  noStack(bad);
});

test("dry run does not write", () => {
  const before = read("hello.klein");
  const r = run(["apply", "hello.klein", "tx-add-card.json", "--dry-run"]);
  expect(r.status).toBe(0);
  expect(JSON.parse(r.stdout)).toMatchObject({ ok: true, applied: false });
  expect(read("hello.klein")).toBe(before);
});

test("a transaction with problems exits 1, lists them and writes nothing", () => {
  const before = read("hello.klein");
  write(
    "tx.json",
    JSON.stringify({
      label: "bad",
      ops: [
        { op: "set", id: "n_card", props: { x: 1 } },
        { op: "set", id: "$nope", props: {} },
        { op: "set", id: "n_card", props: { __proto__: null, constructor: 1 } },
      ],
    }).replace('"constructor"', '"__proto__":{"x":1},"constructor"'),
  );
  const r = run(["apply", "hello.klein", "tx.json"]);
  expect(r.status).toBe(1);
  expect(r.stderr.trimEnd().split("\n")).toEqual([
    expect.stringMatching(/^ops\[1\]\.id: unknown-node: /),
    expect.stringMatching(/^ops\[2\]\.props\.__proto__: unknown-prop: /),
    expect.stringMatching(/^ops\[2\]\.props\.constructor: unknown-prop: /),
  ]);
  expect(JSON.parse(r.stdout).ok).toBe(false);
  expect(read("hello.klein")).toBe(before);
  noStack(r);
});

test("a transaction file that is not a transaction exits 1", () => {
  for (const text of [
    "{nope",
    "[]",
    "null",
    '{"label":"x"}',
    '{"ops":{}}',
    '{"label":1,"ops":[]}',
    '{"ops":[null]}',
  ]) {
    write("tx.json", text);
    const r = run(["apply", "hello.klein", "tx.json"]);
    expect([text, r.status]).toEqual([text, 1]);
    expect(r.stderr).not.toBe("");
    noStack(r);
  }
  expect(run(["apply", "bad-version.klein", "tx-add-card.json"]).status).toBe(1);
  expect(run(["apply", "hello.klein", "missing.json"]).status).toBe(2);
});

test("new creates a valid file and does not overwrite", () => {
  expect(run(["new", "fresh.klein", "--name", "Fresh"]).status).toBe(0);
  expect(read("fresh.klein")).toContain('{"id":"doc","kind":"document","name":"Fresh"');
  expect(run(["validate", "fresh.klein"]).status).toBe(0);
  const again = run(["new", "fresh.klein"]);
  expect(again.status).toBe(2);
  expect(read("fresh.klein")).toContain('"name":"Fresh"');
  noStack(again);
  expect(run(["new", "My App.klein"]).status).toBe(0);
  expect(read("My App.klein")).toContain('"name":"My App"');
});

const exists = (name: string) => readdirSync(dir).includes(name);
const pngSize = (name: string) => {
  const b = readFileSync(join(dir, name));
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
};

test("render writes a PNG or an SVG of a node", () => {
  const r = run(["render", "hello.klein", "--node", "n_home", "-o", "out.png"]);
  expect([r.status, r.stderr, r.stdout]).toEqual([0, "", ""]);
  expect(pngSize("out.png")).toEqual([390, 844]);
  expect(run(["render", "hello.klein", "--node", "n_home", "-o", "x2.png", "--scale", "2"]).status).toBe(0);
  expect(pngSize("x2.png")).toEqual([780, 1688]);
  expect(run(["render", "hello.klein", "--node", "n_title", "--out", "title.svg"]).status).toBe(0);
  expect(read("title.svg")).toMatch(/^<svg .*<tspan[^>]*>Hello<\/tspan>/s);
  expect(run(["render", "stills/photo.klein", "--node", "main", "-o", "photo.svg"]).status).toBe(0);
  expect(read("photo.svg")).toContain("data:image/png;base64,"); // assets are found beside the file
});

test("render refuses what it cannot draw with one line and writes nothing", () => {
  write("big.klein", read("hello.klein").replace('"w":390', '"w":9000'));
  const cases: [string[], RegExp][] = [
    [["hello.klein", "--node", "nope"], /^--node: unknown-node: /],
    [["hello.klein", "--node", "doc"], /^klein render: cannot evaluate "doc"/],
    [["big.klein", "--node", "n_home", "--scale", "2"], /^klein render: the still would be 18000 x 1688/],
  ];
  for (const [args, message] of cases) {
    const r = run(["render", ...args, "-o", "no.png"]);
    expect([r.status, r.stdout], args.join(" ")).toEqual([1, ""]);
    expect(r.stderr).toMatch(message);
    expect(r.stderr.trimEnd().split("\n")).toHaveLength(1);
    noStack(r);
  }
  run(["new", "empty.klein"]);
  expect(run(["render", "empty.klein", "--node", "p1", "-o", "no.png"]).stderr).toMatch(/nothing to draw/);
  expect(exists("no.png")).toBe(false);
  for (const args of [
    ["render", "hello.klein", "-o", "no.png"],
    ["render", "hello.klein", "--node", "n_home"],
    ["render", "hello.klein", "--node", "n_home", "-o", "no.gif"],
    ["render", "hello.klein", "--node", "n_home", "-o", "no.png", "--scale", "0"],
    ["render", "hello.klein", "--node", "n_home", "-o", "no.png", "--scale", "big"],
  ])
    expect(run(args).status, args.join(" ")).toBe(2);
  expect(exists("no.png")).toBe(false);
});

test("diff exits 0 when the pictures are the same, 1 when they differ, 2 when it cannot compare", () => {
  const same = run(["diff", "hello.klein", "hello.klein", "-o", "same.png"]);
  expect([same.status, same.stderr]).toEqual([0, ""]);
  expect(same.stdout).toMatch(/^p1: no change/);
  write(
    "red.klein",
    read("hello.klein").replace(
      '"a1","props":{}',
      '"a1","props":{"fills":[{"kind":"solid","color":"#FF0000"}]}',
    ),
  );
  const r = run(["diff", "hello.klein", "red.klein", "-o", "diff.png", "--node", "n_home"]);
  expect([r.status, r.stderr]).toEqual([1, ""]);
  expect(r.stdout).toMatch(/^n_home: 1 changed: \[\d+,\d+,\d+,\d+\]\n$/);
  const [w, h] = pngSize("diff.png") as [number, number];
  expect(w).toBeGreaterThan(h); // before, after and the heat map in a row
  expect(run(["diff", "hello.klein", "red.klein"]).status).toBe(1); // -o is optional
  for (const args of [
    ["diff", "hello.klein"],
    ["diff", "hello.klein", "missing.klein"],
    ["diff", "hello.klein", "bad-version.klein"],
    ["diff", "hello.klein", "red.klein", "--node", "nope"],
  ]) {
    const e = run(args);
    expect(e.status, args.join(" ")).toBe(2);
    noStack(e);
  }
});

test("check reports a text node that overflows its parent", () => {
  const r = run(["check", "overflow.klein"]);
  expect(r.status).toBe(1);
  expect(r.stdout.trimEnd().split("\n")).toEqual([
    expect.stringMatching(/^n_title: overflow: reaches \d+(\.\d)?px outside its frame "Home"$/),
  ]);
  expect(r.stderr).toBe("");
  expect(run(["check", "overflow.klein", "--node", "n_title"]).status).toBe(0); // alone, it has no frame to overflow
  // card.klein's "per month" is #747B88 on white, 4.26:1: a real AA failure, found by the M12 contrast check
  const card = run(["check", "stills/card.klein"]);
  expect([card.status, card.stderr]).toEqual([1, ""]);
  expect(card.stdout.trimEnd().split("\n")).toEqual([
    "pro_per: contrast: text #747B88 on #FFFFFF is 4.26:1; text needs 4.5:1 (WCAG AA)",
    "free_per: contrast: text #747B88 on #FFFFFF is 4.26:1; text needs 4.5:1 (WCAG AA)",
  ]);
  const unknown = run(["check", "hello.klein", "--node", "nope"]);
  expect(unknown.status).toBe(1);
  expect(unknown.stderr).toMatch(/^--node: unknown-node: /);
});

test("export code writes the same files as klein_export, into a new folder only", async () => {
  const workspace = openWorkspace({ journalDir: join(runtime, "journal") });
  mkdirSync(join(dir, ".git"));
  for (const format of ["react", "html"]) {
    const r = run([
      "export",
      "code",
      "settings-system.klein",
      "--node",
      "n_6lxnp4",
      "--format",
      format,
      "-o",
      format,
    ]);
    expect([r.status, r.stderr]).toEqual([0, ""]);
    const tool = await callTool(
      // roots are real paths, as checkRoot makes them (macOS temp folders sit behind a /var link)
      { actor: { kind: "user", id: "t" }, roots: [realpathSync(dir)], workspace },
      "klein_export",
      { doc: "settings-system.klein", target: "n_6lxnp4", format, save_as: `tool-${format}` },
    );
    if ("problems" in tool) throw new Error(JSON.stringify(tool.problems));
    const files = tool.structured.files as string[];
    // klein_export names files with "/" on every system; readdirSync uses the system's separator
    const written = readdirSync(join(dir, format), { recursive: true }).map((f) =>
      String(f).split(sep).join("/"),
    );
    expect(written.filter((f) => f.includes("."))).toEqual(expect.arrayContaining(files));
    for (const f of files)
      expect(read(join(format, f)), f).toBe(read(join("klein-out", `tool-${format}`, f)));
  }
  // never into a folder that holds something, nor anything but a frame
  const again = run([
    "export",
    "code",
    "settings-system.klein",
    "--node",
    "n_6lxnp4",
    "--format",
    "html",
    "-o",
    "html",
  ]);
  expect([again.status, again.stderr]).toEqual([
    1,
    "html: exists and is not empty; name a new or an empty folder\n",
  ]);
  const page = run(["export", "code", "hello.klein", "--node", "p1", "--format", "html", "-o", "x"]);
  expect(page.status).toBe(1);
  expect(page.stderr).toMatch(/^--node: bad-value: /);
  expect(exists("x")).toBe(false);
  expect(readdirSync(dir).filter((f) => f.endsWith(".part"))).toEqual([]);
});

test("import figma: a plugin export without a token; a link without FIGMA_TOKEN says where to make one", () => {
  const r = run(["import", "figma", "figma/components.json", "-o", "c.klein"]);
  expect([r.status, r.stdout]).toEqual([0, "c.klein: 15 nodes on 1 page, 0 images, 2 kinds of warning\n"]);
  expect(r.stderr).toMatch(/^warning: font "Inter" is not bundled/);
  expect(run(["check", "c.klein"]).status).toBe(0);
  // never over an existing file
  expect(run(["import", "figma", "figma/components.json", "-o", "c.klein"]).status).toBe(1);
  const rest: NodeJS.ProcessEnv = { ...env() };
  delete rest.FIGMA_TOKEN;
  const noToken = spawnSync(
    process.execPath,
    [cliPath, "import", "figma", "https://www.figma.com/design/AbCdEf123456/x"],
    {
      cwd: dir,
      encoding: "utf8",
      env: rest,
    },
  );
  expect(noToken.status).toBe(2);
  expect(noToken.stderr).toMatch(/FIGMA_TOKEN.*file_content:read/);
  expect(existsSync(join(dir, "AbCdEf123456.klein"))).toBe(false);
  noStack(noToken);
});

test("export figma: the document in Figma's file shape, which import figma reads back", () => {
  const r = run(["export", "figma", "tidewell-landing.klein", "-o", "t.json"]);
  expect(r.status).toBe(0);
  const out = JSON.parse(read("t.json"));
  expect(out).toMatchObject({ generator: "klein", document: { type: "DOCUMENT" } });
  const back = run(["import", "figma", "t.json", "-o", "back.klein"]);
  expect(back.status).toBe(0);
});

test("share: a flag it lacks or a file it cannot read is a usage error that names it, before any daemon starts", () => {
  const tls = ["--cert", "cert.pem", "--key", "key.pem"];
  write("cert.pem", "");
  write("key.pem", "");
  for (const [args, said] of [
    [["share", "hello.klein", ...tls], /give --listen/],
    [["share", "hello.klein", "--listen", "127.0.0.1"], /over TLS only: give --cert and --key/],
    [["share", "hello.klein", "--listen", "127.0.0.1", "--cert", "cert.pem"], /give --cert and --key/],
    [["share", "hello.klein", "--listen", "127.0.0.1", ...tls, "--port", "8o"], /--port is a whole number/],
    [
      ["share", "hello.klein", "--listen", "127.0.0.1", ...tls, "--port", "65536"],
      /--port is a whole number/,
    ],
    [
      ["share", "hello.klein", "--listen", "127.0.0.1", "--cert", "nope.pem", "--key", "key.pem"],
      /--cert nope\.pem: /,
    ],
    [
      ["share", "hello.klein", "--listen", "127.0.0.1", "--cert", "cert.pem", "--key", "nope.pem"],
      /--key nope\.pem: /,
    ],
  ] as const) {
    const r = run([...args]);
    expect([args, r.status]).toEqual([args, 2]);
    expect(r.stderr).toMatch(said);
    noStack(r);
  }
  expect(existsSync(join(runtime, "daemon.json"))).toBe(false);
});

const pem = selfSigned();
describe.skipIf(!pem)("klein share (M20)", () => {
  const tls = ["--cert", "cert.pem", "--key", "key.pem"];
  const running: ChildProcess[] = [];
  beforeEach(() => {
    write("cert.pem", pem?.cert ?? "");
    write("key.pem", pem?.key ?? "");
  });
  // each is gone before the folders are removed: Windows keeps a folder a live process works in
  afterEach(async () => {
    for (const child of running.splice(0))
      if (child.exitCode === null && child.signalCode === null) {
        child.kill();
        await new Promise((done) => child.once("exit", done));
      }
    const pid = pidOf();
    if (pid !== undefined && alive(pid)) {
      process.kill(pid); // the daemon of this test's runtime directory, and only that one
      await until(() => !alive(pid));
    }
  });
  /** What Ctrl-C ends the command with. Windows has no signals: a test there ends it outright, which ends the share too. */
  const CTRL_C = process.platform === "win32" ? null : 0;
  const pidOf = (): number | undefined =>
    existsSync(join(runtime, "daemon.json"))
      ? JSON.parse(readFileSync(join(runtime, "daemon.json"), "utf8")).pid
      : undefined;
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  const until = async (ok: () => boolean | Promise<boolean>) => {
    for (const end = Date.now() + 5000; !(await ok()); await new Promise((r) => setTimeout(r, 25)))
      if (Date.now() > end) throw new Error("not within 5 seconds");
  };
  /** `klein share hello.klein`, running: what it has said, its link once it is printed, and its exit code. */
  const sharing = (args: string[], more: Record<string, string> = {}) => {
    const child = spawn(process.execPath, [cliPath, "share", "hello.klein", ...tls, ...args], {
      cwd: dir,
      env: { ...env(), ...more },
    });
    running.push(child);
    const said = { out: "", err: "" };
    child.stderr.on("data", (d) => {
      said.err += d;
    });
    const exited = new Promise<number | null>((done) => child.on("exit", done));
    const link = new Promise<string>((done, fail) => {
      child.stdout.on("data", (d) => {
        said.out += d;
        if (said.out.includes("Ctrl-C")) done(/https:\/\/\S+/.exec(said.out)?.[0] ?? "");
      });
      child.on("exit", () => fail(new Error(`klein share ended: ${said.err}`)));
    });
    return { child, said, link, exited };
  };
  /** A GET at the guest listener, trusting the certificate the share serves: the status. */
  const visit = (url: string) =>
    new Promise<number>((done, fail) => {
      httpsRequest(url, { ca: pem?.cert }, (res) => {
        res.resume();
        done(res.statusCode ?? 0);
      })
        .on("error", fail)
        .end();
    });
  const refused = (url: string) =>
    visit(url).then(
      () => false,
      (e) => e.code === "ECONNREFUSED",
    );

  test("prints the link and no other secret, keeps the daemon while it runs, and at Ctrl-C stops sharing", async () => {
    const before = read("hello.klein");
    const s = sharing(["--listen", "127.0.0.1", "--name", "Sam"], { KLEIN_IDLE_MS: "400" });
    const link = await s.link;
    expect(link).toMatch(/^https:\/\/127\.0\.0\.1:\d+\/join\?invite=[0-9a-f]{64}$/);
    const copy = /^Kept a copy of hello\.klein as it is now: (.+)$/m.exec(s.said.out)?.[1] ?? "";
    expect(s.said).toEqual({
      out: `Sharing hello.klein with Sam. Send them this link: it works once, for 15 minutes.\n\n  ${link}\n\nKept a copy of hello.klein as it is now: ${copy}\nCtrl-C stops sharing and signs Sam out.\n`,
      err: "",
    });
    // beside the history logs, out of the guest's reach and out of the project, and still as it was after edits
    expect([dirname(copy), basename(copy)]).toEqual([
      join(runtime, "state", "journal", "shared"),
      expect.stringMatching(/^hello\.[0-9TZ-]+\.klein$/),
    ]);
    write("hello.klein", before.replace("Card", "Edited"));
    expect(readFileSync(copy, "utf8")).toBe(before);
    expect(await visit(link)).toBe(200);
    expect(await visit(link)).toBe(401);
    const pid = pidOf() ?? 0;
    await new Promise((r) => setTimeout(r, 1200)); // three times the daemon's idle time: the share's call keeps it
    expect(alive(pid)).toBe(true);
    s.child.kill("SIGINT");
    expect(await s.exited).toBe(CTRL_C);
    await until(() => refused(link));
    await until(() => !alive(pid)); // with nothing left to serve, the daemon goes when idle
  });

  // a heap snapshot is asked for with a signal, which Windows does not have
  test.skipIf(process.platform === "win32")(
    "while it shares, the daemon keeps the invite's hash and not the invite",
    async () => {
      const heap = mkdtempSync(join(tmpdir(), "klein-heap-"));
      try {
        const s = sharing(["--listen", "127.0.0.1"], {
          NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --heapsnapshot-signal=SIGUSR2 --diagnostic-dir=${heap}`,
        });
        const link = await s.link;
        const token = new URL(link).searchParams.get("invite") ?? "";
        process.kill(pidOf() ?? 0, "SIGUSR2");
        await until(() => readdirSync(heap).some((f) => f.endsWith(".heapsnapshot")));
        await visit(new URL("/", link).href); // answered once the snapshot is written: it holds the daemon's thread
        const name = readdirSync(heap).find((f) => f.endsWith(".heapsnapshot")) ?? "";
        const snapshot = readFileSync(join(heap, name), "latin1");
        expect(snapshot).toContain(createHash("sha256").update(token).digest("hex"));
        expect(snapshot.includes(token)).toBe(false);
      } finally {
        rmSync(heap, { recursive: true, force: true });
      }
    },
  );

  test("a share that cannot keep its copy of the document does not start, and leaves no listener", async () => {
    const journal = join(runtime, "state", "journal");
    mkdirSync(journal, { recursive: true, mode: 0o700 });
    writeFileSync(join(journal, "shared"), "not a folder");
    const c = run(["share", "hello.klein", ...tls, "--listen", "127.0.0.1"]);
    expect(c.status).toBe(2);
    expect(c.stderr).toMatch(/^klein share: cannot keep a copy of hello\.klein to share it: /);
    noStack(c);
    rmSync(join(journal, "shared"));
    // at another address: refused if the first had kept its listener
    expect(new URL(await sharing(["--listen", "localhost"]).link).hostname).toBe("localhost");
  });

  test("a second share at the same address uses the same listener; one at another address is refused", async () => {
    const a = sharing(["--listen", "127.0.0.1", "--name", "Ana"]);
    const { port } = new URL(await a.link);
    const b = sharing(["--listen", "127.0.0.1", "--name", "Bo"]);
    expect(new URL(await b.link).port).toBe(port);
    const c = run(["share", "hello.klein", ...tls, "--listen", "localhost"]);
    expect(c.status).toBe(2);
    expect(c.stderr).toContain(
      `klein share: Klein already shares at https://127.0.0.1:${port}: share at that address`,
    );
    noStack(c);
    a.child.kill("SIGINT");
    expect(await a.exited).toBe(CTRL_C);
    expect(await visit(await b.link)).toBe(200); // the listener stays while a share holds it
    b.child.kill("SIGINT");
    expect(await b.exited).toBe(CTRL_C);
  });

  test("when the daemon goes, so does the share, and the command says so", async () => {
    const s = sharing(["--listen", "127.0.0.1"]);
    const link = await s.link;
    process.kill(pidOf() ?? 0);
    expect(await s.exited).toBe(2);
    expect(s.said.err).toBe("klein share: the Klein daemon stopped, and sharing with it\n");
    // the command hears the daemon's connection close before the daemon has shut the guest's listener
    await until(() => refused(link));
  });

  test("the daemon lets a guest in only for the CLI's own connection: never for an agent's", async () => {
    await startDaemon();
    const agent = await connectDaemon({
      runtimeDir: runtime,
      version: pkg.version,
      name: "claude-code",
      roots: [realpathSync(dir)],
      spawn() {},
    });
    try {
      const ask = {
        doc: "hello.klein",
        listen: "127.0.0.1",
        port: 0,
        cert: pem?.cert,
        key: pem?.key,
        name: "",
      };
      await expect(agent.call("share", ask)).rejects.toMatchObject({ code: "not-allowed" });
    } finally {
      agent.close();
    }
  });
});
