# M2 acceptance: a real Claude Code session (2026-12-17)

Claude Code 2.1.349, headless (`claude -p`), MCP config pointing at `packages/mcp/dist/cli.mjs mcp`,
`--strict-mcp-config --allowedTools "mcp__klein__*"` (no shell, no file tools), in an empty git folder.

**Prompt:** "Using only the Klein Studio MCP tools, design a polished mobile settings screen (iPhone size) in a new
file settings.klein in this folder. Check your work with klein_check and by rendering images, fix any issues you
find, and render the final screen to a PNG."

**Result:** 14 turns, 125 s, 13 tool calls, final still [m2-claude-code-settings.png](m2-claude-code-settings.png).

```
create_document > get_schema > apply > apply > get_outline > apply > check > render_image > render_image
  > apply > check > render_image
```

- One refused call: a batch used `$x` before creating it. Klein answered
  `unknown-node: no earlier op in this batch creates $x` with a hint, and the agent's next call succeeded.
- `klein_check` found nothing. Both fixes came from the agent looking at its own renders: the speaker icon had no
  sound waves and sat off-centre, and the status-bar battery rendered as a solid block.

Takeaway: stills are the agent's most useful check; lint catches structure, not visual sense.
