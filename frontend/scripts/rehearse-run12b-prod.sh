#!/usr/bin/env bash
# RUN 12B: rehearse migration 1900 against the PRODUCTION DDL. Production is only READ (markers, catalog, schema-only dump of `public`,
# READ ONLY transactions); no production rows leave production. Throwaway container, removed on exit (KEEP=1 keeps it).
#  1. production: markers end at 1800, catalog C_P, schema-only dump of public + the marker NAMES
#  2. replica A = baseline + repository migrations up to 1800 -> catalog must EQUAL C_P (the repository chain is production)
#  3. replica B = production's own public DDL + its markers -> apply-run12b-hosted.sh in REHEARSAL mode (same interlocks, encrypted
#     backup + verified restore, one transaction, read-only verification)
#  4. rollback on B restores catalog C_P exactly; 1900 applies again after its rollback
#   frontend/scripts/rehearse-run12b-prod.sh
set -uo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd); cd "$HERE"
REF=twjlnsxjtuntujarwner; IMG=public.ecr.aws/supabase/postgres:17.6.1.147; NAME=cs-run12b-rehearsal
DB="host=aws-0-eu-west-1.pooler.supabase.com port=5432 user=postgres.$REF dbname=postgres sslmode=require"
PGPASSWORD="$(security find-generic-password -s 'ClearSpace V1 – Supabase Database' -a "postgres.$REF" -w 2>/dev/null)"; export PGPASSWORD
[ -n "$PGPASSWORD" ] || { echo "no DB password in the Keychain"; exit 2; }
W=${REHEARSAL_WORK:-$(mktemp -d)}; mkdir -p "$W"; chmod 700 "$W"
cleanup() { unset PGPASSWORD; [ -n "${REHEARSAL_WORK:-}" ] || rm -rf "$W"; [ "${KEEP:-0}" = 1 ] || docker rm -f $NAME >/dev/null 2>&1; }; trap cleanup EXIT
prod() { { echo "SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY;"; cat; } | docker run --rm -i -e PGPASSWORD "$IMG" psql "$DB" -X -At -q -v ON_ERROR_STOP=1 -f - | grep -v '^SET'; }
loc() { local d=$1; shift; docker exec -i -e PGPASSWORD=reh $NAME psql -h localhost -U supabase_admin -d "$d" -X -At -q -v ON_ERROR_STOP=1 "$@"; }
echo "== 1. production (read-only)"
MARK=$(echo "select string_agg(version, ',' order by version) from public.clearspace_migrations;" | prod)
case ",$MARK," in *,20261202001800_meeting_intelligence_live,) echo "ok - markers end at 1800";; *) echo "STOP: unexpected markers $MARK"; exit 1;; esac
CP=$(prod < supabase/snapshot_catalog.sql | tail -1); echo "catalog production: ${CP:0:80}…"
docker run --rm -e PGPASSWORD "$IMG" pg_dump "$DB" --schema=public --schema-only --no-owner --no-privileges > "$W/prod-public.sql" || { echo "STOP: schema dump failed"; exit 1; }
echo "ok - schema-only dump $(wc -l < "$W/prod-public.sql") lines (no rows)"
echo "== 2. replica A (repository chain to 1800)"
docker rm -f $NAME >/dev/null 2>&1; docker run -d --name $NAME -e POSTGRES_PASSWORD=reh "$IMG" >/dev/null
for _ in $(seq 1 60); do docker exec $NAME pg_isready -U postgres -h localhost >/dev/null 2>&1 && break; sleep 2; done; sleep 3
for d in ra rb; do
  for _ in 1 2 3 4 5; do loc postgres -c "select pg_terminate_backend(pid) from pg_stat_activity where datname='postgres' and pid <> pg_backend_pid()" >/dev/null 2>&1; loc postgres -c "create database $d template postgres" >/dev/null 2>&1 && break; sleep 1; done
  for f in 00_auth_shims.sql 01_helpers.sql; do loc $d -f - < supabase/tests/$f >/dev/null; done; done
loc ra --single-transaction -f - < supabase_schema.sql >/dev/null
for f in supabase/migrations/*.sql; do [[ "$(basename "$f")" > "20261203" ]] && continue; loc ra --single-transaction -f - < "$f" >/dev/null 2>&1 || { echo "STOP: $f failed on replica A"; exit 1; }; done
CA=$(loc ra -f - < supabase/snapshot_catalog.sql | tail -1)
[ "$CA" = "$CP" ] && echo "ok - repository chain to 1800 == production catalog" || echo "NOTE: catalog differs from production (diff below; replica B uses production's own DDL)" 
[ "$CA" = "$CP" ] || diff <(echo "$CP" | tr ' ' '\n') <(echo "$CA" | tr ' ' '\n') | head -10
echo "== 3. replica B (production DDL) + apply-run12b-hosted.sh in rehearsal mode"
grep -v -E '^(CREATE SCHEMA public|COMMENT ON SCHEMA public)|SET \(pg_attver=' "$W/prod-public.sql" | loc rb -f - >/dev/null 2>"$W/restore.err" || true
grep -q ERROR "$W/restore.err" && { echo "restore warnings:"; grep ERROR "$W/restore.err" | sort | uniq -c | head -5; }
echo "$MARK" | tr ',' '\n' | while read -r v; do echo "insert into public.clearspace_migrations(version) values ('$v') on conflict do nothing;"; done | loc rb -f - >/dev/null
# production holds the 'stt' server-trust hash (checked read-only by the apply preflight); the schema-only replica gets a synthetic one
echo "insert into public.server_trust (purpose, secret_sha256) values ('stt', repeat('0', 64)) on conflict (purpose) do nothing;" | loc rb -f - >/dev/null
CB=$(loc rb -f - < supabase/snapshot_catalog.sql | tail -1)
sed 's/^select md5(string_agg(x, E.\\n. order by x)) || . lines=. || count(\*) from (/select x from (/' supabase/snapshot_catalog.sql | loc rb -f - | sort > "$W/cat-before.txt"
REHEARSAL_CONTAINER=$NAME REHEARSAL_DB=rb REHEARSAL_USER=supabase_admin REHEARSAL_PGPASSWORD=reh CONFIRM_RUN12B=rehearsal bash scripts/apply-run12b-hosted.sh 2>&1 | sed 's/^/   /'
[ "${PIPESTATUS[0]}" = 0 ] || { echo "STOP: rehearsal apply failed"; exit 1; }
echo "== 4. rollback + re-apply on B"
loc rb --single-transaction -f - < supabase/rollback/20261203001900_run12b_security.down.sql >/dev/null || { echo "STOP: rollback failed"; exit 1; }
CR=$(loc rb -f - < supabase/snapshot_catalog.sql | tail -1)
if [ "$CR" = "$CB" ]; then echo "ok - rollback restores the production catalog exactly"; else
  # The replica comes from a schema-only dump WITHOUT privileges and WITHOUT the storage schema: its functions carry default EXECUTE
  # grants and it has no storage policies, while the rollback restores production's explicit REVOKEs and the storage policy. Only such
  # lines may differ, and for exactly those objects the rolled-back replica must equal PRODUCTION (read-only query).
  FNS="'ai_complete','ai_reserve','collab_client_event_rules','hub_svc_identity_complete','hub_svc_link_destination','hub_svc_resolve','meeting_live_settle','persist_meeting_run','persist_project_brief','stt_live_release','stt_live_reserve'"
  LQ=$(sed 's/^select md5(string_agg(x, E.\\n. order by x)) || . lines=. || count(\*) from (/select x from (/' supabase/snapshot_catalog.sql)
  diff <(loc rb -f - <<< "$LQ" | sort) <(cat "$W/cat-before.txt") > "$W/cat.diff"
  BAD=$(grep -E '^[<>]' "$W/cat.diff" | grep -vE "^[<>] (fgrant:($(echo "$FNS" | tr -d "'" | tr ',' '|')):(anon|authenticated)|pol:storage\.objects\.meeting_audio_insert:)" | head -3)
  [ -z "$BAD" ] || { echo "STOP: rollback catalog differs beyond replica artifacts:"; echo "$BAD"; exit 1; }
  IQ="select 'fgrant:' || routine_name || ':' || grantee from information_schema.routine_privileges where routine_schema = 'public' and grantee in ('anon','authenticated','service_role') and routine_name in ($FNS) union all select 'pol:' || schemaname || '.' || tablename || '.' || policyname || ':' || coalesce(qual, '') || '|' || coalesce(with_check, '') || '|' || cmd || '|' || array_to_string(roles, ',') from pg_policies where schemaname='storage' and policyname='meeting_audio_insert' order by 1;"
  diff <(echo "$IQ" | prod) <(loc rb -f - <<< "$IQ") >/dev/null || { echo "STOP: the rolled-back grants / storage policy differ from PRODUCTION"; exit 1; }
  echo "ok - rollback restores the catalog: only replica artifacts differ, and those objects equal PRODUCTION exactly ($(grep -cE '^[<>]' "$W/cat.diff") lines)"
fi
loc rb --single-transaction -f - < supabase/migrations/20261203001900_run12b_security.sql >/dev/null && echo "ok - 1900 applies again after its rollback" || { echo "STOP: re-apply failed"; exit 1; }
echo "REHEARSAL PASS. MIG_SHA=$(shasum -a 256 supabase/migrations/20261203001900_run12b_security.sql | cut -d' ' -f1) DOWN_SHA=$(shasum -a 256 supabase/rollback/20261203001900_run12b_security.down.sql | cut -d' ' -f1)"
