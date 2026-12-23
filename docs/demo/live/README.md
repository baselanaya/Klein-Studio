# Live demo

`klein-live.mp4` is one real session of Claude Opus 5.5 designing in Klein Studio, filmed in real time and uncut:
6 minutes 4 seconds at 1920 × 1080 and 30 fps. The agent worked through the Klein Studio MCP tools alone (headless
Claude Code with every built-in tool removed, as in the benchmark), while the editor showed the same document.
The canvas follows the agent by itself, so nothing in the recording was moved by hand. The brief asked for a
landing page for Orvane, a fictional stargazing app, and a 5 second scene of its hero animating in. At the end,
the script opens that scene and plays it in the editor.

- `klein-live.gif`: 14 seconds of the session at real speed (from 4:10), where the feature section lands and the
  view zooms out to fit it. The README shows it.
- `poster.png`: the finished page, rendered from the agent's file by `klein render`.
- `transcript.md`: the brief, every tool call with its result shortened, and the agent's notes. The session cost
  $1.77 and made 26 tool calls.

This is the third take; each cost about $1.70 to $1.90. In the first, the agent built everything in two giant calls, so
the canvas stood still for minutes. The brief now asks for steady, moderate steps. The second take found an editor bug:
blocks on layers inside an instance did not play in the editor. The bug was fixed before this take.

To make it again (a paid run, capped at $2.50; `KLEIN_DEMO_BUDGET` changes the cap):

```bash
npm run build
node scripts/demo-live.ts          # node scripts/demo-live.ts --dry tests the filming with no model
```

It writes `klein-live.mp4`, `poster.png` and `transcript.md` here, and the raw take, the stream and the `.klein`
file to `$KLEIN_DEMO_DIR` (a new temp dir by default). The GIF is cut from the raw take by hand, at a moment you choose:

```bash
ffmpeg -ss 250 -t 14 -i raw.mp4 -vf "fps=30,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=192:stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle" klein-live.gif
```
