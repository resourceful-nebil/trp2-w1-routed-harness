#!/bin/bash
# Run one configuration (A, B or Best) through Harbor on every id in HELDOUT.md, one job per task,
# all tasks in parallel. Usage, from the repo root (Git Bash or WSL):
#   bash scripts/run_config.sh A|B|Best
# Keys come from an env file outside the repo (KEYS_FILE, default ~/.trp2.env):
#   GEMINI_API_KEY=...   OPENROUTER_API_KEY=...
set -uo pipefail
CONFIG="${1:?A|B|Best}"
PI_VERSION="1.8.0"
KEYS_FILE="${KEYS_FILE:-$HOME/.trp2.env}"
set -a; . "$KEYS_FILE"; set +a
export PYTHONIOENCODING=utf-8

case "$CONFIG" in
  A)    AGENT=(-a pi -m google/gemini-2.5-flash) ;;
  B)    AGENT=(-a pi -m openrouter/nvidia/nemotron-3.5-lightning:free) ;;
  Best) export PYTHONPATH="$PWD/harbor"
        AGENT=(-a routed_pi:RoutedPi -m router/auto --skip-credential-checks
               --ae "ROUTER_TRACE_DIR=/logs/agent/router" --ae "ROUTER_ENGINE=${ROUTER_ENGINE:-rules}") ;;
  *) echo "unknown config $CONFIG"; exit 1 ;;
esac

mkdir -p "jobs/$CONFIG" logs
IDS="${ONLY_IDS:-$(grep -oE '^- [a-zA-Z0-9_.-]+' HELDOUT.md | sed 's/^- //')}"
for id in $IDS; do
  harbor run -t "swe-rebench/$id" -o "jobs/$CONFIG" --job-name "$CONFIG-$id" --ak "version=$PI_VERSION" \
    --ae "GEMINI_API_KEY=$GEMINI_API_KEY" --ae "OPENROUTER_API_KEY=$OPENROUTER_API_KEY" \
    "${AGENT[@]}" > "logs/$CONFIG-$id.log" 2>&1 &
done
wait
echo "done $CONFIG"
