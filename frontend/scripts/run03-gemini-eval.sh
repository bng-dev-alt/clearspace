#!/usr/bin/env bash
# RUN 03 REAL Gemini evaluation on SYNTHETIC data: the RUN 02 preview stack (cs-run02-sb, loopback) + the app from the disposable copy
# _run02-preview/frontend on :3525 with the REAL key -> run03-gemini-guard.mjs (hard cap 40 calls / 0.50 USD, persistent ledger) -> Google.
# The key comes from GEMINI_ENV_FILE (an existing ClearSpace .env.local, owner approved reuse) straight into the app process environment
# (never argv, file, log or this terminal). Production is not involved.
#   CONFIRM_REAL_GEMINI=1 frontend/scripts/run03-gemini-eval.sh app        # guard + app with the real key (foreground; Ctrl-C stops both)
#   frontend/scripts/run03-gemini-eval.sh ask [C1,C2,...]                  # run the scenario battery (all, or the listed ones)
#   frontend/scripts/run03-gemini-eval.sh ledger                           # budget used so far
set -uo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
CLONE=$(cd "$HERE/../../_run02-preview/frontend" 2>/dev/null && pwd) || { echo "missing preview copy _run02-preview/frontend"; exit 2; }
RUNDIR=$(cd "$HERE/../.." && pwd)/RUN03_RELEASE
LEDGER=$RUNDIR/gemini-ledger.json; GUARD_PORT=55697
export COLLAB_STACK_DIR=${RUN02_STACK_DIR:-${TMPDIR:-/tmp}/cs-run02-sb} COLLAB_STACK_NAME=cs-run02-sb COLLAB_STACK_SOCK=/tmp/cs-run02-docker.sock PORT=3525
acc() { sed -n "s/^$1=//p" "$COLLAB_STACK_DIR/collab-accounts.env" | head -1; }
case "${1:-}" in
  app)
    [ "${CONFIRM_REAL_GEMINI:-}" = 1 ] || { echo "refusing: set CONFIRM_REAL_GEMINI=1 (real, billable Gemini calls within the guard budget)"; exit 2; }
    curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$PORT/login" && { echo "refusing: :$PORT is in use (stop the fake-Gemini preview first)"; exit 2; }
    KEY=$(sed -n 's/^GEMINI_API_KEY=//p' "${GEMINI_ENV_FILE:?set GEMINI_ENV_FILE to an existing ClearSpace .env.local}" | head -1 | tr -d '"\r')
    [ -n "$KEY" ] || { echo "refusing: no GEMINI_API_KEY in GEMINI_ENV_FILE"; exit 2; }
    node "$HERE/scripts/run03-gemini-guard.mjs" "$GUARD_PORT" "$LEDGER" "$RUNDIR/eval/calls" > "$RUNDIR/eval/guard.log" 2>&1 & GP=$!
    trap 'kill $GP 2>/dev/null' EXIT
    cd "$CLONE"
    GEMINI_API_KEY=$KEY GEMINI_BASE_URL=http://127.0.0.1:$GUARD_PORT GEMINI_MODEL=${GEMINI_MODEL:-gemini-3.6-flash} AI_SERVER_SECRET=$(acc AI_SERVER_SECRET) \
      AI_ALLOW_ALL_AUTHENTICATED=1 AI_RATE_PER_USER_PER_MINUTE=60 AI_DAILY_TOKEN_BUDGET_PER_USER=3000000 MEETING_PI_ENABLED=1 NEXT_PUBLIC_ENABLE_DEMO=1 \
      DEMO_VISITOR_EMAIL=demo@collab.test DEMO_VISITOR_PASSWORD=$(acc COLLAB_PASSWORD) SONIOX_API_KEY= bash scripts/collab-stack.sh app;;
  ask)
    eval "$(bash "$HERE/scripts/collab-stack.sh" env)"
    SB=$E2E_SUPABASE_URL ANON=$E2E_SUPABASE_ANON_KEY PW=$(acc COLLAB_PASSWORD) OUT=$RUNDIR/eval/responses.json ONLY=${2:-} node "$HERE/scripts/run03-gemini-eval.mjs"
    curl -s "http://127.0.0.1:$GUARD_PORT/__ledger"; echo;;
  ledger) python3 -c 'import json,sys;d=json.load(open(sys.argv[1]));d.pop("entries");print(d)' "$LEDGER";;
  *) echo "usage: $0 app|ask [C1,...]|ledger"; exit 2;;
esac
