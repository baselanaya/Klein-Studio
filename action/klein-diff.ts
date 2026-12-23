// The Action's one step (action.yml): render the pull request's changed .klein files, then show them in one PR
// comment and in the job summary. Every value from the pull request (file names, the event) is read here, from the
// event file and git, and passed to programs as arguments: none of it reaches a shell.
// Images: PNGs in $KLEIN_DIFF_OUT (action.yml uploads them as an artifact), and, when the token may write, an
// orphan commit on the branch klein-diff/pr-<number> that the comment's <img> tags point at by commit id.
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MARKER = "<!-- klein-diff -->";
/** More files than this are listed without pictures: a comment holds at most 65,536 characters. */
const MAX_FILES = 20;

const env = (name: string): string => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
};
const git = (args: string[], input?: string) =>
  execFileSync("git", args, { encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"] });
const gitBytes = (args: string[]) => execFileSync("git", args, { stdio: ["ignore", "pipe", "pipe"] });
/** Text from the pull request as inert HTML: markdown is parsed inside HTML tags too, so all punctuation is encoded. */
const html = (s: string) => s.replace(/[^\p{L}\p{N} ./-]/gu, (c) => `&#${c.codePointAt(0)};`);
/** Text for a workflow command (::error:: and the like): a file name with a line break must not start a new one. */
const command = (s: string) => s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");

type Pr = {
  number: number;
  base: { sha: string; repo: { full_name: string } };
  head: { repo: { full_name: string } | null };
};
type Change = { status: "A" | "M" | "D"; path: string };
type Shown = Change & { images: string[]; summary: string; error?: string };

/** The .klein files the merge would change: base against the checked-out merge commit. */
function changes(base: string): Change[] {
  const out = git(["diff", "-z", "--name-status", "--no-renames", base, "HEAD", "--", "*.klein"]).split("\0");
  const found: Change[] = [];
  for (let i = 0; i + 1 < out.length; i += 2) {
    const status = out[i];
    const path = out[i + 1];
    if ((status === "A" || status === "M" || status === "D") && path) found.push({ status, path });
  }
  return found;
}

/** The first page of a .klein file, the one `klein diff` compares by default. */
function firstPage(file: string): string {
  const doc = JSON.parse(readFileSync(file, "utf8")) as {
    nodes: { id: string; kind: string; order: string }[];
  };
  const page = doc.nodes.filter((n) => n.kind === "page").sort((a, b) => (a.order < b.order ? -1 : 1))[0];
  if (!page) throw new Error("it has no page");
  return page.id;
}

/** `path` as it was at `base`, with its assets folder, written under `dir`. */
function checkoutBase(base: string, path: string, dir: string): string {
  const file = join(dir, "before.klein");
  writeFileSync(file, gitBytes(["cat-file", "blob", `${base}:${path}`]));
  const assets = spawnSync("git", ["archive", "--format=tar", base, "--", `${path}.assets`]);
  if (assets.status === 0) {
    mkdirSync(`${file}.assets`);
    execFileSync(
      "tar",
      ["-x", "--strip-components", String(path.split("/").length), "-C", `${file}.assets`],
      {
        input: assets.stdout,
      },
    );
  }
  return file;
}

function klein(args: string[]): { status: number; out: string } {
  const r = spawnSync(process.execPath, [env("KLEIN_CLI"), ...args], { encoding: "utf8" });
  return { status: r.status ?? 2, out: `${r.stdout}${r.stderr}`.trim() };
}

/** The pictures of one changed file, written to `out` as <n>-diff.png, <n>-after.png or <n>-before.png. */
function show(base: string, c: Change, n: number, out: string): Shown {
  try {
    const tmp = mkdtempSync(join(tmpdir(), "klein-diff-"));
    if (c.status === "M") {
      const name = `${n}-diff.png`;
      const r = klein(["diff", checkoutBase(base, c.path, tmp), c.path, "-o", join(out, name)]);
      if (r.status > 1) throw new Error(r.out);
      const changed = r.out.match(/(\d+) changed/)?.[1];
      return {
        ...c,
        images: changed ? [name] : [],
        summary: changed ? `${changed} changed areas` : "no visible change",
      };
    }
    const [file, side] = c.status === "A" ? [c.path, "after"] : [checkoutBase(base, c.path, tmp), "before"];
    const name = `${n}-${side}.png`;
    const valid = klein(["validate", file]);
    if (valid.status !== 0) throw new Error(valid.out);
    const r = klein(["render", file, "--node", firstPage(file), "-o", join(out, name)]);
    if (r.status !== 0) throw new Error(r.out);
    return { ...c, images: [name], summary: c.status === "A" ? "added" : "deleted" };
  } catch (e) {
    return { ...c, images: [], summary: "not rendered", error: (e as Error).message.split("\n")[0] ?? "" };
  }
}

/** One orphan commit holding the images, force-pushed to klein-diff/pr-<n>; its id, or undefined if refused. */
function publishImages(out: string, names: string[], pr: number): string | undefined {
  const tree = git(
    ["mktree", "-z"],
    names.map((f) => `100644 blob ${git(["hash-object", "-w", join(out, f)]).trim()}\t${f}\0`).join(""),
  ).trim();
  const who = { GIT_AUTHOR_NAME: "klein-diff", GIT_AUTHOR_EMAIL: "klein-diff@users.noreply.github.com" };
  const commit = execFileSync("git", ["commit-tree", tree, "-m", `klein diff of #${pr}`], {
    encoding: "utf8",
    env: {
      ...process.env,
      ...who,
      GIT_COMMITTER_NAME: who.GIT_AUTHOR_NAME,
      GIT_COMMITTER_EMAIL: who.GIT_AUTHOR_EMAIL,
    },
  }).trim();
  const push = spawnSync("git", ["push", "--force", "origin", `${commit}:refs/heads/klein-diff/pr-${pr}`], {
    encoding: "utf8",
  });
  if (push.status === 0) return commit;
  console.log(
    `::warning::${command(`the images were not pushed (${push.stderr.trim()}); they are in the run's artifact`)}`,
  );
  return undefined;
}

function body(shown: Shown[], more: number, image: ((name: string) => string) | undefined, run: string) {
  const lines = [MARKER, "### Klein diff", ""];
  if (!shown.length) lines.push("No `.klein` file changed.");
  for (const s of shown) {
    lines.push(
      `<b><code>${html(s.path)}</code></b>: ${html(s.summary)}${s.error ? `: ${html(s.error)}` : ""}`,
      "",
    );
    if (image)
      for (const name of s.images)
        lines.push(`<img src="${image(name)}" alt="${html(`${s.path}: ${s.summary}`)}">`, "");
  }
  if (more) lines.push(`${more} more changed \`.klein\` files are not shown.`, "");
  if (shown.some((s) => s.images.length))
    lines.push(`The images are also in the \`klein-diff\` artifact of [this run](${run}).`);
  return lines.join("\n");
}

async function api(path: string, init: { method?: string; body?: string } = {}): Promise<unknown> {
  const res = await fetch(`${env("GITHUB_API_URL")}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${env("INPUT_TOKEN")}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
    },
  });
  if (!res.ok)
    throw new Error(`GitHub API ${init.method ?? "GET"} ${path}: ${res.status} ${await res.text()}`);
  return res.json();
}

/** Updates this Action's comment on the pull request, or posts it; never writes a "no change" comment first. */
async function comment(repo: string, pr: number, text: string, changed: boolean) {
  type Comment = { id: number; body?: string; user: { type: string } | null };
  let mine: Comment | undefined;
  for (let page = 1; !mine; page++) {
    const list = (await api(`/repos/${repo}/issues/${pr}/comments?per_page=100&page=${page}`)) as Comment[];
    mine = list.find((c) => c.user?.type === "Bot" && c.body?.startsWith(MARKER));
    if (list.length < 100) break;
  }
  if (mine)
    await api(`/repos/${repo}/issues/comments/${mine.id}`, {
      method: "PATCH",
      body: JSON.stringify({ body: text }),
    });
  else if (changed)
    await api(`/repos/${repo}/issues/${pr}/comments`, {
      method: "POST",
      body: JSON.stringify({ body: text }),
    });
}

async function main() {
  const event = JSON.parse(readFileSync(env("GITHUB_EVENT_PATH"), "utf8")) as { pull_request?: Pr };
  const pr = event.pull_request;
  if (!pr) throw new Error("klein-diff runs on pull_request events only");
  const base = pr.base.sha;
  if (!/^[0-9a-f]{40}$/.test(base)) throw new Error("the event's base commit is not a commit id");
  const repo = env("GITHUB_REPOSITORY");
  const run = `${env("GITHUB_SERVER_URL")}/${repo}/actions/runs/${env("GITHUB_RUN_ID")}`;
  // a fork's pull request gets a read-only token: no push, no comment, only the summary and the artifact
  const fork = pr.head.repo?.full_name !== pr.base.repo.full_name;

  if (spawnSync("git", ["cat-file", "-e", `${base}^{commit}`]).status !== 0)
    git(["fetch", "--no-tags", "--depth=1", "origin", base]);
  const all = changes(base);
  const out = env("KLEIN_DIFF_OUT");
  mkdirSync(out, { recursive: true });
  const shown = all.slice(0, MAX_FILES).map((c, i) => show(base, c, i + 1, out));
  const names = shown.flatMap((s) => s.images);
  writeFileSync(env("GITHUB_OUTPUT"), `images=${names.length > 0}\n`, { flag: "a" });

  const commit = !fork && names.length ? publishImages(out, names, pr.number) : undefined;
  const server = env("GITHUB_SERVER_URL");
  const image = commit ? (name: string) => `${server}/${repo}/blob/${commit}/${name}?raw=true` : undefined;
  const text = body(shown, all.length - shown.length, image, run);
  appendFileSync(env("GITHUB_STEP_SUMMARY"), `${text}\n`);
  if (fork)
    console.log(
      "::notice::a fork's pull request: the diff is in the job summary and the artifact, not a comment",
    );
  else await comment(repo, pr.number, text, all.length > 0);
  const failed = shown.filter((s) => s.error);
  for (const s of failed) console.log(`::error::${command(`${s.path}: ${s.error}`)}`);
  if (failed.length) process.exitCode = 1;
}

await main();
