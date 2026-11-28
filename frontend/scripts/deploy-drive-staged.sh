#!/usr/bin/env bash
# RUN 02C: staged PRODUCTION build of the Google Drive release (no domain assigned, nothing promoted) + its gates.
# RUN 03C (Gmail code, Gmail OFF): RELEASE_BRANCH=main EXPECT_GMAIL_MIGRATION=1 -> also requires migration 1300 in production and the
# explicit GMAIL_INTEGRATION_ENABLED variable, and `check` adds the Gmail containment checks (EXPECT_GMAIL_OFF=1).
# RUN 04 (Calendar code, Calendar OFF): EXPECT_CALENDAR_MIGRATION=1 -> also requires migration 1400 in production and the explicit
# CALENDAR_INTEGRATION_ENABLED variable (Production only), and `check` adds the Calendar containment checks (EXPECT_CALENDAR_OFF=1).
# RUN 05 (Slack/Telegram code, both OFF): EXPECT_NOTIFY_MIGRATION=1 -> also requires migration 1500 in production and the explicit
# SLACK_INTEGRATION_ENABLED + TELEGRAM_INTEGRATION_ENABLED variables (Production only), no notify secret / mock variable anywhere, and
# `check` adds the notify containment checks (EXPECT_SLACK_OFF=1 EXPECT_TELEGRAM_OFF=1).
# Deploys only with CONFIRM_DRIVE_DEPLOY=<full commit sha> AND the owner's written approval (docs/run02/PRODUCTION_ROLLOUT.md §10).
#
#   frontend/scripts/deploy-drive-staged.sh preflight            read-only: commit/branch/tree, Vercel env NAMES, production DB state
#   CONFIRM_DRIVE_DEPLOY=<sha> frontend/scripts/deploy-drive-staged.sh deploy    clean `git archive` export -> vercel deploy --prod --skip-domain
#   frontend/scripts/deploy-drive-staged.sh check <staged-url>   build.env vs current production + check-deployment.sh (EXPECT_DRIVE=1)
#   promote (separate approval):  vercel promote <staged-url> --scope bng-dev-alt-webadvisor --yes
# Never prints values: only variable NAMES, URLs and counts.
set -uo pipefail
FRONTEND="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"; ROOT="$(cd "$FRONTEND/.." && pwd)"
SCOPE=bng-dev-alt-webadvisor; PROJECT=clearspace; REF=twjlnsxjtuntujarwner; BRANCH=${RELEASE_BRANCH:-release/run02-google-drive}
V=$(ls -d ~/.npm/_npx/*/node_modules/.bin/vercel 2>/dev/null | tail -1); [ -x "$V" ] || V=vercel
REQUIRED="GOOGLE_OAUTH_CLIENT_ID GOOGLE_OAUTH_CLIENT_SECRET GOOGLE_SERVER_SECRET GOOGLE_TOKEN_ENCRYPTION_KEY GOOGLE_PICKER_API_KEY GOOGLE_CLOUD_PROJECT_NUMBER APP_BASE_URL PRIVACY_CONTROLLER PRIVACY_CONTACT_EMAIL"
FORBIDDEN="AI_ALLOW_ALL_AUTHENTICATED SLACK_API_MOCK_BASE TELEGRAM_API_MOCK_BASE NOTIFY_MOCK_PORT NOTIFY_ALLOW_TIME_OVERRIDE GOOGLE_API_MOCK_BASE GOOGLE_MOCK_PORT MOCK_REDIRECT_URIS CLEARSPACE_DEV_LOGIN CLEARSPACE_DEV_AUTO_LOGIN NEXT_PUBLIC_DEV_LOGIN NEXT_PUBLIC_DEV_AUTO_LOGIN DEV_LOGIN_EMAIL DEV_LOGIN_PASSWORD GOOGLE_TOKEN_ENCRYPTION_KEY_PREVIOUS"
fail=0; ok() { echo "ok   - $1"; }; bad() { echo "FAIL - $1"; fail=1; }

preflight() {
  echo "== Git"
  [ "$(git -C "$ROOT" rev-parse --abbrev-ref HEAD)" = "$BRANCH" ] && ok "branch $BRANCH" || bad "not on $BRANCH"
  [ -z "$(git -C "$ROOT" status --short)" ] && ok "working tree clean" || bad "working tree not clean"
  echo "   commit $(git -C "$ROOT" rev-parse HEAD)"
  echo "== Vercel env (Production) -- names only"
  local names; names=$("$V" api "/v10/projects/$PROJECT/env" --raw 2>/dev/null | python3 -c '
import json,sys
for e in json.load(sys.stdin)["envs"]:
  for t in (e.get("target") or []): print(t+":"+e["key"])')
  for n in $REQUIRED; do echo "$names" | grep -qx "production:$n" && ok "$n present" || bad "$n MISSING in Production"; done
  for n in $FORBIDDEN; do echo "$names" | grep -qE "^(production|preview):$n$" && bad "$n must NOT exist (production/preview)" || ok "no $n"; done
  echo "$names" | grep -qx "production:GOOGLE_OAUTH_PUBLISHING" && echo "   GOOGLE_OAUTH_PUBLISHING present (set it to 'production' only once the consent screen is published)" \
    || echo "   GOOGLE_OAUTH_PUBLISHING absent -> UI shows the limited-pilot (Testing) notice"
  echo "== production database (read-only)"
  local DB="host=aws-0-eu-west-1.pooler.supabase.com port=5432 user=postgres.$REF dbname=postgres sslmode=require" st
  PGPASSWORD="$(security find-generic-password -s 'ClearSpace V1 – Supabase Database' -a "postgres.$REF" -w 2>/dev/null)"; export PGPASSWORD
  st=$(printf "SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY;\nselect (select count(*) from public.clearspace_migrations where version='20261126001200_google_drive')||','||(select count(*) from public.server_trust where purpose='google');\n" \
    | docker run --rm -i -e PGPASSWORD public.ecr.aws/supabase/postgres:17.6.1.147 psql "$DB" -X -At -q 2>/dev/null | grep -v '^SET')
  [ "$st" = "1,1" ] && ok "migration 1200 applied, server_trust('google') registered" || bad "production DB not ready for the Drive build (marker,trust = ${st:-?}) -- run apply-drive-hosted.sh first"
  if [ "${EXPECT_GMAIL_MIGRATION:-0}" = 1 ]; then
    st=$(printf "SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY;\nselect count(*) from public.clearspace_migrations where version='20261127001300_gmail';\n" \
      | docker run --rm -i -e PGPASSWORD public.ecr.aws/supabase/postgres:17.6.1.147 psql "$DB" -X -At -q 2>/dev/null | grep -v '^SET')
    [ "$st" = 1 ] && ok "migration 1300 applied (required by the RUN 03 OAuth completion, Gmail on or off)" || bad "migration 1300 NOT applied -- run apply-gmail-hosted.sh first"
    echo "$names" | grep -qx "production:GMAIL_INTEGRATION_ENABLED" && ok "GMAIL_INTEGRATION_ENABLED explicitly set (value checked black-box: Gmail routes must answer gmail_disabled)" \
      || bad "GMAIL_INTEGRATION_ENABLED not set explicitly in Production (set it to 0)"
    echo "$names" | grep -qx "preview:GMAIL_INTEGRATION_ENABLED" && bad "GMAIL_INTEGRATION_ENABLED must not exist for Preview" || ok "no Preview GMAIL_INTEGRATION_ENABLED"
  fi
  if [ "${EXPECT_CALENDAR_MIGRATION:-0}" = 1 ]; then
    st=$(printf "SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY;\nselect count(*) from public.clearspace_migrations where version='20261128001400_google_calendar';\n" \
      | docker run --rm -i -e PGPASSWORD public.ecr.aws/supabase/postgres:17.6.1.147 psql "$DB" -X -At -q 2>/dev/null | grep -v '^SET')
    [ "$st" = 1 ] && ok "migration 1400 applied (the RUN 04 code reads the Calendar columns, Calendar on or off)" || bad "migration 1400 NOT applied -- run apply-calendar-hosted.sh first"
    echo "$names" | grep -qx "production:CALENDAR_INTEGRATION_ENABLED" && ok "CALENDAR_INTEGRATION_ENABLED explicitly set (value checked black-box: Calendar routes must answer calendar_disabled)" \
      || bad "CALENDAR_INTEGRATION_ENABLED not set explicitly in Production (set it to 0)"
    echo "$names" | grep -qx "preview:CALENDAR_INTEGRATION_ENABLED" && bad "CALENDAR_INTEGRATION_ENABLED must not exist for Preview" || ok "no Preview CALENDAR_INTEGRATION_ENABLED"
  fi
  if [ "${EXPECT_NOTIFY_MIGRATION:-0}" = 1 ]; then
    st=$(printf "SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY;\nselect count(*) from public.clearspace_migrations where version='20261129001500_notification_channels';\n" \
      | docker run --rm -i -e PGPASSWORD public.ecr.aws/supabase/postgres:17.6.1.147 psql "$DB" -X -At -q 2>/dev/null | grep -v '^SET')
    [ "$st" = 1 ] && ok "migration 1500 applied (the RUN 05 triggers + outbox, notifications on or off)" || bad "migration 1500 NOT applied -- run apply-notify-hosted.sh first"
    for n in SLACK_INTEGRATION_ENABLED TELEGRAM_INTEGRATION_ENABLED; do
      echo "$names" | grep -qx "production:$n" && ok "$n explicitly set (value checked black-box: notify routes must answer *_disabled)" || bad "$n not set explicitly in Production (set it to 0)"
      echo "$names" | grep -qx "preview:$n" && bad "$n must not exist for Preview" || ok "no Preview $n"
    done
    # with both switches off nothing notify-related is needed: a secret here would mean someone started switching it on
    for n in NOTIFY_SERVER_SECRET NOTIFY_TOKEN_ENCRYPTION_KEY SLACK_CLIENT_ID SLACK_CLIENT_SECRET TELEGRAM_BOT_TOKEN TELEGRAM_BOT_USERNAME; do
      echo "$names" | grep -qE "^(production|preview):$n$" && bad "$n present although notifications stay OFF (not approved)" || ok "no $n"
    done
  fi
  # RUN 06 (EXPECT_GOOGLE_PILOT=1): Gmail / Calendar in pilot mode -- the pilot lists exist for Production only (Sensitive), never Preview
  if [ "${EXPECT_GOOGLE_PILOT:-0}" = 1 ]; then
    for n in GOOGLE_PILOT_ACCOUNTS GOOGLE_PILOT_USER_IDS; do
      echo "$names" | grep -qx "production:$n" && ok "$n set for Production" || bad "$n missing in Production (pilot would be off for everyone)"
      echo "$names" | grep -qx "preview:$n" && bad "$n must not exist for Preview" || ok "no Preview $n"
    done
  fi
  unset PGPASSWORD
}

case "${1:-}" in
  preflight) preflight;;
  deploy)
    SHA=$(git -C "$ROOT" rev-parse HEAD)
    [ "${CONFIRM_DRIVE_DEPLOY:-}" = "$SHA" ] || { echo "refusing: set CONFIRM_DRIVE_DEPLOY=$SHA (only after the written approval)"; exit 2; }
    preflight; [ $fail = 0 ] || { echo "preflight FAILED -- nothing deployed"; exit 1; }
    D=$(mktemp -d); trap 'rm -rf "$D"' EXIT
    git -C "$ROOT" archive "$SHA" | tar -x -C "$D"
    ( cd "$D" && "$V" link --yes --project "$PROJECT" --scope "$SCOPE" >/dev/null 2>&1 && rm -f .env.local frontend/.env.local \
      && "$V" deploy --prod --skip-domain --yes --scope "$SCOPE" --build-env NEXT_PUBLIC_ENABLE_MONOGRAPH=1 --meta "releaseCommit=$SHA" ) | tail -3
    echo "STAGED (not promoted). Next: $0 check <staged-url>"
    ;;
  check)
    URL=${2:?usage: $0 check <staged-url>}
    echo "== build.env: staged vs current production (names)"
    prod=$("$V" api "/v9/projects/$PROJECT" --raw 2>/dev/null | python3 -c 'import json,sys;print(json.load(sys.stdin)["targets"]["production"]["id"])')
    keys() { "$V" api "/v13/deployments/$1" --raw 2>/dev/null | python3 -c 'import json,sys;print("\n".join(sorted(k for k in (json.load(sys.stdin).get("build") or {}).get("env") or [] if not k.startswith(("VERCEL","TURBO","NX_")))))'; }
    host=${URL#https://}; diff <(keys "$prod") <(keys "$host") | grep -E '^[<>]' | sed 's/^</   only in current production:/; s/^>/   only in staged:/'
    # Monograph is the default in every build since RUN 02C (only NEXT_PUBLIC_ENABLE_MONOGRAPH=0 turns it off); the deploy still passes =1 explicitly
    keys "$host" | grep -qx NEXT_PUBLIC_ENABLE_MONOGRAPH && ok "NEXT_PUBLIC_ENABLE_MONOGRAPH passed explicitly" || ok "no NEXT_PUBLIC_ENABLE_MONOGRAPH in build.env (Monograph stays the default)"
    echo "== black-box checks"
    # RUN 06: EXPECT_GOOGLE_PILOT=1 replaces the Gmail / Calendar OFF checks by the pilot checks (switches = pilot)
    P=${EXPECT_GOOGLE_PILOT:-0}; GOFF=$([ "$P" = 1 ] && echo 0 || echo "${EXPECT_GMAIL_MIGRATION:-0}"); COFF=$([ "$P" = 1 ] && echo 0 || echo "${EXPECT_CALENDAR_MIGRATION:-0}")
    MODE=vercel DEPLOYMENT="$URL" EXPECT_DRIVE=1 EXPECT_GMAIL_OFF=$GOFF EXPECT_CALENDAR_OFF=$COFF EXPECT_GMAIL_PILOT=$P EXPECT_CALENDAR_PILOT=$P \
      EXPECT_SLACK_OFF=${EXPECT_NOTIFY_MIGRATION:-0} EXPECT_TELEGRAM_OFF=${EXPECT_NOTIFY_MIGRATION:-0} bash "$FRONTEND/scripts/check-deployment.sh" "$URL" || fail=1
    echo "NOTE: Google OAuth cannot be exercised on the staged URL (not an authorized redirect URI): it is accepted after promote (PRODUCTION_ACCEPTANCE.md)."
    ;;
  *) echo "usage: $0 preflight | deploy | check <staged-url>"; exit 2;;
esac
[ $fail = 0 ] && echo "PASS" || { echo "FAILED"; exit 1; }
