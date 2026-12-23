// The Action's step run as GitHub runs it, without GitHub: a repository made from fixtures/action-repo (base and
// pull request commits, pushed to a bare "origin"), a shallow clone of the pull request as actions/checkout leaves it,
// a fake event payload, and a local stand-in for the GitHub API that records the comment.
import { execFile, execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const fixture = resolve("fixtures/action-repo");
const script = resolve("action/klein-diff.ts");
// a name a shell or markdown would act on: if anything ran it, the file "pwned" would appear
const ODD = "design/new one; $(touch pwned) *b* [x](y) <i>.klein";

type Comment = { id: number; body: string; user: { type: string } };
let dir: string;
let server: Server;
let api: string;
const comments: Comment[] = [];
const writes: string[] = [];
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const IDENTITY = ["-c", "user.name=Test", "-c", "user.email=test@example.com"];

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "klein-action-"));
  server = createServer((req, res) => {
    let data = "";
    req.on("data", (c) => {
      data += c;
    });
    req.on("end", () => {
      const auth = req.headers.authorization === "Bearer test-token";
      if (!auth) return void res.writeHead(401).end("{}");
      if (req.method !== "GET") writes.push(`${req.method} ${req.url}`);
      if (req.method === "GET") return void res.end(JSON.stringify(comments));
      const { body } = JSON.parse(data) as { body: string };
      const patched = comments.find((c) => req.url?.endsWith(`/comments/${c.id}`));
      if (req.method === "PATCH" && patched) patched.body = body;
      else comments.push({ id: comments.length + 1, body, user: { type: "Bot" } });
      res.end("{}");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  api = `http://127.0.0.1:${address.port}`;

  // origin: main with the fixture's "before", then the pull request's commit with its "after"
  const origin = join(dir, "origin.git");
  const src = join(dir, "src");
  git(dir, "init", "-q", "--bare", "-b", "main", origin);
  git(dir, "init", "-q", "-b", "main", src);
  cpSync(join(fixture, "before"), src, { recursive: true });
  cpSync(resolve("fixtures/hello.klein"), join(src, "design/gone.klein"));
  git(src, "add", "-A");
  git(src, ...IDENTITY, "commit", "-q", "-m", "base");
  cpSync(join(fixture, "after"), src, { recursive: true });
  rmSync(join(src, "design/gone.klein"));
  cpSync(resolve("fixtures/hello.klein"), join(src, ODD));
  writeFileSync(join(src, "design/broken.klein"), "{}\n");
  git(src, "add", "-A");
  git(src, ...IDENTITY, "commit", "-q", "-m", "pull request");
  git(src, "push", "-q", origin, "main~1:refs/heads/main", "main:refs/heads/pr");
}, 30_000);

afterAll(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

/** One run of the step, as in action.yml, in a fresh shallow clone; `fork` makes the pull request come from a fork. */
async function run(name: string, fork = false) {
  const work = join(dir, name);
  const origin = join(dir, "origin.git");
  git(dir, "clone", "-q", "--depth=1", "-b", "pr", `file://${origin}`, work);
  const base = git(join(dir, "src"), "rev-parse", "main~1");
  const files = {
    event: join(dir, `${name}.json`),
    summary: join(dir, `${name}.md`),
    output: join(dir, `${name}.out`),
  };
  writeFileSync(
    files.event,
    JSON.stringify({
      pull_request: {
        number: 5,
        base: { sha: base, repo: { full_name: "octo/plans" } },
        head: { repo: { full_name: fork ? "someone/plans" : "octo/plans" } },
      },
    }),
  );
  for (const f of [files.summary, files.output]) writeFileSync(f, "");
  const out = join(dir, `${name}-images`);
  const r = await promisify(execFile)(process.execPath, [script], {
    cwd: work,
    env: {
      ...process.env,
      GITHUB_EVENT_PATH: files.event,
      GITHUB_REPOSITORY: "octo/plans",
      GITHUB_API_URL: api,
      GITHUB_SERVER_URL: "https://github.com",
      GITHUB_RUN_ID: "7",
      GITHUB_STEP_SUMMARY: files.summary,
      GITHUB_OUTPUT: files.output,
      KLEIN_CLI: resolve("packages/mcp/src/cli.ts"),
      KLEIN_DIFF_OUT: out,
      INPUT_TOKEN: "test-token",
    },
  }).then(
    (ok) => ({ code: 0, stdout: ok.stdout }),
    (e: { code: number; stdout: string }) => ({ code: e.code, stdout: e.stdout }),
  );
  return {
    ...r,
    work,
    out,
    summary: readFileSync(files.summary, "utf8"),
    output: readFileSync(files.output, "utf8"),
  };
}

const isPng = (f: string) => readFileSync(f).subarray(1, 4).toString() === "PNG";

describe.skipIf(process.platform === "win32")("the GitHub Action", () => {
  test("renders each changed file, pushes the images and posts one comment, then updates it", async () => {
    const first = await run("first");
    // design/broken.klein is not a document: the run fails, and says so, after showing the others
    expect(first.code).toBe(1);
    expect(first.stdout).toMatch(/::error::design\/broken\.klein: .+/);
    expect(first.output).toBe("images=true\n");
    // in git's order: broken (1), gone (2, deleted), the odd name (3, added), plans (4, modified)
    for (const f of ["2-before.png", "3-after.png", "4-diff.png"])
      expect(isPng(join(first.out, f))).toBe(true);
    expect(existsSync(join(first.out, "1-diff.png"))).toBe(false);

    const branch = git(join(dir, "origin.git"), "rev-parse", "refs/heads/klein-diff/pr-5");
    expect(git(join(dir, "origin.git"), "ls-tree", "--name-only", branch).split("\n")).toEqual([
      "2-before.png",
      "3-after.png",
      "4-diff.png",
    ]);
    expect(writes).toEqual(["POST /repos/octo/plans/issues/5/comments"]);
    const [posted] = comments;
    expect(posted?.body.startsWith("<!-- klein-diff -->")).toBe(true);
    expect(posted?.body).toBe(first.summary.trimEnd());
    for (const f of ["2-before.png", "3-after.png", "4-diff.png"])
      expect(posted?.body).toContain(`<img src="https://github.com/octo/plans/blob/${branch}/${f}?raw=true"`);
    expect(posted?.body).toContain("<b><code>design/plans.klein</code></b>: 2 changed areas");
    expect(posted?.body).toContain("<b><code>design/gone.klein</code></b>: deleted");
    expect(posted?.body).toContain(
      "<b><code>design/broken.klein</code></b>: not rendered: format&#58; bad-file&#58; not a Klein document",
    );
    // the odd name is shown as text: no tag, link, emphasis or command survives
    expect(posted?.body).toContain("design/new one&#59; &#36;&#40;touch pwned&#41; &#42;b&#42;");
    expect(posted?.body).not.toMatch(/<i>|\[x\]\(y\)|\*b\*/);
    expect(existsSync(join(first.work, "pwned"))).toBe(false);

    const second = await run("second");
    expect(second.code).toBe(1);
    expect(writes).toEqual([
      "POST /repos/octo/plans/issues/5/comments",
      "PATCH /repos/octo/plans/issues/comments/1",
    ]);
    expect(comments).toHaveLength(1);
    expect(comments[0]?.body).toBe(second.summary.trimEnd());
  }, 180_000);

  test("a fork's pull request: the summary and the images, and no push or API write", async () => {
    const before = git(join(dir, "origin.git"), "rev-parse", "refs/heads/klein-diff/pr-5");
    const count = writes.length;
    const r = await run("fork", true);
    expect(r.stdout).toContain("::notice::a fork's pull request");
    expect(writes).toHaveLength(count);
    expect(git(join(dir, "origin.git"), "rev-parse", "refs/heads/klein-diff/pr-5")).toBe(before);
    expect(r.summary).toContain("<b><code>design/plans.klein</code></b>: 2 changed areas");
    expect(r.summary).not.toContain("<img");
    expect(r.summary).toContain("artifact of [this run](https://github.com/octo/plans/actions/runs/7)");
    expect(isPng(join(r.out, "4-diff.png"))).toBe(true);
  }, 180_000);
});
