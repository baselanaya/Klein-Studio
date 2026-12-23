# Klein Studio docs

Start with the [README](../README.md) for what Klein Studio is and how to run it. This page says where everything
else is.

## How it works

| Doc | What it covers |
|---|---|
| [architecture.md](architecture.md) | The platform decision, the packages and who may import whom, the document model, the renderer, `evaluate`, saving, export, security, budgets and testing |
| [mcp.md](mcp.md) | The MCP server: transports, every tool with its arguments and answers, safety and personas (§6), resources and prompts |
| [security/README.md](security/README.md) | Every limit an agent, a browser tab and a network client is held to, and the server over HTTP |
| [settings.md](settings.md) | The editor's settings file: accent and backdrop, shortcuts, panel layouts |
| [security/script-op.md](security/script-op.md) | The `script` op: what the sandbox allows, its limits, and what was tried against it |
| [release.md](release.md) | The npm packages: what each holds, how they are built and checked, and the owner's commands to publish them; deploying the docs site and the demo |
| [devices.md](devices.md) | Using bought 3D device models in place of Klein's own |
| [design-system.md](design-system.md) | The editor's design system: colour, type, space, motion and components. Its [preview page](design-system/preview.html) and [contrast table](design-system/contrast.md) are generated from `packages/tokens` |
| [../GLOSSARY.md](../GLOSSARY.md) | One meaning for each word: frame, transaction, still, scene, block and the rest |

The docs site (`npm run build:site`, `scripts/docs-site.ts`) is made from the README, the guides in this table and
the MCP server's own lists of tools, resources and skills. The project notes below (plans, audits, research,
decisions) are not on it: they stay here, and the site's links to them go to GitHub.

## Why it is built this way

| Doc | What it covers |
|---|---|
| [product.md](product.md) | Who Klein Studio is for, the feature list, and what is deliberately not built |
| [adr/](adr/) | The four decisions that are hard to reverse: a local web host, a flat node table with four ops, no CRDT library, an FFmpeg sidecar |
| [decisions.md](decisions.md) | The owner's product decisions and the results of the first technical spikes |
| [risks.md](risks.md) | The main risks and what is done about each |

## Checks on the finished work

| Doc | What it covers |
|---|---|
| [audit-2026-12.md](audit-2026-12.md) | The code and repository audit before launch: findings by severity, what was removed and moved |
| [evaluation/limits-2026-12.md](evaluation/limits-2026-12.md) | An agent used Klein Studio for five real jobs. What worked, what broke, with the [samples](evaluation/samples/) and [scripts](evaluation/scripts/) |
| [evaluation/contrast-m12.md](evaluation/contrast-m12.md) | Contrast findings on the evaluation samples |
| [design-review-2026-12.md](design-review-2026-12.md) | A review of the editor against its design system |
| [demo/](demo/README.md) | Screenshots and recordings, one session per milestone from M2 to M9 |

## Plans and history

The plans are kept as they were written, with a Deviations section in each that says what was built differently.
They are a record, so an old plan can describe something that has since changed.

| Doc | What it covers |
|---|---|
| [plans/v1-product.md](plans/v1-product.md) | The current plan: milestones M10 to M17 and their acceptance |
| [plans/](plans/) | One task-level plan per milestone, `m0-document-core.md` to `m16-customization.md`, and `design-pass-dark.md` |
| [roadmap.md](roadmap.md) | The first roadmap, M0 to M9. Its M10 (launch) was replaced by the v1 plan |
| [research.md](research.md) | The sources behind the decisions, cited in other docs as `[R-xx]` |
| [research/landscape-2026-12.md](research/landscape-2026-12.md) | Other tools in this category in December 2026 |
| [research/first-study.md](research/first-study.md) | The first study and draft plan, kept as written. Where it disagrees with the docs above, they win |
