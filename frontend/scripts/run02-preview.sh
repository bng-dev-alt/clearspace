#!/usr/bin/env bash
# RUN 02 local preview: own isolated Supabase stack cs-run02-sb (ports 55690-55699, loopback only, via collab-stack.sh and its guards),
# synthetic RUN 02 data (scripts/run02-seed.mjs), the FAKE Gemini (e2e/support/fake-gemini.mjs, 127.0.0.1:55696 -- no paid AI call),
# no Soniox key (transcription off), public demo ON with the local demo visitor. Never hosted, never production.
#   frontend/scripts/run02-preview.sh up      # stack + migrations + seeds
#   frontend/scripts/run02-preview.sh app     # fake Gemini + app on http://127.0.0.1:3525 (presentation account: /?login=auto as alice)
#   frontend/scripts/run02-preview.sh down    # stop app + fake Gemini + stack (supabase stop WITHOUT --no-backup: data kept)
# One-time: $STACK_DIR/supabase/config.toml = a copy of another ClearSpace stack config with ports 5569x, project_id cs-run02-sb, site 3525.
set -euo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
export COLLAB_STACK_DIR=${RUN02_STACK_DIR:-${TMPDIR:-/tmp}/cs-run02-sb} COLLAB_STACK_NAME=cs-run02-sb COLLAB_STACK_SOCK=/tmp/cs-run02-docker.sock
export PORT=3525 COLLAB_SMTP_PORT=55695 COLLAB_MAIL_UI=55694
FAKE_PORT=55696
STACK="$HERE/scripts/collab-stack.sh"
acc() { sed -n "s/^$1=//p" "$COLLAB_STACK_DIR/collab-accounts.env" | head -1; }
psql_db() { docker exec -i -e PGPASSWORD=postgres "supabase_db_cs-run02-sb" psql -h localhost -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q "$@"; }
case "${1:-}" in
  up)
    "$STACK" up && "$STACK" seed
    ACC="$COLLAB_STACK_DIR/collab-accounts.env"
    grep -q '^AI_SERVER_SECRET=' "$ACC" || { umask 077; printf 'AI_SERVER_SECRET=%s\n' "$(openssl rand -hex 32)" >> "$ACC"; }
    printf "INSERT INTO public.server_trust (purpose, secret_sha256) VALUES ('ai', encode(sha256(convert_to('%s', 'UTF8')), 'hex')) ON CONFLICT (purpose) DO UPDATE SET secret_sha256 = EXCLUDED.secret_sha256, rotated_at = now();\n" "$(acc AI_SERVER_SECRET)" | psql_db >/dev/null
    eval "$("$STACK" env)"
    API_URL=$E2E_SUPABASE_URL ANON_KEY=$E2E_SUPABASE_ANON_KEY SERVICE_ROLE_KEY=$E2E_SUPABASE_SERVICE_KEY COLLAB_PASSWORD=$(acc COLLAB_PASSWORD) node "$HERE/scripts/run02-seed.mjs";;
  app)
    # one-click account switch: ONLY in the disposable preview copy, never in the repository's public/ (it would ship with a build)
    case "$HERE" in */_run02-preview/frontend) cp "$HERE/scripts/run02-switch.html" "$HERE/public/__preview.html"
      echo ">>> SWITCH: http://127.0.0.1:$PORT/__preview.html  (?as=owner | ?as=demo)";; esac
    node "$HERE/e2e/support/fake-gemini.mjs" "$FAKE_PORT" > "$COLLAB_STACK_DIR/fake-gemini.log" 2>&1 & echo $! > "$COLLAB_STACK_DIR/fake-gemini.pid"
    export AI_SERVER_SECRET=$(acc AI_SERVER_SECRET) AI_ALLOW_ALL_AUTHENTICATED=1 GEMINI_API_KEY=fake-key GEMINI_BASE_URL=http://127.0.0.1:$FAKE_PORT GEMINI_MODEL=fake-gemini
    export AI_RATE_PER_USER_PER_MINUTE=${AI_RATE_PER_USER_PER_MINUTE:-30}   # local preview only (product default 10)
    export MEETING_PI_ENABLED=1 NEXT_PUBLIC_ENABLE_DEMO=1 DEMO_VISITOR_EMAIL=demo@collab.test DEMO_VISITOR_PASSWORD=$(acc COLLAB_PASSWORD)
    unset SONIOX_API_KEY
    echo ">>> PUBLIC DEMO: http://127.0.0.1:$PORT/login?login=manual  -> 'Otevřít demo' (one click; deterministic + showcases, nothing stored)"
    exec "$STACK" app;;
  down)
    [ -f "$COLLAB_STACK_DIR/fake-gemini.pid" ] && kill "$(cat "$COLLAB_STACK_DIR/fake-gemini.pid")" 2>/dev/null || true; rm -f "$COLLAB_STACK_DIR/fake-gemini.pid"
    (cd "$COLLAB_STACK_DIR" && supabase stop 2>&1 | tail -1) || true
    [ -f "$COLLAB_STACK_DIR/loopback-proxy.pid" ] && kill "$(cat "$COLLAB_STACK_DIR/loopback-proxy.pid")" 2>/dev/null || true;;
  *) echo "usage: $0 up|app|down"; exit 2;;
esac
