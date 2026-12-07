#!/usr/bin/env bash
# Black-box checks of a DEPLOYED ClearSpace V1 build (EXPECT_DRIVE=1 adds the RUN 02C Google Drive checks; EXPECT_GMAIL_OFF=1 the RUN 03C Gmail containment checks; EXPECT_CALENDAR_OFF=1 the RUN 04 Calendar containment checks; EXPECT_GMAIL_PILOT=1 / EXPECT_CALENDAR_PILOT=1 the RUN 06 pilot checks; EXPECT_SLACK_OFF=1 / EXPECT_TELEGRAM_OFF=1 the RUN 05 notification containment checks; EXPECT_HUB_OFF=1 the RUN 07 communication-hub containment checks; EXPECT_HUB_PILOT=1 [+ EXPECT_HUB_TELEGRAM=1, EXPECT_HUB_PI=1] the RUN 08B pilot checks) (staged URL or the production domain). Read-only: only GETs and
# two POSTs that must be refused. Exit 1 on any FAIL.
#
#   scripts/check-deployment.sh https://clearspace-ai.vercel.app                       # public production domain (direct curl)
#   MODE=vercel DEPLOYMENT=<staged-url> scripts/check-deployment.sh <staged-url>      # protected URL via `vercel curl`
#                                                                                      # (CLI-authenticated protection bypass)
# EXPECT_REF  = Supabase ref that MUST be in the bundle      (default: the new project)
# FORBID_REF  = ref that MUST NOT be in the bundle           (default: the retired project)
set -uo pipefail
BASE=${1:?usage: check-deployment.sh <base-url>}
MODE=${MODE:-direct}
EXPECT_REF=${EXPECT_REF:-twjlnsxjtuntujarwner}
FORBID_REF=${FORBID_REF:-bjycwqfessddbfocrggt}
V=${VERCEL_BIN:-$(ls -d ~/.npm/_npx/*/node_modules/.bin/vercel 2>/dev/null | tail -1)}
SCOPE=${VERCEL_SCOPE:-bng-dev-alt-webadvisor}
fail=0
ok() { echo "ok   - $1"; }; bad() { echo "FAIL - $1"; fail=1; }
get() { # path [curl args...]   (body or headers to stdout)
  local p=$1; shift
  if [ "$MODE" = vercel ]; then "$V" curl "${DEPLOYMENT:?set DEPLOYMENT}$p" --scope "$SCOPE" --yes -- -s "$@" 2>/dev/null
  else curl -s "$@" "$BASE$p"; fi
}
status() { # method path [extra curl args]
  local m=$1 p=$2; shift 2
  if [ "$MODE" = vercel ]; then "$V" curl "$DEPLOYMENT$p" --scope "$SCOPE" --yes -- -s -o /dev/null -w '%{http_code}' -X "$m" "$@" 2>/dev/null
  else curl -s -o /dev/null -w '%{http_code}' -X "$m" "$@" "$BASE$p"; fi
}

echo "== target: $BASE (mode $MODE)"
code=$(status GET /login); [ "$code" = 200 ] && ok "GET /login -> 200" || bad "GET /login -> $code"
H=$(get /login -I)
for h in 'strict-transport-security' 'x-frame-options: DENY' 'x-content-type-options: nosniff' 'content-security-policy'; do
  echo "$H" | tr 'A-Z' 'a-z' | grep -q "$(echo "$h" | tr 'A-Z' 'a-z')" && ok "header $h" || bad "missing header $h"
done
# EVERY AI and transcription route (the firewall rule denies the whole /api/ai prefix): refused on GET and POST, never reaches the app
for r in analyze-resource capacity-planning chat daily-brief generate-backlog generate-project generate-sprint improve project-brief project-manager risk-analysis voice-action \
         meetings/analyze meetings/purge meetings/sweep meetings/sync meetings/transcribe; do
  for m in GET POST; do
    code=$(status $m /api/ai/$r -H 'Content-Type: application/json' -d '{}')
    [ "$code" = 403 ] && ok "$m /api/ai/$r -> 403 (firewall deny)" || bad "$m /api/ai/$r -> $code (expected 403)"
  done
done
# The owner routes live OUTSIDE /api/ai (so the firewall does not hide them): reachable, but an anonymous caller must get 401 and a wrong method 405;
# the owner allowlist (AI_OWNER_USER_IDS) is enforced inside the app after the login is verified (covered by the e2e owner-access spec).
for r in meetings/analyze meetings/purge meetings/sweep meetings/sync meetings/transcribe project-brief chat access saved assistant describe; do   # V1.2: + assistant, describe
  code=$(status POST /api/intelligence/$r -H 'Content-Type: application/json' -d '{}'); [ "$code" = 401 ] && ok "anonymous POST /api/intelligence/$r -> 401" || bad "anonymous POST /api/intelligence/$r -> $code (expected 401)"
  code=$(status GET /api/intelligence/$r); [ "$code" = 405 ] && ok "GET /api/intelligence/$r -> 405" || bad "GET /api/intelligence/$r -> $code (expected 405)"
done
code=$(status POST /api/dev/login -H 'x-clearspace-dev-login: 1'); [ "$code" = 404 ] && ok "POST /api/dev/login -> 404" || bad "POST /api/dev/login -> $code (expected 404)"
# RUN 02C (EXPECT_DRIVE=1, a build that contains the Google Drive release): every dev-login method is a 404, the public pages are
# readable without login, the Google routes refuse anonymous callers and the mock seam is absent.
if [ "${EXPECT_DRIVE:-0}" = 1 ]; then
  for m in GET PUT PATCH DELETE; do code=$(status $m /api/dev/login); [ "$code" = 404 ] && ok "$m /api/dev/login -> 404" || bad "$m /api/dev/login -> $code (expected 404)"; done
  P=$(get /privacy); echo "$P" | grep -q 'drive.file' && echo "$P" | grep -q 'Limited Use' && ok "GET /privacy: Google data disclosure readable without login" || bad "/privacy missing or not server-rendered"
  echo "$P" | grep -q 'privacy-contact-missing' && bad "/privacy: controller contact NOT configured (PRIVACY_CONTROLLER / PRIVACY_CONTACT_EMAIL)" || ok "/privacy: controller contact present"
  get /about | grep -q 'href="/privacy"' && ok "GET /about: homepage links to the privacy policy" || bad "/about missing or without privacy link"
  # Portfolio MINI: the public case study is server-rendered with its verification levels; no public page invites a sign-up (registration is off)
  PF=$(get /portfolio); echo "$PF" | grep -q 'data-level="pilot"' && echo "$PF" | grep -q 'omezený pilot' && ok "GET /portfolio: case study readable without login (verification levels present)" || bad "/portfolio missing or not server-rendered"
  { echo "$PF"; get /about; } | grep -q 'href="/register"' && bad "/portfolio or /about links to /register although registration is off" || ok "/portfolio + /about: no sign-up link"
  get /portfolio/walkthrough.mp4 -I | tr -d '\r' | grep -qi '^content-type: video/mp4' && ok "GET /portfolio/walkthrough.mp4: video/mp4" || bad "/portfolio/walkthrough.mp4 missing or wrong type"
  for r in connection picker-token oauth/start; do
    code=$(status GET /api/google/$r); case "$code" in 401|405) ok "anonymous GET /api/google/$r -> $code";; *) bad "anonymous GET /api/google/$r -> $code (expected 401/405)";; esac
  done
  code=$(status POST /api/google/oauth/complete -H 'Content-Type: application/json' -d '{}'); [ "$code" = 401 ] && ok "anonymous POST /api/google/oauth/complete -> 401" || bad "anonymous POST /api/google/oauth/complete -> $code (expected 401)"
  code=$(status GET /api/google/oauth/callback); case "$code" in 302|303|307|308) ok "GET /api/google/oauth/callback without state -> $code (redirect, no error page)";; *) bad "GET /api/google/oauth/callback -> $code";; esac
  code=$(status GET /__control/state); [ "$code" = 404 ] && ok "no Google mock control route" || bad "/__control/state -> $code"
fi

# RUN 03C (EXPECT_GMAIL_OFF=1, a build with the Gmail code and GMAIL_INTEGRATION_ENABLED off): every Gmail route is closed BEFORE any
# auth or Google config (503 gmail_disabled), the privacy policy says Gmail is off. Authenticated checks: e2e/supabase-hosted.spec.ts.
if [ "${EXPECT_GMAIL_OFF:-0}" = 1 ]; then
  id=11111111-1111-4111-8111-111111111111
  for mp in "GET /api/gmail/search?kind=thread" "POST /api/gmail/links" "GET /api/gmail/links/$id/preview" "POST /api/gmail/links/$id/refresh"; do
    m=${mp%% *}; p=${mp#* }
    b=$(get "$p" -X "$m" -H 'Content-Type: application/json' -d '{}' -w ' HTTP%{http_code}')
    case "$b" in *'"error":"gmail_disabled"'*' HTTP503') ok "$m ${p%%\?*} -> 503 gmail_disabled";; *) bad "$m ${p%%\?*} -> ${b: -7} (expected 503 gmail_disabled)";; esac
  done
  code=$(status POST /api/google/oauth/start -H 'Content-Type: application/json' -d '{"service":"gmail"}'); [ "$code" = 401 ] && ok "anonymous POST /api/google/oauth/start (gmail) -> 401" || bad "anonymous oauth/start gmail -> $code"
  P=$(get /privacy); echo "$P" | grep -q 'privacy-gmail-off' && ! echo "$P" | grep -q 'data-testid="privacy-gmail"' && ok "/privacy: Gmail stated as NOT enabled" || bad "/privacy does not state that Gmail is off"
fi

# RUN 04 (EXPECT_CALENDAR_OFF=1, a build with the Calendar code and CALENDAR_INTEGRATION_ENABLED off): every Calendar route is closed
# BEFORE any auth or Google config (503 calendar_disabled), the privacy policy says Calendar is off. Authenticated: supabase-hosted.spec.ts.
if [ "${EXPECT_CALENDAR_OFF:-0}" = 1 ]; then
  id=11111111-1111-4111-8111-111111111111
  for mp in "GET /api/calendar/events?from=2026-12-01T00:00:00Z&to=2026-12-02T00:00:00Z" "POST /api/calendar/links" "POST /api/calendar/links/$id/refresh" "GET /api/calendar/links/$id/open"; do
    m=${mp%% *}; p=${mp#* }
    b=$(get "$p" -X "$m" -H 'Content-Type: application/json' -d '{}' -w ' HTTP%{http_code}')
    case "$b" in *'"error":"calendar_disabled"'*' HTTP503') ok "$m ${p%%\?*} -> 503 calendar_disabled";; *) bad "$m ${p%%\?*} -> ${b: -7} (expected 503 calendar_disabled)";; esac
  done
  code=$(status POST /api/google/oauth/start -H 'Content-Type: application/json' -d '{"service":"calendar"}'); [ "$code" = 401 ] && ok "anonymous POST /api/google/oauth/start (calendar) -> 401" || bad "anonymous oauth/start calendar -> $code"
  P=$(get /privacy); echo "$P" | grep -q 'privacy-calendar-off' && ! echo "$P" | grep -q 'data-testid="privacy-calendar"' && ok "/privacy: Calendar stated as NOT enabled" || bad "/privacy does not state that Calendar is off"
  A=$(get /about); echo "$A" | grep -q 'about-calendar' && bad "/about presents Calendar although it is off" || ok "/about: no Calendar section"
fi

# RUN 06 (EXPECT_GMAIL_PILOT=1 / EXPECT_CALENDAR_PILOT=1, switch = pilot): the switch no longer answers first, so every route needs a
# signed-in caller (anonymous -> 401, never a Google call); /privacy shows the section WITH the pilot note; /about does not advertise
# Calendar. Who is in the pilot is checked as a signed-in non-pilot user in e2e/supabase-hosted.spec.ts (E2E_EXPECT_GMAIL/CALENDAR=pilot).
pilot_routes() {  # $1 service, then "METHOD path" pairs
  local svc=$1; shift
  for mp in "$@"; do
    m=${mp%% *}; p=${mp#* }
    code=$(status "$m" "$p" -H 'Content-Type: application/json' -d '{}')
    [ "$code" = 401 ] && ok "pilot: anonymous $m ${p%%\?*} -> 401" || bad "pilot: anonymous $m ${p%%\?*} -> $code (expected 401)"
  done
  P=$(get /privacy)
  echo "$P" | grep -q "data-testid=\"privacy-$svc\"" && echo "$P" | grep -q "privacy-$svc-pilot" && ! echo "$P" | grep -q "privacy-$svc-off" \
    && ok "/privacy: $svc section with the pilot note" || bad "/privacy does not describe the $svc pilot"
}
id=11111111-1111-4111-8111-111111111111
[ "${EXPECT_GMAIL_PILOT:-0}" = 1 ] && pilot_routes gmail "GET /api/gmail/search?kind=thread" "POST /api/gmail/links" "GET /api/gmail/links/$id/preview" "POST /api/gmail/links/$id/refresh"
if [ "${EXPECT_CALENDAR_PILOT:-0}" = 1 ]; then
  pilot_routes calendar "GET /api/calendar/events?from=2026-12-01T00:00:00Z&to=2026-12-02T00:00:00Z" "POST /api/calendar/links" "POST /api/calendar/links/$id/refresh" "GET /api/calendar/links/$id/open"
  A=$(get /about); echo "$A" | grep -q 'about-calendar' && bad "/about advertises Calendar during the pilot" || ok "/about: no Calendar section during the pilot"
fi

# RUN 05 (EXPECT_SLACK_OFF=1 and EXPECT_TELEGRAM_OFF=1, a build with the notify code and both switches off): every /api/notify route is
# closed BEFORE any auth, config or database access (503 notify_disabled / slack_disabled / telegram_disabled) -- the scheduler endpoint
# too (with any header); the Slack callback parks nothing; /privacy says notifications are off; /about has no section.
if [ "${EXPECT_SLACK_OFF:-0}" = 1 ] && [ "${EXPECT_TELEGRAM_OFF:-0}" = 1 ]; then
  for mp in "GET /api/notify/status" "PUT /api/notify/preferences" "POST /api/notify/channel" "POST /api/notify/slack/start" "POST /api/notify/slack/complete" \
            "POST /api/notify/telegram/link" "POST /api/notify/telegram/check" "POST /api/notify/telegram/confirm" "POST /api/notify/dispatch"; do
    m=${mp%% *}; p=${mp#* }
    b=$(get "$p" -X "$m" -H 'Content-Type: application/json' -H 'x-notify-secret: xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' -d '{}' -w ' HTTP%{http_code}')
    case "$b" in *'_disabled"'*' HTTP503') ok "$m $p -> 503 (switched off)";; *) bad "$m $p -> ${b: -7} (expected 503 *_disabled)";; esac
  done
  b=$(get /api/notify/test -X POST -H 'Content-Type: application/json' -d '{"provider":"telegram"}' -w ' HTTP%{http_code}')
  case "$b" in *'_disabled"'*' HTTP503') ok "POST /api/notify/test (provider given) -> 503 (switched off)";; *) bad "POST /api/notify/test -> ${b: -7}";; esac
  H=$(get "/api/notify/slack/callback?state=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&code=x" -I)
  echo "$H" | tr 'A-Z' 'a-z' | grep -q 'location: /settings?notify=disabled' && ! echo "$H" | grep -qi 'set-cookie: cs_notify' && ok "Slack callback (off) -> /settings?notify=disabled, no cookie" || bad "Slack callback while off parks a cookie or redirects elsewhere"
  P=$(get /privacy); echo "$P" | grep -q 'privacy-notify-off' && ! echo "$P" | grep -q 'data-testid="privacy-notify"' && ok "/privacy: Slack / Telegram stated as NOT enabled" || bad "/privacy does not state that notifications are off"
  A=$(get /about); echo "$A" | grep -q 'about-notify' && bad "/about presents notifications although they are off" || ok "/about: no notifications section"
fi

# RUN 07 (EXPECT_HUB_OFF=1, a build with the hub code and HUB_SLACK_ENABLED / HUB_TELEGRAM_ENABLED off): every /api/hub route -- the signed
# provider webhooks and the scheduler endpoint too -- is closed BEFORE any auth, signature, config or database access (503 hub_*disabled);
# the install callback parks nothing; /privacy says the hub is off; /about has no section.
if [ "${EXPECT_HUB_OFF:-0}" = 1 ]; then
  for mp in "GET /api/hub/projects/x" "POST /api/hub/projects/x" "PATCH /api/hub/destinations/00000000-0000-4000-8000-000000000000" \
            "POST /api/hub/destinations/00000000-0000-4000-8000-000000000000" "DELETE /api/hub/destinations/00000000-0000-4000-8000-000000000000" \
            "GET /api/hub/identity" "POST /api/hub/identity" "POST /api/hub/slack/install/start" "POST /api/hub/slack/install/complete" \
            "POST /api/hub/slack/commands" "POST /api/hub/slack/interactivity" "POST /api/hub/slack/events" "POST /api/hub/telegram/webhook" "POST /api/hub/telegram/pi-webhook" "POST /api/hub/dispatch"; do
    m=${mp%% *}; p=${mp#* }
    b=$(get "$p" -X "$m" -H 'Content-Type: application/json' -H 'x-hub-secret: xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' -d '{"provider":"slack"}' -w ' HTTP%{http_code}')
    case "$b" in *'disabled"'*' HTTP503') ok "$m $p -> 503 (switched off)";; *) bad "$m $p -> ${b: -7} (expected 503 hub_*disabled)";; esac
  done
  H=$(get "/api/hub/slack/install/callback?state=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&code=x" -I)
  echo "$H" | tr 'A-Z' 'a-z' | grep -q 'location: /settings?hub=disabled' && ! echo "$H" | grep -qi 'set-cookie: cs_hub' && ok "hub Slack install callback (off) -> /settings?hub=disabled, no cookie" || bad "hub install callback while off parks a cookie or redirects elsewhere"
  P=$(get /privacy); echo "$P" | grep -q 'privacy-hub-off' && ! echo "$P" | grep -q 'data-testid="privacy-hub"' && ok "/privacy: project communication hub stated as NOT enabled" || bad "/privacy does not state that the hub is off"
  A=$(get /about); echo "$A" | grep -q 'about-hub' && bad "/about presents the hub although it is off" || ok "/about: no hub section"
fi

# RUN 08/08B pilot (EXPECT_HUB_PILOT=1: HUB_SLACK_ENABLED=1, HUB_PILOT_USER_IDS set; EXPECT_HUB_TELEGRAM=1 when Telegram is on too;
# EXPECT_HUB_PI=1 when the Cortex bot + Project Intelligence are on): open routes refuse anything unsigned / unauthenticated, closed ones
# answer 503 before any work; the scheduler refuses a wrong secret; /privacy states the AI use exactly as configured.
if [ "${EXPECT_HUB_PILOT:-0}" = 1 ]; then
  open="POST /api/hub/slack/events|POST /api/hub/slack/commands|POST /api/hub/slack/interactivity|GET /api/hub/identity|GET /api/hub/projects/x|POST /api/hub/dispatch"
  [ "${EXPECT_HUB_TELEGRAM:-0}" = 1 ] && open="$open|POST /api/hub/telegram/webhook"
  [ "${EXPECT_HUB_PI:-0}" = 1 ] && open="$open|POST /api/hub/telegram/pi-webhook"
  IFS='|'; for mp in $open; do unset IFS
    m=${mp%% *}; p=${mp#* }
    c=$(get "$p" -X "$m" -H 'Content-Type: application/json' -H 'x-hub-secret: xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' -d '{}' -o /dev/null -w '%{http_code}')
    case "$c" in 401|403) ok "$m $p -> $c (open, refuses unsigned / unauthenticated)";; *) bad "$m $p -> $c (expected 401/403)";; esac
  done; unset IFS
  closed=""
  [ "${EXPECT_HUB_TELEGRAM:-0}" = 1 ] || closed="/api/hub/telegram/webhook"
  [ "${EXPECT_HUB_PI:-0}" = 1 ] || closed="$closed /api/hub/telegram/pi-webhook"
  for p in $closed; do
    b=$(get "$p" -X POST -H 'Content-Type: application/json' -d '{}' -w ' HTTP%{http_code}')
    case "$b" in *' HTTP503') ok "POST $p -> 503 (off in this pilot)";; *) bad "POST $p -> ${b: -7} (expected 503)";; esac
  done
  P=$(get /privacy); echo "$P" | grep -q 'data-testid="privacy-hub"' && ok "/privacy: hub stated" || bad "/privacy does not state the hub"
  if [ "${EXPECT_HUB_PI:-0}" = 1 ]; then echo "$P" | grep -q 'smí Project Intelligence použít' && ok "/privacy: AI use of opted-in chats stated" || bad "/privacy does not state the AI use"
  else echo "$P" | grep -q 'žádnému poskytovateli AI neposíláme' && ok "/privacy: no chat text goes to AI" || bad "/privacy does not say that no chat text goes to AI"; fi
fi

echo "== client bundle"
CHUNKS=$(get /login | grep -oE '/_next/static/[^"]+\.js' | sort -u)
[ -n "$CHUNKS" ] && ok "found $(echo "$CHUNKS" | wc -l | tr -d ' ') script chunks" || bad "no script chunks found (blocked by protection?)"
BUNDLE=$(mktemp "${TMPDIR:-/tmp}/cs-bundle.XXXXXX"); trap 'rm -f "$BUNDLE"' EXIT
for c in $CHUNKS; do get "$c" >> "$BUNDLE"; done
# An empty/unwritable bundle file would make every "no '<pattern>' in the bundle" check below pass vacuously.
[ -s "$BUNDLE" ] && ok "bundle downloaded ($(wc -c < "$BUNDLE" | tr -d ' ') bytes)" || bad "bundle empty or not written ($BUNDLE)"
# grep a FILE: `printf | grep -q` under pipefail reports "not found" when grep exits early (SIGPIPE) on a large bundle
has() { grep -qF -- "$1" "$BUNDLE"; }
has "$EXPECT_REF" && ok "bundle contains the NEW Supabase ref" || bad "bundle does NOT contain $EXPECT_REF"
has "$FORBID_REF" && bad "bundle still contains the retired ref $FORBID_REF" || ok "no retired Supabase ref"
for pat in 'dev-login-btn' 'api/dev/login' 'x-clearspace-dev-login' 'DEV_LOGIN' 'service_role' 'AIza' 'GEMINI_API_KEY' 'AI_OWNER_USER_IDS' 'GEMINI_BASE_URL' 'SONIOX_API_KEY' 'SONIOX_BASE_URL' 'STT_SERVER_SECRET' 'STT_TEST_PUBLIC_STORAGE_ORIGIN' 'p_server_secret' 'api.soniox.com' 'fake-soniox' 'fake-gemini' \
           'GOCSPX-' 'GOOGLE_OAUTH_CLIENT_SECRET' 'GOOGLE_SERVER_SECRET' 'GOOGLE_TOKEN_ENCRYPTION_KEY' 'GOOGLE_API_MOCK_BASE' 'google_credentials_get' 'refresh_token_enc' 'mock-at.' '__control/' 'PRIVACY_CONTACT_EMAIL' 'auth/gmail' 'gmail.googleapis.com' 'GMAIL_INTEGRATION_ENABLED' 'gmail_link_source' \
           'auth/calendar' 'www.googleapis.com/calendar' 'CALENDAR_INTEGRATION_ENABLED' 'calendar_link_source' 'attendees(responseStatus)' \
           'SLACK_INTEGRATION_ENABLED' 'TELEGRAM_INTEGRATION_ENABLED' 'NOTIFY_SERVER_SECRET' 'NOTIFY_TOKEN_ENCRYPTION_KEY' 'SLACK_CLIENT_SECRET' 'TELEGRAM_BOT_TOKEN' \
           'slack.com/api' 'api.telegram.org' 'xoxb-' 'notify_scheduler_tick' 'notify_link_begin' 'secret_enc'; do
  has "$pat" && bad "bundle contains '$pat'" || ok "no '$pat' in the bundle"
done
roles=$(grep -oE 'eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}' "$BUNDLE" | sort -u | python3 -c "
import sys,base64,json
for l in sys.stdin:
    p=l.strip().split('.')[1]; p+='='*(-len(p)%4)
    try: print(json.loads(base64.urlsafe_b64decode(p)).get('role'))
    except Exception: print('undecodable')" | sort -u | tr '\n' ' ')
case "$roles" in ""|"anon ") ok "JWT roles in bundle: ${roles:-none}";; *) bad "JWT roles in bundle: $roles";; esac
# RUN 03 (EXPECT_DEMO_GUARD=1: migrations 2500 + 2600 applied, a build with the demo protections): the demo-only RPCs refuse the public
# key (server secret + registered demo identity required); GET on the demo entry is 405; EXPECT_DEMO_ENTRY=closed (demo banned / off) -> 503.
if [ "${EXPECT_DEMO_GUARD:-0}" = 1 ]; then
  ANONK=$(grep -oE 'eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}' "$BUNDLE" | head -1)
  for fn in refresh_demo_dates register_demo_account is_demo_account; do
    code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "https://$EXPECT_REF.supabase.co/rest/v1/rpc/$fn" -H "apikey: $ANONK" -H "Authorization: Bearer $ANONK" \
      -H 'Content-Type: application/json' -d "$([ $fn = is_demo_account ] && echo '{}' || echo '{"p_server_secret":"wrong-secret-wrong-secret-wrong-secret!"}')")
    case "$code" in 401|403|404) ok "anonymous rpc/$fn -> $code";; *) bad "anonymous rpc/$fn -> $code (expected 401/403/404)";; esac
  done
  code=$(status GET /api/demo/enter); [ "$code" = 405 ] && ok "GET /api/demo/enter -> 405" || bad "GET /api/demo/enter -> $code (expected 405)"
  if [ "${EXPECT_DEMO_ENTRY:-}" = closed ]; then code=$(status POST /api/demo/enter); [ "$code" = 503 ] && ok "POST /api/demo/enter -> 503 (demo closed)" || bad "POST /api/demo/enter -> $code (expected 503 while the demo is closed)"; fi
fi
[ $fail = 0 ] && echo "DEPLOYMENT CHECKS PASSED" || echo "DEPLOYMENT CHECKS FAILED"
exit $fail
