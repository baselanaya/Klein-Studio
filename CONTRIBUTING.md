# Contributing

Thank you for helping. Small, focused pull requests are the easiest to review.

## Set up

You need Node 22.18 or later and Chrome. The video encoder also needs Rust, FFmpeg's development libraries and
libclang (the README's Development section).

```bash
npm ci
npm run check   # lint, type checks and unit tests: must pass before a pull request
npm run build
npm run e2e     # the Playwright suite, when you touch the editor or the daemon
```

## Rules

- Comments say why, not what. A known limit is marked `// shortcut: <the limit>, <when to upgrade>`.
- No `any` and no non-null assertions outside tests: Biome enforces both.
- Every dependency is pinned to an exact version. Add one only when a few lines of code cannot do the job.
- Commit messages follow Conventional Commits (`fix(editor): ...`, `docs: ...`).
- Fictional content only in fixtures, templates and docs.

## Where things are

The README's "Architecture in brief" maps the folders. [docs/README.md](docs/README.md) indexes every document, and
[docs/adr/](docs/adr) holds the decisions behind the design. To report a security problem, see
[SECURITY.md](SECURITY.md) instead of opening an issue.
