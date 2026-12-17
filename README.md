# Klein Studio

A design tool that agents can drive. A design is a `.klein` file in your repository: plain JSON, one node per
line, so it diffs and merges like code. Agents edit it through an MCP server with atomic, undoable transactions,
check their own work with lint and rendered stills, and never need an editor open. MIT licensed.

![A mobile settings screen designed through the MCP server](docs/demo/m2-settings.png)

The screen above was made by [`scripts/demo-m2.ts`](scripts/demo-m2.ts): a scripted agent session over MCP that
creates the file, applies the design in four batches, is told by the tools that a footnote overflows its frame,
fixes it, and renders the still.

Status: milestones M0 to M2 of the [roadmap](docs/roadmap.md) are done (document core, headless rendering,
daemon and MCP server). The editor comes next. Nothing is published to npm yet.

## Try it

Needs Node 22.18 or later.

```bash
npm ci
npm run check                 # lint, types, tests
npm run build                 # packages/mcp/dist/cli.mjs, the `klein` command

node packages/mcp/dist/cli.mjs new app.klein
node packages/mcp/dist/cli.mjs render fixtures/stills/card.klein --node main -o card.png
node scripts/demo-m2.ts       # the agent session that drew the picture above
```

| Command | What it does |
|---|---|
| `klein new <file>` | a new document with one page |
| `klein validate <file>` | checks a file against the format; lists every problem with its path |
| `klein apply <file> <tx.json> [--dry-run]` | applies one transaction of ops |
| `klein render <file> --node <id> -o out.png` | draws a page or a node to PNG or SVG, with no browser |
| `klein check <file> [--node <id>]` | lint: overflow, clipped text, overlapping text, missing fonts and assets |
| `klein mcp` | the MCP server, on stdio |
| `klein daemon` | the background process that owns open documents; `klein mcp` starts it |

## Connect an agent

The server speaks MCP over stdio and must be started **in your project folder**: that folder is the only place it
will read or write. Build first (`npm run build`), then point the client at the built file.

**Claude Code**, from the project folder:

```bash
claude mcp add klein -- node /absolute/path/to/Klein-Studio/packages/mcp/dist/cli.mjs mcp
```

or copy [`.mcp.json.example`](.mcp.json.example) to `.mcp.json` in the project and fix the path.

**Codex CLI**:

```bash
codex mcp add klein -- node /absolute/path/to/Klein-Studio/packages/mcp/dist/cli.mjs mcp
```

or in `~/.codex/config.toml`:

```toml
[mcp_servers.klein]
command = "node"
args = ["/absolute/path/to/Klein-Studio/packages/mcp/dist/cli.mjs", "mcp"]
```

Once the package is published, the command becomes `npx -y klein-studio@0.1 mcp` in each of these.

Then ask for something: *"Create design/settings.klein and design a mobile settings screen in it. Check your work
and show me a still."*

### The tools

| Tool | |
|---|---|
| `klein_list_documents`, `klein_create_document` | find and make `.klein` files |
| `klein_get_outline`, `klein_get_nodes`, `klein_find_nodes` | read the tree, paginated and bounded |
| `klein_get_schema` | properties, defaults and layout rules, generated from the same table that validates files |
| `klein_apply` | the only way to change a document: one atomic batch of `create`, `set`, `move`, `copy`, `delete`, with dry run, lint of what it touched and an optional still |
| `klein_check`, `klein_render_image` | measure and look |
| `klein_get_history`, `klein_revert` | undo your own steps without touching anyone else's later work, or return to a revision |
| `klein_import_asset` | register an image |

All twelve definitions together are under 5,000 tokens, and no answer exceeds 20,000. The design is in
[docs/mcp.md](docs/mcp.md).

## What an agent can and cannot touch

- Paths are resolved to real paths and must be inside the folder `klein mcp` was started in. A symlink that leaves
  it is refused. The home directory and `/` are refused as workspaces.
- Nothing is read or written through a name that starts with a dot (`.git`, `.claude`, `.env`, …).
- Tools write three things only: `.klein` documents, the `.assets` folder beside a document, and files in
  `klein-out/`. Imported assets must be real PNG, JPEG or WebP images, checked by their bytes.
- The daemon listens on loopback only. Its discovery file is private to your user (mode `0600` in a `0700`
  directory); a front end and the daemon prove to each other that they know its secret without sending it.
- A file changed by something else (a `git checkout`, another editor) is never overwritten: the daemon reloads
  it, and if it had an unsaved edit it writes that beside the file as `<name>.conflict.klein`.

## Layout of the repository

```
packages/core     the document: schema, ops, sessions and undo, layout, evaluate, lint. Pure TypeScript.
packages/render   resolved scene to pixels (CanvasKit) or SVG; bundled fonts
packages/host     Node: asset store, stills, path sandbox, workspace, daemon, the MCP tool table
packages/mcp      the `klein` CLI and MCP server (published as klein-studio)
packages/tokens   the design system's tokens
docs/             product, architecture, MCP design, roadmap, plans
fixtures/         documents, golden stills, evaluation questions
```

Words such as *frame*, *transaction* and *still* have one meaning each: see [GLOSSARY.md](GLOSSARY.md).
