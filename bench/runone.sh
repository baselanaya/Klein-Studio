#!/bin/bash
# usage: runone.sh N
S=<scratch>/klein-limits
cd $S/run$1
start=$(date +%s)
claude -p "$(cat brief.txt)" --model opus --mcp-config $S/mcp.json --strict-mcp-config --allowedTools "mcp__klein__*" --max-turns 80 --output-format stream-json --verbose > stream.jsonl 2> stderr.txt
echo "exit=$? wall=$(( $(date +%s) - start ))" > done.txt
