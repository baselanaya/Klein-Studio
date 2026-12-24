#!/usr/bin/env bash
# The agent benchmark (v1-product §4.3): one brief, one run, headless Claude Code sealed to Klein's MCP tools.
#
#   bench/runone.sh <brief 1-7> <run>       one run; prints the run folder
#   npm run bench                           all 7 briefs × 3 runs, then bench/score.ts --boxes on the lot (needs Chrome)
#   BRIEFS="1 3" RUNS="1" npm run bench     a subset
#
# A run costs real money (about $3 on Opus): the owner triggers it, and runs it on an idle machine. Build first
# (`npm run build`): the run starts the built server, packages/mcp/dist/cli.mjs.
#
# Each run gets a fresh, empty git folder OUTSIDE the repository, so the agent sees no project files:
#   $KLEIN_BENCH_DIR/brief<N>-run<K>     KLEIN_BENCH_DIR defaults to ${TMPDIR:-/tmp}/klein-bench/<stamp>
# holding the brief's fixtures (briefs 5 and 6 edit samples/run1-landing.klein as landing.klein; brief 6 has a
# 20 s music.wav made here by ffmpeg; brief 7 imports bench/fixtures/logo.svg), mcp.json, brief.txt,
# and after the run stream.jsonl, stderr.txt and meta.json (brief, run, exit, wall seconds).
#
# Sealing: `--tools ""` removes every built-in tool and --disallowedTools denies them by name as well (in the eval,
# --allowedTools alone let run 5 call Bash). bench/score.ts fails any run that still calls a non-Klein tool.
# Env: KLEIN_CLI (the server to start), KLEIN_BENCH_BUDGET (USD cap per run, default 8), KLEIN_BENCH_MODEL
# (default claude-opus-5-6, an exact id: the alias `opus` moved from claude-opus-5-5 to 5-6 between M17 and M18,
# and milestones compare only on one model), KLEIN_BENCH_DIR.
set -euo pipefail

brief=${1:?usage: runone.sh <brief 1-7> <run>}
run=${2:?usage: runone.sh <brief 1-7> <run>}
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
repo=$(dirname "$here")
cli=${KLEIN_CLI:-$repo/packages/mcp/dist/cli.mjs}
[ -f "$here/briefs/brief$brief.txt" ] || { echo "runone: no brief $brief" >&2; exit 2; }
[ -f "$cli" ] || { echo "runone: $cli is missing: run npm run build first" >&2; exit 2; }

base=${KLEIN_BENCH_DIR:-${TMPDIR:-/tmp}/klein-bench/$(date +%Y%m%d-%H%M%S)}
dir=$base/brief$brief-run$run
case "$(realpath -m "$dir")/" in "$repo"/*) echo "runone: $dir is inside the repository" >&2; exit 2 ;; esac
[ -e "$dir" ] && { echo "runone: $dir exists" >&2; exit 2; }
mkdir -p "$dir"
git -C "$dir" init -q

cp "$here/briefs/brief$brief.txt" "$dir/brief.txt"
case $brief in 5 | 6) cp "$repo/docs/evaluation/samples/run1-landing.klein" "$dir/landing.klein" ;; esac
# synthesized, so the track is the same every run and has no owner: a bass line and an arpeggio, 20 s
if [ "$brief" = 6 ]; then
  ffmpeg -v error -f lavfi -i "aevalsrc='0.25*sin(2*PI*110*pow(2,floor(mod(t/2,4))*5/12)*t)*exp(-3*mod(t,0.5))+0.12*sin(2*PI*330*pow(2,floor(mod(t*4,8))*2/12)*t)*exp(-8*mod(t,0.25))':s=44100:d=20" -ac 2 "$dir/music.wav"
fi
if [ "$brief" = 7 ]; then cp "$here/fixtures/logo.svg" "$dir/logo.svg"; fi
# The run's own daemon, and a stand-in browser that records the editor URL: a run never shares the person's
# daemon or opens tabs in their browser (brief 5 calls klein_open_in_editor).
mkdir -m 700 "$dir/.klein-run"
printf '#!/bin/sh\nprintf "%%s\\n" "$1" >> "%s/opened-urls"\n' "$dir" >"$dir/.klein-run/browser.sh"
chmod 700 "$dir/.klein-run/browser.sh"
q() { node -p 'JSON.stringify(process.argv[1])' "$1"; }
cat >"$dir/mcp.json" <<EOF
{ "mcpServers": { "klein": { "command": "node", "args": [$(q "$cli"), "mcp"],
  "env": { "KLEIN_RUNTIME_DIR": $(q "$dir/.klein-run"), "KLEIN_STATE_DIR": $(q "$dir/.klein-run/state"), "KLEIN_BROWSER": $(q "$dir/.klein-run/browser.sh") } } } }
EOF

# Every built-in tool Claude Code 2.1 has, denied by name on top of --tools "".
builtins=Agent,Task,Bash,BashOutput,KillShell,Monitor,TaskOutput,TaskStop,Read,Write,Edit,MultiEdit,Glob,Grep,LS
builtins+=,NotebookEdit,NotebookRead,WebFetch,WebSearch,TodoWrite,Skill,SlashCommand,ToolSearch,AskUserQuestion
builtins+=,EnterPlanMode,ExitPlanMode,EnterWorktree,ExitWorktree,LSP,SendMessage,ListMcpResourcesTool
builtins+=,ReadMcpResourceTool,CronCreate,CronDelete,CronList,Workflow

cd "$dir"
start=$(date +%s)
set +e
claude -p "$(cat brief.txt)" --model "${KLEIN_BENCH_MODEL:-claude-opus-5-6}" --mcp-config mcp.json --strict-mcp-config \
  --tools "" --allowedTools "mcp__klein__*" --disallowedTools "$builtins" --setting-sources project \
  --disable-slash-commands --no-session-persistence --max-turns 80 --max-budget-usd "${KLEIN_BENCH_BUDGET:-8}" \
  --output-format stream-json --verbose </dev/null >stream.jsonl 2>stderr.txt
code=$?
set -e
printf '{"brief":%s,"run":%s,"exit":%s,"wall_s":%s}\n' "$brief" "$run" "$code" "$(($(date +%s) - start))" >meta.json
echo "$dir"
