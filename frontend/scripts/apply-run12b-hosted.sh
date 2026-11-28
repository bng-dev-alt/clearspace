#!/usr/bin/env bash
# RUN 12B: apply migration 20261203001900_run12b_security (ONE transaction) to the HOSTED ClearSpace V1 Supabase (twjlnsxjtuntujarwner).
# Forward-only security fixes, no data changed: column project immutable, server-only AI ledger/persistence (server_trust 'ai' or the
# existing 'stt'), live STT holds + start bound, client event dedup, assignee guard, invitation authority, Slack linking by verified
# identity, meeting-audio upload bound. The RUN 11 app degrades SAFELY while 1900 is applied and the RUN 12B app is not yet promoted
# (AI answers "temporarily unavailable"); promote the staged RUN 12B build right after this script.
#
#   CONFIRM_RUN12B=twjlnsxjtuntujarwner MIG_SHA=<rehearsed> DOWN_SHA=<rehearsed> frontend/scripts/apply-run12b-hosted.sh
#
# Interlocks (each BEFORE any hosted write): confirmation names the project; clean working tree; migration + rollback have the rehearsed
# checksums; markers end at 1800 and 1900 is absent; server_trust holds the 'stt' (or 'ai') hash; no column/card project mismatch.
# Backup: pg_dump -Fc of `public`, ENCRYPTED (AES-256, random key in the login Keychain), SHA256SUMS, verified restore into a throwaway
# container. After (read-only): counts + content fingerprints unchanged, marker present, grants and triggers as rehearsed.
#
# Rehearsal (local throwaway copy only): REHEARSAL_CONTAINER=<docker container> CONFIRM_RUN12B=rehearsal
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."          # repository root
REF=twjlnsxjtuntujarwner
IMG=public.ecr.aws/supabase/postgres:17.6.1.147
STAMP=$(date +%Y%m%d-%H%M%S)
if [ -n "${REHEARSAL_CONTAINER:-}" ]; then
  [ "${CONFIRM_RUN12B:-}" = rehearsal ] || { echo "refusing: rehearsal needs CONFIRM_RUN12B=rehearsal"; exit 2; }
  pg() { docker exec -i -e PGPASSWORD="${REHEARSAL_PGPASSWORD:-postgres}" "$REHEARSAL_CONTAINER" psql -h localhost -U "${REHEARSAL_USER:-postgres}" -d "${REHEARSAL_DB:-postgres}" -X "$@"; }
  dump() { docker exec -e PGPASSWORD="${REHEARSAL_PGPASSWORD:-postgres}" "$REHEARSAL_CONTAINER" pg_dump -h localhost -U "${REHEARSAL_USER:-postgres}" -d "${REHEARSAL_DB:-postgres}" --schema=public -Fc; }
  BK="${TMPDIR:-/tmp}/cs-run12b-rehearsal-backup-$STAMP"
else
  [ "${CONFIRM_RUN12B:-}" = "$REF" ] || { echo "refusing: set CONFIRM_RUN12B=$REF"; exit 2; }
  [ -z "$(git status --short)" ] || { echo "refusing: working tree is not clean"; exit 2; }
  DB="host=aws-0-eu-west-1.pooler.supabase.com port=5432 user=postgres.$REF dbname=postgres sslmode=require"
  PGPASSWORD="$(security find-generic-password -s 'ClearSpace V1 – Supabase Database' -a "postgres.$REF" -w 2>/dev/null)"; export PGPASSWORD
  [ -n "$PGPASSWORD" ] || { echo "refusing: database password not found in the Keychain"; exit 2; }
  trap 'unset PGPASSWORD' EXIT
  pg() { docker run --rm -i -e PGPASSWORD "$IMG" psql "$DB" -X "$@"; }
  dump() { docker run --rm -e PGPASSWORD "$IMG" pg_dump "$DB" --schema=public -Fc; }
  BK="/Volumes/WORKSPACE/_G2_BACKUP/${STAMP%%-*}-v1-run12b-pre-1900-encrypted"
fi
sha() { shasum -a 256 "$1" | cut -d' ' -f1; }
S=frontend/supabase
M=$S/migrations/20261203001900_run12b_security.sql; D=$S/rollback/20261203001900_run12b_security.down.sql
[ -z "${MIG_SHA:-}" ] || [ "$(sha $M)" = "$MIG_SHA" ] || { echo "refusing: 1900 differs from the rehearsed file"; exit 2; }
[ -z "${DOWN_SHA:-}" ] || [ "$(sha $D)" = "$DOWN_SHA" ] || { echo "refusing: 1900 rollback differs from the rehearsed one"; exit 2; }
[ -n "${REHEARSAL_CONTAINER:-}" ] || { [ -n "${MIG_SHA:-}" ] && [ -n "${DOWN_SHA:-}" ]; } || { echo "refusing: production needs MIG_SHA and DOWN_SHA from the rehearsal"; exit 2; }
echo "migration sha256 $(sha $M)"; echo "rollback  sha256 $(sha $D)"
ro() { { echo "SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY;"; cat; } | pg -At -q -v ON_ERROR_STOP=1 -f - | grep -v '^SET'; }
counts() { echo "select 'projects='||(select count(*) from public.projects)||' columns='||(select count(*) from public.columns)||' cards='||(select count(*) from public.cards)||' assignees='||(select count(*) from public.card_assignees)||' members='||(select count(*) from public.project_members)||' comments='||(select count(*) from public.task_comments)||' events='||(select count(*) from public.activity_logs)||' notifications='||(select count(*) from public.notifications)||' profiles='||(select count(*) from public.profiles)||' auth.users='||(select count(*) from auth.users)||' links='||(select count(*) from public.external_resource_links)||' connections='||(select count(*) from public.google_connections)||' audit='||(select count(*) from public.integration_audit)||' trust='||(select count(*) from public.server_trust)||' gmail_sources='||(select count(*) from public.gmail_link_sources)||' calendar_sources='||(select count(*) from public.calendar_link_sources)||' notify_channels='||(select count(*) from public.notification_channels)||' notify_deliveries='||(select count(*) from public.notification_deliveries);" | ro; }
FPCOLS=$(echo "select string_agg(table_name || ':' || cols, ' ') from (select table_name, string_agg(column_name, ',' order by ordinal_position) cols from information_schema.columns where table_schema = 'public' and table_name in ('notifications', 'activity_logs', 'card_assignees', 'task_comments', 'external_resource_links', 'google_connections', 'integration_audit', 'server_trust', 'gmail_link_sources', 'calendar_link_sources', 'notification_channels', 'notification_preferences', 'notification_deliveries') group by table_name) t;" | ro)
fingerprint() {
  local q="select 'fp'" t c
  for tc in $FPCOLS; do t=${tc%%:*}; c=${tc#*:}; q="$q || ' $t=' || coalesce((select md5(string_agg(x::text, '|' order by x::text)) from (select $c from public.$t) x), 'empty')"; done
  echo "$q;" | ro
}
EXT="select string_agg(extname, ',' order by extname) from pg_extension;"

echo "== 0. hosted state before (read-only)"
markers=$(echo "select string_agg(version, ',' order by version) from public.clearspace_migrations;" | ro)
case ",$markers," in
  *,20261202001800_meeting_intelligence_live,) ;;
  *) echo "refusing: 1800 must be the newest marker (and 1900 absent): $markers"; exit 2;;
esac
pre=$(echo "select (to_regprocedure('public.require_ai_server_secret(text)') is null)::text || ',' || (to_regprocedure('public.ai_reserve(text,text,integer,integer,integer,integer)') is not null)::text || ',' || (to_regprocedure('public.hub_svc_link_destination(text,uuid,text,text,text,text,text,text,uuid,text)') is not null)::text || ',' || ((select count(*) from public.server_trust where purpose in ('ai','stt')) > 0)::text;" | ro)
[ "$pre" = "true,true,true,true" ] || { echo "refusing: prerequisites / no 1900 objects / server_trust stt|ai hash: $pre"; exit 2; }
mism=$(echo "select count(*) from public.cards k join public.columns c on c.id = k.column_id where k.project_id is distinct from c.project_id;" | ro)
[ "$mism" = 0 ] || { echo "refusing: $mism cards disagree with their column's project -- owner decision first (never fixed blindly)"; exit 2; }
foreign=$(echo "select count(*) from public.card_assignees a join public.cards k on k.id = a.card_id join public.projects p on p.id = k.project_id join public.workspace_members wm on wm.id = a.member_id where wm.owner_id is distinct from p.user_id and not exists (select 1 from public.project_members pm where pm.project_id = k.project_id and pm.member_id = a.member_id);" | ro)
echo "ok - markers end at 1800, prerequisites present, server trust registered, 0 column/card mismatches, $foreign existing assignees outside the project (kept; only NEW ones are checked)"
CAT0=$(ro < $S/snapshot_catalog.sql | tail -1)
C0=$(counts); F0=$(fingerprint); E0=$(echo "$EXT" | ro)
M0=$(echo "select 'ai_ledger='||(select count(*) from public.ai_requests)||' runs='||(select count(*) from public.intelligence_runs)||' invitations='||(select count(*) from public.invitations)||' hub_identities='||(select count(*) from public.hub_identities)||' live_segments='||(select count(*) from public.meeting_live_segments);" | ro)
echo "catalog $CAT0"; echo "counts before: $C0"; echo "ledger/runs before: $M0"

echo "== 1. encrypted backup of schema public -> $BK"
umask 077; mkdir -p "$BK" || { echo "refusing: cannot create $BK"; exit 2; }
KEYNAME="g2-backup-${STAMP%%-*}-v1-run12b-pre-1900"
KEY=$(security find-generic-password -s "$KEYNAME" -a backup -w 2>/dev/null || true)
if [ -z "$KEY" ]; then KEY=$(openssl rand -hex 32); printf 'add-generic-password -U -s "%s" -a backup -w "%s"\n' "$KEYNAME" "$KEY" | security -i >/dev/null 2>&1; fi
[ "$(security find-generic-password -s "$KEYNAME" -a backup -w 2>/dev/null)" = "$KEY" ] || { echo "refusing: backup key not stored in the Keychain"; exit 2; }
dump 2> "$BK/pg_dump.stderr" | openssl enc -aes-256-cbc -pbkdf2 -salt -pass fd:3 3<<<"$KEY" > "$BK/public.dump.enc"
[ -s "$BK/public.dump.enc" ] || { echo "refusing: backup failed (see $BK/pg_dump.stderr)"; exit 2; }
(cd "$BK" && shasum -a 256 public.dump.enc > SHA256SUMS && shasum -a 256 -c SHA256SUMS >/dev/null) || { echo "refusing: backup checksum failed"; exit 2; }
# verified restore: decrypt and restore into a throwaway Postgres, compare the table count
RC=cs-run12b-restore-$$; docker run -d --name $RC -e POSTGRES_PASSWORD=restore "$IMG" >/dev/null
for _ in $(seq 1 40); do docker exec $RC pg_isready -U postgres -h localhost >/dev/null 2>&1 && break; sleep 2; done; sleep 2
# Supabase-hosted column option pg_attver is unknown to a plain Postgres: filtered from the verification restore only
openssl enc -d -aes-256-cbc -pbkdf2 -pass fd:3 -in "$BK/public.dump.enc" 3<<<"$KEY" | docker exec -i $RC pg_restore -f - 2>/dev/null \
  | grep -v 'SET (pg_attver=' | docker exec -i -e PGPASSWORD=restore $RC psql -h localhost -U supabase_admin -d postgres -q > /dev/null 2> "$BK/restore.stderr"
RQ="select count(*) from pg_tables where schemaname='public'"
ROWS="select 'projects='||(select count(*) from public.projects)||' cards='||(select count(*) from public.cards)||' meetings='||(select count(*) from public.meetings)||' transcripts='||(select count(*) from public.meeting_transcripts)||' links='||(select count(*) from public.external_resource_links)"
RT=$(docker exec -e PGPASSWORD=restore $RC psql -h localhost -U supabase_admin -d postgres -At -c "$RQ")
RR=$(docker exec -e PGPASSWORD=restore $RC psql -h localhost -U supabase_admin -d postgres -At -c "$ROWS" 2>/dev/null)
docker rm -f $RC >/dev/null 2>&1
ST=$(echo "$RQ;" | ro); SR=$(echo "$ROWS;" | ro)
[ "$RR" = "$SR" ] || { echo "refusing: restored rows differ ($RR vs $SR)"; exit 2; }
[ "$RT" = "$ST" ] && [ "$RT" -gt 20 ] || { echo "refusing: restore check failed (restored tables $RT, source $ST; see $BK/restore.stderr)"; exit 2; }
echo "$CAT0" > "$BK/catalog-before.txt"; echo "$C0" > "$BK/counts-before.txt"; echo "$F0" > "$BK/fingerprint-before.txt"; echo "$M0" > "$BK/ledger-before.txt"
echo "ok - encrypted backup $(du -h "$BK/public.dump.enc" | cut -f1), restore verified ($RT tables, $RR), key in Keychain: $KEYNAME"

echo "== 2. apply (ONE transaction)"
if { echo "SET client_min_messages = warning;"; cat "$M"; } | pg -q -v ON_ERROR_STOP=1 --single-transaction -f - >/dev/null; then echo "applied 20261203001900_run12b_security"
else echo "FAILED: the migration changed nothing (single transaction). STOP and report; do not retry blindly."; exit 1; fi

echo "== 3. verify (read-only)"
fail=0
C1=$(counts); [ "$C1" = "$C0" ] && echo "ok - row counts unchanged" || { echo "row counts changed: $C1"; fail=1; }
F1=$(fingerprint); [ "$F1" = "$F0" ] && echo "ok - content fingerprints unchanged" || { echo "fingerprint changed: $F1"; fail=1; }
E1=$(echo "$EXT" | ro); [ "$E1" = "$E0" ] && echo "ok - no extension installed" || { echo "extensions changed: $E1"; fail=1; }
M1=$(echo "select 'ai_ledger='||(select count(*) from public.ai_requests)||' runs='||(select count(*) from public.intelligence_runs)||' invitations='||(select count(*) from public.invitations)||' hub_identities='||(select count(*) from public.hub_identities)||' live_segments='||(select count(*) from public.meeting_live_segments);" | ro)
[ "$M1" = "$M0" ] && echo "ok - AI ledger, runs, invitations, identities, live segments unchanged" || { echo "data changed: $M1"; fail=1; }
v=$(cat <<'SQL' | ro
select 'marker=' || (select count(*) from public.clearspace_migrations where version = '20261203001900_run12b_security')
  || ' old_ledger_client=' || (has_function_privilege('authenticated', 'public.ai_reserve(text,text,integer,integer,integer,integer)', 'EXECUTE') or has_function_privilege('authenticated', 'public.persist_project_brief(text,jsonb)', 'EXECUTE'))::text
  || ' server_ledger=' || has_function_privilege('authenticated', 'public.ai_reserve(text,text,text,integer,integer,integer,integer)', 'EXECUTE')::text
  || ' anon_new=' || (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('ai_reserve','ai_complete','persist_project_brief','persist_meeting_run','hub_svc_link_destination') and has_function_privilege('anon', p.oid, 'EXECUTE'))
  || ' internal=' || (has_function_privilege('authenticated', 'public.require_ai_server_secret(text)', 'EXECUTE') or has_function_privilege('authenticated', 'public.meeting_live_held_ms(uuid)', 'EXECUTE'))::text
  || ' triggers=' || (select count(*) from pg_trigger where tgname in ('a_columns_project_immutable','a_card_assignee_member_guard','a_collab_invitation_authority','a_collab_invitation_pending_cap'))
  || ' slack_link=' || (to_regprocedure('public.hub_svc_link_destination(text,uuid,text,text,text,text,text,text,uuid,text,text)') is not null and to_regprocedure('public.hub_svc_link_destination(text,uuid,text,text,text,text,text,text,uuid,text)') is null)::text
  || ' audio_bound=' || (select with_check like '%meeting_audio_uploads_24h() < 20%' from pg_policies where schemaname = 'storage' and policyname = 'meeting_audio_insert')::text
  || ' definer_no_path=' || (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%'));
SQL
)
echo "$v"
[ "$v" = "marker=1 old_ledger_client=false server_ledger=true anon_new=0 internal=false triggers=4 slack_link=true audio_bound=true definer_no_path=0" ] && echo "ok - 1900 state as rehearsed" || fail=1
if [ $fail = 1 ]; then echo "UNEXPECTED state -- STOP and report. Rollback (one transaction): $D ; backup: $BK"; exit 1; fi
echo "DONE: 1900 applied and verified (backup $BK). Next: promote the staged RUN 12B build NOW (the RUN 11 build answers AI as unavailable)."
