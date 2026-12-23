# M17 Launch Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a stranger can try it in a minute and an engineer can judge it in ten ([v1-product.md](v1-product.md) §10,
§13.5; acceptance is there and is not repeated here).

**Public steps.** Every step v1-product §10 marks **public** needs the owner's explicit OK each time, before it is
run: making the repository public, publishing to npm, the MCP Registry, the GitHub Marketplace, deploying the
portfolio route and posting the launch video. This plan builds and checks everything those steps need, locally and
in CI on the private repository, so that each public step is one command the owner approves. None of them is run
by an agent.

**Order.** The trademark search first (decision 10: its result is written down before any public step). Then the
one-file story (`code` manifest and `klein pack`), the largest piece and the only new feature. Then the release
artefacts, each built and checked but not published: the npm packages, `@klein/core` as a library, the registry
entry and the Claude Desktop bundle, the GitHub Action, the docs site and the demo route. Then the launch video
from brief 6, and the budgets table last, measured on the finished build.

**Architecture:**

- **The `code` manifest** is a prop on the document root: a list of `{ frame, target, options }` entries.
  `klein_export` with a code target adds or updates the frame's entry; `klein pack` reads it.
- **`klein pack file.klein -o dir`** writes a folder that needs no server: `index.html` (the editor bundle in a
  read-only Present mode, the document embedded), an MP4 per scene, the exported code per manifest entry, and
  `pack.json` with a hash per file.
- **Release artefacts** are built by scripts in `scripts/release/` and checked in CI; publishing is a separate,
  documented command per artefact in `docs/release.md`, for the owner to run.

## Global Constraints

- Everything in the M0 to M16 plans' Global Constraints still holds.
- No public step is run without the owner's OK given at that time. Building, packing and dry runs are not public.
- `tools/list` stays under 5,000 tokens in every mode and persona (4,987 with the preview at the start): the
  manifest needs no new argument.
- Fictional content only in the pack, the demo files, the docs and the launch video; before each public step the
  owner runs their own check for their details, kept outside the repository.
- Each task ends with `npm run check` passing, the e2e specs it touches passing, a Deviations entry and its box
  ticked.

## M17a: name and the one-file story

### Task 1: Trademark search

- [x] "Klein Studio" in Nice classes 9 and 42 (USPTO, EUIPO, WIPO Global Brand Database, UKIPO), plus the npm
  name, the GitHub organisation and likely domains. The result, with sources and date, in decisions.md row 5.

### Task 2: The `code` manifest and `klein pack`

- [ ] The manifest on the root, written by `klein_export`; `klein pack` as §13.5 says, with the launch-kit
  template given a manifest. Acceptance as §13.5: the pack opens from `file://` with no request outside the folder
  and plays the scene; MP4s match the export goldens; code folders equal `klein_export`'s; two packs give the same
  hashes except MP4 metadata; pack size and time in Deviations.

### Task 2b: Codegen fixes from the M16 benchmark

- [ ] Brief 1, run 3 of the M16 benchmark: the page frame is 3,506 px tall in Klein and 3,502 in Chrome, so every
  box below the drift is 4 px off, and icons swapped into an instance's slot are missing from the export. Find
  both causes with a fixture made from that run's file, fix them, and add the fixture to the box test.

## M17b: release artefacts, built and checked, not published

### Task 3: npm packages

- [ ] `klein-studio` packs with provenance settings, the per-platform `klein-encode` optional packages are built
  by a CI matrix, and `npm pack` plus a clean-directory install runs `klein open` and `klein doctor` (falling back
  to WebCodecs without the sidecar) on Linux in CI and on macOS and Windows runners. `@klein/core` packs with types
  and a README example that compiles in a fresh project.

### Task 4: Registry entry, Claude Desktop bundle and the GitHub Action

- [ ] `server.json` validates against the registry schema; a `.mcpb` bundle builds and validates; a composite
  GitHub Action renders changed `.klein` files and posts `klein diff` images on a pull request, tested on a
  fixture repository inside this one.

### Task 5: Docs site and demo route

- [ ] The docs (file format, every tool, resource and skill) generated from `docs/` into static pages with a link
  check; the demo route (editor bundle, in-tab session, WebCodecs export, fictional samples) built as a static
  folder that loads an editable sample in under 3 s and works offline after the first load (Playwright).

## M17c: proof

### Task 6: Launch video

- [ ] Made in Klein by an agent from brief 6, with sound: the transcript and the MP4 committed (from the M16
  benchmark's brief 6 runs if one is good enough, so no extra spend).

### Task 7: Budgets and acceptance

- [ ] Every architecture §11 budget measured on the finished build and reported in Deviations, met or not;
  `docs/release.md` lists each public step with its command, for the owner; the benchmark once (paid); tag
  `milestone-m17`.

## Deviations

Filled in as each task is built.
- **Task 1:** two first passes on 2026-12-23, written up in `docs/research/name-search-2026-12.md`. Klein Studio:
  medium risk (Calvin Klein's IR 1719911 in class 42, klein.studio in Valencia, FLUX.2 [klein]). Keyline, checked
  as an alternative: high risk (same-market products on keyline.dev and keyline.studio). The owner kept Klein
  Studio; decisions.md row 5 records it, with the checks left for an attorney.
